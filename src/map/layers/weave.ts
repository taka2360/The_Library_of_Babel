import * as THREE from 'three';
import { Temporal, fullscreenVert } from './temporal';
import { Quat, qmul } from '../rot4';

// 第Ⅶ層: 入れ子になった「全体」。
//
// 一つの全体は、三次元球面 S³（四次元の球の表面）を埋めつくす糸の束でできている。糸はどれも大円（ホップ・ファイバー）で、
// 一周して元へ戻り、ほかのすべての糸と一度ずつ絡み合う。糸の上には光の粒が並ぶ。
// その一粒が、ひとつ前の「全体」にあたる。引いていくと、いま見ている全体は一粒の光に縮み、同じ粒をつなぐ糸が見えはじめ、
// それがまた一つの全体になる。これを WHOLES 回くり返した先が、図書館の全体。
//
// 点は単位四元数 g で表し、向き M をかけて q = M g、立体射影 p = q.xyz / (1 + q.w) で画面へ写す。
// g = (sinη sinξ2, cosη sinξ1, sinη cosξ2, cosη cosξ1)。η が一定の面は入れ子の輪環面で、糸は ξ1 + ξ2 が一定の線。
// 粒は、面が NS 枚、糸の一周に NB 個、面ごとの糸は間隔がそろう本数（threadsOn）。

export const WHOLES = 3;
const NS = 24, NB = NS * 4;
const DEL = Math.PI / 2 / NS;                                   // 粒の間隔（rad）
export const SHRINK = 2.65;                                     // 一段引くごとに縮む桁数（log10）
export const S0 = 0.150;                                        // 全体が見えるときの、立体射影の 1 の大きさ（view unit）
export const CHI = 2.30;                                        // 途中の「全体」が見える範囲（rad）
const threadsOn = (i: number) => Math.max(3, Math.round((Math.PI * Math.sin(2 * i * DEL)) / DEL));
export const BEADS = (() => { let n = NB * 2; for (let i = 1; i < NS; i++) n += threadsOn(i) * NB; return n; })();
const BEAD_R = 2 * Math.tan(CHI / 2) * Math.pow(10, -SHRINK);   // 粒の半径（rad）。ひとつ前の全体の大きさと一致する

/** 向き: q = L g R を行列にしたもの */
export function mat4d(L: Quat, R: Quat, out: THREE.Matrix4) {
  const c = [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]].map((e) => qmul(qmul(L, e as Quat), R));
  return out.set(c[0][0], c[1][0], c[2][0], c[3][0], c[0][1], c[1][1], c[2][1], c[3][1], c[0][2], c[1][2], c[2][2], c[3][2], c[0][3], c[1][3], c[2][3], c[3][3]);
}

const common = /* glsl */ `
#define PI 3.14159265
#define TAU 6.2831853
const float NS = ${NS.toFixed(1)}; const float NB = ${NB.toFixed(1)}; const float DEL = ${DEL.toFixed(7)};
float h11(float p) { p = fract(p * .1031); p *= p + 33.33; p *= p + p; return fract(p); }
float h21(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
// 糸の色: あなたの糸のまわりは金、球面の反対側へいくほど青く、深い紫へ
vec3 hue(float eta) {
  float k = eta / (PI * 0.5);
  vec3 c = mix(vec3(1.0, 0.60, 0.24), vec3(1.0, 0.86, 0.68), smoothstep(0.0, 0.38, k));
  c = mix(c, vec3(0.36, 0.60, 1.0), smoothstep(0.34, 0.72, k));
  return mix(c, vec3(0.42, 0.26, 0.95), smoothstep(0.74, 1.0, k));
}
`;

