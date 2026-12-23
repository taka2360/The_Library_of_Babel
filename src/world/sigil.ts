import { mod } from '../util/math';
import { hash32 } from '../util/random';
import { BARS, BEADS, CORNERS, FRAMES, HEADS, HEARTS, ICONS, PETALS, ROOTS, STEMS, WINGS } from './motifs';

// 室の紋章。六角の枠に、ゴシックの円花窓のような図を彫る。内から順に
//   芯・花弁・蕊 → 珠の輪 → 六つの図像（砂時計・鍵・目…）と、そのあいだの飾り → 隅飾り → 枠の六辺に並ぶ本の背
// を重ねる。どれも六回対称で、鏡に映しても変わらない。図柄の一覧は motifs.ts。
//
// 部品の選び方は SLOTS の数を掛け合わせただけあり、2^69 通りより多い。室の番号から 69 ビットの数を作り、それを割っていった余りで部品を選ぶ。
// 一辺 2^23 室（約 839 万室）の区画の中では、番号と 69 ビットの数とが一対一なので、同じ紋章は二つとない。
// 区画をまたぐ 2 室が同じになる見込みは 2^69（約 5.9 × 10^20）分の 1。

/** 線の種類ごとの、SVG と Path2D のどちらでも使える図。枠の頂点までを 1 とする。fill は偶奇で塗る */
export interface Sigil { line: string; fine: string; fill: string }
export const LINE_W = 0.0175, FINE_W = 0.0095;

const f = (v: number) => (Math.abs(v) < 5e-4 ? 0 : +v.toFixed(3));
const xy = (x: number, y: number) => `${f(x)} ${f(y)}`;
const polar = (r: number, deg: number): [number, number] => { const a = (deg * Math.PI) / 180; return [Math.cos(a) * r, Math.sin(a) * r]; };
/** (x, y) を中心とする n 角形。r(k) = k 番目の頂点までの長さ */
const polygon = (x: number, y: number, n: number, turn: number, r: (k: number) => number) =>
  `M${Array.from({ length: n }, (_, k) => { const [a, b] = polar(r(k), turn + (k * 360) / n); return xy(x + a, y + b); }).join('L')}Z`;
/** 直径は、丸めたあとの半径のちょうど倍にする（別々に丸めると、円がつぶれる） */
const circle = (x: number, y: number, r: number) => { const a = f(r), d = f(a * 2), half = `a${a} ${a} 0 1 0 `; return `M${xy(x - a, y)}${half}${d} 0${half}${-d} 0Z`; };
export const hexPath = (d: number) => polygon(0, 0, 6, 30, () => d);

