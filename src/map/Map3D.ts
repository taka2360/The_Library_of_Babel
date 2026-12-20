import * as THREE from 'three';
import { EffectComposer, RenderPass, EffectPass, BloomEffect, VignetteEffect } from 'postprocessing';
import { A, P, D, H, CEIL, HALL_HW, SHAFT_A, STAIR_X, STAIR_Z, STAIR_R, PASS, lampPositions } from '../world/layout';
import { buildCell, buildShaftCell } from '../world/cell';
import { LOG_LIB_X, LOG_LIB_Y, LOG_LIB_Z, LOG_SIDE, LANDMARKS, UNIVERSE_LOG, sci } from './scale';

// 立体マップの描画。
// 図書館の大きさは 10^611,366 m に達するので、座標は「カメラまでの距離 = 1」の単位（view unit）に毎フレーム換算し、
// CPU 側の倍精度で現在地との差をとってから GPU に渡す。巨大な縮尺では、部屋 → 10^k 室の区画 → … という
// 自己相似な光の格子を重ね、桁が変わっても途切れずに引いていけるようにする。

export const FOV = 38;
const TAN = Math.tan((FOV / 2) * Math.PI / 180);
const LOG_P = Math.log10(P);
const AMBER = new THREE.Color(0.86, 0.64, 0.36);
const COOL = new THREE.Color(0.6, 0.76, 0.8);
const IVORY = new THREE.Color(0.93, 0.89, 0.8);

export interface FrameState {
  Z: number;          // log10(1px あたりの m)（真の値）
  Zr: number;         // 格子の描画に使う値（真の値から整数ぶんずれてよい）
  yaw: number; pitch: number;
  T: { x: number; y: number; z: number };   // 注視点（m）
  player: { x: number; y: number; z: number; yaw: number; r: number; q: number; floor: number };
  target: { sx: number; lx: number; sy: number; ly: number; sz: number; lz: number } | null;
  W: number; H: number; dpr: number; time: number;
}

export interface Label {
  x: number; y: number; text: string; sub?: string; a: number;
  kind: 'land' | 'block' | 'lib' | 'player' | 'target' | 'universe';
  r?: number; behind?: boolean;
}

const smooth = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const band = (x: number, a0: number, a1: number, b0: number, b1: number) => smooth(a0, a1, x) * (1 - smooth(b0, b1, x));

// ───────────── 部屋（実寸の建築模型） ─────────────

const roomVert = /* glsl */ `
attribute float aMat;
attribute vec3 aOff;
uniform vec3 uOrigin;
uniform float uScale;
varying vec3 vRel; varying vec3 vLocal; varying vec3 vN; varying float vMat; varying vec2 vUv;
void main() {
  vLocal = position;
  vec3 rel = position + aOff + uOrigin;
  vRel = rel; vN = normal; vMat = aMat; vUv = uv;
  gl_Position = projectionMatrix * viewMatrix * vec4(rel * uScale, 1.0);
}`;

const roomFrag = /* glsl */ `
uniform float uCut; uniform float uFade; uniform float uDpr; uniform float uTime;
uniform vec3 uLamp0; uniform vec3 uLamp1; uniform float uRadius; uniform vec3 uFogColor;
varying vec3 vRel; varying vec3 vLocal; varying vec3 vN; varying float vMat; varying vec2 vUv;
// 製図の模型らしく、色数を絞ったオリーブ灰の諧調で
vec3 matColor(float m) {
  if (m < 0.5) return vec3(0.215, 0.212, 0.185);  // 漆喰
  if (m < 1.5) return vec3(0.17, 0.165, 0.14);    // 木
  if (m < 2.5) return vec3(0.30, 0.28, 0.23);     // 本
  if (m < 3.5) return vec3(0.36, 0.34, 0.29);     // 真鍮（手すり）
  if (m < 4.5) return vec3(1.05, 0.78, 0.45);     // ランプ
  if (m < 5.5) return vec3(0.255, 0.252, 0.22);   // 床
  if (m < 6.5) return vec3(0.52, 0.6, 0.58);      // 鏡
  if (m < 7.5) return vec3(0.12, 0.12, 0.105);    // 天井
  if (m < 8.5) return vec3(0.14, 0.135, 0.115);   // 濃い木
  if (m < 9.5) return vec3(0.16, 0.155, 0.13);    // 本の壁
  return vec3(0.23, 0.228, 0.2);                  // 石
}
void main() {
  if (vRel.y > uCut) discard;
  // 床だけを面として描き、ほかはすべて線画に任せる
  if (!gl_FrontFacing || vMat < 4.5 || vMat > 5.5) discard;
  float rr = length(vRel.xz) / uRadius;
  float edge = smoothstep(1.0, 0.8, rr);
  float depth = max(0.0, uCut - vRel.y - 1.2);
  float fog = exp(-depth / 9.0);
  float dth = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  if (edge * uFade < dth) discard;
  vec3 base = matColor(vMat);
  vec3 d0 = vLocal - uLamp0, d1 = vLocal - uLamp1;
  float lamp = exp(-dot(d0, d0) / 3.0) + exp(-dot(d1, d1) / 3.0);
  vec3 c = base + base * lamp * vec3(0.55, 0.38, 0.16);
  // 色は sRGB で考えて、出力前に線形へ
  gl_FragColor = vec4(pow(mix(uFogColor, c, fog), vec3(2.2)), 1.0);
}`;

// 建築の稜線（細い線画）
const edgeVert = /* glsl */ `
attribute vec3 aOff;
uniform vec3 uOrigin; uniform float uScale;
varying vec3 vRel;
void main() {
  vec3 rel = position + aOff + uOrigin;
  vRel = rel;
  gl_Position = projectionMatrix * viewMatrix * vec4(rel * uScale, 1.0);
}`;
const edgeFrag = /* glsl */ `
uniform float uCut; uniform float uFade; uniform float uRadius; uniform float uAlpha; uniform vec3 uColor; uniform float uAbove;
varying vec3 vRel;
void main() {
  // uAbove = 1: 切断面より上の部屋（線だけで、上へ行くほど淡く）
  if (uAbove < 0.5) { if (vRel.y > uCut + 0.01) discard; }
  else if (vRel.y < uCut - 0.01) discard;
  float rr = length(vRel.xz) / uRadius;
  float a = smoothstep(1.0, 0.8, rr) * uFade * uAlpha * exp(-max(0.0, uCut - vRel.y - 1.2) / 7.0) * exp(-max(0.0, vRel.y - uCut) / 3.2);
  gl_FragColor = vec4(pow(uColor, vec3(2.2)) * a, 1.0);
}`;

// ───────────── 蜂の巣（階ごとの平面輪郭） ─────────────

const combVert = /* glsl */ `
attribute vec3 aOff;
uniform vec3 uOrigin; uniform float uScale; uniform float uRadius; uniform float uCut;
varying float vA;
void main() {
  vec3 rel = position + aOff + uOrigin;
  float rr = length(rel.xz) / uRadius;
  vA = smoothstep(1.0, 0.1, rr) * exp(-max(0.0, uCut - rel.y) / 9.0) * (rel.y > uCut ? 0.0 : 1.0);
  gl_Position = projectionMatrix * viewMatrix * vec4(rel * uScale, 1.0);
}`;
const combFrag = /* glsl */ `
uniform float uAlpha; uniform vec3 uColor; varying float vA;
void main() { gl_FragColor = vec4(uColor * vA * uAlpha, 1.0); }`;

// ───────────── 光の格子（10^k 室ごと） ─────────────

