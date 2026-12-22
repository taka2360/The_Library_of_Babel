import * as THREE from 'three';
import { Geo, M } from './geo';

// 造形の道具。面取りした板、繰形（くりかた）の押し出し、ろくろ、管など。
// どれも面の向きは自動で外へ揃え、法線は「なだらかな所だけ」なめらかにつなぐ。角は面取りの細い面が光を拾う。

type V3 = THREE.Vector3;
export type P2 = [number, number];
const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/** fn の中で足した面の法線を、deg 度までの折れ目ならなめらかにつなぐ */
export function soft(g: Geo, deg: number, fn: () => void) { const s = g.count; fn(); g.soften(s, deg); }

/** 点の列を通るなめらかな曲線（Catmull-Rom）。n = 1 区間の分割数。同じ点を続けて書くと、そこは角になる */
export function curve(p: P2[], n: number): P2[] {
  const out: P2[] = [];
  for (let i = 0; i + 1 < p.length; i++) {
    const b = p[i], c = p[i + 1];
    if (b[0] === c[0] && b[1] === c[1]) continue;
    const a = p[Math.max(0, i - 1)], d = p[Math.min(p.length - 1, i + 2)];
    for (let k = 0; k < n; k++) {
      const t = k / n, t2 = t * t, t3 = t2 * t;
      out.push([0, 1].map((j) => 0.5 * (2 * b[j] + (c[j] - a[j]) * t + (2 * a[j] - 5 * b[j] + 4 * c[j] - d[j]) * t2 + (3 * b[j] - a[j] - 3 * c[j] + d[j]) * t3)) as P2);
    }
  }
  out.push(p[p.length - 1]);
  return out;
}

/** 平面図の枠: 局所の (x, y) を床の (X, Z) に、局所の z を高さに */
export const plan = (x = 0, y = 0, z = 0) => new THREE.Matrix4().set(1, 0, 0, x, 0, 0, 1, y, 0, 1, 0, z, 0, 0, 0, 1);
/** 壁の枠 F から、その壁に沿った平面図の枠を作る（x = 壁に沿う、y = 室内へ、z = 上） */
export const planOf = (F: THREE.Matrix4) => F.clone().multiply(new THREE.Matrix4().set(1, 0, 0, 0, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 1));
/** 回す軸（局所の y）を、枠の z（手前）へ向ける。取っ手や座金に */
export const facing = (F: THREE.Matrix4, x: number, y: number, z: number) => F.clone().multiply(new THREE.Matrix4().set(1, 0, 0, x, 0, 0, -1, y, 0, 1, 0, z, 0, 0, 0, 1));
/** 壁に貼る枠: 原点と、室内への向き s（±Z） */
export const wallZ = (z: number, s: number) => new THREE.Matrix4().set(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, s, z, 0, 0, 0, 1);

export interface LoftOpt {
  /** 折れ線を閉じない */ open?: boolean;
  /** 内側へ張り出す（天井際の蛇腹など、部屋の内側から見るもの） */ inside?: boolean;
  /** 最初・最後の輪をふさぐ（凸の形だけ） */ capA?: boolean; capB?: boolean;
  /** 辺・断面の分割の長さ */ fine?: number;
  /** なめらかにつなぐ角度 */ deg?: number;
  /** 1 枚の板から削り出したもの: 木目を枠の y の向きに通す */ board?: boolean;
  /** 向きを直に決める（2 点だけの折れ線では、左右の区別がつかないため） */ sign?: 1 | -1;
}
/**
 * 折れ線に沿って断面を押し出す。角は留め継ぎになる。
 * F = 折れ線のある平面の枠、prof = [外への張り出し, 枠の z] の列。下から上へ、上の面は外から内へ書くと、面が外を向く
 */
