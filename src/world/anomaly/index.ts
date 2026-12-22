import { A, BOOK_D, BOOK_H, D, P, hash01 } from '../layout';
import { hexPoint } from '../geo';
import { AIR_KEYS, Air, REGIONS, airAt, calm, regionAt } from './air';
import { SHELVES, SPINES } from './books';
import { Ctx, Def, Dice, Slot, countCombos, lerp, lightColor, smooth } from './core';
import { EVENTS } from './events';
import { DOORS, FLOOR, MARKS, SOUND, STAIRS, WALLS } from './ground';
import { HAZE, MOTES, SHAFT, SHAFT_SPAN } from './haze';
import { ITEMS } from './items';
import { LAYOUTS } from './layouts';
import { GLOW, LIGHT, PULSE } from './light';
import { Placer, Prop, RAIL_TOP, railPoint } from './placer';
import { CellState, blankState } from './state';
import { THEMES, Theme } from './theme';
import { HALLSCENE, HALLTRACE, SCENE, THINGS, TRACE, arrangeWith } from './things';

// 室の状態を座標から決める。描画・当たり判定・音は、すべてここを参照する。
// 同じ座標なら常に同じ結果になる（共有 URL の先でも同じ室が見える）。
// 例外は revisit だけで、しばらくぶりに戻った室の小物が、その場限りで変わっていることがある。

export type { Air } from './air';
export type { CellState } from './state';
export { calm, regionAt } from './air';

// ── 頻度（調整はここだけで済むように）──
// 種類をいくら増やしても頻度は変わらない。先に「あるか」を決め、そのあとで「どれか」を選ぶ
/** 異変のある室の割合。区域の空気（air.odd）で増減する */
const ODD_RATE = 1 / 7;
/** ひとつあった室に、もうひとつ重なる割合（最大 ODD_MAX） */
const ODD_MORE = 0.4, ODD_MAX = 4;
/** いくつもの異変がひとつの場面になっている室の割合 */
const THEME_RATE = 1 / 60;
/** 換気孔の異変: 柱（回廊・室）ごと、SHAFT_SPAN 階ごとに決める */
const SHAFT_RATE = 1 / 26;
/** 弱ったランプの割合 */
const WEAK_LAMP = 0.08;
/** 日常の痕跡（小さな置き忘れ）の割合: 片づいた一帯、散らかった一帯で足されるぶん */
const TRACE_ROOM = [0.2, 0.28], TRACE_HALL = [0.1, 0.2];
/** 戻った室の小物が変わっている割合と、そのために目を離している必要のある秒数 */
export const REVISIT_RATE = 1 / 6, REVISIT_SEC = 45;
/** ランプは決して消えない（「不十分で、絶えることのない」光） */
export const LAMP_MIN = 0.05;

/** 室の異変の枠。並びは重ねる順（後のものが前のものの上に乗る） */
const LOOKS: Slot<CellState>[] = [WALLS, LIGHT, PULSE, GLOW, HAZE, MOTES, FLOOR, MARKS, SPINES, SHELVES, DOORS, STAIRS, SOUND];
const PLACED: Slot<CellState>[] = [SCENE, HALLSCENE];
const TRACES: Slot<CellState>[] = [TRACE, HALLTRACE];
export const SLOTS_ODD = [...LOOKS, ...PLACED];
const ALL = [...SLOTS_ODD, SHAFT, ...TRACES];
const defs = new Map<string, Def<CellState>>(ALL.flatMap((s) => s.defs.map((d) => [d.id, d] as const)));
/** 小物の枠だけは、戻ってきたときに変わる */
const MOVES_ON = new Set<string>([...PLACED, ...TRACES].map((s) => s.id));

// ── 1 室の状態 ──
const epochs = new Map<string, number>();
/** 求めた室の控え。いっぱいになったら、しばらく見ていない古い半分だけを捨てる（全部捨てると、次の一歩で大量に求め直して引っかかる） */
let cache = new Map<string, CellState>(), older = new Map<string, CellState>();
const KEEP = 5000;
/** 開発用: 決まった室に、決まった異変だけを出す */
type Forced = [string, Record<string, unknown>?][];
const forced = new Map<string, Forced>();
const keyOf = (q: number, r: number, z: number) => `${q},${r},${z}`;

export function cellState(q: number, r: number, z: number): CellState {
  const k = keyOf(q, r, z);
  let s = cache.get(k);
  if (!s) {
    if (cache.size > KEEP) { older = cache; cache = new Map(); }
    cache.set(k, (s = older.get(k) ?? compute(q, r, z, epochs.get(k) ?? 0)));
  }
  return s;
}
/** すでに求めてあるか（歩く先の室を、暇なときに先に求めておくため） */
export const known = (q: number, r: number, z: number) => { const k = keyOf(q, r, z); return cache.has(k) || older.has(k); };

