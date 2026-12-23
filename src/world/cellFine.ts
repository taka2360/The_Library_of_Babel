import * as THREE from 'three';
import {
  A, S, CEIL, H, HALL_HW, D, SHAFT_A, RAIL_H, SHELF_DEPTH, SHELF_INNER_W, SHELF_LEVELS, SHELF_BASE, SHELF_PITCH,
  STAIR_X, STAIR_Z, STAIR_R, STAIR_POST, STAIR_STEPS, STAIR_ENTRY, BED_DOOR, PASS_DOOR, PASS, MIRROR, SIGN, SHELF_WALLS, ALL_SIDES,
  LAMP_WALLS, LAMP_LOCAL_X, LAMP_INSET, LAMP_Y, LAMP_R,
} from './layout';
import { Geo, M, PART_OF, variant, wallFrame, local, at, hexPoint, hexPoly } from './geo';
import { curve, doorLeaf, facing, flow, loft, mould, panelling, pebble, plan, planOf, rect, slab, tube, turned, wallZ } from './form';
import { BookRec, FRAME_W, FRAME_D, WALL_X0, WALL_X1, RAIL_BARS, bookLayout, coffer, hallRim, sills } from './cell';

// いちばん近い室だけに使う形。寸法は cell.ts の遠景用と同じで、断面と面取りを本物の指物・石工・鋳物のように作り込む。

type P2 = [number, number];
const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const TOP = SHELF_BASE + SHELF_LEVELS * SHELF_PITCH;
/** 天井際の蛇腹。[張り出し, 高さ]（下から上へ） */
const CORNICE: P2[] = [[0, CEIL - 0.165], [0.01, CEIL - 0.163], [0.014, CEIL - 0.155], [0.01, CEIL - 0.147], [0.012, CEIL - 0.14], [0.018, CEIL - 0.115], [0.034, CEIL - 0.09], [0.05, CEIL - 0.076], [0.052, CEIL - 0.066], [0.068, CEIL - 0.064], [0.07, CEIL - 0.04], [0.078, CEIL - 0.034], [0.09, CEIL - 0.018], [0.092, CEIL - 0.008], [0.092, CEIL]];
/** 幅木 */
const SKIRT = (h: number, d: number): P2[] => [[d, 0], [d, h * 0.72], [d - 0.003, h * 0.75], [d - 0.004, h * 0.79], [d - 0.001, h * 0.82], [d - 0.003, h * 0.88], [d * 0.45, h * 0.97], [d * 0.3, h], [0, h]];

function room(g: Geo) {
  const curbA = SHAFT_A + 0.12;
  g.radialFill((t) => hexPoint(curbA, t), (t) => hexPoint(A, t), 96, 12, 0, true, M.FLOOR);
  g.radialFill((t) => hexPoint(SHAFT_A + 0.1, t), (t) => hexPoint(A, t), 72, 8, CEIL, false, M.CEILING);
  const hole = hexPoly(SHAFT_A), W = plan();
  // 換気孔の内側: 帯状の繰形のある石の面
  loft(g, W, hole, [[0, H], [0, H - 0.05], [0.012, H - 0.056], [0.012, H - 0.1], [0, H - 0.106], [0, CEIL + 0.02], [-0.012, CEIL + 0.01], [-0.012, CEIL - 0.045], [0, CEIL - 0.055], [0.03, CEIL - 0.055], [0.045, CEIL - 0.045], [0.06, CEIL - 0.02], [0.085, CEIL - 0.014], [0.1, CEIL - 0.012], [0.11, CEIL]], M.STONE, { fine: 0.4 });
  // 縁石: 角を丸めた踏み石
  loft(g, W, hole, [[0.135, 0], [0.135, 0.042], [0.131, 0.05], [0.124, 0.054], [0.122, 0.074], [0.118, 0.088], [0.108, 0.097], [0.094, 0.1], [0.012, 0.1], [0.003, 0.096], [0, 0.086], [0, 0]], M.STONE, { fine: 0.4 });
  // 天井の漆喰の肋: 換気孔の角から部屋の角へ
  for (let i = 0; i < 6; i++) {
    const a = Math.PI / 6 + (i * Math.PI) / 3, r0 = (SHAFT_A + 0.012) / Math.cos(Math.PI / 6), r1 = A / Math.cos(Math.PI / 6) - 0.05;
    const F = new THREE.Matrix4().makeRotationY(-a).multiply(new THREE.Matrix4().set(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1));
    for (const s of [-1, 1]) loft(g, F.clone().multiply(new THREE.Matrix4().set(1, 0, 0, 0, 0, 0, 1, 0, 0, s, 0, 0, 0, 0, 0, 1)), [[r0, 0], [r1, 0]], [[0, CEIL - 0.05], [0.045, CEIL - 0.05], [0.05, CEIL - 0.046], [0.052, CEIL - 0.038], [0.066, CEIL - 0.034], [0.076, CEIL - 0.022], [0.08, CEIL - 0.008], [0.092, CEIL - 0.006], [0.094, CEIL]].map((p) => p as P2), M.CEILING, { open: true, sign: -1, fine: 0.5 });
  }
  // 天井際の蛇腹が部屋を一周する
  loft(g, W, hexPoly(A), CORNICE, M.WOOD, { inside: true, fine: 0.35 });
  ceiling(g);
  railing(g);
}

/** 天井: 肋のあいだに、漆喰の繰形を一重だけ回す */
function ceiling(g: Geo) {
  for (const phi of ALL_SIDES) loft(g, plan(), coffer(phi, 0), [[-0.036, CEIL], [-0.035, CEIL - 0.006], [-0.028, CEIL - 0.009], [-0.024, CEIL - 0.018], [-0.014, CEIL - 0.027], [-0.004, CEIL - 0.030], [0.005, CEIL - 0.036], [0.014, CEIL - 0.037], [0.021, CEIL - 0.032], [0.023, CEIL - 0.024], [0.030, CEIL - 0.021], [0.036, CEIL - 0.012], [0.038, CEIL]], M.CEILING, { fine: 0.4 });
}