export function loft(g: Geo, F: THREE.Matrix4, path: P2[], prof: P2[], m: number, o: LoftOpt = {}) {
  const n = path.length, closed = !o.open, E = closed ? n : n - 1;
  let area = 0;
  for (let i = 0; i < n; i++) { const a = path[i], b = path[(i + 1) % n]; area += a[0] * b[1] - b[0] * a[1]; }
  const sg = (o.sign ?? (area >= 0 ? 1 : -1)) * (o.inside ? -1 : 1);
  const en: P2[] = [];
  for (let i = 0; i < E; i++) { const a = path[i], b = path[(i + 1) % n], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; en.push([(sg * (b[1] - a[1])) / l, (-sg * (b[0] - a[0])) / l]); }
  const mit = path.map((_, i): P2 => {
    const a = closed ? en[(i + E - 1) % E] : en[Math.max(0, i - 1)], b = closed ? en[i] : en[Math.min(E - 1, i)];
    const x = a[0] + b[0], y = a[1] + b[1], k = 2 / Math.max(0.2, x * x + y * y);
    return [x * k, y * k];
  });
  const at = (i: number, d: number, z: number) => v(path[i % n][0] + mit[i % n][0] * d, path[i % n][1] + mit[i % n][1] * d, z).applyMatrix4(F);
  const rot = new THREE.Matrix3().setFromMatrix4(F), N = (x: number, y: number, z: number) => v(x, y, z).applyMatrix3(rot);
  const [ou, ow] = g.shift();
  soft(g, o.deg ?? 50, () => {
    let s = 0;
    for (let k = 0; k + 1 < prof.length; k++) {
      const [d0, z0] = prof[k], [d1, z1] = prof[k + 1], h = Math.hypot(d1 - d0, z1 - z0);
      if (h < 1e-7) continue;
      const nv = o.fine ? Math.max(1, Math.ceil(h / o.fine)) : 1;
      let r = 0;
      for (let i = 0; i < E; i++) {
        const a = path[i], b = path[(i + 1) % n], l = Math.hypot(b[0] - a[0], b[1] - a[1]);
        const nn = N(en[i][0] * (z1 - z0), en[i][1] * (z1 - z0), -(d1 - d0));
        // 木目は、折れ線に沿って通す。縦に長い面（柱）では上下に通す
        const turn = l > h;
        if (o.board) {
          const c = (j: number, d: number): P2 => [path[j % n][0] + mit[j % n][0] * d + ou, path[j % n][1] + mit[j % n][1] * d + ow], q = [c(i, d0), c(i + 1, d0), c(i + 1, d1), c(i, d1)], w = [at(i, d0, z0), at(i + 1, d0, z0), at(i + 1, d1, z1), at(i, d1, z1)];
          g.tri(w[0], w[1], w[2], nn, q[0], q[1], q[2], m); g.tri(w[0], w[2], w[3], nn, q[0], q[2], q[3], m);
          continue;
        }
        g.quad(at(i, d0, z0), at(i + 1, d0, z0), at(i + 1, d1, z1), at(i, d1, z1), nn, m, { nu: o.fine ? Math.max(1, Math.ceil(l / o.fine)) : 1, nv, uv: turn ? [ou + r, ow + s, ou + r + l, ow + s + h] : [ou + r, ow + s, ou + r + l, ow + s + h], turn });
        r += l;
      }
      s += h;
    }
    const cap = (d: number, z: number, up: number) => {
      const c = path.reduce((q, p) => [q[0] + p[0] / n, q[1] + p[1] / n] as P2, [0, 0] as P2), w = !o.board && Math.max(...path.map((p) => Math.abs(p[0] - c[0]))) > Math.max(...path.map((p) => Math.abs(p[1] - c[1])));
      const uv = (i: number): P2 => { const x = path[i % n][0] + mit[i % n][0] * d, y = path[i % n][1] + mit[i % n][1] * d; return w ? [y + ou, x + ow] : [x + ou, y + ow]; };
      const cc = v(c[0], c[1], z).applyMatrix4(F), cu: P2 = w ? [c[1] + ou, c[0] + ow] : [c[0] + ou, c[1] + ow];
      if (n === 4) { g.tri(at(0, d, z), at(1, d, z), at(2, d, z), N(0, 0, up), uv(0), uv(1), uv(2), m); g.tri(at(0, d, z), at(2, d, z), at(3, d, z), N(0, 0, up), uv(0), uv(2), uv(3), m); return; }
      for (let i = 0; i < n; i++) g.tri(cc, at(i, d, z), at(i + 1, d, z), N(0, 0, up), cu, uv(i), uv(i + 1), m);
    };
    if (o.capA) cap(prof[0][0], prof[0][1], -1);
    if (o.capB) cap(prof[prof.length - 1][0], prof[prof.length - 1][1], 1);
  });
}
export const rect = (x0: number, y0: number, x1: number, y1: number): P2[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

/** 壁に沿ってまっすぐな繰形。prof = [壁からの張り出し, 高さ] を下から上へ */
export function mould(g: Geo, F: THREE.Matrix4, x0: number, x1: number, prof: P2[], m: number, fine = 0) {
  // 折れ線を壁の平面図に置き、張り出し = 室内へ
  loft(g, planOf(F), [[x0, 0], [x1, 0]], prof, m, { open: true, sign: -1, fine });
}

/** 角を r だけ面取りした箱（中心が原点）。面取りは隣の面となめらかにつながるので、角に細い光が走る */
export function slab(g: Geo, F: THREE.Matrix4, sx: number, sy: number, sz: number, r: number, m: number, o: { fine?: number; skip?: string } = {}) {
  const h = [sx / 2, sy / 2, sz / 2]; r = Math.min(r, h[0] * 0.9, h[1] * 0.9, h[2] * 0.9);
  const rot = new THREE.Matrix3().setFromMatrix4(F), long = sy >= sx && sy >= sz ? 1 : sx >= sz ? 0 : 2, [ou, ow] = g.shift();
  const cuts = h.map((k) => { const a = k - r, n = o.fine ? Math.max(1, Math.ceil((2 * a) / o.fine)) : 1; return Array.from({ length: n + 1 }, (_, i) => -a + (2 * a * i) / n); });
  const skip = o.skip ?? '', NAME = ['x', 'y', 'z'];
  // 面 a（軸）から見た模様の座標。木目（v）は長い軸へ
  const uv = (p: number[], a: number): P2 => { const b = (a + 1) % 3, c = (a + 2) % 3; return c === long || (b !== long && a !== long) ? [p[b] + ou, p[c] + ow] : [p[c] + ou, p[b] + ow]; };
  const put = (ps: number[][], n: number[], a: number) => {
    const q = ps.map((p) => v(p[0], p[1], p[2]).applyMatrix4(F)), nn = v(n[0], n[1], n[2]).applyMatrix3(rot), t = ps.map((p) => uv(p, a));
    g.tri(q[0], q[1], q[2], nn, t[0], t[1], t[2], m);
    if (q[3]) g.tri(q[0], q[2], q[3], nn, t[0], t[2], t[3], m);
  };
  const gone = (a: number, s: number) => skip.includes((s > 0 ? '+' : '-') + NAME[a]);
  soft(g, 50, () => {
    for (let a = 0; a < 3; a++) {
      const b = (a + 1) % 3, c = (a + 2) % 3;
      const at = (s: number, x: number, y: number) => { const p = [0, 0, 0]; p[a] = s; p[b] = x; p[c] = y; return p; };
      for (const s of [-1, 1]) {
        if (gone(a, s)) continue;
        const n = at(s, 0, 0);
        for (let i = 0; i + 1 < cuts[b].length; i++) for (let j = 0; j + 1 < cuts[c].length; j++)
          put([at(s * h[a], cuts[b][i], cuts[c][j]), at(s * h[a], cuts[b][i + 1], cuts[c][j]), at(s * h[a], cuts[b][i + 1], cuts[c][j + 1]), at(s * h[a], cuts[b][i], cuts[c][j + 1])], n, a);
      }
      // 軸 a に平行な 4 本の稜
      for (const s of [-1, 1]) for (const t of [-1, 1]) {
        if (gone(b, s) && gone(c, t)) continue;
        const face = gone(b, s) ? c : b;
        for (let i = 0; i + 1 < cuts[a].length; i++)
          put([at(cuts[a][i], s * h[b], t * (h[c] - r)), at(cuts[a][i + 1], s * h[b], t * (h[c] - r)), at(cuts[a][i + 1], s * (h[b] - r), t * h[c]), at(cuts[a][i], s * (h[b] - r), t * h[c])], at(0, s, t), face);
      }
    }
    for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1])
      put([[x * h[0], y * (h[1] - r), z * (h[2] - r)], [x * (h[0] - r), y * h[1], z * (h[2] - r)], [x * (h[0] - r), y * (h[1] - r), z * h[2]]], [x, y, z], 0);
  });
}

