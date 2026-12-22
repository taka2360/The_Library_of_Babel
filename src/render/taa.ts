import * as THREE from 'three';
import { Pass } from 'postprocessing';

// 時間方向の平均（TAA）。毎フレーム、画素の中の見る位置をわずかにずらし、前のフレームまでの絵と重ねる。
// 細い手すりや金の箔がちらつかず、影や空気のざらつきも消える。動いた所は、奥行きから前の位置をたどって合わせる。

const frag = /* glsl */ `
precision highp float;
in vec2 vUv; layout(location = 0) out vec4 oC;
uniform sampler2D tCur, tHist; uniform highp sampler2D tDepth;
uniform mat4 uBack; uniform vec2 uPx; uniform float uKeep;
vec3 squash(vec3 c) { return c / (1.0 + max(c.r, max(c.g, c.b))); }
vec3 open(vec3 c) { return c / max(1.0 - max(c.r, max(c.g, c.b)), 1e-3); }
vec3 ycc(vec3 c) { return vec3(0.25 * c.r + 0.5 * c.g + 0.25 * c.b, 0.5 * c.r - 0.5 * c.b, -0.25 * c.r + 0.5 * c.g - 0.25 * c.b); }
vec3 rgb(vec3 c) { return vec3(c.x + c.y - c.z, c.x + c.z, c.x - c.y - c.z); }
vec3 hist(vec2 uv) { // 5 点の Catmull-Rom。重ね続けてもぼけない
  vec2 p = uv / uPx, c = floor(p - 0.5) + 0.5, f = p - c, w0 = f * (-0.5 + f * (1.0 - 0.5 * f)), w1 = 1.0 + f * f * (-2.5 + 1.5 * f), w2 = f * (0.5 + f * (2.0 - 1.5 * f)), w3 = f * f * (-0.5 + 0.5 * f), w12 = w1 + w2;
  vec2 a = (c - 1.0) * uPx, b = (c + w2 / w12) * uPx, d = (c + 2.0) * uPx;
  vec4 r = vec4(textureLod(tHist, vec2(b.x, a.y), 0.0).rgb, 1.0) * (w12.x * w0.y) + vec4(textureLod(tHist, vec2(a.x, b.y), 0.0).rgb, 1.0) * (w0.x * w12.y)
    + vec4(textureLod(tHist, b, 0.0).rgb, 1.0) * (w12.x * w12.y) + vec4(textureLod(tHist, vec2(d.x, b.y), 0.0).rgb, 1.0) * (w3.x * w12.y) + vec4(textureLod(tHist, vec2(b.x, d.y), 0.0).rgb, 1.0) * (w12.x * w3.y);
  return max(r.rgb / r.a, 0.0);
}
void main() {
  // まわりでいちばん手前の奥行きで動きを決める（輪郭が後ろに引きずられない）
  float dm = 1.0; vec3 m1 = vec3(0.0), m2 = vec3(0.0), cur = vec3(0.0), lo = vec3(1e9), hi = vec3(-1e9);
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 uv = vUv + vec2(x, y) * uPx; dm = min(dm, textureLod(tDepth, uv, 0.0).r);
    vec3 c = ycc(squash(max(textureLod(tCur, uv, 0.0).rgb, 0.0))); m1 += c; m2 += c * c; lo = min(lo, c); hi = max(hi, c);
    if (x == 0 && y == 0) cur = c;
  }
  vec4 q = uBack * vec4(vec3(vUv, dm) * 2.0 - 1.0, 1.0); vec2 was = q.xy / q.w * 0.5 + 0.5;
  if (uKeep <= 0.0 || was.x < 0.0 || was.y < 0.0 || was.x > 1.0 || was.y > 1.0) { oC = vec4(open(rgb(cur)), 1.0); return; }
  m1 /= 9.0; vec3 sd = sqrt(max(m2 / 9.0 - m1 * m1, 0.0));
  float still = 1.0 - clamp(length((was - vUv) / uPx) * 0.5, 0.0, 1.0);
  vec3 a = max(m1 - sd * mix(1.15, 2.2, still), lo - 0.01), b = min(m1 + sd * mix(1.15, 2.2, still), hi + 0.01), h = ycc(squash(hist(was))), mid = 0.5 * (a + b), e = 0.5 * (b - a) + 1e-4, v = h - mid;
  vec3 k3 = abs(v / e); float k = max(k3.x, max(k3.y, k3.z)); if (k > 1.0) h = mid + v / k;
  oC = vec4(open(rgb(mix(cur, h, uKeep * mix(0.94, 1.0, still)))), 1.0);
}
`;
/** 重ねた絵を、輪郭だけわずかに立てて出す */
const crisp = /* glsl */ `
precision highp float;
in vec2 vUv; layout(location = 0) out vec4 oC;
uniform sampler2D tHist; uniform vec2 uPx; uniform float uSharp;
vec3 at(float x, float y) { vec3 c = textureLod(tHist, vUv + vec2(x, y) * uPx, 0.0).rgb; return c / (1.0 + max(c.r, max(c.g, c.b))); }
void main() {
  vec3 c = at(0.0, 0.0), n = at(0.0, 1.0), s = at(0.0, -1.0), e = at(1.0, 0.0), w = at(-1.0, 0.0), lo = min(c, min(min(n, s), min(e, w))), hi = max(c, max(max(n, s), max(e, w)));
  vec3 amp = sqrt(clamp(min(lo, 1.0 - hi) / max(hi, 1e-4), 0.0, 1.0)) * -uSharp;
  float k = min(amp.r, min(amp.g, amp.b));
  c = clamp((c + (n + s + e + w) * k) / (1.0 + 4.0 * k), 0.0, 0.9995);
  oC = vec4(c / (1.0 - max(c.r, max(c.g, c.b))), 1.0);
}
`;
const vert = 'out vec2 vUv; void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 1.0, 1.0); }';

