import { hash32, mulberry32 } from '../layout';
import type { Air } from './air';

// 異変と空気の拡張基盤。
//
//  ・Slot … 異変の「枠」（灯り、床、背表紙、小物の並び…）。ひとつの室で、いくつもの枠が同時に選ばれて重なる
//  ・Def  … 枠の中の 1 種類。名前・出やすさ・調整値（Knob）・中身（apply）だけを書けばよい
//  ・Knob … 数・位置・色・角度などの調整値。室ごとに座標から決まる
//
// 乱数はすべて「座標 × 名前」から引く。だから
//  ・同じ座標の室は、いつ訪れても同じ姿になる
//  ・種類や調整値をあとから足しても、すでにある室の姿は（新しい種類が当たった室を除いて）変わらない
// そのかわり、公開したあとで id を変えると、その種類の現れる場所が変わる。

const NAMES = new Map<string, number>();
export function nameHash(s: string): number {
  let h = NAMES.get(s);
  if (h === undefined) {
    h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
    NAMES.set(s, (h |= 0));
  }
  return h;
}

/** 戻った室で、調整値ひとつひとつが変わっている割合 */
const CHANGE = 0.4;

/** ある場所のさいころ。名前ごとに決まった目が出る */
export class Dice {
  constructor(readonly q: number, readonly r: number, readonly z: number, readonly salt = 0, readonly epoch = 0) {}

  /** 0..1 */
  at(name: string): number { return hash32(this.q, this.r, this.z, this.salt, nameHash(name)) / 4294967296; }

  /** at と同じだが、戻った室（epoch > 0）では、ときどき違う目になる */
  again(name: string): number {
    const n = nameHash(name);
    for (let e = this.epoch; e > 0; e--) {
      if (hash32(this.q, this.r, this.z, this.salt, n, e, 1) / 4294967296 < CHANGE) return hash32(this.q, this.r, this.z, this.salt, n, e) / 4294967296;
    }
    return this.at(name);
  }

  sub(name: string): Dice { return new Dice(this.q, this.r, this.z, hash32(this.salt, nameHash(name)) | 0, this.epoch); }

  /** 細かな散らばりに使う、続けて引ける乱数 */
  rng(name: string): () => number { return mulberry32(Math.floor(this.again(name) * 4294967295)); }

  /**
   * 重みに従って 1 つ選ぶ。候補ごとに独立の目を出して最小のものを取るので、
   * 候補を増やしても、新しい候補が勝った場所以外の結果は変わらない
   */
  pick<T extends { id: string }>(list: readonly T[], weight: (x: T) => number, name = 'pick'): T | null {
    let best: T | null = null, key = Infinity;
    for (const x of list) {
      const k = this.key(x.id, weight(x), name);
      if (k < key) { key = k; best = x; }
    }
    return best;
  }
  /** pick の順位づけに使う値（小さいほど先に選ばれる） */
  key(id: string, w: number, name: string): number {
    return w > 0 ? -Math.log(this.again(`${name}/${id}`) + 1e-12) / w : Infinity;
  }
}

// ── 調整値 ──
export interface Knob<T> {
  /** 見分けのつく段階の数。組み合わせの総数を見積もるためだけに使う */
  steps: number;
  /** 0..1 の目 → 値 */
  at(h: number): T;
}
export type Knobs = Record<string, Knob<any>>;
export type Rolled<K extends Knobs> = { [P in keyof K]: K[P] extends Knob<infer T> ? T : never };

export const real = (a: number, b: number, steps = 6): Knob<number> => ({ steps, at: (h) => a + (b - a) * h });
export const int = (a: number, b: number): Knob<number> => ({ steps: b - a + 1, at: (h) => a + Math.min(b - a, Math.floor(h * (b - a + 1))) });
/** 小さいほうに寄った整数（たいていは少なく、ときどき多い） */
export const few = (a: number, b: number): Knob<number> => ({ steps: b - a + 1, at: (h) => a + Math.min(b - a, Math.floor(Math.pow(h, 1.8) * (b - a + 1))) });
/** 角度（ひと回り） */
export const turn = (steps = 16): Knob<number> => real(0, Math.PI * 2, steps);
/** 色相（ひと回り） */
export const hue = (a = 0, b = 1, steps = 0): Knob<number> => ({ steps: steps || Math.max(3, Math.round(Math.abs(b - a) * 18)), at: (h) => (a + (b - a) * h + 1) % 1 });
export const coin = (p = 0.5): Knob<boolean> => ({ steps: 2, at: (h) => h < p });
export const oneOf = <T>(...xs: T[]): Knob<T> => ({ steps: xs.length, at: (h) => xs[Math.min(xs.length - 1, Math.floor(h * xs.length))] });