const frag = /* glsl */ `
precision highp float; precision highp int;
layout(location = 0) out vec4 oCol;
layout(location = 1) out vec4 oMot;
in vec2 vNdc;
uniform mat4 uInvProj; uniform mat4 uCamWorld; uniform vec3 uCamPos; uniform mat4 uPrevVP;
uniform vec2 uJit; uniform vec2 uRes; uniform float uFrame; uniform float uTime; uniform float uPxAng; uniform float uLinePx; uniform float uSteps;
uniform mat4 uM[2]; uniform mat4 uMp[2];      // 向き（p は前のフレーム）。0 = 外側の全体, 1 = その一粒になりつつある全体
uniform vec4 uS[2]; uniform vec4 uSp[2];      // xyz 中心（view unit）, w 立体射影の 1 の大きさ
uniform vec4 uP[2];                           // x 見える範囲 chi, y 強さ, z 縁のぼかし（rad）, w 見通せる距離（view unit）
${common}
vec4 toS3(vec3 p) { float r2 = dot(p, p); return vec4(2.0 * p, 1.0 - r2) / (1.0 + r2); }
float ln(float px, float w) { return clamp(w * 0.5 + 0.5 - px, 0.0, 1.0); }
float threads(float i) { return max(3.0, floor(PI * sin(2.0 * i * DEL) / DEL + 0.5)); }

float gBest; vec4 gHit; int gLv;

vec3 weave(int lv, vec3 rd) {
  mat4 M = uM[lv]; float S = uS[lv].w, chi = uP[lv].x, soft = uP[lv].z, far = uP[lv].w / S;
  vec3 ro = (uCamPos - uS[lv].xyz) / S;
  float Rc = min(tan(min(chi, 3.06) * 0.5), far * 1.25);
  float b = dot(ro, rd), q2 = b * b - dot(ro, ro) + Rc * Rc;
  if (q2 < 0.0) return vec3(0.0);
  q2 = sqrt(q2);
  float nearT = 0.10 / S, t = max(-b - q2, nearT), t1 = -b + q2, te = t;
  if (t1 < t) return vec3(0.0);
  vec3 acc = vec3(0.0); float T = 1.0;
  float sP = 0.0, tP = t; bool first = true;
  t += h21(gl_FragCoord.xy + uFrame * 3.7) * 0.002 * (t1 - t);
  for (int k = 0; k < 220; k++) {
    if (t > t1 || float(k) > uSteps || T < 0.03) break;
    vec3 p = ro + rd * t; vec4 g = toS3(p) * M;                       // g = Mᵀ q
    float s = atan(length(g.xz), length(g.yw)) / DEL;
    if (!first && floor(s) != floor(sP)) {
      // 面を一枚通り抜けた
      float i = max(floor(s), floor(sP)), tc = mix(tP, t, clamp((i - sP) / (s - sP), 0.0, 1.0));
      if (i > 0.5 && i < NS - 0.5) {
        vec3 pc = ro + rd * tc; vec4 q = toS3(pc), gc = q * M;
        float eta = i * DEL, se = sin(eta), ce = cos(eta), c = 1.0 / (1.0 + q.w), mpp = tc * uPxAng;
        float x1 = atan(gc.y, gc.w), x2 = atan(gc.x, gc.z), al = x1 + x2, n = threads(i);
        float fa = al / TAU * n, j = floor(fa + 0.5), da = (fa - j) / n * TAU;
        // 糸の向き D、面の法線 N（どちらも射影した空間で）
        vec4 dD = M * vec4(-gc.z, gc.w, gc.x, -gc.y), dN = M * vec4(gc.x * ce / se, -gc.y * se / ce, gc.z * ce / se, -gc.w * se / ce);
        vec3 D = normalize(dD.xyz - q.xyz * dD.w * c), N = normalize(dN.xyz - q.xyz * dN.w * c), U = cross(N, D);
        float rn = dot(rd, N); rn = abs(rn) < 0.02 ? 0.02 : rn;
        float gu = sqrt(1.0 + pow(dot(rd, U) / rn, 2.0)), px = c / mpp;
        float dl = abs(da) * se * ce * px / gu, sp = DEL * px / gu;
        float th = x1 - se * se * da;                                   // 糸に沿った位置
        float id = mod(j + 0.5, n) + i * 131.0, hh = h11(id);
        // 見える範囲の縁と、手前・遠くの霞
        float ch = acos(clamp(q.w, -1.0, 1.0)), rv = length(pc) / far;
        float f = smoothstep(chi, chi - soft, ch) * exp(-rv * rv * 1.6) * smoothstep(nearT, nearT * 4.0, tc);
        f *= exp(-(tc - te) / (Rc * 2.4 + 1e-6) * 1.1);
        // 糸を流れていく光
        float ph = fract(th / TAU * 2.0 - uTime * (0.012 + 0.02 * hh) + hh * 7.0), pulse = exp(-ph * 9.0) * step(0.35, fract(hh * 5.3));
        float lod = mix(0.16, 1.0, smoothstep(2.0, 16.0, sp));
        float major = mod(i, 4.0) < 0.5 ? 1.0 : 0.55;
        float v = ln(dl, uLinePx) * lod * (0.10 + 0.55 * hh * hh + 2.6 * pulse) * major;
        float film = 0.0028 * major / abs(rn) + 0.03 * pulse * exp(-dl / 3.0);
        vec3 col = hue(eta) * (v + film) * f * T;
        acc += col;
        float l = dot(col, vec3(1.0));
        if (l > gBest) { gBest = l; gHit = gc; gLv = lv; }
        T *= 1.0 - f * (0.055 + 0.08 * v);
      }
    }
    first = false; sP = s; tP = t;
    float r = length(p), fr = fract(s), d = min(fr, 1.0 - fr) * DEL;
    if (s < 1.0) d = (1.0 - s) * DEL; else if (s > NS - 1.0) d = (s - NS + 1.0) * DEL;
    d = max(d, DEL * 0.10);
    t += max(r - tan(max(atan(r) - d * 0.5, -1.4)), 1e-6);            // S³ の角距離 → 射影した空間で進める距離
  }
  // 二本の芯: あなたの糸（η = 0）と、その対極の糸（η = π/2）は、ほかより強く光る
  return acc;
}

void main() {
  vec2 ndc = vNdc + uJit;
  vec4 v4 = uInvProj * vec4(ndc, 1.0, 1.0);
  vec3 rd = normalize((uCamWorld * vec4(normalize(v4.xyz / v4.w), 0.0)).xyz);
  gBest = 0.0; gLv = 0; gHit = vec4(0.0, 0.0, 0.0, 1.0);
  vec3 col = vec3(0.0);
  for (int lv = 0; lv < 2; lv++) if (uP[lv].y > 0.003) col += weave(lv, rd) * uP[lv].y;
  oCol = vec4(col, 0.0);
  oMot = vec4(0.0, 0.0, 1e3, 1.0);
  if (gBest > 0.002) {
    vec4 q = uM[gLv] * gHit, qp = uMp[gLv] * gHit;
    vec3 a = q.xyz / (1.0 + q.w) * uS[gLv].w + uS[gLv].xyz, b = qp.xyz / max(1.0 + qp.w, 1e-3) * uSp[gLv].w + uSp[gLv].xyz;
    vec4 pc = uPrevVP * vec4(b, 1.0);
    oMot = vec4((pc.xy / pc.w - ndc) * 0.5, length(a - uCamPos), 1.0);
  }
}`;

