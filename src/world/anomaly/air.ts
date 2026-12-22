import { clamp, lerp, smooth } from '../../util/math';
import { hash01 } from '../../util/random';
import { Dice, Knob, RGB, lightColor, real, stepsOf } from './core';

// 区域の空気。数十室ごとに違う「気候」があり、境い目ではなめらかに混ざる。
//
// 新しい空気を足すには、下の REGIONS に 1 行足すだけでよい（幅を書くと、その中のどこかに場所ごとに決まる）。
// 新しい種類の量を足すには、Air と NEUTRAL に項目を足し、使う側（app/atmosphere.ts, ambience.ts など）で読む。

/** 区域の広さ（室・回廊・階） */
const SCALE_R = 20, SCALE_Q = 14, SCALE_Z = 9;
/** はじめの六角形からこの室数までは元の姿のまま。CALM_OUT にかけて変化を強める */
const CALM_IN = 4, CALM_OUT = 14;

/** ある場所の空気。すべて数値なので、区域どうしを混ぜたり、室ごとに上書きしたりできる */
export interface Air {
  /** ランプの明るさ（倍率）と色 */ light: number; r: number; g: number; b: number;
  /** 室ごとの色相のばらつき */ spread: number;
  /** 霧の濃さ（2 の何乗倍か。負 = 澄んで遠くまで見える）と、霧の明るさ（倍率）・色 */ haze: number; fr: number; fg: number; fb: number;
  /** ランプのまわりの光の散り方（倍率） */ glow: number;
  /** 影の中の明るさ（倍率） */ ambient: number;
  /** 遠くほど色が抜ける度合い */ desat: number;
  /** 画面全体の彩度（1 = そのまま） */ sat: number;
  /** 湿り */ damp: number;
  /** 散らかり */ disorder: number;
  /** 弱った灯りの多さ（倍率） */ weak: number;
  /** 異変の多さ（倍率） */ odd: number;
  /** 埃の量（倍率）、落ちる速さ（負 = 昇る）、横へ流れる速さ */ dust: number; fall: number; drift: number;
  /** 遠い音楽が聞こえるか */ music: number;
  /** 低音の高さ（0.5 = もとの高さ） */ tone: number;
  /** 響き（倍率）、ランプの唸り（倍率）、空気のざわめき（倍率） */ echo: number; hum: number; wind: number;
}
const AMBER = lightColor(0.0864, 0.54);
export const NEUTRAL: Air = {
  light: 1, r: 1, g: 0.74, b: 0.46, spread: 0, haze: 0, fr: 1, fg: 1, fb: 1, glow: 1, ambient: 1, desat: 0.75, sat: 1,
  damp: 0, disorder: 0, weak: 1, odd: 1, dust: 1, fall: 1, drift: 0, music: 0, tone: 0.5, echo: 1, hum: 1, wind: 1,
};
export const AIR_KEYS = Object.keys(NEUTRAL) as (keyof Air)[];

type Range = number | [number, number];
/** 区域の空気の書き方。書かなかったものは、もとの空気のまま */
interface Spec {
  /** 灯りの色相・彩度・明るさ */ hue?: Range; tint?: Range; light?: Range;
  /** 霧の明るさ（倍率）・色相・彩度。色相を書かなければ灯りの色に染まる */ fog?: Range; fogHue?: Range; fogTint?: Range;
  spread?: Range; haze?: Range; glow?: Range; ambient?: Range; desat?: Range; sat?: Range; damp?: Range; disorder?: Range; weak?: Range; odd?: Range;
  dust?: Range; fall?: Range; drift?: Range; music?: Range; tone?: Range; echo?: Range; hum?: Range; wind?: Range;
}
export interface Region { id: string; name: string; weight: number; steps: number; knobs: Record<string, Knob<number>>; make(d: Dice): Air }

const PLAIN: (keyof Air & keyof Spec)[] = ['light', 'spread', 'haze', 'glow', 'ambient', 'desat', 'sat', 'damp', 'disorder', 'weak', 'odd', 'dust', 'fall', 'drift', 'music', 'tone', 'echo', 'hum', 'wind'];