export function roll<K extends Knobs>(knobs: K, d: Dice, over?: Record<string, unknown>): Rolled<K> {
  const out: Record<string, unknown> = {};
  for (const k in knobs) out[k] = over && k in over ? over[k] : knobs[k].at(d.again(k));
  return out as Rolled<K>;
}
export const stepsOf = (knobs: Knobs) => Object.values(knobs).reduce((a, k) => a * k.steps, 1);

// ── 枠と定義 ──
/** 定義の中身や出やすさが参照できる、その場所の情報 */
export interface Ctx { q: number; r: number; z: number; /** 変化の強さ（はじめの六角形のまわりは 0） */ calm: number; air: Air }

export interface Def<S> {
  id: string;
  /** 日本語の名前（一覧用） */
  name: string;
  weight(c: Ctx): number;
  /** 見分けのつく姿の数 */
  steps: number;
  apply(s: S, c: Ctx, d: Dice, over?: Record<string, unknown>): void;
}

export class Slot<S> {
  readonly defs: Def<S>[] = [];
  /** weight = ほかの枠と比べた選ばれやすさ */
  constructor(readonly id: string, readonly name: string, readonly weight: (c: Ctx) => number = () => 1) {}

  add<K extends Knobs>(
    id: string, name: string, weight: number | ((c: Ctx) => number), knobs: K,
    apply: (s: S, k: Rolled<K>, c: Ctx, rnd: () => number, d: Dice) => void, extraSteps = 1,
  ): this {
    const full = `${this.id}.${id}`;
    if (this.defs.some((d) => d.id === full)) throw new Error(`異変の id が重複しています: ${full}`);
    this.defs.push({
      id: full, name, steps: stepsOf(knobs) * extraSteps,
      weight: typeof weight === 'number' ? () => weight : weight,
      apply: (s, c, d, over) => { const e = d.sub(full); apply(s, roll(knobs, e, over), c, e.rng('~'), e); },
    });
    return this;
  }
  pick(c: Ctx, d: Dice): Def<S> | null { return d.sub(this.id).pick(this.defs, (x) => x.weight(c)); }
}

/** 組み合わせの総数の見積もり（常用対数）。枠どうしは独立に重なるので、枠ごとの数を掛け合わせる */
export function countCombos(slots: Slot<any>[]): { log10: number; defs: number; bySlot: { id: string; name: string; defs: number; log10: number }[] } {
  const bySlot = slots.map((s) => ({ id: s.id, name: s.name, defs: s.defs.length, log10: Math.log10(1 + s.defs.reduce((a, d) => a + d.steps, 0)) }));
  return { log10: bySlot.reduce((a, s) => a + s.log10, 0), defs: bySlot.reduce((a, s) => a + s.defs, 0), bySlot };
}

// ── 小さな道具 ──
export type RGB = [number, number, number];
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const clamp = (x: number, a = 0, b = 1) => Math.max(a, Math.min(b, x));
export const smooth = (a: number, b: number, x: number) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
export const lum = (c: readonly number[]) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
export function hsv(h: number, s: number, v: number): RGB {
  const f = (n: number) => { const k = (n + h * 6) % 6; return v - v * s * clamp(Math.min(k, 4 - k)); };
  return [f(5), f(3), f(1)];
}
/** 灯りの色。色相が違っても同じ明るさに見えるようにそろえる（もとの琥珀は色相 0.086・彩度 0.54） */
export function lightColor(h: number, s: number): RGB {
  const c = hsv(((h % 1) + 1) % 1, clamp(s), 1), k = 0.775 / lum(c);
  return [Math.min(c[0] * k, 2.3), Math.min(c[1] * k, 2.3), Math.min(c[2] * k, 2.3)];
}
