import { Slot, coin, hsv, hue, int, lum, oneOf, real, RGB } from './core';
import type { CellState } from './state';

// 棚の異変。640 冊の数も中身も変えず、背表紙の色と、棚からの出入りだけを変える。
// 模様は render/library/ の spinePattern（book.glsl.ts）と bookPush（vert.glsl.ts）が、壁・段・巻の番号から計算する。

/** 模様の番号（book.glsl.ts の spinePattern と一致させる） */
export const PATTERN = { NONE: 0, ONE: 1, SOME: 2, STRIPE: 3, ROWS: 4, ACROSS: 5, DOWN: 6, CHECK: 7, DIAGONAL: 8, DISC: 9, RING: 10, WALL: 11, PATCHES: 12, HEXAGON: 13, WAVE: 14, COLUMN: 15, CROSS: 16 } as const;
/** 本の出入りの番号（bookPush と一致させる） */
export const PUSH = { NONE: 0, ONE: 1, SOME: 2, WAVE: 3, ROW: 4, EVERY: 5, DIAGONAL: 6, DISC: 7, COLUMN: 8 } as const;

/** 革の色: 彩度も明るさも控えめ */
const dye = (h: number, s: number, v: number): RGB => hsv(h, s, v);
const colors = { h: hue(), s: real(0.05, 0.9, 4), v: real(0.05, 0.5, 4) };
/** 下地: 混ざったまま、または 1 色にそろう */
const ground = { plain: coin(0.45), h0: hue(), s0: real(0, 0.6, 3), v0: real(0.035, 0.45, 4) };
type P3 = [number, number, number];
const paint = (s: CellState, pattern: number, p: P3, k: { h: number; s: number; v: number; plain?: boolean; h0?: number; s0?: number; v0?: number }) => {
  s.spines.base = k.plain ? dye(k.h0!, k.s0!, k.v0!) : null;
  s.spines.pattern = pattern; s.spines.p = p; s.spines.color = apart(dye(k.h, k.s, k.v), s.spines.base);
};
/** 模様の色が下地に埋もれないようにする。近すぎるときは、色みを保ったまま明るさを離す */
function apart(c: RGB, base: RGB | null): RGB {
  const a = lum(c), b = base ? lum(base) : 0.075, n = (v: RGB, l: number) => v.map((x) => x / Math.max(l, 1e-3)), d = Math.hypot(...n(c, a).map((x, i) => x - n(base ?? [0.09, 0.07, 0.05], b)[i]));
  if (Math.abs(Math.log2(a / b)) + d * 0.7 >= 1.7) return c;
  const to = b > 0.16 ? b * 0.24 : Math.max(0.3, b * 3.4), k = to / Math.max(a, 1e-3);
  return c.map((x) => Math.min(0.8, x * k)) as RGB;
}

