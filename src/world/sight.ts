import type * as THREE from 'three';
import { A, CEIL, D, H, HALL_HW, P, SHAFT_A, STAIR_R, STAIR_X, STAIR_Z } from './layout';

// 見通し。壁と床は光を通さないので、よその室は、戸口・換気孔・階段の穴を通してしか見えない。
// 目のある所から、開口を「窓」としてたどり、窓の重なりが画面に残るあいだだけ先へ進む。残らなければ、その先の室は描かなくてよい。
// 窓は、縁の造作の張り出しぶんだけ大きめの箱で表すので、見えているものを消すことはない。

/** 区画: 閲覧室・ホール・横通路。どれも、室の番号（基準の室からのずれ）と組にして指す */
const ROOM = 0, HALL = 1, PASS = 2;
/** 開口の箱 [x0, x1, y0, y1, z0, z1]（室の中の座標）。形の張り出しは cell.ts / cellFine.ts に合わせてある */
type Box = readonly [number, number, number, number, number, number];
/** 閲覧室（-X 側）と、手前のホール。袖壁と楣がホールの側へ 0.3 張り出す */
const WEST: Box = [-A - 0.33, -A + 0.03, -0.02, CEIL + 0.06, -HALL_HW - 0.32, HALL_HW + 0.32];
/** 閲覧室（+X 側）とホール */
const EAST: Box = [A - 0.03, A + 0.33, -0.02, CEIL + 0.06, -HALL_HW - 0.32, HALL_HW + 0.32];
/** ホールと、+Z 側の横通路 */
const DOOR: Box = [6.35, 7.45, -0.02, 2.2, HALL_HW - 0.05, HALL_HW + 0.35];
/** 横通路と、その先（次の回廊）のホール */
const FAR_DOOR: Box = [6.35, 7.45, -0.02, 2.2, D - HALL_HW - 0.35, D - HALL_HW + 0.05];
/** 換気孔（床の高さ）。遠景用の形は、縁が上の階へ 0.1 出る */
const SHAFT: Box = [-SHAFT_A * 1.16, SHAFT_A * 1.16, -0.03, 0.12, -SHAFT_A * 1.16, SHAFT_A * 1.16];
/** 階段の穴（床の高さ）。下の階の手すりが、上へ 0.64 出る */
const WELL: Box = [STAIR_X - STAIR_R - 0.12, STAIR_X + STAIR_R + 0.12, -0.03, 0.68, STAIR_Z - STAIR_R - 0.12, STAIR_Z + STAIR_R + 0.12];

/** 画面の外へどれだけ余分に見込むか（画素の中のずらしや、計算の誤差のぶん） */
const PAD = 0.004, NEAR = 0.02;

/** 目の届いた区画と、そこまでの窓が画面に占める範囲 */
interface Reached { kind: number; r: number; q: number; z: number; x0: number; x1: number; y0: number; y1: number }

/** 室 → 番号 */
const cellKey = (r: number, q: number, z: number) => ((r + 64) * 128 + q + 64) * 128 + z + 64;

// 毎フレーム、数百の窓を調べるので、物を作らずに使い回す
export class Sight {
  /** 目のある室 → たどる室。どれかの描く室へ向かう途中にある室だけをたどれば足りる */
  private ways = new Map<number, Set<number>>();
  private way!: Set<number>;
  private m!: ArrayLike<number>;
  private mirror = false; private floor = 0;
  /** 直前の窓が画面に占める範囲 */
  private x0 = 0; private x1 = 0; private y0 = 0; private y1 = 0;
  /** 窓の 8 つの角の、射影した位置（x, y, w） */
  private c = new Float64Array(24);
  /** いま調べている区画と、次に調べる区画（now[0..count]） */
  private now: Reached[] = []; private next: Reached[] = []; private count = 0;
  /** 次に調べる区画の、番号 → next の中の位置 */
  private at = new Map<number, number>();

  /** rooms = 描くことのある室（streaming.ts の SLOTS） */
  constructor(private rooms: readonly { dr: number; dq: number; dz: number }[]) {}

  private waysFrom(r0: number, q0: number, z0: number) {
    const key = cellKey(r0, q0, z0), old = this.ways.get(key); if (old) return old;
    const to = new Set<number>();
    for (const { dr, dq, dz } of this.rooms)
      for (let r = Math.min(r0, dr); r <= Math.max(r0, dr); r++) for (let q = Math.min(q0, dq); q <= Math.max(q0, dq); q++) for (let z = Math.min(z0, dz); z <= Math.max(z0, dz); z++) to.add(cellKey(r, q, z));
    this.ways.set(key, to);
    return to;
  }

