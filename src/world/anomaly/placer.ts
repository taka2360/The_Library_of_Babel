import { A, BOOK_D, BOOK_H, D, HALL_HW, PASS, PASS_DOOR, RAIL_H, SHAFT_A, SHELF_DEPTH, STAIR_R, STAIR_X, STAIR_Z } from '../layout';
import { hexPoly } from '../geo';
import { laneZ } from '../../player/autowalk';
import { ITEMS, ITEM_INDEX, ItemId } from './items';
import type { RGB } from './core';

// 小物を室に置く。座標はセル局所（室の中心が原点、+X がホール）。
// 歩く道をふさぐ置き方や、ほかの物に重なる置き方は、ここで断る。だから、並べ方のほうは気にしなくてよい。

export interface PutOptions {
  /** 向き（+Z が正面。0 = +Z を向く、π/2 = +X を向く）、前後と左右の傾き */ yaw?: number; pitch?: number; roll?: number;
  /** 大きさ（倍率、または x, y, z） */ s?: number | [number, number, number];
  /** 0..1。本なら革の色、ほかは濃淡が変わる */ tint?: number;
  /** 色を直に決める（MATTE・GLOSS・FLAME の面） */ color?: RGB;
  /** 浮き沈みの幅(m)、回る速さ(rad/s)、揺れの幅(rad)、動きのずれ(0..1) */ bob?: number; spin?: number; swing?: number; phase?: number;
  /** 重なりや道をふさぐかどうかを調べずに置く */ force?: boolean;
}

/** 1 つの小物: 種類と、インスタンス属性 16 個（位置3・予備・回転4・大きさ3・色・動き4） */
export interface Prop { k: number; d: Float32Array }

const K = Math.sqrt(3) / 2;
export const hexMax = (x: number, z: number) => Math.max(Math.abs(x), Math.abs(0.5 * x + K * z), Math.abs(0.5 * x - K * z));
/** 閲覧室の床で、物を置ける範囲（中心からの辺までの距離） */
export const FLOOR_IN = SHAFT_A + 0.14, FLOOR_OUT = A - SHELF_DEPTH - 0.04;
/** 手すりの上面の高さ */
export const RAIL_TOP = RAIL_H + 0.018;

/** 色を 1 つの数に詰める（1 以上なら色、0..1 なら tint。頂点シェーダーがほどく） */
const pack = (c: RGB) => 1 + [0, 1, 2].reduce((a, i) => a + Math.min(63, Math.max(0, Math.round(Math.sqrt(Math.min(c[i], 4) / 4) * 63))) * Math.pow(64, i), 0);

export class Placer {
  readonly props: Prop[] = [];
  /** 当たり判定の円 */
  readonly solids: [number, number, number][] = [];
  private taken: [number, number, number][] = [];
  private layer = 0;

  /** 歩く道（漫歩の道筋、横通路の小扉、階段の入口）からの余裕。負なら道の上 */
  static clearance(x: number, z: number): number {
    if (Math.abs(z) > HALL_HW && x > A) return Math.abs(x - (PASS_DOOR.x0 + PASS_DOOR.x1) / 2); // 横通路
    const lane = Math.abs(Math.abs(z) - laneZ(x)) * 0.92;
    if (x < A) return lane;
    const door = Math.abs(z) > 0.9 ? Math.max(Math.abs(x - (PASS_DOOR.x0 + PASS_DOOR.x1) / 2), 0) : 9;
    const stair = x < STAIR_X && Math.abs(z) < 1.5 ? Math.abs(z) * 0.6 : 9;
    return Math.min(lane, door, stair);
  }
  /** 床の上か（閲覧室かホールの中で、換気孔・階段・棚に掛からない） */
  static onFloor(x: number, z: number, r: number): boolean {
    if (x < A - 0.25) { const m = hexMax(x, z); return m > FLOOR_IN + r && m < FLOOR_OUT - r * 0.9 && x > -A; }
    if (z > HALL_HW + 0.3 && z < D - HALL_HW - 0.3) return x > PASS.x0 + r * 0.5 && x < PASS.x1 - r * 0.5;
    return x < A + 4 - 0.1 - r && Math.abs(z) < HALL_HW - 0.06 - r && Math.hypot(x - STAIR_X, z - STAIR_Z) > STAIR_R + r;
  }
  /** 宙に置くものが、歩く人の頭や体の高さに来るとき、道の脇へよける（閲覧室だけ。中心からの向きは変えない）。r = 物の半径、y0..y1 = 高さの範囲 */
  static aside(x: number, z: number, r: number, y0: number, y1: number): [number, number] {
    const need = r + 0.24, d = Math.hypot(x, z);
    if (y0 > 1.85 || y1 < 0.3 || d < 0.05 || x > A || Placer.clearance(x, z) >= need) return [x, z];
    for (let i = 1; i < 30; i++) for (const s of [1, -1]) {
      const k = (d + s * i * 0.06) / d, m = hexMax(x * k, z * k);
      if (k > 0 && m < FLOOR_OUT - r * 0.5 && Placer.clearance(x * k, z * k) >= need) return [x * k, z * k];
    }
    return [x, z];
  }
  free(x: number, z: number, r: number): boolean {
    for (const [tx, tz, tr] of this.taken) if (Math.hypot(x - tx, z - tz) < r + tr) return false;
    return true;
  }

