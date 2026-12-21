import * as THREE from 'three';

// 画面全体をレイマーチングで描く層（第Ⅰ・Ⅱ層の切り出した実体と針金・第Ⅶ層の糸の束）の土台。
// 毎フレーム、画素の中の少しずつ違う位置を 1 本の光線で調べ、前のフレームまでの結果を動きに合わせて引き継いで重ねる（TAA）。
// 本の背や手すりのような 1〜2 画素の細部が、回転やズームの最中もちらつかずに見える。
//
// 渡すマテリアルは GLSL3 で、次の 2 枚に書き出す。
//   location 0: 色（乗算済み）と被覆率
//   location 1: xy = 前のフレームへの画面上のずれ（uv の差。止まっていれば 0）、z = 光線の距離

const vert = /* glsl */ `
out vec2 vNdc;
void main() { vNdc = position.xy; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

const resolveFrag = /* glsl */ `
precision highp float;
in vec2 vNdc;
layout(location = 0) out vec4 oCol;
uniform sampler2D uCur; uniform sampler2D uMot; uniform sampler2D uHist;
uniform vec2 uRes; uniform float uReset;
vec4 comp(vec4 c) { return vec4(c.rgb / (1.0 + max(c.r, max(c.g, c.b))), c.a); }
vec4 decomp(vec4 c) { return vec4(c.rgb / max(1.0 - max(c.r, max(c.g, c.b)), 1e-3), c.a); }
// Catmull-Rom（5 回の読み出し）。双線形で引き継ぎつづけるとぼやけていくのを防ぐ
vec4 histAt(vec2 uv) {
  vec2 sp = uv * uRes, tc = floor(sp - 0.5) + 0.5, f = sp - tc;
  vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f)), w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
  vec2 w2 = f * (0.5 + f * (2.0 - 1.5 * f)), w3 = f * f * (-0.5 + 0.5 * f);
  vec2 w12 = w1 + w2, o12 = w2 / w12;
  vec2 p0 = (tc - 1.0) / uRes, p3 = (tc + 2.0) / uRes, p12 = (tc + o12) / uRes;
  float a = w12.x * w0.y, b = w0.x * w12.y, c = w12.x * w12.y, d = w3.x * w12.y, e = w12.x * w3.y;
  vec4 s = comp(textureLod(uHist, vec2(p12.x, p0.y), 0.0)) * a + comp(textureLod(uHist, vec2(p0.x, p12.y), 0.0)) * b
         + comp(textureLod(uHist, p12, 0.0)) * c + comp(textureLod(uHist, vec2(p3.x, p12.y), 0.0)) * d
         + comp(textureLod(uHist, vec2(p12.x, p3.y), 0.0)) * e;
  return max(s / (a + b + c + d + e), 0.0);
}
void main() {
  ivec2 ip = ivec2(gl_FragCoord.xy), mx = ivec2(uRes) - 1;
  vec4 cur = comp(texelFetch(uCur, ip, 0));
  vec4 m1 = vec4(0.0), m2 = vec4(0.0);
  float zMin = 1e30; ivec2 zp = ip;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    ivec2 q = clamp(ip + ivec2(x, y), ivec2(0), mx);
    vec4 c = comp(texelFetch(uCur, q, 0));
    m1 += c; m2 += c * c;
    float z = texelFetch(uMot, q, 0).z;
    if (z < zMin) { zMin = z; zp = q; }
  }
  m1 /= 9.0; m2 /= 9.0;
  vec4 sd = sqrt(max(m2 - m1 * m1, 0.0));
  // 輪郭では手前のものの動きを使う
  vec2 mv = texelFetch(uMot, zp, 0).xy;
  vec2 uv = (vec2(ip) + 0.5) / uRes + mv;
  if (uReset > 0.5 || any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) { oCol = decomp(cur); return; }
  vec4 h = histAt(uv);
  // 近傍の色の範囲へ引き戻す（残像を消す）
  vec4 e = sd * 1.35 + 0.004;
  vec4 dv = h - m1; vec4 r = abs(dv) / e;
  float k = max(max(r.r, r.g), max(r.b, r.a));
  if (k > 1.0) h = m1 + dv / k;
  float px = length(mv * uRes);
  oCol = decomp(mix(h, cur, mix(0.075, 0.2, clamp(px / 24.0, 0.0, 1.0))));
}`;

const copyFrag = /* glsl */ `
precision highp float;
in vec2 vNdc;
layout(location = 0) out vec4 oCol;
uniform sampler2D uTex; uniform float uGain;
void main() { oCol = textureLod(uTex, vNdc * 0.5 + 0.5, 0.0) * uGain; }`;

function tri() {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
  return g;
}
const halton = (i: number, b: number) => { let f = 1, r = 0; while (i > 0) { f /= b; r += f * (i % b); i = Math.floor(i / b); } return r; };

export class Temporal {
  /** 合成用の面（シーンに置く。乗算済みアルファで重なる） */
  mesh: THREE.Mesh;
  private scene = new THREE.Scene();
  private quad: THREE.Mesh;
  private cam = new THREE.Camera();
  private march: THREE.WebGLRenderTarget;
  private hist: THREE.WebGLRenderTarget[];
  private resolve: THREE.ShaderMaterial;
  private copy: THREE.ShaderMaterial;
  private frame = 0;
  private reset = true;
  private state: 'new' | 'compiling' | 'ready' = 'new';

  constructor(private mat: THREE.ShaderMaterial, renderOrder: number) {
    const o = { type: THREE.HalfFloatType, format: THREE.RGBAFormat, depthBuffer: false, stencilBuffer: false, magFilter: THREE.LinearFilter, minFilter: THREE.LinearFilter } as const;
    this.march = new THREE.WebGLRenderTarget(4, 4, { ...o, count: 2, magFilter: THREE.NearestFilter, minFilter: THREE.NearestFilter });
    this.hist = [new THREE.WebGLRenderTarget(4, 4, o), new THREE.WebGLRenderTarget(4, 4, o)];
    this.resolve = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: vert, fragmentShader: resolveFrag, depthTest: false, depthWrite: false, blending: THREE.NoBlending,
      uniforms: { uCur: { value: null }, uMot: { value: null }, uHist: { value: null }, uRes: { value: new THREE.Vector2() }, uReset: { value: 1 } } });
    this.copy = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: vert, fragmentShader: copyFrag, depthTest: false, depthWrite: false, transparent: true,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendEquation: THREE.AddEquation,
      uniforms: { uTex: { value: null }, uGain: { value: 1 } } });
    const g = tri();
    this.quad = new THREE.Mesh(g, mat); this.quad.frustumCulled = false;
    this.scene.add(this.quad);
    this.mesh = new THREE.Mesh(g, this.copy); this.mesh.frustumCulled = false; this.mesh.renderOrder = renderOrder;
    this.mesh.visible = false;
  }

  /** シェーダーを裏でコンパイルしはじめる。大きなシェーダーなので、できあがるまで画面を止めずに待つ。使えるようになったら true */
  prepare(renderer: THREE.WebGLRenderer) {
    if (this.state === 'new') {
      this.state = 'compiling';
      this.quad.material = this.mat;
      const done = () => { this.state = 'ready'; };
      renderer.compileAsync(this.scene, this.cam).then(done, done);
    }
    return this.state === 'ready';
  }

  /** 1 フレーム描く。gain は層全体の現れ方（0..1） */
  render(renderer: THREE.WebGLRenderer, w: number, h: number, gain: number) {
    if (this.march.width !== w || this.march.height !== h) {
      this.march.setSize(w, h); for (const t of this.hist) t.setSize(w, h);
      this.reset = true;
    }
    this.frame++;
    const i = (this.frame % 16) + 1;
    const u = this.mat.uniforms;
    u.uJit.value.set((halton(i, 2) - 0.5) * 2 / w, (halton(i, 3) - 0.5) * 2 / h);
    u.uRes.value.set(w, h);
    u.uFrame.value = this.frame % 64;
    const prev = renderer.getRenderTarget(), auto = renderer.autoClear;
    renderer.autoClear = false;
    this.quad.material = this.mat;
    renderer.setRenderTarget(this.march); renderer.render(this.scene, this.cam);
    const src = this.hist[this.frame & 1], dst = this.hist[(this.frame + 1) & 1];
    const r = this.resolve.uniforms;
    r.uCur.value = this.march.textures[0]; r.uMot.value = this.march.textures[1]; r.uHist.value = src.texture;
    r.uRes.value.set(w, h); r.uReset.value = this.reset ? 1 : 0;
    this.quad.material = this.resolve;
    renderer.setRenderTarget(dst); renderer.render(this.scene, this.cam);
    renderer.setRenderTarget(prev); renderer.autoClear = auto;
    this.copy.uniforms.uTex.value = dst.texture;
    this.copy.uniforms.uGain.value = gain;
    this.reset = false;
    this.mesh.visible = true;
  }
  /** 描かないフレーム。次に描くときは履歴を捨てる */
  skip() { this.mesh.visible = false; this.reset = true; }
}

export { vert as fullscreenVert };