export const SPINES = new Slot<CellState>('spines', '背表紙', () => 2)
  .add('mono', '背表紙がひと色の室', 1.6, { h: hue(), s: real(0, 0.9, 4), v: real(0.03, 0.5, 5) }, (s, k) => { s.spines.base = dye(k.h, k.s, k.v); })
  .add('odd', '一冊だけ違う', 1.5, { id: int(0, 639), ...colors, h0: hue(), s0: real(0, 0.5, 3), v0: real(0.03, 0.35, 3), lit: coin(0.3) }, (s, k) => { paint(s, PATTERN.ONE, [k.id, 0, 0], { ...k, plain: true, v: Math.max(k.v, 0.4), s: Math.max(k.s, 0.5) }); s.spines.emit = k.lit ? 0.35 : 0; })
  .add('some', 'まばらに染まった本', 1.2, { f: real(0.02, 0.45), ...colors, ...ground }, (s, k) => paint(s, PATTERN.SOME, [k.f, 0, 0], k))
  .add('stripe', '縦縞', 1, { every: int(2, 11), duty: real(0.2, 0.7, 3), ...colors, ...ground }, (s, k) => paint(s, PATTERN.STRIPE, [k.every, k.duty, 0], k))
  .add('rows', '段ごとの色', 1, { from: int(0, 4), step: int(2, 5), ...colors, ...ground }, (s, k) => paint(s, PATTERN.ROWS, [k.from, k.step, 0], k))
  .add('across', '横へ移ろう色', 1.1, { inv: coin(), pow: real(0.6, 2, 3), ...colors, h0: hue(), s0: real(0, 0.8, 3), v0: real(0.04, 0.45, 3) }, (s, k) => paint(s, PATTERN.ACROSS, [k.inv ? 1 : 0, k.pow, 0], { ...k, plain: true }))
  .add('down', '下へ沈む色', 1.1, { inv: coin(), pow: real(0.6, 2, 3), ...colors, ...ground }, (s, k) => paint(s, PATTERN.DOWN, [k.inv ? 1 : 0, k.pow, 0], k))
  .add('check', '市松', 0.9, { every: int(1, 8), ...colors, ...ground }, (s, k) => paint(s, PATTERN.CHECK, [k.every, 0, 0], k))
  .add('diagonal', '斜めの縞', 1, { every: int(6, 16), lean: int(-3, 3), ...colors, ...ground }, (s, k) => paint(s, PATTERN.DIAGONAL, [k.every, k.lean, 0], k))
  .add('disc', '背表紙に浮かぶ円', 1.2, { x: real(-0.35, 0.35, 4), y: real(0.9, 1.7, 4), r: real(0.3, 0.75, 4), ...colors, ...ground }, (s, k) => paint(s, PATTERN.DISC, [k.x, k.y, k.r], k))
  .add('ring', '背表紙に浮かぶ輪', 1.1, { x: real(-0.2, 0.2, 3), r: real(0.45, 0.85, 4), w: real(0.12, 0.28, 3), ...colors, ...ground }, (s, k) => paint(s, PATTERN.RING, [k.x, k.r, k.w], k))
  .add('wall', '一面だけ染まった棚', 1.1, { wall: int(0, 3), two: coin(0.35), ...colors, ...ground }, (s, k) => paint(s, PATTERN.WALL, [k.wall, k.two ? 1 : 0, 0], k))
  .add('patches', '染みのように広がる色', 1.2, { f: real(0.3, 0.7), size: real(0.6, 3, 4), ...colors, ...ground }, (s, k) => paint(s, PATTERN.PATCHES, [k.f, k.size, 0], k))
  .add('hexagon', '背表紙に浮かぶ六角形', 1.2, { r: real(0.4, 0.95, 4), w: real(0, 0.3, 3), ...colors, ...ground }, (s, k) => paint(s, PATTERN.HEXAGON, [k.r, k.w, 0], k))
  .add('wave', '棚を渡る波', 1, { amp: real(0.2, 0.8, 3), freq: real(1.5, 6, 4), w: real(0.16, 0.4, 3), ...colors, ...ground }, (s, k) => paint(s, PATTERN.WAVE, [k.amp, k.freq, k.w], k))
  .add('column', '一列だけ違う', 1, { vol: int(0, 31), w: int(1, 4), ...colors, ...ground }, (s, k) => paint(s, PATTERN.COLUMN, [k.vol, k.w, 0], k))
  .add('cross', '交わる線', 0.8, { w: real(0.08, 0.24, 3), ...colors, ...ground }, (s, k) => paint(s, PATTERN.CROSS, [k.w, 0, 0], k))
  .add('reverse', '背を向けた本', 1.4, { f: oneOf(0.08, 0.25, 0.5, 1) }, (s, k) => { s.spines.reverse = k.f; })
  .add('blank', '題のない本', 1.1, { plain: coin(0.5), h: hue(), s: real(0, 0.5, 3), v: real(0.04, 0.5, 4) }, (s, k) => { s.spines.gilt = 0; if (k.plain) s.spines.base = dye(k.h, k.s, k.v); })
  .add('gleam', '題だけが光る本', 1.2, { f: real(0.02, 1, 5), h: hue(), s: real(0.1, 0.8, 3), e: real(0.15, 0.6, 3) }, (s, k) => { s.spines.pattern = PATTERN.SOME; s.spines.p = [k.f, 1, 0]; s.spines.color = hsv(k.h, k.s, 0.8); s.spines.emit = k.e; s.spines.gilt = 2; });

const amp = real(0.05, 0.15, 4), speed = oneOf(0, 0, 0, 0.25, 0.5);
export const SHELVES = new Slot<CellState>('shelves', '棚の本の出入り', () => 1.3)
  .add('one', '一冊だけ引き出された本', 1.6, { id: int(0, 639), amp: real(0.08, 0.17, 3) }, (s, k) => { s.push = { mode: PUSH.ONE, amp: k.amp, p: [k.id, 0, 0], speed: 0 }; })
  .add('some', 'まちまちに飛び出した本', 1.5, { f: real(0.05, 0.7), amp, speed }, (s, k) => { s.push = { mode: PUSH.SOME, amp: k.amp, p: [k.f, 0, 0], speed: k.speed }; })
  .add('wave', '波打つ棚', 1.5, { freq: real(1, 5, 4), slant: real(-1.2, 1.2, 4), amp, speed }, (s, k) => { s.push = { mode: PUSH.WAVE, amp: k.amp, p: [k.freq, k.slant, 0], speed: k.speed }; })
  .add('row', '一段だけ飛び出した棚', 1.2, { row: int(0, 4), wall: int(0, 4), amp, in: coin(0.4) }, (s, k) => { s.push = { mode: PUSH.ROW, amp: k.in ? -0.1 : k.amp, p: [k.row, k.wall, 0], speed: 0 }; })
  .add('every', '一定の間で飛び出した本', 1.2, { n: int(2, 9), amp, in: coin(0.35), speed }, (s, k) => { s.push = { mode: PUSH.EVERY, amp: k.in ? -0.1 : k.amp, p: [k.n, 0, 0], speed: k.speed }; })
  .add('diagonal', '斜めに飛び出した本', 1, { n: int(4, 14), lean: int(1, 4), amp, speed }, (s, k) => { s.push = { mode: PUSH.DIAGONAL, amp: k.amp, p: [k.n, k.lean, 0], speed: k.speed }; })
  .add('disc', '丸くへこんだ棚', 1.2, { x: real(-0.3, 0.3, 3), y: real(1, 1.6, 3), r: real(0.35, 0.8, 4), in: coin(0.6) }, (s, k) => { s.push = { mode: PUSH.DISC, amp: k.in ? -0.12 : 0.13, p: [k.x, k.y, k.r], speed: 0 }; })
  .add('column', '縦に飛び出した一列', 1, { vol: int(0, 31), amp, speed }, (s, k) => { s.push = { mode: PUSH.COLUMN, amp: k.amp, p: [k.vol, 0, 0], speed: k.speed }; });
