import * as THREE from 'three';
import {
  A, S, CEIL, H, HALL_HW, D, SHAFT_A, RAIL_H, SHELF_DEPTH, SHELF_INNER_W, SHELF_LEVELS,
  SHELF_BASE, SHELF_PITCH, BOOKS_PER_SHELF, BOOK_H, BOOK_D, LAMP_R, STAIR_X, STAIR_Z, STAIR_R, STAIR_POST, STAIR_STEPS,
  STAIR_ENTRY, BED_DOOR, SIDE_ROOM, PASS_DOOR, PASS, MIRROR, SIGN, SHELF_WALLS, ALL_SIDES, LAMP_WALLS,
  LAMP_LOCAL_X, LAMP_INSET, LAMP_Y,
} from './layout';
import { mulberry32 } from '../util/random';
import { Geo, M, PART_OF, variant, wallFrame, local, at, hexPoint, hexPoly, beam, sphereInto } from './geo';
import { facing, loft, pebble, plan, slab, turned, wallZ, type P2 } from './form';

// 1 セル = 室 (q,r,z) ＋ +X 側のホール ＋ そのホールから +Z へ延びる横通路。
// セルを (r·P, z·H, q·D) に敷き詰めると図書館全体になる。

const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
export const HALL_X0 = A, HALL_X1 = A + 4.0;
/** 室の開口の袖壁・楣はホール側へ 0.3 張り出す。ホールの側壁はその先から始める（面が重ならないように） */
const JAMB = 0.3;
export const WALL_X0 = HALL_X0 + JAMB, WALL_X1 = HALL_X1 - JAMB;
/** 扉枠の幅と奥行き。奥行きは壁厚 (0.3) より少し深くして、両側の壁面から枠が 2cm 浮き出るように */
export const FRAME_W = 0.07, FRAME_D = 0.34;

export interface BookRec {
  wall: number; shelf: number; vol: number;
  frame: THREE.Matrix4;     // 本の局所→セル座標
  size: [number, number, number];
}
export const BOOKS: BookRec[] = [];

// ───────────────────────── 閲覧室 ─────────────────────────

/** 天井の格間の枠（肋のあいだの台形）。inset だけ内側に縮める */
export function coffer(phi: number, inset: number): P2[] {
  const near = 1.49 + inset, far = 3.08 - inset, half = (hx: number) => hx * Math.tan(Math.PI / 6) - (0.16 + inset) / Math.cos(Math.PI / 6);
  const c = Math.cos(phi), s = Math.sin(phi), p = (hx: number, t: number): P2 => [c * hx - s * t, s * hx + c * t];
  return [p(near, -half(near)), p(near, half(near)), p(far, half(far)), p(far, -half(far))];
}

function roomShell(g: Geo, lod: 0 | 1) {
  const steps = lod === 0 ? 48 : 12, rings = lod === 0 ? 7 : 1;
  const curbA = SHAFT_A + 0.12;
  // 床（換気孔の縁石の外側から壁まで）
  g.radialFill((t) => hexPoint(curbA, t), (t) => hexPoint(A, t), steps, rings, 0, true, M.FLOOR);
  // 天井
  g.radialFill((t) => hexPoint(SHAFT_A, t), (t) => hexPoint(A, t), steps, lod === 0 ? 5 : 1, CEIL, false, M.CEILING);
  // 換気孔: スラブの内側の面（天井から上の床まで）
  const sp = hexPoly(SHAFT_A);
  for (let i = 0; i < 6; i++) {
    const [ax, az] = sp[i], [bx, bz] = sp[(i + 1) % 6];
    const mx = (ax + bx) / 2, mz = (az + bz) / 2, l = Math.hypot(mx, mz);
    g.quad(v(ax, CEIL, az), v(bx, CEIL, bz), v(bx, H, bz), v(ax, H, az), v(-mx / l, 0, -mz / l), M.STONE, { nu: lod === 0 ? 3 : 1, nv: lod === 0 ? 2 : 1 });
  }
  // 縁石（床と同じ面の高さから少し立ち上がる）と、床の高さより下の縁の面
  g.prism([...hexPoly(curbA)], 0, 0.1, M.STONE, { caps: false });
  for (let i = 0; i < 6; i++) {
    const a = hexPoly(SHAFT_A)[i], b = hexPoly(SHAFT_A)[(i + 1) % 6];
    const c = hexPoly(curbA)[(i + 1) % 6], d = hexPoly(curbA)[i];
    g.quad(v(a[0], 0.1, a[1]), v(b[0], 0.1, b[1]), v(c[0], 0.1, c[1]), v(d[0], 0.1, d[1]), v(0, 1, 0), M.STONE);
    const mx = (a[0] + b[0]) / 2, mz = (a[1] + b[1]) / 2, l = Math.hypot(mx, mz);
    g.quad(v(a[0], -0.0, a[1]), v(b[0], -0.0, b[1]), v(b[0], 0.1, b[1]), v(a[0], 0.1, a[1]), v(-mx / l, 0, -mz / l), M.STONE);
  }
  railing(g, lod);
  // 至近用の形（cellFine.ts）と輪郭を合わせる: 天井の肋と格間、天井際の蛇腹
  if (lod === 0) for (const phi of ALL_SIDES) loft(g, plan(), coffer(phi, 0), [[-0.036, CEIL], [-0.024, CEIL - 0.018], [0.005, CEIL - 0.036], [0.023, CEIL - 0.030], [0.038, CEIL]], M.CEILING);
  for (let i = 0; i < 6; i++) {
    const a = Math.PI / 6 + (i * Math.PI) / 3, r0 = SHAFT_A / Math.cos(Math.PI / 6) + 0.05, r1 = A / Math.cos(Math.PI / 6) - 0.05, r = (r0 + r1) / 2;
    g.box(at(Math.cos(a) * r, CEIL - 0.025, Math.sin(a) * r).multiply(new THREE.Matrix4().makeRotationY(-a)), r1 - r0, 0.05, 0.15, M.CEILING, { skip: '+y', fine: lod === 0 ? 0.5 : 0 });
  }
}

