import * as THREE from 'three';
import { P, D, H, LAMP_Y, SHAFT_A } from './layout';
import { ALPHABET } from './layout';
import { cellState } from './anomaly';
import type { Drift } from './anomaly/state';
import type { LampField } from './lamps';

// 降るもの・昇るもの・漂うもの（紙・灰・雪・火の粉・文字・羽根・光の粒・滴・花びら）。
// 室いっぱいに漂うものと、換気孔を何階ぶんも通り抜けていくものがある。

const MAX = 640, FIELDS = 3, SPAN = 32;
const KIND: Record<Drift['kind'], number> = { paper: 0, ash: 1, snow: 2, ember: 3, glyph: 4, feather: 5, mote: 6, drop: 7, petal: 8 };

/** 本に使われている 25 記号のうち、字だけを並べた画像（横 6 × 縦 4 升） */
function letters() {
  const c = document.createElement('canvas'); c.width = 6 * 48; c.height = 4 * 48;
  const x = c.getContext('2d')!;
  x.fillStyle = '#fff'; x.font = '44px Georgia, "Times New Roman", serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
  [...ALPHABET].filter((k) => k !== ' ').slice(0, 24).forEach((k, i) => x.fillText(k, (i % 6) * 48 + 24, Math.floor(i / 6) * 48 + 22));
  const t = new THREE.CanvasTexture(c); t.minFilter = THREE.LinearMipmapLinearFilter; t.flipY = false; return t;
}

