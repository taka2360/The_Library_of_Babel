import * as THREE from 'three';
import { P, H, lampPositions } from '../world/layout';
import { M } from '../world/geo';

// ランプの影。全室が同じ造りで、灯りは動かないので、室の 2 つのランプから見た四方八方の奥行きを
// 起動時に一度だけ描いておけば、どの室のどのランプの影にも使い回せる（隣の室・上下の階へ漏れる光の影も含めて）。
// 遮るものまでの距離から半影の幅を求めるので、近くの影は鋭く、遠くの影は灯りの大きさぶんだけ柔らかくなる。

/** 1 面の視野（tan の半分）。90° より広く描いて、面の境い目でも影を広くぼかせるようにする */
const PAD = 1.2, NEAR = 0.1, FAR = 26;
const COLS = 4, ROWS = 3;

export const SHADOW_GLSL = /* glsl */ `
uniform highp sampler2DShadow uShadow; // 奥行きの比較
uniform highp sampler2D uBlock;        // 遮るものまでの距離（m）
uniform vec4 uShadowQ;                 // 1 画素の大きさ（視野の単位）, 本数（自室の灯り）, 本数（よその灯り）, 遮るものを探すか
uniform float uGrain;                  // 画素ごとの散らし方を、毎フレーム変える（TAA がならす）
const float LAMP_R = 0.075;
float grain(vec2 px) { return fract(52.9829189 * fract(dot(px + 5.588238 * uGrain, vec2(0.06711056, 0.00583715)))); }
vec2 disc(int i, float n, float turn) { float r = sqrt((float(i) + 0.5) / n), a = float(i) * 2.3999632 + turn; return r * vec2(cos(a), sin(a)); }
// d = 灯りから見た位置、n = 面の向き（ないなら 0）。1 = 照らされている
float lampShadow(vec3 d, vec3 n, int lamp, bool own, float turn) {
  vec3 a = abs(d), nf; vec2 q; float m, f;
  if (a.x >= a.y && a.x >= a.z) { float s = d.x > 0.0 ? 1.0 : -1.0; f = d.x > 0.0 ? 0.0 : 1.0; m = a.x; q = vec2(s * d.z, d.y); nf = vec3(s * n.z, n.y, s * n.x); }
  else if (a.y >= a.z) { float s = d.y > 0.0 ? 1.0 : -1.0; f = d.y > 0.0 ? 2.0 : 3.0; m = a.y; q = vec2(s * d.x, d.z); nf = vec3(s * n.x, n.z, s * n.y); }
  else { float s = d.z > 0.0 ? 1.0 : -1.0; f = d.z > 0.0 ? 4.0 : 5.0; m = a.z; q = vec2(-s * d.x, d.y); nf = vec3(-s * n.x, n.y, s * n.z); }
  if (m > ${FAR.toFixed(1)} - 1.0) return 0.0;
  m = max(m, 0.12);
  q /= m;
  f += float(lamp) * 6.0;
  vec2 tile = vec2(mod(f, ${COLS}.0), floor(f / ${COLS}.0)) + 0.5;
  const vec2 INV = vec2(${(1 / COLS).toFixed(8)}, ${(1 / ROWS).toFixed(8)});
  const float K = ${(0.5 / PAD).toFixed(8)}, ZA = ${((FAR + NEAR) / (FAR - NEAR) * 0.5 + 0.5).toFixed(8)}, ZB = ${(FAR * NEAR / (FAR - NEAR)).toFixed(8)};
  float lim = ${PAD.toFixed(3)} - uShadowQ.x * 1.5;
  // 面の傾きから、ぼかす先の奥行きを求める（広くぼかしても、自分の影が自分に落ちない）
  float pl = nf.z + dot(nf.xy, q);
  bool flatOk = pl < -0.02;
  #define PLANE(o) (flatOk ? clamp(pl / min(nf.z + dot(nf.xy, q + o), -0.01), 0.6, 1.5) : 1.0)
  float eps = 0.006 + m * uShadowQ.x * 1.2;
  float w = 0.014;
  if (own && uShadowQ.w > 0.5) {
    float sr = clamp(LAMP_R * (3.4 - 1.0 / m), 0.006, 0.17), sum = 0.0, cnt = 0.0;
    for (int i = 0; i < 8; i++) {
      vec2 o = disc(i, 8.0, turn) * sr;
      float b = textureLod(uBlock, (tile + clamp(q + o, -lim, lim) * K) * INV, 0.0).r;
      if (b < m * PLANE(o) - eps - 0.012) { sum += b; cnt += 1.0; }
    }
    if (cnt < 0.5) return 1.0;
    w = LAMP_R * (cnt / sum - 1.0 / m);
  }
  w = clamp(w, uShadowQ.x * 1.1, 0.17);
  int N = int(own ? uShadowQ.y : uShadowQ.z);
  float v = 0.0;
  for (int i = 0; i < N; i++) {
    vec2 o = N > 1 ? disc(i, float(N), turn + 1.7) * w : vec2(0.0);
    float z = max(m * PLANE(o) - eps, 0.11);
    v += textureLod(uShadow, vec3((tile + clamp(q + o, -lim, lim) * K) * INV, ZA - ZB / z), 0.0);
  }
  return v / float(N);
}
`;

