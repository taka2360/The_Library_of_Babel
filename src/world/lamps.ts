import * as THREE from 'three';
import { P, D, H, lampPositions } from './layout';
import { cellState, known, LAMP_MIN, CellState } from './anomaly';
import { clamp } from './anomaly/core';
import { Happenings } from './anomaly/events';
import type { Env, Lamp } from './anomaly/state';

// 周囲の室の灯りと様子を表（テクスチャ）にまとめ、シェーダーがどの室のものも読めるようにする。
//
//  uIdx    … 基準の室からのずれ → 表の列（3D テクスチャ、変わらない）
//  uLights … 室ごとの灯り: ランプ 2 つ・ランプではない光 2 つ・影の中の色（動くので毎フレーム）
//  uCells  … 室ごとの見た目: 塗り・水・積もるもの・背表紙・本の出入り（室が変わったときだけ）
//
// 灯りの動きの式は、すべて TypeScript 側（anomaly/light.ts と events.ts）にある。ここで求めた値を
// 描画・光の散乱・目の慣れ・ランプの唸りのすべてが使うので、見えている明るさと必ず一致する。

const NX = 32, NY = 104, NZ = 24, OX = 16, OY = 52, OZ = 12;
/** 灯りの表と見た目の表の行数 */
const L_ROWS = 7, C_ROWS = 9;
/** 灯りの変わる速さの上限（もとの明るさに対して、毎秒）。どんな異変でも、速い明滅にはならない */
const RATE = 2.2;

export const LAMP_GLSL = /* glsl */ `
uniform highp usampler3D uIdx;
uniform highp sampler2D uLights;
uniform highp sampler2D uCells;
uniform float uTime;
int cellIndex(ivec3 c) { return int(texelFetch(uIdx, c + ivec3(${OX}, ${OY}, ${OZ}), 0).r); }
// 行 0, 1 = ランプ（照らす光の色と、灯りの見た目の明るさ）、2, 3 = 閲覧室の光（色と大きさ、位置と漏れ光か）、4, 5 = ホールの光、6 = 影の中の色
vec4 lightRow(int i, int row) { return texelFetch(uLights, ivec2(i, row), 0); }
vec4 cellRow(int i, int row) { return texelFetch(uCells, ivec2(i, row), 0); }
// 明るさをそろえた、灯りの色
vec3 hueOf(vec3 c) { return c * (0.775 / max(dot(c, vec3(0.2126, 0.7152, 0.0722)), 1e-4)); }
`;

/** 室ごとの印。何もない室では、シェーダーが表を読まずに済む（libraryMaterial.ts の vFlags） */
export const FLAG = { ROOM_GLOW: 1, HALL_GLOW: 2, PASS_GLOW: 4, LOOK: 8, PUSH: 16 } as const;
/** このどれかがある室は、全部入りのシェーダーで描く */
export const FULL = FLAG.ROOM_GLOW | FLAG.HALL_GLOW | FLAG.PASS_GLOW | FLAG.LOOK;

/** 歩く人の様子（基準の室からの座標） */
export interface Walker { x: number; z: number; yaw: number; /** 直前の足音の余韻 */ step: number; still: number }
interface Live { v: Float32Array; g: [number, number]; t: number; settled: boolean }

export class LampField {
  readonly index: THREE.Data3DTexture;
  readonly lights: THREE.DataTexture;
  readonly cells: THREE.DataTexture;
  /** 渡ってくるもの */ readonly events = new Happenings();
  flicker = 1;
  readonly local = lampPositions().map((p) => new THREE.Vector3(...p));
  private list: [number, number, number][];
  private at: Uint16Array;
  private L: Float32Array; private C: Float32Array;
  private W: number;
  private states: CellState[] = [];
  private live = new WeakMap<CellState, Live>();
  private q = 0; private r = 0; private z = 0;
  private time = 0; private entered = 0;
  private lit: Lamp = { light: 1, look: 1, rgb: [1, 1, 1] };
  private tmp = new Float32Array(4);
  private ahead: [number, number, number][] = [];