/** 換気孔の手すり: とても低い。轆轤目の手摺子と、手の当たる笠木だけ */
function railing(g: Geo) {
  const rA = SHAFT_A + 0.05, poly = hexPoly(rA), W = plan(), T = RAIL_H + 0.018, m = RAIL_H * 0.5 + 0.07;
  const ring = (prof: P2[]) => loft(g, W, poly, [...prof, prof[0]], M.BRASS, { deg: 62 });
  // 笠木: 手の当たる上面が丸い、手擦れした断面
  ring([[-0.012, T - 0.046], [0.012, T - 0.046], [0.014, T - 0.038], [0.022, T - 0.034], [0.031, T - 0.026], [0.033, T - 0.016], [0.029, T - 0.007], [0.018, T - 0.0015], [0, T], [-0.018, T - 0.0015], [-0.029, T - 0.007], [-0.033, T - 0.016], [-0.031, T - 0.026], [-0.022, T - 0.034], [-0.014, T - 0.038]]);
  { const y = 0.185, w = 0.0105, h = 0.016; ring([[-w * 0.6, y - h / 2], [w * 0.6, y - h / 2], [w, y - h * 0.3], [w, y + h * 0.3], [w * 0.6, y + h / 2], [-w * 0.6, y + h / 2], [-w, y + h * 0.3], [-w, y - h * 0.3]]); }
  const post: P2[] = [[0.043, 0.1], [0.043, 0.112], [0.038, 0.117], [0.036, 0.13], [0.04, 0.138], [0.036, 0.147], [0.026, 0.156], [0.0235, 0.2], [0.0215, m - 0.1], [0.027, m - 0.093], [0.029, m - 0.085], [0.027, m - 0.077], [0.0225, m - 0.069], [0.031, m - 0.026], [0.034, m], [0.031, m + 0.026], [0.0225, m + 0.069], [0.027, m + 0.077], [0.029, m + 0.085], [0.027, m + 0.093], [0.0215, m + 0.1], [0.0235, RAIL_H - 0.05], [0.03, RAIL_H - 0.035], [0.03, T + 0.001], [0.037, T + 0.004], [0.037, T + 0.011], [0.03, T + 0.016], [0.022, T + 0.024], [0.01, T + 0.03], [0, T + 0.031]];
  const bal: P2[] = [[0.0165, 0.1], [0.0165, 0.108], [0.013, 0.114], [0.0085, 0.12], [0.0082, m - 0.075], [0.0125, m - 0.068], [0.0125, m - 0.062], [0.0082, m - 0.056], [0.0135, m - 0.038], [0.0175, m - 0.018], [0.0185, m], [0.0175, m + 0.018], [0.0135, m + 0.038], [0.0082, m + 0.056], [0.0125, m + 0.062], [0.0125, m + 0.068], [0.0082, m + 0.075], [0.0085, RAIL_H - 0.02]];
  for (let i = 0; i < 6; i++) {
    const [ax, az] = poly[i], [bx, bz] = poly[(i + 1) % 6];
    turned(g, at(ax, 0, az), post, 24, M.BRASS);
    for (let k = 1; k < RAIL_BARS; k++) turned(g, at(ax + ((bx - ax) * k) / RAIL_BARS, 0, az + ((bz - az) * k) / RAIL_BARS), bal, 14, M.BRASS);
  }
}

function shelfWall(g: Geo, wi: number, phi: number) {
  const F = wallFrame(phi, A), hw = S / 2, iw = SHELF_INNER_W / 2, up = 0.035, L = planOf(F);
  const n = v(0, 0, 1).transformDirection(F), p = (x: number, y: number) => v(x, y, 0).applyMatrix4(F);
  // 壁の裏を塞ぐ 1 枚の面。板と板の細い継ぎ目から、よその室の明かりが点々と漏れて見えないようにする
  const b = (x: number, y: number) => v(x, y, -0.01).applyMatrix4(F), e = hw + 0.006;
  g.quad(b(-e, -0.01), b(e, -0.01), b(e, CEIL + 0.01), b(-e, CEIL + 0.01), n, M.DARKWOOD);
  // 書棚の背板（縦羽目）
  for (let i = 0; i < 6; i++) { const x0 = -iw - 0.02 + (i * (SHELF_INNER_W + 0.04)) / 6, x1 = x0 + (SHELF_INNER_W + 0.04) / 6, [u, w] = g.shift(); g.quad(p(x0, 0), p(x1, 0), p(x1, CEIL), p(x0, CEIL), n, M.DARKWOOD, { nu: 1, nv: 14, uv: [u, w, u + x1 - x0, w + CEIL] }); }
  // 側板と、前縁の玉縁
  for (const s of [-1, 1]) {
    slab(g, local(F, s * (iw + up / 2), TOP / 2, SHELF_DEPTH / 2), up, TOP, SHELF_DEPTH, 0.003, M.WOOD, { fine: 0.16, skip: '-z-y+y' });
    for (const x of [iw + 0.0085, iw + up - 0.0085]) tube(g, [p(s * x, 0.08).addScaledVector(n, SHELF_DEPTH), p(s * x, TOP - 0.02).addScaledVector(n, SHELF_DEPTH)], 0.0058, 8, M.WOOD);
  }
  for (let k = 0; k <= SHELF_LEVELS; k++) {
    const y = SHELF_BASE + k * SHELF_PITCH;
    slab(g, local(F, 0, y - 0.0125, SHELF_DEPTH / 2 - 0.002), SHELF_INNER_W + 0.002, 0.025, SHELF_DEPTH - 0.012, 0.002, M.WOOD, { fine: 0.12, skip: '-z+x-x' });
    // 棚口の押し縁
    if (k < SHELF_LEVELS) mould(g, F, -iw, iw, [[SHELF_DEPTH - 0.02, y - 0.034], [SHELF_DEPTH - 0.002, y - 0.034], [SHELF_DEPTH + 0.003, y - 0.031], [SHELF_DEPTH + 0.003, y - 0.026], [SHELF_DEPTH, y - 0.024], [SHELF_DEPTH, y - 0.019], [SHELF_DEPTH + 0.005, y - 0.014], [SHELF_DEPTH + 0.005, y - 0.006], [SHELF_DEPTH + 0.001, y - 0.001], [SHELF_DEPTH - 0.012, y - 0.0004]], M.WOOD, 0.25);
  }
  // 棚の番号: 棚口の真鍮の札に、刻んだ数字
  for (let k = 0; k < SHELF_LEVELS; k++) {
    const G = local(F, 0, SHELF_BASE + k * SHELF_PITCH - 0.0165, SHELF_DEPTH + 0.004), ink = (x: number, tilt: number, h = 0.0155) => slab(g, G.clone().multiply(new THREE.Matrix4().makeTranslation(x, 0, 0.0034)).multiply(new THREE.Matrix4().makeRotationZ(tilt)), 0.0021, h, 0.0009, 0.0003, M.DARKWOOD, { skip: '-z' });
    loft(g, G, rect(-0.047, -0.0135, 0.047, 0.0135), [[0, -0.004], [0, 0.0035], [-0.001, 0.0048], [-0.0025, 0.0048], [-0.0035, 0.0032]], M.BRASS, { capB: true });
    for (const s of [-1, 1]) turned(g, facing(G, s * 0.0385, 0, 0.003), [[0.003, 0], [0.0028, 0.0011], [0, 0.0017]], 10, M.BRASS);
    const n = SHELF_LEVELS - k, vee = (x: number) => { ink(x - 0.0024, 0.27, 0.0162); ink(x + 0.0024, -0.27, 0.0162); };
    if (n <= 3) for (let i = 0; i < n; i++) ink((i - (n - 1) / 2) * 0.0062, 0);
    else if (n === 4) { ink(-0.0068, 0); vee(0.0028); } else vee(0);
  }
  const outer = iw + up, U = (x: number, d: number): P2[] => [[-x, 0], [-x, d], [x, d], [x, 0]];
  loft(g, L, U(outer, SHELF_DEPTH), [[0.026, 0], [0.026, 0.052], [0.022, 0.056], [0.021, 0.061], [0.016, 0.066], [0.009, 0.07], [0.006, 0.0745], [0, 0.0745]], M.WOOD, { open: true, fine: 0.3 });
  // 冠: 軒の繰形と歯形飾り
  loft(g, L, U(outer, SHELF_DEPTH), [[0, TOP - 0.032], [0.008, TOP - 0.03], [0.011, TOP - 0.024], [0.008, TOP - 0.018], [0.005, TOP - 0.016], [0.005, TOP + 0.022], [0.02, TOP + 0.026], [0.022, TOP + 0.034], [0.028, TOP + 0.05], [0.044, TOP + 0.066], [0.056, TOP + 0.074], [0.058, TOP + 0.082], [0.066, TOP + 0.084], [0.066, TOP + 0.1]], M.WOOD, { open: true, fine: 0.3 });
  for (let i = 0; i < 44; i++) slab(g, local(F, -outer + 0.018 + (i * (outer * 2 - 0.036)) / 43, TOP + 0.009, SHELF_DEPTH + 0.0105), 0.019, 0.021, 0.013, 0.0015, M.WOOD, { skip: '-z' });
  books(g, wi, F);

  for (const s of [-1, 1]) {
    pilaster(g, F, L, s * ((outer + 1.07) / 2), 1.07 - outer);
    // 鏡板の壁。部屋の角では隣の壁の縦框と留めで出会う
    const xs = [[1.066, 1.14], [1.94, hw - 0.034]] as P2[], ys = [[0.16, 0.235], [1.0, 1.085], [1.86, 1.935], [CEIL - 0.21, CEIL - 0.1]] as P2[];
    const G = F.clone().multiply(new THREE.Matrix4().makeScale(s, 1, 1));
    panelling(g, G, xs, ys, 0.06, 0.036, M.WOOD, M.WOOD, { fine: 0.16, bevel: 0.07 });
    mould(g, G, 1.06, hw - 0.03, SKIRT(0.19, 0.082), M.WOOD, 0.3);
    mould(g, G, 1.06, hw - 0.032, [[0.058, 1.022], [0.066, 1.024], [0.068, 1.032], [0.074, 1.036], [0.082, 1.046], [0.082, 1.054], [0.074, 1.06], [0.058, 1.064]], M.WOOD, 0.3);
  }
}