/** 手すりの 1 辺を割る数 */
export const RAIL_BARS = 10;
function railing(g: Geo, lod: 0 | 1 | 2) {
  const rA = SHAFT_A + 0.05;
  const poly = hexPoly(rA);
  for (let i = 0; i < 6; i++) {
    const [ax, az] = poly[i], [bx, bz] = poly[(i + 1) % 6];
    // 角の柱
    if (lod === 0) g.cylinder(ax, az, 0.1, RAIL_H + 0.04, 0.03, 8, M.BRASS);
    else g.box(at(ax, (0.1 + RAIL_H) / 2, az), 0.05, RAIL_H - 0.1, 0.05, M.BRASS);
    // 笠木と下の横桟
    // 角柱の半径ぶん短くして、隣の辺の桟と角で重ならないように（z-fighting 防止）
    const ex = (bx - ax) / Math.hypot(bx - ax, bz - az) * 0.028, ez = (bz - az) / Math.hypot(bx - ax, bz - az) * 0.028;
    beam(g, v(ax + ex, RAIL_H, az + ez), v(bx - ex, RAIL_H, bz - ez), 0.06, 0.035, M.BRASS);
    if (lod === 0) {
      beam(g, v(ax + ex, 0.185, az + ez), v(bx - ex, 0.185, bz - ez), 0.021, 0.016, M.BRASS);
      for (let k = 1; k < RAIL_BARS; k++) {
        const s = k / RAIL_BARS;
        const x = ax + (bx - ax) * s, z = az + (bz - az) * s;
        g.cylinder(x, z, 0.1, RAIL_H, 0.0095, 6, M.BRASS, false);
      }
    }
  }
}

