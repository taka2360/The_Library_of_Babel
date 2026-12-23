import { t } from '../i18n';
import type { Way } from '../world/far';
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

/** 名は辞書の land.<id>（札）と landOf.<id>（文の中） */
export type LandId = 'person' | 'room' | 'cathedral' | 'city' | 'earth' | 'sun' | 'solarSystem' | 'nearestStar' | 'milkyWay' | 'localGroup' | 'universe';
export interface Landmark { id: LandId; log: number }
// 大きさ（m）の目印
export const LANDMARKS: Landmark[] = [
  { id: 'person', log: Math.log10(1.7) },
  { id: 'room', log: Math.log10(7.2) },
  { id: 'cathedral', log: Math.log10(150) },
  { id: 'city', log: Math.log10(3e4) },
  { id: 'earth', log: Math.log10(1.2742e7) },
  { id: 'sun', log: Math.log10(1.39e9) },
  { id: 'solarSystem', log: Math.log10(9e12) }, // 海王星の軌道
  { id: 'nearestStar', log: Math.log10(4.0e16) },
  { id: 'milkyWay', log: Math.log10(9.5e20) },
  { id: 'localGroup', log: Math.log10(1e23) },
  { id: 'universe', log: Math.log10(8.8e26) },
];
export const UNIVERSE_LOG = Math.log10(8.8e26);

const SUP = '⁰¹²³⁴⁵⁶⁷⁸⁹';
/** 桁区切りつきの上付き数字 */
export const supNum = (n: number) => (n < 0 ? '⁻' : '') + Math.abs(n).toLocaleString('en-US').replace(/\d/g, (d) => SUP[+d]);

/** log10 の値を「4.7 × 10³⁸」のような文字列に */
export function sci(log: number, digits = 1): string {
  if (log < 6) return Math.round(Math.pow(10, log)).toLocaleString('en-US');
  let e = Math.floor(log);
  let m = Math.pow(10, log - e);
  if (+m.toFixed(digits) >= 10) { m /= 10; e += 1; }
  return `${m.toFixed(digits)} × 10${supNum(e)}`;
}

/** 長さ（log10 m）を読みやすい単位で */
export function lengthText(log: number): string {
  const v = (x: number) => (x >= 100 ? Math.round(x).toLocaleString('en-US') : x >= 10 ? x.toFixed(1) : x.toFixed(2));
  if (log < -1.5) return `${v(Math.pow(10, log + 3))} mm`;
  if (log < 0) return `${v(Math.pow(10, log + 2))} cm`;
  if (log < 3) return `${v(Math.pow(10, log))} m`;
  if (log < 10) return `${v(Math.pow(10, log - 3))} km`;
  if (log < 15.5) return t('unit.au', v(Math.pow(10, log - Math.log10(1.496e11))));
  if (log < 24) return t('unit.lightYears', v(Math.pow(10, log - Math.log10(9.461e15))));
  return `${sci(log)} m`;
}

/** 秒（log10）を時間の言葉に */
export function durationText(logSec: number): string {
  const s = Math.pow(10, logSec);
  if (logSec < 1.78) return t('unit.sec', String(Math.max(1, Math.round(s))));
  if (logSec < 3.56) return t('unit.min', String(Math.round(s / 60)));
  if (logSec < 5.24) return t('unit.hours', (s / 3600).toFixed(1));
  if (logSec < 7.5) return t('unit.days', Math.round(s / 86400).toLocaleString('en-US'));
  const logYear = logSec - Math.log10(3.156e7);
  const age = Math.log10(1.38e10);
  if (logYear < 6) return t('unit.years', Math.round(Math.pow(10, logYear)).toLocaleString('en-US'));
  if (logYear < age) return t('unit.years', sci(logYear));
  return t('unit.yearsOfUniverse', sci(logYear), sci(logYear - age, 0));
}

/** 上下の隔たり。fromHere = 「ここから」を添える */
export function floorsText(w: Partial<Pick<Way, 'sy' | 'lf'>>, fromHere = false): string {
  if (!w.sy) return t('floors.same');
  const up = w.sy > 0;
  return t(fromHere ? (up ? 'floors.upHere' : 'floors.downHere') : up ? 'floors.up' : 'floors.down', sci(w.lf ?? 0));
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