/** 溝彫りの付柱。台座・柱身・柱頭 */
function pilaster(g: Geo, F: THREE.Matrix4, L: THREE.Matrix4, cx: number, w: number) {
  const x0 = cx - w / 2, x1 = cx + w / 2, d = 0.16, U: P2[] = [[x0, 0], [x0, d], [x1, d], [x1, 0]];
  loft(g, L, U, [[0.024, 0], [0.024, 0.13], [0.021, 0.134], [0.016, 0.136], [0.0205, 0.141], [0.0225, 0.149], [0.0205, 0.157], [0.014, 0.162], [0.009, 0.165], [0.006, 0.174], [0.008, 0.183], [0.012, 0.186], [0.0145, 0.192], [0.012, 0.198], [0.004, 0.201], [0, 0.21]], M.WOOD, { open: true });
  // 台座の正面の浅い鏡板
  loft(g, F.clone().multiply(new THREE.Matrix4().makeTranslation(cx, 0, d + 0.024)), rect(-w / 2 + 0.02, 0.028, w / 2 - 0.02, 0.112), [[0, 0.0002], [-0.004, -0.004], [-0.008, -0.004], [-0.014, 0.001], [-0.016, 0.001]], M.WOOD, { capB: true });
  // 柱身: 5 本の丸溝
  const path: P2[] = [[x0, 0], [x0, d - 0.004], [x0 + 0.004, d]], N = 5, pitch = (w - 0.036) / N, r = pitch * 0.37;
  for (let i = 0; i < N; i++) { const c = x0 + 0.018 + pitch * (i + 0.5); for (let k = 0; k <= 6; k++) { const a = Math.PI - (k / 6) * Math.PI; path.push([c + Math.cos(a) * r, d - Math.sin(a) * r * 0.8]); } }
  path.push([x1 - 0.004, d], [x1, d - 0.004], [x1, 0]);
  const y0 = 0.27, y1 = 2.235, flat: P2[] = [[x0, 0], [x0, d - 0.004], [x0 + 0.004, d], [x1 - 0.004, d], [x1, d - 0.004], [x1, 0]];
  loft(g, L, flat, [[0, 0.2], [0, y0]], M.WOOD, { open: true });
  loft(g, L, path, Array.from({ length: 15 }, (_, i) => [0, y0 + ((y1 - y0) * i) / 14] as P2), M.WOOD, { open: true, deg: 34 });
  loft(g, L, flat, [[0, y1], [0, 2.3]], M.WOOD, { open: true });
  // 溝の上下の止まり（半球の栓）
  for (let i = 0; i < N; i++) for (const y of [y0, y1]) { const c = x0 + 0.018 + pitch * (i + 0.5); pebble(g, local(F, c, y, d - r * 0.8), r * 1.02, r * 0.9, r * 0.8, M.WOOD, 10, 6); }
  loft(g, L, U, [[0, 2.262], [0.006, 2.264], [0.009, 2.27], [0.006, 2.276], [0.001, 2.278], [0.001, 2.318], [0.007, 2.322], [0.008, 2.33], [0.014, 2.342], [0.024, 2.356], [0.028, 2.366], [0.028, 2.374], [0.034, 2.376], [0.034, 2.404], [0.037, 2.408], [0.037, 2.414], [0.004, 2.416], [0.004, CEIL - 0.13], [0.012, CEIL - 0.115], [0.026, CEIL - 0.08], [0.028, CEIL - 0.064], [0.044, CEIL - 0.062], [0.046, CEIL - 0.036], [0.058, CEIL - 0.016], [0.058, CEIL]], M.WOOD, { open: true });
  // 柱頭の卵飾り
  for (let i = 0; i < 6; i++) pebble(g, local(F, x0 + (w * (i + 0.5)) / 6, 2.35, d + 0.014), 0.0155, 0.017, 0.012, M.WOOD, 10, 7);
}