/** しばらくぶりに目に入った室: ときどき小物だけを変える。変わったら true */
export function revisit(q: number, r: number, z: number): boolean {
  if (calm(q, r, z) <= 0 || Math.random() >= REVISIT_RATE) return false;
  const k = keyOf(q, r, z);
  if (!cellState(q, r, z).props.length) return false;
  epochs.set(k, (epochs.get(k) ?? 0) + 1);
  cache.delete(k); older.delete(k);
  return true;
}

function apply(s: CellState, def: Def<CellState>, c: Ctx, d: Dice, over?: Record<string, unknown>) {
  // 並べる物や並べ方が決まっているとき（主題・開発用）
  if (over && (over.thing || over.layout) && def.id.endsWith('.arrange')) {
    const e = d.sub(def.id), hall = def.id.startsWith('hall');
    const thing = (over.thing as string) ?? e.pick(THINGS, (t) => (t.on.includes(LAYOUTS.find((l) => l.id === over.layout)!.on) ? t.weight : 0), 'thing')!.id, T = THINGS.find((t) => t.id === thing)!;
    const layout = (over.layout as string) ?? e.pick(LAYOUTS, (l) => (l.area === (hall ? 'hall' : 'room') && T.on.includes(l.on) && l.min <= T.max && l.max > 2 ? 1 : 0), 'layout')!.id;
    const n = (k: string) => e.again(k);
    arrangeWith(s, c, e, thing, layout, { count: n('count'), a: n('a') * Math.PI * 2, b: n('b'), c: n('c'), tone: n('tone'), same: n('same') < 0.4, variant: n('variant'), mess: n('mess') * 0.6, sway: n('sway'), ...over });
  } else def.apply(s, c, d, over);
  s.odd.push(def.id);
}

function compute(q: number, r: number, z: number, epoch: number): CellState {
  const s = blankState(hash01(q, r, z, 77)), k = calm(q, r, z), force = forced.get(keyOf(q, r, z));
  if (k <= 0 && !force) { firstRooms(s); return s; }
  const air = airAt(q, r, z), c: Ctx = { q, r, z, calm: k, air };
  const d = new Dice(q, r, z, 4001), e = new Dice(q, r, z, 4001, epoch);
  const dice = (id: string) => (MOVES_ON.has(id.split('.')[0]) ? e : d);

  // 灯りの下地: 区域の色と明るさ × 1 灯ごとの個体差。ときどき弱った灯りがある
  const twist = air.spread > 0.01 ? (d.at('hue') - 0.5) * 2 * air.spread : 0;
  const rgb = twist ? lightColor(hueOf(air) + twist, 0.6) : ([air.r, air.g, air.b] as [number, number, number]);
  s.lamps.forEach((l, i) => { l.rgb = [...rgb]; l.light = l.look = air.light * (1 + k * (d.at(`lamp${i}`) - 0.5) * 0.4); });
  s.ambient = air.ambient;
  if (d.at('weak') < WEAK_LAMP * k * air.weak) {
    const i = d.at('weakside') < 0.5 ? 0 : 1, l = s.lamps[i], v = 0.16 + 0.2 * d.at('weaklevel'), p = d.at('weakphase') * 6.28, a = 0.35 + 0.35 * d.at('weakdepth');
    l.light *= v; l.look *= v;
    s.moves.push((m, t, j) => { if (j !== i) return; const f = 1 - a * (0.25 * (0.5 + 0.5 * Math.sin(t.t * 0.55 + p)) + 0.6 * smooth(0.35, 0.95, Math.sin(t.t * 1.7 + p * 3) * Math.sin(t.t * 0.41 + p))); m.light *= f; m.look *= f; });
  }
  s.floor.damp = air.damp * 0.8;

  if (force) for (const [id, over] of force) { const t = THEMES.find((x) => `theme.${x.id}` === id); if (t) stage(s, t, c, d); else apply(s, find(id), c, dice(id), over); }
  else {
    const shaft = shaftAt(q, r, z);
    if (shaft) apply(s, shaft.def, c, shaft.d);
    let placed = false, placedHall = false;
    if (d.at('theme') < THEME_RATE * k) {
      const t = d.pick(THEMES, (x) => x.weight, 'theme')!;
      stage(s, t, c, d); placed = placedHall = true;
    } else if (d.at('odd') < ODD_RATE * air.odd * k) {
      let n = 1; while (n < ODD_MAX && d.at(`more${n}`) < ODD_MORE) n++;
      const chosen = SLOTS_ODD.map((x) => [d.key(x.id, x.weight(c), 'slot'), x] as const).sort((a, b) => a[0] - b[0]).slice(0, n).map((x) => x[1]);
      for (const slot of SLOTS_ODD) { if (!chosen.includes(slot)) continue; const def = slot.pick(c, dice(slot.id)); if (def) apply(s, def, c, dice(slot.id).sub(slot.id)); }
      placed = chosen.includes(SCENE); placedHall = chosen.includes(HALLSCENE);
    }
    // 日常の痕跡
    if (!placed && e.again('trace') < TRACE_ROOM[0] + TRACE_ROOM[1] * air.disorder) TRACE.pick(c, e)!.apply(s, c, e.sub('trace'));
    if (!placedHall && e.again('halltrace') < TRACE_HALL[0] + TRACE_HALL[1] * air.disorder) HALLTRACE.pick(c, e)!.apply(s, c, e.sub('halltrace'));
  }
  for (const l of s.lamps) { l.light = Math.max(LAMP_MIN, l.light); l.look = Math.max(LAMP_MIN, l.look); }
  return s;
}
const hueOf = (a: Air) => { const m = Math.max(a.r, a.g, a.b), n = Math.min(a.r, a.g, a.b), w = m - n || 1; return ((m === a.r ? (a.g - a.b) / w : m === a.g ? 2 + (a.b - a.r) / w : 4 + (a.r - a.g) / w) / 6 + 1) % 1; };
const find = (id: string) => { const d = defs.get(id); if (!d) throw new Error(`異変がありません: ${id}（__babel.list() で一覧）`); return d; };
/** 主題を室に立てる */
function stage(s: CellState, t: Theme, c: Ctx, d: Dice) {
  const e = d.sub(t.id), parts = t.parts.map(([id, over], i) => [typeof id === 'string' ? id : id[Math.floor(e.at(`part${i}`) * id.length)], over] as const);
  const order = (id: string) => ALL.findIndex((x) => x.id === id.split('.')[0]);
  for (const [id, over] of [...parts].sort((a, b) => order(a[0]) - order(b[0]))) apply(s, find(id), c, e, over);
  s.odd.push(`theme.${t.id}`);
}