function region(id: string, name: string, weight: number, spec: Spec): Region {
  const knobs: Record<string, Knob<number>> = {};
  for (const k in spec) { const v = spec[k as keyof Spec]!; knobs[k] = typeof v === 'number' ? { steps: 1, at: () => v } : real(v[0], v[1], 4); }
  return {
    id, name, weight, knobs, steps: stepsOf(knobs),
    make(d) {
      const e = d.sub(id), k = (n: keyof Spec, or: number) => (knobs[n] ? knobs[n].at(e.at(n)) : or);
      const a: Air = { ...NEUTRAL };
      const c: RGB = spec.hue === undefined && spec.tint === undefined ? AMBER : lightColor(k('hue', 0.0864), k('tint', 0.54));
      [a.r, a.g, a.b] = c;
      for (const n of PLAIN) a[n] = k(n, NEUTRAL[n]);
      const fog = k('fog', 1);
      // 霧の色: 指定がなければ灯りの色に染まる（もとの霧の色に対する倍率で持つ）
      const f = spec.fogHue === undefined ? c.map((v, i) => v / AMBER[i]) : lightColor(k('fogHue', 0), k('fogTint', 0.3)).map((v, i) => v / [1, 0.8, 0.6][i] / 0.95);
      a.fr = fog * f[0]; a.fg = fog * f[1]; a.fb = fog * f[2];
      return a;
    },
  };
}