/** ろくろ: 局所の y を軸に、prof = [半径, 高さ] を回す。a0..a1 で一部だけも回せる */
export function turned(g: Geo, F: THREE.Matrix4, prof: P2[], segs: number, m: number, deg = 48) {
  const rot = new THREE.Matrix3().setFromMatrix4(F), R = Math.max(...prof.map((p) => p[0]));
  soft(g, Math.max(deg, 360 / segs + 1), () => {
    let s = 0;
    for (let k = 0; k + 1 < prof.length; k++) {
      const [r0, y0] = prof[k], [r1, y1] = prof[k + 1], l = Math.hypot(r1 - r0, y1 - y0);
      if (l < 1e-7) continue;
      for (let i = 0; i < segs; i++) {
        const a0 = (i / segs) * Math.PI * 2, a1 = ((i + 1) / segs) * Math.PI * 2, am = (a0 + a1) / 2;
        const p = (r: number, y: number, a: number) => v(Math.cos(a) * r, y, Math.sin(a) * r).applyMatrix4(F);
        const n = v(Math.cos(am) * (y1 - y0), -(r1 - r0), Math.sin(am) * (y1 - y0)).applyMatrix3(rot), u0 = a0 * R, u1 = a1 * R;
        // 木の円盤は 1 枚の板から挽くので、平らな面では木目がまっすぐ通る
        const face = (m === M.WOOD || m === M.DARKWOOD) && Math.abs(y1 - y0) < Math.abs(r1 - r0) * 0.6;
        const uv = (r: number, a: number, u: number, w: number): P2 => (face ? [Math.cos(a) * r, Math.sin(a) * r] : [u, w]);
        if (r0 > 1e-6) g.tri(p(r0, y0, a0), p(r0, y0, a1), p(r1, y1, a1), n, uv(r0, a0, u0, s), uv(r0, a1, u1, s), uv(r1, a1, u1, s + l), m);
        if (r1 > 1e-6) g.tri(p(r0, y0, a0), p(r1, y1, a1), p(r1, y1, a0), n, uv(r0, a0, u0, s), uv(r1, a1, u1, s + l), uv(r1, a0, u0, s + l), m);
      }
      s += l;
    }
  });
}

