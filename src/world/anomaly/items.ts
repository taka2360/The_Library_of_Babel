import * as THREE from 'three';
import { Geo, M, at } from '../geo';
import { curve, doorLeaf, facing, flow, hoop, loft, pebble, plan, rect, slab, soft, tube, turned } from '../form';

// 小物の形。原点は底面の中心、+Y が上、+Z が正面。
// 新しい小物を足すには ITEMS に 1 つ足すだけでよい。形状・描画・当たり判定・並べ方は自動でついてくる。

export interface Item {
  id: string; name: string;
  /** 置くときに空けておく半径（m） */ foot: number;
  /** 当たり判定の半径。省略すると、踏み越えられる */ solid?: number;
  /** 高さ（重ねるときに使う） */ h: number;
  /** 床に貼りつくもの（紙・足跡・線）。歩く道の上にも置ける */ flat?: boolean;
  /** どこまで描くか: 0 = すぐ近く、1 = 数室先、2 = 見えるかぎり */ far: 0 | 1 | 2;
  /** 手すりや階段の段に置けるか */ perch?: boolean;
  build(g: Geo): void;
}

const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
type C = [number, number, number];
type P2 = [number, number];
const TAU = Math.PI * 2;
/** 色を決めてから形を足す */
const dye = (g: Geo, c: C | undefined, f: () => void) => { const old = g.curBook; if (c) g.curBook = c; f(); g.curBook = old; };
/** 面取りした箱（中心の位置と大きさ） */
const block = (g: Geo, x: number, y: number, z: number, sx: number, sy: number, sz: number, m: number, c?: C, r = 0.003, skip = '') => dye(g, c, () => slab(g, at(x, y, z), sx, sy, sz, r, m, { skip }));
const spun = (g: Geo, c: C | undefined, m: number, segs: number, p: P2[], x = 0, z = 0, y = 0) => dye(g, c, () => turned(g, at(x, y, z), p, segs, m));
const rope = (g: Geo, pts: [number, number, number][], r: number | ((t: number) => number), m: number, c?: C, n = 24, segs = 8, flat = 1) => dye(g, c, () => tube(g, flow(pts, n), r, segs, m, { flat }));
const turnX = (a: number) => new THREE.Matrix4().makeRotationX(a), turnY = (a: number) => new THREE.Matrix4().makeRotationY(a), turnZ = (a: number) => new THREE.Matrix4().makeRotationZ(a);
const flat = (g: Geo, pts: P2[], y = 0, m: number = M.MATTE) => {
  const [a, ...rest] = pts;
  for (let i = 0; i + 1 < rest.length; i++) g.tri(v(a[0], y, a[1]), v(rest[i][0], y, rest[i][1]), v(rest[i + 1][0], y, rest[i + 1][1]), v(0, 1, 0), [a[0], a[1]], [rest[i][0], rest[i][1]], [rest[i + 1][0], rest[i + 1][1]], m);
};
/** なめらかな曲面: (s, t) → 位置。both = 裏も張る */
function drape(g: Geo, f: (s: number, t: number) => THREE.Vector3, nu: number, nv: number, m: number, up: THREE.Vector3, o: { both?: boolean; size?: P2; deg?: number } = {}) {
  const [w, h] = o.size ?? [1, 1];
  for (const s of o.both ? [1, -1] : [1]) soft(g, o.deg ?? 60, () => {
    for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) {
      const p = [[i, j], [i + 1, j], [i + 1, j + 1], [i, j + 1]].map(([a, b]) => f(a / nu, b / nv)), u = [[i, j], [i + 1, j], [i + 1, j + 1], [i, j + 1]].map(([a, b]) => [(a / nu) * w, (b / nv) * h] as P2);
      const n = p[1].clone().sub(p[0]).cross(p[2].clone().sub(p[0])).add(p[2].clone().sub(p[0]).cross(p[3].clone().sub(p[0])));
      if (n.dot(up) < 0) n.negate(); n.multiplyScalar(s);
      g.tri(p[0], p[1], p[2], n, u[0], u[1], u[2], m); g.tri(p[0], p[2], p[3], n, u[0], u[2], u[3], m);
    }
  });
}

const IRON: C = [0.17, 0.155, 0.14], TIN: C = [0.46, 0.45, 0.42], SILVER: C = [0.66, 0.62, 0.55], WAX: C = [0.58, 0.50, 0.35], BONE: C = [0.5, 0.45, 0.35];
const LEATHER: C = [0.15, 0.072, 0.036], BLACK: C = [0.03, 0.028, 0.026], WHITE: C = [0.62, 0.6, 0.55], LACQUER: C = [0.10, 0.052, 0.028];

function sheet(g: Geo, curl: number) {
  const n = curl > 0.01 ? 10 : 6, w = 0.19, d = 0.27, y = (s: number, t: number) => 0.0025 + curl * t * t * (0.75 + 0.5 * s) + 0.0022 * Math.sin(s * 4.2 + t * 2.6) * (0.3 + t) + 0.0022;
  const p = (s: number, t: number) => v((s - 0.5) * w * (1 - curl * 0.25 * t), y(s, t), (t - 0.5) * d);
  for (const up of [1, -1]) {
    if (up < 0 && curl <= 0.01) continue;
    const from = g.count;
    for (let i = 0; i < 5; i++) for (let j = 0; j < n; j++) {
      const s0 = i / 5, s1 = (i + 1) / 5, t0 = j / n, t1 = (j + 1) / n, U = (s: number, t: number): P2 => (up > 0 ? [s * w, t * d] : [0.001, 0.001]), bk: C = [0, 0.6, 4];
      g.tri(p(s0, t0), p(s1, t0), p(s1, t1), v(0, up, 0), U(s0, t0), U(s1, t0), U(s1, t1), M.BOOK, bk); g.tri(p(s0, t0), p(s1, t1), p(s0, t1), v(0, up, 0), U(s0, t0), U(s1, t1), U(s0, t1), M.BOOK, bk);
    }
    g.soften(from, 60);
  }
}

/** 本の外形。1m の立方体に収め、置くときに寸法へ伸ばす。T = (厚み方向, 背の縦, 背からの奥行き) → 位置 */
function volume(g: Geo, T: (x: number, y: number, z: number) => THREE.Vector3, th: number, inset: number) {
  // x: -0.5..0.5（厚み）、y: -0.5..0.5（天地）、z: 0.5 = 背、-0.5 = 前小口。th = 表紙の厚み、inset = 紙の束の引っ込み
  const K = 8, pts: P2[] = Array.from({ length: K + 1 }, (_, i) => { const a = -1 + (2 * i) / K; return [a * 0.5, 0.5 - 0.075 * a * a]; }), zf = pts[0][1];
  const O = T(0, 0, 0), N = (x: number, y: number, z: number) => T(x, y, z).sub(O), bk = (k: number): C => [0, 0.55, k];
  const quad = (p: [number, number, number][], n: THREE.Vector3, k: number, uv: P2[]) => { const q = p.map((a) => T(...a)); g.tri(q[0], q[1], q[2], n, uv[0], uv[1], uv[2], M.BOOK, bk(k)); g.tri(q[0], q[2], q[3], n, uv[0], uv[2], uv[3], M.BOOK, bk(k)); };
  const U: P2[] = [[0, 0], [1, 0], [1, 1], [0, 1]];
  const from = g.count;
  for (let i = 0; i < K; i++) for (let j = 0; j < 3; j++) { const a = pts[i], b = pts[i + 1], y0 = -0.5 + j / 3, y1 = y0 + 1 / 3; quad([[a[0], y0, a[1]], [b[0], y0, b[1]], [b[0], y1, b[1]], [a[0], y1, a[1]]], N((a[0] + b[0]) * 0.8, 0, 1), 1.3, [[i / K, j / 3], [(i + 1) / K, j / 3], [(i + 1) / K, (j + 1) / 3], [i / K, (j + 1) / 3]]); }
  g.soften(from, 70);
  for (const s of [-1, 1]) {
    const o = s * 0.5, i = s * (0.5 - th);
    quad([[o, -0.5, -0.5], [o, -0.5, zf], [o, 0.5, zf], [o, 0.5, -0.5]], N(s, 0, 0), 3.3, U);
    quad([[i, -0.5, -0.5], [i, -0.5, zf], [i, 0.5, zf], [i, 0.5, -0.5]], N(-s, 0, 0), 3, U);
    for (const y of [-0.5, 0.5]) quad([[o, y, -0.5], [o, y, zf], [i, y, zf], [i, y, -0.5]], N(0, y, 0), 3, [[0, 0], [1, 0], [1, 0.05], [0, 0.05]]);
    quad([[o, -0.5, -0.5], [i, -0.5, -0.5], [i, 0.5, -0.5], [o, 0.5, -0.5]], N(0, 0, -1), 3, [[0, 0], [0.05, 0], [0.05, 1], [0, 1]]);
  }
  // 背の天地と、紙の束（前小口はゆるくへこむ）
  for (const y of [-0.5, 0.5]) for (let i = 0; i < K; i++) { const a = pts[i], b = pts[i + 1]; quad([[a[0], y, a[1]], [b[0], y, b[1]], [b[0] * 0.8, y, zf - 0.01], [a[0] * 0.8, y, zf - 0.01]], N(0, y, 0), 3, U); }
  const px = 0.5 - th * 0.98, py = 0.5 - inset;
  for (const y of [-py, py]) quad([[-px, y, -0.5 + inset], [px, y, -0.5 + inset], [px, y, zf], [-px, y, zf]], N(0, y, 0), 2, U);
  const F = 6, hollow = (x: number) => -0.5 + inset + 0.03 * (1 - 4 * x * x), g0 = g.count;
  for (let i = 0; i < F; i++) { const a = -px + (2 * px * i) / F, b = -px + (2 * px * (i + 1)) / F; quad([[a, -py, hollow(a)], [b, -py, hollow(b)], [b, py, hollow(b)], [a, py, hollow(a)]], N(0, 0, -1), 2, U); }
  g.soften(g0, 60);
}

/** 轆轤で挽いた家具の脚（高さ 1 に対する断面） */
const LEG: P2[] = [[0.6, 0], [0.72, 0.012], [0.72, 0.03], [0.5, 0.05], [0.56, 0.09], [0.72, 0.3], [0.80, 0.44], [0.62, 0.5], [0.98, 0.52], [1, 0.535], [0.98, 0.55], [0.66, 0.565], [0.62, 0.585], [0.92, 0.61], [1, 0.65], [0.92, 0.69], [0.66, 0.715], [0.98, 0.725], [0.98, 0.745]];
const leg = (g: Geo, x: number, z: number, h: number, r: number, m: number = M.WOOD) => {
  turned(g, at(x, 0, z), LEG.map(([a, b]) => [a * r, b * h] as P2), 14, m);
  slab(g, at(x, h * 0.8725, z), r * 2, h * 0.255, r * 2, 0.003, m);
};
/** 小さな握り */
const knob = (g: Geo, x: number, y: number, z: number, r: number, m: number = M.BRASS) => turned(g, facing(at(0, 0, 0), x, y, z), [[r * 1.15, 0], [r * 1.1, r * 0.18], [r * 0.45, r * 0.4], [r * 0.42, r * 0.8], [r * 0.85, r * 1.15], [r, r * 1.6], [r * 0.8, r * 2.05], [0, r * 2.25]], 14, m);
const screw = (g: Geo, F: THREE.Matrix4, r: number, m: number = M.BRASS) => turned(g, F, [[r, 0], [r * 0.9, r * 0.35], [r * 0.5, r * 0.55], [0, r * 0.6]], 9, m);
/** 炎の断面 */
const FLAME: P2[] = [[0, 0], [0.0052, 0.004], [0.0084, 0.011], [0.0094, 0.018], [0.0085, 0.027], [0.0056, 0.038], [0.0026, 0.048], [0, 0.057]];