// 光の粒。遠くでは点、近くでは、糸の巻きついた小さな球（＝ひとつ前の全体）に見える
const beadVert = /* glsl */ `
attribute vec3 aB;                 // 面 i, 糸の角 α, 糸の上の位置 θ
uniform mat4 uM; uniform vec4 uS; uniform vec4 uP; uniform float uUnitPx; uniform float uDpr; uniform float uTime; uniform vec3 uCam; uniform float uCtr;
varying vec3 vCol; varying float vA; varying float vPx; varying float vSeed;
${common}
void main() {
  float eta = aB.x * DEL, x1 = aB.z, x2 = aB.y - aB.z;
  vec4 g = vec4(sin(eta) * sin(x2), cos(eta) * sin(x1), sin(eta) * cos(x2), cos(eta) * cos(x1)), q = uM * g;
  float c = 1.0 / max(1.0 + q.w, 1e-4);
  vec3 p = q.xyz * c * uS.w + uS.xyz;
  vec4 mv = viewMatrix * vec4(p, 1.0);
  float z = -mv.z, r = ${BEAD_R.toFixed(7)} * c * uS.w * uUnitPx / max(z, 1e-3) * uDpr;    // 半径（画素）
  float far = uP.w / uS.w, rv = length(q.xyz * c) / far;
  float a = smoothstep(uP.x, uP.x - uP.z, acos(clamp(q.w, -1.0, 1.0))) * exp(-rv * rv * 1.6) * smoothstep(0.10, 0.4, z) * uP.y;
  float h = h21(vec2(aB.x * 7.0 + aB.y * 31.0, aB.z * 17.0));
  bool me = aB.x < 0.5 && abs(aB.z) < 1e-4;
  float px = max(r, 0.85 * uDpr);
  // 奥に何枚も重なって見えるほど、一粒ずつは淡くし、中心を通る薄い一枚（ピントの合う面）と、まれな明るい粒だけを光らせる
  float gap = DEL * 0.5 * uS.w, lay = 2.0 * uP.w / gap, k = smoothstep(6.0, 40.0, lay);
  float foc = exp(-pow((z + (viewMatrix * vec4(uS.xyz, 1.0)).z) / (gap * 4.0), 2.0));
  float many = foc * (0.22 + 0.45 * h) + 1.6 * pow(h, 24.0) * smoothstep(8.0, 2.0, px / uDpr);
  a *= me ? uCtr : mix(0.30 + 0.9 * h * h, many, k) * (0.8 + 0.2 * sin(uTime * (0.5 + h) + h * 60.0));
  // 奥は霞む
  a *= exp(-max(z - 1.0 + 0.3, 0.0) * 1.1);
  a *= min(1.0, pow(r / px, 1.5));
  a *= 1.0 - smoothstep(260.0, 420.0, px);
  gl_Position = a < 0.003 || z < 0.01 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * mv;
  gl_PointSize = min(px * 4.4, 1000.0);
  vPx = px; vA = a; vSeed = h; vCol = me ? vec3(1.0, 0.80, 0.50) * 2.0 : hue(eta);
}`;
const beadFrag = /* glsl */ `
varying vec3 vCol; varying float vA; varying float vPx; varying float vSeed;
uniform float uTime;
void main() {
  vec2 e = (gl_PointCoord - 0.5) * 4.4;                 // 粒の半径 = 1
  float r = length(e), halo = exp(-r * r * 1.6) * 0.55;
  if (r > 2.2) discard;
  float dot_ = exp(-r * r * 2.6) * 1.9;
  vec3 col = vCol * dot_;
  float big = smoothstep(5.0, 22.0, vPx);
  if (big > 0.0) {
    // 糸の球: 手前と奥の面に、斜めに巻きつく線
    float s = 0.0;
    if (r < 1.0) {
      float z = sqrt(1.0 - r * r), a = vSeed * 6.28 + uTime * 0.05, ca = cos(a), sa = sin(a);
      for (int k = 0; k < 2; k++) {
        vec3 n = vec3(e, k == 0 ? z : -z);
        n.xy = mat2(ca, sa, -sa, ca) * n.xy; n.yz = mat2(0.82, 0.57, -0.57, 0.82) * n.yz;
        float u = atan(n.z, n.x) / 6.2831853 * 26.0 + n.y * 7.0, w = fwidth(u) + 1e-4;
        w = min(w, 0.5);
        s += (1.0 - smoothstep(w * 0.4, w * 1.6, abs(fract(u) - 0.5))) * (k == 0 ? 0.30 : 0.12) * (0.4 + 0.6 * r);
      }
      s += 0.05 / (z + 0.12);
    }
    vec3 ball = vCol * (s + halo * 0.5) + vec3(1.0, 0.8, 0.55) * exp(-r * r * 14.0) * 0.8;
    col = mix(col, ball, big);
  }
  gl_FragColor = vec4(col * vA, 1.0);
}`;