function shelfWall(g: Geo, wi: number, phi: number, lod: 0 | 1, seed: number) {
  const F = wallFrame(phi, A);
  const hw = S / 2;
  const iw = SHELF_INNER_W / 2; // 0.75
  const up = 0.035;            // 側板の厚み
  const topY = SHELF_BASE + SHELF_LEVELS * SHELF_PITCH; // 2.5
  // 背面の壁（本棚の裏も含む）
  {
    const p0 = v(-hw, 0, 0).applyMatrix4(F), p1 = v(hw, 0, 0).applyMatrix4(F);
    const p2 = v(hw, CEIL, 0).applyMatrix4(F), p3 = v(-hw, CEIL, 0).applyMatrix4(F);
    const n = v(0, 0, 1).transformDirection(F);
    g.quad(p0, p1, p2, p3, n, M.DARKWOOD, { nu: lod === 0 ? 10 : 1, nv: lod === 0 ? 7 : 1 });
  }
  if (lod === 0) {
    // 側板・棚板・台輪・笠木
    for (const sx of [-1, 1]) g.box(local(F, sx * (iw + up / 2), topY / 2, SHELF_DEPTH / 2), up, topY, SHELF_DEPTH, M.WOOD, { fine: 0.3 });
    for (let k = 0; k <= SHELF_LEVELS; k++) {
      const y = SHELF_BASE + k * SHELF_PITCH;
      g.box(local(F, 0, y - 0.0125, SHELF_DEPTH / 2), SHELF_INNER_W + 0.004, 0.025, SHELF_DEPTH - 0.01, M.WOOD, { fine: 0.25 });
    }
    // 台輪は最下段の棚板の下まで（上面が棚板と同じ高さで重ならないように）。幅も側板より少し広く
    g.box(local(F, 0, (SHELF_BASE - 0.025) / 2, SHELF_DEPTH / 2 + 0.01), SHELF_INNER_W + up * 2 + 0.03, SHELF_BASE - 0.025, SHELF_DEPTH, M.WOOD);
    g.box(local(F, 0, topY + 0.05, SHELF_DEPTH / 2 + 0.02), SHELF_INNER_W + up * 2 + 0.08, 0.1, SHELF_DEPTH + 0.04, M.WOOD);
    g.box(local(F, 0, CEIL - 0.035, 0.045), S - 0.1, 0.07, 0.09, M.WOOD); // 天井際の蛇腹
    g.box(local(F, 0, CEIL - 0.115, 0.012), S - 0.06, 0.1, 0.024, M.WOOD);
    books(g, wi, F, seed);
  } else {
    // 遠景: 本の並びを描いた一枚板
    const z = SHELF_DEPTH - 0.06;
    const p0 = v(-iw, SHELF_BASE, z).applyMatrix4(F), p1 = v(iw, SHELF_BASE, z).applyMatrix4(F);
    const p2 = v(iw, topY, z).applyMatrix4(F), p3 = v(-iw, topY, z).applyMatrix4(F);
    g.quad(p0, p1, p2, p3, v(0, 0, 1).transformDirection(F), M.BOOKWALL, { uv: [0, SHELF_BASE, SHELF_INNER_W, topY], book: [wi, 0, 0] });
    for (const sx of [-1, 1]) g.box(local(F, sx * (iw + up / 2), topY / 2, SHELF_DEPTH / 2), up, topY, SHELF_DEPTH, M.WOOD);
    g.box(local(F, 0, topY + 0.05, SHELF_DEPTH / 2), SHELF_INNER_W + 0.15, 0.1, SHELF_DEPTH + 0.04, M.WOOD);
  }
  // 左右: 付柱と彫刻パネル
  for (const sx of [-1, 1]) {
    const px0 = iw + up, px1 = 1.07, pc = (px0 + px1) / 2, pw = px1 - px0;
    if (lod === 0) {
      g.box(local(F, sx * pc, CEIL / 2, 0.08), pw, CEIL, 0.16, M.WOOD, { fine: 0.35 });
      g.box(local(F, sx * pc, 0.1, 0.1), pw + 0.04, 0.2, 0.2, M.WOOD);           // 柱礎
      g.box(local(F, sx * pc, CEIL - 0.16, 0.1), pw + 0.05, 0.1, 0.2, M.WOOD);    // 柱頭
      g.box(local(F, sx * pc, CEIL - 0.25, 0.095), pw + 0.02, 0.04, 0.19, M.WOOD);
      // 縦溝（フルーティング）
      for (const fx of [-0.07, 0, 0.07]) g.box(local(F, sx * (pc + fx), CEIL / 2 - 0.02, 0.162), 0.018, CEIL - 0.7, 0.008, M.DARKWOOD);
      // パネル: 框と鏡板 3 段
      const x0 = 1.07, x1 = hw - 0.08, xc = (x0 + x1) / 2, xw = x1 - x0;
      const rails = [0.0, 0.22, 1.05, 1.9, CEIL - 0.06];
      for (let k = 0; k < rails.length; k++) {
        // 腰の幅木は 1 段目の框の下端まで（両者の端面が重ならないように）
        const hh = k === 0 ? 0.185 : 0.07;
        const y = k === 0 ? 0.0925 : rails[k];
        g.box(local(F, sx * xc, y, 0.03), xw + 0.04, hh, 0.06, M.WOOD);
      }
      for (const ex of [x0 + 0.03, x1 - 0.01]) g.box(local(F, sx * ex, CEIL / 2, 0.03), 0.07, CEIL, 0.06, M.WOOD);
      for (let k = 1; k < 4; k++) {
        const ya = rails[k] + 0.035, yb = rails[k + 1] - 0.035;
        // 盛り上がった鏡板と細い繰形
        g.box(local(F, sx * xc, (ya + yb) / 2, 0.022), xw - 0.12, yb - ya - 0.1, 0.03, M.DARKWOOD);
        g.box(local(F, sx * xc, (ya + yb) / 2, 0.04), xw - 0.26, yb - ya - 0.26, 0.012, M.WOOD);
      }
    } else {
      g.box(local(F, sx * pc, CEIL / 2, 0.08), pw, CEIL, 0.16, M.WOOD);
    }
  }
}

/** 1 面の棚の本 160 冊の寸法と位置。idx = 室の中の通し番号、round = 背の丸み */
export function bookLayout(wi: number, F: THREE.Matrix4, seed: number): { rec: BookRec; idx: number; wear: number; round: number }[] {
  const rnd = mulberry32(seed * 977 + wi * 131 + 7), out = [];
  for (let k = 0; k < SHELF_LEVELS; k++) {
    const base = SHELF_BASE + k * SHELF_PITCH;
    // 厚みを決め、合計が棚幅に収まるよう正規化
    const th: number[] = [];
    for (let i = 0; i < BOOKS_PER_SHELF; i++) th.push(0.045 + rnd() * 0.003);
    const sum = th.reduce((a, b) => a + b, 0);
    const target = SHELF_INNER_W - 0.02 - rnd() * 0.05;
    const sc = Math.min(1, target / sum);
    let x = -SHELF_INNER_W / 2 + 0.005;
    const lean = rnd() < 0.35; // 端の 1 冊が傾く
    for (let i = 0; i < BOOKS_PER_SHELF; i++) {
      const w = th[i] * sc;
      const hgt = BOOK_H - rnd() * 0.004;
      const dep = BOOK_D - rnd() * 0.005;
      const rec = rnd() * 0.012;
      const idx = wi * 160 + k * 32 + i;
      const wear = rnd();
      let mtx: THREE.Matrix4;
      if (lean && i === BOOKS_PER_SHELF - 1) {
        const ang = -0.16 - rnd() * 0.1;
        // 左下の角を支点に傾ける
        const cx = x + w / 2 + Math.sin(-ang) * hgt * 0.5 + 0.01;
        mtx = local(F, cx, base + Math.cos(ang) * hgt / 2 + 0.002, SHELF_DEPTH - 0.02 - dep / 2 - rec, ang);
      } else {
        mtx = local(F, x + w / 2, base + hgt / 2, SHELF_DEPTH - 0.02 - dep / 2 - rec);
      }
      out.push({ rec: { wall: wi, shelf: k, vol: i, frame: mtx, size: [w, hgt, dep] as [number, number, number] }, idx, wear, round: 0.22 + 0.3 * ((idx * 0.618034) % 1) });
      x += w;
    }
  }
  return out;
}

