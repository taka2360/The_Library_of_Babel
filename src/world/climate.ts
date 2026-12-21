import { P, D, A, BED_DOOR, hash01, hash32 } from './layout';

// 室ごとの状態を座標から決める。描画・当たり判定・音は、すべてここを参照する。
//
//  ・climate   … 数十室かけて移ろう「区域の空気」（明るさ・色・霞・湿り…）
//  ・cellState … 1 室ぶんの状態（ランプ 2 つの強さ、小物、扉、階段、水、背表紙の色）
//
// 同じ座標なら常に同じ結果になる（共有 URL の先でも同じ室が見える）。
// 例外は revisit だけで、しばらくぶりに戻った室の小物が、その場限りで変わっていることがある。

// ── 頻度と広さ（調整はここだけで済むように）──
/** はじめの六角形からこの室数までは元の姿のまま。CALM_OUT にかけて変化を強める */
const CALM_IN = 4, CALM_OUT = 14;
/** 区域の空気が入れ替わる広さ（室・回廊・階） */
const SCALE_R = 22, SCALE_Q = 16, SCALE_Z = 10;
/** 特異な室が現れる割合 */
const SPECIAL_RATE = 1 / 28;
const CRIMSON_RATE = 1 / 600;
/** 紙の降る換気孔: 柱（回廊・室）ごと、PAPER_SPAN 階ごとに決める */
const PAPER_RATE = 1 / 70, PAPER_SPAN = 14;
/** 弱ったランプの割合 */
const WEAK_LAMP = 0.08;
/** 戻った室の小物が変わっている割合と、そのために目を離している必要のある秒数 */
export const REVISIT_RATE = 1 / 6, REVISIT_SEC = 45;
/** ランプは決して消えない（「不十分で、絶えることのない」光） */
export const LAMP_MIN = 0.05;

/** 小物・扉・階段の選択肢。geo.ts の variant() と一致させる */
export const V = { ROOM: 1, HALL: 2, DOOR: 3, STAIR: 4 } as const;
export const ROOM = { NONE: 0, OPEN_BOOK: 1, RAIL_BOOK: 2, STACK: 3, CHAIR: 4, HEAP: 5, LADDER: 6, PAPERS: 7, CHAIR_TURNED: 8, CHAIR_BOOK: 9 } as const;
export const HALL = { NONE: 0, BOOK: 1, STAIR_BOOK: 2, PAPERS: 3, CHAIR: 4, STACK: 5 } as const;
export const DOOR = { CLOSED: 0, AJAR: 1, GLOW: 2 } as const;
export const STAIR = { WHOLE: 0, BROKEN: 1 } as const;
export const SPINE = { MIXED: 0, PALE: 1, BLACK: 2, ASH: 3, CRIMSON: 4 } as const;

export const SPECIALS = ['none', 'gloom', 'chair', 'flood', 'mono', 'broken', 'ajar', 'glow', 'crimson'] as const;
export type Special = (typeof SPECIALS)[number];
const WEIGHTS: [Special, number][] = [['gloom', 3], ['chair', 3], ['flood', 2.5], ['mono', 2], ['broken', 1.5], ['ajar', 2], ['glow', 2.5]];

export interface Climate {
  /** 薄暗さ */ dim: number;
  /** 色の褪せ（0 = 琥珀、1 = 青白い） */ pale: number;
  /** 霞（-1 = 澄んで遠くまで見える、1 = 濃い） */ haze: number;
  /** 湿り */ damp: number;
  /** 散らかり */ disorder: number;
  /** 遠い音楽が聞こえるか */ music: number;
  /** 低音の高さ（0..1、0.5 が元の高さ） */ tone: number;
}

export interface CellState {
  /** 見た目の細かな乱数の種（背表紙の色・床石） */ seed: number;
  lamp: [number, number];
  /** 0..0.8 = 琥珀→青白、1 = 真紅 */ tint: number;
  /** ランプの弱り（揺らぎの大きさ） */ flick: number;
  room: number; hall: number; door: number; stair: number;
  /** 床の水。1 以上は一面に張った水 */ damp: number;
  spine: number;
  special: Special;
}