const lineVert = /* glsl */ `
attribute vec4 aL;                 // x 角, y 側（±1）, z どちらの芯か
uniform mat4 uM; uniform vec4 uS; uniform vec4 uP; uniform vec2 uRes; uniform float uDpr; uniform float uW;
varying float vD; varying float vA; varying float vT; varying float vK;
vec4 at(float a, out float w) {
  vec4 g = aL.z < 0.5 ? vec4(0.0, sin(a), 0.0, cos(a)) : vec4(sin(a), 0.0, cos(a), 0.0), q = uM * g;
  w = q.w; return projectionMatrix * viewMatrix * vec4(q.xyz / max(1.0 + q.w, 2e-4) * uS.w + uS.xyz, 1.0);
}
void main() {
  float w, w2; vec4 a = at(aL.x, w), b = at(aL.x + 0.004, w2);
  if (b.w < 0.02) b = a;
  vec2 sa = a.xy / a.w * uRes, sb = b.xy / b.w * uRes, d = sb - sa; float l = length(d); d = l > 1e-5 ? d / l : vec2(1.0, 0.0);
  float hw = uW * uDpr;
  gl_Position = a.w < 0.02 ? vec4(2.0, 2.0, 2.0, 1.0) : vec4(a.xy + vec2(-d.y, d.x) * aL.y * hw * 2.0 / uRes * a.w, 0.0, a.w);
  vD = aL.y; vT = aL.x; vK = aL.z;
  float ch = acos(clamp(w, -1.0, 1.0)), far = uP.w / uS.w, rv = tan(min(ch, 3.1) * 0.5) / far;
  vA = smoothstep(uP.x, uP.x - uP.z, ch) * exp(-rv * rv * 1.6) * uP.y * smoothstep(0.05, 0.3, a.w) * exp(-max(a.w - 0.7, 0.0) * 1.0);
}`;
const lineFrag = /* glsl */ `
varying float vD; varying float vA; varying float vT; varying float vK; uniform float uTime; uniform float uW;
void main() {
  float d = abs(vD) * uW, i = clamp(1.35 - d, 0.0, 1.0) + 0.22 * exp(-d * d * 0.10);
  float ph = fract(vT / 6.2831853 * 3.0 - uTime * 0.05);
  gl_FragColor = vec4((vK < 0.5 ? vec3(1.0, 0.66, 0.30) : vec3(0.45, 0.42, 1.0) * 0.8) * i * vA * (0.8 + 2.0 * exp(-ph * 8.0)), 1.0);
}`;