function books(g: Geo, wi: number, F: THREE.Matrix4, seed: number) {
  g.curVar = variant(PART_OF.SHELF_BOOK, wi); // 室によっては、棚から出たり引っ込んだりする
  for (const { rec, idx, wear } of bookLayout(wi, F, seed)) {
    const [w, hgt, dep] = rec.size, frac = Math.min(0.49, (w / hgt) * 2);
    g.box(rec.frame, w - 0.002, hgt, dep, M.BOOK, { book: (kind) => [idx / 640, wear, kind === 1 ? 1 + frac : kind], spineUV: true, skip: '-z-y' });
    if (seed === 0) BOOKS.push(rec);
  }
  g.curVar = 0;
}

function lamp(g: Geo, phi: number, lod: 0 | 1) {
  g.noShadow = true;
  lampShape(g, phi, lod);
  g.noShadow = false;
}
function lampShape(g: Geo, phi: number, lod: 0 | 1) {
  const F = wallFrame(phi, A);
  const lx = LAMP_LOCAL_X;
  const fz = LAMP_INSET; // 果実の中心の張り出し
  if (lod === 0) {
    g.box(local(F, lx, 2.27, 0.165), 0.09, 0.12, 0.012, M.BRASS);                 // 座金
    beam(g, v(lx, 2.3, 0.17).applyMatrix4(F), v(lx, 2.3, fz).applyMatrix4(F), 0.018, 0.018, M.BRASS);
    beam(g, v(lx, 2.3, fz).applyMatrix4(F), v(lx, LAMP_Y + 0.1, fz).applyMatrix4(F), 0.012, 0.012, M.BRASS);
    // 萼（がく）
    const c = v(lx, LAMP_Y + 0.088, fz).applyMatrix4(F);
    sphereInto(g, c.x, c.y, c.z, 0.035, 0.018, 0.035, M.BRASS, 8, 4);
  }
  const c = v(lx, LAMP_Y, fz).applyMatrix4(F);
  // ランプ（果実）: 球
  sphereInto(g, c.x, c.y, c.z, LAMP_R, LAMP_R, LAMP_R, M.LAMP, lod === 0 ? 16 : 8, lod === 0 ? 12 : 6);
}

function openingSide(g: Geo, phi: number, lod: 0 | 1) {
  // ホールへの開口（幅 = ホール幅）。両脇の袖壁と楣（まぐさ）
  const F = wallFrame(phi, A);
  const hw = S / 2;
  const t = 0.3;
  const jw = hw - HALL_HW;
  for (const sx of [-1, 1]) g.box(local(F, sx * (HALL_HW + jw / 2), CEIL / 2, -t / 2 + 0.04), jw, CEIL, t + 0.08, M.STONE, { fine: lod === 0 ? 0.4 : 0 });
  g.box(local(F, 0, CEIL - 0.13, -t / 2), HALL_HW * 2, 0.26, t, M.STONE, { fine: lod === 0 ? 0.4 : 0 });
  if (lod === 0) {
    // 開口の木枠
    // 縦枠は楣の下端まで（角で楣と面が重ならないように）
    for (const sx of [-1, 1]) g.box(local(F, sx * (HALL_HW - 0.04), (CEIL - 0.34) / 2, 0.02), 0.08, CEIL - 0.34, 0.08, M.WOOD);
    g.box(local(F, 0, CEIL - 0.3, 0.02), HALL_HW * 2, 0.08, 0.08, M.WOOD);
  }
}

// ───────────────────────── ホール・階段・横通路 ─────────────────────────

/** 寝室とトイレの扉の敷居の奥行き。扉は壁より奥まって付くので、その手前から扉の裏まで床を延ばす（延ばさないと、足もとの溝から下の階が見える） */
const SILL = 0.15;
export function sills(g: Geo) {
  const { x0, x1 } = BED_DOOR;
  for (const s of [1, -1]) g.quad(v(x0, 0, s * HALL_HW), v(x1, 0, s * HALL_HW), v(x1, 0, s * (HALL_HW + SILL)), v(x0, 0, s * (HALL_HW + SILL)), v(0, 1, 0), M.FLOOR);
}