  /** slots = 描く室（基準の室からのずれ）。それを照らしうる隣の室まで含めて表にする */
  constructor(slots: { dr: number; dq: number; dz: number; lod: number }[]) {
    const set = new Map<string, [number, number, number]>();
    const add = (r: number, z: number, q: number) => {
      if (r >= -OX && r < NX - OX && z >= -OY && z < NY - OY && q >= -OZ && q < NZ - OZ) set.set(`${r},${z},${q}`, [r, z, q]);
    };
    for (const s of slots) {
      for (const k of [-2, -1, 0, 1, 2]) add(s.dr, s.dz + k, s.dq);
      if (s.lod === 2) continue; // 換気孔の奥の階は、上下の階の灯りしか届かない
      add(s.dr - 1, s.dz, s.dq); add(s.dr + 1, s.dz, s.dq);
      add(s.dr, s.dz, s.dq + 1); add(s.dr + 1, s.dz, s.dq + 1); add(s.dr, s.dz, s.dq - 1);
    }
    this.list = [...set.values()];
    this.W = this.list.length + 1; // 列 0 は「表にない室」（ごく暗い、もとの色の灯り）
    this.at = new Uint16Array(NX * NY * NZ);
    this.list.forEach(([r, z, q], i) => { this.at[r + OX + NX * (z + OY + NY * (q + OZ))] = i + 1; });
    this.index = new THREE.Data3DTexture(this.at, NX, NY, NZ);
    this.index.format = THREE.RedIntegerFormat; this.index.type = THREE.UnsignedShortType; this.index.internalFormat = 'R16UI';
    this.index.minFilter = this.index.magFilter = THREE.NearestFilter;
    this.index.unpackAlignment = 2; this.index.generateMipmaps = false; this.index.needsUpdate = true;
    this.L = new Float32Array(this.W * L_ROWS * 4); this.C = new Float32Array(this.W * C_ROWS * 4);
    const table = (d: Float32Array, rows: number) => { const t = new THREE.DataTexture(d as Float32Array<ArrayBuffer>, this.W, rows, THREE.RGBAFormat, THREE.FloatType); t.minFilter = t.magFilter = THREE.NearestFilter; t.generateMipmaps = false; return t; };
    this.lights = table(this.L, L_ROWS); this.cells = table(this.C, C_ROWS);
    for (const row of [0, 1, 6]) this.L.set([0.05, 0.037, 0.023, 0.05], row * this.W * 4);
  }

  /** 表の列の番号 */
  indexOf(dr: number, dz: number, dq: number): number {
    return dr < -OX || dr >= NX - OX || dz < -OY || dz >= NY - OY || dq < -OZ || dq >= NZ - OZ ? 0 : this.at[dr + OX + NX * (dz + OY + NY * (dq + OZ))];
  }

  /** 室の印（FLAG の和）。ランプではない光は、閲覧室・ホール・横通路のそれぞれに届くものだけを数える */
  flags(dr: number, dq: number, dz: number): number {
    const s = (a: number, b: number) => this.states[this.indexOf(dr + a, dz, dq + b) - 1], g = (a: number, b: number, k: 0 | 1) => !!s(a, b)?.glows[k], me = s(0, 0);
    if (!me) return 0;
    const p = me.spines;
    return (g(0, 0, 0) || g(0, 0, 1) || g(-1, 0, 1) ? FLAG.ROOM_GLOW : 0) | (g(0, 0, 0) || g(1, 0, 0) || g(0, 0, 1) || g(0, -1, 1) ? FLAG.HALL_GLOW : 0) | (g(0, 0, 1) || g(0, 1, 1) ? FLAG.PASS_GLOW : 0)
      | (me.painted > 0 || p.base || p.pattern || p.reverse || p.gilt !== 1 || me.floor.cover > 0 ? FLAG.LOOK : 0) | (me.push.mode ? FLAG.PUSH : 0);
  }

  /** 基準の室が変わったとき（または、室の様子が変わったとき）に呼ぶ */
  rebase(q: number, r: number, z: number) {
    if (q !== this.q || r !== this.r || z !== this.z) { this.events.shift(r - this.r, q - this.q, z - this.z); this.entered = this.time; }
    this.q = q; this.r = r; this.z = z;
    this.list.forEach(([dr, dz, dq], i) => { this.look(i + 1, (this.states[i] = cellState(q + dq, r + dr, z + dz))); });
    this.cells.needsUpdate = true;
    this.fill(0, null, true);
    // 次に移りうる室を、暇なときに先に求めておく
    this.ahead = [];
    for (const [sr, sz, sq] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) for (const [dr, dz, dq] of this.list) if (!this.indexOf(dr + sr, dz + sz, dq + sq)) this.ahead.push([dr + sr, dz + sz, dq + sq]);
  }
  /** 1 フレームに少しずつ、先の室を求める */
  prepare(ms = 0.6) {
    if (!this.ahead.length) return;
    const end = performance.now() + ms;
    while (this.ahead.length && performance.now() < end) { const [dr, dz, dq] = this.ahead.pop()!; if (!known(this.q + dq, this.r + dr, this.z + dz)) cellState(this.q + dq, this.r + dr, this.z + dz); }
  }