// 区域の空気の一覧（id, 名前, 出やすさ, 中身）
export const REGIONS: Region[] = [
  region('amber', '琥珀', 5, { light: [0.85, 1.1], haze: [-0.2, 0.3], disorder: [0, 0.5], tone: [0.35, 0.65] }),
  region('dusk', '薄暮', 2.4, { tint: [0.55, 0.7], light: [0.36, 0.6], haze: [0, 0.6], weak: [1, 2], tone: [0.2, 0.45] }),
  region('pale', '褪色', 2.2, { hue: [0.28, 0.42], tint: [0.08, 0.2], light: [0.7, 0.95], haze: [0, 0.5], desat: 0.9, tone: [0.5, 0.75] }),
  region('clear', '澄明', 1.8, { light: [0.95, 1.15], haze: [-1.6, -0.8], glow: [0.4, 0.7], dust: [0.2, 0.5], echo: [1.1, 1.4] }),
  region('mist', '霧', 1.8, { tint: [0.2, 0.4], light: [0.8, 1.1], haze: [1, 1.8], fog: [2.5, 5], glow: [1.8, 3], damp: [0.3, 0.7], echo: [0.5, 0.8], wind: [1.2, 1.6] }),
  region('milk', '乳白', 1, { hue: [0.08, 0.14], tint: [0.05, 0.15], light: [1.1, 1.4], haze: [1.3, 2], fog: [6, 11], glow: [2, 3], dust: [0.1, 0.4], echo: [0.4, 0.7], tone: [0.7, 0.9] }),
  region('soot', '煤', 1.3, { hue: [0.05, 0.075], tint: [0.65, 0.8], light: [0.55, 0.8], haze: [0.9, 1.6], fog: [0.6, 1.2], glow: [1.4, 2.2], dust: [1.6, 2.6], desat: 0.95, disorder: [0.3, 0.7], tone: [0.15, 0.35] }),
  region('moon', '月明かり', 1.6, { hue: [0.57, 0.63], tint: [0.3, 0.55], light: [0.45, 0.75], haze: [-0.6, 0.2], glow: [1, 1.8], sat: [0.75, 0.95], tone: [0.55, 0.8], echo: [1, 1.3] }),
  region('seabed', '水底', 1.2, { hue: [0.44, 0.52], tint: [0.45, 0.75], light: [0.6, 0.85], haze: [0.7, 1.4], fog: [2, 4], glow: [1.5, 2.5], damp: [0.6, 1], dust: [1.5, 2.5], fall: [-1.4, -0.5], echo: [0.6, 0.9], hum: [0.4, 0.7], tone: [0.15, 0.35] }),
  region('rose', '薔薇色', 1, { hue: [0.93, 0.99], tint: [0.3, 0.5], light: [0.7, 0.95], haze: [0, 0.7], fog: [1, 2.5], glow: [1.2, 2], tone: [0.55, 0.75] }),
  region('noon', '白昼', 1.1, { hue: [0.1, 0.14], tint: [0.05, 0.2], light: [1.5, 2.1], haze: [-1, -0.2], ambient: [1.8, 3], dust: [0.4, 0.8], hum: [1.4, 2], tone: [0.7, 0.95] }),
  region('ember', '熾火', 1.2, { hue: [0.015, 0.045], tint: [0.75, 0.9], light: [0.45, 0.7], haze: [0.2, 0.9], glow: [1.4, 2.4], fall: [-1, -0.2], dust: [1, 1.8], tone: [0.1, 0.3], hum: [1.1, 1.5] }),
  region('moss', '苔', 1.1, { hue: [0.24, 0.32], tint: [0.4, 0.62], light: [0.55, 0.85], haze: [0.2, 0.8], fog: [1, 2], damp: [0.5, 0.95], echo: [0.6, 0.9], tone: [0.3, 0.5] }),
  region('violet', '菫', 0.9, { hue: [0.72, 0.8], tint: [0.3, 0.55], light: [0.55, 0.8], haze: [0, 0.6], glow: [1.2, 2], tone: [0.6, 0.85], music: [0.3, 1] }),
  region('sepia', '古写真', 1.2, { hue: [0.09, 0.12], tint: [0.35, 0.5], light: [0.75, 1], haze: [0.3, 0.9], fog: [1.5, 3], sat: [0.35, 0.6], dust: [1.4, 2.2], music: [0.5, 1], disorder: [0.2, 0.6] }),
  region('ink', '墨', 1, { tint: [0.35, 0.6], light: [0.5, 0.75], haze: [1, 1.7], fog: [0.05, 0.25], glow: [0.3, 0.7], ambient: [0.3, 0.6], tone: [0.05, 0.25], echo: [1.1, 1.5], weak: [1.2, 2.2] }),
  region('frost', '霜', 1.1, { hue: [0.52, 0.58], tint: [0.12, 0.3], light: [0.85, 1.2], haze: [-1.2, -0.4], glow: [0.6, 1], ambient: [1.2, 1.8], echo: [1.3, 1.7], hum: [0.5, 0.8], tone: [0.75, 1], dust: [0.4, 0.8] }),
  region('sand', '砂塵', 1, { hue: [0.1, 0.13], tint: [0.55, 0.7], light: [0.7, 0.95], haze: [0.8, 1.5], fog: [2, 4], dust: [2.4, 3.4], drift: [0.15, 0.5], wind: [1.6, 2.4], disorder: [0.3, 0.6] }),
  region('ash', '灰', 1.1, { tint: [0.15, 0.3], light: [0.55, 0.8], haze: [0.5, 1.1], fog: [1.5, 3], fogHue: [0.05, 0.12], fogTint: [0, 0.12], sat: [0.4, 0.65], dust: [1.8, 2.8], fall: [1.6, 2.8], echo: [0.5, 0.8] }),
  region('rain', '雨上がり', 1.2, { hue: [0.5, 0.58], tint: [0.1, 0.22], light: [0.7, 0.95], haze: [-0.7, 0], damp: [0.75, 1], dust: [0.1, 0.4], wind: [0.6, 0.9], tone: [0.5, 0.7] }),
  region('sulfur', '硫黄', 0.7, { hue: [0.16, 0.2], tint: [0.55, 0.75], light: [0.65, 0.9], haze: [0.5, 1.2], fog: [1.5, 3], weak: [1.5, 3], hum: [1.3, 1.8] }),
  region('hush', '綿', 1, { tint: [0.35, 0.5], light: [0.6, 0.85], haze: [0.3, 0.8], echo: [0.05, 0.25], hum: [0.1, 0.35], wind: [0.2, 0.5], dust: [0.6, 1.2], fall: [0, 0.2] }),
  region('vault', '石室', 1.1, { hue: [0.55, 0.62], tint: [0.08, 0.2], light: [0.5, 0.75], haze: [-0.3, 0.3], echo: [1.5, 2], wind: [1.2, 1.8], damp: [0.2, 0.5], tone: [0.1, 0.3] }),
  region('fever', '微熱', 0.9, { hue: [0.02, 0.06], tint: [0.35, 0.5], light: [0.9, 1.25], haze: [0.3, 0.9], fog: [2, 4], glow: [2, 3.4], tone: [0.45, 0.6], hum: [1.2, 1.7] }),
  region('aurora', '極光', 0.7, { hue: [0.36, 0.48], tint: [0.45, 0.7], light: [0.55, 0.8], spread: [0.12, 0.3], haze: [-0.6, 0.2], glow: [1.4, 2.2], tone: [0.7, 0.95], music: [0, 0.8] }),
  region('carnival', '祭りのあと', 0.6, { hue: [0.02, 0.12], tint: [0.6, 0.8], light: [0.55, 0.8], spread: [0.4, 0.5], disorder: [0.6, 1], music: [0.8, 1], dust: [1, 1.6] }),
  region('office', '黄いろい廊下', 1, { hue: [0.135, 0.16], tint: [0.3, 0.45], light: [1.2, 1.6], haze: [-0.4, 0.2], ambient: [2, 3.2], hum: [2, 2.8], weak: [1.4, 2.4], dust: [0.3, 0.6], damp: [0.1, 0.5], tone: [0.55, 0.7], echo: [0.5, 0.8] }),
  region('fluor', '蛍光', 0.9, { hue: [0.42, 0.48], tint: [0.05, 0.16], light: [1.1, 1.5], haze: [-0.8, -0.2], ambient: [1.8, 2.8], hum: [1.8, 2.6], weak: [2, 3.4], sat: [0.7, 0.9] }),
  region('eclipse', '蝕', 0.7, { hue: [0.03, 0.06], tint: [0.55, 0.75], light: [0.2, 0.36], haze: [-0.3, 0.4], glow: [1.8, 3], ambient: [0.5, 0.8], sat: [0.6, 0.85], tone: [0, 0.2], echo: [1.2, 1.6], odd: [1.2, 1.8] }),
  region('cellar', '地下蔵', 1.2, { hue: [0.07, 0.09], tint: [0.55, 0.65], light: [0.4, 0.6], damp: [0.4, 0.8], haze: [0.2, 0.7], echo: [0.8, 1.1], wind: [1.3, 1.9], disorder: [0.4, 0.8], tone: [0.15, 0.35] }),
  region('dawn', '夜明け前', 1.1, { hue: [0.6, 0.67], tint: [0.18, 0.35], light: [0.3, 0.5], haze: [0.3, 1], fog: [3, 6], fogHue: [0.58, 0.64], fogTint: [0.3, 0.5], ambient: [1.6, 2.6], tone: [0.45, 0.65], music: [0, 0.6] }),
  region('gold', '黄金', 0.8, { hue: [0.11, 0.13], tint: [0.62, 0.78], light: [0.95, 1.25], haze: [0.2, 0.8], fog: [2, 4], glow: [2, 3.2], dust: [1.6, 2.6], fall: [0, 0.3], tone: [0.6, 0.8] }),
  region('jade', '翡翠', 0.7, { hue: [0.38, 0.44], tint: [0.3, 0.5], light: [0.7, 0.95], haze: [-0.8, 0], ambient: [1.1, 1.6], echo: [1.1, 1.5], tone: [0.6, 0.8] }),
  region('grey', '無彩', 0.8, { tint: [0.02, 0.1], hue: [0.55, 0.65], light: [0.7, 0.95], sat: [0.05, 0.25], haze: [0, 0.7], desat: 1, tone: [0.3, 0.5], echo: [0.7, 1] }),
  region('gale', '風の道', 0.9, { light: [0.7, 0.9], haze: [-0.2, 0.4], wind: [2.4, 3.4], dust: [1.4, 2.2], drift: [0.6, 1.3], disorder: [0.6, 1], weak: [1.6, 2.6] }),
  region('stopped', '止まった空気', 0.8, { light: [0.75, 1], haze: [-0.4, 0.3], dust: [2, 3.2], fall: 0, wind: [0.05, 0.2], hum: [0, 0.15], echo: [0.8, 1.1], tone: [0.5, 0.5] }),
  region('rising', '昇る塵', 0.8, { hue: [0.09, 0.15], tint: [0.3, 0.5], light: [0.8, 1.05], dust: [1.8, 2.8], fall: [-3, -1.4], haze: [0, 0.5], tone: [0.7, 0.95] }),
  region('decay', '朽ちゆく一帯', 1, { tint: [0.5, 0.65], light: [0.3, 0.55], weak: [3, 5], disorder: [0.7, 1], damp: [0.2, 0.6], dust: [1.4, 2], odd: [1.3, 2], tone: [0.1, 0.3] }),
  region('tidy', '片づいた一帯', 0.9, { tint: [0.4, 0.5], light: [1, 1.2], weak: [0, 0.2], disorder: [0, 0.05], dust: [0.1, 0.3], odd: [0.3, 0.6], haze: [-0.8, -0.2], echo: [1.1, 1.4] }),
];