const smooth = (a: number, b: number, x: number) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

// ── 区域の空気 ──
const lattice = new Map<string, number>();
function lat(x: number, y: number, z: number, ch: number) {
  const k = `${x},${y},${z},${ch}`;
  let v = lattice.get(k);
  if (v === undefined) {
    if (lattice.size > 8000) lattice.clear();
    lattice.set(k, (v = hash01(x, y, z, 9001 + ch)));
  }
  return v;
}
function noise(x: number, y: number, z: number, ch: number) {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  const s = (t: number) => t * t * (3 - 2 * t);
  const fx = s(x - ix), fy = s(y - iy), fz = s(z - iz);
  const e = (dy: number, dz: number) => lerp(lat(ix, iy + dy, iz + dz, ch), lat(ix + 1, iy + dy, iz + dz, ch), fx);
  return lerp(lerp(e(0, 0), e(1, 0), fy), lerp(e(0, 1), e(1, 1), fy), fz);
}

/** 変化の強さ。はじめの六角形のまわりは 0 */
export const calm = (q: number, r: number, z: number) => smooth(CALM_IN, CALM_OUT, Math.hypot(q, r, z));

/** 座標は小数でもよい（歩いているあいだ、なめらかに変わる） */
export function climate(q: number, r: number, z: number): Climate {
  const x = r / SCALE_R + 0.37, y = q / SCALE_Q + 0.61, w = z / SCALE_Z + 0.23;
  const n = (ch: number) => noise(x, y, w, ch) * 0.72 + noise(x * 2.1 + 5.3, y * 2.1, w * 2.1, ch + 50) * 0.28;
  const c = calm(q, r, z);
  const hz = n(3);
  return {
    dim: c * smooth(0.46, 0.74, n(1)),
    pale: c * smooth(0.48, 0.7, n(2)),
    haze: c * (smooth(0.5, 0.76, hz) - smooth(0.44, 0.24, hz)),
    damp: c * smooth(0.5, 0.72, n(4)),
    disorder: c * smooth(0.35, 0.72, n(5)),
    music: c * smooth(0.52, 0.64, n(6)),
    tone: lerp(0.5, smooth(0.2, 0.8, n(7)), c),
  };
}

// ── 1 室の状態 ──
/** 戻った室の小物を変えた回数（その場限り） */
const epochs = new Map<string, number>();
const cache = new Map<string, CellState>();

export function cellState(q: number, r: number, z: number): CellState {
  const k = `${q},${r},${z}`;
  let s = cache.get(k);
  if (!s) {
    if (cache.size > 6000) cache.clear();
    cache.set(k, (s = compute(q, r, z, epochs.get(k) ?? 0)));
  }
  return s;
}

/** しばらくぶりに目に入った室: ときどき小物だけを変える。変わったら true */
export function revisit(q: number, r: number, z: number): boolean {
  if (Math.random() >= REVISIT_RATE) return false;
  const k = `${q},${r},${z}`;
  const old = cellState(q, r, z);
  epochs.set(k, (epochs.get(k) ?? 0) + 1);
  cache.delete(k);
  const now = cellState(q, r, z);
  return now.room !== old.room || now.hall !== old.hall;
}

function pickSpecial(q: number, r: number, z: number, c: number, cl: Climate): Special {
  if (c <= 0) return 'none';
  const h = hash01(q, r, z, 501);
  if (h < CRIMSON_RATE * c) return 'crimson';
  if (h > 1 - SPECIAL_RATE * c) {
    // 湿った区域では水の室が、散らかった区域では椅子が出やすい
    const w = WEIGHTS.map(([s, x]) => x * (s === 'flood' ? 0.5 + cl.damp * 2.5 : s === 'gloom' ? 0.6 + cl.dim : 1));
    let t = hash01(q, r, z, 502) * w.reduce((a, b) => a + b, 0);
    for (let i = 0; i < w.length; i++) { t -= w[i]; if (t < 0) return WEIGHTS[i][0]; }
  }
  return 'none';
}