const halton = (i: number, b: number) => { let f = 1, r = 0; for (; i > 0; i = Math.floor(i / b)) { f /= b; r += f * (i % b); } return r; };
const N = 16;

export class TaaPass extends Pass {
  private a: THREE.WebGLRenderTarget; private b: THREE.WebGLRenderTarget;
  private take: THREE.ShaderMaterial; private give: THREE.ShaderMaterial;
  private was = new THREE.Matrix4(); private now = new THREE.Matrix4(); private raw = new THREE.Matrix4();
  private fresh = true; private w = 1; private h = 1;
  frame = 0;

  constructor(private eye: THREE.PerspectiveCamera) {
    super('TaaPass');
    this.needsDepthTexture = true;
    const rt = () => new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearFilter });
    this.a = rt(); this.b = rt();
    const o = { glslVersion: THREE.GLSL3, vertexShader: vert, depthTest: false, depthWrite: false, blending: THREE.NoBlending } as const;
    this.take = new THREE.ShaderMaterial({ ...o, fragmentShader: frag, uniforms: { tCur: { value: null }, tHist: { value: null }, tDepth: { value: null }, uBack: { value: new THREE.Matrix4() }, uPx: { value: new THREE.Vector2() }, uKeep: { value: 0.93 } } });
    this.give = new THREE.ShaderMaterial({ ...o, fragmentShader: crisp, uniforms: { tHist: { value: null }, uPx: this.take.uniforms.uPx, uSharp: { value: 0.12 } } });
    this.fullscreenMaterial = this.take;
  }
  get materials() { return [this.take, this.give]; }
  override setDepthTexture(t: THREE.Texture) { this.take.uniforms.tDepth.value = t; }
  override setSize(w: number, h: number) { this.w = w; this.h = h; this.a.setSize(w, h); this.b.setSize(w, h); this.take.uniforms.uPx.value.set(1 / w, 1 / h); this.fresh = true; }
  /** 前の絵を忘れる（離れた場所へ移ったとき） */
  reset() { this.fresh = true; }
  /** 基準の室が変わり、座標の原点が (x, y, z) だけ動いた */
  shift(x: number, y: number, z: number) { this.was.multiply(new THREE.Matrix4().makeTranslation(x, y, z)); }

  /** 描く前: 見る位置を画素の中でずらす */
  begin() {
    const c = this.eye, i = (this.frame++ % N) + 1;
    c.updateMatrixWorld();
    this.raw.copy(c.projectionMatrix); this.now.multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse);
    c.projectionMatrix.elements[8] += (halton(i, 2) - 0.5) * (2 / this.w); c.projectionMatrix.elements[9] += (halton(i, 3) - 0.5) * (2 / this.h);
    c.projectionMatrixInverse.copy(c.projectionMatrix).invert();
  }
  /** 描いた後: もとへ戻す */
  end() { this.eye.projectionMatrix.copy(this.raw); this.eye.projectionMatrixInverse.copy(this.raw).invert(); this.was.copy(this.now); this.fresh = false; }

  override render(renderer: THREE.WebGLRenderer, input: THREE.WebGLRenderTarget | null, output: THREE.WebGLRenderTarget | null) {
    const u = this.take.uniforms;
    u.tCur.value = input!.texture; u.tHist.value = this.a.texture; u.uKeep.value = this.fresh ? 0 : 0.93;
    u.uBack.value.copy(this.was).multiply(this.now.clone().invert());
    this.fullscreenMaterial = this.take;
    renderer.setRenderTarget(this.b); renderer.render(this.scene, this.camera);
    this.give.uniforms.tHist.value = this.b.texture;
    this.fullscreenMaterial = this.give;
    renderer.setRenderTarget(this.renderToScreen ? null : output); renderer.render(this.scene, this.camera);
    [this.a, this.b] = [this.b, this.a];
  }
}