// ── 区域の並び ──
// 空間を区域の大きさの升に分け、升ごとに中心をずらして置く。近い区域ほど強く混ざる
interface Site { x: number; y: number; w: number; air: Air; id: string }
const sites = new Map<string, Site>();
function site(i: number, j: number, k: number): Site {
  const key = `${i},${j},${k}`;
  let s = sites.get(key);
  if (!s) {
    if (sites.size > 4000) sites.clear();
    const d = new Dice(j, i, k, 9001);
    const reg = d.pick(REGIONS, (x) => x.weight)!;
    sites.set(key, (s = { x: i + 0.15 + 0.7 * d.at('x'), y: j + 0.15 + 0.7 * d.at('y'), w: k + 0.15 + 0.7 * d.at('w'), air: reg.make(d), id: reg.id }));
  }
  return s;
}

const lattice = new Map<string, number>();
function noise(x: number, y: number, z: number, ch: number) {
  const at = (i: number, j: number, k: number) => {
    const key = `${i},${j},${k},${ch}`;
    let v = lattice.get(key);
    if (v === undefined) { if (lattice.size > 8000) lattice.clear(); lattice.set(key, (v = hash01(i, j, k, 9101 + ch))); }
    return v;
  };
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  const s = (t: number) => t * t * (3 - 2 * t), fx = s(x - ix), fy = s(y - iy), fz = s(z - iz);
  const e = (dy: number, dz: number) => lerp(at(ix, iy + dy, iz + dz), at(ix + 1, iy + dy, iz + dz), fx);
  return lerp(lerp(e(0, 0), e(1, 0), fy), lerp(e(0, 1), e(1, 1), fy), fz);
}