  /** 床に置く。置けなければ false */
  floor(id: ItemId, x: number, z: number, o: PutOptions = {}): boolean {
    const it = ITEMS[ITEM_INDEX.get(id)!], s = o.s === undefined ? 1 : typeof o.s === 'number' ? o.s : Math.max(o.s[0], o.s[2]);
    const foot = it.foot * (id === 'book' || id === 'tome' ? 1 : s), solid = (it.solid ?? 0) * s;
    if (!o.force) {
      if (!Placer.onFloor(x, z, Math.min(foot, 0.35) * 0.8)) return false;
      if (!it.flat && Placer.clearance(x, z) < (solid ? solid + 0.3 : Math.min(foot, 0.2) + 0.05)) return false;
      if (!it.flat && !this.free(x, z, foot * 0.92)) return false;
    }
    if (!it.flat) this.taken.push([x, z, foot]);
    if (solid) this.solids.push([x, z, solid]);
    // 紙や線が同じ高さで重なってちらつかないよう、少しずつ持ち上げる
    this.put(id, x, it.flat && !o.force ? (this.layer++ % 40) * 0.0006 : 0, z, o);
    return true;
  }

  /** 場所を問わずに置く（宙・手すり・壁・天井・机の上） */
  put(id: ItemId, x: number, y: number, z: number, o: PutOptions = {}) {
    const k = ITEM_INDEX.get(id);
    if (k === undefined) throw new Error(`小物がありません: ${id}`);
    const s = o.s ?? 1, [sx, sy, sz] = typeof s === 'number' ? [s, s, s] : s;
    // 回転: 向き(Y) → 前後(X) → 左右(Z)
    const a = (o.yaw ?? 0) / 2, b = (o.pitch ?? 0) / 2, c = (o.roll ?? 0) / 2;
    const ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b), cc = Math.cos(c), sc = Math.sin(c);
    const yx = [ca * sb, sa * cb, -sa * sb, ca * cb]; // Y * X
    this.props.push({ k, d: Float32Array.of(
      x, y, z, 0,
      yx[0] * cc + yx[1] * sc, yx[1] * cc - yx[0] * sc, yx[2] * cc + yx[3] * sc, yx[3] * cc - yx[2] * sc,
      sx, sy, sz, o.color ? pack(o.color) : (((o.tint ?? 0) % 1) + 1) % 1,
      o.bob ?? 0, o.spin ?? 0, o.swing ?? 0, o.bob || o.spin || o.swing ? 0.01 + 0.98 * (o.phase ?? 0) : 0,
    ) });
  }

  // ── よく使う組み立て ──
  /** 本を 1 冊、平らに。返り値は厚み */
  book(x: number, y: number, z: number, yaw: number, rnd: () => number, o: PutOptions = {}): number {
    const t = 0.045 + rnd() * 0.003; // 棚の本と同じ判型
    this.put('book', x, y, z, { yaw, tint: rnd(), ...o, s: [BOOK_D - rnd() * 0.005, t, BOOK_H - rnd() * 0.004] });
    return t;
  }
  /** 積み上がった本。lean = 傾き具合 */
  pile(x: number, z: number, n: number, rnd: () => number, o: { lean?: number; y?: number; twist?: number; force?: boolean } = {}): boolean {
    if (!o.force && (!Placer.onFloor(x, z, 0.1) || Placer.clearance(x, z) < (n > 7 ? 0.42 : 0.24) || !this.free(x, z, 0.17))) return false;
    this.taken.push([x, z, 0.17]);
    if (n > 7) this.solids.push([x, z, 0.15]);
    let y = o.y ?? 0, dx = 0, dz = 0;
    const base = rnd() * Math.PI, dir = rnd() * 6.283, lean = o.lean ?? 0;
    for (let i = 0; i < n; i++) {
      dx += (rnd() - 0.5) * 0.03 + Math.cos(dir) * lean * 0.012; dz += (rnd() - 0.5) * 0.03 + Math.sin(dir) * lean * 0.012;
      y += this.book(x + dx, y, z + dz, base + (o.twist ? i * o.twist : (rnd() - 0.5) * 0.7), rnd);
    }
    return true;
  }
  /** 蝋燭と炎。lit = false なら消えている */
  candle(x: number, y: number, z: number, h: number, lit = true, phase = 0, color?: RGB) {
    this.put('candle', x, y, z, { s: [1, h, 1], tint: phase });
    if (lit) this.put('flame', x, y + h - 0.002, z, { swing: 0.07, phase, color });
  }
  /** 床に引いた線 */
  line(x0: number, z0: number, x1: number, z1: number, w: number, color: RGB, y = 0) {
    this.put('stroke', (x0 + x1) / 2, y, (z0 + z1) / 2, { yaw: -Math.atan2(z1 - z0, x1 - x0), s: [Math.hypot(x1 - x0, z1 - z0) + w * 0.6, 1, w], color });
  }
}

/** 手すりの上の点。t = 0..6（辺の番号＋辺の上の位置）。返り値は x, z, 外向きの角度（yaw） */
export function railPoint(t: number): [number, number, number] {
  const p = RAIL_POLY, i = ((Math.floor(t) % 6) + 6) % 6, f = t - Math.floor(t), [ax, az] = p[i], [bx, bz] = p[(i + 1) % 6];
  const x = ax + (bx - ax) * f, z = az + (bz - az) * f, a = ((i + 1) * Math.PI) / 3;
  return [x, z, Math.atan2(Math.cos(a), Math.sin(a))];
}
const RAIL_POLY = hexPoly(SHAFT_A + 0.05);