/** 丸背の本: 表紙が中身より少しだけ大きく、天に紙の束が見える */
function books(g: Geo, wi: number, F: THREE.Matrix4) {
  g.curVar = variant(PART_OF.SHELF_BOOK, wi);
  for (const b of bookLayout(wi, F, 0)) book(g, b.rec, b.idx, b.wear, b.round);
  g.curVar = 0;
}
function book(g: Geo, rec: BookRec, idx: number, wear: number, round: number) {
  const [w0, h, d] = rec.size, w = w0 - 0.0016, hx = w / 2, hy = h / 2, hz = d / 2, F = rec.frame, rot = new THREE.Matrix3().setFromMatrix4(F);
  const id = idx / 640, frac = Math.min(0.49, (w / h) * 2), T = (x: number, y: number, z: number) => v(x, y, z).applyMatrix4(F), N = (x: number, y: number, z: number) => v(x, y, z).applyMatrix3(rot);
  const spine: [number, number, number] = [id, wear, 1 + frac], page: [number, number, number] = [id, wear, 2], cover: [number, number, number] = [id, wear, 3];
  // 背の断面: 弧。両端に、表紙との継ぎ目の溝
  const arc = hx * round, K = 6, pts: P2[] = [], nor: P2[] = [];
  const R = (hx * hx + arc * arc) / (2 * arc), half = Math.asin(Math.min(1, hx / R));
  for (let i = 0; i <= K; i++) { const a = -half + (2 * half * i) / K; pts.push([Math.sin(a) * R, hz - R + Math.cos(a) * R]); nor.push([Math.sin(a), Math.cos(a)]); }
  const V = [0, 0.03, 0.3, 0.62, 0.97, 1], dip = (t: number) => (t === 0 || t === 1 ? 0.0022 : 0);
  for (let i = 0; i < K; i++) for (let j = 0; j + 1 < V.length; j++) {
    const q = (k: number, t: number) => T(pts[k][0] - nor[k][0] * dip(t), -hy + h * t, pts[k][1] - nor[k][1] * dip(t)), m = (k: number, t: number) => N(nor[k][0], t === 0 ? -0.7 : t === 1 ? 0.7 : 0, nor[k][1]).normalize();
    const a = V[j], b = V[j + 1], u0 = i / K, u1 = (i + 1) / K;
    g.triN([q(i, a), q(i + 1, a), q(i + 1, b)], [m(i, a), m(i + 1, a), m(i + 1, b)], [[u0, a], [u1, a], [u1, b]], M.BOOK, spine);
    g.triN([q(i, a), q(i + 1, b), q(i, b)], [m(i, a), m(i + 1, b), m(i, b)], [[u0, a], [u1, b], [u0, b]], M.BOOK, spine);
  }
  const zf = pts[0][1], e = 0.0028, sink = 0.0035; // 表紙の厚みと、紙の束の沈み
  // 表紙（左右）
  for (const s of [-1, 1]) {
    g.quad(T(s * hx, -hy, -hz), T(s * hx, -hy, zf), T(s * hx, hy, zf), T(s * hx, hy, -hz), N(s, 0, 0), M.BOOK, { nu: 2, nv: 2, uv: [0, 0, d, h], book: cover });
    g.quad(T(s * hx, hy, -hz), T(s * hx, hy, zf), T(s * (hx - e), hy, zf), T(s * (hx - e), hy, -hz), N(0, 1, 0), M.BOOK, { uv: [0, 0, d, e], book: cover });
    g.quad(T(s * (hx - e), hy, -hz), T(s * (hx - e), hy, zf), T(s * (hx - e), hy - sink, zf), T(s * (hx - e), hy - sink, -hz), N(-s, 0, 0), M.BOOK, { uv: [0, 0, d, sink], book: cover });
  }
  // 背の天（花布の側）と紙の束
  for (let i = 0; i < K; i++) {
    const a = pts[i], b = pts[i + 1], y = hy, k = 0.0022, A2: P2 = [a[0] - nor[i][0] * k, a[1] - nor[i][1] * k], B2: P2 = [b[0] - nor[i + 1][0] * k, b[1] - nor[i + 1][1] * k], C: P2 = [B2[0] * 0.86, B2[1] - 0.0035], E: P2 = [A2[0] * 0.86, A2[1] - 0.0035];
    g.quad(T(A2[0], y, A2[1]), T(B2[0], y, B2[1]), T(C[0], y - 0.001, C[1]), T(E[0], y - 0.001, E[1]), N(0, 1, 0), M.BOOK, { uv: [0, 0, 0.01, 0.004], book: cover });
  }
  const px = hx - e, py = hy - sink;
  g.quad(T(-px, py, -hz + 0.003), T(px, py, -hz + 0.003), T(px, py, zf), T(-px, py, zf), N(0, 1, 0), M.BOOK, { nv: 2, uv: [0, 0, px * 2, d], book: page });
  g.tri(T(-px, py, zf), T(px, py, zf), T(0, py, hz - 0.004), N(0, 1, 0), [0, d], [px * 2, d], [px, d + 0.01], M.BOOK, page);
}