const vert = /* glsl */ `
attribute vec4 aSeed;
uniform vec3 uCenter, uLampPos[2], uLampCol[2], uRgb, uAmb;
uniform vec4 uMove;  // 落ちた距離, 時刻, 揺れ, 回り方
uniform vec4 uShape; // 種類, 大きさ, 幅, 高さ（漂う範囲）
uniform float uEmit, uFog, uFloor; // uFloor = 換気孔の中での、基準の階の高さ（階が変わっても、降るものは飛ばない）
varying vec3 vCol; varying vec2 vUv; flat varying float vPick;
mat3 rx(float a) { float c = cos(a), s = sin(a); return mat3(1.0, 0.0, 0.0, 0.0, c, s, 0.0, -s, c); }
mat3 ry(float a) { float c = cos(a), s = sin(a); return mat3(c, 0.0, -s, 0.0, 1.0, 0.0, s, 0.0, c); }
mat3 rz(float a) { float c = cos(a), s = sin(a); return mat3(c, s, 0.0, -s, c, 0.0, 0.0, 0.0, 1.0); }
void main() {
  int k = int(uShape.x + 0.5);
  float span = uShape.w, t = uMove.y, pace = 0.65 + 0.7 * aSeed.y;
  float h = mod(aSeed.x * span - uMove.x * pace - uFloor, span);
  float s = t * (0.8 + 0.7 * aSeed.z) * (k == 0 ? 1.3 : 1.0) + aSeed.w * 40.0;
  float a = aSeed.z * 6.2831853 + t * 0.08 * uMove.w, r = uShape.z * sqrt(aSeed.w);
  vec3 c = uCenter + vec3(cos(a) * r + 0.16 * uMove.z * sin(s), h + 0.05 * uMove.z * cos(s * 2.0), sin(a) * r + 0.16 * uMove.z * cos(s * 0.8));
  // 室では床と天井のきわで、換気孔では遠くで、小さくなって消える
  float edge = span < 5.0 ? smoothstep(0.0, 0.12, h) * smoothstep(span, span - 0.18, h) : smoothstep(0.0, 4.0, h) * smoothstep(span, span - 4.0, h);
  float size = uShape.y * (k == 0 ? 1.0 : 0.65 + 0.7 * aSeed.y) * (span < 5.0 ? edge : 1.0);
  vec2 q = position.xy * size;
  vec3 n = vec3(0.0, 0.0, 1.0), w;
  if (k == 3 || k == 6 || k == 7) {
    // 光の粒と滴は、いつもこちらを向く
    if (k == 7) q *= vec2(0.4, 3.4);
    vec4 mv = viewMatrix * vec4(c, 1.0); mv.xy += q; w = c; n = normalize(cameraPosition - c);
    gl_Position = projectionMatrix * mv;
  } else {
    if (k == 0) q.y *= 1.42;
    if (k == 5) q *= vec2(0.36, 1.5);
    // 紙は風をはらんで反り、花びらは椀のように、羽根は弓なりに
    float cx = uv.x - 0.5, cy = uv.y - 0.5;
    float bend = k == 0 ? size * (0.55 * cy * cy * sin(aSeed.w * 30.0 + s * 0.5) + 0.30 * cx * cy * sin(s * 0.7 + aSeed.z * 9.0) + 0.05 * sin(uv.y * 6.0 + s))
      : k == 8 ? size * (0.9 * cx * cx + 0.7 * cy * cy + 0.25 * cy * sin(aSeed.w * 20.0)) : k == 5 ? size * (0.8 * cy * cy + 0.5 * abs(cx) * 0.36) : 0.0;
    vec3 p = vec3(q, bend);
    mat3 m = k == 4 ? ry(aSeed.w * 6.283 + t * 0.35 * uMove.w * (aSeed.y - 0.5) * 2.0) * rz(0.35 * sin(s * 0.6))
      : ry(aSeed.w * 6.283 + t * 0.35 * uMove.w) * rx(1.5708 + 0.55 * min(uMove.w, 1.0) * sin(s) + (k == 0 ? 0.0 : aSeed.z * 2.0)) * rz(0.4 * cos(s * 0.7));
    w = c + m * p; n = m * n;
    gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
  }
  // 灯り: その階の 2 つのランプだけで照らす。スラブの中は暗い
  float y = mod(w.y, ${H.toFixed(2)});
  vec3 l = vec3(w.x, y, w.z), e = uAmb * 0.045;
  for (int i = 0; i < 2; i++) { vec3 d = uLampPos[i] - l; float d2 = dot(d, d); e += uLampCol[i] * (0.3 + 0.7 * abs(dot(n, d)) / sqrt(d2)) / (d2 + 0.3); }
  e *= smoothstep(2.9, 2.3, y);
  float fog = exp(-length(cameraPosition - w) * uFog * 1.5) * (span < 5.0 ? 1.0 : edge);
  float live = k == 3 ? 0.55 + 0.45 * sin(t * (1.3 + aSeed.y) + aSeed.x * 60.0) : k == 6 ? 0.5 + 0.5 * sin(t * (0.5 + aSeed.y * 0.6) + aSeed.x * 60.0) : 1.0;
  vCol = uRgb * (e * 2.2 + uEmit * live) * fog;
  vUv = uv; vPick = floor(aSeed.y * 23.99);
}`;
const frag = /* glsl */ `
uniform vec4 uShape; uniform float uExposure; uniform sampler2D uLetters;
varying vec3 vCol; varying vec2 vUv; flat varying float vPick;
void main() {
  int k = int(uShape.x + 0.5);
  vec2 c = vUv * 2.0 - 1.0; vec3 col = vCol;
  if (k == 0) {
    // 四隅の一つは破れ、縁は波打って焼けている。字の行は、近くでは語の切れ目まで見える
    float rag = 0.012 * sin(vUv.y * 31.0 + vPick) + 0.008 * sin(vUv.x * 47.0 + vPick * 2.0);
    vec2 e = 1.0 - abs(c); if (min(e.x, e.y) < 0.012 + rag || e.x + e.y * 1.2 < 0.10 + rag * 2.0) discard;
    float row = vUv.y * 34.0, fade = smoothstep(0.9, 0.35, fwidth(row));
    float word = step(0.24, fract(sin(floor(vUv.x * 46.0) * 12.9898 + floor(row) * 78.233 + vPick) * 43758.5453));
    float inside = smoothstep(0.10, 0.12, vUv.x) * smoothstep(0.90, 0.88, vUv.x) * smoothstep(0.08, 0.09, vUv.y) * smoothstep(0.92, 0.91, vUv.y);
    float ink = mix(0.32, smoothstep(0.30, 0.38, fract(row)) * smoothstep(0.86, 0.78, fract(row)) * word * (0.55 + 0.45 * step(0.35, fract(vUv.x * 92.0))), fade);
    col *= 1.0 - 0.55 * ink * inside;
    col *= mix(vec3(0.72, 0.58, 0.42), vec3(1.0), smoothstep(0.0, 0.22, min(e.x, e.y)));
    col *= gl_FrontFacing ? 1.0 : 0.86;
  } else if (k == 4) {
    vec2 g = vec2(mod(vPick, 6.0), floor(vPick / 6.0));
    if (texture2D(uLetters, (g + vec2(vUv.x, 1.0 - vUv.y)) / vec2(6.0, 4.0)).a < 0.42) discard;
  } else if (k == 5) {
    // 羽枝は軸から斜め上へ流れ、ところどころ割れる。根もとは綿毛
    float ax = abs(c.x), flow = c.y - ax * 0.42, side = c.x > 0.0 ? 1.0 : 0.72;
    float w = 0.92 * side * pow(max(0.0, 1.0 - c.y * c.y), 0.42) * smoothstep(-0.74, -0.30, c.y);
    float slit = step(0.86, fract(sin(floor(flow * 16.0) * 91.7 + vPick * 3.1 + side) * 437.5)) * smoothstep(0.35, 0.8, ax / max(w, 0.01)) * step(0.45, fract(flow * 16.0));
    float down = smoothstep(-0.15, -0.6, c.y);
    if (ax > 0.055 * (1.3 - c.y) && (ax > w * (1.0 - down * 0.45 * fract(sin(floor(flow * 60.0)) * 517.3)) || slit > 0.5)) discard;
    float barb = 0.5 + 0.5 * sin(flow * 150.0), near = smoothstep(1.4, 0.4, fwidth(flow * 150.0));
    col *= mix(0.86, 0.72 + 0.28 * barb, near) * (0.82 + 0.18 * smoothstep(0.0, 0.5, ax)) * (1.0 + 0.35 * smoothstep(0.075, 0.02, ax));
  } else if (k == 8) {
    // 先に切れこみのある花びら。付け根は細く色濃く、脈が扇に広がる
    float r = length(vec2(c.x * (1.18 + 0.55 * smoothstep(0.2, -1.0, c.y)), c.y)), notch = 0.20 * smoothstep(0.22, 0.0, abs(c.x)) * step(0.0, c.y);
    if (r > 0.95 - notch) discard;
    float fan = atan(c.x, c.y + 1.25), vein = smoothstep(0.75, 1.0, cos(fan * 34.0)) * smoothstep(1.2, 0.3, fwidth(fan * 34.0));
    col *= mix(vec3(0.62, 0.42, 0.46), vec3(1.0), smoothstep(-0.95, 0.1, c.y)) * (1.0 - 0.16 * vein) * (0.92 + 0.14 * r);
  } else {
    float r = length(c); if (r > 1.0) discard;
    if (k == 3 || k == 6) col *= 0.4 + 1.6 * (1.0 - r) * (1.0 - r);
  }
  gl_FragColor = vec4(col * uExposure, 1.0);
}`;