/** 点の列に沿った管。r は太さ（道のり 0..1 の関数も可）、flat = 断面のつぶれ具合 */
export function tube(g: Geo, pts: V3[], r: number | ((t: number) => number), segs: number, m: number, o: { closed?: boolean; flat?: number; up?: V3 } = {}) {
  const n = pts.length, R = typeof r === 'number' ? () => r : r, rings: { p: V3[]; n: V3[]; s: number }[] = [];
  const dir = (i: number) => { const a = o.closed ? pts[(i + n - 1) % n] : pts[Math.max(0, i - 1)], b = o.closed ? pts[(i + 1) % n] : pts[Math.min(n - 1, i + 1)]; return b.clone().sub(a).normalize(); };
  let side: V3 | null = null, s = 0;
  const count = o.closed ? n + 1 : n;
  for (let q = 0; q < count; q++) {
    const i = q % n, d = dir(i), ref: V3 = o.up ?? side ?? (Math.abs(d.y) > 0.9 ? v(1, 0, 0) : v(0, 1, 0));
    const e2: V3 = ref.clone().addScaledVector(d, -ref.dot(d)).normalize(), e1 = e2.clone().cross(d);
    if (!o.up) side = e2;
    if (q) s += pts[i].distanceTo(pts[(q - 1) % n]);
    const rad = R(q / (count - 1)), ring = { p: [] as V3[], n: [] as V3[], s };
    for (let k = 0; k <= segs; k++) {
      const a = (k / segs) * Math.PI * 2, c = Math.cos(a), z = Math.sin(a), f = o.flat ?? 1;
      ring.p.push(pts[i].clone().addScaledVector(e1, c * rad).addScaledVector(e2, z * rad * f));
      ring.n.push(e1.clone().multiplyScalar(c).addScaledVector(e2, z / f).normalize());
    }
    rings.push(ring);
  }
  if (o.closed && !o.up) { rings[count - 1].p = rings[0].p; rings[count - 1].n = rings[0].n; }
  const w = R(0.5) * Math.PI * 2;
  for (let q = 0; q + 1 < count; q++) for (let k = 0; k < segs; k++) {
    const a = rings[q], b = rings[q + 1], u0 = (k / segs) * w, u1 = ((k + 1) / segs) * w;
    g.triN([a.p[k], a.p[k + 1], b.p[k + 1]], [a.n[k], a.n[k + 1], b.n[k + 1]], [[u0, a.s], [u1, a.s], [u1, b.s]], m);
    g.triN([a.p[k], b.p[k + 1], b.p[k]], [a.n[k], b.n[k + 1], b.n[k]], [[u0, a.s], [u1, b.s], [u0, b.s]], m);
  }
  if (!o.closed) for (const [ring, i, sg] of [[rings[0], 0, -1], [rings[count - 1], n - 1, 1]] as const) {
    if (R(i ? 1 : 0) < 1e-4) continue;
    const nn = dir(i).multiplyScalar(sg);
    for (let k = 0; k < segs; k++) g.tri(pts[i], ring.p[k], ring.p[k + 1], nn, [0, 0], [0.01, 0], [0.01, 0.01], m);
  }
}
/** 輪。枠 F の xy 平面に置く */
export function hoop(g: Geo, F: THREE.Matrix4, R: number, r: number, segs: number, around: number, m: number, a0 = 0, a1 = Math.PI * 2) {
  const closed = a1 - a0 > 6.28, n = closed ? segs : segs + 1;
  tube(g, Array.from({ length: n }, (_, i) => { const a = a0 + ((a1 - a0) * i) / segs; return v(Math.cos(a) * R, Math.sin(a) * R, 0).applyMatrix4(F); }), r, around, m, { closed, up: v(0, 0, 1).transformDirection(F) });
}
/** 3 次元の点の列をなめらかに */
export const flow = (p: [number, number, number][], n: number, F?: THREE.Matrix4) => new THREE.CatmullRomCurve3(p.map((q) => { const w = v(...q); return F ? w.applyMatrix4(F) : w; }), false, 'catmullrom', 0.5).getPoints(n);

