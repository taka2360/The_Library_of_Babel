import { mod } from '../util/math';
import { hash32 } from '../util/random';
import { cellState, regionAt } from './anomaly';
import { THEMES } from './anomaly/theme';
import { far, trueRoom, type Far } from './far';
import { OF, THING } from './words';

// 室の名と請求記号。名は室の番号だけから決まり、同じ室はいつでも同じ名になる（紋章は sigil.ts）。
// 主題のある室（真紅の六角形など）は、その主題を名乗る。画面の表示とホールの道標が、ここを読む。
//
// 場所の書き方（請求記号）は「向きの頭文字·数」を東西・南北・上下の順に並べる。中心の軸は書かない。
//   E·XII  N·III  A·IV            1 万室より内側。ローマ数字
//   E·48,210  N·7                 1 兆室より内側。算用数字
//   E·4821…9417  N·1370…0052      その外。はじめと終わりの 4 桁だけ（歩くと、終わりの桁が変わっていく）
// 桁を略した室でも、名はほかの室と同じように決まる。

const THEME_EN: Record<string, string> = {
  crimson: 'The Crimson Hexagon', seabed: 'The Sunken Room', winter: 'The Room of Snow', study: "Someone's Study", stopped: 'The Stopped Hour', vigil: 'The Long Vigil', blank: 'The White Room', burnt: 'The Burnt Room',
  garden: 'The Room of Petals', letters: 'The Unravelling Letters', moonlit: 'The Moonlit Room', measure: 'The Measured Room', collector: "The Collector's Room", tidal: 'The Tidal Room', upside: 'The Room Upside Down', golden: 'The Golden Room',
  waiting: 'The Waiting Room', cave: 'The Cavern', nursery: 'The Little Room', theatre: 'The Fallen Curtain', gone: 'The Departed', chapel: 'The Chapel of Lamps', flood: 'The Drowned Lights',
};
const REGION_EN: Record<string, string> = {
  amber: 'The Amber Reaches', dusk: 'The Dusk', pale: 'The Faded Stacks', clear: 'The Clear Air', mist: 'The Mists', milk: 'The Milk-White Deep', soot: 'The Soot', moon: 'The Moonlit Stacks', seabed: 'The Sea Floor', rose: 'The Rose Stacks',
  noon: 'The High Noon', ember: 'The Embers', moss: 'The Moss', violet: 'The Violet Stacks', sepia: 'The Old Photograph', ink: 'The Ink', frost: 'The Frost', sand: 'The Sandstorm', ash: 'The Ashfall', rain: 'After the Rain',
  sulfur: 'The Sulphur Stacks', hush: 'The Hush', vault: 'The Stone Vaults', fever: 'The Fever', aurora: 'The Aurora', carnival: 'After the Carnival', office: 'The Yellow Corridors', fluor: 'The Pale Tubes', eclipse: 'The Eclipse', cellar: 'The Cellars',
  dawn: 'Before Dawn', gold: 'The Golden Stacks', jade: 'The Jade Stacks', grey: 'The Colourless', gale: 'The Path of Wind', stopped: 'The Still Air', rising: 'The Rising Dust', decay: 'The Decay', tidy: 'The Orderly Stacks',
};

// ── 呼び名 ── 「Hexagon of Veiled Hourglasses」のような、形容と物の名（words.ts、262,144 通り）。
// 室に斜めの格子で番号を振る。同じ番号の室は、どの向きへも 71 室より近くには来ず、東西・南北・上下のどれか一つにまっすぐ進むあいだは、
// すべてを使い切るまで現れない。番号の並びが名に見えないように、重なりを作らない混ぜ方でかき混ぜてから、二語にする
const CALLS = OF.length * THING.length, STEP_R = 221325, STEP_Z = 16461;
function callName(q: number, r: number, z: number): { ja: string; en: string } {
  const n = mod(q + mod(r * STEP_R, CALLS) + mod(z * STEP_Z, CALLS), CALLS);
  let a = Math.floor(n / THING.length), b = n % THING.length;
  for (let k = 0; k < 4; k++) { a = (a + hash32(611, k, b)) % OF.length; b = (b + hash32(612, k, a)) % THING.length; }
  return { ja: `${OF[a].ja}${THING[b].ja}の六角形`, en: `Hexagon of ${OF[a].en} ${THING[b].en}` };
}

