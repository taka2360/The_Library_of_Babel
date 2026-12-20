import * as THREE from 'three';
import { GlowLines } from './lines';
import { glyphAtlas } from './glyphs';

// 第Ⅶ層: 双曲空間の立方体ハニカム {4,3,5}（ポアンカレ球模型）。
// 「図書館は球であり、その正確な中心はどの六角形でもあり、その円周には到達できない」（ボルヘス）。
// 一つの辺を 5 つの立方体が囲む——ユークリッド空間では起こりえない詰め方。球の縁は無限の彼方で、決して届かない。
//
// 双曲面模型（ミンコフスキー空間 R^{3,1}）で、中心の立方体を 6 面の鏡映で次々に写して胞を集める。
// 頂点は vec4（双曲面上の点）のまま GPU に渡し、ブースト（双曲的な平行移動）を頂点シェーダーで掛けてから球へ落とす。
// 隣の胞の中心までの距離 2a だけ平行移動すると、ハニカムは自分自身に重なる。だから流れは途切れずに永遠に続く。

const DIHEDRAL = (2 * Math.PI) / 5;
export const HYP_A = Math.asinh(Math.sqrt(Math.cos(DIHEDRAL)));   // 中心から面まで
export const HYP_STEP = 2 * HYP_A;                                 // 隣の胞の中心まで

type M4 = number[];
const mul = (A: M4, B: M4): M4 => {
  const C = new Array(16).fill(0);
  for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) { let s = 0; for (let k = 0; k < 4; k++) s += A[i * 4 + k] * B[k * 4 + j]; C[i * 4 + j] = s; }
  return C;
};
const app = (M: M4, v: number[]) => [0, 1, 2, 3].map((i) => M[i * 4] * v[0] + M[i * 4 + 1] * v[1] + M[i * 4 + 2] * v[2] + M[i * 4 + 3] * v[3]);
const mdot = (u: number[], v: number[]) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2] - u[3] * v[3];

export interface Honeycomb { edges: [number[], number[]][]; cells: number }

export function buildHoneycomb(dMax: number): Honeycomb {
  const ch = Math.cosh(HYP_A), sh = Math.sinh(HYP_A);
  const normals = [[ch, 0, 0, sh], [ch, 0, 0, -sh], [0, ch, 0, sh], [0, ch, 0, -sh], [0, 0, ch, sh], [0, 0, ch, -sh]];
  const refl = normals.map((n) => {
    const en = [n[0], n[1], n[2], -n[3]];
    const R: M4 = [];
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) R.push((i === j ? 1 : 0) - 2 * n[i] * en[j]);
    return R;
  });
  const I: M4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const o = [0, 0, 0, 1];
  const t = 1 / Math.sqrt(1 - 3 * Math.tanh(HYP_A) ** 2), s = t * Math.tanh(HYP_A);
  const V: number[][] = [];
  for (let i = 0; i < 8; i++) V.push([(i & 1 ? 1 : -1) * s, (i & 2 ? 1 : -1) * s, (i & 4 ? 1 : -1) * s, t]);
  const key = (c: number[]) => `${Math.round(c[0] * 400)},${Math.round(c[1] * 400)},${Math.round(c[2] * 400)}`;
  const seen = new Set<string>([key(o)]);
  const cells: M4[] = [I];
  const q: M4[] = [I];
  for (let qi = 0; qi < q.length; qi++) {
    const M = q[qi];
    for (const R of refl) {
      const N = mul(M, R);
      const c = app(N, o);
      if (Math.acosh(Math.max(1, c[3])) > dMax + 1e-6) continue;
      const k = key(c);
      if (seen.has(k)) continue;
      seen.add(k); cells.push(N); q.push(N);
    }
  }
  const eseen = new Set<string>();
  const edges: [number[], number[]][] = [];
  for (const M of cells) {
    const W = V.map((v) => app(M, v));
    for (let i = 0; i < 8; i++) for (let b = 0; b < 3; b++) {
      const j = i ^ (1 << b);
      if (j < i) continue;
      const k = key(W[i].map((x, n) => (x + W[j][n]) * 0.5));
      if (eseen.has(k)) continue;
      eseen.add(k);
      edges.push([W[i], W[j]]);
    }
  }
  return { edges, cells: cells.length };
}

/** 双曲面上の測地線（u→v）を λ で内分 */
function geo(u: number[], v: number[], lam: number) {
  const L = Math.acosh(Math.max(1, -mdot(u, v)));
  if (L < 1e-6) return u.slice();
  const a = Math.sinh((1 - lam) * L) / Math.sinh(L), b = Math.sinh(lam * L) / Math.sinh(L);
  return [0, 1, 2, 3].map((i) => a * u[i] + b * v[i]);
}

