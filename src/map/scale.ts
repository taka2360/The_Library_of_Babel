import { P, D, H, BOOK_PAGES, PAGE_LINES, LINE_CHARS, ALPHABET, BOOKS_PER_SHELF, SHELF_LEVELS } from '../world/layout';

// 巨大な数はすべて log10 の double で持つ（BigInt は不要）。

export const CHARS_PER_BOOK = BOOK_PAGES * PAGE_LINES * LINE_CHARS;                 // 1,312,000
export const LOG_BOOKS = CHARS_PER_BOOK * Math.log10(ALPHABET.length);              // ≈ 1,834,097.6
export const BOOKS_PER_ROOM = 4 * SHELF_LEVELS * BOOKS_PER_SHELF;                   // 640
export const LOG_ROOMS = LOG_BOOKS - Math.log10(BOOKS_PER_ROOM);                    // ≈ 1,834,094.8
export const LOG_SIDE = LOG_ROOMS / 3;                                              // 立方体の一辺（室数）
export const LOG_LIB_X = LOG_SIDE + Math.log10(P);
export const LOG_LIB_Z = LOG_SIDE + Math.log10(D);
export const LOG_LIB_Y = LOG_SIDE + Math.log10(H);
export const WALK_SPEED = 1.35;

export interface Landmark { name: string; log: number; note?: string }
// 大きさ（m）の目印
export const LANDMARKS: Landmark[] = [
  { name: '人', log: Math.log10(1.7) },
  { name: '閲覧室', log: Math.log10(7.2) },
  { name: '大聖堂', log: Math.log10(150) },
  { name: '都市', log: Math.log10(3e4) },
  { name: '地球', log: Math.log10(1.2742e7) },
  { name: '太陽', log: Math.log10(1.39e9) },
  { name: '太陽系', log: Math.log10(9e12), note: '海王星の軌道' },
  { name: '最も近い恒星まで', log: Math.log10(4.0e16) },
  { name: '天の川銀河', log: Math.log10(9.5e20) },
  { name: '局所銀河群', log: Math.log10(1e23) },
  { name: '観測可能な宇宙', log: Math.log10(8.8e26) },
];
export const UNIVERSE_LOG = Math.log10(8.8e26);

const SUP = '⁰¹²³⁴⁵⁶⁷⁸⁹';
export const sup = (n: number) => String(n).replace(/\d/g, (d) => SUP[+d]).replace('-', '⁻');
const commas = (n: number) => Math.floor(n).toLocaleString('en-US');
const supc = (n: number) => commas(n).replace(/\d/g, (d) => SUP[+d]);

/** log10 の値を「4.7 × 10³⁸」のような文字列に */
export function sci(log: number, digits = 1): string {
  if (log < 6) return Math.round(Math.pow(10, log)).toLocaleString('en-US');
  let e = Math.floor(log);
  let m = Math.pow(10, log - e);
  if (+m.toFixed(digits) >= 10) { m /= 10; e += 1; }
  return `${m.toFixed(digits)} × 10${supc(e)}`;
}

/** 長さ（log10 m）を読みやすい単位で */
export function lengthText(log: number): string {
  const v = (x: number) => (x >= 100 ? Math.round(x).toLocaleString('en-US') : x >= 10 ? x.toFixed(1) : x.toFixed(2));
  if (log < -1.5) return `${v(Math.pow(10, log + 3))} mm`;
  if (log < 0) return `${v(Math.pow(10, log + 2))} cm`;
  if (log < 3) return `${v(Math.pow(10, log))} m`;
  if (log < 10) return `${v(Math.pow(10, log - 3))} km`;
  if (log < 15.5) return `${v(Math.pow(10, log - Math.log10(1.496e11)))} 天文単位`;
  if (log < 24) return `${v(Math.pow(10, log - Math.log10(9.461e15)))} 光年`;
  return `${sci(log)} m`;
}

/** 秒（log10）を時間の言葉に */
export function durationText(logSec: number): string {
  const s = Math.pow(10, logSec);
  if (logSec < 1.78) return `${Math.max(1, Math.round(s))} 秒`;
  if (logSec < 3.56) return `${Math.round(s / 60)} 分`;
  if (logSec < 5.24) return `${(s / 3600).toFixed(1)} 時間`;
  if (logSec < 7.5) return `${Math.round(s / 86400).toLocaleString('en-US')} 日`;
  const logYear = logSec - Math.log10(3.156e7);
  const age = Math.log10(1.38e10);
  if (logYear < 6) return `${Math.round(Math.pow(10, logYear)).toLocaleString('en-US')} 年`;
  if (logYear < age) return `${sci(logYear)} 年`;
  return `${sci(logYear)} 年（宇宙の年齢の ${sci(logYear - age, 0)} 倍）`;
}

/** 目盛りに使う切りのいい長さ: 1, 2, 5 × 10^n */
export function niceLength(logTarget: number): number {
  const e = Math.floor(logTarget);
  const f = logTarget - e;
  const m = f < Math.log10(1.6) ? 0 : f < Math.log10(3.5) ? Math.log10(2) : f < Math.log10(7.5) ? Math.log10(5) : 1;
  return e + m;
}

/** 縮尺 1 : x（画面 1px ≈ 0.2646 mm として） */
export function ratioText(logMetersPerPx: number): string {
  const log = logMetersPerPx - Math.log10(0.0002646);
  if (log < 9) return `1 : ${Math.round(Math.pow(10, log)).toLocaleString('en-US')}`;
  return `1 : ${sci(log, 0).replace('1 × ', '')}`;
}