/** 変化の強さ。はじめの六角形のまわりは 0 */
export const calm = (q: number, r: number, z: number) => smooth(CALM_IN, CALM_OUT, Math.hypot(q, r, z));

/** 区域の空気。座標は小数でもよい（歩いているあいだ、なめらかに変わる） */
export function airAt(q: number, r: number, z: number): Air {
  const c = calm(q, r, z), out: Air = { ...NEUTRAL };
  if (c <= 0) return out;
  const x = r / SCALE_R + 0.37, y = q / SCALE_Q + 0.61, w = z / SCALE_Z + 0.23;
  const i0 = Math.floor(x), j0 = Math.floor(y), k0 = Math.floor(w);
  const near: [number, Air][] = [];
  let sum = 0;
  for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) {
    const s = site(i0 + i, j0 + j, k0 + k);
    const g = Math.exp(-9 * ((s.x - x) ** 2 + (s.y - y) ** 2 + (s.w - w) ** 2));
    if (g > 1e-5) { near.push([g, s.air]); sum += g; }
  }
  const blend: Air = { ...NEUTRAL };
  if (sum > 0) for (const key of AIR_KEYS) { let v = 0; for (const [g, a] of near) v += g * a[key]; blend[key] = v / sum; }
  // 区域の中でも、明るさ・霞・散らかりはゆっくり波打つ
  const n = (ch: number) => noise(x * 2.3, y * 2.3, w * 2.3, ch) - 0.5;
  blend.light *= 1 + 0.5 * n(1);
  blend.haze += 0.8 * n(2);
  blend.damp = clamp(blend.damp + 0.5 * n(3));
  blend.disorder = clamp(blend.disorder + 0.6 * n(4));
  blend.music = Math.max(blend.music, smooth(0.1, 0.24, n(5)));
  blend.tone = clamp(blend.tone + 0.3 * n(6));
  for (const key of AIR_KEYS) out[key] = lerp(NEUTRAL[key], blend[key], c);
  return out;
}
/** その場所でいちばん強い区域（開発用） */
export function regionAt(q: number, r: number, z: number): Region | null {
  if (calm(q, r, z) <= 0) return null;
  const x = r / SCALE_R + 0.37, y = q / SCALE_Q + 0.61, w = z / SCALE_Z + 0.23;
  let best: Site | null = null, bd = 9;
  for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) {
    const s = site(Math.floor(x) + i, Math.floor(y) + j, Math.floor(w) + k), d = (s.x - x) ** 2 + (s.y - y) ** 2 + (s.w - w) ** 2;
    if (d < bd) { bd = d; best = s; }
  }
  return REGIONS.find((g) => g.id === best!.id)!;
}