  /** 室の見た目を表に書く。並びは libraryMaterial.ts の cellRow の使い方と一致させる */
  private look(i: number, s: CellState) {
    const put = (row: number, a: number, b: number, c: number, d: number) => { const o = (row * this.W + i) * 4; this.C[o] = a; this.C[o + 1] = b; this.C[o + 2] = c; this.C[o + 3] = d; };
    const f = s.floor, p = s.spines, u = s.push;
    put(0, ...s.paint, s.painted);
    put(1, f.damp, f.scale, f.ghost, f.cover);
    put(2, ...f.coverRgb, f.coverScale);
    put(3, ...f.water, f.ripple);
    put(4, p.base ? 1 : 0, p.pattern, p.p[0], p.p[1]);
    put(5, ...(p.base ?? [0, 0, 0] as [number, number, number]), p.p[2]);
    put(6, ...p.color, p.emit);
    put(7, p.reverse, p.gilt, u.speed, u.p[2]);
    put(8, u.mode, u.amp, u.p[0], u.p[1]);
  }

  /** 灯りを表に書く。force = 動きのない室も書き直す */
  private fill(dt: number, who: Walker | null, force: boolean) {
    const on = this.flicker > 0, ev = this.events.now, W = this.W, L = this.L, T = this.tmp, l = this.lit;
    let any = force;
    const env: Env = { t: this.time, dist: 99, here: false, since: -1, step: 0, still: 0, gaze: 0, q: 0, r: 0, z: 0 };
    for (let i = 0; i < this.list.length; i++) {
      const s = this.states[i], [dr, dz, dq] = this.list[i];
      let live = this.live.get(s);
      const fresh = !live || this.time - live.t > 0.6 || this.time < live.t;
      if (!live) this.live.set(s, (live = { v: new Float32Array(8), g: [1, 1], t: 0, settled: false }));
      const moving = on && (s.moves.length > 0 || !!s.glows[0]?.move || !!s.glows[1]?.move);
      if (!force && !moving && !ev && live.settled) { live.t = this.time; continue; }
      env.q = this.q + dq; env.r = this.r + dr; env.z = this.z + dz;
      env.here = dr === 0 && dq === 0 && dz === 0; env.since = env.here ? this.time - this.entered : -1;
      const ex = dr * P - (who?.x ?? 0), ez = dq * D - (who?.z ?? 0), dist = Math.hypot(ex, ez);
      env.dist = dz === 0 ? dist : 99; env.step = who?.step ?? 0; env.still = who?.still ?? 0;
      env.gaze = who && dz === 0 ? (dist < 2 ? 1 : (-Math.sin(who.yaw) * ex - Math.cos(who.yaw) * ez) / dist) : 0;
      const wave = ev ? this.events.at(dr, dq, dz) : 0;
      let settled = true;
      for (const j of [0, 1] as const) {
        const src = s.lamps[j];
        l.light = src.light; l.look = src.look; l.rgb = src.rgb;
        if (on) for (const m of s.moves) m(l, env, j);
        const v = clamp(l.light, LAMP_MIN, 4);
        T[0] = l.rgb[0] * v; T[1] = l.rgb[1] * v; T[2] = l.rgb[2] * v; T[3] = clamp(l.look, LAMP_MIN, 2.2);
        if (wave > 0) { this.events.tint(T, 0, wave); T[3] = clamp(T[3], LAMP_MIN, 2.2); const y = (0.2126 * T[0] + 0.7152 * T[1] + 0.0722 * T[2]) / 0.775; if (y < LAMP_MIN) for (let c = 0; c < 3; c++) T[c] *= LAMP_MIN / Math.max(y, 1e-5); }
        const max = RATE * dt * Math.max(1, src.light);
        for (let c = 0; c < 4; c++) {
          const o = j * 4 + c, d = T[c] - live.v[o];
          if (fresh || Math.abs(d) <= max) live.v[o] = T[c]; else { live.v[o] += Math.sign(d) * max; settled = false; }
          L[(j * W + i + 1) * 4 + c] = live.v[o];
        }
      }
      for (const j of [0, 1] as const) {
        const g = s.glows[j], a = ((2 + j * 2) * W + i + 1) * 4, b = a + W * 4;
        if (!g) { L[a] = L[a + 1] = L[a + 2] = L[a + 3] = 0; continue; }
        const want = on && g.move ? Math.max(0, g.move(env)) : 1, d = want - live.g[j], max = RATE * dt;
        if (fresh || Math.abs(d) <= max) live.g[j] = want; else { live.g[j] += Math.sign(d) * max; settled = false; }
        const k = live.g[j];
        L[a] = g.rgb[0] * k; L[a + 1] = g.rgb[1] * k; L[a + 2] = g.rgb[2] * k; L[a + 3] = g.soft;
        L[b] = g.x; L[b + 1] = g.y; L[b + 2] = g.z; L[b + 3] = g.leak ? 1 : 0;
      }
      // 影の中の色: 2 つのランプの色を混ぜたもの
      const v = live.v, x = v[0] + v[4], y = v[1] + v[5], w = v[2] + v[6], k = (s.ambient * 0.775) / Math.max(0.2126 * x + 0.7152 * y + 0.0722 * w, 1e-4), o = (6 * W + i + 1) * 4;
      L[o] = x * k; L[o + 1] = y * k; L[o + 2] = w * k;
      live.t = this.time; live.settled = settled && !ev;
      any = true;
    }
    if (any) this.lights.needsUpdate = true;
  }