/** ホールの床と天井の外周。t（0〜2π）を 8 等分した所に、辺の中ほどと角が必ず来る（角を外すと、床が三角に欠けて、下の階が見える） */
export function hallRim(t: number): [number, number] {
  const hx = (HALL_X1 - HALL_X0) / 2, k = Math.floor(t / (Math.PI / 4) + 1e-9), f = t / (Math.PI / 4) - k, turn = (i: number) => (i >> 1) * (Math.PI / 2) + (i & 1 ? (i & 2 ? Math.PI / 2 - Math.atan2(HALL_HW, hx) : Math.atan2(HALL_HW, hx)) : 0);
  const a = turn(k) + (turn(k + 1) - turn(k)) * f, c = Math.cos(a), s = Math.sin(a), r = Math.min(hx / Math.max(Math.abs(c), 1e-6), HALL_HW / Math.max(Math.abs(s), 1e-6));
  return [STAIR_X + c * r, STAIR_Z + s * r];
}

function hall(g: Geo, lod: 0 | 1, isMirror: boolean) {
  const cx = STAIR_X, cz = STAIR_Z;
  const circ = (t: number): [number, number] => [cx + Math.cos(t) * STAIR_R, cz + Math.sin(t) * STAIR_R];
  const st = lod === 0 ? 64 : 16;
  g.radialFill(circ, hallRim, st, lod === 0 ? 5 : 1, 0, true, M.FLOOR);
  sills(g);
  g.radialFill(circ, hallRim, st, lod === 0 ? 3 : 1, CEIL, false, M.CEILING);
  // 階段の吹き抜けの縁（スラブ内）
  for (let i = 0; i < st; i++) {
    const a0 = (i / st) * Math.PI * 2, a1 = ((i + 1) / st) * Math.PI * 2, am = (a0 + a1) / 2;
    const [x0, z0] = circ(a0), [x1, z1] = circ(a1);
    g.quad(v(x0, CEIL, z0), v(x1, CEIL, z1), v(x1, H, z1), v(x0, H, z0), v(-Math.cos(am), 0, -Math.sin(am)), M.STONE);
  }
  // 側壁（±Z）。扉の開口を抜く
  for (const side of [1, -1]) {
    const z = side * HALL_HW;
    const n = v(0, 0, -side);
    const segs: [number, number, number][] = [ // x0, x1, 下端（開口の上なら >0）
      [WALL_X0, BED_DOOR.x0, 0], [BED_DOOR.x0, BED_DOOR.x1, BED_DOOR.h],
      [BED_DOOR.x1, PASS_DOOR.x0, 0], [PASS_DOOR.x0, PASS_DOOR.x1, PASS_DOOR.h], [PASS_DOOR.x1, WALL_X1, 0],
    ];
    for (const [x0, x1, y0] of segs) {
      const nu = lod === 0 ? Math.max(1, Math.ceil((x1 - x0) / 0.35)) : 1;
      const nv = lod === 0 ? Math.max(1, Math.ceil((CEIL - y0) / 0.35)) : 1;
      g.quad(v(x0, y0, z), v(x1, y0, z), v(x1, CEIL, z), v(x0, CEIL, z), n, M.PLASTER, { nu, nv });
    }
    // 腰板
    if (lod === 0) {
      // 扉枠の外側から（枠の側面と端面が重ならないように）
      for (const [x0, x1] of [[WALL_X0, BED_DOOR.x0 - FRAME_W], [BED_DOOR.x1 + FRAME_W, PASS_DOOR.x0 - FRAME_W], [PASS_DOOR.x1 + FRAME_W, WALL_X1]] as [number, number][]) {
        if (x1 - x0 < 0.02) continue;
        g.box(at((x0 + x1) / 2, 0.45, z - side * 0.015), x1 - x0, 0.9, 0.03, M.WOOD, { fine: 0.4 });
        g.box(at((x0 + x1) / 2, 0.92, z - side * 0.025), x1 - x0 + 0.02, 0.05, 0.05, M.WOOD); // 笠木は腰板より少し長く（端面が揃わないように）
      }
    }
    // 扉の枠
    for (const d of [BED_DOOR, PASS_DOOR]) {
      const w = d.x1 - d.x0;
      // 枠の内側の面が開口の側面（壁厚）を兼ねる
      for (const ex of [d.x0 - FRAME_W / 2, d.x1 + FRAME_W / 2]) g.box(at(ex, d.h / 2, z), FRAME_W, d.h, FRAME_D, M.DARKWOOD);
      g.box(at((d.x0 + d.x1) / 2, d.h + 0.04, z), w + FRAME_W * 2, 0.08, FRAME_D, M.DARKWOOD);
    }
    // 寝室(+Z)・トイレ(-Z) の閉じた扉
    {
      // 室によっては、半開き（小物の扉板）に置き換わる
      g.curVar = variant(side === 1 ? PART_OF.BED_LEAF : PART_OF.WC_LEAF);
      const d = BED_DOOR, w = d.x1 - d.x0;
      const zc = z + side * 0.08;
      g.box(at((d.x0 + d.x1) / 2, d.h / 2, zc), w, d.h, 0.05, M.DARKWOOD, { fine: lod === 0 ? 0.4 : 0 });
      if (lod === 0) {
        for (const [y0, y1] of [[0.15, 0.95], [1.1, 1.85]]) {
          g.box(at((d.x0 + d.x1) / 2, (y0 + y1) / 2, zc - side * 0.03), w - 0.18, y1 - y0, 0.012, M.WOOD);
        }
        sphereInto(g, d.x1 - 0.1, 1.0, zc - side * 0.05, 0.025, 0.025, 0.025, M.BRASS, 8, 6);
        // 小さな札（寝室は横線 1 本、トイレは 2 本）
        g.box(at((d.x0 + d.x1) / 2, 1.97, zc - side * 0.04), 0.16, 0.05, 0.01, M.BRASS);
      }
      g.curVar = 0;
    }
    // 小扉の扉板（横通路側に 90° 開いて壁に沿う）
    {
      const d = PASS_DOOR, w = d.x1 - d.x0;
      if (side === 1) {
        g.box(at(PASS.x1 - 0.04, (d.h - 0.02) / 2, z + 0.2 + w / 2), 0.04, d.h - 0.04, w, M.DARKWOOD);
        if (lod === 0) sphereInto(g, PASS.x1 - 0.07, 0.95, z + 0.2 + w - 0.08, 0.02, 0.02, 0.02, M.BRASS, 8, 6);
      }
    }
  }
  // 鏡（+Z 壁）と、向かいの壁の真鍮の銘板
  if (lod === 0 || isMirror) {
    const m = MIRROR, z = HALL_HW - 0.033;
    g.box(at(m.x, (m.y0 + m.y1) / 2, HALL_HW - 0.02), m.w + 0.1, m.y1 - m.y0 + 0.1, 0.04, M.DARKWOOD);
    g.quad(v(m.x - m.w / 2, m.y0, z - 0.012), v(m.x + m.w / 2, m.y0, z - 0.012), v(m.x + m.w / 2, m.y1, z - 0.012), v(m.x - m.w / 2, m.y1, z - 0.012), v(0, 0, -1), M.MIRROR, { uv: [0, 0, 1, 1] });
    g.box(at(m.x, SIGN.y, -HALL_HW + 0.006), SIGN.w + 0.1, SIGN.h + 0.1, 0.03, M.DARKWOOD);
    g.box(at(m.x, SIGN.y, -HALL_HW + 0.012), SIGN.w + 0.04, SIGN.h + 0.04, 0.03, M.BRASS);
    // 道標の文字の面。中身は render/plate.ts がホールごとに刻む
    if (lod === 0) {
      const pz = -HALL_HW + 0.0285, pw = SIGN.w / 2, ph = SIGN.h / 2, sy = SIGN.y;
      g.quad(v(m.x - pw, sy - ph, pz), v(m.x + pw, sy - ph, pz), v(m.x + pw, sy + ph, pz), v(m.x - pw, sy + ph, pz), v(0, 0, 1), M.PLATE, { uv: [0, 0, 1, 1] });
    }
  }
  stair(g, lod);
  passage(g, lod);
}