const commonGlsl = /* glsl */ `
uniform mat4 uBoost; uniform float uR; uniform float uFade0; uniform float uFade1; uniform float uCurl;
vec3 ballOf(vec4 h, out float d) {
  vec4 x = uBoost * h;
  d = log(x.w + sqrt(max(x.w * x.w - 1.0, 0.0)));   // 原点からの双曲距離
  vec3 b = x.xyz / (1.0 + x.w);
  return b * uR;
}`;

export class HyperLayer {
  group = new THREE.Group();
  lines: GlowLines | null = null;
  private pts: THREE.Points | null = null;
  private ptsMat: THREE.ShaderMaterial | null = null;
  private shell: THREE.Mesh;
  private shellMat: THREE.ShaderMaterial;
  private built = false;
  flow = 0;          // 平行移動の量（0..HYP_STEP で一周）
  private rot = 0;
  cells = 0;

  constructor(private dMax = 4.15) {
    // 境界の球: 縁がほのかに光る（そこは無限の彼方）
    this.shellMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending, side: THREE.FrontSide,
      uniforms: { uAlpha: { value: 0 }, uTime: { value: 0 } },
      vertexShader: /* glsl */ `varying vec3 vN; varying vec3 vV; void main() { vec4 mv = modelViewMatrix * vec4(position, 1.0); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }`,
      fragmentShader: /* glsl */ `uniform float uAlpha; uniform float uTime; varying vec3 vN; varying vec3 vV;
        void main() { float f = 1.0 - abs(dot(vN, vV)); float rim = pow(f, 10.0) * 0.9 + pow(f, 34.0) * 2.6;
          gl_FragColor = vec4(vec3(1.0, 0.84, 0.62) * rim * uAlpha, 1.0); }`,
    });
    this.shell = new THREE.Mesh(new THREE.SphereGeometry(1, 96, 64), this.shellMat);
    this.shell.frustumCulled = false;
    this.group.add(this.shell);
    this.group.visible = false;
  }

  /** 生成は数十ミリ秒。初めて必要になったときに作る */
  build() {
    if (this.built) return;
    this.built = true;
    const t0 = performance.now();
    const hc = buildHoneycomb(this.dMax);
    this.cells = hc.cells;
    const K = 8;
    const a: number[] = [], b: number[] = [], c: number[] = [];
    for (const [u, v] of hc.edges) {
      let prev = u;
      for (let i = 1; i <= K; i++) {
        const cur = i === K ? v : geo(u, v, i / K);
        a.push(...prev); b.push(...cur);
        c.push(1, 1, 1, 1);
        prev = cur;
      }
    }
    this.lines = new GlowLines(a, b, {
      xform: `${commonGlsl}
        vec3 xform(vec4 p, inout float fade) {
          float d; vec3 q = ballOf(p, d);
          // 縁（無限の彼方）へ行くほど暗く、球の奥の半分はさらに暗く
          float cf = 1.0 / cosh(d * 0.5);
          fade = (1.0 - smoothstep(uFade0, uFade1, d)) * (0.18 + 0.82 * cf * cf);
          float zq = (modelViewMatrix * vec4(q, 1.0)).z, zc = (modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0)).z;
          fade *= mix(0.3, 1.0, clamp(0.5 + (zq - zc) / (2.0 * uR), 0.0, 1.0));
          return q;
        }`,
      uniforms: {
        uBoost: { value: new THREE.Matrix4() }, uR: { value: 0.3 }, uFade0: { value: 2.7 }, uFade1: { value: 3.35 }, uCurl: { value: 0 },
      },
      width: 1.0, glow: 3, color: new THREE.Color(1.0, 0.7, 0.4),
    });
    this.group.add(this.lines.mesh);

    // 辺の上を流れる文字（25 の記号）
    const N = 5200;
    const pa: number[] = [], pb: number[] = [], ph: number[] = [], pg: number[] = [];
    const rnd = mulberry(91);
    for (let i = 0; i < N; i++) {
      let [u, v] = hc.edges[Math.floor(rnd() * hc.edges.length)];
      if (rnd() < 0.5) [u, v] = [v, u];
      pa.push(...u); pb.push(...v); ph.push(rnd()); pg.push(Math.floor(rnd() * 25));
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(N * 3), 3));
    g.setAttribute('aA', new THREE.Float32BufferAttribute(pa, 4));
    g.setAttribute('aB', new THREE.Float32BufferAttribute(pb, 4));
    g.setAttribute('aPh', new THREE.Float32BufferAttribute(ph, 1));
    g.setAttribute('aG', new THREE.Float32BufferAttribute(pg, 1));
    this.ptsMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending,
      uniforms: {
        uBoost: { value: new THREE.Matrix4() }, uR: { value: 0.3 }, uFade0: { value: 2.7 }, uFade1: { value: 3.35 }, uCurl: { value: 0 },
        uTime: { value: 0 }, uDpr: { value: 1 }, uAlpha: { value: 0 }, uAtlas: { value: glyphAtlas() }, uSize: { value: 15 },
      },
      vertexShader: /* glsl */ `
        attribute vec4 aA; attribute vec4 aB; attribute float aPh; attribute float aG;
        uniform float uTime; uniform float uDpr; uniform float uSize;
        varying float vA; varying float vG;
        ${commonGlsl}
        void main() {
          float L = log(-dot(aA.xyz, aB.xyz) + aA.w * aB.w + sqrt(max(pow(-dot(aA.xyz, aB.xyz) + aA.w * aB.w, 2.0) - 1.0, 0.0)));
          float lam = fract(aPh + uTime * 0.11);
          float sL = sinh(L);
          vec4 h = (sinh((1.0 - lam) * L) * aA + sinh(lam * L) * aB) / max(sL, 1e-5);
          float d; vec3 q = ballOf(h, d);
          vec4 mv = modelViewMatrix * vec4(q, 1.0);
          gl_Position = projectionMatrix * mv;
          float shrink = 1.0 / cosh(d * 0.5); shrink *= shrink;   // 縁へ行くほど小さく（共形因子）
          vA = (1.0 - smoothstep(uFade0, uFade1, d)) * (1.0 - abs(lam * 2.0 - 1.0) * 0.6);
          gl_PointSize = uSize * uDpr * shrink * 1.0 / max(-mv.z, 0.2);
          vG = aG;
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D uAtlas; uniform float uAlpha;
        varying float vA; varying float vG;
        void main() {
          vec2 cell = vec2(mod(vG, 5.0), floor(vG / 5.0));
          vec2 uv = (cell + vec2(gl_PointCoord.x, 1.0 - gl_PointCoord.y)) / 5.0;
          float g = texture2D(uAtlas, uv).r;
          gl_FragColor = vec4(vec3(1.0, 0.86, 0.66) * g * vA * uAlpha * 1.4, 1.0);
        }`,
    });
    this.pts = new THREE.Points(g, this.ptsMat);
    this.pts.frustumCulled = false;
    this.group.add(this.pts);
    console.info(`[babel] honeycomb {4,3,5}: ${hc.cells} cells, ${hc.edges.length} edges, ${(performance.now() - t0).toFixed(0)}ms`);
  }

  private boost = new THREE.Matrix4();
  update(o: { alpha: number; R: number; dt: number; flowSpeed: number; time: number; res: THREE.Vector2; dpr: number; glyph: number }) {
    this.group.visible = o.alpha > 0.005;
    if (!this.group.visible) return;
    this.build();
    this.flow = (this.flow + o.dt * o.flowSpeed) % HYP_STEP;
    if (this.flow < 0) this.flow += HYP_STEP;
    this.rot += o.dt * 0.035;
    const s = this.flow, cs = Math.cosh(s), sn = Math.sinh(s);
    // x 軸に沿った平行移動（行ベクトル表記で set）
    this.boost.set(cs, 0, 0, sn, 0, 1, 0, 0, 0, 0, 1, 0, sn, 0, 0, cs);
    this.group.rotation.set(0.42, this.rot, 0.16);
    const lu = this.lines!.mat.uniforms;
    lu.uBoost.value.copy(this.boost); lu.uR.value = o.R; lu.uAlpha.value = o.alpha * 0.62;
    this.lines!.set(o.res, o.dpr);
    const pu = this.ptsMat!.uniforms;
    pu.uBoost.value.copy(this.boost); pu.uR.value = o.R; pu.uAlpha.value = o.alpha * o.glyph; pu.uTime.value = o.time; pu.uDpr.value = o.dpr;
    pu.uSize.value = 0.016 * o.res.y / o.dpr;
    this.shell.scale.setScalar(o.R * 1.0);
    this.shellMat.uniforms.uAlpha.value = o.alpha * 0.36;
  }
}

function mulberry(seed: number) {
  let s = seed >>> 0;
  return () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