export class LampShadows {
  readonly uniforms: Record<'uShadow' | 'uBlock' | 'uShadowQ' | 'uGrain', THREE.IUniform>;
  constructor() {
    this.uniforms = { uShadow: { value: null }, uBlock: { value: null }, uShadowQ: { value: new THREE.Vector4(0.002, 12, 4, 1) }, uGrain: { value: 0 } };
  }

  /** near = いる室の形、far = まわりの室の形。size = 1 面の画素数 */
  render(renderer: THREE.WebGLRenderer, near: THREE.BufferGeometry, far: THREE.BufferGeometry, size: number) {
    const w = size * COLS, h = size * ROWS;
    const rt = new THREE.WebGLRenderTarget(w, h, { format: THREE.RedFormat, type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false });
    const depth = new THREE.DepthTexture(w, h, THREE.UnsignedIntType);
    depth.compareFunction = THREE.LessEqualCompare; depth.minFilter = depth.magFilter = THREE.LinearFilter;
    rt.depthTexture = depth;
    const mat = new THREE.ShaderMaterial({
      side: THREE.DoubleSide, blending: THREE.NoBlending,
      vertexShader: 'varying float vD; void main() { vec4 v = viewMatrix * modelMatrix * vec4(position, 1.0); vD = -v.z; gl_Position = projectionMatrix * v; }',
      fragmentShader: 'varying float vD; void main() { gl_FragColor = vec4(vD, 0.0, 0.0, 1.0); }',
    });
    const scene = new THREE.Scene();
    const solid = (g: THREE.BufferGeometry) => {
      const index = g.index!.array, quiet = g.userData.quiet as Uint8Array, mt = g.attributes.aMat.array, keep: number[] = [];
      for (let i = 0; i < index.length; i += 3) { const a = index[i], k = mt[a]; if (!quiet[a] && k !== M.LAMP && k !== M.GLOW && k !== M.FLAME) keep.push(index[i], index[i + 1], index[i + 2]); }
      const o = new THREE.BufferGeometry(); o.setAttribute('position', g.attributes.position); o.setIndex(new THREE.BufferAttribute(new Uint32Array(keep), 1));
      return o;
    };
    const a = solid(near), b = solid(far);
    for (const [dr, dz] of [[0, 0], [-1, 0], [1, 0], [0, -1], [0, 1], [0, -2], [0, 2], [-1, -1], [-1, 1]]) {
      const m = new THREE.Mesh(dr || dz ? b : a, mat);
      m.position.set(dr * P, dz * H, 0);
      scene.add(m);
    }
    const cam = new THREE.PerspectiveCamera((Math.atan(PAD) * 360) / Math.PI, 1, NEAR, FAR), old = renderer.getRenderTarget(), auto = renderer.autoClear;
    const F = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]].map((v) => new THREE.Vector3(...(v as [number, number, number])));
    const clear = renderer.getClearColor(new THREE.Color()), alpha = renderer.getClearAlpha();
    renderer.setClearColor(new THREE.Color(100, 100, 100), 1);
    renderer.setRenderTarget(rt); renderer.clear(); renderer.autoClear = false;
    lampPositions().forEach((p, l) => F.forEach((f, i) => {
      const u = i === 2 || i === 3 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(0, 1, 0), r = f.clone().cross(u);
      cam.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(r, u, f.clone().negate()));
      cam.position.set(...p); cam.updateMatrixWorld(true);
      const k = l * 6 + i, x = (k % COLS) * size, y = Math.floor(k / COLS) * size;
      rt.viewport.set(x, y, size, size); rt.scissor.set(x, y, size, size); rt.scissorTest = true;
      renderer.setRenderTarget(rt);
      renderer.render(scene, cam);
    }));
    renderer.setRenderTarget(old); renderer.autoClear = auto; renderer.setClearColor(clear, alpha);
    mat.dispose(); a.dispose(); b.dispose();
    this.uniforms.uShadow.value = depth; this.uniforms.uBlock.value = rt.texture;
    this.uniforms.uShadowQ.value.x = (2 * PAD) / size;
  }
}
