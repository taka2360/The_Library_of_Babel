import { mod } from '../util/math';
import { hash01, hash32 } from '../util/random';
import { cellState, regionAt } from './anomaly';
import { THEMES } from './anomaly/theme';
import { far, trueRoom, type Far } from './far';

// 室の名と紋章。どちらも室の番号だけから決まり、同じ室はいつでも同じ名・同じ紋章になる。
// 主題のある室（真紅の六角形など）は、その主題を名乗る。画面の表示とホールの道標が、ここを読む。
//
// 場所の書き方（請求記号）は「向きの頭文字·数」を東西・南北・上下の順に並べる。中心の軸は書かない。
//   E·XII  N·III  A·IV            1 万室より内側。ローマ数字
//   E·48,210  N·7                 1 兆室より内側。算用数字
//   E·4821…9417  N·1370…0052      その外。はじめと終わりの 4 桁だけ（歩くと、終わりの桁が変わっていく）
// 桁を略した室でも、名と紋章はほかの室と同じように決まる。

const OF: [string, string][] = [
  ['眠る', 'Sleeping'], ['忘れられた', 'Forgotten'], ['沈黙の', 'Silent'], ['燃え残りの', 'Smouldering'], ['欠けた', 'Broken'], ['影のない', 'Shadowless'], ['数えられぬ', 'Uncounted'], ['伏せられた', 'Veiled'],
  ['溺れた', 'Drowned'], ['名もなき', 'Nameless'], ['青ざめた', 'Pallid'], ['遠い', 'Distant'], ['巡る', 'Circling'], ['最後の', 'Last'], ['閉ざされた', 'Sealed'], ['囁く', 'Whispering'],
  ['逆さの', 'Inverted'], ['誤植の', 'Misprinted'], ['黄昏の', 'Twilit'], ['盲いた', 'Blind'], ['待ちわびる', 'Waiting'], ['散逸した', 'Scattered'], ['冷たい', 'Cold'], ['金箔の', 'Gilded'],
  ['果てなき', 'Endless'], ['失われた', 'Lost'], ['さまよう', 'Wandering'], ['古びた', 'Ancient'], ['秘められた', 'Secret'], ['無言の', 'Wordless'], ['ほどけた', 'Unbound'], ['還らぬ', 'Unreturning'],
];
const THING: [string, string][] = [
  ['鏡', 'Mirrors'], ['司書', 'Librarians'], ['灯', 'Lamps'], ['螺旋', 'Spirals'], ['索引', 'Indexes'], ['巡礼者', 'Pilgrims'], ['砂時計', 'Hourglasses'], ['鍵', 'Keys'],
  ['句点', 'Full Stops'], ['余白', 'Margins'], ['羅針', 'Compasses'], ['預言', 'Prophecies'], ['写字生', 'Scribes'], ['迷宮', 'Labyrinths'], ['灰', 'Ashes'], ['母音', 'Vowels'],
  ['梯子', 'Ladders'], ['暗号', 'Ciphers'], ['辞書', 'Dictionaries'], ['虎', 'Tigers'], ['系図', 'Genealogies'], ['反響', 'Echoes'], ['地図', 'Maps'], ['注釈', 'Footnotes'],
  ['異端者', 'Heretics'], ['夜', 'Nights'], ['扉', 'Doors'], ['頁', 'Pages'], ['夢', 'Dreams'], ['目録', 'Catalogues'], ['弁明', 'Vindications'], ['影', 'Shadows'],
];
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

// ── 固有名 ── 「Thamur Oskandel」のような二語。形容と物の名（1,024 通り）だけでは同じ名の室が多すぎるので、これを添える。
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
  const a = OF[Math.floor(hash01(q, r, z, 611) * OF.length)], b = THING[Math.floor(hash01(q, r, z, 612) * THING.length)];
  return { ja: `${a[0]}${b[0]}の六角形`, en: `Hexagon of ${a[1]} ${b[1]}`, at };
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

// ── 紋章 ── 六角の枠の中に、六回対称で鏡映しの線を室ごとに選んで彫る
const NODES: [number, number][] = [[0.2, 0], [0.2, 30], [0.42, 0], [0.42, 30], [0.64, 0], [0.64, 15], [0.64, 30], [0.8, 0], [0.86, 30]];
const LINES: [number, number][] = [[0, 1], [0, 2], [1, 3], [0, 3], [1, 2], [2, 3], [2, 4], [2, 5], [3, 5], [3, 6], [2, 6], [3, 4], [4, 5], [5, 6], [4, 6], [4, 7], [5, 7], [5, 8], [6, 8], [7, 8], [4, 8], [6, 7]];
/** 半径 1 の六角形に収まる線（SVG と Path2D のどちらでも使える） */
export function sigil(q: number, r: number, z: number): string {
  const h = (k: number) => hash01(q, r, z, 700 + k);
  const chosen = LINES.map((l, i) => [h(i), l] as const).sort((a, b) => a[0] - b[0]).slice(0, 5 + Math.floor(h(40) * 3)).map((x) => x[1]);
  const at = (n: number, k: number, m: number) => { const [d, a] = NODES[n], t = ((k * 60 + (m ? -a : a)) * Math.PI) / 180; return `${(Math.cos(t) * d).toFixed(3)} ${(Math.sin(t) * d).toFixed(3)}`; };
  let s = '';
  for (const [a, b] of chosen) for (let k = 0; k < 6; k++) for (let m = 0; m < 2; m++) s += `M${at(a, k, m)}L${at(b, k, m)}`;
  return s;
}
export const hexPath = (d: number) => `M${[30, 90, 150, 210, 270, 330].map((a) => `${(Math.cos((a * Math.PI) / 180) * d).toFixed(3)} ${(Math.sin((a * Math.PI) / 180) * d).toFixed(3)}`).join('L')}Z`;