/** なめらかな楕円体 */
export function pebble(g: Geo, F: THREE.Matrix4, rx: number, ry: number, rz: number, m: number, ws = 16, hs = 10) {
  const rot = new THREE.Matrix3().setFromMatrix4(F);
  const at = (i: number, j: number) => { const t = (i / ws) * Math.PI * 2, f = (j / hs) * Math.PI, x = Math.sin(f) * Math.cos(t), y = Math.cos(f), z = Math.sin(f) * Math.sin(t); return { p: v(x * rx, y * ry, z * rz).applyMatrix4(F), n: v(x / rx, y / ry, z / rz).applyMatrix3(rot).normalize(), u: [(i / ws) * 6.283 * rx, (j / hs) * 3.1416 * ry] as P2 }; };
  for (let j = 0; j < hs; j++) for (let i = 0; i < ws; i++) {
    const a = at(i, j), b = at(i + 1, j), c = at(i + 1, j + 1), d = at(i, j + 1);
    if (j > 0) g.triN([a.p, b.p, c.p], [a.n, b.n, c.n], [a.u, b.u, c.u], m);
    if (j < hs - 1) g.triN([a.p, c.p, d.p], [a.n, c.n, d.n], [a.u, c.u, d.u], m);
  }
}

// ───────────────────────── 指物 ─────────────────────────