  /**
   * eye から見える室を mark に渡す。view = 射影 × 視野の行列。
   * mirror = 床に映る像を見る、床下の目か（eye には、映る前の、床の上の目の位置を渡す）
   *
   * まっすぐな視線は引き返さないので、どの区画へも、東西・南北・上下のそれぞれに一方向へだけ進んで着く。
   * どの道筋でも着くまでの歩数は同じなので、1 歩ずつ進めながら、同じ区画に着いた窓をひとつに束ねられる。
   */
  look(eye: THREE.Vector3, view: THREE.Matrix4, mirror: boolean, mark: (dr: number, dq: number, dz: number) => void) {
    this.m = view.elements; this.mirror = mirror;
    const r0 = Math.floor((eye.x + A) / P), x = eye.x - r0 * P, z0 = this.floor = Math.floor(eye.y / H);
    const q0 = x < A ? Math.round(eye.z / D) : Math.floor((eye.z + HALL_HW) / D), kind0 = x < A ? ROOM : eye.z - q0 * D > HALL_HW ? PASS : HALL;
    const X = 2 * r0 + +(kind0 !== ROOM), Q = 2 * q0 + +(kind0 === PASS);
    this.count = 0; this.at.clear(); this.way = this.waysFrom(r0, q0, z0);
    this.add(kind0, r0, q0, z0, -1, 1, -1, 1);
    while (this.count) {
      const now = this.next, n = this.count;
      this.next = this.now; this.now = now; this.count = 0; this.at.clear();
      for (let i = 0; i < n; i++) {
        const f = now[i], { kind, r, q, z } = f, sr = 2 * r + +(kind !== ROOM) - X, sq = 2 * q + +(kind === PASS) - Q, sz = z - z0;
        mark(r, q, z);
        if (kind === ROOM) {
          if (sr >= 0) this.through(f, EAST, r, q, z, HALL, r, q, z);
          if (sr <= 0) this.through(f, WEST, r, q, z, HALL, r - 1, q, z);
        } else if (kind === HALL) {
          if (sr >= 0) this.through(f, WEST, r + 1, q, z, ROOM, r + 1, q, z);
          if (sr <= 0) this.through(f, EAST, r, q, z, ROOM, r, q, z);
          if (sq >= 0) this.through(f, DOOR, r, q, z, PASS, r, q, z);
          if (sq <= 0) this.through(f, FAR_DOOR, r, q - 1, z, PASS, r, q - 1, z);
        } else {
          if (sq >= 0) this.through(f, FAR_DOOR, r, q, z, HALL, r, q + 1, z);
          if (sq <= 0) this.through(f, DOOR, r, q, z, HALL, r, q, z);
          continue;
        }
        const hole = kind === ROOM ? SHAFT : WELL;
        if (sz >= 0) this.through(f, hole, r, q, z + 1, kind, r, q, z + 1);
        if (sz <= 0 && !mirror) this.through(f, hole, r, q, z, kind, r, q, z - 1);
        // 床に映るのは、床より上のものだけ。下の階で映るのは、階段の穴から上へ出ている手すりしかない
        else if (sz === 0 && mirror && kind === HALL && this.window(WELL, r, q, z, false) && this.x0 < f.x1 && this.x1 > f.x0 && this.y0 < f.y1 && this.y1 > f.y0) mark(r, q, z - 1);
      }
    }
  }

  /** 区画 from から、室 (br, bq, bz) の開口 box を通して、区画 (kind, r, q, z) が見えるなら、次に調べる */
  private through(from: Reached, box: Box, br: number, bq: number, bz: number, kind: number, r: number, q: number, z: number) {
    const cell = cellKey(r, q, z);
    if (!this.way.has(cell) || !this.window(box, br, bq, bz, z === from.z)) return;
    const a = Math.max(from.x0, this.x0), b = Math.min(from.x1, this.x1), c = Math.max(from.y0, this.y0), d = Math.min(from.y1, this.y1);
    if (a >= b || c >= d) return;
    const key = cell * 3 + kind, i = this.at.get(key);
    if (i === undefined) { this.at.set(key, this.count); this.add(kind, r, q, z, a, b, c, d); return; }
    const old = this.next[i];
    if (a < old.x0) old.x0 = a; if (b > old.x1) old.x1 = b; if (c < old.y0) old.y0 = c; if (d > old.y1) old.y1 = d;
  }
  private add(kind: number, r: number, q: number, z: number, x0: number, x1: number, y0: number, y1: number) {
    const o = this.next[this.count];
    if (o) { o.kind = kind; o.r = r; o.q = q; o.z = z; o.x0 = x0; o.x1 = x1; o.y0 = y0; o.y1 = y1; } else this.next[this.count] = { kind, r, q, z, x0, x1, y0, y1 };
    this.count++;
  }

  /** 開口の箱が画面に占める範囲を求める。まったく写らなければ false。side = 横へ抜ける開口か */
  private window(b: Box, r: number, q: number, z: number, side: boolean): boolean {
    const m = this.m, c = this.c, ox = r * P, oy = z * H, oz = q * D;
    // 床に映る像では、目が床下にあるので、床に当たる前の視線は、開口の、床を境に裏返した所を通る
    const low = this.mirror && side && z === this.floor ? -b[3] : b[2];
    let front = 0, x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (let i = 0; i < 8; i++) {
      const x = ox + b[i & 1], y = oy + (i & 2 ? b[3] : low), v = oz + b[4 + (i >> 2)], w = m[3] * x + m[7] * y + m[11] * v + m[15];
      const cx = m[0] * x + m[4] * y + m[8] * v + m[12], cy = m[1] * x + m[5] * y + m[9] * v + m[13], o = i * 3;
      c[o] = cx; c[o + 1] = cy; c[o + 2] = w;
      if (w > NEAR) { const h = cx / w, u = cy / w; if (h < x0) x0 = h; if (h > x1) x1 = h; if (u < y0) y0 = u; if (u > y1) y1 = u; front++; }
    }
    if (!front) return false;
    // 目の前後にまたがる辺は、目のすぐ前で切る
    if (front < 8) for (let i = 0; i < 8; i++) for (let k = 1; k < 8; k <<= 1) {
      if (i & k) continue;
      const a = i * 3, e = (i | k) * 3, d = c[a + 2] - NEAR, g = c[e + 2] - NEAR;
      if (d > 0 === g > 0) continue;
      const t = d / (d - g), h = (c[a] + (c[e] - c[a]) * t) / NEAR, u = (c[a + 1] + (c[e + 1] - c[a + 1]) * t) / NEAR;
      if (h < x0) x0 = h; if (h > x1) x1 = h; if (u < y0) y0 = u; if (u > y1) y1 = u;
    }
    this.x0 = x0 - PAD; this.x1 = x1 + PAD; this.y0 = y0 - PAD; this.y1 = y1 + PAD;
    return true;
  }
}