export interface Whole { id: number; M: THREE.Matrix4; ctr: THREE.Vector3; scale: number; chi: number; gain: number; soft: number; far: number; ctrBead: number }

const ADD = { transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending } as const;

export class WeaveLayer {
  pass: Temporal;
  group = new THREE.Group();
  private mat: THREE.ShaderMaterial;
  private beads: THREE.Points[] = [];
  private cores: THREE.Mesh[] = [];
  private prev: { w: Whole[]; vp: THREE.Matrix4 } | null = null;

  constructor() {
    const M4 = () => ({ value: [new THREE.Matrix4(), new THREE.Matrix4()] }), V4 = () => ({ value: [new THREE.Vector4(), new THREE.Vector4()] });
    this.mat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3, vertexShader: fullscreenVert, fragmentShader: frag, depthTest: false, depthWrite: false, blending: THREE.NoBlending,
      uniforms: {
        uInvProj: { value: new THREE.Matrix4() }, uCamWorld: { value: new THREE.Matrix4() }, uCamPos: { value: new THREE.Vector3() }, uPrevVP: { value: new THREE.Matrix4() },
        uJit: { value: new THREE.Vector2() }, uRes: { value: new THREE.Vector2() }, uFrame: { value: 0 }, uTime: { value: 0 }, uPxAng: { value: 0.001 }, uLinePx: { value: 1.1 }, uSteps: { value: 200 },
        uM: M4(), uMp: M4(), uS: V4(), uSp: V4(), uP: V4(),
      },
    });
    this.pass = new Temporal(this.mat, 5);

    const at: number[] = [];
    for (let i = 0; i <= NS; i++) {
      const n = i === 0 || i === NS ? 1 : threadsOn(i);
      for (let j = 0; j < n; j++) for (let m = 0; m < NB; m++) at.push(i, (j / n) * Math.PI * 2, ((m + (j % 2) * 0.5) / NB) * Math.PI * 2);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('aB', new THREE.Float32BufferAttribute(at, 3));
    g.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(at.length), 3));
    // 二本の芯の糸
    const seg = 720, la: number[] = [], ix: number[] = [];
    for (let k = 0; k < 2; k++) for (let s = 0; s <= seg; s++) {
      const a = (s / seg) * Math.PI * 2 - Math.PI, o = la.length / 4;
      la.push(a, -1, k, 0, a, 1, k, 0);
      if (s < seg) ix.push(o, o + 1, o + 2, o + 1, o + 3, o + 2);
    }
    const lg = new THREE.BufferGeometry();
    lg.setAttribute('aL', new THREE.Float32BufferAttribute(la, 4)); lg.setIndex(ix);
    lg.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array((la.length / 4) * 3), 3));
    for (let k = 0; k < 2; k++) {
      const u = { uM: { value: new THREE.Matrix4() }, uS: { value: new THREE.Vector4() }, uP: { value: new THREE.Vector4() }, uDpr: { value: 1 }, uTime: { value: 0 } };
      const pts = new THREE.Points(g, new THREE.ShaderMaterial({ vertexShader: beadVert, fragmentShader: beadFrag, ...ADD, uniforms: { ...u, uUnitPx: { value: 1000 }, uCam: { value: new THREE.Vector3() }, uCtr: { value: 1 } } }));
      const core = new THREE.Mesh(lg, new THREE.ShaderMaterial({ vertexShader: lineVert, fragmentShader: lineFrag, ...ADD, side: THREE.DoubleSide, uniforms: { ...u, uRes: { value: new THREE.Vector2() }, uW: { value: 7 } } }));
      pts.frustumCulled = core.frustumCulled = false; pts.renderOrder = 7; core.renderOrder = 6;
      this.beads.push(pts); this.cores.push(core); this.group.add(core, pts);
    }
    this.group.visible = false;
  }

  /** w[0] 外側の全体, w[1] その一粒になりつつある全体 */
  render(renderer: THREE.WebGLRenderer, cam: THREE.PerspectiveCamera, vp: THREE.Matrix4, w: Whole[], o: { w: number; h: number; unitPx: number; dpr: number; pxAng: number; time: number; fast: boolean }) {
    const u = this.mat.uniforms, pv = this.prev ?? { w, vp };
    u.uInvProj.value.copy(cam.projectionMatrixInverse); u.uCamWorld.value.copy(cam.matrixWorld); u.uCamPos.value.copy(cam.position);
    u.uPrevVP.value.copy(pv.vp); u.uPxAng.value = o.pxAng; u.uTime.value = o.time; u.uSteps.value = o.fast ? 110 : 200; u.uLinePx.value = 1.05 * o.dpr;
    for (let k = 0; k < 2; k++) {
      const a = w[k], b = pv.w.find((x) => x.id === a.id) ?? a;
      u.uM.value[k].copy(a.M); u.uMp.value[k].copy(b.M);
      u.uS.value[k].set(a.ctr.x, a.ctr.y, a.ctr.z, a.scale); u.uSp.value[k].set(b.ctr.x, b.ctr.y, b.ctr.z, b.scale);
      u.uP.value[k].set(a.chi, a.gain, a.soft, a.far);
      for (const m of [this.beads[k], this.cores[k]]) {
        const v = (m.material as THREE.ShaderMaterial).uniforms;
        m.visible = a.gain > 0.003;
        v.uM.value.copy(a.M); v.uS.value.copy(u.uS.value[k]); v.uP.value.copy(u.uP.value[k]); v.uDpr.value = o.dpr; v.uTime.value = o.time;
        if (v.uCtr) { v.uCtr.value = a.ctrBead; v.uUnitPx.value = o.unitPx; } else v.uRes.value.set(o.w, o.h);
      }
    }
    this.group.visible = true;
    this.pass.render(renderer, o.w, o.h, 1);
    this.prev = { w: w.map((a) => ({ ...a, M: a.M.clone(), ctr: a.ctr.clone() })), vp: vp.clone() };
  }
  skip() { this.pass.skip(); this.group.visible = false; this.prev = null; }
}