/** 灯り: 腕木から下がる、球形の果実 */
function lamp(g: Geo, phi: number) {
  const F = wallFrame(phi, A), lx = LAMP_LOCAL_X, fz = LAMP_INSET, wall = 0.195, r = LAMP_R;
  g.noShadow = true;
  // 座金は柱頭の下に。楕円の盾形
  turned(g, facing(F, lx, 2.3, 0.166).multiply(new THREE.Matrix4().makeScale(0.8, 1, 1.25)), curve([[0.05, 0], [0.05, 0.005], [0.044, 0.009], [0.038, 0.008], [0.03, 0.012], [0.02, 0.02], [0.012, 0.028]], 2), 28, M.BRASS);
  // 腕木は、実の重みでしなう枝のように
  const arm = flow([[lx, 2.3, wall - 0.01], [lx, 2.309, wall + 0.05], [lx, 2.33, wall + 0.12], [lx, 2.326, fz - 0.035], [lx, 2.29, fz - 0.002], [lx, 2.235, fz], [lx, 2.18, fz], [lx, LAMP_Y + r + 0.012, fz]], 56, F);
  tube(g, arm, (t) => 0.0105 - 0.0062 * t, 14, M.BRASS);
  for (const q of [0.14, 0.42]) { const c = arm[Math.round(q * 56)], d = arm[Math.round(q * 56) + 1].clone().sub(c).normalize(); turned(g, new THREE.Matrix4().makeRotationFromQuaternion(new THREE.Quaternion().setFromUnitVectors(v(0, 1, 0), d)).setPosition(c), [[0.008, -0.009], [0.0125, -0.005], [0.0138, 0], [0.0125, 0.005], [0.008, 0.009]], 16, M.BRASS); }
  const C = local(F, lx, LAMP_Y, fz);
  // 蔕（へた）: 実の肩に張りついた、短い 5 枚
  turned(g, C, [[0.0265, r - 0.0055], [0.0275, r - 0.001], [0.022, r + 0.005], [0.013, r + 0.009], [0.0075, r + 0.016], [0.0052, r + 0.026], [0.0046, r + 0.04]], 22, M.BRASS);
  for (let i = 0; i < 5; i++) sepal(g, C.clone().multiply(new THREE.Matrix4().makeRotationY((i * Math.PI * 2) / 5)), r);
  turned(g, C, [[0, -r - 0.0055], [0.003, -r - 0.0045], [0.0052, -r - 0.0015], [0.0065, -r + 0.002]], 14, M.BRASS); // 花の落ちた跡
  turned(g, C, Array.from({ length: 27 }, (_, i) => { const f = Math.PI - (i / 26) * Math.PI; return [Math.sin(f) * r, Math.cos(f) * r] as P2; }), 36, M.LAMP);
  g.noShadow = false;
}
/** 蔕の 1 枚（実に沿って下り、先だけ反る） */
function sepal(g: Geo, F: THREE.Matrix4, r: number) {
  const K = 6, wid = [0.012, 0.0145, 0.0135, 0.0105, 0.007, 0.0035, 0.0005], mid = wid.map((_, i) => { const t = i / K, a = 0.24 + t * 0.52, q = r + 0.0016 + 0.010 * t ** 4; return [Math.sin(a) * q, Math.cos(a) * q] as P2; });
  const p = (i: number, s: number, o: number) => v(mid[i][0] + o * 0.6 - Math.abs(s) * 0.0012, mid[i][1] + o - Math.abs(s) * 0.0012, s * wid[i]).applyMatrix4(F);
  const from = g.count, rot = new THREE.Matrix3().setFromMatrix4(F);
  for (let i = 0; i < K; i++) for (const s of [-1, 0]) for (const o of [0.0014, 0]) {
    const n = v(mid[i][1] - mid[i + 1][1], mid[i + 1][0] - mid[i][0], 0).multiplyScalar(o ? 1 : -1).applyMatrix3(rot).normalize();
    g.quad(p(i, s, o), p(i, s + 1, o), p(i + 1, s + 1, o), p(i + 1, s, o), n, M.BRASS);
  }
  g.soften(from, 60);
}

/** ホールへの開口: 石の抱きと楣、木の額縁 */
function opening(g: Geo, phi: number) {
  const F = wallFrame(phi, A), hw = S / 2, t = 0.3, jw = hw - HALL_HW;
  for (const s of [-1, 1]) {
    slab(g, local(F, s * (HALL_HW + jw / 2), CEIL / 2, -t / 2 + 0.04), jw, CEIL, t + 0.08, 0.008, M.STONE, { fine: 0.2, skip: '+y-y' });
    // 抱きの足もとの石と、ホール側の角石の目地に当たる帯
    slab(g, local(F, s * (HALL_HW + jw / 2 - 0.004), 0.09, -t / 2 + 0.04), jw + 0.03, 0.18, t + 0.11, 0.01, M.STONE, { skip: '-y' });
  }
  slab(g, local(F, 0, CEIL - 0.13, -t / 2), HALL_HW * 2, 0.26, t, 0.006, M.STONE, { fine: 0.3, skip: '+y+x-x' });
  const x = HALL_HW - 0.08, y = CEIL - 0.34, Y0 = 0.185;
  loft(g, F, [[-x, Y0], [-x, y], [x, y], [x, Y0]], [[0.106, 0.078], [0.106, 0.098], [0.102, 0.103], [0.094, 0.104], [0.088, 0.1], [0.085, 0.093], [0.072, 0.086], [0.05, 0.078], [0.042, 0.076], [0.04, 0.07], [0.03, 0.068], [0.014, 0.066], [0.012, 0.06], [0.004, 0.058], [0, 0.052], [0, -0.02], [0.02, -0.024], [0.08, -0.024]], M.WOOD, { open: true, fine: 0.3 });
  // 額縁の足もとの台木と、楣の中央の要石
  for (const s of [-1, 1]) slab(g, local(F, s * (x + 0.05), Y0 / 2, 0.041), 0.118, Y0 + 0.004, 0.136, 0.004, M.WOOD, { skip: '-y' });
  loft(g, F.clone().multiply(new THREE.Matrix4().makeTranslation(0, 0, 0.1)), [[-0.062, y - 0.012], [0.062, y - 0.012], [0.085, y + 0.112], [-0.085, y + 0.112]], [[0, -0.05], [0, 0.012], [-0.004, 0.018], [-0.012, 0.02], [-0.016, 0.014], [-0.022, 0.014], [-0.03, 0.022], [-0.034, 0.022]], M.WOOD, { capB: true });
}