/** 柱の異変: 上下に続く階では同じ答えになる */
function shaftAt(q: number, r: number, z: number): { def: Def<CellState>; d: Dice } | null {
  const k = calm(q, r, 0);
  if (k <= 0) return null;
  const d = new Dice(q, r, Math.floor(z / SHAFT_SPAN), 4002);
  if (d.at('on') >= SHAFT_RATE * k) return null;
  const def = SHAFT.pick({ q, r, z, calm: k, air: airAt(q, r, (Math.floor(z / SHAFT_SPAN) + 0.5) * SHAFT_SPAN) }, d);
  return def && { def, d };
}

/** はじめの六角形のまわりは、もとの置き方のまま */
function firstRooms(s: CellState) {
  const pick = Math.floor(((s.seed * 7.31 + 0.17) % 1) * 12) + 1;
  if (pick === 1) s.props.push((p) => { const [x, z] = hexPoint(2.75, (120 * Math.PI) / 180 + 0.11); p.floor('open', x, z, { yaw: 0.4, tint: 0.21, force: true }); });
  else if (pick === 2) s.props.push((p) => { const [x, z, yaw] = railPoint(0.4); p.put('book', x, RAIL_TOP, z, { yaw: yaw + Math.PI / 2 + 0.15, tint: 0.8, s: [BOOK_D, 0.046, BOOK_H] }); });
  else if (pick === 3) s.props.push((p) => { const phi = (300 * Math.PI) / 180, l = A - 0.42, x = Math.cos(phi) * l - Math.sin(phi) * 1.5, z = Math.sin(phi) * l + Math.cos(phi) * 1.5; let y = 0; [[BOOK_D, 0.047, BOOK_H], [BOOK_D, 0.046, BOOK_H], [BOOK_D, 0.045, BOOK_H]].forEach((b, i) => { p.put('book', x, y, z, { yaw: 0.25 * (i - 1) + 0.6, s: b as [number, number, number], tint: 0.1 + i * 0.27 }); y += b[1]; }); });
  else if (pick === 4) s.props.push((p) => p.put('book', 6.95, 0, 1.05, { yaw: 0.9, tint: 0.83, s: [BOOK_D, 0.046, BOOK_H] }));
  else if (pick === 5) s.props.push((p) => { const a = LAYOUTS.find((l) => l.id === 'steps')!.make({ n: 1, a: 3.1 / 16, b: 0, c: 0.65, foot: 0.2, rnd: () => 0.5 })[0]; p.put('open', a.x, a.y, a.z, { yaw: a.yaw, tint: 0.44 }); });
}

