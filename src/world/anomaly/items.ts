import * as THREE from 'three';
import { Geo, M, at, beam, lathe, sphereInto } from '../geo';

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
const box = (g: Geo, x: number, y: number, z: number, sx: number, sy: number, sz: number, m: number, c?: C) => {
  if (c) g.curBook = c;
  g.box(at(x, y, z), sx, sy, sz, m);
};
const rot = (g: Geo, m: THREE.Matrix4, sx: number, sy: number, sz: number, mat: number, c?: C) => { if (c) g.curBook = c; g.box(m, sx, sy, sz, mat); };
const spun = (g: Geo, c: C, m: number, segs: number, p: [number, number][], x = 0, z = 0) => { g.curBook = c; lathe(g, p, segs, m, x, z); };
const flat = (g: Geo, pts: [number, number][], y = 0) => {
  const [a, ...rest] = pts;
  for (let i = 0; i + 1 < rest.length; i++) g.tri(v(a[0], y, a[1]), v(rest[i][0], y, rest[i][1]), v(rest[i + 1][0], y, rest[i + 1][1]), v(0, 1, 0), [0, 0], [1, 0], [1, 1], M.MATTE);
};

const IRON: C = [0.05, 0.047, 0.043], TIN: C = [0.2, 0.2, 0.19], WAX: C = [0.55, 0.48, 0.34], BONE: C = [0.5, 0.45, 0.35];
const LEATHER: C = [0.13, 0.065, 0.035], BLACK: C = [0.03, 0.028, 0.026], WHITE: C = [0.62, 0.6, 0.55];

function sheet(g: Geo, curl: number) {
  const n = curl > 0.01 ? 4 : 1, hw = 0.095, hd = 0.135;
  for (let i = 0; i < n; i++) {
    const t0 = i / n, t1 = (i + 1) / n, y = (t: number) => 0.003 + curl * t * t;
    const u0 = 0.27 * t0, u1 = 0.27 * t1;
    g.quad(v(-hw, y(t0), -hd + 2 * hd * t0), v(hw, y(t0), -hd + 2 * hd * t0), v(hw, y(t1), -hd + 2 * hd * t1), v(-hw, y(t1), -hd + 2 * hd * t1), v(0, 1, 0), M.BOOK, { uv: [0, u0, 0.19, u1], book: [0, 0.6, 4] });
    if (curl > 0.01) g.quad(v(-hw, y(t0), -hd + 2 * hd * t0), v(hw, y(t0), -hd + 2 * hd * t0), v(hw, y(t1), -hd + 2 * hd * t1), v(-hw, y(t1), -hd + 2 * hd * t1), v(0, -1, 0), M.BOOK, { uv: [0, 0, 0.001, 0.001], book: [0, 0.6, 4] });
  }
}