function hall(g: Geo) {
  const cx = STAIR_X, cz = STAIR_Z;
  const ring = (r: number) => (t: number): P2 => [cx + Math.cos(t) * r, cz + Math.sin(t) * r];
  g.radialFill(ring(STAIR_R + 0.06), hallRim, 64, 7, 0, true, M.FLOOR);
  sills(g);
  g.radialFill(ring(STAIR_R + 0.09), hallRim, 64, 5, CEIL, false, M.CEILING);
  // 吹き抜けの縁: 床の石の輪と、天井の繰形
  const circle = Array.from({ length: 64 }, (_, i) => ring(STAIR_R)((i / 64) * Math.PI * 2));
  loft(g, plan(), circle, [[0.062, 0], [0.058, 0.003], [0.008, 0.004], [0.002, 0.002], [0, -0.004]], M.STONE);
  loft(g, plan(), circle, [[0, H - 0.004], [0, CEIL + 0.02], [-0.01, CEIL + 0.012], [-0.01, CEIL - 0.03], [0.002, CEIL - 0.036], [0.03, CEIL - 0.036], [0.04, CEIL - 0.03], [0.052, CEIL - 0.016], [0.072, CEIL - 0.012], [0.09, CEIL - 0.01], [0.095, CEIL]], M.STONE);

  for (const side of [1, -1]) {
    const z = side * HALL_HW, F = wallZ(z, -side), n = v(0, 0, -side);
    for (const [x0, x1, y0] of [[WALL_X0, BED_DOOR.x0, 0], [BED_DOOR.x0, BED_DOOR.x1, BED_DOOR.h], [BED_DOOR.x1, PASS_DOOR.x0, 0], [PASS_DOOR.x0, PASS_DOOR.x1, PASS_DOOR.h], [PASS_DOOR.x1, WALL_X1, 0]])
      g.quad(v(x0, y0, z), v(x1, y0, z), v(x1, CEIL, z), v(x0, CEIL, z), n, M.PLASTER, { nu: Math.ceil((x1 - x0) / 0.25), nv: Math.ceil((CEIL - y0) / 0.25), uv: [x0, y0, x1, CEIL] });
    mould(g, F, WALL_X0, WALL_X1, CORNICE.map(([d, y]) => [d * 0.8, CEIL - (CEIL - y) * 0.8] as P2), M.CEILING, 0.4);
    // 腰板
    for (const [x0, x1] of [[BED_DOOR.x1 + FRAME_W, PASS_DOOR.x0 - FRAME_W], [PASS_DOOR.x1 + FRAME_W, WALL_X1]] as P2[]) {
      const k = Math.max(1, Math.round((x1 - x0) / 0.52)), st = 0.07, step = (x1 - x0 - st) / k;
      if (x1 - x0 > 0.2) panelling(g, F, Array.from({ length: k + 1 }, (_, i) => [x0 + i * step, x0 + i * step + st] as P2), [[0.12, 0.19], [0.83, 0.9]], 0.03, 0.02, M.WOOD, M.WOOD, { fine: 0.25, bevel: 0.035, back: 0.03 });
      else slab(g, F.clone().multiply(new THREE.Matrix4().makeTranslation((x0 + x1) / 2, 0.45, 0.015)), x1 - x0, 0.9, 0.03, 0.002, M.WOOD, { fine: 0.3 });
      mould(g, F, x0, x1, SKIRT(0.14, 0.046), M.WOOD, 0.3);
      mould(g, F, x0, x1, [[0.03, 0.888], [0.036, 0.89], [0.04, 0.9], [0.046, 0.908], [0.052, 0.916], [0.053, 0.93], [0.05, 0.94], [0.043, 0.945], [0, 0.946]], M.WOOD, 0.3);
    }
    for (const d of [BED_DOOR, PASS_DOOR]) {
      const w = d.x1 - d.x0;
      for (const ex of [d.x0 - FRAME_W / 2, d.x1 + FRAME_W / 2]) slab(g, at(ex, d.h / 2, z), FRAME_W, d.h, FRAME_D, 0.004, M.DARKWOOD, { fine: 0.3, skip: '-y' });
      slab(g, at((d.x0 + d.x1) / 2, d.h + 0.04, z), w + FRAME_W * 2, 0.08, FRAME_D, 0.004, M.DARKWOOD, { fine: 0.3 });
      // 額縁
      for (const s of d === PASS_DOOR ? [1, -1] : [1]) {
        const G = s > 0 ? F : wallZ(z + side * 0.15, side), y0 = 0.15;
        loft(g, G, [[d.x0 - 0.006, y0], [d.x0 - 0.006, d.h + 0.006], [d.x1 + 0.006, d.h + 0.006], [d.x1 + 0.006, y0]], [[0.09, 0], [0.09, 0.034], [0.086, 0.039], [0.079, 0.04], [0.074, 0.036], [0.071, 0.031], [0.05, 0.027], [0.03, 0.025], [0.026, 0.021], [0.02, 0.021], [0.016, 0.025], [0.008, 0.026], [0.002, 0.024], [0, 0.018]], M.DARKWOOD, { open: true, fine: 0.4 });
        for (const x of [d.x0 - 0.053, d.x1 + 0.053]) slab(g, G.clone().multiply(new THREE.Matrix4().makeTranslation(x, y0 / 2, 0.02)), 0.1, y0 + 0.004, 0.05, 0.003, M.DARKWOOD, { skip: '-y' });
      }
    }
    // 寝室(+Z)・トイレ(-Z) の閉じた扉
    g.curVar = variant(side === 1 ? PART_OF.BED_LEAF : PART_OF.WC_LEAF);
    {
      const d = BED_DOOR, w = d.x1 - d.x0, G = at(d.x0 + 0.003, 0.004, z + side * 0.105).multiply(new THREE.Matrix4().makeScale(1, 1, -side));
      doorLeaf(g, G, w - 0.006, d.h - 0.008, 0.05, { hinge: true, fine: 0.25 });
      { // 閉じた扉の裏を塞ぐ面。鏡板の継ぎ目や枠との隙間から、よその室が見えないようにする
        const zb = z + side * 0.108, x0 = d.x0 - 0.02, x1 = d.x1 + 0.02, y1 = d.h + 0.02;
        g.quad(v(x0, 0, zb), v(x1, 0, zb), v(x1, y1, zb), v(x0, y1, zb), v(0, 0, -side), M.DARKWOOD);
      }
      const zf = z + side * 0.055, P = wallZ(zf, -side).multiply(new THREE.Matrix4().makeTranslation((d.x0 + d.x1) / 2, 1.945, 0));
      loft(g, P, rect(-0.075, -0.022, 0.075, 0.022), [[0, 0], [0, 0.003], [-0.002, 0.005], [-0.005, 0.005], [-0.006, 0.0038]], M.BRASS, { capB: true });
      for (const y of side === 1 ? [0] : [-0.006, 0.006]) slab(g, P.clone().multiply(new THREE.Matrix4().makeTranslation(0, y, 0.0045)), 0.09, 0.004, 0.003, 0.001, M.BRASS); // 寝室は横線 1 本、トイレは 2 本
    }
    g.curVar = 0;
    if (side === 1) { // 横通路へ開いた小扉
      const d = PASS_DOOR, w = d.x1 - d.x0;
      doorLeaf(g, new THREE.Matrix4().set(0, 0, -1, PASS.x1 - 0.012, 0, 1, 0, 0.004, 1, 0, 0, z + 0.2, 0, 0, 0, 1), w, d.h - 0.03, 0.045, { hinge: true, fine: 0.25 });
    }
  }
  mirrorAndPlate(g);
  stair(g);
  passage(g);
}

