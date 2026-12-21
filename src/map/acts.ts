import { P, D, H } from '../world/layout';
import { UNIVERSE_LOG, LOG_LIB_X, CHARS_PER_BOOK } from './scale';

// マップの章立て。値はすべて「画面の幅」の log10(m)。
// 引いていくと七つの層を通り抜け、層が変わるたびに章の題が出る。

export interface Act { n: string; title: string; en: string; from: number; line: string }

export const ACTS: Act[] = [
  { n: 'Ⅰ', title: '閲覧室', en: 'THE HEXAGON', from: -Infinity, line: '四つの壁に五段の書棚、一段に三十二冊。あなたの立つ一室。' },
  { n: 'Ⅱ', title: '回廊', en: 'THE GALLERIES', from: 2.3, line: 'どの六角形も、ほかのすべてと同じ形をしている。' },
  { n: 'Ⅲ', title: '区画', en: 'THE STACKS', from: 4.3, line: '十室ずつ区切って数える。桁が一つ上がるたび、区画は千倍になる。' },
  { n: 'Ⅳ', title: '天球', en: 'THE KNOWN COSMOS', from: 9, line: '地球も太陽も銀河も、この図書館の区画の一つにすぎない。' },
  { n: 'Ⅴ', title: '宇宙の外', en: 'BEYOND THE OBSERVABLE', from: 27.5, line: '観測可能な宇宙が、画面の一画素より小さくなる。図書館はまだ続く。' },
  { n: 'Ⅵ', title: '数の深淵', en: 'THE ABYSS OF NUMBER', from: 120, line: 'もう長さを比べるものがない。残っているのは、桁の数だけ。' },
  { n: 'Ⅶ', title: '全体', en: 'THE TOTALITY', from: 6000, line: '見てきたすべてが、光の一粒になる。その全体もまた、もっと大きな全体の一粒。' },
];

export function actAt(logW: number) {
  let i = 0;
  for (let k = 0; k < ACTS.length; k++) if (logW >= ACTS[k].from) i = k;
  return i;
}

/** 画面の幅の立方体に入る閲覧室の数（log10） */
export const roomsInCube = (logW: number) => 3 * logW - Math.log10(P * D * H);
const atRooms = (logN: number) => (logN + Math.log10(P * D * H)) / 3;

export const PLANCK_LOG = Math.log10(1.616e-35);
/** 宇宙をプランク長まで縮める入れ子 1 段ぶんの桁数（≈ 61.7） */
export const NEST = UNIVERSE_LOG - PLANCK_LOG;
export const PAGE_CHARS = 3200;   // 40 行 × 80 字

export interface Milestone { at: number; head: string; body: string }

export const MILESTONES: Milestone[] = [
  { at: atRooms(Math.log10(8.1e9)), head: '閲覧室 80 億', body: '画面の幅の立方体に入る閲覧室が、地球の人口に並んだ。一人に一室。' },
  { at: atRooms(22), head: '閲覧室 10²²', body: '観測可能な宇宙の恒星の数ほど。星の一つ一つに、六角形が一室ずつ。' },
  { at: atRooms(50), head: '閲覧室 10⁵⁰', body: '地球をつくる原子の数ほど。' },
  { at: atRooms(80), head: '閲覧室 10⁸⁰', body: '観測可能な宇宙のすべての原子に、一室ずつ。' },
  { at: atRooms(100), head: '閲覧室 10¹⁰⁰', body: 'グーゴル。名前のついた、最も有名な大きな数を越えた。' },
  { at: atRooms(185), head: '閲覧室 10¹⁸⁵', body: '観測可能な宇宙を、プランク体積の粒で隙間なく埋めた数。物理で数えられるものは、ここで尽きる。' },
  { at: UNIVERSE_LOG + NEST, head: 'プランクの入れ子', body: '宇宙をプランク長まで縮め、その粒を並べてもう一つ宇宙をつくった。その宇宙より、まだ大きい。' },
  { at: 1000, head: '幅は 1,001 桁', body: '画面の幅をメートルで書き下すと、数字だけで 1,001 桁。本の行（一行 80 字）にして 12 行半。' },
  { at: PAGE_CHARS, head: '一頁', body: '画面の幅を書き下すと、数字だけで本の一頁（3,200 字）が埋まる。' },
  { at: 100000, head: '十万桁', body: '幅を書き下すと 31 頁。数を書くだけで、一冊の本の一割近い。' },
];

/** 図書館の一辺を書き下したときの頁数 */
export const LIB_DIGITS = Math.floor(LOG_LIB_X) + 1;
export const LIB_PAGES = LIB_DIGITS / PAGE_CHARS;
export const LIB_BOOK_FRACTION = LIB_DIGITS / CHARS_PER_BOOK;