  /** dt = フレーム時間、walk = 歩いているあいだだけ進む時間（出来事はこちらで進む） */
  update(time: number, dt: number, walk: number, who: Walker) {
    this.time = time;
    this.events.update(walk, this.flicker > 0);
    this.fill(Math.min(dt, 0.1), who, false);
    this.prepare();
  }
  /** 灯りの揺らぎの設定が変わったとき */
  refresh() { if (this.states.length) this.fill(1, null, true); }

  private lum(dr: number, dq: number, dz: number, i: 0 | 1) { return (i * this.W + this.indexOf(dr, dz, dq)) * 4; }
  /** ランプの照らす明るさ（もとの明るさ = 1） */
  level(dr: number, dq: number, dz: number, i: 0 | 1): number { const o = this.lum(dr, dq, dz, i), L = this.L; return (0.2126 * L[o] + 0.7152 * L[o + 1] + 0.0722 * L[o + 2]) / 0.775; }
  /** ランプのまわりの光の散り方に使う、色つきの明るさ */
  halo(dr: number, dq: number, dz: number, i: 0 | 1, out: THREE.Vector3) {
    const o = this.lum(dr, dq, dz, i), L = this.L, v = this.level(dr, dq, dz, i), k = (0.5 * v + 0.5 * L[o + 3]) / Math.max(v, 1e-4);
    return out.set(L[o] * k, L[o + 1] * k, L[o + 2] * k);
  }
  /** ランプではない光（0 = 閲覧室、1 = ホール）。なければ false */
  glow(dr: number, dq: number, dz: number, area: 0 | 1, rgb: THREE.Vector3, pos: THREE.Vector3): boolean {
    const a = ((2 + area * 2) * this.W + this.indexOf(dr, dz, dq)) * 4, b = a + this.W * 4, L = this.L;
    if (L[a + 3] <= 0) return false;
    rgb.set(L[a], L[a + 1], L[a + 2]); pos.set(L[b] + dr * P, L[b + 1] + dz * H, L[b + 2] + dq * D);
    return true;
  }
  /** ランプのほかに室を明るくしているもの（浮かぶ灯り・影のない明るさ）の見積もり。目の慣れに使う */
  other(dr: number): number {
    const i = this.indexOf(dr, 0, 0), a = (2 * this.W + i) * 4, o = (6 * this.W + i) * 4, L = this.L, y = (k: number) => (0.2126 * L[k] + 0.7152 * L[k + 1] + 0.0722 * L[k + 2]) / 0.775;
    return 0.3 * y(a) + 0.03 * Math.max(0, y(o) - 1);
  }
  /** 室の灯りの色（明るさをそろえたもの） */
  tint(out: THREE.Color, dr = 0, dq = 0, dz = 0): THREE.Color {
    const a = this.lum(dr, dq, dz, 0), b = this.lum(dr, dq, dz, 1), L = this.L, x = L[a] + L[b], y = L[a + 1] + L[b + 1], w = L[a + 2] + L[b + 2], k = 0.775 / Math.max(0.2126 * x + 0.7152 * y + 0.0722 * w, 1e-4);
    return out.setRGB(x * k, y * k, w * k);
  }
  /** 頭上にどれだけ翳りが来ているか（0..1） */
  get waveHere() { const p = this.events.now; return p ? this.events.at(0, 0, 0) * clamp(1 - p.level) : 0; }
  /** ランプの位置（基準の室からの座標） */
  position(dr: number, dq: number, dz: number, i: 0 | 1, out: THREE.Vector3) { return out.copy(this.local[i]).add(TMP.set(dr * P, dz * H, dq * D)); }
}
const TMP = new THREE.Vector3();
