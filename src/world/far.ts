import { t } from '../i18n';
import type { FindRef } from '../state/persist';
import { D, H, P } from './layout';

// 遠い室の座標。
//
// 検索で見つかる本は、座標が約 61 万桁の室にある。そのままでは数として持てないので、
//   本当の座標 = 原点（10 進の文字列）+ 番号（ふつうの整数）
// に分ける。館内を作る側（室の姿・名・灯り・霧・当たり判定…）も、歩く人の位置も、番号だけを見る。
// 本当の座標がいるのは、請求記号を書くときと、本の中身を計算するときだけ。
//
// 番号は、本当の座標を MOD で割った余り。どこから来ても同じ室は同じ番号になるので、姿も名も変わらない。
// MOD は切りのよくない素数にして、10^100 のような座標が「はじめの六角形」のそっくりさんにならないようにしてある。
// 中心から MOD 室より内側は、原点を 0 とする（座標がそのまま番号になる）。

export interface Room { q: number; r: number; z: number }
/** 本当の座標（10 進の文字列） */
export interface TrueRoom { q: string; r: string; z: string }

/** どうやってその一帯へ来たか。座標は長すぎて URL に入らないので、共有するときは、これを渡して計算し直してもらう */
export type Via =
  | ({ kind: 'coord' } & TrueRoom)                 // 打ち込んだ座標（1e600000 のような短い書き方のまま）
  | { kind: 'lot'; lot: string }                   // くじ
  | { kind: 'find'; ref: FindRef; wall: number; shelf: number; vol: number; page: number; start: number; len: number }; // 探した本

/** 遠い一帯。q r z = 原点、at = 着いた室の番号 */
export interface Far extends TrueRoom { id: number; at: Room; via: Via }

const MOD = 1_999_999_973;

let now: Far | null = null;
/** いまいる一帯。近く（番号がそのまま座標）なら null */
export const far = () => now;
export const setFar = (f: Far | null) => { now = f; };

// ── 10 進の文字列の足し算 ── 15 桁ずつに区切って計算する
const W = 15, E = 1e15;
const magOf = (s: string) => (s[0] === '-' ? s.slice(1) : s);
function chunks(s: string) { const d: number[] = []; for (let e = s.length; e > 0; e -= W) d.push(Number(s.slice(Math.max(0, e - W), e))); return d; }
function unchunk(d: number[]) {
  let i = d.length - 1;
  while (i > 0 && !d[i]) i--;
  const s = [String(d[i])];
  while (i-- > 0) s.push(String(d[i]).padStart(W, '0'));
  return s.join('');
}
export function plus(a: string, b: string): string {
  const na = a[0] === '-', nb = b[0] === '-';
  let x = chunks(magOf(a)), y = chunks(magOf(b)), neg = na, k = 0;
  const out: number[] = [];
  if (na === nb) {
    for (let i = 0; i < Math.max(x.length, y.length) || k; i++) { const v = (x[i] ?? 0) + (y[i] ?? 0) + k; k = v >= E ? 1 : 0; out.push(v - k * E); }
  } else {
    let c = x.length - y.length;
    for (let i = x.length - 1; i >= 0 && !c; i--) c = x[i] - y[i];
    if (c < 0) { [x, y] = [y, x]; neg = nb; }
    for (let i = 0; i < x.length; i++) { const v = x[i] - (y[i] ?? 0) - k; k = v < 0 ? 1 : 0; out.push(v + k * E); }
  }
  const s = unchunk(out);
  return neg && s !== '0' ? `-${s}` : s;
}
const minus = (a: string, b: string) => plus(a, b[0] === '-' ? b.slice(1) : `-${b}`);

/** s + n。繰り上がりが下の 15 桁に収まるあいだは、そこだけを書き換える（室を移るたびに呼ぶので） */
function shift(s: string, n: number): string {
  if (s === '0') return String(n);
  const neg = s[0] === '-', cut = s.length - W, t = Number(s.slice(Math.max(neg ? 1 : 0, cut))) + (neg ? -n : n);
  if (cut <= 1 || t < 0 || t >= E) return plus(s, String(n));
  return s.slice(0, cut) + String(t).padStart(W, '0');
}

/** 番号から、本当の座標へ */
export const trueRoom = (o: Room, f: Far | null): TrueRoom =>
  f ? { q: shift(f.q, o.q), r: shift(f.r, o.r), z: shift(f.z, o.z) } : { q: String(o.q), r: String(o.r), z: String(o.z) };

function split(s: string): [base: string, n: number] {
  const m = magOf(s);
  if (m.length < 11 && Number(m) < MOD) return ['0', Number(s)];
  let v = 0;
  for (let i = 0, e = m.length % 6 || 6; i < m.length; i = e, e += 6) v = (v * 1e6 + Number(m.slice(i, e))) % MOD;
  if (s[0] === '-' && v) v = MOD - v;
  return [plus(s, String(-v)), v];
}
let ids = 0;
/** 本当の座標から、番号と一帯へ */
export function locate(t: TrueRoom, via: Via): { room: Room; far: Far | null } {
  const [q, r, z] = [split(t.q), split(t.r), split(t.z)], room = { q: q[1], r: r[1], z: z[1] };
  if (q[0] === '0' && r[0] === '0' && z[0] === '0') return { room, far: null };
  return { room, far: { id: Date.now() + ++ids, q: q[0], r: r[0], z: z[0], at: room, via } };
}