function mirrorAndPlate(g: Geo) {
  const m = MIRROR, F = wallZ(HALL_HW, -1), W = (x: number, y: number, z: number) => v(x, y, z).applyMatrix4(F), x0 = m.x - m.w / 2, x1 = m.x + m.w / 2;
  // 鏡の額: 外の繰形・金の玉縁・内へ落ちる斜面
  loft(g, F, rect(x0, m.y0, x1, m.y1), [[0.064, 0], [0.064, 0.026], [0.061, 0.034], [0.054, 0.039], [0.046, 0.04], [0.041, 0.036], [0.038, 0.03], [0.026, 0.027], [0.018, 0.028], [0.013, 0.032]], M.DARKWOOD, { fine: 0.3 });
  loft(g, F, rect(x0, m.y0, x1, m.y1), [[0.013, 0.03], [0.011, 0.036], [0.007, 0.038], [0.003, 0.036], [0.001, 0.031], [-0.004, 0.022]], M.BRASS);
  g.quad(W(x0 - 0.002, m.y0 - 0.002, 0.021), W(x1 + 0.002, m.y0 - 0.002, 0.021), W(x1 + 0.002, m.y1 + 0.002, 0.021), W(x0 - 0.002, m.y1 + 0.002, 0.021), v(0, 0, -1), M.MIRROR, { uv: [0, 0, 1, 1] });
  // 額の冠飾り: 二つの渦と、あいだの実
  for (const s of [-1, 1]) tube(g, Array.from({ length: 40 }, (_, i) => { const t = i / 39, a = Math.PI * 0.5 - t * 3.1 * Math.PI, r = 0.052 * Math.pow(1 - t, 0.7) + 0.006; return W(m.x + s * (0.085 + Math.cos(a) * r), m.y1 + 0.094 + Math.sin(a) * r * 0.72 - 0.012, 0.03); }), (t) => 0.0088 * (1 - 0.5 * t), 9, M.DARKWOOD);
  for (const s of [-1, 1]) tube(g, flow([[m.x + s * 0.085, m.y1 + 0.116, 0.03], [m.x + s * 0.17, m.y1 + 0.096, 0.028], [m.x + s * 0.27, m.y1 + 0.07, 0.024], [m.x + s * 0.33, m.y1 + 0.066, 0.022]], 16, F), (t) => 0.0088 * (1 - 0.6 * t), 9, M.DARKWOOD);
  pebble(g, F.clone().multiply(new THREE.Matrix4().makeTranslation(m.x, m.y1 + 0.1, 0.03)), 0.024, 0.036, 0.018, M.BRASS, 16, 10);
  // 道標: 縁を面取りした真鍮板と四隅のねじ、上に六角の冠
  const G = wallZ(-HALL_HW, 1), px = SIGN.w / 2, py = SIGN.h / 2, sy0 = SIGN.y;
  loft(g, G, rect(m.x - px, sy0 - py, m.x + px, sy0 + py), [[0.05, 0], [0.05, 0.012], [0.046, 0.018], [0.036, 0.02], [0.03, 0.016], [0.024, 0.015], [0.022, 0.012]], M.DARKWOOD, { fine: 0.3 });
  loft(g, G, rect(m.x - px, sy0 - py, m.x + px, sy0 + py), [[0.022, 0], [0.022, 0.008], [0.019, 0.0125], [0.012, 0.014], [0.004, 0.0138], [0.0015, 0.0115], [0, 0.011]], M.BRASS);
  const pz = -HALL_HW + 0.0112;
  g.quad(v(m.x - px, sy0 - py, pz), v(m.x + px, sy0 - py, pz), v(m.x + px, sy0 + py, pz), v(m.x - px, sy0 + py, pz), v(0, 0, 1), M.PLATE, { uv: [0, 0, 1, 1] });
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) turned(g, facing(G, m.x + sx * (px + 0.011), sy0 + sy * (py + 0.011), 0.013), [[0.0058, 0], [0.0056, 0.0016], [0.004, 0.0028], [0, 0.0032]], 12, M.BRASS);
  const hexAt = (r: number): P2[] => Array.from({ length: 6 }, (_, i) => { const a = ((i * 60 + 30) * Math.PI) / 180; return [m.x + Math.cos(a) * r, sy0 + py + 0.066 + Math.sin(a) * r]; });
  loft(g, G, hexAt(0.05), [[0.012, 0], [0.012, 0.018], [0.008, 0.024], [0, 0.024], [-0.006, 0.018], [-0.018, 0.017], [-0.022, 0.021], [-0.03, 0.022]], M.BRASS, { capB: true });
  for (const s of [-1, 1]) tube(g, flow([[m.x + s * 0.06, sy0 + py + 0.066, 0.014], [m.x + s * 0.13, sy0 + py + 0.09, 0.016], [m.x + s * 0.24, sy0 + py + 0.066, 0.014], [m.x + s * 0.34, sy0 + py + 0.054, 0.012]], 18, G), (t) => 0.0068 * (1 - 0.65 * t), 9, M.BRASS);
}

