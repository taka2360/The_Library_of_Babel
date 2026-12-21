import * as THREE from 'three';
import { SegBuilder } from './lines';
import { LANDMARKS } from '../scale';

// 第Ⅲ・Ⅳ層の比較の目印。図書館（琥珀）の中に、私たちの知っている宇宙を青いホログラムとして実寸で重ねる。
// 都市 → 地球 → 月の軌道 → 太陽 → 太陽系 → 最も近い恒星 → 天の川銀河 → 局所銀河群 → 観測可能な宇宙

const CYAN = new THREE.Color(0.45, 0.82, 0.95);

const ident = /* glsl */ `vec3 xform(vec4 p, inout float f) { return p.xyz; }`;

function rand(seed: number) { let s = seed >>> 0; return () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function gauss(r: () => number) { return Math.sqrt(-2 * Math.log(r() + 1e-9)) * Math.cos(2 * Math.PI * r()); }

const ptsVert = /* glsl */ `
attribute vec3 color; uniform float uSize; uniform float uDpr; uniform float uTime;
varying vec3 vC; varying float vT;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  float h = fract(sin(dot(position, vec3(12.9898, 78.233, 37.719))) * 43758.5453);
  vT = 0.7 + 0.3 * sin(uTime * (0.5 + h * 2.0) + h * 30.0);
  gl_PointSize = uSize * uDpr * (0.6 + 0.8 * h);
  vC = color;
}`;
const ptsFrag = /* glsl */ `
uniform float uAlpha; varying vec3 vC; varying float vT;
void main() { vec2 c = gl_PointCoord - 0.5; float f = exp(-dot(c, c) * 18.0); gl_FragColor = vec4(vC * f * uAlpha * vT, 1.0); }`;

function pointsMat(size: number) {
  return new THREE.ShaderMaterial({
    vertexShader: ptsVert, fragmentShader: ptsFrag, transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending,
    uniforms: { uSize: { value: size }, uDpr: { value: 1 }, uAlpha: { value: 0 }, uTime: { value: 0 } },
  });
}

/** 渦巻銀河（半径 1） */
function galaxyGeo(n = 60000) {
  const r = rand(7), p: number[] = [], c: number[] = [];
  for (let i = 0; i < n; i++) {
    const core = r() < 0.16;
    let x: number, y: number, z: number;
    if (core) { x = gauss(r) * 0.09; z = gauss(r) * 0.06; y = gauss(r) * 0.035; }
    else {
      const arm = Math.floor(r() * 4), d = Math.pow(r(), 0.7) * 0.95 + 0.05;
      const a = arm * (Math.PI / 2) + Math.log(d / 0.05) * 1.9 + gauss(r) * 0.22 / (0.4 + d);
      x = Math.cos(a) * d + gauss(r) * 0.025; z = Math.sin(a) * d + gauss(r) * 0.025; y = gauss(r) * 0.012 * (1.2 - d);
    }
    p.push(x, y, z);
    const k = core ? 1 : 0.55 + 0.45 * r();
    const pink = !core && r() < 0.05;
    c.push(core ? 1.0 : pink ? 0.9 : 0.55 * k, core ? 0.78 : pink ? 0.45 : 0.75 * k, core ? 0.55 : pink ? 0.6 : 0.95 * k);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(c, 3));
  return g;
}
/** 宇宙の大規模構造（半径 1 の球） */
function cosmicGeo(n = 40000) {
  const r = rand(11), p: number[] = [], c: number[] = [];
  const nodes: THREE.Vector3[] = [];
  while (nodes.length < 110) {
    const v = new THREE.Vector3(r() * 2 - 1, r() * 2 - 1, r() * 2 - 1);
    if (v.length() <= 1) nodes.push(v);
  }
  for (let i = 0; i < n; i++) {
    const a = nodes[Math.floor(r() * nodes.length)];
    let v: THREE.Vector3;
    if (r() < 0.32) v = a.clone().add(new THREE.Vector3(gauss(r), gauss(r), gauss(r)).multiplyScalar(0.028));
    else {
      let b = nodes[0], bd = 9;
      for (const q of nodes) { const d = q.distanceTo(a) + r() * 0.25; if (q !== a && d < bd) { bd = d; b = q; } }
      v = a.clone().lerp(b, r()).add(new THREE.Vector3(gauss(r), gauss(r), gauss(r)).multiplyScalar(0.011));
    }
    if (v.length() > 1) continue;
    p.push(v.x, v.y, v.z);
    const k = 0.5 + 0.5 * r();
    c.push(0.55 * k, 0.72 * k, 0.95 * k);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(c, 3));
  return g;
}
/** 局所銀河群: 小さな銀河の粒の集まり */
function groupGeo() {
  const r = rand(23), p: number[] = [], c: number[] = [];
  const centers: [number, number, number, number][] = [[-0.3, 0, 0.1, 1], [0.35, 0.05, -0.15, 0.85]];
  for (let i = 0; i < 52; i++) {
    const v = new THREE.Vector3(r() * 2 - 1, (r() * 2 - 1) * 0.6, r() * 2 - 1);
    if (v.length() > 1) { i--; continue; }
    centers.push([v.x * 0.9, v.y * 0.9, v.z * 0.9, 0.12 + r() * 0.2]);
  }
  for (const [cx, cy, cz, s] of centers) {
    const n = Math.floor(900 * s);
    for (let i = 0; i < n; i++) {
      p.push(cx + gauss(r) * 0.03 * s, cy + gauss(r) * 0.012 * s, cz + gauss(r) * 0.03 * s);
      const k = 0.5 + 0.5 * r();
      c.push(0.6 * k, 0.78 * k, 0.95 * k);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(c, 3));
  return g;
}

const earthVert = /* glsl */ `
varying vec3 vP; varying vec3 vN; varying vec3 vV;
void main() { vP = position; vec4 mv = modelViewMatrix * vec4(position, 1.0); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }`;
const earthFrag = /* glsl */ `
uniform float uAlpha; uniform float uTime;
varying vec3 vP; varying vec3 vN; varying vec3 vV;
float h31(vec3 p3) { p3 = fract(p3 * .1031); p3 += dot(p3, p3.zyx + 31.32); return fract((p3.x + p3.y) * p3.z); }
float vn(vec3 p) { vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(h31(i), h31(i + vec3(1,0,0)), f.x), mix(h31(i + vec3(0,1,0)), h31(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(h31(i + vec3(0,0,1)), h31(i + vec3(1,0,1)), f.x), mix(h31(i + vec3(0,1,1)), h31(i + vec3(1,1,1)), f.x), f.y), f.z); }
float fbm(vec3 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 5; i++) { s += a * vn(p); p *= 2.07; a *= 0.5; } return s; }
float gridLn(float x, float w) { float d = abs(fract(x) - 0.5); return smoothstep(w, 0.0, 0.5 - d); }
void main() {
  vec3 n = normalize(vP);
  float h = fbm(n * 2.3 + vec3(1.7, 0.3, 4.1));
  float land = smoothstep(0.5, 0.53, h);
  float coast = smoothstep(0.012, 0.0, abs(h - 0.515));
  float lat = asin(clamp(n.y, -1.0, 1.0)) / 3.14159265 * 12.0;
  float lon = atan(n.z, n.x) / 6.2831853 * 24.0;
  float grid = max(gridLn(lat, 0.04), gridLn(lon, 0.04));
  float rim = pow(1.0 - abs(dot(normalize(vN), vV)), 2.5);
  float scan = 0.85 + 0.15 * sin(vP.y * 90.0 - uTime * 2.4);
  // 夜の側の都市の灯り（琥珀色）
  float city = step(0.86, h31(floor(n * 160.0))) * land * smoothstep(0.55, 0.6, fbm(n * 9.0));
  vec3 cyan = vec3(0.35, 0.78, 0.95);
  vec3 c = cyan * (0.05 + land * 0.22 + coast * 0.9 + grid * 0.18 + rim * 1.1) * scan;
  c += vec3(1.0, 0.66, 0.32) * city * 1.4;
  gl_FragColor = vec4(c * uAlpha, 1.0);
}`;

const sunFrag = /* glsl */ `
uniform float uAlpha; uniform float uTime;
varying vec3 vP; varying vec3 vN; varying vec3 vV;
float h31(vec3 p3) { p3 = fract(p3 * .1031); p3 += dot(p3, p3.zyx + 31.32); return fract((p3.x + p3.y) * p3.z); }
float vn(vec3 p) { vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(h31(i), h31(i + vec3(1,0,0)), f.x), mix(h31(i + vec3(0,1,0)), h31(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(h31(i + vec3(0,0,1)), h31(i + vec3(1,0,1)), f.x), mix(h31(i + vec3(0,1,1)), h31(i + vec3(1,1,1)), f.x), f.y), f.z); }
void main() {
  vec3 n = normalize(vP);
  float mu = abs(dot(normalize(vN), vV));
  float gran = vn(n * 40.0 + uTime * 0.2) * 0.6 + vn(n * 64.0 - uTime * 0.3) * 0.4;
  float limb = pow(mu, 0.55);
  vec3 c = mix(vec3(1.0, 0.36, 0.08), vec3(1.0, 0.8, 0.5), limb) * (0.35 + 1.1 * gran) * limb * 0.42;
  gl_FragColor = vec4(c * uAlpha, 1.0);
}`;

const coronaFrag = /* glsl */ `
uniform float uAlpha; varying vec2 vUv;
void main() { vec2 c = vUv - 0.5; float r = length(c) * 2.0; float g = exp(-max(r - 0.33, 0.0) * 6.0) * smoothstep(1.0, 0.6, r) * 0.6 + exp(-r * r * 3.0) * 0.25;
  gl_FragColor = vec4(vec3(1.0, 0.62, 0.32) * g * uAlpha * 0.3, 1.0); }`;

export interface Land {
  name: string; log: number; obj: THREE.Object3D; flat: boolean;
  set: (a: number, s: CosmosFrame) => void;
}
export interface CosmosFrame { time: number; dpr: number; res: THREE.Vector2 }

export class CosmosLayer {
  group = new THREE.Group();
  lands: Land[] = [];

  constructor() {
    const log = (name: string) => LANDMARKS.find((l) => l.name === name)!.log;
    const add = (name: string, lg: number, obj: THREE.Object3D, flat: boolean, set: Land['set']) => {
      obj.traverse((o) => (o.frustumCulled = false));
      obj.visible = false;
      this.group.add(obj);
      this.lands.push({ name, log: lg, obj, flat, set });
    };
    const ringLines = (radii: number[], seg: number, w = 1.0, glow = 4, color = CYAN) => {
      const sb = new SegBuilder();
      for (const r of radii) sb.ring(r, seg);
      return sb.build({ xform: ident, width: w, glow, color });
    };
    // 都市: 同心円と放射線
    {
      const sb = new SegBuilder();
      for (const r of [0.5, 0.37, 0.24, 0.12]) sb.ring(r, 128, 0, [1, 1, 1, r === 0.5 ? 1 : 0.5]);
      for (let i = 0; i < 12; i++) { const a = (i / 12) * Math.PI * 2; sb.line([Math.cos(a) * 0.12, 0, Math.sin(a) * 0.12, 0], [Math.cos(a) * 0.5, 0, Math.sin(a) * 0.5, 0], 4, [1, 1, 1, 0.35]); }
      const gl = sb.build({ xform: ident, width: 0.9, glow: 4, color: CYAN });
      add('都市', log('都市'), gl.mesh, true, (a, s) => { gl.mat.uniforms.uAlpha.value = a * 0.6; gl.set(s.res, s.dpr); });
    }
    // 地球: ホログラムの球
    {
      const m = new THREE.ShaderMaterial({ vertexShader: earthVert, fragmentShader: earthFrag, transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending, uniforms: { uAlpha: { value: 0 }, uTime: { value: 0 } } });
      const mesh = new THREE.Mesh(new THREE.SphereGeometry(0.5, 96, 64), m);
      const g = new THREE.Group(); g.add(mesh);
      add('地球', log('地球'), g, false, (a, s) => { m.uniforms.uAlpha.value = a; m.uniforms.uTime.value = s.time; mesh.rotation.y = s.time * 0.05; });
    }
    // 月の軌道
    {
      const gl = ringLines([0.5], 256, 0.9, 4);
      add('月の軌道', Math.log10(7.69e8), gl.mesh, true, (a, s) => { gl.mat.uniforms.uAlpha.value = a * 0.7; gl.set(s.res, s.dpr); });
    }
    // 太陽: 粒状斑のある光球と、コロナ
    {
      const m = new THREE.ShaderMaterial({ vertexShader: earthVert, fragmentShader: sunFrag, transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending, uniforms: { uAlpha: { value: 0 }, uTime: { value: 0 } } });
      const mesh = new THREE.Mesh(new THREE.SphereGeometry(0.5, 96, 64), m);
      const cm = new THREE.ShaderMaterial({ vertexShader: `varying vec2 vUv; void main() { vUv = uv; vec4 mv = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0); float sc = length(modelViewMatrix[0].xyz); mv.xy += position.xy * 3.2 * sc; gl_Position = projectionMatrix * mv; }`, fragmentShader: coronaFrag, transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending, uniforms: { uAlpha: { value: 0 } } });
      // コロナは画面に向いた板（view 空間で広げる）
      const corona = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), cm);
      const g = new THREE.Group(); g.add(corona, mesh);
      add('太陽', log('太陽'), g, false, (a, s) => { m.uniforms.uAlpha.value = a; m.uniforms.uTime.value = s.time; cm.uniforms.uAlpha.value = a; });
    }
    // 太陽系: 惑星の軌道
    {
      const orbits = [0.387, 0.723, 1, 1.524, 5.2, 9.58, 19.2, 30.05].map((au) => (au / 30.05) * 0.5);
      const gl = ringLines(orbits, 220, 0.9, 4);
      add('太陽系', log('太陽系'), gl.mesh, true, (a, s) => { gl.mat.uniforms.uAlpha.value = a * 0.6; gl.set(s.res, s.dpr); });
    }
    // 最も近い恒星（4.2 光年）までの円
    {
      const gl = ringLines([1], 256, 0.9, 4);
      add('最も近い恒星まで', log('最も近い恒星まで'), gl.mesh, true, (a, s) => { gl.mat.uniforms.uAlpha.value = a * 0.6; gl.set(s.res, s.dpr); });
    }
    // 天の川銀河
    {
      const m = pointsMat(1.7);
      const pts = new THREE.Points(galaxyGeo(), m); pts.scale.setScalar(0.5);
      const g = new THREE.Group(); g.add(pts);
      add('天の川銀河', log('天の川銀河'), g, true, (a, s) => { m.uniforms.uAlpha.value = a * 1.1; m.uniforms.uDpr.value = s.dpr; m.uniforms.uTime.value = s.time; });
    }
    // 局所銀河群
    {
      const m = pointsMat(1.5);
      const pts = new THREE.Points(groupGeo(), m); pts.scale.setScalar(0.5);
      const gl = ringLines([0.5], 160, 0.7, 3);
      const g = new THREE.Group(); g.add(pts, gl.mesh);
      add('局所銀河群', log('局所銀河群'), g, true, (a, s) => { m.uniforms.uAlpha.value = a; m.uniforms.uDpr.value = s.dpr; m.uniforms.uTime.value = s.time; gl.mat.uniforms.uAlpha.value = a * 0.3; gl.set(s.res, s.dpr); });
    }
    // 観測可能な宇宙: 大規模構造の泡と、地平線の球
    {
      const m = pointsMat(1.4);
      const pts = new THREE.Points(cosmicGeo(), m); pts.scale.setScalar(0.5);
      const sb = new SegBuilder();
      for (let i = 1; i < 8; i++) { const ph = (i / 8) * Math.PI; const y = Math.cos(ph) * 0.5, r = Math.sin(ph) * 0.5; sb.ring(r, 128, y, [1, 1, 1, 0.5]); }
      const gl = sb.build({ xform: ident, width: 0.8, glow: 4, color: CYAN });
      const g = new THREE.Group(); g.add(pts, gl.mesh);
      add('観測可能な宇宙', log('観測可能な宇宙'), g, false, (a, s) => { m.uniforms.uAlpha.value = a; m.uniforms.uDpr.value = s.dpr; m.uniforms.uTime.value = s.time; gl.mat.uniforms.uAlpha.value = a * 0.35; gl.set(s.res, s.dpr); });
    }
  }
}