// ── 遠さ ── 巨大でも扱えるように、符号と log10(m) で持つ
/** x = 東、z = 南、y = 上。ld は直線の距離。同じ室なら -∞ */
export interface Way { sx: number; lx: number; sz: number; lz: number; sy: number; ly: number; ld: number; /** 階の差（log10） */ lf: number }

function size(s: string): [sign: number, log: number] {
  const m = magOf(s);
  if (m === '0') return [0, -Infinity];
  return [s[0] === '-' ? -1 : 1, Math.log10(Number(m.slice(0, 17))) + Math.max(0, m.length - 17)];
}
function logHypot(ls: number[]) {
  const m = Math.max(...ls);
  return Number.isFinite(m) ? m + 0.5 * Math.log10(ls.reduce((s, l) => s + 10 ** (2 * (l - m)), 0)) : m;
}
export function way(from: TrueRoom, to: TrueRoom): Way {
  const [sz, q] = size(minus(to.q, from.q)), [sx, r] = size(minus(to.r, from.r)), [sy, lf] = size(minus(to.z, from.z));
  const lx = r + Math.log10(P), lz = q + Math.log10(D), ly = lf + Math.log10(H);
  return { sx, lx, sz, lz, sy, ly, lf, ld: logHypot([lx, lz, ly]) };
}

// ── 請求記号の打ち込み ──
export type AxisKey = 'r' | 'q' | 'z';
/** 向きを表す字: [正, 負] */
const SIDES: Record<AxisKey, [string, string]> = { r: ['E東', 'W西'], q: ['S南', 'N北'], z: ['A上', 'B下'] };
const ROMAN: Record<string, number> = { M: 1000, D: 500, C: 100, L: 50, X: 10, V: 5, I: 1 };
function unroman(s: string): number {
  const big = s.match(/^([IVXLCDM]+)·M(?:·([IVXLCDM]+))?$/); // IX·M·XII = 9,012
  if (big) return unroman(big[1]) * 1000 + (big[2] ? unroman(big[2]) : 0);
  let v = 0;
  for (let i = 0; i < s.length; i++) { const a = ROMAN[s[i]], b = ROMAN[s[i + 1]] ?? 0; v += a < b ? -a : a; }
  return v;
}
/** これより桁の多い座標は、館の外 */
const MAX_DIGITS = 611_366;

/** 一つの軸の座標を読む。-12、E·XII、東 1,234、10^100、3e20 など。short = URL に入れる短い書き方。読めなければ、わけを返す */
export function parseAxis(input: string, axis: AxisKey): { value: string; short: string } | { error: string } {
  let s = input.normalize('NFKC').replace(/[\s,_、]/g, '').replace(/[−‐–—ー]/g, '-').replace(/[・･•]/g, '·').replace(/[×✕]/g, 'x');
  if (!s || s === 'O') return { value: '0', short: '0' };
  if (/…|\.\.\./.test(s)) return { error: t('coord.elided') };
  let neg = false;
  const head = s[0].toUpperCase(), side = SIDES[axis].findIndex((t) => t.includes(head));
  if (side >= 0) { neg = side === 1; s = s.slice(1).replace(/^·/, ''); }
  else if (/^.·?[+-]?[\dIVXLCDM]/i.test(s) && Object.values(SIDES).flat().some((t) => t.includes(head))) return { error: t('coord.otherAxis', s[0]) };
  if (/^[+-]/.test(s)) { if (s[0] === '-') neg = !neg; s = s.slice(1); }
  let mag: string, short: string;
  const pow = s.match(/^(?:(\d+)x)?10\^(\d+)$/i), exp = s.match(/^(\d+)e(\d+)$/i), up = s.toUpperCase();
  if (pow || exp) {
    const m = ((pow ? pow[1] : exp![1]) ?? '1').replace(/^0+(?=\d)/, ''), k = Number(pow ? pow[2] : exp![2]);
    if (m === '0') return { value: '0', short: '0' };
    if (m.length + k > MAX_DIGITS) return { error: t('coord.beyond') };
    mag = m + '0'.repeat(k); short = `${m}e${k}`;
  } else if (/^\d+$/.test(s)) mag = short = s.replace(/^0+(?=\d)/, '');
  else if (/^[IVXLCDM]+(·[IVXLCDM]+)*$/.test(up)) mag = short = String(unroman(up));
  else return { error: t('coord.unreadable') };
  if (mag.length > MAX_DIGITS) return { error: t('coord.beyond') };
  const sign = neg && mag !== '0' ? '-' : '';
  return { value: sign + mag, short: sign + short };
}

/** 「E·XII  N·III  A·IV」のように、向きのついた座標が二つ以上並んでいたら、欄ごとに分ける */
export function parseAddress(text: string): Partial<Record<AxisKey, string>> | null {
  const out: Partial<Record<AxisKey, string>> = {};
  for (const [part] of text.normalize('NFKC').matchAll(/[EWNSAB東西南北上下][^EWNSAB東西南北上下]*/g)) {
    const axis = (['r', 'q', 'z'] as const).find((k) => SIDES[k].some((t) => t.includes(part[0])))!;
    if (/[\dIVXLCDM]/.test(part.slice(1))) out[axis] = part.trim();
  }
  return Object.keys(out).length >= 2 ? out : null;
}