// ── 小物 ── 置き方は、室が見えたときに初めて計算する
const placedOf = new WeakMap<CellState, Placer>();
function placer(s: CellState): Placer {
  let p = placedOf.get(s);
  if (!p) { placedOf.set(s, (p = new Placer())); for (const f of s.props) f(p); }
  return p;
}
export const propsOf = (s: CellState): Prop[] => (s.props.length ? placer(s).props : NONE);
const NONE: Prop[] = [];
/** 当たり判定のある小物（セル局所の円: x, z, 半径） */
export const cellObstacles = (s: CellState): [number, number, number][] => (s.props.length ? placer(s).solids : []);

// ── 歩いている場所の空気 ──
/** 閲覧室の中か（ホール・横通路なら false） */
export const inRoom = (x: number, zz: number) => Math.max(Math.abs(x), Math.abs(0.5 * x + 0.8660254 * zz), Math.abs(0.5 * x - 0.8660254 * zz)) < A;
/** セル＋局所座標での空気。室だけの空気があれば、出入り口のあたりでなめらかに混ざる */
export function airHere(q: number, r: number, z: number, x: number, zz: number): Air {
  const a = airAt(q + zz / D, r + x / P, z), own = cellState(q, r, z).air;
  if (own) { const f = 1 - smooth(A - 0.7, A + 1.2, Math.abs(x)); for (const k of AIR_KEYS) if (own[k] !== undefined) a[k] = lerp(a[k], own[k]!, f); }
  return a;
}

// ── 開発用 ──
/** いまの室に、決まった異変を出す。show(q, r, z, ['light.hue', { h: 0.6 }], ['floor.flood']) */
export function force(q: number, r: number, z: number, list: Forced | null) {
  const k = keyOf(q, r, z);
  if (list) { for (const [id] of list) if (!id.startsWith('theme.')) find(id); forced.set(k, list); } else forced.delete(k);
  cache.delete(k); older.delete(k);
}
/** その異変のある、近くの室（異変の id か、その先頭。'floor', 'spines.disc', 'theme.crimson', 'region.moon' など） */
export function findCell(id: string, from = { q: 0, r: 0, z: 0 }, skip = 0): { q: number; r: number; z: number } | null {
  const region = id.startsWith('region.') ? id.slice(7) : null;
  for (let ring = region ? 5 : 0; ring < 150; ring++) for (let dr = -ring; dr <= ring; dr++) {
    const step = Math.abs(dr) === ring ? 1 : Math.max(1, ring * 2);
    for (let dq = -ring; dq <= ring; dq += step) {
      const q = from.q + dq, r = from.r + dr;
      const hit = region ? regionAt(q, r, from.z)?.id === region && calm(q, r, from.z) > 0.9 : cellState(q, r, from.z).odd.some((o) => o === id || o.startsWith(`${id}.`));
      if (hit && skip-- <= 0) return { q, r, z: from.z };
    }
  }
  return null;
}
/** 異変の一覧（id と名前） */
export const list = () => [...ALL.flatMap((s) => s.defs.map((d) => ({ id: d.id, name: d.name, slot: s.name }))), ...THEMES.map((t) => ({ id: `theme.${t.id}`, name: t.name, slot: '主題' })), ...REGIONS.map((g) => ({ id: `region.${g.id}`, name: g.name, slot: '区域の空気' })), ...EVENTS.defs.map((d) => ({ id: d.id, name: d.name, slot: '渡ってくるもの' }))];
/** 種類の数と、見分けのつく組み合わせの数（常用対数）。続けて引く細かな乱数（散らばり方など）は数えていない */
export function census() {
  const { defs: n, bySlot } = countCombos(ALL);
  const top = (slots: typeof bySlot) => slots.map((x) => x.log10).sort((a, b) => b - a);
  const room = bySlot.filter((x) => SLOTS_ODD.some((s) => s.id === x.id)), air = Math.log10(REGIONS.reduce((a, g) => a + g.steps, 0));
  return {
    kinds: n, things: THINGS.length, items: ITEMS.length, layouts: LAYOUTS.length, themes: THEMES.length, regions: REGIONS.length, events: EVENTS.defs.length,
    /** 1 つだけの異変 / 1 室に重なりうる最大（4 枠）/ 換気孔・痕跡・区域まで含めた 1 室 */
    single: Math.log10(room.reduce((a, x) => a + 10 ** x.log10, 0)), room: top(room).slice(0, ODD_MAX).reduce((a, b) => a + b, 0),
    all: top(room).slice(0, ODD_MAX).reduce((a, b) => a + b, 0) + bySlot.filter((x) => !room.includes(x)).reduce((a, x) => a + x.log10, 0) + air, bySlot,
  };
}