function stair(g: Geo) {
  const cx = STAIR_X, cz = STAIR_Z, n = STAIR_STEPS, dTh = (Math.PI * 2) / n, rise = H / n, C = at(cx, 0, cz);
  // 芯柱: 段ごとに締めの輪
  const core: P2[] = [[STAIR_POST, 0]];
  for (let i = 0; i < n; i++) { const y = (i + 1) * rise; core.push([STAIR_POST, y - 0.09], [STAIR_POST + 0.005, y - 0.086], [STAIR_POST + 0.0075, y - 0.079], [STAIR_POST + 0.005, y - 0.072], [STAIR_POST, y - 0.068]); }
  core.push([STAIR_POST, H]);
  turned(g, C, core, 32, M.BRASS);
  const rOut = STAIR_R - 0.03, rIn = STAIR_POST - 0.004, pol = (a: number, r: number, y: number) => v(cx + Math.cos(a) * r, y, cz + Math.sin(a) * r);
  for (let i = 0; i < n; i++) {
    g.curVar = variant(PART_OF.STEP, i);
    const a0 = STAIR_ENTRY + i * dTh, a1 = a0 + dTh * 1.06, y = (i + 1) * rise;
    const poly: P2[] = [[Math.cos(a0) * rIn, Math.sin(a0) * rIn]];
    for (let k = 0; k <= 7; k++) { const a = a0 + ((a1 - a0) * k) / 7; poly.push([Math.cos(a) * rOut, Math.sin(a) * rOut]); }
    poly.push([Math.cos(a1) * rIn, Math.sin(a1) * rIn]);
    loft(g, plan(cx, 0, cz), poly, [[-0.012, y - 0.055], [-0.004, y - 0.052], [-0.004, y - 0.036], [0.001, y - 0.032], [0.003, y - 0.024], [0.003, y - 0.013], [0, y - 0.005], [-0.006, y - 0.001], [-0.012, y]], M.STONE, { capA: true, capB: true, fine: 0.25 });
    // 踏み面の先の、真鍮の滑り止め
    for (const w of [0.016, 0.034]) { const r0 = STAIR_POST + 0.05, r1 = rOut - 0.025, rm = (r0 + r1) / 2, a = a0 + w / rm; slab(g, at(cx + Math.cos(a) * rm, y, cz + Math.sin(a) * rm).multiply(new THREE.Matrix4().makeRotationY(-a)), r1 - r0, 0.0045, 0.008, 0.0015, M.BRASS, { skip: '-y' }); }
    // 持ち送り: 芯柱から弧を描いて段を支える
    const am = (a0 + a1) / 2;
    tube(g, [0, 0.15, 0.3, 0.45, 0.6, 0.75, 0.9, 1].map((t) => pol(am, rIn + (rOut - 0.07 - rIn) * t, y - 0.066 - 0.075 * Math.pow(1 - t, 2.2))), (t) => 0.015 - 0.008 * t, 8, M.BRASS, { flat: 1.35 });
    const tip = pol(am, rOut - 0.07, y - 0.066);
    pebble(g, at(tip.x, tip.y, tip.z), 0.0125, 0.0125, 0.0125, M.BRASS, 10, 7);
  }
  g.curVar = 0;
  const rr = STAIR_R - 0.04, hRail = 0.92, th0 = STAIR_ENTRY + 0.42, th1 = STAIR_ENTRY + Math.PI * 2 - 0.62, N = 110;
  const pt = (th: number) => pol(th, rr, ((th - STAIR_ENTRY) / (Math.PI * 2)) * H + hRail);
  const line = Array.from({ length: N + 1 }, (_, i) => pt(th0 + ((th1 - th0) * i) / N));
  tube(g, line, 0.0205, 12, M.BRASS, { up: v(0, 1, 0), flat: 0.82 });
  // 端は渦に巻いて終わる
  for (const [e, s] of [[th0, -1], [th1, 1]]) {
    const p = pt(e), tx = -Math.sin(e) * s, tz = Math.cos(e) * s;
    tube(g, Array.from({ length: 26 }, (_, i) => { const t = i / 25, a = Math.PI / 2 - t * 2.6 * Math.PI, q = 0.036 * (1 - t * 0.78); return v(p.x + tx * (Math.cos(a) * q), p.y - 0.036 + Math.sin(a) * q, p.z + tz * (Math.cos(a) * q)); }), (t) => 0.0175 * (1 - 0.45 * t), 10, M.BRASS);
  }
  for (let i = 0; i < n; i++) {
    const th = STAIR_ENTRY + (i + 0.5) * dTh;
    if (th < th0 || th > th1) continue;
    const y = (i + 1) * rise, p = pt(th), h = p.y - y, B = at(p.x, y, p.z);
    g.curVar = variant(PART_OF.STEP, i);
    turned(g, B, [[0.02, -0.002], [0.02, 0.005], [0.015, 0.01], [0.009, 0.016], [0.0082, 0.05], [0.0082, h * 0.44], [0.012, h * 0.448], [0.012, h * 0.456], [0.0082, h * 0.464], [0.0165, h * 0.5], [0.0175, h * 0.52], [0.0165, h * 0.54], [0.0082, h * 0.576], [0.012, h * 0.584], [0.012, h * 0.592], [0.0082, h * 0.6], [0.0085, h - 0.01]], 10, M.BRASS);
  }
  g.curVar = 0;
}

function passage(g: Geo) {
  const z0 = HALL_HW, z1 = D - HALL_HW, { x0, x1, h } = PASS, nz = 22, len = z1 - z0 - 0.3;
  g.quad(v(x0, 0, z0), v(x1, 0, z0), v(x1, 0, z1), v(x0, 0, z1), v(0, 1, 0), M.FLOOR, { nu: 4, nv: nz });
  g.quad(v(x0, h, z0), v(x1, h, z0), v(x1, h, z1), v(x0, h, z1), v(0, -1, 0), M.CEILING, { nu: 3, nv: nz });
  for (const [x, s] of [[x0, 1], [x1, -1]]) {
    g.quad(v(x, 0, z0), v(x, 0, z1), v(x, h, z1), v(x, h, z0), v(s, 0, 0), M.PLASTER, { nu: nz, nv: 8, uv: [x * 3, 0, x * 3 + z1 - z0, h] });
    const F = new THREE.Matrix4().set(0, 0, s, x, 0, 1, 0, 0, 1, 0, 0, z0 + 0.15, 0, 0, 0, 1);
    // 幅木と廻り縁（歩く幅を狭めないよう、ごく薄く）
    mould(g, F, 0, len, SKIRT(0.12, 0.018), M.DARKWOOD, 0.5);
    mould(g, F, 0, len, [[0, h - 0.07], [0.006, h - 0.068], [0.01, h - 0.05], [0.026, h - 0.03], [0.028, h - 0.016], [0.038, h - 0.012], [0.038, h]], M.DARKWOOD, 0.5);
  }
  const fx0 = PASS_DOOR.x0 - FRAME_W, fx1 = PASS_DOOR.x1 + FRAME_W;
  for (const [z, s] of [[z0 + 0.15, 1], [z1 - 0.15, -1]] as P2[]) {
    g.quad(v(fx0, PASS_DOOR.h, z), v(fx1, PASS_DOOR.h, z), v(fx1, h, z), v(fx0, h, z), v(0, 0, s), M.STONE);
    g.quad(v(x0, 0, z), v(fx0, 0, z), v(fx0, h, z), v(x0, h, z), v(0, 0, s), M.STONE);
    g.quad(v(fx1, 0, z), v(x1, 0, z), v(x1, h, z), v(fx1, h, z), v(0, 0, s), M.STONE);
  }
  // 古い梁と、それを受ける持ち送り
  for (const f of [0.33, 0.66]) {
    const z = z0 + (z1 - z0) * f;
    slab(g, at((x0 + x1) / 2, h - 0.06, z), x1 - x0 + 0.004, 0.12, 0.14, 0.009, M.DARKWOOD, { fine: 0.3, skip: '+y+x-x' });
    for (const [x, s] of [[x0, 1], [x1, -1]]) loft(g, new THREE.Matrix4().set(s, 0, 0, x, 0, 1, 0, h - 0.12, 0, 0, 1, z, 0, 0, 0, 1), [[0, 0], [0, -0.15], [0.012, -0.15], [0.02, -0.125], [0.03, -0.085], [0.052, -0.045], [0.082, -0.022], [0.086, 0]], [[-0.004, -0.045], [0, -0.041], [0, 0.041], [-0.004, 0.045]], M.DARKWOOD, { capA: true, capB: true, deg: 30 });
  }
}

export function buildFineCell(): THREE.BufferGeometry {
  const g = new Geo();
  room(g);
  SHELF_WALLS.forEach((phi, wi) => shelfWall(g, wi, phi));
  for (const phi of ALL_SIDES) if (!SHELF_WALLS.some((s) => Math.abs(s - phi) < 1e-6)) opening(g, phi);
  for (const phi of LAMP_WALLS) lamp(g, phi);
  hall(g);
  return g.build();
}