function stair(g: Geo, lod: 0 | 1) {
  const cx = STAIR_X, cz = STAIR_Z;
  const n = STAIR_STEPS, dTh = (Math.PI * 2) / n, rise = H / n;
  g.cylinder(cx, cz, 0, H, STAIR_POST, lod === 0 ? 14 : 6, M.BRASS, false);
  const rOut = STAIR_R - 0.03, rIn = STAIR_POST;
  for (let i = 0; i < n; i++) {
    // 旅の司書が語る「壊れた階段」: 室によっては、いくつかの段がない
    g.curVar = variant(PART_OF.STEP, i);
    const a0 = STAIR_ENTRY + i * dTh, a1 = a0 + dTh * 1.06;
    const yTop = (i + 1) * rise;
    const poly: [number, number][] = [[cx + Math.cos(a0) * rIn, cz + Math.sin(a0) * rIn]];
    const sub = lod === 0 ? 3 : 1;
    for (let k = 0; k <= sub; k++) {
      const a = a0 + ((a1 - a0) * k) / sub;
      poly.push([cx + Math.cos(a) * rOut, cz + Math.sin(a) * rOut]);
    }
    poly.push([cx + Math.cos(a1) * rIn, cz + Math.sin(a1) * rIn]);
    g.prism(poly, yTop - 0.055, yTop, M.STONE);
    // 段の裏の支え
    if (lod === 0) {
      const am = (a0 + a1) / 2;
      beam(g, v(cx + Math.cos(am) * rIn, yTop - 0.09, cz + Math.sin(am) * rIn), v(cx + Math.cos(am) * (rOut - 0.05), yTop - 0.07, cz + Math.sin(am) * (rOut - 0.05)), 0.03, 0.04, M.BRASS);
    }
  }
  g.curVar = 0;
  // 外周の手すり（入口付近は途切れる）
  if (lod === 0) {
    const rr = STAIR_R - 0.04;
    const segs = 64, hRail = 0.92;
    const th0 = STAIR_ENTRY + 0.42, th1 = STAIR_ENTRY + Math.PI * 2 - 0.62;
    const pt = (th: number, dy = 0) => v(cx + Math.cos(th) * rr, ((th - STAIR_ENTRY) / (Math.PI * 2)) * H + hRail + dy, cz + Math.sin(th) * rr);
    for (let i = 0; i < segs; i++) {
      const ta = th0 + ((th1 - th0) * i) / segs, tb = th0 + ((th1 - th0) * (i + 1)) / segs;
      beam(g, pt(ta), pt(tb), 0.035, 0.03, M.BRASS);
    }
    for (let i = 0; i < n; i++) {
      const th = STAIR_ENTRY + (i + 0.5) * dTh;
      if (th < th0 || th > th1) continue;
      const yTop = (i + 1) * rise;
      const p = pt(th);
      g.curVar = variant(PART_OF.STEP, i);
      g.cylinder(p.x, p.z, yTop, p.y, 0.01, 6, M.BRASS, false);
    }
    g.curVar = 0;
  }
}

