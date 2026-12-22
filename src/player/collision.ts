import { A, P, D, HALL_HW, SHELF_DEPTH, PASS_DOOR, SHAFT_A, STAIR_X, STAIR_Z, STAIR_R } from '../world/layout';

// 歩ける領域の符号付き距離（正 = 内側、壁までの距離）。平面座標 (x, z)、セル局所。
// 構造は周期的なので、周囲 3×3 セルの和集合で評価する。

const K = Math.sqrt(3) / 2;

export function hexMax(x: number, z: number) {
  return Math.max(Math.abs(x), Math.abs(0.5 * x + K * z), Math.abs(0.5 * x - K * z));
}
function rect(x: number, z: number, x0: number, x1: number, z0: number, z1: number) {
  return Math.min(x - x0, x1 - x, z - z0, z1 - z);
}

const ROOM_IN = A - SHELF_DEPTH - 0.03;

function walkCell(x: number, z: number) {
  let d = ROOM_IN - hexMax(x, z);
  d = Math.max(d, rect(x, z, A - 0.9, P - A + 0.9, -HALL_HW + 0.03, HALL_HW - 0.03));
  d = Math.max(d, rect(x, z, PASS_DOOR.x0, PASS_DOOR.x1, HALL_HW - 0.6, D - HALL_HW + 0.6));
  return d;
}
/** 椅子など、室ごとに違う小物の当たり判定（基準の室からの座標の円: x, z, 半径） */
let props: [number, number, number][] = [];
export function setObstacles(list: [number, number, number][]) { props = list; }

function obstacleCell(x: number, z: number, stair: boolean) {
  let d = hexMax(x, z) - (SHAFT_A + 0.09);
  if (stair) d = Math.min(d, Math.hypot(x - STAIR_X, z - STAIR_Z) - STAIR_R);
  return d;
}

export function sdf(x: number, z: number, stair = true): number {
  const r0 = Math.round(x / P), q0 = Math.round(z / D);
  let w = -1e9, o = 1e9;
  for (let dr = -1; dr <= 1; dr++) for (let dq = -1; dq <= 1; dq++) {
    const lx = x - (r0 + dr) * P, lz = z - (q0 + dq) * D;
    w = Math.max(w, walkCell(lx, lz));
    o = Math.min(o, obstacleCell(lx, lz, stair));
  }
  for (const [px, pz, pr] of props) o = Math.min(o, Math.hypot(x - px, z - pz) - pr);
  return Math.min(w, o);
}

/** 半径 rad の円をすべらせながら動かす */
export function slide(x: number, z: number, dx: number, dz: number, rad: number): [number, number] {
  const len = Math.hypot(dx, dz);
  const x0 = x, z0 = z;
  const steps = Math.max(1, Math.ceil(len / 0.04));
  const sx = dx / steps, sz = dz / steps;
  for (let i = 0; i < steps; i++) {
    let nx = x + sx, nz = z + sz;
    for (let it = 0; it < 4; it++) {
      const d = sdf(nx, nz);
      if (d >= rad) break;
      const e = 0.002;
      let gx = sdf(nx + e, nz) - sdf(nx - e, nz);
      let gz = sdf(nx, nz + e) - sdf(nx, nz - e);
      const gl = Math.hypot(gx, gz) || 1;
      gx /= gl; gz /= gl;
      nx += gx * (rad - d + 1e-4);
      nz += gz * (rad - d + 1e-4);
    }
    if (sdf(nx, nz) >= rad - 1e-3) { x = nx; z = nz; } else break;
  }
  // 正面から壁や手すりに当たって進めないとき、すぐ横に抜け道があればそちらへ寄る
  // （換気孔をよけたあと開口の脇の壁に引っかかり、室ごとに立ち止まっていた）
  if (len > 1e-6 && Math.hypot(x - x0, z - z0) < len * 0.35) {
    // 向きが壁に対して数度ずれていても見つかるように、少しずつ回した向きでも探す
    for (const rot of [0, 0.2, -0.2, 0.4, -0.4]) {
      const c = Math.cos(rot), s = Math.sin(rot), ux = dx / len, uz = dz / len;
      const side = opening(x, z, ux * c - uz * s, ux * s + uz * c, rad);
      if (!side) continue;
      const nx = x + side[0] * len * 0.8, nz = z + side[1] * len * 0.8;
      if (sdf(nx, nz) >= rad - 1e-3) return [nx, nz];
    }
  }
  return [x, z];
}

const ASSIST_REACH = 0.6, ASSIST_AHEAD = 0.45;
/** 進みたい向き (ux, uz) の左右 0.6m 以内で、先へ抜けられるいちばん近い側（単位ベクトル） */
function opening(x: number, z: number, ux: number, uz: number, rad: number): [number, number] | null {
  const free: Record<number, boolean> = { 1: true, [-1]: true };
  for (let o = 0.05; o <= ASSIST_REACH + 1e-6; o += 0.05) for (const s of [1, -1]) {
    if (!free[s]) continue;
    const px = x - uz * s * o, pz = z + ux * s * o;
    if (sdf(px, pz) < rad - 2e-3) { free[s] = false; continue; }
    let ok = true;
    for (let a = 0.15; a <= ASSIST_AHEAD + 1e-6 && ok; a += 0.15) ok = sdf(px + ux * a, pz + uz * a) >= rad;
    if (ok) return [-uz * s, ux * s];
  }
  return null;
}

/** 最寄りの螺旋階段の中心（セル局所） */
export function nearestStair(x: number, z: number): [number, number] {
  const r = Math.round((x - STAIR_X) / P);
  const q = Math.round(z / D);
  return [STAIR_X + r * P, STAIR_Z + q * D];
}