export const ITEMS: Item[] = [
  // ── 本と紙 ──
  { id: 'book', name: '本', foot: 0.16, h: 1, far: 1, perch: true, // 1m の立方体。幅・厚み・奥行きは置くときに決める。背は -X
    build: (g) => volume(g, (x, y, z) => v(-z, 0.5 + x, y), 0.075, 0.016) },
  { id: 'tome', name: '立てた本', foot: 0.12, h: 1, far: 1, perch: true, // 背は +Z
    build: (g) => volume(g, (x, y, z) => v(x, 0.5 + y, z), 0.065, 0.014) },
  { id: 'open', name: '開いた本', foot: 0.24, h: 0.05, far: 1, perch: true, flat: true,
    build(g) {
      for (const s of [-1, 1]) {
        // 表紙と、のどへ向かって丸く落ちる頁の束
        const m = at(s * 0.106, 0.004, 0).multiply(turnZ(s * 0.02)); // 表紙は床にほぼ平ら
        const n = g.count; slab(g, m, 0.206, 0.0045, 0.288, 0.0012, M.BOOK); for (let i = n; i < g.count; i++) g.book.splice(i * 3, 3, 0, 0.6, 3);
        const rise = (t: number) => 0.0065 + 0.026 * Math.pow(Math.sin(Math.min(1, t * 1.25 + 0.02) * Math.PI * 0.5), 0.8) * (1 - 0.42 * t * t), W = 0.19, D = 0.135, K = 12, x = (t: number) => s * (0.001 + W * t);
        const page: C = [0, 0.6, 4], edge: C = [0, 0.6, 2], from = g.count;
        for (let i = 0; i < K; i++) {
          const a = i / K, b = (i + 1) / K, ua = s > 0 ? a * W : W - a * W, ub = s > 0 ? b * W : W - b * W;
          const q = [v(x(a), rise(a), -D), v(x(b), rise(b), -D), v(x(b), rise(b), D), v(x(a), rise(a), D)];
          g.tri(q[0], q[1], q[2], v(0, 1, 0), [ua, 0], [ub, 0], [ub, 0.27], M.BOOK, page); g.tri(q[0], q[2], q[3], v(0, 1, 0), [ua, 0], [ub, 0.27], [ua, 0.27], M.BOOK, page);
        }
        g.soften(from, 50);
        for (let i = 0; i < K; i++) for (const z of [-D, D]) { const a = i / K, b = (i + 1) / K; g.quad(v(x(a), 0.006, z), v(x(b), 0.006, z), v(x(b), rise(b), z), v(x(a), rise(a), z), v(0, 0, z), M.BOOK, { book: edge }); }
        g.quad(v(x(1), 0.006, -D), v(x(1), 0.006, D), v(x(1), rise(1), D), v(x(1), rise(1), -D), v(s, 0, 0), M.BOOK, { book: edge });
      }
      // 栞の紐
      dye(g, [0.22, 0.03, 0.025], () => tube(g, flow([[0.004, 0.013, -0.12], [0.003, 0.012, 0.02], [0.012, 0.016, 0.125], [0.02, 0.004, 0.155], [0.034, 0.0025, 0.175]], 26), 0.0024, 5, M.CLOTH, { flat: 0.3 }));
    } },
  { id: 'sheet', name: '紙', foot: 0.1, h: 0.001, flat: true, far: 1, perch: true, build: (g) => sheet(g, 0.002) },
  { id: 'curl', name: 'めくれた紙', foot: 0.1, h: 0.001, flat: true, far: 0, build: (g) => sheet(g, 0.05) },
  // ── 家具 ──
  { id: 'chair', name: '椅子', foot: 0.3, solid: 0.27, h: 0.96, far: 2,
    build(g) {
      // 座: 前が広く、中央がわずかにくぼむ。縁は丸面
      loft(g, plan(), [[-0.21, 0.205], [-0.19, -0.2], [0.19, -0.2], [0.21, 0.205]], [[-0.012, 0.428], [0, 0.434], [0.003, 0.443], [0.001, 0.453], [-0.008, 0.46], [-0.022, 0.4625], [-0.075, 0.456], [-0.12, 0.4535]], M.WOOD, { capA: true, capB: true, board: true });
      for (const s of [-1, 1]) {
        turned(g, at(s * 0.18, 0, 0.175), LEG.map(([a, b]) => [a * 0.0225, b * 0.43] as P2), 14, M.WOOD); slab(g, at(s * 0.18, 0.375, 0.175), 0.04, 0.11, 0.04, 0.003, M.WOOD);
        // 後ろ脚は背柱まで 1 本で、ゆるく反る
        const post = flow([[s * 0.18, 0, -0.205], [s * 0.18, 0.22, -0.178], [s * 0.178, 0.44, -0.175], [s * 0.176, 0.68, -0.19], [s * 0.172, 0.93, -0.222]], 28);
        tube(g, post, (t) => 0.0195 - 0.004 * t, 10, M.WOOD, { flat: 1.1, up: v(0, 0, 1) });
        turned(g, at(s * 0.172, 0.925, -0.221), [[0.0155, 0], [0.019, 0.006], [0.0125, 0.012], [0.0165, 0.022], [0.013, 0.034], [0, 0.039]], 12, M.WOOD);
        tube(g, flow([[s * 0.18, 0.17, 0.168], [s * 0.18, 0.172, 0], [s * 0.18, 0.17, -0.178]], 10), (t) => 0.008 + 0.0045 * Math.sin(t * Math.PI), 8, M.WOOD);
        slab(g, at(s * 0.18, 0.395, 0), 0.02, 0.062, 0.32, 0.003, M.WOOD);
      }
      for (const [y, h, z] of [[0.62, 0.045, -0.186], [0.88, 0.085, -0.213]]) drape(g, (s, t) => v((s - 0.5) * 0.34, y + (t - 0.5) * h + (t > 0.5 && y > 0.8 ? 0.022 * Math.sin(s * Math.PI) : 0), z - 0.022 * Math.sin(s * Math.PI) + 0.009), 14, 3, M.WOOD, v(0, 0, 1), { size: [h, 0.34] });
      for (const [y, h, z] of [[0.62, 0.045, -0.186], [0.88, 0.085, -0.213]]) drape(g, (s, t) => v((s - 0.5) * 0.34, y + (t - 0.5) * h + (t > 0.5 && y > 0.8 ? 0.022 * Math.sin(s * Math.PI) : 0), z - 0.022 * Math.sin(s * Math.PI) - 0.008), 14, 3, M.WOOD, v(0, 0, -1), { size: [h, 0.34] });
      for (const [y, h, z, up] of [[0.62, 0.045, -0.186, 1], [0.62, 0.045, -0.186, -1], [0.88, 0.085, -0.213, 1], [0.88, 0.085, -0.213, -1]]) drape(g, (s, t) => v((s - 0.5) * 0.34, y + (up * h) / 2 + (up > 0 && y > 0.8 ? 0.022 * Math.sin(s * Math.PI) : 0), z - 0.022 * Math.sin(s * Math.PI) - 0.008 + 0.017 * t), 14, 1, M.WOOD, v(0, up, 0), { size: [0.017, 0.34] });
      // 背の挽き物の桟 5 本
      for (let i = 0; i < 5; i++) { const x = (i - 2) * 0.056, b = 0.022 * Math.cos(((i - 2) / 6) * Math.PI), a = v(x, 0.638, -0.186 - b), c = v(x, 0.845, -0.21 - b); tube(g, Array.from({ length: 9 }, (_, k) => a.clone().lerp(c, k / 8)), (t) => 0.0052 + 0.0042 * Math.pow(Math.sin(t * Math.PI), 6), 8, M.WOOD); }
      tube(g, flow([[-0.17, 0.235, 0.175], [0, 0.235, 0.175], [0.17, 0.235, 0.175]], 14), (t) => 0.008 + 0.007 * Math.pow(Math.sin(t * Math.PI), 4), 10, M.WOOD);
      slab(g, at(0, 0.395, 0.185), 0.33, 0.062, 0.02, 0.003, M.WOOD); slab(g, at(0, 0.395, -0.178), 0.33, 0.062, 0.02, 0.003, M.WOOD);
    } },
  { id: 'stool', name: '踏み台', foot: 0.24, solid: 0.21, h: 0.42, far: 2,
    build(g) {
      loft(g, plan(), rect(-0.18, -0.14, 0.18, 0.14), [[-0.012, 0.388], [-0.003, 0.39], [0, 0.397], [0, 0.408], [-0.003, 0.415], [-0.010, 0.4195], [-0.02, 0.42]], M.WOOD, { capA: true, capB: true });
      for (const s of [-1, 1]) {
        // 側板: 下は山形に刳り、上は座を受ける
        const F = new THREE.Matrix4().set(0, 0, s, s * 0.14, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 1);
        for (const k of [-1, 1]) loft(g, F, [[0, 0.13], [k * 0.028, 0.1], [k * 0.055, 0.045], [k * 0.07, 0], [k * 0.12, 0], [k * 0.12, 0.39], [0, 0.39]], [[-0.002, -0.013], [0, -0.011], [0, 0.011], [-0.002, 0.013]], M.WOOD, { capA: true, capB: true, board: true, deg: 25 });
        for (const y of [0.2]) slab(g, at(s * 0.162, y, 0), 0.026, 0.03, 0.014, 0.002, M.DARKWOOD); // 貫（ぬき）の楔
      }
      slab(g, at(0, 0.2, 0), 0.31, 0.05, 0.022, 0.003, M.WOOD);
      for (const x of [-0.14, 0.14]) for (const z of [-0.07, 0.07]) pebble(g, at(x, 0.42, z), 0.006, 0.0012, 0.006, M.DARKWOOD, 10, 5);
    } },
  { id: 'desk', name: '机', foot: 0.5, solid: 0.42, h: 0.74, far: 2,
    build(g) {
      loft(g, plan(), rect(-0.45, -0.25, 0.45, 0.25), [[-0.02, 0.704], [-0.014, 0.706], [-0.012, 0.712], [-0.004, 0.717], [0, 0.723], [0, 0.732], [-0.004, 0.737], [-0.012, 0.74]], M.WOOD, { capA: true });
      loft(g, plan(), rect(-0.45, -0.25, 0.45, 0.25), [[-0.012, 0.74], [-0.055, 0.74]], M.WOOD);
      // 天板に張った革と、金の筋
      dye(g, [0.045, 0.075, 0.05], () => flat(g, rect(-0.395, -0.195, 0.395, 0.195), 0.7396, M.HIDE));
      loft(g, plan(), rect(-0.385, -0.185, 0.385, 0.185), [[0, 0.7397], [-0.0022, 0.7399]], M.BRASS); loft(g, plan(), rect(-0.378, -0.178, 0.378, 0.178), [[0, 0.7397], [-0.0009, 0.7399]], M.BRASS);
      for (const s of [-1, 1]) { slab(g, at(0, 0.655, s * 0.198), 0.74, 0.098, 0.02, 0.003, M.WOOD); slab(g, at(s * 0.388, 0.655, 0), 0.02, 0.098, 0.36, 0.003, M.WOOD); for (const k of [-1, 1]) leg(g, s * 0.39, k * 0.2, 0.71, 0.025); }
      for (const x of [-0.185, 0.185]) { loft(g, at(x, 0.655, 0.208), rect(-0.155, -0.036, 0.155, 0.036), [[0.002, 0], [0.002, 0.004], [-0.002, 0.007], [-0.006, 0.005], [-0.012, 0.005], [-0.014, 0.0075], [-0.016, 0.0075]], M.DARKWOOD, { capB: true }); knob(g, x, 0.655, 0.2155, 0.0095); }
    } },
  { id: 'bench', name: '長椅子', foot: 0.62, solid: 0.3, h: 0.43, far: 2,
    build(g) {
      for (const z of [-0.0765, 0.0765]) slab(g, at(0, 0.41, z), 1.2, 0.04, 0.147, 0.006, M.WOOD);
      for (const s of [-1, 1]) {
        const F = new THREE.Matrix4().set(0, 0, 1, s * 0.48, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 1);
        for (const k of [-1, 1]) loft(g, F, [[0, 0.15], [k * 0.03, 0.12], [k * 0.05, 0.06], [k * 0.062, 0], [k * 0.13, 0], [k * 0.128, 0.05], [k * 0.095, 0.11], [k * 0.09, 0.2], [k * 0.11, 0.3], [k * 0.13, 0.34], [k * 0.13, 0.39], [0, 0.39]], [[-0.003, -0.024], [0, -0.021], [0, 0.021], [-0.003, 0.024]], M.WOOD, { capA: true, capB: true, board: true, deg: 25 });
        slab(g, at(s * 0.527, 0.24, 0), 0.045, 0.034, 0.016, 0.003, M.DARKWOOD);
      }
      slab(g, at(0, 0.24, 0), 1.08, 0.055, 0.03, 0.004, M.WOOD);
      for (const x of [-0.48, 0.48]) for (const z of [-0.11, -0.04, 0.04, 0.11]) pebble(g, at(x, 0.43, z), 0.006, 0.0013, 0.006, M.DARKWOOD, 10, 5);
    } },
  { id: 'ladder', name: '梯子', foot: 0.24, h: 2.36, far: 2, // 足もとが原点。棚に立てかけて使う
    build(g) {
      for (const s of [-1, 1]) {
        slab(g, at(s * 0.19, 1.19, 0), 0.028, 2.34, 0.052, 0.006, M.WOOD);
        turned(g, at(s * 0.19, 0, 0), [[0.02, 0], [0.022, 0.006], [0.022, 0.05], [0.0205, 0.055], [0, 0.055]], 12, M.BRASS); // 石突き
        dye(g, undefined, () => tube(g, flow([[s * 0.19, 2.34, 0.012], [s * 0.19, 2.385, 0], [s * 0.19, 2.38, -0.045], [s * 0.19, 2.335, -0.058]], 16), 0.0065, 8, M.BRASS)); // 棚に掛ける鉤
      }
      for (let i = 1; i <= 7; i++) {
        const y = (i / 7.6) * 2.36;
        slab(g, at(0, y, 0), 0.354, 0.024, 0.062, 0.005, M.WOOD);
        for (const s of [-1, 1]) { screw(g, new THREE.Matrix4().set(0, s, 0, s * 0.204, 1, 0, 0, y, 0, 0, 1, 0.012, 0, 0, 0, 1), 0.0045); screw(g, new THREE.Matrix4().set(0, s, 0, s * 0.204, 1, 0, 0, y, 0, 0, 1, -0.012, 0, 0, 0, 1), 0.0045); }
      }
    } },
  { id: 'cot', name: '寝台', foot: 0.6, solid: 0.45, h: 0.5, far: 1,
    build(g) {
      for (const s of [-1, 1]) { slab(g, at(s * 0.3, 0.22, 0), 0.025, 0.09, 1.18, 0.004, M.DARKWOOD); slab(g, at(0, 0.235, s * 0.6), 0.6, 0.13, 0.025, 0.004, M.DARKWOOD); for (const k of [-1, 1]) turned(g, at(s * 0.3, 0, k * 0.6), [[0.018, 0], [0.021, 0.01], [0.016, 0.03], [0.024, 0.09], [0.024, 0.3], [0.018, 0.306], [0.026, 0.322], [0.022, 0.342], [0, 0.35]], 14, M.DARKWOOD); }
      // 敷布団: 角の丸い、綴じ目でへこむ袋
      const bag = (x: number, z: number, rx: number, rz: number, y: number, h: number, puff: (s: number, t: number) => number, c: C) => dye(g, c, () => {
        const sq = (k: number) => Math.sign(k) * Math.pow(Math.abs(k), 0.32);
        const P = (a: number, f: number, up: number) => { const s = sq(Math.cos(a)) * f, t = sq(Math.sin(a)) * f; return v(x + s * rx, y + h / 2 + up * (h / 2) * Math.pow(Math.max(0, 1 - Math.pow(f, 7)), 0.5) * puff(s, t), z + t * rz); };
        for (const up of [1, -1]) soft(g, 70, () => { const R = [0, 0.2, 0.4, 0.58, 0.72, 0.84, 0.92, 0.97, 1], K = 40; for (let j = 0; j + 1 < R.length; j++) for (let i = 0; i < K; i++) { const a = (i / K) * TAU, b = ((i + 1) / K) * TAU, q = [P(a, R[j], up), P(b, R[j], up), P(b, R[j + 1], up), P(a, R[j + 1], up)], u = q.map((p) => [p.x, p.z + p.y] as P2); const n = v(q[2].x - x, 0, q[2].z - z).multiplyScalar(0.15).add(v(0, up, 0)); g.tri(q[0], q[1], q[2], n, u[0], u[1], u[2], M.CLOTH); g.tri(q[0], q[2], q[3], n, u[0], u[2], u[3], M.CLOTH); } });
      });
      bag(0, 0, 0.29, 0.59, 0.25, 0.115, (s, t) => 0.93 + 0.07 * Math.cos(s * 9.4) * Math.cos(t * 18.8), [0.34, 0.31, 0.255]);
      bag(0, -0.44, 0.2, 0.125, 0.352, 0.085, (s, t) => 1 - 0.13 * Math.exp(-(s * s + t * t) * 5), [0.47, 0.44, 0.38]);
      // 足もとに掛けた毛布
      dye(g, [0.17, 0.085, 0.065], () => drape(g, (s, t) => { const a = (s - 0.5) * 2, x = Math.sign(a) * Math.min(0.302, Math.abs(a) * 0.40), over = Math.max(0, Math.abs(a) * 0.40 - 0.302); return v(x + 0.004 * Math.sin(t * 9 + s * 5) * (over ? 1 : 0), 0.3725 - over + 0.0035 * Math.sin(s * 23 + t * 6) + 0.003 * Math.sin(t * 17), 0.12 + 0.44 * t + 0.012 * Math.sin(s * 7)); }, 30, 14, M.CLOTH, v(0, 1, 0), { both: true, size: [0.8, 0.44], deg: 70 }));
    } },
  { id: 'frame', name: '空の額縁', foot: 0.36, h: 1.3, far: 2,
    build(g) {
      const R = rect(-0.305, 0.07, 0.305, 1.23);
      loft(g, at(0, 0, 0), R, [[0.07, -0.022], [0.07, 0.006], [0.067, 0.014], [0.06, 0.019], [0.052, 0.018], [0.047, 0.012], [0.04, 0.0125], [0.03, 0.02], [0.022, 0.0235], [0.0165, 0.0225]], M.WOOD);
      loft(g, at(0, 0, 0), R, [[0.0165, 0.021], [0.014, 0.025], [0.010, 0.0258], [0.006, 0.0235], [0.004, 0.017], [0, 0.012], [0, -0.008]], M.BRASS);
      loft(g, at(0, 0, 0), R, [[0, -0.022], [0.07, -0.022]], M.DARKWOOD, { sign: 1 });
      dye(g, [0.012, 0.012, 0.013], () => { g.quad(v(-0.306, 0.069, -0.007), v(0.306, 0.069, -0.007), v(0.306, 1.231, -0.007), v(-0.306, 1.231, -0.007), v(0, 0, 1), M.GLOSS); });
      g.quad(v(-0.306, 0.069, -0.018), v(0.306, 0.069, -0.018), v(0.306, 1.231, -0.018), v(-0.306, 1.231, -0.018), v(0, 0, -1), M.DARKWOOD);
      // 四隅の葉飾り
      for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const a of [0, 1, 2]) { const t = (a / 2) * Math.PI * 0.5, F = at(sx * 0.336, 0.65 + sy * 0.611, 0.021).multiply(turnZ(Math.atan2(-sy * Math.sin(t), -sx * Math.cos(t)))); pebble(g, F.clone().multiply(at(0.026, 0, 0)), 0.03, 0.011, 0.008, M.BRASS, 10, 6); }
    } },
  { id: 'door', name: '扉', foot: 0.45, h: 2, far: 2, // 壁・床・天井に取りつける、どこにも通じない扉
    build(g) {
      doorLeaf(g, at(-0.365, 0.004, -0.004), 0.73, 1.99, 0.034, { hinge: true });
      loft(g, at(0, 0, 0), [[-0.367, 0], [-0.367, 1.998], [0.367, 1.998], [0.367, 0]], [[0.075, 0], [0.075, 0.038], [0.071, 0.043], [0.064, 0.044], [0.059, 0.039], [0.056, 0.036], [0.036, 0.034], [0.02, 0.036], [0.014, 0.04], [0.006, 0.04], [0, 0.034], [0, 0]], M.WOOD, { open: true });
    } },
  { id: 'leaf', name: '扉板', foot: 0.4, h: 2, far: 2, // 半開きの扉。原点は蝶番で、+X へ 0.78m
    build(g) {
      doorLeaf(g, at(0, 0.008, -0.0005), 0.78, 1.982, 0.0235, { hinge: true });
      doorLeaf(g, at(0, 0.008, 0.0005).multiply(new THREE.Matrix4().makeScale(1, 1, -1)), 0.78, 1.982, 0.0235);
      for (const x of [0.002, 0.778]) g.quad(v(x, 0.02, -0.022), v(x, 0.02, 0.022), v(x, 1.984, 0.022), v(x, 1.984, -0.022), v(x < 0.4 ? -1 : 1, 0, 0), M.DARKWOOD);
    } },
  // ── 火と灯り ──
  { id: 'candle', name: '蝋燭', foot: 0.05, h: 1, far: 1, perch: true, // 高さ 1m。長さは置くときに決める（横の寸法はそのまま）
    build(g) {
      dye(g, WAX, () => {
        // 溶けて傾いだ縁。u, v の v は高さ（上ほど光が沁みる）
        const K = 18, rim = (a: number) => 0.985 + 0.012 * Math.sin(a + 0.6) + 0.004 * Math.sin(a * 3), R = (a: number, t: number) => 0.0198 + 0.0012 * Math.sin(a * 2 + t * 9) + 0.010 * Math.pow(Math.max(0, 1 - t * 16), 2);
        soft(g, 60, () => {
          const T = [0, 0.02, 0.05, 0.1, 0.3, 0.55, 0.78, 0.92, 1], p = (a: number, t: number) => v(Math.cos(a) * R(a, t), t * rim(a), Math.sin(a) * R(a, t));
          for (let i = 0; i < K; i++) {
            const a = (i / K) * TAU, b = ((i + 1) / K) * TAU, n = v(Math.cos((a + b) / 2), 0, Math.sin((a + b) / 2));
            for (let j = 0; j + 1 < T.length; j++) { const u: P2[] = [[a, T[j]], [b, T[j]], [b, T[j + 1]], [a, T[j + 1]]]; g.tri(p(a, T[j]), p(b, T[j]), p(b, T[j + 1]), n, u[0], u[1], u[2], M.WAX); g.tri(p(a, T[j]), p(b, T[j + 1]), p(a, T[j + 1]), n, u[0], u[2], u[3], M.WAX); }
            const q = (c: number, k: number, y: number) => v(Math.cos(c) * k, y, Math.sin(c) * k), rr = (c: number) => q(c, 0.0165, rim(c) - 0.002), dd = (c: number) => q(c, 0.010, 0.965);
            g.tri(p(a, 1), p(b, 1), rr(b), v(0, 1, 0), [0, 1], [0, 1], [0, 1], M.WAX); g.tri(p(a, 1), rr(b), rr(a), v(0, 1, 0), [0, 1], [0, 1], [0, 1], M.WAX);
            g.tri(rr(a), rr(b), dd(b), v(0, 1, 0), [0, 1], [0, 1], [0, 1], M.WAX); g.tri(rr(a), dd(b), dd(a), v(0, 1, 0), [0, 1], [0, 1], [0, 1], M.WAX);
            g.tri(dd(a), dd(b), v(0, 0.962, 0), v(0, 1, 0), [0, 1], [0, 1], [0, 1], M.WAX);
          }
        });
        // 垂れた蝋
        for (const [a, y0, w] of [[0.4, 0.42, 0.0042], [1.7, 0.66, 0.0034], [2.9, 0.2, 0.0046], [4.2, 0.74, 0.003], [5.3, 0.5, 0.0038]]) {
          const c = Math.cos(a), s = Math.sin(a), at_ = (y: number, k: number) => v(c * k, y, s * k);
          soft(g, 80, () => { const from = g.count; tube(g, [at_(0.985, 0.0185), at_(0.95, 0.0205), at_((0.95 + y0) / 2, 0.0208), at_(y0 + 0.03, 0.0212), at_(y0, 0.0205)], (t) => w * (0.7 + 0.5 * t) * (t > 0.99 ? 0.3 : 1), 8, M.WAX); for (let i = from; i < g.count; i++) g.uvs[i * 2 + 1] = g.pos[i * 3 + 1]; });
        }
      });
      dye(g, BLACK, () => tube(g, [v(0, 0.96, 0), v(0.0006, 0.99, 0.0003), v(0.0022, 1.016, 0.0008)], 0.0011, 5, M.MATTE));
    } },
  { id: 'flame', name: '炎', foot: 0.02, h: 0.05, far: 2, perch: true, build: (g) => spun(g, [1, 0.62, 0.24], M.FLAME, 14, curve(FLAME, 2)) },
  { id: 'lantern', name: '手提げ灯', foot: 0.12, h: 0.3, far: 1, perch: true,
    build(g) {
      const I = (f: () => void) => dye(g, IRON, f), S4 = (r: number): P2[] => rect(-r, -r, r, r);
      I(() => {
        loft(g, plan(), S4(0.062), [[0.012, 0], [0.013, 0.004], [0.012, 0.012], [0.006, 0.016], [0.004, 0.024], [0.0, 0.029], [-0.01, 0.03]], M.METAL, { capA: true, capB: true });
        loft(g, plan(), S4(0.062), [[0, 0.224], [0.004, 0.226], [0.012, 0.232], [0.014, 0.238], [0.012, 0.244], [0, 0.249], [-0.018, 0.262], [-0.034, 0.284], [-0.04, 0.288]], M.METAL, { capA: true, capB: true });
        turned(g, at(0, 0.286, 0), [[0.022, 0], [0.024, 0.004], [0.018, 0.009], [0.01, 0.014], [0.012, 0.019], [0.006, 0.026], [0, 0.028]], 16, M.METAL);
        for (const x of [-1, 1]) for (const z of [-1, 1]) { tube(g, [v(x * 0.058, 0.028, z * 0.058), v(x * 0.058, 0.226, z * 0.058)], 0.0045, 8, M.METAL); for (const y of [0.034, 0.128, 0.22]) pebble(g, at(x * 0.058, y, z * 0.058), 0.0075, 0.005, 0.0075, M.METAL, 10, 6); }
        // 硝子を留める十字の桟
        for (let k = 0; k < 4; k++) { const F = turnY((k * Math.PI) / 2).multiply(at(0, 0, 0.058)); tube(g, [v(0, 0.03, 0).applyMatrix4(F), v(0, 0.225, 0).applyMatrix4(F)], 0.0019, 6, M.METAL); tube(g, [v(-0.056, 0.128, 0).applyMatrix4(F), v(0.056, 0.128, 0).applyMatrix4(F)], 0.0019, 6, M.METAL); }
        tube(g, Array.from({ length: 21 }, (_, i) => { const a = (i / 20) * Math.PI; return v(Math.cos(a) * 0.048, 0.292 + Math.sin(a) * 0.074, 0); }), 0.0036, 8, M.METAL);
        for (const s of [-1, 1]) pebble(g, at(s * 0.048, 0.29, 0), 0.007, 0.007, 0.007, M.METAL, 10, 6);
        turned(g, at(0, 0.03, 0), [[0.03, 0], [0.03, 0.003], [0.024, 0.005], [0.024, 0.012], [0.0265, 0.014], [0.0225, 0.014], [0.0225, 0.004]], 16, M.METAL);
      });
      tube(g, Array.from({ length: 9 }, (_, i) => v((i / 8 - 0.5) * 0.045, 0.366, 0)), (t) => 0.0055 + 0.002 * Math.sin(t * Math.PI), 10, M.WOOD);
      dye(g, WAX, () => turned(g, at(0, 0.034, 0), [[0.0215, 0], [0.0208, 0.01], [0.0205, 0.05], [0.0195, 0.056], [0.015, 0.0545], [0, 0.052]], 16, M.WAX));
      spun(g, [1, 0.62, 0.24], M.FLAME, 12, curve(FLAME, 2).map(([r, y]) => [r * 1.35, y * 1.35] as P2), 0, 0, 0.092);
    } },
  { id: 'orb', name: '灯りの実', foot: 0.09, h: 0.17, far: 2, perch: true,
    build(g) {
      dye(g, [1, 0.74, 0.46], () => turned(g, at(0, 0.09, 0), Array.from({ length: 21 }, (_, i) => { const f = Math.PI - (i / 20) * Math.PI; return [Math.sin(f) * 0.069 * (1 - 0.1 * Math.cos(f)), Math.cos(f) * 0.09] as P2; }), 24, M.FLAME));
      turned(g, at(0, 0.172, 0), [[0.024, -0.004], [0.022, 0.003], [0.013, 0.009], [0.005, 0.013], [0.004, 0.03], [0.0055, 0.034], [0, 0.036]], 14, M.BRASS);
      for (let k = 0; k < 6; k++) tube(g, Array.from({ length: 8 }, (_, i) => { const f = 0.22 + (i / 7) * 0.85, a = (k / 6) * TAU; const r = Math.sin(f) * 0.0705 * (1 - 0.1 * Math.cos(f)); return v(Math.cos(a) * r, 0.09 + Math.cos(f) * 0.0915, Math.sin(a) * r); }), (t) => 0.0062 * Math.sin(Math.min(1, 1.12 - t) * Math.PI * 0.5) * (1 - t * 0.7) + 0.0004, 6, M.BRASS, { flat: 0.45 });
    } },
  // ── 誰かの持ちもの ──
  { id: 'cup', name: '茶碗', foot: 0.09, h: 0.08, far: 0, perch: true,
    build(g) {
      spun(g, WHITE, M.GLOSS, 32, curve([[0.034, 0], [0.036, 0.0025], [0.04, 0.0045], [0.058, 0.008], [0.0735, 0.0135], [0.0752, 0.0148], [0.0735, 0.0155], [0.058, 0.0105], [0.032, 0.0075], [0.024, 0.0068], [0, 0.0066]], 2));
      spun(g, WHITE, M.GLOSS, 32, curve([[0.0195, 0.0068], [0.0205, 0.0095], [0.0185, 0.0125], [0.026, 0.0185], [0.0345, 0.03], [0.039, 0.046], [0.0415, 0.0635], [0.0445, 0.0755], [0.0442, 0.0765], [0.0432, 0.0762], [0.0402, 0.0635], [0.0376, 0.046]], 3));
      for (const [r, y] of [[0.0744, 0.0151], [0.0439, 0.0764]]) dye(g, [0.75, 0.52, 0.22], () => hoop(g, at(0, y, 0).multiply(turnX(Math.PI / 2)), r, 0.0007, 40, 5, M.METAL)); // 金の縁
      spun(g, [0.028, 0.013, 0.005], M.GLOSS, 28, [[0.0402, 0.0615], [0.036, 0.0608], [0, 0.0606]]);
      rope(g, [[0.040, 0.064, 0], [0.052, 0.068, 0], [0.0615, 0.058, 0], [0.058, 0.041, 0], [0.047, 0.031, 0], [0.036, 0.0305, 0]], (t) => 0.0031 - 0.0008 * Math.sin(t * Math.PI), M.GLOSS, WHITE, 26, 8);
      // 受け皿に添えた匙
      dye(g, SILVER, () => { tube(g, flow([[-0.012, 0.0145, 0.056], [0.012, 0.0165, 0.057], [0.04, 0.018, 0.052], [0.062, 0.0205, 0.045]], 18), (t) => 0.0013 + 0.0012 * Math.pow(t, 3), 7, M.METAL, { flat: 0.6 }); pebble(g, at(-0.022, 0.0135, 0.0545), 0.0125, 0.0028, 0.0078, M.METAL, 14, 6); });
    } },
  { id: 'ink', name: 'インク壺と羽根', foot: 0.08, h: 0.07, far: 0, perch: true,
    build(g) {
      loft(g, plan(), Array.from({ length: 8 }, (_, i) => [Math.cos((i + 0.5) * (Math.PI / 4)) * 0.034, Math.sin((i + 0.5) * (Math.PI / 4)) * 0.034] as P2), [[-0.003, 0], [0, 0.003], [0, 0.026], [-0.004, 0.032], [-0.016, 0.038]], M.GLOSS, { capA: true, deg: 25 });
      dye(g, [0.02, 0.026, 0.04], () => { loft(g, plan(), Array.from({ length: 8 }, (_, i) => [Math.cos((i + 0.5) * (Math.PI / 4)) * 0.0342, Math.sin((i + 0.5) * (Math.PI / 4)) * 0.0342] as P2), [[-0.003, 0.0002], [0.0002, 0.0032], [0.0002, 0.026], [-0.0038, 0.0322], [-0.016, 0.0382]], M.GLOSS, { deg: 25 }); turned(g, at(0, 0.036, 0), [[0.0165, 0], [0.0125, 0.003], [0.0125, 0.008]], 18, M.GLOSS); });
      turned(g, at(0, 0.043, 0), [[0.0145, 0], [0.0155, 0.002], [0.0155, 0.007], [0.0135, 0.009], [0.0105, 0.009], [0.0095, 0.002], [0, 0.001]], 20, M.BRASS);
      // 羽根: 反った軸と、両側に流れる羽枝
      const spine = flow([[0.002, 0.04, 0], [0.03, 0.118, 0.002], [0.066, 0.192, 0.0], [0.118, 0.262, -0.01]], 30);
      dye(g, BONE, () => tube(g, spine, (t) => 0.0019 * (1 - 0.8 * t), 6, M.GLOSS));
      dye(g, WHITE, () => { for (const s of [-1, 1]) drape(g, (a, t) => {
        const k = 0.30 + 0.70 * t, i = Math.min(29.99, k * 30), p = spine[Math.floor(i)].clone().lerp(spine[Math.ceil(i)] ?? spine[30], i % 1), w = (s > 0 ? 0.019 : 0.011) * Math.pow(Math.sin(Math.min(1, t * 1.02 + 0.04) * Math.PI), 0.55) * (1 + 0.10 * Math.sin(t * 47) * Math.sin(t * 13));
        return p.add(v(-0.66 * s * a * w - 0.0, 0.42 * s * a * w + a * 0.012, 0.004 * Math.sin(a * 2.4) * s + 0.0005));
      }, 4, 40, M.CLOTH, v(0, 0, 1), { both: true, size: [0.03, 0.2], deg: 80 }); });
    } },
  { id: 'specs', name: '眼鏡', foot: 0.09, h: 0.02, far: 0, perch: true,
    build(g) {
      for (const s of [-1, 1]) {
        hoop(g, at(s * 0.034, 0.0265, 0).multiply(new THREE.Matrix4().makeScale(1, 0.92, 1)), 0.0235, 0.0012, 36, 7, M.BRASS);
        pebble(g, at(s * 0.0588, 0.031, -0.001), 0.0022, 0.003, 0.0022, M.BRASS, 9, 6);
        tube(g, flow([[s * 0.059, 0.031, -0.001], [s * 0.0592, 0.0285, -0.045], [s * 0.057, 0.0165, -0.09], [s * 0.0555, 0.0045, -0.116], [s * 0.055, 0.0015, -0.124]], 24), (t) => 0.00095 + 0.0009 * Math.pow(t, 6), 7, M.BRASS);
        tube(g, flow([[s * 0.0125, 0.0305, -0.0005], [s * 0.0105, 0.026, -0.006], [s * 0.0108, 0.021, -0.0065]], 8), 0.0006, 5, M.BRASS); pebble(g, at(s * 0.0108, 0.0205, -0.0065), 0.0012, 0.0038, 0.0024, M.BRASS, 9, 6);
      }
      tube(g, flow([[-0.0125, 0.0325, 0], [-0.006, 0.0362, 0.0012], [0.006, 0.0362, 0.0012], [0.0125, 0.0325, 0]], 14), 0.0013, 7, M.BRASS);
    } },
  { id: 'key', name: '鍵', foot: 0.05, h: 0.012, far: 0, perch: true,
    build(g) {
      const F = at(0, 0.0052, 0).multiply(turnX(Math.PI / 2)), Z = (z: number) => at(0, 0.0052, z).multiply(turnX(Math.PI / 2));
      // 三つ葉の握り
      for (let k = 0; k < 3; k++) { const a = -Math.PI / 2 + ((k - 1) * TAU) / 3.4; hoop(g, F.clone().multiply(at(Math.cos(a) * 0.0125, -0.052 + Math.sin(a) * 0.0125 + 0.004, 0)), 0.0088, 0.0021, 22, 8, M.BRASS); }
      turned(g, Z(-0.043), [[0, 0], [0.0042, 0.0005], [0.0052, 0.003], [0.0035, 0.0055], [0.0052, 0.0075], [0.0052, 0.0095], [0.0032, 0.0115], [0.003, 0.016], [0.0029, 0.08], [0.0038, 0.0815], [0.0038, 0.0845], [0.0029, 0.086], [0.0029, 0.0945], [0.002, 0.0962], [0, 0.0962]], 14, M.BRASS);
      // 歯: 切り込みのある板
      for (const [z, w, d] of [[0.0285, 0.017, 0.0035], [0.0335, 0.0125, 0.0035], [0.0385, 0.019, 0.0035], [0.0435, 0.015, 0.0035]]) slab(g, at(w / 2 + 0.001, 0.0052, z), w, 0.0036, d + 0.0002, 0.0007, M.BRASS);
      slab(g, at(0.0055, 0.0052, 0.036), 0.009, 0.0034, 0.019, 0.0006, M.BRASS);
    } },
  { id: 'shoes', name: '揃えた靴', foot: 0.16, h: 0.1, far: 1, perch: false,
    build(g) {
      for (const s of [-1, 1]) {
        const cx = s * 0.055;
        // 足形: つま先から踵へ、輪切りの寸法 [z, 半幅, 甲の高さ, 内へのずれ]
        const R: [number, number, number, number][] = [[0.150, 0.004, 0.021, 0.010], [0.146, 0.018, 0.031, 0.009], [0.134, 0.0295, 0.039, 0.007], [0.112, 0.0375, 0.0445, 0.004], [0.082, 0.0415, 0.050, 0], [0.05, 0.0400, 0.060, -0.002], [0.02, 0.0355, 0.0735, -0.001], [-0.005, 0.0325, 0.0855, 0], [-0.03, 0.0320, 0.0915, 0], [-0.06, 0.0335, 0.0935, 0], [-0.088, 0.0325, 0.0975, 0], [-0.106, 0.0235, 0.0985, 0], [-0.114, 0.006, 0.097, 0]];
        const K = 22, ring = (i: number, a: number) => { const [z, w, h, o] = R[i], c = Math.cos(a), t = Math.sin(a), open = i >= 6 ? 0.62 : 1; return v(cx - s * o + c * w * (1 - 0.22 * Math.pow(t, 3) * (i >= 6 ? 1 : 0.5)), 0.0135 + (h - 0.0135) * Math.pow(t, open < 1 ? 0.55 : 0.62), z); };
        const LO = 7, HI = 15, gap = (i: number, k: number) => i >= 6 && i < 11 && k >= LO && k < HI; // 履き口
        for (const side of [1, -1]) dye(g, side > 0 ? LEATHER : [0.10, 0.068, 0.045], () => soft(g, 75, () => { for (let i = side > 0 ? 0 : 5; i + 1 < R.length; i++) for (let k = 0; k < K; k++) {
          const a = (k / K) * Math.PI, b = ((k + 1) / K) * Math.PI; if (gap(i, k)) continue;
          const q = [ring(i, a), ring(i, b), ring(i + 1, b), ring(i + 1, a)], n = v(Math.cos((a + b) / 2), Math.sin((a + b) / 2), i < 3 ? 0.6 : i > 9 ? -0.8 : 0).multiplyScalar(side), u = q.map((p) => [p.x, p.z + p.y] as P2);
          g.tri(q[0], q[1], q[2], n, u[0], u[1], u[2], M.HIDE); g.tri(q[0], q[2], q[3], n, u[0], u[2], u[3], M.HIDE);
        } }));
        // 履き口の縁取り・舌革・中敷き
        const L = (i: number) => ring(i, (LO / K) * Math.PI), Q = (i: number) => ring(i, (HI / K) * Math.PI), front: THREE.Vector3[] = [], back: THREE.Vector3[] = [];
        for (let k = LO; k <= HI; k++) { front.push(ring(6, (k / K) * Math.PI)); back.push(ring(11, (k / K) * Math.PI)); }
        dye(g, [0.09, 0.042, 0.022], () => tube(g, [...front, ...[7, 8, 9, 10].map(Q), ...back.reverse(), ...[10, 9, 8, 7].map(L)], 0.0016, 6, M.HIDE, { closed: true }));
        dye(g, [0.13, 0.062, 0.032], () => drape(g, (a, t) => v(cx + (a - 0.5) * 0.034, 0.070 + 0.036 * t + 0.004 * Math.sin(a * Math.PI), 0.032 - 0.034 * t), 6, 5, M.HIDE, v(0, 1, 1), { both: true, size: [0.034, 0.05] }));
        dye(g, [0.13, 0.095, 0.062], () => drape(g, (a, t) => v(cx + (a - 0.5) * 0.058, 0.026, -0.108 + 0.17 * t), 2, 2, M.HIDE, v(0, 1, 0), { size: [0.058, 0.17] }));
        // 靴紐
        for (let i = 0; i < 4; i++) { const z = 0.056 - i * 0.0135, y = 0.0585 + i * 0.0072; dye(g, BLACK, () => { tube(g, flow([[cx - 0.0145, y - 0.003, z + 0.003], [cx, y + 0.0025, z], [cx + 0.0145, y - 0.003, z - 0.003]], 8), 0.0013, 5, M.CLOTH); tube(g, flow([[cx + 0.0145, y - 0.003, z + 0.003], [cx, y + 0.003, z], [cx - 0.0145, y - 0.003, z - 0.003]], 8), 0.0013, 5, M.CLOTH); }); }
        for (const k of [-1, 1]) rope(g, [[cx, 0.084, 0.012], [cx + k * 0.013, 0.09, 0.018], [cx + k * 0.022, 0.081, 0.026], [cx + k * 0.012, 0.081, 0.019], [cx, 0.084, 0.013]], 0.0012, M.CLOTH, BLACK, 16, 5);
        // 底と踵
        const sole = Array.from({ length: 56 }, (_, i) => { const a = (i / 56) * TAU, z = 0.018 + Math.cos(a) * 0.137, t = (z + 0.119) / 0.274, w = 0.0445 * (0.72 + 0.34 * Math.sin(Math.min(1, t * 1.05) * Math.PI * 0.72 - 0.35)); return [cx - s * 0.006 * Math.max(0, t - 0.6) * 2 + Math.sign(Math.sin(a)) * Math.pow(Math.abs(Math.sin(a)), 0.72) * w, z] as P2; });
        dye(g, [0.045, 0.028, 0.018], () => { loft(g, plan(), sole, [[-0.003, 0.0065], [0, 0.0075], [0.0005, 0.013], [-0.0035, 0.0155]], M.HIDE, { capA: true, capB: true }); });
        dye(g, BLACK, () => { loft(g, plan(), sole.filter(([, z]) => z < -0.045), [[-0.003, 0], [-0.002, 0.001], [-0.001, 0.012], [-0.001, 0.0225]], M.MATTE, { capA: true }); });
        slab(g, at(cx, 0.0035, 0.095), 0.055, 0.0068, 0.06, 0.002, M.DARKWOOD);
      }
    } },
  { id: 'hat', name: '帽子', foot: 0.17, h: 0.13, far: 1, perch: true,
    build(g) {
      const felt: C = [0.075, 0.062, 0.052], K = 48, T = 12;
      // つば: 前後が下がり、左右が反る
      const brim = (a: number, t: number) => { const r = 0.088 + 0.078 * t; return v(Math.cos(a) * r * 0.94, 0.012 + 0.020 * t * t * Math.pow(Math.cos(a), 2) - 0.007 * t * t * Math.pow(Math.sin(a), 2), Math.sin(a) * r * 1.08); };
      dye(g, felt, () => {
        for (const up of [1, -1]) drape(g, (s, t) => brim(s * TAU, t).add(v(0, up * 0.0012, 0)), K, 5, M.CLOTH, v(0, up, 0), { size: [0.8, 0.08] });
        // 山: 中央を折りこみ、前をつまむ
        const crown = (a: number, t: number) => { const f = t < 0.62 ? t / 0.62 : 1, top = t < 0.62 ? 0 : (t - 0.62) / 0.38, r = (0.089 - 0.010 * f) * (1 - top * top * 0.999), x = Math.cos(a) * r * 0.94, z = Math.sin(a) * r * 1.1, pinch = Math.max(0, z / 0.1) * f; return v(x * (1 - 0.24 * pinch * pinch), 0.012 + 0.098 * Math.pow(f, 0.9) + 0.018 * Math.sin(top * Math.PI * 0.5) - 0.030 * top * Math.exp(-Math.pow(x / 0.026, 2)), z); };
        soft(g, 70, () => { for (let i = 0; i < K; i++) for (let j = 0; j < T; j++) { const a = (i / K) * TAU, b = ((i + 1) / K) * TAU, t0 = j / T, t1 = (j + 1) / T, q = [crown(a, t0), crown(b, t0), crown(b, t1), crown(a, t1)], u: P2[] = [[a * 0.09, t0 * 0.2], [b * 0.09, t0 * 0.2], [b * 0.09, t1 * 0.2], [a * 0.09, t1 * 0.2]], n = v(Math.cos((a + b) / 2), t0 > 0.55 ? 3 : 0.1, Math.sin((a + b) / 2)); g.tri(q[0], q[1], q[2], n, u[0], u[1], u[2], M.CLOTH); g.tri(q[0], q[2], q[3], n, u[0], u[2], u[3], M.CLOTH); } });
      });
      dye(g, [0.03, 0.022, 0.02], () => {
        const P = (a: number, y: number, o: number) => v(Math.cos(a) * (0.0905 - y * 0.12 + o) * 0.94, 0.012 + y, Math.sin(a) * (0.0905 - y * 0.12 + o) * 1.09);
        soft(g, 60, () => { for (let i = 0; i < K; i++) { const a = (i / K) * TAU, b = ((i + 1) / K) * TAU; g.quad(P(a, 0.001, 0.0008), P(b, 0.001, 0.0008), P(b, 0.029, 0.0008), P(a, 0.029, 0.0008), v(Math.cos((a + b) / 2), 0, Math.sin((a + b) / 2)), M.CLOTH); } });
        for (const [y, h] of [[0.015, 0.02]]) for (const k of [-1, 1]) slab(g, at(0.0868, 0.012 + y, k * 0.013).multiply(turnX(k * 0.12)), 0.006, h, 0.022, 0.002, M.CLOTH);
        slab(g, at(0.0885, 0.027, 0), 0.007, 0.022, 0.007, 0.002, M.CLOTH);
        hoop(g, at(0, 0.0415, 0).multiply(turnX(Math.PI / 2)).multiply(new THREE.Matrix4().makeScale(0.94, 1.09, 1)), 0.0878, 0.0009, 48, 5, M.CLOTH);
      });
    } },
  { id: 'trunk', name: '旅行鞄', foot: 0.34, solid: 0.24, h: 0.2, far: 2,
    build(g) {
      const round: P2[] = [];
      for (const [x, z, a0] of [[0.28, 0.17, 0], [-0.28, 0.17, 1], [-0.28, -0.17, 2], [0.28, -0.17, 3]]) for (let i = 0; i <= 4; i++) { const a = (a0 + i / 4) * (Math.PI / 2); round.push([x + Math.cos(a) * 0.03, z + Math.sin(a) * 0.03]); }
      dye(g, LEATHER, () => {
        loft(g, plan(), round, [[-0.012, 0.0], [-0.004, 0.002], [0, 0.01], [0, 0.122], [-0.0025, 0.1245]], M.HIDE, { capA: true, fine: 0.2 });
        loft(g, plan(), round, [[-0.0025, 0.1265], [0, 0.129], [0, 0.188], [-0.004, 0.196], [-0.012, 0.2]], M.HIDE, { capB: true, fine: 0.2 });
      });
      dye(g, [0.012, 0.009, 0.007], () => loft(g, plan(), round, [[-0.004, 0.123], [-0.004, 0.128]], M.MATTE));
      const strap: C = [0.085, 0.040, 0.021];
      for (const x of [-0.17, 0.17]) {
        dye(g, strap, () => { const w = 0.0175; loft(g, new THREE.Matrix4().set(0, 0, 1, x, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 1), [[-0.2, 0.004], [-0.2, 0.19], [-0.19, 0.2], [0.19, 0.2], [0.2, 0.19], [0.2, 0.004]], [[0, -w], [0.003, -w], [0.0042, -w + 0.0015], [0.0042, w - 0.0015], [0.003, w], [0, w]], M.HIDE, { open: true }); });
        // 尾錠
        loft(g, at(x, 0.105, 0.2045), rect(-0.017, -0.013, 0.017, 0.013), [[0.0055, 0], [0.0055, 0.003], [0.004, 0.0048], [0.0012, 0.0048], [0, 0.003], [0, 0]], M.BRASS);
        tube(g, [v(x, 0.092, 0.2095), v(x, 0.119, 0.2105)], 0.0018, 6, M.BRASS);
        dye(g, strap, () => slab(g, at(x, 0.066, 0.2065), 0.031, 0.05, 0.004, 0.0015, M.HIDE));
        for (const y of [0.052, 0.066, 0.08]) pebble(g, at(x, y, 0.2087), 0.0018, 0.0018, 0.0006, M.BRASS, 8, 5);
      }
      // 錠前と、革を巻いた持ち手
      loft(g, at(0, 0.128, 0.2), [[-0.026, -0.024], [0.026, -0.024], [0.026, 0.016], [0.014, 0.024], [-0.014, 0.024], [-0.026, 0.016]], [[0, 0], [0, 0.0028], [-0.002, 0.0045], [-0.006, 0.0045]], M.BRASS, { capB: true });
      dye(g, BLACK, () => slab(g, at(0, 0.118, 0.2048), 0.0028, 0.009, 0.001, 0.0003, M.MATTE));
      dye(g, strap, () => tube(g, flow([[-0.075, 0.098, 0.205], [-0.068, 0.094, 0.225], [-0.045, 0.085, 0.236], [0.045, 0.085, 0.236], [0.068, 0.094, 0.225], [0.075, 0.098, 0.205]], 30), (t) => 0.0055 + 0.004 * Math.pow(Math.sin(t * Math.PI), 0.6), 10, M.HIDE));
      for (const s of [-1, 1]) { hoop(g, at(s * 0.075, 0.098, 0.206), 0.0085, 0.002, 18, 6, M.BRASS); }
      // 八隅の角金
      for (const x of [-1, 1]) for (const z of [-1, 1]) for (const y of [0, 1]) { pebble(g, at(x * 0.291, y ? 0.181 : 0.019, z * 0.181), 0.0225, 0.0215, 0.0225, M.BRASS, 16, 10); }
    } },
  { id: 'crate', name: '木箱', foot: 0.24, solid: 0.21, h: 0.34, far: 2,
    build(g) {
      const nail = (F: THREE.Matrix4) => dye(g, IRON, () => screw(g, F, 0.0036, M.METAL));
      dye(g, [0.02, 0.014, 0.01], () => { for (const s of [-1, 1]) { g.quad(v(-0.18, 0.01, s * 0.155), v(0.18, 0.01, s * 0.155), v(0.18, 0.33, s * 0.155), v(-0.18, 0.33, s * 0.155), v(0, 0, s), M.MATTE); g.quad(v(s * 0.18, 0.01, -0.155), v(s * 0.18, 0.01, 0.155), v(s * 0.18, 0.33, 0.155), v(s * 0.18, 0.33, -0.155), v(s, 0, 0), M.MATTE); } });
      for (const s of [-1, 1]) {
        for (let i = 0; i < 4; i++) { const y = 0.044 + i * 0.0835, k = 0.0008 * ((i * 7) % 3); slab(g, at(0, y, s * (0.165 + k)), 0.394, 0.078, 0.013, 0.0025, M.WOOD); slab(g, at(s * (0.19 + k), y, 0), 0.013, 0.078, 0.316, 0.0025, M.WOOD); for (const x of [-0.176, 0.176]) for (const d of [-0.018, 0.018]) nail(facing(new THREE.Matrix4().makeScale(1, 1, s), x + d * 0.25, y + d, 0.1812)); }
        for (const x of [-0.176, 0.176]) slab(g, at(x, 0.17, s * 0.1765), 0.042, 0.334, 0.011, 0.0025, M.WOOD);
        // 側の持ち手の桟
        slab(g, at(s * 0.2025, 0.236, 0), 0.014, 0.03, 0.2, 0.004, M.WOOD);
      }
      for (let i = 0; i < 4; i++) { const z = -0.1245 + i * 0.083; slab(g, at(0, 0.3345, z), 0.4, 0.013, 0.079, 0.0025, M.WOOD); for (const x of [-0.18, 0.18]) for (const d of [-0.02, 0.02]) nail(at(x, 0.341, z + d)); }
    } },
  { id: 'bucket', name: '手桶', foot: 0.16, solid: 0.12, h: 0.24, far: 1,
    build(g) {
      // 樽板 16 枚と、2 本の鉄の箍（たが）
      const N = 16, rO = (y: number) => 0.108 + y * 0.115;
      for (let i = 0; i < N; i++) {
        const a = ((i + 0.5) / N) * TAU, w = Math.tan(Math.PI / N), y1 = 0.24 + 0.0025 * Math.sin(i * 5.3), F = turnY(-a), [ou, ow] = g.shift();
        const p = (y: number, s: number, o: number) => v(rO(y) * Math.cos(Math.PI / N) + o, y, s * (rO(y) * w - 0.0006 - (o > 0 ? 0.0018 : 0))).applyMatrix4(F), q = (P: THREE.Vector3[], n: THREE.Vector3, u: P2[]) => { g.tri(P[0], P[1], P[2], n, u[0], u[1], u[2], M.WOOD); g.tri(P[0], P[2], P[3], n, u[0], u[2], u[3], M.WOOD); };
        const U: P2[] = [[ou, ow], [ou + 0.04, ow], [ou + 0.045, ow + 0.24], [ou, ow + 0.24]], nn = v(1, -0.1, 0).applyMatrix4(F);
        soft(g, 55, () => { q([p(0, -1, 0.0015), p(0, 1, 0.0015), p(y1, 1, 0.0015), p(y1, -1, 0.0015)], nn, U); for (const s of [-1, 1]) q([p(0, s, 0.0015), p(0, s, 0), p(y1, s, 0), p(y1, s, 0.0015)], v(1, 0, s * 1.2).applyMatrix4(F), U); });
        q([p(0.02, -1, -0.012), p(0.02, 1, -0.012), p(y1, 1, -0.012), p(y1, -1, -0.012)], nn.clone().negate(), U);
        q([p(y1, -1, 0.0015), p(y1, 1, 0.0015), p(y1, 1, -0.012), p(y1, -1, -0.012)], v(0, 1, 0), [[ou, ow], [ou + 0.04, ow], [ou + 0.04, ow + 0.013], [ou, ow + 0.013]]);
      }
      dye(g, IRON, () => { for (const y of [0.045, 0.185]) turned(g, at(0, 0, 0), [[rO(y - 0.011) + 0.001, y - 0.011], [rO(y - 0.011) + 0.0035, y - 0.010], [rO(y + 0.011) + 0.0035, y + 0.010], [rO(y + 0.011) + 0.001, y + 0.011]], 48, M.METAL);
        for (const s of [-1, 1]) { pebble(g, at(s * 0.141, 0.212, 0), 0.006, 0.012, 0.012, M.METAL, 12, 7); }
        tube(g, Array.from({ length: 31 }, (_, i) => { const a = (i / 30) * Math.PI; return v(Math.cos(a) * 0.144, 0.214 + Math.sin(a) * 0.066, Math.sin(a) * 0.105); }), 0.0036, 8, M.METAL); });
      tube(g, Array.from({ length: 11 }, (_, i) => { const a = Math.PI * (0.40 + 0.2 * (i / 10)); return v(Math.cos(a) * 0.144, 0.214 + Math.sin(a) * 0.066, Math.sin(a) * 0.105); }), (t) => 0.0085 + 0.0022 * Math.sin(t * Math.PI), 12, M.WOOD);
      spun(g, [0.010, 0.013, 0.014], M.GLOSS, 32, [[rO(0.17) - 0.011, 0.17], [0.08, 0.1692], [0, 0.169]]);
    } },
  { id: 'hourglass', name: '砂時計', foot: 0.08, h: 0.2, far: 0, perch: true,
    build(g) {
      const cap: P2[] = [[0, 0], [0.05, 0], [0.055, 0.0025], [0.056, 0.006], [0.0535, 0.0085], [0.05, 0.0095], [0.047, 0.0135], [0.043, 0.0145], [0, 0.0145]];
      turned(g, at(0, 0, 0), cap, 32, M.WOOD); turned(g, at(0, 0.2, 0).multiply(new THREE.Matrix4().makeScale(1, -1, 1)), cap, 32, M.WOOD);
      for (let i = 0; i < 4; i++) { const a = (i / 4 + 0.125) * TAU; turned(g, at(Math.cos(a) * 0.0455, 0.009, Math.sin(a) * 0.0455), [[0.0048, 0], [0.0052, 0.004], [0.0032, 0.009], [0.0026, 0.03], [0.0036, 0.056], [0.0052, 0.074], [0.0034, 0.083], [0.0058, 0.091], [0.0034, 0.099], [0.0052, 0.108], [0.0036, 0.126], [0.0026, 0.152], [0.0032, 0.173], [0.0052, 0.178], [0.0048, 0.182]], 12, M.WOOD); }
      const glass = curve([[0.0205, 0.0145], [0.031, 0.024], [0.0355, 0.042], [0.0315, 0.064], [0.0165, 0.086], [0.0042, 0.0975], [0.0034, 0.1], [0.0042, 0.1025], [0.0165, 0.114], [0.0315, 0.136], [0.0355, 0.158], [0.031, 0.176], [0.0205, 0.1855]], 3);
      // 砂の入った所は砂の色、上の空いた所は暗い硝子
      spun(g, [0.52, 0.40, 0.22], M.GLOSS, 28, glass.filter(([, y]) => y <= 0.0655));
      spun(g, [0.17, 0.175, 0.15], M.GLOSS, 28, glass.filter(([, y]) => y >= 0.063 && y <= 0.103));
      spun(g, [0.52, 0.40, 0.22], M.GLOSS, 28, glass.filter(([, y]) => y >= 0.1 && y <= 0.1405));
      spun(g, [0.17, 0.175, 0.15], M.GLOSS, 28, glass.filter(([, y]) => y >= 0.136));
      turned(g, at(0, 0.1, 0), [[0.0046, -0.0045], [0.0062, -0.003], [0.0066, 0], [0.0062, 0.003], [0.0046, 0.0045]], 18, M.BRASS);
    } },
  { id: 'bell', name: '手鈴', foot: 0.06, h: 0.15, far: 0, perch: true,
    build(g) {
      turned(g, at(0, 0, 0), curve([[0.040, 0.004], [0.0425, 0.0015], [0.0455, 0.0005], [0.0475, 0.0022], [0.0462, 0.0055], [0.0405, 0.0125], [0.035, 0.0245], [0.0315, 0.04], [0.0285, 0.054], [0.0215, 0.0645], [0.0115, 0.0695], [0.0068, 0.0725]], 3), 36, M.BRASS);
      for (const [r, y] of [[0.0385, 0.0165], [0.0372, 0.0195], [0.0298, 0.0495]]) hoop(g, at(0, y, 0).multiply(turnX(Math.PI / 2)), r, 0.0009, 36, 5, M.BRASS);
      turned(g, at(0, 0.0715, 0), [[0.0068, 0], [0.0088, 0.002], [0.0088, 0.0045], [0.006, 0.0065]], 18, M.BRASS);
      turned(g, at(0, 0.0775, 0), curve([[0.0058, 0], [0.0085, 0.004], [0.0062, 0.009], [0.0074, 0.022], [0.0108, 0.038], [0.0098, 0.05], [0.0062, 0.0555], [0.009, 0.061], [0.0088, 0.068], [0.004, 0.0732], [0, 0.0738]], 3), 20, M.DARKWOOD);
    } },
  { id: 'clock', name: '針のない時計', foot: 0.15, h: 0.34, far: 1, perch: false,
    build(g) {
      const B = (x: number, z: number) => rect(-x, -z, x, z);
      loft(g, plan(), B(0.125, 0.062), [[0.012, 0.008], [0.013, 0.012], [0.012, 0.026], [0.006, 0.031], [0.004, 0.039], [-0.002, 0.043], [-0.01, 0.045]], M.DARKWOOD, { capA: true, capB: true });
      for (const x of [-1, 1]) for (const z of [-1, 1]) turned(g, at(x * 0.118, 0, z * 0.055), [[0, 0], [0.008, 0.0005], [0.011, 0.005], [0.008, 0.0095]], 14, M.BRASS);
      // 胴: 上が半円の、暖炉の上の時計
      const arch: P2[] = [[0.112, 0.043]]; for (let i = 0; i <= 28; i++) { const a = (i / 28) * Math.PI; arch.push([Math.cos(a) * 0.112, 0.215 + Math.sin(a) * 0.112]); } arch.push([-0.112, 0.043]);
      loft(g, at(0, 0, 0), arch, [[-0.004, -0.055], [0, -0.052], [0, 0.046], [0.005, 0.0475], [0.007, 0.052], [0.004, 0.056], [-0.004, 0.0575], [-0.008, 0.054]], M.WOOD, { capA: true, capB: true, deg: 40 });
      loft(g, at(0, 0, 0), arch, [[-0.016, 0.0542], [-0.0175, 0.0558], [-0.0195, 0.0542]], M.BRASS, { deg: 40 });
      // 文字盤・硝子の縁
      const F = at(0, 0.2, 0.054), Z = facing(F, 0, 0, 0);
      turned(g, Z, [[0.0935, 0], [0.0935, 0.005], [0.091, 0.0095], [0.0865, 0.011], [0.083, 0.009], [0.0815, 0.004]], 48, M.BRASS);
      dye(g, [0.55, 0.50, 0.40], () => turned(g, Z, [[0.0818, 0.0032], [0.06, 0.0038], [0, 0.004]], 48, M.GLOSS));
      const ink = (a: number, r: number, w: number, h: number, dx = 0) => dye(g, BLACK, () => slab(g, F.clone().multiply(turnZ(-a)).multiply(at(dx, r, 0.0041)), w, h, 0.0009, 0.0002, M.MATTE));
      for (let i = 0; i < 60; i++) ink((i / 60) * TAU, 0.0765, i % 5 ? 0.0006 : 0.0016, i % 5 ? 0.0032 : 0.0048);
      // ローマ数字
      ['XII', 'I', 'II', 'III', 'IIII', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI'].forEach((s, i) => {
        const a = (i / 12) * TAU, W: Record<string, number> = { I: 0.0036, V: 0.0085, X: 0.0085 }, full = [...s].reduce((q, c) => q + W[c], 0); let x = -full / 2;
        for (const c of s) { const m = x + W[c] / 2, bar = (dx: number, tilt: number, w: number) => dye(g, BLACK, () => slab(g, F.clone().multiply(turnZ(-a)).multiply(at(m + dx, 0.0625, 0.0041)).multiply(turnZ(tilt)), w, 0.0145, 0.0009, 0.0002, M.MATTE)); if (c === 'I') bar(0, 0, 0.0017); else if (c === 'V') { bar(-0.0017, 0.23, 0.0019); bar(0.0017, -0.23, 0.0008); } else { bar(0, 0.42, 0.0019); bar(0, -0.42, 0.0008); } x += W[c]; }
      });
      hoop(g, F.clone().multiply(at(0, 0, 0.0043)), 0.0525, 0.0004, 48, 4, M.BRASS);
      turned(g, Z, [[0.0045, 0.004], [0.004, 0.006], [0.002, 0.007], [0, 0.0072]], 14, M.BRASS); // 針を留める芯だけが残っている
      for (const x of [-0.022, 0.022]) { turned(g, facing(F, x, -0.032, 0.0035), [[0.0036, 0], [0.0036, 0.0012], [0.0022, 0.0018], [0.0018, 0.0006], [0, 0.0006]], 14, M.BRASS); }
    } },
  { id: 'umbrella', name: '畳んだ傘', foot: 0.1, h: 0.9, far: 1,
    build(g) {
      turned(g, at(0, 0, 0), [[0, 0], [0.0032, 0.002], [0.0042, 0.012], [0.0042, 0.06], [0.0062, 0.063], [0.0065, 0.072], [0.0045, 0.076]], 12, M.BRASS);
      // 巻いた布: 8 本の骨のあいだの襞が、ねじれて巻きつく
      const K = 64, N = 26, R = (t: number) => 0.0065 + 0.030 * Math.pow(t, 0.75) * (1 - 0.30 * Math.pow(t, 5)), f = (s: number, t: number) => { const a = s * TAU, w = ((s * 8 + t * 0.9) % 1), r = R(t) * (0.78 + 0.26 * Math.pow(w, 1.6)); return v(Math.cos(a) * r, 0.075 + 0.60 * t, Math.sin(a) * r); };
      dye(g, [0.045, 0.043, 0.05], () => soft(g, 42, () => { for (let i = 0; i < K; i++) for (let j = 0; j < N; j++) { const a = i / K, b = (i + 1) / K, t0 = j / N, t1 = (j + 1) / N, q = [f(a, t0), f(b - 1e-6, t0), f(b - 1e-6, t1), f(a, t1)], n = v(Math.cos((a + b) * Math.PI), 0, Math.sin((a + b) * Math.PI)), u: P2[] = [[a * 0.2, t0 * 0.6], [b * 0.2, t0 * 0.6], [b * 0.2, t1 * 0.6], [a * 0.2, t1 * 0.6]]; g.tri(q[0], q[1], q[2], n, u[0], u[1], u[2], M.CLOTH); g.tri(q[0], q[2], q[3], n, u[0], u[2], u[3], M.CLOTH); } }));
      dye(g, [0.045, 0.043, 0.05], () => turned(g, at(0, 0.655, 0), [[0.028, 0], [0.029, 0.012], [0.018, 0.022], [0.0072, 0.026]], 24, M.CLOTH));
      dye(g, [0.03, 0.028, 0.034], () => { hoop(g, at(0, 0.44, 0).multiply(turnX(Math.PI / 2)).multiply(turnY(0.08)), 0.0335, 0.0026, 40, 6, M.CLOTH); }); pebble(g, at(0.036, 0.441, 0), 0.0032, 0.005, 0.005, M.BRASS, 12, 7);
      for (let i = 0; i < 8; i++) { const a = (i / 8) * TAU + 0.1; tube(g, [v(Math.cos(a) * 0.026, 0.660, Math.sin(a) * 0.026), v(Math.cos(a) * 0.0285, 0.678, Math.sin(a) * 0.0285)], (t) => 0.0014 + 0.0009 * t, 6, M.BRASS); }
      turned(g, at(0, 0.678, 0), [[0.0062, 0], [0.0062, 0.09]], 12, M.WOOD);
      turned(g, at(0, 0.765, 0), [[0.0072, 0], [0.0092, 0.002], [0.0092, 0.018], [0.0078, 0.021]], 14, M.BRASS);
      tube(g, flow([[0, 0.784, 0], [0, 0.835, 0], [0.003, 0.868, 0], [0.018, 0.8905, 0], [0.041, 0.891, 0], [0.057, 0.873, 0], [0.0605, 0.846, 0]], 40), (t) => 0.0084 + 0.0012 * Math.sin(t * Math.PI) + (t > 0.97 ? -0.002 : 0), 14, M.WOOD);
    } },
  { id: 'globe', name: '地図のない地球儀', foot: 0.2, solid: 0.16, h: 0.5, far: 1,
    build(g) {
      turned(g, at(0, 0, 0), curve([[0, 0], [0.128, 0], [0.128, 0], [0.133, 0.004], [0.131, 0.011], [0.12, 0.015], [0.12, 0.015], [0.117, 0.021], [0.098, 0.03], [0.062, 0.038], [0.036, 0.047], [0.022, 0.062], [0.0165, 0.078], [0.0255, 0.09], [0.0275, 0.099], [0.021, 0.109], [0.0135, 0.115], [0.0155, 0.124], [0.0205, 0.129], [0.0205, 0.135], [0.010, 0.139], [0, 0.14]], 2), 32, M.WOOD);
      const T = at(0, 0.32, 0).multiply(turnZ(-0.41));
      dye(g, [0.40, 0.345, 0.235], () => pebble(g, T, 0.15, 0.15, 0.15, M.GLOSS, 48, 30));
      // 経線と緯線だけが引かれている
      dye(g, [0.10, 0.065, 0.035], () => { for (let i = 0; i < 6; i++) hoop(g, T.clone().multiply(turnY((i / 6) * Math.PI)), 0.1501, 0.00055, 64, 4, M.MATTE); for (const l of [-0.7, -0.35, 0, 0.35, 0.7]) hoop(g, T.clone().multiply(at(0, Math.sin(l) * 0.15, 0)).multiply(turnX(Math.PI / 2)), Math.cos(l) * 0.1502, l ? 0.0005 : 0.0009, 64, 4, M.MATTE); });
      // 目盛りを刻んだ子午環
      const ring: P2[] = Array.from({ length: 37 }, (_, i) => { const a = -Math.PI / 2 - 0.41 + (i / 36) * Math.PI; return [Math.cos(a) * 0.1585, Math.sin(a) * 0.1585] as P2; });
      loft(g, at(0, 0.32, 0), ring, [[0, 0.0035], [0, -0.0035], [0.012, -0.0035], [0.0135, -0.002], [0.0135, 0.002], [0.012, 0.0035], [0, 0.0035]], M.BRASS, { open: true, deg: 25, sign: 1 });
      dye(g, BLACK, () => { for (let i = 1; i < 36; i++) { const a = -Math.PI / 2 - 0.41 + (i / 36) * Math.PI, l = i % 3 ? 0.003 : 0.006; slab(g, at(Math.cos(a) * 0.1655, 0.32 + Math.sin(a) * 0.1655, 0.0036).multiply(turnZ(a)), l, 0.0006, 0.0005, 0.0001, M.MATTE); } });
      for (const s of [-1, 1]) turned(g, T.clone().multiply(at(0, s * 0.149, 0)).multiply(new THREE.Matrix4().makeScale(1, s, 1)), [[0.0085, 0], [0.0085, 0.003], [0.004, 0.0045], [0.004, 0.024], [0.0065, 0.026], [0.006, 0.031], [0, 0.034]], 14, M.BRASS);
      turned(g, at(0, 0.134, 0), [[0.0075, 0], [0.0075, 0.012], [0.011, 0.015], [0.011, 0.024], [0.007, 0.028]], 16, M.BRASS);
    } },
  { id: 'cage', name: '空の鳥籠', foot: 0.2, solid: 0.16, h: 0.5, far: 1,
    build(g) {
      turned(g, at(0, 0, 0), [[0, 0.004], [0.15, 0.004], [0.158, 0.006], [0.1625, 0.012], [0.16, 0.02], [0.155, 0.024], [0.1555, 0.036], [0.1585, 0.04], [0.1555, 0.044], [0.151, 0.043], [0.15, 0.02], [0, 0.018]], 40, M.BRASS);
      for (let i = 0; i < 3; i++) { const a = (i / 3) * TAU; pebble(g, at(Math.cos(a) * 0.13, 0.005, Math.sin(a) * 0.13), 0.011, 0.006, 0.011, M.BRASS, 12, 7); }
      const N = 26, dome = (a: number, y: number, r: number) => v(Math.cos(a) * r, y, Math.sin(a) * r);
      for (let i = 0; i < N; i++) { const a = (i / N) * TAU; if (i === 0) continue; tube(g, [dome(a, 0.04, 0.151), dome(a, 0.3, 0.151), ...[0.2, 0.4, 0.6, 0.8, 0.97].map((t) => dome(a, 0.3 + 0.158 * Math.sin((t * Math.PI) / 2), 0.151 * Math.cos((t * Math.PI) / 2)))], 0.0014, 5, M.BRASS); }
      for (const [y, r] of [[0.17, 0.1515], [0.3, 0.1515], [0.4117, 0.1068]]) hoop(g, at(0, y, 0).multiply(turnX(Math.PI / 2)), r, 0.0023, 52, 6, M.BRASS);
      // 開いたままの小さな戸
      const D = at(0.152, 0, 0.032).multiply(turnY(-0.95));
      for (const y of [0.075, 0.165]) tube(g, [v(0, y, 0).applyMatrix4(D), v(0, y, -0.062).applyMatrix4(D)], 0.0018, 6, M.BRASS); for (let i = 0; i < 5; i++) tube(g, [v(0, 0.075, -i * 0.0155).applyMatrix4(D), v(0, 0.165, -i * 0.0155).applyMatrix4(D)], 0.0014, 5, M.BRASS);
      turned(g, at(0, 0.452, 0), [[0.017, 0], [0.019, 0.004], [0.012, 0.01], [0.0065, 0.014], [0.0095, 0.02], [0.0065, 0.026], [0, 0.028]], 18, M.BRASS);
      hoop(g, at(0, 0.4955, 0), 0.0165, 0.0024, 26, 8, M.BRASS);
      // ぶらんこの止まり木と、餌入れ
      for (const s of [-1, 1]) tube(g, [v(0, 0.452, 0), v(s * 0.045, 0.235, 0)], 0.0011, 5, M.BRASS);
      turned(g, at(-0.056, 0.235, 0).multiply(turnZ(-Math.PI / 2)), [[0, 0], [0.0045, 0.001], [0.0055, 0.004], [0.0045, 0.008], [0.0045, 0.104], [0.0055, 0.108], [0.0045, 0.111], [0, 0.112]], 12, M.WOOD);
      dye(g, WHITE, () => turned(g, at(-0.112, 0.05, 0.05), curve([[0, 0], [0.016, 0], [0.02, 0.006], [0.0225, 0.022], [0.021, 0.0225], [0.018, 0.008], [0, 0.006]], 2), 20, M.GLOSS));
    } },
  { id: 'phono', name: '蓄音機', foot: 0.28, solid: 0.23, h: 0.7, far: 2,
    build(g) {
      const B = (x: number, z: number) => rect(-x, -z, x, z);
      loft(g, plan(), B(0.18, 0.16), [[0.012, 0.004], [0.014, 0.01], [0.014, 0.024], [0.008, 0.032], [0.003, 0.038], [0, 0.044], [0, 0.146], [0.003, 0.15], [0.009, 0.155], [0.012, 0.163], [0.012, 0.17], [0.008, 0.176], [-0.004, 0.18]], M.WOOD, { capA: true, capB: true });
      for (const s of [-1, 1]) { loft(g, at(0, 0.095, s * 0.16).multiply(new THREE.Matrix4().makeScale(1, 1, s)), rect(-0.15, -0.037, 0.15, 0.037), [[0.004, 0], [0.003, 0.004], [-0.001, 0.005], [-0.004, 0.0015], [-0.012, 0.0015], [-0.022, 0.0045], [-0.024, 0.0045]], M.WOOD, { capB: true }); for (const z of [-1, 1]) { turned(g, at(s * 0.18, 0.044, z * 0.16), [[0.0095, 0], [0.0095, 0.008], [0.0065, 0.013], [0.008, 0.05], [0.0065, 0.088], [0.0095, 0.093], [0.0095, 0.102]], 12, M.DARKWOOD); turned(g, at(s * 0.17, 0, z * 0.15), [[0, 0], [0.012, 0.001], [0.0145, 0.005], [0.011, 0.01]], 14, M.BRASS); } }
      // 回転盤・盤・溝
      turned(g, at(0, 0.18, 0), [[0.143, 0], [0.145, 0.003], [0.145, 0.008], [0.143, 0.01], [0, 0.01]], 48, M.BRASS);
      dye(g, [0.018, 0.017, 0.017], () => { const p: P2[] = [[0.138, 0.0102], [0.1385, 0.0118]]; for (let i = 0; i < 22; i++) { const r = 0.134 - i * 0.004; p.push([r + 0.0012, 0.0121], [r, 0.0114], [r - 0.0012, 0.0121]); } p.push([0.044, 0.0121]); turned(g, at(0, 0.18, 0), p, 56, M.GLOSS, 20); });
      dye(g, [0.24, 0.045, 0.03], () => turned(g, at(0, 0.18, 0), [[0.044, 0.0122], [0.043, 0.0126], [0, 0.0126]], 32, M.CLOTH)); turned(g, at(0, 0.192, 0), [[0.0032, 0], [0.003, 0.007], [0, 0.0085]], 10, M.BRASS);
      // クランク
      tube(g, flow([[0.18, 0.1, 0.02], [0.205, 0.1, 0.02], [0.222, 0.098, 0.02], [0.226, 0.08, 0.02], [0.226, 0.045, 0.02]], 18), 0.0048, 9, M.BRASS); turned(g, new THREE.Matrix4().set(0, 1, 0, 0.226, 1, 0, 0, 0.045, 0, 0, 1, 0.02, 0, 0, 0, 1), [[0.0065, 0], [0.0088, 0.004], [0.0072, 0.02], [0.0088, 0.032], [0.005, 0.037], [0, 0.038]], 12, M.DARKWOOD); turned(g, new THREE.Matrix4().set(0, 1, 0, 0.18, 1, 0, 0, 0.1, 0, 0, 1, 0.02, 0, 0, 0, 1), [[0.013, 0], [0.013, 0.002], [0.008, 0.005]], 16, M.BRASS);
      // 腕と響箱
      const neck = flow([[0, 0.18, -0.142], [0, 0.245, -0.148], [0, 0.29, -0.135]], 14);
      turned(g, at(0, 0.18, -0.142), [[0.032, 0], [0.032, 0.004], [0.024, 0.009], [0.0205, 0.02]], 22, M.BRASS); tube(g, neck, (t) => 0.0175 + 0.002 * t, 14, M.BRASS);
      tube(g, flow([[0, 0.224, -0.146], [0.028, 0.236, -0.105], [0.055, 0.236, -0.045], [0.068, 0.222, 0.015]], 24), (t) => 0.0115 - 0.004 * t, 12, M.BRASS);
      turned(g, at(0.069, 0.212, 0.02).multiply(turnZ(Math.PI / 2 - 0.2)), [[0, -0.007], [0.02, -0.007], [0.0225, -0.004], [0.0225, 0.004], [0.02, 0.007], [0.013, 0.0055], [0, 0.0055]], 24, M.BRASS); tube(g, [v(0.067, 0.196, 0.025), v(0.065, 0.1925, 0.029)], 0.0009, 5, M.BRASS);
      // 朝顔形の喇叭: 9 枚の花弁が波打つ
      const axis = flow([[0, 0.29, -0.135], [0, 0.375, -0.112], [0, 0.455, -0.05], [0, 0.51, 0.045], [0, 0.545, 0.155]], 26), n = 72;
      const P = (i: number, k: number, o: number) => { const t = i / 26, d = axis[Math.min(26, i + 1)].clone().sub(axis[Math.max(0, i - 1)]).normalize(), x = v(1, 0, 0), y = d.clone().cross(x).normalize(), a = (k / n) * TAU, lobe = Math.abs(Math.sin(a * 4.5)), r = 0.0185 + 0.030 * t + 0.175 * Math.pow(t, 3.6), w = r * (1 + (0.10 * lobe - 0.03) * Math.pow(t, 3)) + o; return axis[i].clone().addScaledVector(x, Math.cos(a) * w).addScaledVector(y, Math.sin(a) * w).addScaledVector(d, -0.030 * Math.pow(t, 6) * (1 - lobe)); };
      for (const s of [1, -1]) soft(g, 38, () => { for (let i = 0; i < 26; i++) for (let k = 0; k < n; k++) {
        const o = s > 0 ? 0.0008 : -0.0008, q = [P(i, k, o), P(i, k + 1, o), P(i + 1, k + 1, o), P(i + 1, k, o)], c = axis[i], nn = q[0].clone().add(q[1]).multiplyScalar(0.5).sub(c).multiplyScalar(s), u: P2[] = [[k * 0.01, i * 0.02], [k * 0.01 + 0.01, i * 0.02], [k * 0.01 + 0.01, i * 0.02 + 0.02], [k * 0.01, i * 0.02 + 0.02]];
        g.tri(q[0], q[1], q[2], nn, u[0], u[1], u[2], M.BRASS); g.tri(q[0], q[2], q[3], nn, u[0], u[2], u[3], M.BRASS);
      } });
      tube(g, Array.from({ length: n }, (_, k) => P(26, k, 0)), 0.0028, 7, M.BRASS, { closed: true });
    } },
  { id: 'blanket', name: '畳んだ毛布', foot: 0.24, h: 0.1, far: 1,
    build(g) {
      const wool: C[] = [[0.23, 0.18, 0.13], [0.235, 0.185, 0.135], [0.24, 0.19, 0.14]];
      // 三つに折った厚い毛織。前の縁は折り返しで丸く、後ろは重ね目が見える
      for (let i = 0; i < 3; i++) {
        const y0 = 0.001 + i * 0.0335, h = 0.032, w = 0.21 - i * 0.003, d = 0.148 - i * 0.002, wob = (x: number, z: number) => 0.0022 * Math.sin(x * 21 + i * 2.1) * Math.cos(z * 17 + i) + 0.0028 * Math.sin(x * 9 + z * 11 + i * 4);
        const pr: P2[] = []; for (let k = 0; k <= 10; k++) { const a = -Math.PI / 2 + (k / 10) * Math.PI; pr.push([d - h / 2 + (Math.cos(a) * h) / 2, y0 + h / 2 + (Math.sin(a) * h) / 2]); }
        const prof = [[-d, y0], [-d * 0.5, y0], [0, y0], [d * 0.5, y0], ...pr, [d * 0.6, y0 + h], [d * 0.3, y0 + h], [0, y0 + h], [-d * 0.3, y0 + h], [-d * 0.6, y0 + h], [-d + 0.006, y0 + h], [-d, y0 + h - 0.005], [-d, y0]] as P2[];
        const NX = 18, p = (a: number, k: number) => { const x = -w + (2 * w * a) / NX, [z, y] = prof[k], e = Math.min(1, (w - Math.abs(x)) / 0.012); return v(x, y0 + h / 2 + (y - y0 - h / 2) * (0.72 + 0.28 * Math.sqrt(Math.max(0, e))) + (y > y0 + h / 2 ? wob(x, z) : 0), z + 0.003 * Math.sin(x * 14 + i * 3)); };
        const band = (z: number) => (Math.abs(z - 0.02) < 0.05 ? ([0.13, 0.045, 0.035] as C) : wool[i]);
        soft(g, 65, () => { for (let k = 0; k + 1 < prof.length; k++) for (let a = 0; a < NX; a++) { const q = [p(a, k), p(a + 1, k), p(a + 1, k + 1), p(a, k + 1)], n = v(0, prof[k + 1][1] + prof[k][1] - 2 * y0 - h, 0).multiplyScalar(30).add(v(0, 0, prof[k + 1][0] + prof[k][0])); const u = q.map((c) => [c.x, c.z + (c.y - y0) * 0.9] as P2); dye(g, band((prof[k][0] + prof[k + 1][0]) / 2), () => { g.tri(q[0], q[1], q[2], n, u[0], u[1], u[2], M.CLOTH); g.tri(q[0], q[2], q[3], n, u[0], u[2], u[3], M.CLOTH); }); } });
        dye(g, wool[i], () => { for (const e of [0, NX]) for (let k = 0; k + 1 < prof.length; k++) { const c = v(p(e, 0).x, y0 + h / 2, 0); g.tri(c, p(e, k), p(e, k + 1), v(e ? 1 : -1, 0, 0), [c.z, c.y], [p(e, k).z, p(e, k).y], [p(e, k + 1).z, p(e, k + 1).y], M.CLOTH); } });
      }
      // 房
      dye(g, wool[0], () => { for (let i = 0; i < 22; i++) { const z = -0.13 + i * 0.0122, s = i % 2 ? 1 : -1; tube(g, flow([[0.205, 0.012, z], [0.218, 0.006, z + 0.002 * s], [0.232, 0.0022, z + 0.004 * s]], 6), (t) => 0.0021 * (1 - 0.5 * t), 5, M.CLOTH); } });
    } },
  // ── 石・砂・線 ──
  { id: 'ball', name: '石の球', foot: 1, solid: 0.9, h: 2, far: 2, // 半径 1m。大きさは置くときに決める
    build: (g) => dye(g, [0.3, 0.28, 0.25], () => { pebble(g, at(0, 1, 0), 1, 1, 1, M.MATTE, 56, 36); }) },
  { id: 'cube', name: '石の箱', foot: 0.72, solid: 0.6, h: 1, far: 2, build: (g) => { slab(g, at(0, 0.5, 0), 1, 1, 1, 0.028, M.STONE); } },
  { id: 'type', name: '活字', foot: 0.03, h: 0.05, far: 0, perch: true,
    build: (g) => dye(g, [0.62, 0.62, 0.64], () => {
      loft(g, plan(), rect(-0.009, -0.013, 0.009, 0.013), [[-0.0008, 0], [0, 0.0008], [0, 0.009], [-0.0016, 0.0105], [-0.0016, 0.0125], [0, 0.014], [0, 0.0432], [-0.0008, 0.044]], M.METAL, { capA: true, capB: true });
      // 浮き彫りの字面（左右が逆の R）
      const s = (x: number, z: number, w: number, d: number, r = 0) => slab(g, at(x, 0.0455, z).multiply(turnY(r)), w, 0.0034, d, 0.0004, M.METAL);
      s(0.0032, 0, 0.0018, 0.0165); s(0.0036, -0.0078, 0.0042, 0.0012); s(0.0036, 0.0078, 0.0042, 0.0012); s(-0.0028, 0.004, 0.0017, 0.0105, 0.48);
      tube(g, Array.from({ length: 15 }, (_, i) => { const a = -Math.PI / 2 + (i / 14) * Math.PI; return v(0.0026 - Math.cos(a) * 0.0058, 0.0455, -0.0039 + Math.sin(a) * 0.0038); }), 0.0009, 6, M.METAL, { flat: 1.8, up: v(0, 1, 0) });
    }) },
  { id: 'die', name: '白い賽', foot: 0.05, h: 0.05, far: 0, perch: true, // 目のない賽
    build: (g) => dye(g, [0.56, 0.51, 0.42], () => soft(g, 60, () => {
      const K = 7, R = 0.0068, h = 0.025 - R;
      for (let a = 0; a < 3; a++) for (const s of [-1, 1]) {
        const P = (i: number, j: number) => { const f = (k: number) => { const q = [-1, -0.98, -0.88, -0.75, 0.75, 0.88, 0.98, 1][k]; return q * 0.025; }; const p = [0, 0, 0]; p[a] = s * 0.025; p[(a + 1) % 3] = f(i); p[(a + 2) % 3] = f(j); const c = p.map((x) => Math.max(-h, Math.min(h, x))), d = p.map((x, k) => x - c[k]), l = Math.hypot(d[0], d[1], d[2]) || 1; return v(c[0] + (d[0] / l) * R, 0.025 + c[1] + (d[1] / l) * R, c[2] + (d[2] / l) * R); };
        for (let i = 0; i < K; i++) for (let j = 0; j < K; j++) { const q = [P(i, j), P(i + 1, j), P(i + 1, j + 1), P(i, j + 1)], n = q[0].clone().add(q[2]).multiplyScalar(0.5).sub(v(0, 0.025, 0)), u = q.map((p) => [p.x + p.y, p.z + p.y] as P2); g.tri(q[0], q[1], q[2], n, u[0], u[1], u[2], M.GLOSS); g.tri(q[0], q[2], q[3], n, u[0], u[2], u[3], M.GLOSS); }
      }
    })) },
  { id: 'mound', name: '積もった山', foot: 1, h: 1, far: 2, // 半径・高さ 1m。砂・灰・雪・塩など、色は置くときに決める
    build: (g) => dye(g, [0.4, 0.36, 0.28], () => soft(g, 75, () => {
      const K = 56, N = 20, P = (i: number, j: number) => { const a = (i / K) * TAU, t = j / N, r = 1 - t, y = Math.pow(Math.sin((t * Math.PI) / 2), 1.6), k = Math.sin(Math.min(1, r * 1.3) * Math.PI); // 崩れて流れた筋と、裾のうねり
        const e = 1 + 0.055 * Math.sin(a * 3 + 1) * r + 0.03 * Math.sin(a * 7 + 2.2) * r; return v(Math.cos(a) * r * e, Math.max(0, y + k * (0.022 * Math.sin(a * 5 + t * 3) + 0.012 * Math.sin(a * 13 + 1.3 + t * 5) + 0.006 * Math.sin(a * 29 + t * 11))), Math.sin(a) * r * e); };
      for (let j = 0; j < N; j++) for (let i = 0; i < K; i++) { const q = [P(i, j), P(i + 1, j), P(i + 1, j + 1), P(i, j + 1)], u = q.map((p) => [p.x, p.z] as P2), n = v(q[0].x, 1, q[0].z); g.tri(q[0], q[1], q[2], n, u[0], u[1], u[2], M.MATTE); g.tri(q[0], q[2], q[3], n, u[0], u[2], u[3], M.MATTE); }
    })) },
  { id: 'rope', name: '綱', foot: 0.05, h: 0, far: 2, // 原点から下へ 1m。長さは置くときに伸ばす
    build: (g) => dye(g, [0.25, 0.185, 0.105], () => { for (let k = 0; k < 3; k++) tube(g, Array.from({ length: 97 }, (_, i) => { const a = (i / 96) * TAU * 12 + (k * TAU) / 3; return v(Math.cos(a) * 0.0062, -i / 96, Math.sin(a) * 0.0062); }), 0.0070, 6, M.CLOTH); }) },
  { id: 'stroke', name: '線', foot: 0, h: 0, flat: true, far: 1, // 1m 四方の板。長さと太さは置くときに決める
    build: (g) => { g.curBook = [0.55, 0.53, 0.48]; flat(g, [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]], 0.0035); } },
  { id: 'dot', name: '点', foot: 0, h: 0, flat: true, far: 1,
    build: (g) => { g.curBook = [0.55, 0.53, 0.48]; flat(g, Array.from({ length: 36 }, (_, i) => [Math.cos((i / 36) * TAU) * 0.5, Math.sin((i / 36) * TAU) * 0.5] as P2), 0.0035); } },
  { id: 'print', name: '足跡', foot: 0, h: 0, flat: true, far: 0,
    build(g) {
      // 靴底の形: 踏みつけ・土踏まずの切れ目・踵の横筋
      g.curBook = [0.03, 0.028, 0.026];
      const bar = (z0: number, z1: number, w: (z: number) => number, o: number) => { const n = 5, z = (i: number) => z0 + ((z1 - z0) * i) / n, k = (i: number) => (i === 0 || i === n ? 0.0016 : 0); flat(g, [...Array.from({ length: n + 1 }, (_, i) => [w(z(i)) - k(i) - o, z(i)] as P2), ...Array.from({ length: n + 1 }, (_, i) => [-w(z(n - i)) + k(n - i) - o, z(n - i)] as P2)], 0.003); };
      const sole = (z: number) => { const t = (z + 0.02) / 0.16; return 0.045 * Math.pow(Math.max(0, Math.sin(Math.min(1, Math.max(0, t * 0.88 + 0.12)) * Math.PI)), 0.55); };
      for (let i = 0; i < 9; i++) { const z0 = -0.018 + i * 0.0172, z1 = z0 + 0.0135, o = 0.004 * Math.sin(i * 0.3); bar(z0, z1, sole, o); }
      for (let i = 0; i < 5; i++) { const z0 = -0.125 + i * 0.0155, w = (z: number) => 0.034 * Math.sqrt(Math.max(0.05, 1 - Math.pow((z + 0.085) / 0.047, 4))); bar(z0, z0 + 0.012, w, 0); }
    } },
];

export const ITEM_INDEX = new Map(ITEMS.map((x, i) => [x.id, i]));
export type ItemId = string;
export const itemOf = (id: ItemId): Item => {
  const i = ITEM_INDEX.get(id);
  if (i === undefined) throw new Error(`小物がありません: ${id}`);
  return ITEMS[i];
};
export function buildItem(it: Item): THREE.BufferGeometry { const g = new Geo(); it.build(g); return g.build(); }