function passage(g: Geo, lod: 0 | 1) {
  const z0 = HALL_HW, z1 = D - HALL_HW, x0 = PASS.x0, x1 = PASS.x1, h = PASS.h;
  const nz = lod === 0 ? 14 : 1;
  g.quad(v(x0, 0, z0), v(x1, 0, z0), v(x1, 0, z1), v(x0, 0, z1), v(0, 1, 0), M.FLOOR, { nu: lod === 0 ? 3 : 1, nv: nz });
  g.quad(v(x0, h, z0), v(x1, h, z0), v(x1, h, z1), v(x0, h, z1), v(0, -1, 0), M.CEILING, { nu: lod === 0 ? 2 : 1, nv: nz });
  g.quad(v(x0, 0, z0), v(x0, 0, z1), v(x0, h, z1), v(x0, h, z0), v(1, 0, 0), M.PLASTER, { nu: nz, nv: lod === 0 ? 6 : 1 });
  g.quad(v(x1, 0, z0), v(x1, 0, z1), v(x1, h, z1), v(x1, h, z0), v(-1, 0, 0), M.PLASTER, { nu: nz, nv: lod === 0 ? 6 : 1 });
  // 両端の小扉の上の垂れ壁
  // 開口の下面と側面は扉枠が覆うので、壁は枠の外側だけ（面が重ならないように）
  const fx0 = PASS_DOOR.x0 - FRAME_W, fx1 = PASS_DOOR.x1 + FRAME_W;
  for (const [z, s] of [[z0 + 0.15, 1], [z1 - 0.15, -1]] as [number, number][]) {
    g.quad(v(fx0, PASS_DOOR.h, z), v(fx1, PASS_DOOR.h, z), v(fx1, h, z), v(fx0, h, z), v(0, 0, s), M.STONE);
    g.quad(v(x0, 0, z), v(fx0, 0, z), v(fx0, h, z), v(x0, h, z), v(0, 0, s), M.STONE);
    g.quad(v(fx1, 0, z), v(x1, 0, z), v(x1, h, z), v(fx1, h, z), v(0, 0, s), M.STONE);
  }
  if (lod === 0) {
    // 通路の中ほどに古い木の梁を 2 本
    for (const f of [0.33, 0.66]) {
      const z = z0 + (z1 - z0) * f;
      g.box(at((x0 + x1) / 2, h - 0.06, z), x1 - x0, 0.12, 0.14, M.DARKWOOD);
    }
  }
}

// ───────────────────────── 組み立て ─────────────────────────

export function buildCell(lod: 0 | 1, seed = 0): THREE.BufferGeometry {
  const g = new Geo();
  roomShell(g, lod);
  SHELF_WALLS.forEach((phi, wi) => shelfWall(g, wi, phi, lod, seed));
  for (const phi of ALL_SIDES) if (!SHELF_WALLS.some((s) => Math.abs(s - phi) < 1e-6)) openingSide(g, phi, lod);
  for (const phi of LAMP_WALLS) lamp(g, phi, lod);
  hall(g, lod, true);
  return g.build();
}

