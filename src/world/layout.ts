// すべての寸法の唯一の出どころ（単位 m）。
// 座標系: three.js の X = 回廊方向（平面図の x）、Y = 高さ、Z = 回廊と直交する方向（平面図の y）。
// 平面上の角度 φ は +X から +Z へ向かって測る。

export const A = 3.6;                       // 六角形: 中心→辺
export const S = (2 * A) / Math.sqrt(3);    // 辺長 ≈ 4.157
export const R = S;                         // 中心→頂点
export const CEIL = 2.6;                    // 天井高
export const SLAB = 0.4;                    // 床スラブ厚
export const H = CEIL + SLAB;               // 階高 3.0

export const HALL_L = 4.0;                  // ホールの長さ（X）
export const HALL_HW = 1.8;                 // ホールの半幅（Z）
export const P = 2 * A + HALL_L;            // X ピッチ 11.2
export const D = 8.9;                       // Z ピッチ（隣の回廊）

export const SHAFT_A = 1.3;                 // 換気孔: 中心→辺
export const RAIL_H = 0.58;                 // 原作の「とても低い手すり」。膝の少し上まで

export const SHELF_DEPTH = 0.36;
export const SHELF_INNER_W = 1.5;           // 本が並ぶ幅
export const SHELF_LEVELS = 5;
export const SHELF_BASE = 0.1;
export const SHELF_PITCH = 0.48;
export const BOOKS_PER_SHELF = 32;
export const BOOK_H = 0.335;                // どの本も同じ判型
export const BOOK_D = 0.23;

// 螺旋階段（ホール中央）
export const STAIR_X = A + HALL_L / 2;      // 5.6
export const STAIR_Z = 0;
export const STAIR_R = 0.9;
export const STAIR_POST = 0.11;
export const STAIR_STEPS = 16;              // 1 回転 = 1 階
export const STAIR_ENTRY = Math.PI;         // 入口の角度（-X 側、室 r から近づく）

// ホールの扉（Z=±HALL_HW の壁）
export const BED_DOOR = { x0: 3.95, x1: 4.75, h: 2.0 };   // 寝室(+Z) / トイレ(-Z)
export const SIDE_ROOM = { x0: 3.8, x1: 4.9, depth: 1.5 };
export const PASS_DOOR = { x0: 6.55, x1: 7.25, h: 1.9 };  // 横通路への小扉
export const PASS = { x0: 6.45, x1: 7.35, h: 2.1 };       // 横通路（Z = HALL_HW .. D-HALL_HW）

// 鏡（+Z 壁、寝室扉と小扉の間）
export const MIRROR = { x: 5.62, w: 0.62, y0: 0.75, y1: 1.95 };
// 道標（鏡の向かい、-Z 壁）。左右の六角形の名を刻む真鍮の板
export const SIGN = { w: 0.92, h: 0.46, y: 1.5 };

// 棚のある 4 面（外向き法線の角度）。0° と 180° はホールへの開口。
export const SHELF_WALLS = [60, 120, 240, 300].map((d) => (d * Math.PI) / 180);
export const ALL_SIDES = [0, 60, 120, 180, 240, 300].map((d) => (d * Math.PI) / 180);

// ランプ: 向かい合う 2 面（60° と 240°）の付柱に横向きに据える
export const LAMP_LOCAL_X = 0.98;    // 壁に沿った位置
export const LAMP_INSET = 0.42;      // 壁からの張り出し
export const LAMP_Y = 2.02;          // 果実の中心高さ
export const LAMP_R = 0.085;         // 果実は球
export const LAMP_WALLS = [60, 240].map((d) => (d * Math.PI) / 180);

export function lampPositions(): [number, number, number][] {
  return LAMP_WALLS.map((phi) => {
    const nx = Math.cos(phi), nz = Math.sin(phi);
    const tx = -Math.sin(phi), tz = Math.cos(phi);
    const d = A - LAMP_INSET;
    return [nx * d + tx * LAMP_LOCAL_X, LAMP_Y, nz * d + tz * LAMP_LOCAL_X];
  });
}

export const EYE = 1.62;
export const PLAYER_R = 0.24;

// 原作の数値
export const BOOK_PAGES = 410;
export const PAGE_LINES = 40;
export const LINE_CHARS = 80;
// 22 字 + 空白・カンマ・ピリオド = 25。英文を打ち込んで検索しやすいよう、使われにくい j q x z を除いた
export const ALPHABET = 'abcdefghiklmnoprstuvwy ,.';

// 決定論的ハッシュ（32bit）
export function hash32(...xs: number[]): number {
  let h = 0x811c9dc5 | 0;
  for (const x of xs) {
    let k = (x | 0) ^ Math.imul((x / 4294967296) | 0, 0x27d4eb2d);
    k = Math.imul(k ^ (k >>> 16), 0x85ebca6b);
    k = Math.imul(k ^ (k >>> 13), 0xc2b2ae35);
    k ^= k >>> 16;
    h = Math.imul(h ^ k, 0x01000193);
    h ^= h >>> 15;
  }
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  return (h ^ (h >>> 16)) >>> 0;
}
export const hash01 = (...xs: number[]) => hash32(...xs) / 4294967296;

export function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