// ── 固有名 ── 「Thamur Oskandel」のような二語。呼び名だけでは、遠くの室と同じになりうるので、これを添える。
// 一語は 子音・母音・子音・母音・語尾 の五つを並べたもので、819,200 通り。子音と母音が交互なので、違う並びが同じ綴りになることはない。
// 並びを変えると、すべての室の名が変わる。字は、この図書館の 22 字だけを使う（j q x z はない）
const HEAD = 'b bl br d dr f fl gl gr h k kh kr l m n p ph pr r s sh sk st t th tr v vr w y sl'.split(' ');
const MID = 'b br d dr f fr k kr l ll lb ld lk lm ln lr lt lv lth m mb mbr mn mp mr n nd ndr nn nk ns nt nth ng ngr p pr ph r rb rd rk rl rm rn rr rs rsh rt rth rv s sh sk sp st str t th thr tr v vr w'.split(' ');
const TAIL = ['', 'n', 'r', 'l', 'm', 's', 'th', 'nd', 'rn', 'st', 'ld', 'sh', 'rd', 'ns', 'ls', 'v'], VOWEL = 'aeiou';
const WORDS = HEAD.length * 5 * MID.length * 5 * TAIL.length;
function word(n: number): string {
  const take = (k: number) => { const i = n % k; n = Math.floor(n / k); return i; };
  const s = HEAD[take(HEAD.length)] + VOWEL[take(5)] + MID[take(MID.length)] + VOWEL[take(5)] + TAIL[n];
  return s[0].toUpperCase() + s.slice(1);
}
/** 一辺がこの室数の区画（東西 92 km・南北 73 km・上下 25 km）の中では、固有名は決して重ならない */
const BLOCK = 8192;
/** 区画の中での通し番号を、重なりを作らない混ぜ方（ファイステル構造）でかき混ぜて、二語にする。混ぜ方は区画ごとに変わる */
function properName(q: number, r: number, z: number): string {
  const at = [q, r, z].map((v) => v + BLOCK / 2), [bq, br, bz] = at.map((v) => Math.floor(v / BLOCK)), [x, y, w] = at.map((v) => mod(v, BLOCK));
  const n = (x * BLOCK + y) * BLOCK + w; // < 2^39 < WORDS²
  let a = Math.floor(n / WORDS), b = n % WORDS;
  for (let k = 0; k < 6; k++) [a, b] = [b, (a + hash32(620 + k, bq, br, bz, b)) % WORDS];
  return `${word(a)} ${word(b)}`;
}

/** at = 固有名。en は同じものがほかの室にもあるが、at と合わせれば、まず重ならない */
export interface RoomName { ja: string; en: string; at: string }
export const fullName = (n: RoomName) => (n.at ? `${n.en}, ${n.at}` : n.en);

export function roomName(q: number, r: number, z: number): RoomName {
  if (!q && !r && !z) return { ja: 'はじめの六角形', en: 'The First Hexagon', at: '' };
  const at = properName(q, r, z);
  const theme = cellState(q, r, z).odd.find((o) => o.startsWith('theme.'));
  if (theme) { const id = theme.slice(6), n = THEMES_JA(id); if (n && THEME_EN[id]) return { ja: n, en: THEME_EN[id], at }; }
  return { ...callName(q, r, z), at };
}
const THEMES_JA = (id: string) => THEMES.find((t) => t.id === id)?.name;

/** 区域の名。はじめの六角形のまわりには、まだ空気の違いがない */
export function regionName(q: number, r: number, z: number): { id: string; ja: string; en: string } {
  const g = regionAt(q, r, z);
  return g ? { id: g.id, ja: g.name, en: REGION_EN[g.id] ?? g.id } : { id: 'first', ja: 'はじまりの一帯', en: 'The Quiet Centre' };
}

// ── 方角 ── yaw 0（-Z）を北とする。室は東西、回廊は南北、階は上下に並ぶ
export interface Axis { /** 数。中心なら空 */ num: string; /** 途中を略したときの、もとの桁数 */ digits: number; en: string; sign: number }
export function axes(q: number, r: number, z: number, f: Far | null = far()): [Axis, Axis, Axis] {
  const t = trueRoom({ q, r, z }, f);
  const ax = (v: string, en: string): Axis => {
    const s = v === '0' ? 0 : v[0] === '-' ? -1 : 1, m = s < 0 ? v.slice(1) : v, long = m.length > 12;
    return { num: m.length < 5 ? roman(Number(m)) : long ? `${m.slice(0, 4)}…${m.slice(-4)}` : Number(m).toLocaleString('en-US'), digits: long ? m.length : 0, sign: s, en: s ? en.split(' ')[s > 0 ? 0 : 1] : 'Origin' };
  };
  return [ax(t.r, 'East West'), ax(t.q, 'South North'), ax(t.z, 'Above Below')];
}
/** 階の目盛りに書く番号。遠い一帯では、終わりの 3 桁だけ（場所が狭いので、符号も略す） */
export function floorText(z: number): string {
  const f = far(), v = f ? trueRoom({ q: 0, r: 0, z }, f).z : String(z), m = v.replace('-', '');
  return m.length > 6 ? `…${m.slice(-3)}` : (v[0] === '-' ? '−' : '') + m;
}
const ROMAN: [number, string][] = [[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']];
/** ローマ数字。4000 からは古い書き方にならい、千の位を M の前に掛ける（4,234 = IV·M·CCXXXIV）。0 は書けないので空 */
export function roman(v: number): string {
  let n = Math.abs(v), s = '';
  if (n >= 4000) return `${roman(Math.floor(n / 1000))}·M${n % 1000 ? `·${roman(n % 1000)}` : ''}`;
  for (const [k, t] of ROMAN) while (n >= k) { s += t; n -= k; }
  return s;
}
/** 請求記号を一行で書くとき。中心なら空 */
export const bearing = (q: number, r: number, z: number, f: Far | null = far()) => axes(q, r, z, f).filter((a) => a.sign).map((a) => `${a.en[0]}·${a.num}`).join('  ');
export const placeLine = (q: number, r: number, z: number, f: Far | null = far()) => [fullName(roomName(q, r, z)), bearing(q, r, z, f)].filter(Boolean).join('　');