interface Field { mesh: THREE.InstancedMesh; u: Record<string, THREE.IUniform>; fallen: number; spec: Drift | null; dr: number; dq: number; key: string }

export class DriftField {
  readonly group = new THREE.Group();
  private fields: Field[] = [];
  private from = { q: 0, r: 0, z: 0 };

  constructor() {
    const g = new THREE.PlaneGeometry(1, 1, 4, 6), seeds = new Float32Array(MAX * 4), tex = letters();
    for (let i = 0; i < seeds.length; i++) seeds[i] = Math.random();
    g.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 4));
    for (let i = 0; i < FIELDS; i++) {
      const u: Field['u'] = {
        uCenter: { value: new THREE.Vector3() }, uLampPos: { value: [new THREE.Vector3(), new THREE.Vector3()] }, uLampCol: { value: [new THREE.Vector3(), new THREE.Vector3()] },
        uRgb: { value: new THREE.Vector3() }, uAmb: { value: new THREE.Color() }, uMove: { value: new THREE.Vector4() }, uShape: { value: new THREE.Vector4() },
        uEmit: { value: 0 }, uFloor: { value: 0 }, uFog: { value: 0.036 }, uExposure: { value: 1 }, uLetters: { value: tex },
      };
      const mesh = new THREE.InstancedMesh(g, new THREE.ShaderMaterial({ side: THREE.DoubleSide, uniforms: u, vertexShader: vert, fragmentShader: frag }), MAX);
      mesh.frustumCulled = false; mesh.visible = false;
      this.group.add(mesh);
      this.fields.push({ mesh, u, fallen: 0, spec: null, dr: 0, dq: 0, key: '' });
    }
  }

  /** 基準の室が変わったとき: 近いものから順に選ぶ */
  rebase(q: number, r: number, z: number) {
    const found: { d: number; dr: number; dq: number; spec: Drift; key: string }[] = [];
    for (let dr = -3; dr <= 3; dr++) for (let dq = -1; dq <= 1; dq++) cellState(q + dq, r + dr, z).drifts.forEach((spec, i) => found.push({ d: Math.abs(dr) + Math.abs(dq) * 2 + i * 0.1, dr, dq, spec, key: `${q + dq},${r + dr},${i},${spec.kind},${spec.where}` }));
    found.sort((a, b) => a.d - b.d); found.length = Math.min(found.length, FIELDS);
    this.from = { q, r, z };
    // 見えていたものは同じ枠のまま動かし続ける
    const free = this.fields.filter((f) => !found.some((x) => x.key === f.key));
    for (const x of found) {
      const f = this.fields.find((k) => k.key === x.key) ?? free.shift()!;
      f.key = x.key; f.dr = x.dr; f.dq = x.dq; f.spec = x.spec; f.mesh.visible = true;
      f.mesh.count = Math.min(MAX, x.spec.count);
    }
    for (const f of free) { f.key = ''; f.spec = null; f.mesh.visible = false; }
  }

  update(time: number, dt: number, lamps: LampField, exposure: number, fog: number) {
    for (const f of this.fields) {
      const s = f.spec; if (!s) continue;
      const shaft = s.where === 'shaft', span = shaft ? SPAN : 2.6;
      f.fallen = (f.fallen + s.fall * dt) % (span * 1000);
      f.u.uCenter.value.set(f.dr * P, shaft ? -SPAN / 2 : 0, f.dq * D);
      f.u.uFloor.value = shaft ? (((this.from.z * H) % SPAN) + SPAN) % SPAN : 0;
      f.u.uMove.value.set(f.fallen, time, s.sway, s.spin);
      f.u.uShape.value.set(KIND[s.kind], s.size, shaft ? SHAFT_A * 0.68 : 3.05, span);
      f.u.uRgb.value.set(...s.rgb); f.u.uEmit.value = s.emit; f.u.uExposure.value = exposure; f.u.uFog.value = fog;
      lamps.tint(f.u.uAmb.value, f.dr, f.dq);
      for (const i of [0, 1] as const) {
        const p = f.u.uLampPos.value[i]; lamps.position(f.dr, f.dq, 0, i, p); p.y = LAMP_Y;
        lamps.halo(f.dr, f.dq, 0, i, f.u.uLampCol.value[i]);
      }
    }
  }
  /** 換気孔に紙の降っている、いちばん近い所までの距離（なければ Infinity） */
  distance(x: number, z: number) { return this.fields.reduce((a, f) => (f.spec?.kind === 'paper' ? Math.min(a, Math.hypot(f.dr * P - x, f.dq * D - z)) : a), Infinity); }
}
