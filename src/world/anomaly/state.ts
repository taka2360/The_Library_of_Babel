import type { Air } from './air';
import type { RGB } from './core';
import type { Placer } from './placer';

// 1 室ぶんの状態。異変の定義は、これを書き換えるだけでよい（描画・当たり判定・音がここを読む）。

/** 灯りが時刻や歩く人に応じて変わるときに参照できるもの */
export interface Env {
  /** 時刻（秒） */ t: number;
  /** 歩く人とこの室の中心の水平距離（m）。ほかの階なら遠い */ dist: number;
  /** この室にいるか、入ってから何秒たったか（いなければ -1） */ here: boolean; since: number;
  /** 直前の自分の足音の余韻（1 → 0）と、立ち止まっている秒数 */ step: number; still: number;
  /** この室のほうを見ているか（1 = 正面、-1 = 背後） */ gaze: number;
  /** 室の番号 */ q: number; r: number; z: number;
}

/** ランプ 1 つ。light = 照らす明るさ、look = 灯りそのものの見た目の明るさ、rgb = 色 */
export interface Lamp { light: number; look: number; rgb: RGB }
/** 灯りの動き。毎フレーム呼ばれ、写しの l を書き換える。どんな書き方をしても、変化の速さは lamps.ts が抑える */
export type Move = (l: Lamp, e: Env, i: 0 | 1) => void;

/** ランプではない光（蝋燭・扉の隙間・換気孔の底…）。位置はセル局所座標 */
export interface Glow {
  x: number; y: number; z: number; rgb: RGB;
  /** 光源の大きさ（大きいほど、近くが柔らかく照らされる） */ soft: number;
  /** 扉の隙間のように、壁の中から漏れる光（ホールの中では遮られない） */ leak?: boolean;
  /** 明るさの変化（1 = そのまま） */ move?: (e: Env) => number;
}

/** 空気の塊（霧・煙・光の柱・暗がり）。縁に向かって薄くなる楕円体 */
export interface Volume {
  x: number; y: number; z: number; rx: number; ry: number; rz: number;
  /** 中心の濃さ（1m あたり） */ density: number;
  /** 灯りに照らされる色と、みずから光る色 */ rgb: RGB; emit?: RGB;
  /** むらの強さ（0..1）と、流れる速さ */ rough?: number; flow?: number;
}

/** 降るもの・昇るもの・漂うもの */
export interface Drift {
  kind: 'paper' | 'ash' | 'snow' | 'ember' | 'glyph' | 'feather' | 'mote' | 'drop' | 'petal';
  /** 換気孔の中か、室いっぱいか */ where: 'shaft' | 'room';
  count: number; size: number;
  /** 落ちる速さ（m/s、負 = 昇る） */ fall: number;
  sway: number; spin: number; rgb: RGB;
  /** みずから光る強さ */ emit: number;
}

/** 背表紙の見え方。模様の番号は libraryMaterial.ts の spinePattern */
export interface Spines { base: RGB | null; pattern: number; p: [number, number, number]; color: RGB; emit: number; reverse: number; gilt: number }
/** 棚の本の出入り。模様の番号は libraryMaterial.ts の bookPush */
export interface Push { mode: number; amp: number; p: [number, number, number]; speed: number }

export interface Floor {
  /** 水。1 以上は一面に張った水 */ damp: number;
  /** 水たまりの細かさ（倍率）、水の色（倍率）、さざ波（倍率）、映る灯りの明るさの下限 */ scale: number; water: RGB; ripple: number; ghost: number;
  /** 床を覆うもの（砂・雪・灰…）の量と色、むらの細かさ */ cover: number; coverRgb: RGB; coverScale: number;
}

export interface RoomSound { kind: 'tick' | 'drip' | 'pages' | 'bell' | 'glass' | 'knock' | 'breath' | 'steps'; every: number; pitch: number; x: number; y: number; z: number }

/** 扉の様子（ビットの和） */
export const DOOR = { BED_OPEN: 1, WC_OPEN: 2, BED_LIGHT: 4, WC_LIGHT: 8 } as const;

export interface CellState {
  /** 見た目の細かな乱数の種（背表紙の色・床石） */ seed: number;
  lamps: [Lamp, Lamp];
  moves: Move[];
  /** ランプではない光: [閲覧室, ホール] */ glows: [Glow | null, Glow | null];
  /** 影の中の明るさ（倍率） */ ambient: number;
  /** 壁・木・石を塗る色と、塗る濃さ */ paint: RGB; painted: number;
  floor: Floor;
  spines: Spines; push: Push;
  doors: number;
  /** 階段の欠けた段（ビットの和） */ missing: number;
  volumes: Volume[];
  drifts: Drift[];
  /** この室の中だけの空気（区域の空気に上書き） */ air: Partial<Air> | null;
  sound: RoomSound | null;
  /** 小物を置く手順。室が見えたときに初めて実行される */ props: ((p: Placer) => void)[];
  /** この室にある異変の id */ odd: string[];
}

export const blankState = (seed: number): CellState => ({
  seed,
  lamps: [{ light: 1, look: 1, rgb: [1, 0.74, 0.46] }, { light: 1, look: 1, rgb: [1, 0.74, 0.46] }],
  moves: [], glows: [null, null], ambient: 1, paint: [0.5, 0.5, 0.5], painted: 0,
  floor: { damp: 0, scale: 1, water: [1, 1, 1], ripple: 1, ghost: 0, cover: 0, coverRgb: [0.5, 0.5, 0.5], coverScale: 1 },
  spines: { base: null, pattern: 0, p: [0, 0, 0], color: [0.3, 0.3, 0.3], emit: 0, reverse: 0, gilt: 1 },
  push: { mode: 0, amp: 0, p: [0, 0, 0], speed: 0 },
  doors: 0, missing: 0, volumes: [], drifts: [], air: null, sound: null, props: [], odd: [],
});

/** 光を足す。閲覧室 (0) かホール (1) の空いているほうへ。埋まっていれば何もしない */
export function addGlow(s: CellState, area: 0 | 1, g: Glow): boolean {
  if (s.glows[area]) return false;
  s.glows[area] = g;
  return true;
}