export const ITEMS: Item[] = [
  // ── 本と紙 ──
  { id: 'book', name: '本', foot: 0.16, h: 1, far: 1, perch: true, // 1m の立方体。幅・厚み・奥行きは置くときに決める
    build: (g) => g.box(at(0, 0.5, 0), 1, 1, 1, M.BOOK, { book: (kind) => [0, 0.6, kind === 2 ? 3 : 2] }) },
  { id: 'tome', name: '立てた本', foot: 0.12, h: 1, far: 1, perch: true,
    build: (g) => g.box(at(0, 0.5, 0), 1, 1, 1, M.BOOK, { book: (kind) => [0, 0.5, kind], spineUV: true }) },
  { id: 'open', name: '開いた本', foot: 0.24, h: 0.05, far: 1, perch: true, flat: true,
    build(g) {
      for (const s of [-1, 1]) {
        const m = at(s * 0.105, 0, 0).multiply(new THREE.Matrix4().makeRotationZ(-s * 0.08));
        g.box(m.clone().multiply(at(0, 0.012, 0)), 0.2, 0.008, 0.28, M.BOOK, { book: () => [0, 0.6, 3] });
        g.box(m.clone().multiply(at(0, 0.024, 0)), 0.19, 0.016, 0.27, M.BOOK, { book: (kind) => [0, 0.6, kind === 2 ? 4 : 2] });
      }
    } },
  { id: 'sheet', name: '紙', foot: 0.1, h: 0.001, flat: true, far: 1, perch: true, build: (g) => sheet(g, 0.002) },
  { id: 'curl', name: 'めくれた紙', foot: 0.1, h: 0.001, flat: true, far: 0, build: (g) => sheet(g, 0.05) },
  // ── 家具 ──
  { id: 'chair', name: '椅子', foot: 0.3, solid: 0.27, h: 0.96, far: 2,
    build(g) {
      const b = (x: number, y: number, z: number, sx: number, sy: number, sz: number) => box(g, x, y, z, sx, sy, sz, M.WOOD);
      b(0, 0.445, 0, 0.42, 0.035, 0.41);
      for (const sx of [-1, 1]) {
        b(sx * 0.18, 0.2135, 0.175, 0.036, 0.427, 0.036); b(sx * 0.18, 0.2135, -0.175, 0.036, 0.427, 0.036);
        b(sx * 0.18, 0.71, -0.185, 0.034, 0.495, 0.03); b(sx * 0.18, 0.2, 0, 0.022, 0.03, 0.314);
      }
      for (const y of [0.62, 0.76, 0.9]) b(0, y, -0.186, 0.326, 0.06, 0.018);
      b(0, 0.24, 0.175, 0.324, 0.03, 0.022);
    } },
  { id: 'stool', name: '踏み台', foot: 0.24, solid: 0.21, h: 0.42, far: 2,
    build(g) {
      box(g, 0, 0.405, 0, 0.36, 0.03, 0.28, M.WOOD);
      for (const sx of [-1, 1]) { box(g, sx * 0.14, 0.195, 0, 0.026, 0.39, 0.24, M.WOOD); }
      box(g, 0, 0.2, 0, 0.254, 0.05, 0.02, M.WOOD);
    } },
  { id: 'desk', name: '机', foot: 0.5, solid: 0.42, h: 0.74, far: 2,
    build(g) {
      box(g, 0, 0.725, 0, 0.9, 0.03, 0.5, M.WOOD); box(g, 0, 0.66, 0, 0.8, 0.1, 0.42, M.DARKWOOD);
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) box(g, sx * 0.39, 0.355, sz * 0.2, 0.045, 0.71, 0.045, M.WOOD);
      sphereInto(g, 0, 0.66, 0.222, 0.014, 0.014, 0.014, M.BRASS, 6, 4);
    } },
  { id: 'bench', name: '長椅子', foot: 0.62, solid: 0.3, h: 0.43, far: 2,
    build(g) {
      box(g, 0, 0.41, 0, 1.2, 0.04, 0.3, M.WOOD);
      for (const sx of [-1, 1]) box(g, sx * 0.48, 0.195, 0, 0.05, 0.39, 0.26, M.WOOD);
      box(g, 0, 0.24, 0, 0.91, 0.05, 0.03, M.WOOD);
    } },
  { id: 'ladder', name: '梯子', foot: 0.24, h: 2.36, far: 2, // 足もとが原点。棚に立てかけて使う
    build(g) {
      for (const sx of [-1, 1]) beam(g, v(sx * 0.19, 0.02, 0), v(sx * 0.19, 2.36, 0), 0.05, 0.03, M.WOOD);
      for (let i = 1; i <= 7; i++) beam(g, v(-0.168, (i / 7.6) * 2.36, 0), v(0.168, (i / 7.6) * 2.36, 0), 0.028, 0.028, M.WOOD);
    } },
  { id: 'cot', name: '寝台', foot: 0.6, solid: 0.45, h: 0.5, far: 1,
    build(g) {
      box(g, 0, 0.22, 0, 0.62, 0.08, 1.24, M.DARKWOOD); box(g, 0, 0.31, 0, 0.58, 0.1, 1.2, M.MATTE, [0.32, 0.29, 0.24]);
      box(g, 0, 0.385, -0.44, 0.4, 0.07, 0.24, M.MATTE, [0.45, 0.42, 0.36]);
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) box(g, sx * 0.28, 0.09, sz * 0.58, 0.05, 0.18, 0.05, M.DARKWOOD);
    } },
  { id: 'frame', name: '空の額縁', foot: 0.36, h: 1.3, far: 2,
    build(g) {
      for (const sx of [-1, 1]) box(g, sx * 0.34, 0.65, 0, 0.07, 1.3, 0.045, M.WOOD);
      for (const y of [0.035, 1.265]) box(g, 0, y, 0, 0.61, 0.07, 0.045, M.WOOD);
      box(g, 0, 0.65, -0.012, 0.612, 1.16, 0.01, M.GLOSS, [0.012, 0.012, 0.013]);
    } },
  { id: 'door', name: '扉', foot: 0.45, h: 2, far: 2, // 壁・床・天井に取りつける、どこにも通じない扉
    build(g) {
      box(g, 0, 1, 0.015, 0.74, 2, 0.03, M.DARKWOOD);
      for (const sx of [-1, 1]) box(g, sx * 0.405, 1.02, 0.02, 0.07, 2.04, 0.05, M.WOOD);
      box(g, 0, 2.035, 0.02, 0.74, 0.07, 0.05, M.WOOD);
      for (const [y0, y1] of [[0.15, 0.95], [1.1, 1.85]]) box(g, 0, (y0 + y1) / 2, 0.036, 0.56, y1 - y0, 0.012, M.WOOD);
      sphereInto(g, 0.3, 1, 0.055, 0.025, 0.025, 0.025, M.BRASS, 8, 6);
    } },
  { id: 'leaf', name: '扉板', foot: 0.4, h: 2, far: 2, // 半開きの扉。原点は蝶番で、+X へ 0.78m
    build(g) {
      box(g, 0.39, 1, 0, 0.78, 1.98, 0.045, M.DARKWOOD);
      for (const s of [-1, 1]) { for (const [y0, y1] of [[0.15, 0.95], [1.1, 1.85]]) box(g, 0.39, (y0 + y1) / 2, s * 0.027, 0.6, y1 - y0, 0.012, M.WOOD); sphereInto(g, 0.7, 1, s * 0.05, 0.025, 0.025, 0.025, M.BRASS, 8, 6); }
    } },
  // ── 火と灯り ──
  { id: 'candle', name: '蝋燭', foot: 0.05, h: 1, far: 1, perch: true, // 高さ 1m。長さは置くときに決める
    build: (g) => spun(g, WAX, M.MATTE, 9, [[0.03, 0], [0.022, 0.06], [0.02, 0.97], [0.012, 1], [0, 0.99]]) },
  { id: 'flame', name: '炎', foot: 0.02, h: 0.05, far: 2, perch: true,
    build: (g) => spun(g, [1, 0.62, 0.24], M.FLAME, 7, [[0, 0], [0.008, 0.008], [0.0095, 0.02], [0.005, 0.038], [0, 0.056]]) },
  { id: 'lantern', name: '手提げ灯', foot: 0.12, h: 0.3, far: 1, perch: true,
    build(g) {
      box(g, 0, 0.015, 0, 0.15, 0.03, 0.15, M.GLOSS, IRON); box(g, 0, 0.235, 0, 0.15, 0.02, 0.15, M.GLOSS, IRON);
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) box(g, sx * 0.065, 0.127, sz * 0.065, 0.011, 0.195, 0.011, M.GLOSS, IRON);
      spun(g, IRON, M.GLOSS, 4, [[0.1, 0.245], [0.03, 0.29], [0, 0.295]]);
      box(g, 0, 0.36, 0, 0.09, 0.01, 0.01, M.GLOSS, IRON); for (const sx of [-1, 1]) box(g, sx * 0.045, 0.325, 0, 0.01, 0.075, 0.01, M.GLOSS, IRON);
      spun(g, WAX, M.MATTE, 8, [[0.022, 0.03], [0.022, 0.09], [0, 0.092]]);
      spun(g, [1, 0.62, 0.24], M.FLAME, 8, [[0, 0.095], [0.014, 0.112], [0.015, 0.13], [0, 0.175]]);
    } },
  { id: 'orb', name: '灯りの実', foot: 0.09, h: 0.17, far: 2, perch: true,
    build: (g) => { g.curBook = [1, 0.74, 0.46]; sphereInto(g, 0, 0.09, 0, 0.07, 0.09, 0.07, M.FLAME, 14, 10); } },
  // ── 誰かの持ちもの ──
  { id: 'cup', name: '茶碗', foot: 0.09, h: 0.08, far: 0, perch: true,
    build(g) {
      spun(g, WHITE, M.GLOSS, 12, [[0.05, 0], [0.075, 0.008], [0.07, 0.011], [0.03, 0.01], [0.034, 0.03], [0.044, 0.075], [0.04, 0.075], [0.034, 0.06]]);
      spun(g, [0.03, 0.017, 0.008], M.GLOSS, 12, [[0.037, 0.062], [0, 0.062]]);
      box(g, 0.055, 0.045, 0, 0.024, 0.034, 0.007, M.GLOSS, WHITE);
    } },
  { id: 'ink', name: 'インク壺と羽根', foot: 0.08, h: 0.07, far: 0, perch: true,
    build(g) {
      spun(g, BLACK, M.GLOSS, 8, [[0.032, 0], [0.034, 0.03], [0.014, 0.044], [0.018, 0.055], [0, 0.05]]);
      rot(g, at(0.022, 0.13, 0).multiply(new THREE.Matrix4().makeRotationZ(-0.35)), 0.003, 0.2, 0.003, M.MATTE, BONE);
      rot(g, at(0.045, 0.19, 0).multiply(new THREE.Matrix4().makeRotationZ(-0.35)), 0.028, 0.12, 0.002, M.MATTE, WHITE);
    } },
  { id: 'specs', name: '眼鏡', foot: 0.09, h: 0.02, far: 0, perch: true,
    build(g) {
      for (const sx of [-1, 1]) {
        for (let i = 0; i < 10; i++) { const a = (i / 10) * 6.2832, b = ((i + 1) / 10) * 6.2832; beam(g, v(sx * 0.034 + Math.cos(a) * 0.024, 0.026 + Math.sin(a) * 0.022, 0), v(sx * 0.034 + Math.cos(b) * 0.024, 0.026 + Math.sin(b) * 0.022, 0), 0.003, 0.003, M.BRASS); }
        beam(g, v(sx * 0.058, 0.03, 0), v(sx * 0.055, 0.005, -0.11), 0.003, 0.003, M.BRASS);
      }
      beam(g, v(-0.01, 0.03, 0), v(0.01, 0.03, 0), 0.003, 0.003, M.BRASS);
    } },
  { id: 'key', name: '鍵', foot: 0.05, h: 0.012, far: 0, perch: true,
    build(g) {
      for (let i = 0; i < 8; i++) { const a = (i / 8) * 6.2832, b = ((i + 1) / 8) * 6.2832; beam(g, v(Math.cos(a) * 0.018, 0.005, Math.sin(a) * 0.018 - 0.05), v(Math.cos(b) * 0.018, 0.005, Math.sin(b) * 0.018 - 0.05), 0.006, 0.006, M.BRASS); }
      box(g, 0, 0.005, 0.01, 0.007, 0.007, 0.085, M.BRASS); box(g, 0.012, 0.005, 0.045, 0.02, 0.006, 0.006, M.BRASS); box(g, 0.01, 0.005, 0.03, 0.016, 0.006, 0.006, M.BRASS);
    } },
  { id: 'shoes', name: '揃えた靴', foot: 0.16, h: 0.1, far: 1, perch: false,
    build(g) {
      for (const sx of [-1, 1]) {
        g.curBook = LEATHER; sphereInto(g, sx * 0.055, 0.03, 0.055, 0.044, 0.04, 0.09, M.GLOSS, 9, 6); sphereInto(g, sx * 0.055, 0.045, -0.065, 0.036, 0.052, 0.062, M.GLOSS, 9, 6);
        box(g, sx * 0.055, 0.007, 0.05, 0.08, 0.014, 0.17, M.MATTE, BLACK); box(g, sx * 0.055, 0.0125, -0.09, 0.07, 0.025, 0.07, M.MATTE, BLACK);
        spun(g, BLACK, M.MATTE, 8, [[0.028, 0.092], [0, 0.088]], sx * 0.055, -0.07);
      }
    } },
  { id: 'hat', name: '帽子', foot: 0.17, h: 0.13, far: 1, perch: true,
    build: (g) => spun(g, [0.05, 0.042, 0.036], M.MATTE, 14, [[0.05, 0.002], [0.155, 0.004], [0.158, 0.01], [0.092, 0.012], [0.09, 0.045], [0.083, 0.105], [0.06, 0.122], [0, 0.112]]) },
  { id: 'trunk', name: '旅行鞄', foot: 0.34, solid: 0.24, h: 0.2, far: 2,
    build(g) {
      box(g, 0, 0.1, 0, 0.62, 0.2, 0.4, M.GLOSS, LEATHER);
      for (const x of [-0.17, 0.17]) box(g, x, 0.1, 0, 0.035, 0.208, 0.408, M.MATTE, [0.07, 0.035, 0.02]);
      for (const x of [-0.17, 0.17]) box(g, x, 0.13, 0.207, 0.045, 0.035, 0.008, M.BRASS);
      box(g, 0, 0.11, 0.225, 0.14, 0.018, 0.018, M.MATTE, BLACK); for (const x of [-0.065, 0.065]) box(g, x, 0.11, 0.21, 0.014, 0.018, 0.03, M.MATTE, BLACK);
    } },
  { id: 'crate', name: '木箱', foot: 0.24, solid: 0.21, h: 0.34, far: 2,
    build(g) {
      box(g, 0, 0.17, 0, 0.38, 0.33, 0.33, M.WOOD);
      for (const y of [0.05, 0.17, 0.29]) for (const s of [-1, 1]) { box(g, 0, y, s * 0.17, 0.4, 0.085, 0.012, M.WOOD); box(g, s * 0.195, y, 0, 0.012, 0.085, 0.33, M.WOOD); }
      box(g, 0, 0.337, 0, 0.36, 0.006, 0.31, M.MATTE, BLACK);
    } },
  { id: 'bucket', name: '手桶', foot: 0.16, solid: 0.12, h: 0.24, far: 1,
    build(g) {
      spun(g, TIN, M.GLOSS, 14, [[0.1, 0], [0.135, 0.24], [0.14, 0.245], [0.13, 0.243], [0.12, 0.17]]);
      spun(g, [0.012, 0.014, 0.015], M.GLOSS, 14, [[0.121, 0.17], [0, 0.17]]);
      for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI, b = ((i + 1) / 6) * Math.PI; beam(g, v(Math.cos(a) * 0.137, 0.235 + Math.sin(a) * 0.06, Math.sin(a) * 0.09), v(Math.cos(b) * 0.137, 0.235 + Math.sin(b) * 0.06, Math.sin(b) * 0.09), 0.007, 0.007, M.BRASS); }
    } },
  { id: 'hourglass', name: '砂時計', foot: 0.08, h: 0.2, far: 0, perch: true,
    build(g) {
      for (const y of [0.006, 0.194]) spun(g, [0.1, 0.055, 0.03], M.GLOSS, 10, [[0, y - 0.006], [0.055, y - 0.006], [0.055, y + 0.006], [0, y + 0.006]]);
      for (let i = 0; i < 3; i++) { const a = (i / 3) * 6.2832; box(g, Math.cos(a) * 0.046, 0.1, Math.sin(a) * 0.046, 0.007, 0.18, 0.007, M.GLOSS, [0.1, 0.055, 0.03]); }
      spun(g, [0.2, 0.22, 0.2], M.GLOSS, 10, [[0.036, 0.012], [0.038, 0.05], [0.005, 0.1], [0.038, 0.15], [0.036, 0.188]]);
      spun(g, [0.5, 0.4, 0.24], M.MATTE, 10, [[0.038, 0.013], [0.0385, 0.03], [0, 0.055]]);
    } },
  { id: 'bell', name: '手鈴', foot: 0.06, h: 0.15, far: 0, perch: true,
    build(g) { lathe(g, [[0.045, 0], [0.036, 0.018], [0.027, 0.05], [0.012, 0.07], [0, 0.073]], 12, M.BRASS); spun(g, [0.07, 0.04, 0.025], M.GLOSS, 8, [[0.008, 0.07], [0.011, 0.11], [0.013, 0.14], [0, 0.152]]); } },
  { id: 'clock', name: '針のない時計', foot: 0.15, h: 0.34, far: 1, perch: false,
    build(g) {
      box(g, 0, 0.02, 0, 0.27, 0.04, 0.14, M.DARKWOOD); box(g, 0, 0.18, 0, 0.23, 0.28, 0.11, M.WOOD); box(g, 0, 0.335, 0, 0.26, 0.03, 0.13, M.DARKWOOD);
      for (let i = 0; i < 16; i++) { const a = (i / 16) * 6.2832, b = ((i + 1) / 16) * 6.2832; g.curBook = BONE; g.tri(v(0, 0.2, 0.0565), v(Math.cos(a) * 0.082, 0.2 + Math.sin(a) * 0.082, 0.0565), v(Math.cos(b) * 0.082, 0.2 + Math.sin(b) * 0.082, 0.0565), v(0, 0, 1), [0, 0], [1, 0], [1, 1], M.GLOSS); }
      for (let i = 0; i < 12; i++) { const a = (i / 12) * 6.2832; rot(g, at(Math.cos(a) * 0.07, 0.2 + Math.sin(a) * 0.07, 0.058).multiply(new THREE.Matrix4().makeRotationZ(a)), 0.012, 0.004, 0.001, M.MATTE, BLACK); }
    } },
  { id: 'umbrella', name: '畳んだ傘', foot: 0.1, h: 0.9, far: 1,
    build(g) {
      spun(g, BLACK, M.MATTE, 8, [[0.004, 0], [0.006, 0.08], [0.03, 0.2], [0.038, 0.6], [0.012, 0.68], [0, 0.68]]);
      box(g, 0, 0.78, 0, 0.014, 0.22, 0.014, M.WOOD); beam(g, v(0, 0.885, 0), v(0.05, 0.9, 0), 0.016, 0.016, M.WOOD); beam(g, v(0.05, 0.9, 0), v(0.065, 0.86, 0), 0.016, 0.016, M.WOOD);
    } },
  { id: 'globe', name: '地図のない地球儀', foot: 0.2, solid: 0.16, h: 0.5, far: 1,
    build(g) {
      spun(g, [0.09, 0.05, 0.03], M.GLOSS, 12, [[0.13, 0], [0.12, 0.025], [0.02, 0.04], [0.016, 0.13], [0, 0.14]]);
      g.curBook = [0.33, 0.29, 0.21]; sphereInto(g, 0, 0.32, 0, 0.15, 0.15, 0.15, M.GLOSS, 18, 12);
      for (let i = 0; i < 10; i++) { const a = -1.4 + (i / 10) * 2.8, b = -1.4 + ((i + 1) / 10) * 2.8; beam(g, v(Math.cos(a) * 0.172, 0.32 + Math.sin(a) * 0.172, 0), v(Math.cos(b) * 0.172, 0.32 + Math.sin(b) * 0.172, 0), 0.012, 0.012, M.BRASS); }
    } },
  { id: 'cage', name: '空の鳥籠', foot: 0.2, solid: 0.16, h: 0.5, far: 1,
    build(g) {
      spun(g, IRON, M.GLOSS, 14, [[0, 0], [0.16, 0], [0.16, 0.03], [0, 0.03]]);
      for (let i = 0; i < 14; i++) {
        const a = (i / 14) * 6.2832, c = Math.cos(a), s = Math.sin(a);
        box(g, c * 0.148, 0.18, s * 0.148, 0.006, 0.3, 0.006, M.BRASS); beam(g, v(c * 0.148, 0.33, s * 0.148), v(c * 0.09, 0.43, s * 0.09), 0.006, 0.006, M.BRASS); beam(g, v(c * 0.09, 0.43, s * 0.09), v(0, 0.47, 0), 0.006, 0.006, M.BRASS);
      }
      box(g, 0, 0.2, 0, 0.29, 0.008, 0.008, M.WOOD); box(g, 0, 0.49, 0, 0.03, 0.04, 0.006, M.BRASS);
    } },
  { id: 'phono', name: '蓄音機', foot: 0.28, solid: 0.23, h: 0.7, far: 2,
    build(g) {
      box(g, 0, 0.09, 0, 0.38, 0.18, 0.34, M.WOOD); spun(g, BLACK, M.GLOSS, 18, [[0.14, 0.19], [0.14, 0.196], [0, 0.196]]);
      const n = 14, prof: [number, number, number][] = [[0.018, 0.2, -0.13], [0.025, 0.33, -0.14], [0.06, 0.46, -0.05], [0.13, 0.55, 0.08], [0.24, 0.6, 0.2]];
      for (let k = 0; k + 1 < prof.length; k++) for (let i = 0; i < n; i++) {
        const P = (j: number, a: number) => { const [r, y, z] = prof[j], t = j / (prof.length - 1); return v(Math.cos(a) * r, y + Math.sin(a) * r * t, z + Math.sin(a) * r * (1 - t) * 1.0); };
        const a = (i / n) * 6.2832, b = ((i + 1) / n) * 6.2832, q = [P(k, a), P(k, b), P(k + 1, b), P(k + 1, a)];
        const nn = q[1].clone().sub(q[0]).cross(q[3].clone().sub(q[0])).normalize();
        for (const s of [1, -1]) g.quad(q[0], q[1], q[2], q[3], nn.clone().multiplyScalar(s), M.BRASS);
      }
    } },
  { id: 'blanket', name: '畳んだ毛布', foot: 0.24, h: 0.1, far: 1,
    build(g) { for (let i = 0; i < 3; i++) box(g, 0.004 * (i % 2), 0.018 + i * 0.034, 0.003 * i, 0.42 - i * 0.006, 0.031, 0.3, M.MATTE, [0.2 + i * 0.012, 0.17, 0.14]); } },
  // ── 石・砂・線 ──
  { id: 'ball', name: '石の球', foot: 1, solid: 0.9, h: 2, far: 2, // 半径 1m。大きさは置くときに決める
    build: (g) => { g.curBook = [0.3, 0.28, 0.25]; sphereInto(g, 0, 1, 0, 1, 1, 1, M.MATTE, 22, 14); } },
  { id: 'cube', name: '石の箱', foot: 0.72, solid: 0.6, h: 1, far: 2, build: (g) => box(g, 0, 0.5, 0, 1, 1, 1, M.STONE) },
  { id: 'type', name: '活字', foot: 0.03, h: 0.05, far: 0, perch: true, build: (g) => { box(g, 0, 0.022, 0, 0.018, 0.044, 0.026, M.GLOSS, [0.13, 0.13, 0.135]); box(g, 0, 0.046, 0, 0.01, 0.004, 0.016, M.GLOSS, [0.08, 0.08, 0.085]); } },
  { id: 'die', name: '白い賽', foot: 0.05, h: 0.05, far: 0, perch: true, build: (g) => box(g, 0, 0.025, 0, 0.05, 0.05, 0.05, M.GLOSS, BONE) },
  { id: 'mound', name: '積もった山', foot: 1, h: 1, far: 2, // 半径・高さ 1m。砂・灰・雪・塩など、色は置くときに決める
    build: (g) => { const p: [number, number][] = []; for (let i = 0; i <= 8; i++) { const t = i / 8; p.push([1 - t, Math.pow(Math.sin((t * Math.PI) / 2), 1.6)]); } spun(g, [0.4, 0.36, 0.28], M.MATTE, 20, p); } },
  { id: 'rope', name: '綱', foot: 0.05, h: 0, far: 2, // 原点から下へ 1m
    build: (g) => { g.curBook = [0.2, 0.15, 0.09]; lathe(g, [[0.013, -1], [0.013, 0]], 6, M.MATTE); } },
  { id: 'stroke', name: '線', foot: 0, h: 0, flat: true, far: 1, // 1m 四方の板。長さと太さは置くときに決める
    build: (g) => { g.curBook = [0.55, 0.53, 0.48]; flat(g, [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]], 0.0035); } },
  { id: 'dot', name: '点', foot: 0, h: 0, flat: true, far: 1,
    build: (g) => { g.curBook = [0.55, 0.53, 0.48]; flat(g, Array.from({ length: 14 }, (_, i) => [Math.cos((i / 14) * 6.2832) * 0.5, Math.sin((i / 14) * 6.2832) * 0.5] as [number, number]), 0.0035); } },
  { id: 'print', name: '足跡', foot: 0, h: 0, flat: true, far: 0,
    build(g) {
      g.curBook = [0.03, 0.028, 0.026];
      const oval = (cz: number, rx: number, rz: number) => flat(g, Array.from({ length: 10 }, (_, i) => [Math.cos((i / 10) * 6.2832) * rx, cz + Math.sin((i / 10) * 6.2832) * rz] as [number, number]), 0.003);
      oval(0.055, 0.045, 0.085); oval(-0.085, 0.034, 0.045);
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
