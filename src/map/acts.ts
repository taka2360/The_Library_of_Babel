import { P, D, H } from '../world/layout';
import { UNIVERSE_LOG, LOG_LIB_X } from './scale';

// マップの章立て。値はすべて「画面の幅」の log10(m)。
// 引いていくと七つの層を通り抜け、層が変わるたびに章の題が出る。

/** 題と一言は辞書の act.<id> と act.<id>.line。en は日本語の題に添える欧文 */
export interface Act { n: string; id: 'hexagon' | 'galleries' | 'stacks' | 'cosmos' | 'beyond' | 'abyss' | 'totality'; en: string; from: number }

export const ACTS: Act[] = [
  { n: 'Ⅰ', id: 'hexagon', en: 'THE HEXAGON', from: -Infinity },
  { n: 'Ⅱ', id: 'galleries', en: 'THE GALLERIES', from: 2.3 },
  { n: 'Ⅲ', id: 'stacks', en: 'THE STACKS', from: 4.3 },
  { n: 'Ⅳ', id: 'cosmos', en: 'THE KNOWN COSMOS', from: 9 },
  { n: 'Ⅴ', id: 'beyond', en: 'BEYOND THE OBSERVABLE', from: 27.5 },
  { n: 'Ⅵ', id: 'abyss', en: 'THE ABYSS OF NUMBER', from: 120 },
  { n: 'Ⅶ', id: 'totality', en: 'THE TOTALITY', from: 6000 },
];

export function actAt(logW: number) {
  let i = 0;
  for (let k = 0; k < ACTS.length; k++) if (logW >= ACTS[k].from) i = k;
  return i;
}

/** 画面の幅の立方体に入る閲覧室の数（log10） */
const atRooms = (logN: number) => (logN + Math.log10(P * D * H)) / 3;

const PLANCK_LOG = Math.log10(1.616e-35);
/** 宇宙をプランク長まで縮める入れ子 1 段ぶんの桁数（≈ 61.7） */
export const NEST = UNIVERSE_LOG - PLANCK_LOG;
export const PAGE_CHARS = 3200;   // 40 行 × 80 字

/** 見出しと本文は辞書の mile.<id> と mile.<id>.body */
export interface Milestone { at: number; id: 'population' | 'stars' | 'earthAtoms' | 'atoms' | 'googol' | 'planckVolume' | 'planckNest' | 'digits1001' | 'page' | 'digits100k' }

export const MILESTONES: Milestone[] = [
  { at: atRooms(Math.log10(8.1e9)), id: 'population' },
  { at: atRooms(22), id: 'stars' },
  { at: atRooms(50), id: 'earthAtoms' },
  { at: atRooms(80), id: 'atoms' },
  { at: atRooms(100), id: 'googol' },
  { at: atRooms(185), id: 'planckVolume' },
  { at: UNIVERSE_LOG + NEST, id: 'planckNest' },
  { at: 1000, id: 'digits1001' },
  { at: PAGE_CHARS, id: 'page' },
  { at: 100000, id: 'digits100k' },
];

/** 図書館の一辺を書き下したときの頁数 */
export const LIB_DIGITS = Math.floor(LOG_LIB_X) + 1;
export const LIB_PAGES = LIB_DIGITS / PAGE_CHARS;
