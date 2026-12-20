import { A, P, D, HALL_HW, SHELF_DEPTH, PASS_DOOR, SHAFT_A, STAIR_X, STAIR_Z, STAIR_R } from '../world/layout';

// 歩ける領域の符号付き距離（正 = 内側、壁までの距離）。平面座標 (x, z)、セル局所。
// 構造は周期的なので、周囲 3×3 セルの和集合で評価する。

const K = Math.sqrt(3) / 2;

function hexMax(x: number, z: number) {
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
  return Math.min(w, o);
}

/** 半径 rad の円をすべらせながら動かす */
export function slide(x: number, z: number, dx: number, dz: number, rad: number): [number, number] {
  const len = Math.hypot(dx, dz);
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
  return [x, z];
}

/** 最寄りの螺旋階段の中心（セル局所） */
export function nearestStair(x: number, z: number): [number, number] {
  const r = Math.round((x - STAIR_X) / P);
  const q = Math.round(z / D);
  return [STAIR_X + r * P, STAIR_Z + q * D];
}