function compute(q: number, r: number, z: number, epoch: number): CellState {
  const seed = hash01(q, r, z, 77);
  const c = calm(q, r, z), cl = climate(q, r, z);
  const special = pickSpecial(q, r, z, c, cl);
  const s: CellState = {
    seed, lamp: [1, 1], tint: cl.pale * 0.8, flick: 0,
    room: 0, hall: 0, door: 0, stair: 0, damp: cl.damp * 0.8, spine: 0, special,
  };

  // ランプ: 区域の明るさ × 1 灯ごとの個体差。ときどき弱った灯りがある
  const base = lerp(1, 0.36, cl.dim);
  for (const i of [0, 1]) s.lamp[i] = base * (1 + c * (hash01(q, r, z, 510 + i) - 0.5) * 0.4);
  if (hash01(q, r, z, 520) < WEAK_LAMP * c * (1 + cl.dim)) {
    s.lamp[hash01(q, r, z, 521) < 0.5 ? 0 : 1] *= 0.16 + 0.2 * hash01(q, r, z, 522);
    s.flick = 0.55 + 0.45 * hash01(q, r, z, 523);
  }

  // 小物
  if (c <= 0) {
    // はじめの六角形のまわりは、もとの選び方のまま
    const pick = Math.floor(((seed * 7.31 + 0.17) % 1) * 12) + 1;
    if (pick <= 3) s.room = pick;
    else if (pick <= 5) s.hall = pick - 3;
  } else {
    const e = 530 + epoch * 16;
    if (hash01(q, r, z, e) < 0.2 + 0.28 * cl.disorder) s.room = choose(hash01(q, r, z, e + 1), [
      [ROOM.OPEN_BOOK, 3], [ROOM.RAIL_BOOK, 3], [ROOM.STACK, 3], [ROOM.CHAIR, 0.8], [ROOM.HEAP, 0.6 + 2 * cl.disorder],
      [ROOM.LADDER, 1.6], [ROOM.PAPERS, 0.5 + 2 * cl.disorder], [ROOM.CHAIR_TURNED, 0.6], [ROOM.CHAIR_BOOK, 0.6],
    ]);
    if (hash01(q, r, z, e + 2) < 0.1 + 0.2 * cl.disorder) s.hall = choose(hash01(q, r, z, e + 3), [
      [HALL.BOOK, 3], [HALL.STAIR_BOOK, 2.5], [HALL.PAPERS, 0.6 + 2 * cl.disorder], [HALL.CHAIR, 0.8], [HALL.STACK, 1.6],
    ]);
  }

  switch (special) {
    case 'gloom': s.lamp = [LAMP_MIN * 1.2, LAMP_MIN]; s.flick = 0.4; s.room = ROOM.NONE; break;
    case 'chair': {
      // ほかに何もない室に、椅子がひとつ。戻ると向きが変わっていることがある
      s.room = epoch === 0 ? ROOM.CHAIR : choose(hash01(q, r, z, 540 + epoch), [[ROOM.CHAIR, 1], [ROOM.CHAIR_TURNED, 1], [ROOM.CHAIR_BOOK, 1]]);
      s.hall = HALL.NONE;
      s.lamp[1] *= 0.3;
      break;
    }
    case 'flood': s.damp = 1.2; if (s.room !== ROOM.RAIL_BOOK) s.room = ROOM.NONE; s.hall = HALL.NONE; break;
    case 'mono': s.spine = 1 + (hash32(q, r, z, 550) % 3); break;
    case 'broken': s.stair = STAIR.BROKEN; lit(s); if (s.hall === HALL.STAIR_BOOK) s.hall = HALL.NONE; break;
    case 'ajar': s.door = DOOR.AJAR; lit(s); break;
    case 'glow': s.door = DOOR.GLOW; s.lamp[0] *= 0.7; s.lamp[1] *= 0.7; break;
    case 'crimson': s.spine = SPINE.CRIMSON; s.tint = 1; s.lamp = [0.8, 0.8]; s.flick = 0.25; s.damp = 0; break;
  }
  if (papersFall(q, r, z) && s.room === ROOM.NONE && s.damp < 1) s.room = ROOM.PAPERS;
  for (const i of [0, 1]) s.lamp[i] = Math.max(LAMP_MIN, s.lamp[i]);
  return s;
}