/** 図柄（書き方は motifs.ts）を一つ彫る。turn = 向き、h = 横の半角（度）、r0..r1 = 帯、k = 帯のまんなかを中心にした大きさ */
function stamp(o: Sigil, art: string, turn: number, h: number, r0: number, r1: number, k = 1) {
  if (!art) return;
  const size = (r1 - r0) * k, at = (u: number, v: number) => polar((r0 + r1) / 2 + (u - 0.5) * size, turn + v * h * k);
  for (const part of art.split(';')) {
    const [, ink, both, body] = part.match(/^([~#]?)(\|?)(.*)$/)!, key = ink === '~' ? 'fine' : ink === '#' ? 'fill' : 'line';
    for (const side of both ? [1, -1] : [1]) for (const [, c, args] of body.matchAll(/([A-Z])([^A-Z]*)/g)) {
      const n = (args.match(/-?(?:\d*\.\d+|\d+)/g) ?? []).map(Number);
      if (c === 'Z') { o[key] += 'Z'; continue; }
      if ('MLQC'.includes(c)) { o[key] += c + Array.from({ length: n.length / 2 }, (_, i) => xy(...at(n[i * 2], n[i * 2 + 1] * side))).join(' '); continue; }
      const [x, y] = at(n[0], n[1] * side), a = n[2] * size, b = n[3] * size, to = (r: number, t: number) => { const [i, j] = polar(r, turn + t); return xy(x + i, y + j); };
      if (c === 'O') o[key] += circle(x, y, a);
      else if (c === 'H') o[key] += polygon(x, y, 6, turn, () => a);
      else if (c === 'S') o[key] += polygon(x, y, 12, turn, (i) => (i % 2 ? a / Math.sqrt(3) : a));
      else for (let i = 0; i < n[4]; i++) {
        const w = 180 / n[4], t = 2 * w * i;
        if (c === 'R') o[key] += `M${to(a, t)}L${to(b, t)}`;
        else o[key] += `${i ? '' : `M${to(a, -w)}`}Q${to(b * 1.2, t - w * 0.9)} ${to(b, t)}Q${to(b * 1.2, t + w * 0.9)} ${to(a, t + w)}${i < n[4] - 1 ? '' : 'Z'}`;
      }
    }
  }
}

// ── 部品の数 ── 並びや数を変えると、すべての室の紋章が変わる
const CORE_R = [0.105, 0.125, 0.145], FLOWER_R = [0.285, 0.31, 0.335], BEAD_N = 3, BOOK_N = 10, BOOK_H = [0.02, 0.039, 0.058];
const RIM = 0.755, HEX = 0.895;
/** 終わりのほうは選ばれ方が偏る（最後の一冊は、いちばん高くならない）ので、目立たない本の背を最後にする */
const SLOTS = [HEARTS, CORE_R, PETALS, STEMS, FLOWER_R, ...Array(BEAD_N).fill(BEADS), ICONS, FRAMES, ROOTS, HEADS, BARS, CORNERS, WINGS, [0, 1], ...Array(BOOK_N).fill(BOOK_H)].map((a) => a.length);

/** 部品の番号（SLOTS の順）から、図を組み立てる */
function compose(parts: number[]): Sigil {
  const o: Sigil = { line: '', fine: '', fill: '' };
  let i = 0;
  const pick = <T>(all: readonly T[]) => all[parts[i++]];
  const six = (art: string, turn: number, h: number, r0: number, r1: number, k?: number) => { for (let t = 0; t < 360; t += 60) stamp(o, art, turn + t, h, r0, r1, k); };
  /** 頂点の向きから、左右へ off 度ずつ離して置く */
  const twelve = (art: string, off: number, h: number, r0: number, r1: number) => { six(art, 30 - off, h, r0, r1); six(art, 30 + off, h, r0, r1); };

  const heart = pick(HEARTS), r1 = pick(CORE_R), petal = pick(PETALS), stem = pick(STEMS), r2 = pick(FLOWER_R), r3 = r2 + 0.045;
  stamp(o, heart, 30, 0, 0, r1);
  six(petal, 30, 27, r1 + 0.012, r2 - 0.012);
  six(stem, 0, 6, r1 + 0.02, r2 - 0.012);
  o.line += circle(0, 0, r2); o.fine += circle(0, 0, r3);
  for (let k = 0; k < BEAD_N; k++) twelve(pick(BEADS), ((k + 0.5) * 30) / BEAD_N, 15 / BEAD_N, r2, r3);

  const g0 = r3 + 0.015, g1 = RIM - 0.024, icon = pick(ICONS), frame = pick(FRAMES);
  six(frame.d, 30, frame.h, g0, g1); six(icon, 30, 16, g0, g1, frame.k);
  six(pick(ROOTS), 0, 7, g0, g1); six(pick(HEADS), 0, 7, g0, g1);
  twelve(pick(BARS), 18.5, 4, g0, g1);
  o.line += circle(0, 0, RIM);

  six(pick(CORNERS), 30, 6, RIM + 0.016, HEX - 0.02); six(pick(WINGS), 30, 6, RIM + 0.016, HEX - 0.02);
  if (pick([false, true])) o.fine += circle(0, 0, RIM - 0.016);
  o.line += hexPath(HEX);
  // 本の背。題の画面の紋（ui/emblem.ts）と同じく、枠から内へ、高さをまちまちに並べる
  const wall = Math.cos(Math.PI / 6) * 0.985;
  for (let k = 0; k < BOOK_N; k++) {
    const h = pick(BOOK_H), off = ((k + 0.5) / BOOK_N) * 0.455;
    for (let t = 0; t < 360; t += 60) for (const side of [off, -off]) {
      const [nx, ny] = polar(1, t), at = (d: number) => xy(nx * d - ny * side, ny * d + nx * side);
      o.line += `M${at(wall)}L${at(wall - h)}`;
    }
  }
  return o;
}

const BITS = 23, SIDE = 2 ** BITS;
/** 番号から、23 ビットずつ三つに分けた 69 ビットの数へ。どの段も、残りの二つから決まる数を一つに重ねるだけなので、逆にたどれる（= 区画の中では重ならない）。混ぜ方は区画ごとに変わる */
function scramble(q: number, r: number, z: number): [number, number, number] {
  const at = [q, r, z].map((v) => v + SIDE / 2), block = at.map((v) => Math.floor(v / SIDE));
  let [a, b, c] = at.map((v) => mod(v, SIDE));
  for (let k = 0; k < 9; k++) [a, b, c] = [b, c, a ^ (hash32(700 + k, ...block, b, c) >>> (32 - BITS))];
  return [a, b, c];
}
/** 三つに分けた数を、部品の数で順に割っていき、余りを部品の番号とする */
function digits(n: number[]): number[] {
  return SLOTS.map((m) => { let rest = 0; n = n.map((w) => { const v = rest * SIDE + w; rest = v % m; return Math.floor(v / m); }); return rest; });
}

export const sigil = (q: number, r: number, z: number): Sigil => compose(digits(scramble(q, r, z)));
/** SVG に入れる紋章。色は color に従う。w = 線の太さの倍率 */
export function sigilSvg(q: number, r: number, z: number, w = 1): string {
  const s = sigil(q, r, z), stroke = 'fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"';
  return `<path d="${s.line}" ${stroke} stroke-width="${f(LINE_W * w)}"/><path d="${s.fine}" ${stroke} stroke-width="${f(FINE_W * w)}" opacity=".75"/><path d="${s.fill}" fill="currentColor" stroke="none" fill-rule="evenodd"/>`;
}