/** 鏡板の断面: 框の縁の繰形 → 溝 → 盛り上がった板。d = 框の面から板の底まで */
const panelProf = (z: number, d: number, w: number): P2[] => [
  [0, z], [-0.003, z], [-0.006, z - d * 0.2], [-0.011, z - d * 0.32], [-0.017, z - d * 0.62], [-0.02, z - d * 0.9], [-0.024, z - d], [-0.034, z - d],
  [-0.036, z - d * 0.92], [-0.036 - w, z - d * 0.3], [-0.038 - w, z - d * 0.22],
];
/** 框組み: 縦框 xs・横框 ys（どちらも [始め, 終わり]）と、そのあいだの鏡板。面は z、板の底は z - d */
export function panelling(g: Geo, F: THREE.Matrix4, xs: P2[], ys: P2[], z: number, d: number, frame: number, board: number, o: { fine?: number; bevel?: number; back?: number } = {}) {
  const y0 = ys[0][0], y1 = ys[ys.length - 1][1], th = o.back ?? d + 0.006, at = (x: number, y: number) => F.clone().multiply(new THREE.Matrix4().makeTranslation(x, y, z - th / 2));
  for (const [a, b] of xs) slab(g, at((a + b) / 2, (y0 + y1) / 2), b - a, y1 - y0, th, 0.0018, frame, { fine: o.fine, skip: '-z' });
  for (let i = 0; i + 1 < xs.length; i++) {
    const a = xs[i][1], b = xs[i + 1][0];
    // 横框は縦框より紙一重だけ奥に（継ぎ目が細い影の線になる）
    for (const [p, q] of ys) slab(g, at((a + b) / 2, (p + q) / 2).multiply(new THREE.Matrix4().makeTranslation(0, 0, -0.0006)), b - a + 0.002, q - p, th, 0.0018, frame, { fine: o.fine, skip: '-z+x-x' });
    for (let j = 0; j + 1 < ys.length; j++) {
      const p = ys[j][1], q = ys[j + 1][0], bw = Math.min(o.bevel ?? 0.05, (b - a) / 2 - 0.045, (q - p) / 2 - 0.045);
      if (bw < 0.004) continue;
      const prof = panelProf(z, d, bw), R = rect(a, p, b, q);
      loft(g, F, R, prof.slice(0, 7), frame, { fine: o.fine });
      loft(g, F, R, prof.slice(6), board, { board: true, capB: true });
    }
  }
}

/** 扉板。原点は左下、幅 w・高さ h。z = 0 が裏、手前の面が z = t */
export function doorLeaf(g: Geo, F: THREE.Matrix4, w: number, h: number, t: number, o: { knob?: 1 | -1; fine?: number; hinge?: boolean } = {}) {
  const s = 0.105, m = w / 2;
  panelling(g, F, [[0.002, s], [m - 0.035, m + 0.035], [w - s, w - 0.002]], [[0.012, 0.2], [0.86, 1.03], [1.6, 1.69], [h - 0.11, h - 0.006]], t, 0.016, M.DARKWOOD, M.WOOD, { fine: o.fine, bevel: 0.03 });
  const kx = (o.knob ?? 1) > 0 ? w - 0.055 : 0.055;
  // 座金・握り玉・鍵穴
  loft(g, F, rect(kx - 0.024, 0.86, kx + 0.024, 1.07), [[0, t], [0, t + 0.002], [-0.002, t + 0.004], [-0.006, t + 0.004], [-0.008, t + 0.003]], M.BRASS, { capB: true });
  turned(g, facing(F, kx, 1.0, t + 0.003), curve([[0.019, 0], [0.019, 0.003], [0.009, 0.007], [0.0085, 0.02], [0.017, 0.028], [0.0265, 0.04], [0.026, 0.05], [0.015, 0.058], [0, 0.06]], 2), 18, M.BRASS);
  turned(g, facing(F, kx, 0.9, t + 0.0035), [[0.009, 0], [0.009, 0.0015], [0.006, 0.0025], [0.005, 0.0005], [0, 0.0005]], 12, M.BRASS);
  if (o.hinge) for (const y of [0.22, h - 0.28]) {
    const hx = (o.knob ?? 1) > 0 ? 0.004 : w - 0.004;
    turned(g, F.clone().multiply(new THREE.Matrix4().makeTranslation(hx, y, t + 0.004)), [[0, -0.008], [0.004, -0.004], [0.0045, 0], [0.007, 0.001], [0.007, 0.032], [0.0062, 0.033], [0.007, 0.034], [0.007, 0.066], [0.0062, 0.067], [0.007, 0.068], [0.007, 0.099], [0.0045, 0.1], [0.004, 0.104], [0, 0.108]], 10, M.BRASS);
  }
}