const latVert = /* glsl */ `
attribute vec3 aIdx;
uniform vec3 uStep; uniform vec3 uFrac; uniform float uN; uniform float uAlpha; uniform float uSize;
uniform vec3 uBox; uniform float uDpr; uniform float uCut; uniform float uGhost; uniform vec3 uSeed; uniform float uJitter;
varying float vA; varying vec3 vCol;
vec3 h3(vec3 p) { p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.xxy + p.yxx) * p.zyx); }
void main() {
  vec3 g = aIdx - uFrac + (h3(aIdx + uSeed) - 0.5) * uJitter;
  vec3 p = g * uStep;
  float r = length(g) / uN;
  float a = uAlpha * smoothstep(1.0, 0.45, r);
  if (abs(p.x) > uBox.x || abs(p.y) > uBox.y || abs(p.z) > uBox.z) a = 0.0;
  if (p.y > uCut) a *= uGhost;
  vec3 q = aIdx + uSeed;
  float h = fract(sin(dot(q, vec3(12.9898, 78.233, 37.719))) * 43758.5453);
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  float d = max(-mv.z, 1e-4);
  a *= (0.45 + 0.9 * h) * smoothstep(0.12, 0.7, d) * clamp(1.2 / d, 0.15, 1.2);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = a < 0.004 ? 0.0 : clamp(uSize * uDpr / d, 1.0, 8.0 * uDpr);
  vA = a;
  vCol = mix(vec3(0.95, 0.66, 0.34), vec3(1.0, 0.9, 0.74), h * h);
}`;
const latFrag = /* glsl */ `
varying float vA; varying vec3 vCol;
void main() {
  vec2 c = gl_PointCoord - 0.5;
  float f = exp(-dot(c, c) * 18.0);
  gl_FragColor = vec4(vCol * f * vA, 1.0);
}`;

// ───────────── 最大縮尺: 四次元の超立方体 ─────────────
// 図書館の立方体を、四次元の超立方体の「内側の胞」とみなして、w 軸を含む面で回す。
// 辺は 3-球面へ向けて膨らませ、四次元の透視で三次元へ落とす。
const tesVert = /* glsl */ `
attribute float aW;
#ifdef FLOW
attribute vec4 aB; attribute float aPh;
#else
attribute float aKind;
#endif
uniform mat4 uRot; uniform vec3 uS; uniform float uD; uniform float uCurve; uniform float uTime; uniform float uDpr;
varying float vA; varying float vK;
void main() {
  vec4 c = vec4(position, aW);
#ifdef FLOW
  float t = fract(aPh + uTime * 0.09);
  c = mix(c, aB, t);
  vK = 1.0 - abs(t * 2.0 - 1.0);
#else
  vK = aKind;
#endif
  vec4 p = mix(c, normalize(c) * 2.0, uCurve);
  p = uRot * p;
  vec3 q = p.xyz / (uD - p.w);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(q * uS, 1.0);
  vA = mix(0.22, 1.0, smoothstep(-2.0, 1.6, p.w));
#ifdef FLOW
  gl_PointSize = uDpr * (2.0 + 4.5 * vA);
#endif
}`;
const tesFrag = /* glsl */ `
uniform float uAlpha; uniform vec3 uEdge; uniform vec3 uGrid; uniform float uGridA;
varying float vA; varying float vK;
void main() {
#ifdef FLOW
  vec2 c = gl_PointCoord - 0.5;
  float f = exp(-dot(c, c) * 16.0);
  gl_FragColor = vec4(mix(uEdge, vec3(1.0, 0.92, 0.8), f * f) * f * vA * uAlpha * 1.6 * (0.3 + 0.7 * smoothstep(0.0, 0.25, vK)), 1.0);
#else
  vec3 col = mix(uGrid * uGridA, uEdge, vK);
  gl_FragColor = vec4(col * vA * uAlpha, 1.0);
#endif
}`;

// ───────────── 図書館全体の体積の光 ─────────────

const volVert = /* glsl */ `
varying vec3 vW;
void main() { vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`;
const volFrag = /* glsl */ `
uniform vec3 uHalf; uniform vec3 uCam; uniform float uAlpha; uniform float uDpr; uniform float uTime;
varying vec3 vW;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
void main() {
  vec3 rd = normalize(vW - uCam);
  vec3 inv = 1.0 / rd;
  vec3 t0 = (-uHalf - uCam) * inv, t1 = (uHalf - uCam) * inv;
  vec3 tn = min(t0, t1), tf = max(t0, t1);
  float a = max(max(tn.x, tn.y), max(tn.z, 0.0)), b = min(min(tf.x, tf.y), tf.z);
  float th = max(0.0, b - a) / length(uHalf);
  float glow = 1.0 - exp(-th * 1.6);
  vec2 px = floor(gl_FragCoord.xy / max(1.0, uDpr));
  float h = hash(px);
  float tw = 0.6 + 0.4 * sin(uTime * (1.0 + h * 3.0) + h * 40.0);
  float spark = step(0.982, h) * tw * glow * 1.6;
  vec3 c = vec3(0.92, 0.64, 0.33) * glow * 0.4 + vec3(1.0, 0.88, 0.7) * spark;
  gl_FragColor = vec4(c * uAlpha, 1.0);
}`;

function lineMat(color: THREE.Color) {
  return new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false });
}
function pointsMat(color: THREE.Color, size: number) {
  return new THREE.PointsMaterial({ color, size, sizeAttenuation: false, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, vertexColors: true });
}