/** ホールの異変が暗がりに紛れないよう、灯りを確かなものにする */
function lit(s: CellState) { s.lamp = [Math.max(s.lamp[0], 1), Math.max(s.lamp[1], 1)]; s.flick = 0; }

function choose(h: number, opts: [number, number][]) {
  let t = h * opts.reduce((a, b) => a + b[1], 0);
  for (const [v, w] of opts) { t -= w; if (t < 0) return v; }
  return opts[0][0];
}

/** この室の換気孔に紙が降っているか（上下に続く階では同じ答えになる） */
export function papersFall(q: number, r: number, z: number): boolean {
  return calm(q, r, 0) > 0 && hash01(q, r, Math.floor(z / PAPER_SPAN), 601) < PAPER_RATE;
}

/** 当たり判定のある小物（セル局所の円: x, z, 半径） */
export function cellObstacles(s: CellState): [number, number, number][] {
  const out: [number, number, number][] = [];
  if (s.room === ROOM.CHAIR || s.room === ROOM.CHAIR_TURNED || s.room === ROOM.CHAIR_BOOK) out.push([CHAIR_POS[0], CHAIR_POS[1], 0.27]);
  if (s.room === ROOM.HEAP) for (const [x, z, r] of HEAPS) out.push([x, z, r]);
  if (s.hall === HALL.CHAIR) out.push([HALL_CHAIR[0], HALL_CHAIR[1], 0.25]);
  return out;
}
/** 椅子の位置（換気孔と開口のあいだ、回廊の中心線の上） */
export const CHAIR_POS: [number, number] = [-2.45, 0];
/** 本の山の位置（六角形の角。歩く道筋からは外れている） */
export const HEAPS: [number, number, number][] = [[0.12, 3.35, 0.34], [-0.55, 3.12, 0.2], [-0.05, -3.38, 0.3]];
/** ホールの椅子（閉じた扉に向かって置かれている） */
export const HALL_CHAIR: [number, number] = [(BED_DOOR.x0 + BED_DOOR.x1) / 2, -1.44];

/** 開発用: 指定した特異室のうち、近いものを探す */
export function findCell(kind: Special | 'papers', from = { q: 0, r: 0, z: 0 }, skip = 0): { q: number; r: number; z: number } | null {
  for (let ring = 0; ring < 90; ring++) {
    for (let dr = -ring; dr <= ring; dr++) for (const dq of ring === Math.abs(dr) ? range(-ring, ring) : [-ring, ring]) {
      const q = from.q + dq, r = from.r + dr;
      if (kind === 'papers' ? papersFall(q, r, from.z) : cellState(q, r, from.z).special === kind) { if (skip-- <= 0) return { q, r, z: from.z }; }
    }
  }
  return null;
}
const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i);

/** 歩いている場所（セル＋局所座標）での区域の空気 */
export const climateAt = (q: number, r: number, z: number, x: number, zz: number) => climate(q + zz / D, r + x / P, z);
/** 閲覧室の中か（ホール・横通路なら false） */
export const inRoom = (x: number, zz: number) => Math.max(Math.abs(x), Math.abs(0.5 * x + 0.8660254 * zz), Math.abs(0.5 * x - 0.8660254 * zz)) < A;
