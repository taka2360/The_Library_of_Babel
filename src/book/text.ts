import { ALPHABET, BOOK_PAGES, PAGE_LINES, LINE_CHARS } from '../world/layout';
import { mulberry32 } from '../util/random';
import type { Far } from '../world/far';

/** q r z は室の番号。本当の座標は、一帯の原点 far と合わせて決まる（world/far.ts） */
export interface BookId { q: number; r: number; z: number; far: Far | null; wall: number; shelf: number; vol: number }

export const PAGE_CHARS = PAGE_LINES * LINE_CHARS; // 3,200
/** 1 室 640 冊の中での通し番号 */
export const localIndex = (b: { wall: number; shelf: number; vol: number }) => b.wall * 160 + b.shelf * 32 + b.vol;

function strHash(s: string) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

/** 背表紙の文字（中身とは関係がない）。棚に並んだ本の背にも、同じ字が描かれる（render/library/vert.glsl.ts） */
export function spineTitle(b: BookId): string {
  const rnd = mulberry32(strHash(`${b.q}|${b.r}|${b.z}|${b.wall}|${b.shelf}|${b.vol}|spine`));
  const n = 3 + Math.floor(rnd() * 12);
  const letters = ALPHABET.slice(0, 22);
  let s = '';
  for (let i = 0; i < n; i++) s += letters[Math.floor(rnd() * letters.length)];
  return s;
}

/** 巨大な座標の短い表記: 123456…7890。digits = 略したときの、もとの桁数（略さなければ 0） */
export function shortCoord(s: string): { num: string; digits: number } {
  const neg = s.startsWith('-');
  const d = neg ? s.slice(1) : s;
  if (d.length <= 12) return { num: s, digits: 0 };
  return { num: `${neg ? '−' : ''}${d.slice(0, 6)}…${d.slice(-4)}`, digits: d.length };
}

export { BOOK_PAGES };