/** 換気孔越しの遠景専用: 縁・手すり・床の帯だけ */
export function buildShaftCell(): THREE.BufferGeometry {
  const g = new Geo();
  g.radialFill((t) => hexPoint(SHAFT_A, t), (t) => hexPoint(2.6, t), 12, 1, 0.1, true, M.FLOOR);
  g.radialFill((t) => hexPoint(SHAFT_A, t), (t) => hexPoint(2.6, t), 12, 1, CEIL, false, M.CEILING);
  const sp = hexPoly(SHAFT_A);
  for (let i = 0; i < 6; i++) {
    const [ax, az] = sp[i], [bx, bz] = sp[(i + 1) % 6];
    const mx = (ax + bx) / 2, mz = (az + bz) / 2, l = Math.hypot(mx, mz);
    g.quad(v(ax, CEIL, az), v(bx, CEIL, bz), v(bx, H + 0.1, bz), v(ax, H + 0.1, az), v(-mx / l, 0, -mz / l), M.STONE);
  }
  railing(g, 2);
  // 奥に見える本棚の帯（暗い）
  SHELF_WALLS.forEach((phi, wi) => {
    const F = wallFrame(phi, A);
    const z = SHELF_DEPTH - 0.06, iw = SHELF_INNER_W / 2;
    g.quad(v(-iw, SHELF_BASE, z).applyMatrix4(F), v(iw, SHELF_BASE, z).applyMatrix4(F), v(iw, 2.5, z).applyMatrix4(F), v(-iw, 2.5, z).applyMatrix4(F),
      v(0, 0, 1).transformDirection(F), M.BOOKWALL, { uv: [0, SHELF_BASE, SHELF_INNER_W, 2.5], book: [wi, 0, 0] });
  });
  for (const phi of LAMP_WALLS) lamp(g, phi, 1);
  return g.build();
}

// ───────────────────────── 扉の奥 ─────────────────────────

/** 半開きの扉の奥の小部屋と、扉の下から漏れる光。扉に異変のある室だけに描く（AO は焼かない） */
export function buildExtras(): THREE.BufferGeometry {
  const g = new Geo(), { x0, x1, depth } = SIDE_ROOM, h = 2.15;
  for (const side of [1, -1]) {
    const z0 = side * (HALL_HW + 0.02), z1 = side * (HALL_HW + depth);
    g.curVar = variant(side === 1 ? PART_OF.BED_ROOM : PART_OF.WC_ROOM);
    const sill = side * (HALL_HW + SILL); // 床は、敷居の終わりから張る
    g.quad(v(x0, 0, sill), v(x1, 0, sill), v(x1, 0, z1), v(x0, 0, z1), v(0, 1, 0), M.FLOOR);
    g.quad(v(x0, h, z0), v(x1, h, z0), v(x1, h, z1), v(x0, h, z1), v(0, -1, 0), M.CEILING);
    g.quad(v(x0, 0, z0), v(x0, 0, z1), v(x0, h, z1), v(x0, h, z0), v(1, 0, 0), M.PLASTER);
    g.quad(v(x1, 0, z0), v(x1, 0, z1), v(x1, h, z1), v(x1, h, z0), v(-1, 0, 0), M.PLASTER);
    g.quad(v(x0, 0, z1), v(x1, 0, z1), v(x1, h, z1), v(x0, h, z1), v(0, 0, -side), M.PLASTER);
    // 三方の壁をめぐる幅木・腰板・見切り・天井の蛇腹
    const path: P2[] = [[x0, z0 + side * 0.13], [x0, z1], [x1, z1], [x1, z0 + side * 0.13]], sign: 1 | -1 = side > 0 ? 1 : -1;
    const trim = (prof: P2[], m: number) => loft(g, plan(), path, prof, m, { open: true, sign, fine: 0.25 });
    trim([[0.03, 0], [0.03, 0.1], [0.026, 0.112], [0.02, 0.118], [0.014, 0.125], [0.012, 0.13], [0.012, 0.86], [0.02, 0.868], [0.03, 0.876], [0.034, 0.89], [0.03, 0.9], [0, 0.902]], M.WOOD);
    trim([[0, h - 0.075], [0.008, h - 0.07], [0.012, h - 0.05], [0.028, h - 0.03], [0.042, h - 0.018], [0.046, h]], M.WOOD);
    // 奥の壁の、外套掛け
    const F = wallZ(z1, -side), cx = (x0 + x1) / 2;
    slab(g, F.clone().multiply(new THREE.Matrix4().makeTranslation(cx, 1.62, 0.011)), 0.86, 0.085, 0.022, 0.004, M.DARKWOOD);
    for (let i = 0; i < 4; i++) {
      const G = facing(F, cx + (i - 1.5) * 0.21, 1.62, 0.022);
      turned(g, G, [[0.017, 0], [0.018, 0.004], [0.011, 0.008], [0.0075, 0.016], [0.0075, 0.045], [0.012, 0.052], [0.0165, 0.06], [0.0165, 0.068], [0.011, 0.075], [0, 0.077]], 14, M.BRASS);
    }
    pebble(g, F.clone().multiply(new THREE.Matrix4().makeTranslation(cx, 1.62, 0.022)), 0.005, 0.005, 0.002, M.BRASS, 10, 6);
    g.curVar = variant(side === 1 ? PART_OF.BED_LIGHT : PART_OF.WC_LIGHT);
    g.box(at((BED_DOOR.x0 + BED_DOOR.x1) / 2, 0.007, side * (HALL_HW + 0.05)), BED_DOOR.x1 - BED_DOOR.x0 - 0.03, 0.012, 0.008, M.GLOW);
  }
  return g.build();
}