/** 単位球の経緯線 */
function globeGeo(lat = 9, lon = 18, seg = 96) {
  const p: number[] = [];
  for (let i = 1; i < lat; i++) {
    const ph = (i / lat) * Math.PI, y = Math.cos(ph), r = Math.sin(ph);
    for (let j = 0; j < seg; j++) {
      const a = (j / seg) * Math.PI * 2, b = ((j + 1) / seg) * Math.PI * 2;
      p.push(Math.cos(a) * r, y, Math.sin(a) * r, Math.cos(b) * r, y, Math.sin(b) * r);
    }
  }
  for (let j = 0; j < lon; j++) {
    const a = (j / lon) * Math.PI * 2;
    for (let i = 0; i < seg / 2; i++) {
      const p0 = (i / (seg / 2)) * Math.PI, p1 = ((i + 1) / (seg / 2)) * Math.PI;
      p.push(Math.sin(p0) * Math.cos(a), Math.cos(p0), Math.sin(p0) * Math.sin(a), Math.sin(p1) * Math.cos(a), Math.cos(p1), Math.sin(p1) * Math.sin(a));
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  return g;
}
/** 水平の円（半径のリスト） */
function ringsGeo(radii: number[], seg = 160) {
  const p: number[] = [];
  for (const r of radii) for (let j = 0; j < seg; j++) {
    const a = (j / seg) * Math.PI * 2, b = ((j + 1) / seg) * Math.PI * 2;
    p.push(Math.cos(a) * r, 0, Math.sin(a) * r, Math.cos(b) * r, 0, Math.sin(b) * r);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  return g;
}
function rand(seed: number) { let s = seed >>> 0; return () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function gauss(r: () => number) { return Math.sqrt(-2 * Math.log(r() + 1e-9)) * Math.cos(2 * Math.PI * r()); }

/** 渦巻銀河の点群（半径 1） */
function galaxyGeo(n = 42000) {
  const r = rand(7), p: number[] = [], c: number[] = [];
  for (let i = 0; i < n; i++) {
    const core = r() < 0.18;
    let x: number, y: number, z: number;
    if (core) { x = gauss(r) * 0.09; z = gauss(r) * 0.06; y = gauss(r) * 0.035; }
    else {
      const arm = Math.floor(r() * 4), d = Math.pow(r(), 0.7) * 0.95 + 0.05;
      const a = arm * (Math.PI / 2) + Math.log(d / 0.05) * 1.9 + gauss(r) * 0.22 / (0.4 + d);
      x = Math.cos(a) * d + gauss(r) * 0.025; z = Math.sin(a) * d + gauss(r) * 0.025; y = gauss(r) * 0.012 * (1.2 - d);
    }
    p.push(x, y, z);
    const k = core ? 1 : 0.55 + 0.45 * r();
    c.push(core ? 0.55 : 0.64 * k, core ? 0.45 : 0.76 * k, core ? 0.32 : 0.9 * k);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(c, 3));
  return g;
}
/** 宇宙の大規模構造らしい点群（半径 1 の球） */
function cosmicGeo(n = 26000) {
  const r = rand(11), p: number[] = [], c: number[] = [];
  const nodes: THREE.Vector3[] = [];
  for (let i = 0; i < 90; i++) {
    const v = new THREE.Vector3(r() * 2 - 1, r() * 2 - 1, r() * 2 - 1);
    if (v.length() <= 1) nodes.push(v); else i--;
  }
  for (let i = 0; i < n; i++) {
    const a = nodes[Math.floor(r() * nodes.length)];
    let v: THREE.Vector3;
    if (r() < 0.35) v = a.clone().add(new THREE.Vector3(gauss(r), gauss(r), gauss(r)).multiplyScalar(0.03));
    else {
      // 近い節点どうしをつなぐ糸
      let b = nodes[0], bd = 9;
      for (const q of nodes) { const d = q.distanceTo(a) + r() * 0.25; if (q !== a && d < bd) { bd = d; b = q; } }
      v = a.clone().lerp(b, r()).add(new THREE.Vector3(gauss(r), gauss(r), gauss(r)).multiplyScalar(0.012));
    }
    if (v.length() > 1) continue;
    p.push(v.x, v.y, v.z);
    const k = 0.5 + 0.5 * r();
    c.push(0.6 * k, 0.74 * k, 0.86 * k);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(c, 3));
  return g;
}

interface Land { name: string; log: number; obj: THREE.Object3D; mats: THREE.Material[]; flat?: boolean }

export class Map3D {
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(FOV, 1, 0.002, 400);
  private composer: EffectComposer;
  private bloom: BloomEffect;
  labels: Label[] = [];
  /** 1 view unit が何 m か（log10） */
  logUnit = 0;

  // 部屋
  private rooms: { group: THREE.Group; mat: THREE.ShaderMaterial; edgeMat: THREE.ShaderMaterial; edgeLowMat: THREE.ShaderMaterial; edgeCutMat: THREE.ShaderMaterial; edgeUpMat: THREE.ShaderMaterial } | null = null;
  private roomR = 6; private roomQ = 7; private lowFloors = 14; private upFloors = 3;
  // 現在いる六角形の金色の印
  private here: THREE.Group; private hereFill: THREE.Mesh; private hereLine: THREE.LineSegments; private hereGlow: THREE.LineSegments;
  private bgOlive = new THREE.Color().setRGB(0.105, 0.104, 0.088, THREE.SRGBColorSpace);
  // 蜂の巣
  private comb: THREE.LineSegments; private combMat: THREE.ShaderMaterial;
  private combR = 44; private combFloors = 2;
  // 格子
  private lattice: THREE.Points[] = [];
  private latN = 20;
  // 区画の箱
  private boxes: THREE.LineSegments[] = [];
  // 図書館の外周
  private lib: THREE.Group; private libEdges: THREE.LineSegments; private libVol: THREE.Mesh; private libVolMat: THREE.ShaderMaterial;
  private libTicks: THREE.LineSegments;
  private tes: THREE.Group; private tesMat: THREE.ShaderMaterial; private tesFlowMat: THREE.ShaderMaterial;
  private tesRot = 0; private tesLast = 0; private tesD = 3.4;
  // 比較の目印
  private lands: Land[] = [];
  // 現在地
  private beacon: THREE.Line; private arrow: THREE.Mesh; private pulse: THREE.LineLoop;
  private tBeacon: THREE.Line; private tMark: THREE.LineSegments;
  private lampLocal = lampPositions().map((p) => new THREE.Vector3(...p));

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', stencil: false });
    this.renderer.setClearColor(0x000000, 1);
    this.scene.background = new THREE.Color(0.006, 0.005, 0.004);
    this.composer = new EffectComposer(this.renderer, { frameBufferType: THREE.HalfFloatType, multisampling: 4 });
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new BloomEffect({ intensity: 0.6, luminanceThreshold: 0.5, luminanceSmoothing: 0.3, mipmapBlur: true, radius: 0.78 });
    this.composer.addPass(new EffectPass(this.camera, this.bloom, new VignetteEffect({ darkness: 0.62, offset: 0.28 })));

    // 蜂の巣
    {
      const seg: number[] = [];
      const hx = (ap: number) => Array.from({ length: 6 }, (_, i) => { const a = Math.PI / 6 + (i * Math.PI) / 3, r = ap / Math.cos(Math.PI / 6); return [Math.cos(a) * r, Math.sin(a) * r]; });
      const h = hx(A), s = hx(SHAFT_A);
      for (let i = 0; i < 6; i++) {
        const a = h[i], b = h[(i + 1) % 6];
        seg.push(a[0], 0, a[1], b[0], 0, b[1]);
      }
      for (const z of [HALL_HW, -HALL_HW]) seg.push(A, 0, z, P - A, 0, z);
      for (const x of [PASS.x0, PASS.x1]) seg.push(x, 0, HALL_HW, x, 0, D - HALL_HW);
      const base = new THREE.BufferGeometry();
      base.setAttribute('position', new THREE.Float32BufferAttribute(seg, 3));
      const ig = new THREE.InstancedBufferGeometry();
      ig.setAttribute('position', base.getAttribute('position'));
      const offs: number[] = [];
      for (let f = 0; f > -this.combFloors; f--) for (let q = -this.combR; q <= this.combR; q++) for (let r = -this.combR; r <= this.combR; r++) offs.push(r * P, f * H, q * D);
      ig.setAttribute('aOff', new THREE.InstancedBufferAttribute(new Float32Array(offs), 3));
      ig.instanceCount = offs.length / 3;
      this.combMat = new THREE.ShaderMaterial({
        vertexShader: combVert, fragmentShader: combFrag, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
        uniforms: { uOrigin: { value: new THREE.Vector3() }, uScale: { value: 1 }, uRadius: { value: 100 }, uCut: { value: 0 }, uAlpha: { value: 0 }, uColor: { value: IVORY.clone().multiplyScalar(0.2) } },
      });
      this.comb = new THREE.LineSegments(ig, this.combMat);
      this.comb.frustumCulled = false;
      this.scene.add(this.comb);
    }

    // 格子
    {
      const n = this.latN, idx: number[] = [];
      for (let i = -n; i <= n; i++) for (let j = -n; j <= n; j++) for (let k = -n; k <= n; k++) if (i * i + j * j + k * k <= n * n * 1.02) idx.push(i, j, k);
      const g = new THREE.BufferGeometry();
      g.setAttribute('aIdx', new THREE.Float32BufferAttribute(idx, 3));
      g.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(idx.length), 3));
      for (let l = 0; l < 4; l++) {
        const m = new THREE.ShaderMaterial({
          vertexShader: latVert, fragmentShader: latFrag, transparent: true, depthWrite: false, depthTest: true, blending: THREE.AdditiveBlending,
          uniforms: {
            uStep: { value: new THREE.Vector3(1, 1, 1) }, uFrac: { value: new THREE.Vector3() }, uN: { value: n }, uAlpha: { value: 0 },
            uSize: { value: 2 }, uBox: { value: new THREE.Vector3(1e9, 1e9, 1e9) }, uDpr: { value: 1 }, uCut: { value: 1e9 }, uGhost: { value: 1 },
            uSeed: { value: new THREE.Vector3() }, uJitter: { value: 0 },
          },
        });
        const pts = new THREE.Points(g, m);
        pts.frustumCulled = false;
        this.lattice.push(pts);
        this.scene.add(pts);
      }
    }

    // 区画の箱（角の鉤と、辺の細線）
    {
      const e = new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1));
      const k = 0.12, cp: number[] = [];
      for (const sx of [-0.5, 0.5]) for (const sy of [-0.5, 0.5]) for (const sz of [-0.5, 0.5]) {
        cp.push(sx, sy, sz, sx - Math.sign(sx) * k, sy, sz, sx, sy, sz, sx, sy - Math.sign(sy) * k, sz, sx, sy, sz, sx, sy, sz - Math.sign(sz) * k);
      }
      const corners = new THREE.BufferGeometry();
      corners.setAttribute('position', new THREE.Float32BufferAttribute(cp, 3));
      for (let l = 0; l < 4; l++) {
        const b = new THREE.LineSegments(e, lineMat(IVORY));
        const c = new THREE.LineSegments(corners, lineMat(IVORY));
        b.add(c);
        b.frustumCulled = false; c.frustumCulled = false;
        this.boxes.push(b);
        this.scene.add(b);
      }
    }

    // 図書館の外周
    {
      this.lib = new THREE.Group();
      this.libEdges = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1)), lineMat(IVORY));
      this.libVolMat = new THREE.ShaderMaterial({
        vertexShader: volVert, fragmentShader: volFrag, transparent: true, depthWrite: false, depthTest: false, side: THREE.BackSide, blending: THREE.AdditiveBlending,
        uniforms: { uHalf: { value: new THREE.Vector3() }, uCam: { value: new THREE.Vector3() }, uAlpha: { value: 0 }, uDpr: { value: 1 }, uTime: { value: 0 } },
      });
      this.libVol = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), this.libVolMat);
      this.libVol.renderOrder = -1;
      // 面に刻む目盛り（各辺を 10 等分）
      const tp: number[] = [];
      for (let i = 1; i < 10; i++) {
        const t = -0.5 + i / 10;
        for (const [sy, sz] of [[-0.5, -0.5], [-0.5, 0.5], [0.5, -0.5], [0.5, 0.5]]) tp.push(t, sy, sz, t, sy * 0.985, sz * 0.985);
        for (const [sx, sz] of [[-0.5, -0.5], [-0.5, 0.5], [0.5, -0.5], [0.5, 0.5]]) tp.push(sx, t, sz, sx * 0.985, t, sz * 0.985);
        for (const [sx, sy] of [[-0.5, -0.5], [-0.5, 0.5], [0.5, -0.5], [0.5, 0.5]]) tp.push(sx, sy, t, sx * 0.985, sy * 0.985, t);
      }
      const tg = new THREE.BufferGeometry();
      tg.setAttribute('position', new THREE.Float32BufferAttribute(tp, 3));
      this.libTicks = new THREE.LineSegments(tg, lineMat(IVORY));
      this.lib.add(this.libVol, this.libEdges, this.libTicks);
      this.lib.children.forEach((c) => (c.frustumCulled = false));
      this.scene.add(this.lib);
    }

    // 最大縮尺の超立方体
    {
      // 4 次元の頂点 (±1)^4。辺（32 本）と、24 枚の正方形の面に引く 10 等分の線
      const pos: number[] = [], wv: number[] = [], kind: number[] = [];
      const SEG = 36;
      const curve = (a: number[], b: number[], k: number) => {
        for (let i = 0; i < SEG; i++) {
          for (const t of [i / SEG, (i + 1) / SEG]) {
            pos.push(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t);
            wv.push(a[3] + (b[3] - a[3]) * t); kind.push(k);
          }
        }
      };
      const verts: number[][] = [];
      for (let i = 0; i < 16; i++) verts.push([0, 1, 2, 3].map((b) => ((i >> b) & 1 ? 1 : -1)));
      const edges: [number[], number[]][] = [];
      for (let i = 0; i < 16; i++) for (let b = 0; b < 4; b++) { const j = i ^ (1 << b); if (j > i) edges.push([verts[i], verts[j]]); }
      for (const [a, b] of edges) curve(a, b, 1);
      const grid: [number[], number[]][] = [];
      for (let i = 0; i < 4; i++) for (let j = i + 1; j < 4; j++) {
        const fixed = [0, 1, 2, 3].filter((x) => x !== i && x !== j);
        for (const f0 of [-1, 1]) for (const f1 of [-1, 1]) {
          for (let g = 1; g < 5; g++) {
            const t = -1 + g / 2.5;
            for (const [along, across] of [[i, j], [j, i]]) {
              const a = [0, 0, 0, 0], b = [0, 0, 0, 0];
              a[fixed[0]] = b[fixed[0]] = f0; a[fixed[1]] = b[fixed[1]] = f1;
              a[across] = b[across] = t; a[along] = -1; b[along] = 1;
              grid.push([a, b]);
            }
          }
        }
      }
      for (const [a, b] of grid) curve(a, b, 0);
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('aW', new THREE.Float32BufferAttribute(wv, 1));
      g.setAttribute('aKind', new THREE.Float32BufferAttribute(kind, 1));
      const uni = () => ({
        uRot: { value: new THREE.Matrix4() }, uS: { value: new THREE.Vector3(1, 1, 1) }, uD: { value: this.tesD }, uCurve: { value: 0 },
        uTime: { value: 0 }, uDpr: { value: 1 }, uAlpha: { value: 0 }, uGridA: { value: 0.22 },
        uEdge: { value: new THREE.Color().setRGB(1.0, 0.74, 0.42, THREE.SRGBColorSpace) },
        uGrid: { value: new THREE.Color().setRGB(0.86, 0.8, 0.68, THREE.SRGBColorSpace) },
      });
      this.tesMat = new THREE.ShaderMaterial({ vertexShader: tesVert, fragmentShader: tesFrag, transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending, uniforms: uni() });
      // 辺と格子線の上を流れる光（内の胞から外の胞へ、裏返って戻ってくる）
      const fp: number[] = [], fw: number[] = [], fb: number[] = [], fph: number[] = [];
      const paths = [...edges, ...edges, ...edges, ...grid.filter((_, i) => i % 3 === 0)];
      for (let n = 0; n < 2400; n++) {
        let [a, b] = paths[Math.floor(Math.random() * paths.length)];
        if (Math.random() < 0.5) [a, b] = [b, a];
        fp.push(a[0], a[1], a[2]); fw.push(a[3]); fb.push(...b); fph.push(Math.random());
      }
      const fg = new THREE.BufferGeometry();
      fg.setAttribute('position', new THREE.Float32BufferAttribute(fp, 3));
      fg.setAttribute('aW', new THREE.Float32BufferAttribute(fw, 1));
      fg.setAttribute('aB', new THREE.Float32BufferAttribute(fb, 4));
      fg.setAttribute('aPh', new THREE.Float32BufferAttribute(fph, 1));
      this.tesFlowMat = new THREE.ShaderMaterial({ vertexShader: tesVert, fragmentShader: tesFrag, defines: { FLOW: 1 }, transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending, uniforms: uni() });
      this.tes = new THREE.Group();
      const ls = new THREE.LineSegments(g, this.tesMat), pts = new THREE.Points(fg, this.tesFlowMat);
      ls.frustumCulled = false; pts.frustumCulled = false;
      this.tes.add(ls, pts);
      this.tes.visible = false;
      this.scene.add(this.tes);
    }

    // 比較の目印（現在地を中心に、実寸）
    {
      const add = (name: string, obj: THREE.Object3D, flat = false) => {
        const l = LANDMARKS.find((x) => x.name === name)!;
        const mats: THREE.Material[] = [];
        obj.traverse((o) => { const m = (o as THREE.Mesh).material as THREE.Material | undefined; if (m) mats.push(m); o.frustumCulled = false; });
        this.lands.push({ name, log: l.log, obj, mats, flat });
        this.scene.add(obj);
      };
      add('大聖堂', new THREE.LineSegments(ringsGeo([0.5], 96), lineMat(COOL)), true);
      add('都市', new THREE.LineSegments(ringsGeo([0.5, 0.36, 0.22], 128), lineMat(COOL)), true);
      add('地球', new THREE.LineSegments(globeGeo(9, 18), lineMat(COOL)));
      add('太陽', new THREE.LineSegments(globeGeo(10, 20), lineMat(new THREE.Color(1.0, 0.8, 0.5))));
      const orbits = [0.387, 0.723, 1, 1.524, 5.2, 9.58, 19.2, 30.05].map((au) => (au / 30.05) * 0.5);
      add('太陽系', new THREE.LineSegments(ringsGeo(orbits, 200), lineMat(COOL)), true);
      add('最も近い恒星まで', new THREE.LineSegments(ringsGeo([1], 200), lineMat(COOL)), true);
      {
        const g = new THREE.Group();
        const pts = new THREE.Points(galaxyGeo(), pointsMat(new THREE.Color(1, 1, 1), 1.6));
        pts.scale.setScalar(0.5);
        g.add(pts);
        add('天の川銀河', g, true);
      }
      add('局所銀河群', new THREE.LineSegments(globeGeo(6, 12, 64), lineMat(COOL)));
      {
        const g = new THREE.Group();
        const s = new THREE.LineSegments(globeGeo(8, 16, 96), lineMat(COOL)); s.scale.setScalar(0.5);
        const pts = new THREE.Points(cosmicGeo(), pointsMat(new THREE.Color(1, 1, 1), 1.4)); pts.scale.setScalar(0.5);
        g.add(s, pts);
        add('観測可能な宇宙', g);
      }
    }

    // 現在地: 光の柱・矢印・波紋
    {
      const bg = new THREE.BufferGeometry();
      bg.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0, 1, 0], 3));
      bg.setAttribute('color', new THREE.Float32BufferAttribute([0.95, 0.72, 0.42, 0, 0, 0], 3));
      this.beacon = new THREE.Line(bg, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false }));
      this.tBeacon = new THREE.Line(bg, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false, color: COOL }));
      const ag = new THREE.BufferGeometry();
      ag.setAttribute('position', new THREE.Float32BufferAttribute([0.9, 0, 0, -0.55, 0, 0.55, -0.25, 0, 0, 0.9, 0, 0, -0.25, 0, 0, -0.55, 0, -0.55], 3));
      this.arrow = new THREE.Mesh(ag, new THREE.MeshBasicMaterial({ color: new THREE.Color().setRGB(1.0, 0.93, 0.8, THREE.SRGBColorSpace), side: THREE.DoubleSide, depthTest: false, transparent: true }));
      this.arrow.renderOrder = 10;
      const pg = new THREE.BufferGeometry().setFromPoints(Array.from({ length: 64 }, (_, i) => new THREE.Vector3(Math.cos((i / 64) * Math.PI * 2), 0, Math.sin((i / 64) * Math.PI * 2))));
      this.pulse = new THREE.LineLoop(pg, new THREE.LineBasicMaterial({ color: AMBER, transparent: true, depthTest: false, blending: THREE.AdditiveBlending }));
      const tm: number[] = [];
      for (const [a, b] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) tm.push(a * 0.4, 0, b * 0.4, a, 0, b);
      for (let i = 0; i < 4; i++) { const a = (i / 4) * Math.PI * 2 + Math.PI / 4, c = ((i + 1) / 4) * Math.PI * 2 + Math.PI / 4; tm.push(Math.cos(a) * 0.5, 0, Math.sin(a) * 0.5, Math.cos(c) * 0.5, 0, Math.sin(c) * 0.5); }
      const tmg = new THREE.BufferGeometry(); tmg.setAttribute('position', new THREE.Float32BufferAttribute(tm, 3));
      this.tMark = new THREE.LineSegments(tmg, new THREE.LineBasicMaterial({ color: COOL, transparent: true, depthTest: false, blending: THREE.AdditiveBlending }));
      for (const o of [this.beacon, this.tBeacon, this.arrow, this.pulse, this.tMark]) { o.frustumCulled = false; o.renderOrder = 10; this.scene.add(o); }
    }

    // 現在の六角形: 金色の床と輪郭
    {
      const hexR = (ap: number) => ap / Math.cos(Math.PI / 6);
      const hexAt = (ap: number, i: number): [number, number] => { const a = Math.PI / 6 + (i * Math.PI) / 3; return [Math.cos(a) * hexR(ap), Math.sin(a) * hexR(ap)]; };
      const shape = new THREE.Shape();
      for (let i = 0; i <= 6; i++) { const [x, y] = hexAt(A - 0.06, i); if (i === 0) shape.moveTo(x, y); else shape.lineTo(x, y); }
      const hole = new THREE.Path();
      for (let i = 0; i <= 6; i++) { const [x, y] = hexAt(SHAFT_A + 0.14, i); if (i === 0) hole.moveTo(x, y); else hole.lineTo(x, y); }
      shape.holes.push(hole);
      const g = new THREE.ShapeGeometry(shape);
      g.rotateX(Math.PI / 2);
      this.hereFill = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: new THREE.Color().setRGB(0.8, 0.56, 0.27, THREE.SRGBColorSpace), transparent: true, opacity: 0.5, side: THREE.DoubleSide, depthWrite: false }));
      const lp: number[] = [];
      for (const ap of [A - 0.06, SHAFT_A + 0.14, A + 0.25]) for (let i = 0; i < 6; i++) { const a = hexAt(ap, i), b = hexAt(ap, i + 1); lp.push(a[0], 0, a[1], b[0], 0, b[1]); }
      const lg = new THREE.BufferGeometry(); lg.setAttribute('position', new THREE.Float32BufferAttribute(lp, 3));
      this.hereLine = new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ color: new THREE.Color().setRGB(0.98, 0.8, 0.52, THREE.SRGBColorSpace), transparent: true, opacity: 0.9, depthWrite: false }));
      // 遠くからでも分かる、外側の光る輪
      const gp: number[] = [];
      for (let i = 0; i < 6; i++) { const a = hexAt(1, i), b = hexAt(1, i + 1); gp.push(a[0], 0, a[1], b[0], 0, b[1]); }
      const gg = new THREE.BufferGeometry(); gg.setAttribute('position', new THREE.Float32BufferAttribute(gp, 3));
      this.hereGlow = new THREE.LineSegments(gg, new THREE.LineBasicMaterial({ color: new THREE.Color(1.0, 0.78, 0.45), transparent: true, opacity: 0, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending }));
      this.here = new THREE.Group();
      this.here.add(this.hereFill, this.hereLine);
      this.here.children.forEach((c) => { c.frustumCulled = false; c.renderOrder = 2; });
      this.hereGlow.frustumCulled = false; this.hereGlow.renderOrder = 11;
      this.scene.add(this.here, this.hereGlow);
    }
  }

  /** 建築模型は重いので、最初に部屋が見える縮尺になったときに作る */
  private buildRooms() {
    const mk = (src: THREE.BufferGeometry, offs: number[]) => {
      const ig = new THREE.InstancedBufferGeometry();
      for (const n of ['position', 'normal', 'uv', 'aMat']) ig.setAttribute(n, src.getAttribute(n));
      if (src.index) ig.index = src.index;
      ig.setAttribute('aOff', new THREE.InstancedBufferAttribute(new Float32Array(offs), 3));
      ig.instanceCount = offs.length / 3;
      return ig;
    };
    const top: number[] = [], low: number[] = [], up: number[] = [];
    for (let q = -this.roomQ; q <= this.roomQ; q++) for (let r = -this.roomR; r <= this.roomR; r++) {
      top.push(r * P, 0, q * D);
      for (let f = 1; f <= this.lowFloors; f++) low.push(r * P, -f * H, q * D);
      for (let f = 0; f <= this.upFloors; f++) up.push(r * P, f * H, q * D);
    }
    const mat = new THREE.ShaderMaterial({
      vertexShader: roomVert, fragmentShader: roomFrag, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1,
      uniforms: {
        uOrigin: { value: new THREE.Vector3() }, uScale: { value: 1 }, uCut: { value: 1.7 }, uFade: { value: 1 }, uDpr: { value: 1 }, uTime: { value: 0 },
        uLamp0: { value: this.lampLocal[0] }, uLamp1: { value: this.lampLocal[1] }, uRadius: { value: 60 }, uFogColor: { value: this.bgOlive.clone() },
      },
    });
    const mkEdgeMat = (alpha: number) => new THREE.ShaderMaterial({
      vertexShader: edgeVert, fragmentShader: edgeFrag, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: {
        uOrigin: { value: new THREE.Vector3() }, uScale: { value: 1 }, uCut: { value: 1.7 }, uFade: { value: 1 }, uRadius: { value: 60 },
        uAlpha: { value: alpha }, uColor: { value: new THREE.Color(0.86, 0.83, 0.72) }, uAbove: { value: 0 },
      },
    });
    const edgeMat = mkEdgeMat(0.2), edgeLowMat = mkEdgeMat(0.12), edgeCutMat = mkEdgeMat(0.34), edgeUpMat = mkEdgeMat(0.06);
    edgeUpMat.uniforms.uAbove.value = 1;
    const t0 = performance.now();
    const cell = buildCell(1), shaft = buildShaftCell();
    const group = new THREE.Group();
    const addMesh = (g: THREE.BufferGeometry, m: THREE.Material, line = false) => {
      const o = line ? new THREE.LineSegments(g, m) : new THREE.Mesh(g, m);
      o.frustumCulled = false; group.add(o);
    };
    addMesh(mk(cell, top), mat); addMesh(mk(shaft, low), mat);
    const edges = (src: THREE.BufferGeometry, offs: number[]) => {
      const e = new THREE.EdgesGeometry(src, 28);
      const ig = new THREE.InstancedBufferGeometry();
      ig.setAttribute('position', e.getAttribute('position'));
      ig.setAttribute('aOff', new THREE.InstancedBufferAttribute(new Float32Array(offs), 3));
      ig.instanceCount = offs.length / 3;
      return ig;
    };
    addMesh(edges(cell, top), edgeMat, true);
    // 切断面の輪郭: 床の高さの水平な稜線を、切断の高さへ写す（壁の上端が線で閉じる）
    {
      const ep = new THREE.EdgesGeometry(cell, 28).getAttribute('position');
      const cp: number[] = [];
      for (let i = 0; i < ep.count; i += 2) {
        const y0 = ep.getY(i), y1 = ep.getY(i + 1);
        if (Math.abs(y0 - y1) < 1e-4 && y0 > -0.02 && y0 < 0.06) cp.push(ep.getX(i), 1.745, ep.getZ(i), ep.getX(i + 1), 1.745, ep.getZ(i + 1));
      }
      const cg = new THREE.InstancedBufferGeometry();
      cg.setAttribute('position', new THREE.Float32BufferAttribute(cp, 3));
      cg.setAttribute('aOff', new THREE.InstancedBufferAttribute(new Float32Array(top), 3));
      cg.instanceCount = top.length / 3;
      addMesh(cg, edgeCutMat, true);
    }
    addMesh(edges(shaft, low), edgeLowMat, true);
    addMesh(edges(cell, up), edgeUpMat, true);
    this.scene.add(group);
    console.info(`[babel] map rooms built ${(performance.now() - t0).toFixed(0)}ms verts=${cell.attributes.position.count}`);
    this.rooms = { group, mat, edgeMat, edgeLowMat, edgeCutMat, edgeUpMat };
  }

  resize(w: number, h: number, dpr: number) {
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h, false);
    this.composer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  /** view 座標 → 画面（CSS px） */
  private tmp = new THREE.Vector3();
  project(x: number, y: number, z: number, W: number, Hh: number) {
    const v = this.tmp.set(x, y, z).project(this.camera);
    return { x: (v.x * 0.5 + 0.5) * W, y: (-v.y * 0.5 + 0.5) * Hh, behind: v.z > 1 };
  }

  render(s: FrameState) {
    const { W, H: Hh, dpr } = s;
    const pxPerUnitLog = Math.log10(Hh / (2 * TAN));
    const logUnit = s.Z + pxPerUnitLog;
    this.logUnit = logUnit;
    const unit = Math.pow(10, logUnit);           // m / view unit（巨大な縮尺では Infinity になりうるが、その帯では使わない）
    const inv = 1 / unit;
    const labels: Label[] = [];
    this.labels = labels;

    // カメラ
    const cp = Math.cos(s.pitch);
    this.camera.position.set(Math.sin(s.yaw) * cp, Math.sin(s.pitch), Math.cos(s.yaw) * cp);
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(0, 0, 0);
    this.camera.updateMatrixWorld();

    const cellPx = Math.pow(10, LOG_P - s.Z);
    const T = s.T;
    const pl = s.player;
    // 現在地（view）
    const pv = unit < 1e300 ? new THREE.Vector3((pl.x - T.x) * inv, (pl.y - T.y) * inv, (pl.z - T.z) * inv) : new THREE.Vector3();
    const floorIdx = Math.floor((pl.y + 0.2) / H);
    const cutM = floorIdx * H + 1.75 - T.y;       // 切断面の高さ（T からの m）

    // ── 部屋 ──
    const roomFade = smooth(22, 55, cellPx);
    if (roomFade > 0.01 && !this.rooms) this.buildRooms();
    const bg = this.bgOlive.clone().lerp(new THREE.Color(0.004, 0.004, 0.003), 1 - smooth(1.5, 14, cellPx));
    (this.scene.background as THREE.Color).copy(bg);
    this.bloom.intensity = 0.35 + 0.75 * (1 - roomFade);
    if (this.rooms) {
      const vis = roomFade > 0.01;
      this.rooms.group.visible = vis;
      if (vis) {
        const br = Math.round(T.x / P), bq = Math.round(T.z / D);
        const radius = Math.min(this.roomR * P, this.roomQ * D) + 4;
        const u = this.rooms.mat.uniforms;
        u.uOrigin.value.set(br * P - T.x, floorIdx * H - T.y, bq * D - T.z);
        u.uScale.value = inv; u.uCut.value = cutM; u.uFade.value = roomFade; u.uDpr.value = dpr; u.uTime.value = s.time;
        u.uRadius.value = radius; u.uFogColor.value.copy(bg).convertLinearToSRGB();
        for (const em of [this.rooms.edgeMat, this.rooms.edgeLowMat, this.rooms.edgeCutMat, this.rooms.edgeUpMat]) {
          const e = em.uniforms;
          e.uOrigin.value.copy(u.uOrigin.value); e.uScale.value = inv; e.uCut.value = cutM; e.uFade.value = roomFade; e.uRadius.value = radius;
        }
      }
    }
    // 現在の六角形
    {
      const hx = (pl.r * P - T.x) * inv, hy = (pl.floor * H - T.y + 0.035) * inv, hz = (pl.q * D - T.z) * inv;
      const ok = unit < 1e300;
      this.here.visible = ok && cellPx > 6;
      this.here.position.set(hx, hy, hz);
      this.here.scale.setScalar(inv);
      const pulse = 0.85 + 0.15 * Math.sin(s.time * 2.2);
      (this.hereFill.material as THREE.MeshBasicMaterial).opacity = 0.42 * pulse * smooth(6, 30, cellPx);
      (this.hereLine.material as THREE.LineBasicMaterial).opacity = 0.95 * smooth(6, 20, cellPx);
      // 小さくなっても、一定の大きさの輪で示す
      const ringPx = 26;
      const ga = ok ? 1 - smooth(18, 60, cellPx) : 0;
      this.hereGlow.visible = ga > 0.01;
      this.hereGlow.position.set(hx, hy, hz);
      this.hereGlow.scale.setScalar(Math.max(A * inv, ringPx / Math.pow(10, pxPerUnitLog)));
      (this.hereGlow.material as THREE.LineBasicMaterial).opacity = ga * pulse;
    }

    // ── 蜂の巣 ──
    const combA = band(cellPx, 3, 9, 50, 160);
    this.comb.visible = combA > 0.01;
    if (this.comb.visible) {
      const u = this.combMat.uniforms;
      const br = Math.round(T.x / P), bq = Math.round(T.z / D);
      u.uOrigin.value.set(br * P - T.x, floorIdx * H - T.y + 0.06, bq * D - T.z);
      u.uScale.value = inv; u.uCut.value = cutM + 0.5; u.uAlpha.value = combA; u.uRadius.value = Math.min(this.combR * D, Math.pow(10, s.Z) * W * 0.55);
    }

    // ── 光の格子 ──
    // 描画用の縮尺 Zr で「1 区画の間隔が 5px 以上」になる最も細かい桁から 4 段
    const off = s.Zr - s.Z;
    const logUnitR = s.Zr + pxPerUnitLog;
    const kr0 = Math.ceil(s.Zr - LOG_P + Math.log10(5));
    const blockInfo: { kt: number; step: THREE.Vector3; center: THREE.Vector3; px: number }[] = [];
    for (let l = 0; l < 4; l++) {
      const kr = kr0 + l;
      const pts = this.lattice[l];
      const mat = pts.material as THREE.ShaderMaterial;
      const u = mat.uniforms;
      const kt = kr - off;                          // 真の桁（off が整数なら整数）
      const spacingPx = Math.pow(10, kr + LOG_P - s.Zr);
      let a = smooth(4, 16, spacingPx) * smooth(-0.6, -0.05, kt);
      // 部屋の模型が見えている縮尺では、室ごとの点は控えめに
      if (kt < 0.5) a *= 1 - 0.85 * smooth(30, 120, spacingPx);
      // 図書館そのものより大きい区画は描かない
      a *= 1 - smooth(LOG_SIDE - 0.2, LOG_SIDE + 0.4, kt);
      pts.visible = a > 0.003;
      if (!pts.visible) continue;
      const stepLog = kr - logUnitR;                // 区画の間隔（view）= (P,H,D)·10^stepLog
      const sc = Math.pow(10, stepLog);
      u.uStep.value.set(P * sc, H * sc, D * sc);
      // 注視点の、格子に対する端数（真の桁で）
      const ki = Math.round(kt);
      const fr = (v: number, pitch: number) => {
        if (ki > 14) return [0, 0];
        const t = v / (pitch * Math.pow(10, ki));
        const b = Math.round(t);
        return [t - b, b];
      };
      const [fx, bx] = fr(T.x, P), [fy, by] = fr(T.y - 1.5, H), [fz, bz] = fr(T.z, D);
      u.uFrac.value.set(fx, fy, fz);
      u.uSeed.value.set(bx % 997, by % 997, bz % 997);
      u.uAlpha.value = a * Math.min(1, Math.max(0.05, Math.pow(spacingPx / 70, 1.6)));
      u.uJitter.value = ki >= 3 ? 0.55 : 0;
      u.uSize.value = Math.min(9, Math.max(1.8, spacingPx * 0.035 + 1.2 + l * 0.9)) * 0.9;
      u.uDpr.value = dpr;
      u.uCut.value = ki <= 1 ? (cutM + 1.6) * inv : 1e9;
      u.uGhost.value = 0.12;
      const libH = (x: number) => Math.min(1e6, Math.pow(10, Math.min(8, x - logUnit)) / 2);
      u.uBox.value.set(libH(LOG_LIB_X), libH(LOG_LIB_Y), libH(LOG_LIB_Z));
      if (ki >= 1 && kt < LOG_SIDE - 0.5) blockInfo.push({ kt, step: u.uStep.value.clone(), center: new THREE.Vector3(-fx, -fy, -fz).multiply(u.uStep.value), px: spacingPx });
    }

    // ── 区画の箱（現在地を含む 10^k 室の立方体） ──
    this.boxes.forEach((b) => (b.visible = false));
    blockInfo.slice(0, 4).forEach((bi, i) => {
      const b = this.boxes[i];
      const sizePx = bi.px;
      const a = band(sizePx, 40, 110, Math.min(W, Hh) * 0.9, Math.min(W, Hh) * 2.2);
      if (a < 0.01) return;
      b.visible = true;
      b.position.copy(bi.center);
      b.scale.copy(bi.step);
      (b.material as THREE.LineBasicMaterial).opacity = a * 0.18;
      ((b.children[0] as THREE.LineSegments).material as THREE.LineBasicMaterial).opacity = a * 0.85;
      const corner = this.project(bi.center.x - bi.step.x / 2, bi.center.y + bi.step.y / 2, bi.center.z + bi.step.z / 2, W, Hh);
      const k = Math.round(bi.kt);
      if (!corner.behind && Math.abs(bi.kt - k) < 0.2) {
        labels.push({ x: corner.x, y: corner.y, kind: 'block', a: a * (1 - Math.abs(bi.kt - k) * 5),
          text: `${k < 6 ? Math.pow(10, k).toLocaleString('en-US') : '10' + supNum(k)} 室 四方`,
          sub: `閲覧室 ${sci(3 * k, 0).replace('1 × ', '')}　·　本 ${sci(3 * k + Math.log10(640), 1)} 冊` });
      }
    });

    // ── 図書館の外周 ──
    const libPxLog = LOG_LIB_X - s.Z;
    const libA = 1 - smooth(Math.log10(W * 2.5), Math.log10(W * 7), libPxLog);
    this.lib.visible = libA > 0.01;
    if (this.lib.visible) {
      const hx = Math.pow(10, LOG_LIB_X - logUnit), hy = Math.pow(10, LOG_LIB_Y - logUnit), hz = Math.pow(10, LOG_LIB_Z - logUnit);
      this.lib.scale.set(hx, hy, hz);
      this.lib.position.set(0, 0, 0);
      (this.libEdges.material as THREE.LineBasicMaterial).opacity = libA * 0.95;
      (this.libTicks.material as THREE.LineBasicMaterial).opacity = libA * 0.6;
      const vu = this.libVolMat.uniforms;
      vu.uHalf.value.set(hx / 2, hy / 2, hz / 2); vu.uCam.value.copy(this.camera.position); vu.uAlpha.value = libA; vu.uDpr.value = dpr; vu.uTime.value = s.time;
      // 寸法の注記
      const mid = (x: number, y: number, z: number) => this.project(x * hx / 2, y * hy / 2, z * hz / 2, W, Hh);
      // カメラに近い側の辺を選ぶ
      const cx = Math.sign(this.camera.position.x) || 1, cz = Math.sign(this.camera.position.z) || 1;
      const ex = mid(0, -1, cz), ez = mid(cx, -1, 0), ey = mid(cx, 0, cz);
      labels.push({ ...ex, kind: 'lib', a: libA, text: `${sci(LOG_LIB_X)} m`, sub: `${sci(LOG_SIDE)} 室` });
      labels.push({ ...ez, kind: 'lib', a: libA, text: `${sci(LOG_LIB_Z)} m`, sub: `${sci(LOG_SIDE)} 回廊` });
      labels.push({ ...ey, kind: 'lib', a: libA, text: `${sci(LOG_LIB_Y)} m`, sub: `${sci(LOG_SIDE)} 階` });
    }


    // ── 最大縮尺: 立方体が四次元へほどける ──
    {
      const t4 = smooth(Math.log10(W * 2.4), Math.log10(W * 0.8), libPxLog) * libA;
      const dtT = Math.min(0.1, Math.max(0, s.time - this.tesLast));
      this.tesLast = s.time;
      if (t4 < 0.01) this.tesRot = 0;
      else this.tesRot += dtT * t4 * 0.16;
      this.tes.visible = t4 > 0.01 && this.lib.visible;
      (this.libEdges.material as THREE.LineBasicMaterial).opacity *= 1 - 0.55 * t4;
      (this.libTicks.material as THREE.LineBasicMaterial).opacity *= 1 - 0.7 * t4;
      if (this.tes.visible) {
        const a = this.tesRot, b = this.tesRot * 0.618;
        const ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b);
        // x–w 面と z–w 面の回転を重ねる（三次元の回転では起こらない、裏返り）
        const rxw = new THREE.Matrix4().set(ca, 0, 0, -sa, 0, 1, 0, 0, 0, 0, 1, 0, sa, 0, 0, ca);
        const rzw = new THREE.Matrix4().set(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, cb, -sb, 0, 0, sb, cb);
        const rot = rzw.multiply(rxw);
        const hb = Math.max(Math.pow(10, LOG_LIB_X - logUnit), Math.pow(10, LOG_LIB_Z - logUnit)) / 2;
        const kk = hb * (this.tesD + 1) * 0.78;   // 回転 0 のとき、内側の胞（w = −1）が図書館の立方体の幅に重なる
        for (const m of [this.tesMat, this.tesFlowMat]) {
          const u = m.uniforms;
          u.uRot.value.copy(rot); u.uS.value.setScalar(kk);
          u.uCurve.value = 0.6 * smooth(0, 1.2, this.tesRot);
          u.uTime.value = s.time; u.uDpr.value = dpr;
          u.uAlpha.value = t4 * (m === this.tesMat ? 0.85 : 0.9 * smooth(0.2, 1.2, this.tesRot));
        }
      }
    }
    // ── 比較の目印 ──
    for (const l of this.lands) {
      const dPx = Math.pow(10, l.log - s.Z);
      const a = band(dPx, 14, 60, Math.min(W, Hh) * 0.8, Math.min(W, Hh) * 1.9);
      l.obj.visible = a > 0.01 && unit < 1e300;
      if (!l.obj.visible) continue;
      const r = Math.pow(10, l.log - logUnit);
      l.obj.scale.setScalar(r);
      l.obj.position.copy(pv);
      l.obj.rotation.y = s.time * 0.02;
      for (const m of l.mats) (m as THREE.LineBasicMaterial).opacity = a * (l.name === '天の川銀河' ? 1 : l.name === '観測可能な宇宙' ? 0.6 : 0.3);
      const top = this.project(pv.x, pv.y + (l.flat ? 0 : r / 2), pv.z - (l.flat ? r / 2 : 0), W, Hh);
      const vol = (4 / 3) * Math.PI * Math.pow(Math.pow(10, l.log) / 2, 3);
      const rooms = Math.log10(vol / (P * D * H));
      labels.push({ x: top.x, y: top.y, kind: 'land', a, text: l.name, sub: rooms > 0.5 ? `この中に閲覧室 ${sci(rooms, 1)} 室` : undefined });
    }
    // 宇宙が点になったあとも、その位置を示しつづける
    {
      const uPx = UNIVERSE_LOG - s.Z;   // 宇宙の直径（px, log）
      const a = smooth(Math.log10(30), Math.log10(6), uPx);
      if (a > 0.01) {
        const p = this.project(pv.x, pv.y, pv.z, W, Hh);
        labels.push({ x: p.x, y: p.y, kind: 'universe', a, text: '観測可能な宇宙', sub: uPx > 0 ? `画面の上で ${Math.pow(10, uPx).toFixed(1)} 画素` : `画面の上で 1 画素の 10${supNum(Math.floor(uPx))}`, r: Math.max(0, Math.pow(10, uPx) / 2) });
      }
    }

    // ── 現在地 ──
    {
      const beaconLen = 0.2;
      this.beacon.position.copy(pv);
      this.beacon.scale.set(1, beaconLen, 1);
      this.beacon.visible = cellPx < 40;
      (this.beacon.material as THREE.LineBasicMaterial).opacity = 0.9 * (1 - smooth(14, 40, cellPx));
      const near = cellPx > 3;
      this.arrow.visible = near;
      this.pulse.visible = near;
      if (near) {
        const sz = 0.028;
        this.arrow.position.copy(pv);
        this.arrow.position.y += 0.02 * inv * 0;
        this.arrow.scale.setScalar(sz);
        const fx = -Math.sin(pl.yaw), fz = -Math.cos(pl.yaw);
        this.arrow.rotation.set(0, -Math.atan2(fz, fx), 0);
        const ph = (s.time % 2) / 2;
        this.pulse.position.copy(pv);
        this.pulse.scale.setScalar(sz * (0.8 + ph * 1.6));
        (this.pulse.material as THREE.LineBasicMaterial).opacity = 0.55 * (1 - ph);
      }
      const p = this.project(pv.x, pv.y, pv.z, W, Hh);
      labels.push({ x: p.x, y: p.y, kind: 'player', a: 1, text: cellPx > 3 ? '' : 'あなたはここにいる' });
    }

    // ── 見つけた本 ──
    this.tBeacon.visible = this.tMark.visible = false;
    if (s.target) {
      const t = s.target;
      const fin = (l: number, sg: number) => (sg === 0 || !Number.isFinite(l) ? -Infinity : l);
      const lx = fin(t.lx, t.sx), ly = fin(t.ly, t.sy), lz = fin(t.lz, t.sz);
      const lm = Math.max(lx, ly, lz);
      let tv: THREE.Vector3, far = false;
      if (!Number.isFinite(lm)) tv = pv.clone();
      else {
        const dir = new THREE.Vector3(t.sx * Math.pow(10, lx - lm), t.sy * Math.pow(10, ly - lm), t.sz * Math.pow(10, lz - lm));
        const dl = lm - logUnit;
        far = dl > 2.5;
        tv = pv.clone().add(dir.multiplyScalar(Math.pow(10, Math.min(2.5, dl))));
      }
      if (!far) {
        this.tBeacon.visible = this.tMark.visible = true;
        this.tBeacon.position.copy(tv); this.tBeacon.scale.set(1, 0.32, 1);
        this.tMark.position.copy(tv); this.tMark.scale.setScalar(0.035 * (1 + 0.15 * Math.sin(s.time * 4)));
      }
      const p = this.project(tv.x, tv.y, tv.z, W, Hh);
      labels.push({ x: p.x, y: p.y, kind: 'target', a: far ? 0 : 1, text: '見つけた本', behind: p.behind });
    }

    this.renderer.setRenderTarget(null);
    this.composer.render(1 / 60);
  }
}

const SUP = '⁰¹²³⁴⁵⁶⁷⁸⁹';
export function supNum(n: number) { return (n < 0 ? '⁻' : '') + Math.abs(n).toLocaleString('en-US').replace(/\d/g, (d) => SUP[+d]); }
