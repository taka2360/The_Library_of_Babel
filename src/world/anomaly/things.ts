import { A, BOOK_D, BOOK_H, CEIL, HALL_HW, SHELF_DEPTH, SHELF_WALLS } from '../layout';
import { hexPoint } from '../geo';
import { Ctx, Dice, RGB, Slot, coin, few, hsv, int, lerp, lightColor, oneOf, real, turn } from './core';
import { CellState, addGlow } from './state';
import { itemOf } from './items';
import { LAYOUTS, Layout, Spot3 } from './layouts';
import { Placer, PutOptions, RAIL_TOP, railPoint } from './placer';

// 置かれたもの。「何を」(THINGS) × 「どう並べるか」(LAYOUTS) × 数・向き・間隔・大きさ・乱れ方。
// THINGS に 1 行足せば、すべての並べ方で現れるようになる。並べ方を足せば、すべての物で使われる。

export interface Look {
  /** 大きさ、色合い、ひとそろいか */ size: number; tone: number; same: boolean;
  /** 物ごとの違い（高さのそろい方など） */ variant: number;
  /** 向きの乱れ */ mess: number;
  /** 宙にあるときの動き（0.5 以下なら静止） */ sway: number;
}
export interface Thing {
  id: string; name: string; weight: number;
  /** 置ける場所 */ on: ('floor' | 'rail' | 'air')[];
  /** 並べるときの間隔（半径） */ foot: number;
  /** 一度に並ぶ数の上限 */ max: number;
  put(p: Placer, at: Spot3, k: Look, rnd: () => number): void;
  /** 灯りになるもの: 1 つあたりの明るさ */ glow?: number;
}

/** 床なら空きを確かめて、宙や手すりならそのまま置く */
const drop = (p: Placer, id: string, a: Spot3, o: PutOptions = {}) => {
  const all = { yaw: a.yaw, pitch: a.pitch, roll: a.roll, ...o };
  if (a.y === 0 && a.pitch === undefined && a.roll === undefined) p.floor(id, a.x, a.z, all); else { const it = itemOf(id), [x, z] = Placer.aside(a.x, a.z, it.foot * 0.7, a.y - it.h, a.y + it.h); p.put(id, x, a.y, z, all); }
};
/** 宙にあるものだけ、ゆっくり浮き沈みしたり回ったりする（天井や手すりのものは動かない） */
const afloat = (a: Spot3, k: Look, rnd: () => number): PutOptions =>
  k.sway <= 0.5 || a.y < 0.2 || a.y > 2.55 || Math.abs(a.y - RAIL_TOP) < 0.03 ? {} : { bob: 0.05, spin: a.pitch === undefined ? 0 : (k.sway - 0.75) * 1.2, phase: rnd() };
const tint = (k: Look, rnd: () => number) => (k.same ? k.tone : rnd());

function plain(id: string, name: string, weight: number, on: Thing['on'], max: number, size: (k: Look) => number = (k) => k.size, more: Partial<Thing> = {}): Thing {
  return {
    id, name, weight, on, max, foot: itemOf(id).foot,
    put: (p, a, k, rnd) => drop(p, id, a, { yaw: a.yaw + (rnd() - 0.5) * k.mess, s: size(k), tint: tint(k, rnd), ...afloat(a, k, rnd) }),
    ...more,
  };
}
const ALL: Thing['on'] = ['floor', 'rail', 'air'];
const one = () => 1;

export const THINGS: Thing[] = [
  { id: 'book', name: '本', weight: 3, on: ALL, foot: 0.17, max: 40, put: (p, a, k, rnd) => drop(p, 'book', a, { yaw: a.yaw + (rnd() - 0.5) * (0.2 + k.mess * 2), tint: tint(k, rnd), s: [0.19 * k.size, 0.03 + rnd() * 0.03, 0.27 * k.size], ...afloat(a, k, rnd) }) },
  { id: 'open', name: '開いた本', weight: 2.4, on: ALL, foot: 0.25, max: 26, put: (p, a, k, rnd) => drop(p, 'open', a, { yaw: a.yaw + (rnd() - 0.5) * k.mess, tint: tint(k, rnd), ...afloat(a, k, rnd) }) },
  { id: 'pile', name: '積まれた本', weight: 2.6, on: ['floor'], foot: 0.2, max: 24, put: (p, a, k, rnd) => {
    // 高さがそろう・だんだん高くなる・まちまち
    const n = k.variant < 0.33 ? 2 + k.tone * 10 : k.variant < 0.66 ? 1 + a.i * 1.3 : 1 + rnd() * rnd() * 22;
    p.pile(a.x, a.z, Math.min(34, Math.round(n)), rnd, { lean: k.mess * rnd(), twist: k.same ? 0.12 : 0 });
  } },
  { id: 'tome', name: '立てた本', weight: 2, on: ['floor', 'rail'], foot: 0.13, max: 42, put: (p, a, k, rnd) => {
    // 将棋倒しのように。途中から倒れていることもある
    const h = BOOK_H - rnd() * 0.004, fallen = k.variant > 0.6 && a.i > k.tone * 14, o = { yaw: a.yaw + Math.PI / 2 + (rnd() - 0.5) * k.mess * 0.4, s: [0.0465, h, BOOK_D] as [number, number, number], tint: tint(k, rnd) };
    if (a.y === 0) p.floor('tome', a.x, a.z, fallen ? { ...o, roll: -1.05 } : o); else p.put('tome', a.x, a.y, a.z, o);
  } },
  { id: 'sheet', name: '紙', weight: 1.8, on: ALL, foot: 0.11, max: 44, put: (p, a, k, rnd) => drop(p, rnd() < 0.3 && a.y === 0 ? 'curl' : 'sheet', a, { yaw: a.yaw + (rnd() - 0.5) * (0.1 + k.mess * 3), s: k.size, tint: rnd(), ...afloat(a, k, rnd) }) },
  { id: 'candle', name: '蝋燭', weight: 3, on: ALL, foot: 0.09, max: 40, glow: 0.05, put: (p, a, k, rnd) => {
    const h = lerp(0.05, 0.24, k.same ? k.tone : rnd()), lit = k.variant < 0.65 || rnd() < 0.5;
    if (a.y !== 0) { p.candle(a.x, a.y, a.z, h, lit, rnd()); return; }
    if (p.floor('candle', a.x, a.z, { s: [1, h, 1], tint: rnd() }) && lit) p.put('flame', a.x, h - 0.002, a.z, { swing: 0.07, phase: rnd() });
  } },
  plain('lantern', '手提げ灯', 1.6, ALL, 12, undefined, { glow: 0.14 }),
  { id: 'orb', name: '灯りの実', weight: 1.4, on: ALL, foot: 0.1, max: 22, glow: 0.12, put: (p, a, k, rnd) => {
    drop(p, 'orb', a, { color: lightColor(k.same ? 0.08 : k.tone, 0.52).map((v) => v * 0.8) as RGB, s: k.size, ...afloat(a, k, rnd) });
  } },
  plain('chair', '椅子', 2.6, ['floor', 'air'], 18, one), plain('stool', '踏み台', 1.2, ['floor'], 14), plain('bench', '長椅子', 0.8, ['floor'], 6, one), plain('desk', '机', 0.7, ['floor', 'air'], 6, one),
  plain('cup', '茶碗', 1.5, ['floor', 'rail'], 28), plain('ink', 'インク壺', 1, ['floor', 'rail'], 16), plain('specs', '眼鏡', 1.2, ['floor', 'rail'], 20, () => 1.15), plain('key', '鍵', 1.3, ALL, 36, (k) => 1.4 * k.size),
  plain('shoes', '揃えた靴', 1.9, ['floor'], 16, () => 1.15), plain('hat', '帽子', 1.3, ALL, 18), plain('trunk', '旅行鞄', 1.5, ['floor'], 10), plain('crate', '木箱', 1, ['floor'], 10), plain('bucket', '手桶', 1, ['floor'], 10),
  plain('hourglass', '砂時計', 1.2, ALL, 22), plain('bell', '手鈴', 1.1, ['floor', 'rail'], 22), plain('clock', '針のない時計', 1.5, ['floor'], 16), plain('globe', '地図のない地球儀', 0.9, ['floor'], 8), plain('cage', '空の鳥籠', 1, ['floor'], 8),
  plain('phono', '蓄音機', 0.7, ['floor'], 4, one), plain('blanket', '畳んだ毛布', 0.9, ['floor'], 12), plain('frame', '空の額縁', 1, ['floor', 'air'], 9, (k) => 0.75 * k.size),
  { id: 'ball', name: '石の球', weight: 1.4, on: ALL, foot: 0.2, max: 24, put: (p, a, k, rnd) => { const r = lerp(0.05, 0.24, k.same ? k.variant : rnd() * 0.7), g = lerp(0.03, 0.5, k.tone); drop(p, 'ball', a, { s: r, color: [g, g * 0.95, g * 0.88], ...afloat(a, k, rnd) }); } },
  { id: 'cube', name: '石の箱', weight: 0.9, on: ['floor', 'air'], foot: 0.2, max: 18, put: (p, a, k, rnd) => drop(p, 'cube', a, { s: lerp(0.12, 0.34, k.same ? k.variant : rnd()), yaw: a.yaw + (rnd() - 0.5) * k.mess, ...afloat(a, k, rnd) }) },
  plain('type', '活字', 1, ['floor', 'rail'], 60, (k) => 1.5 * k.size), plain('die', '白い賽', 0.8, ALL, 44),
  { id: 'mound', name: '小さな山', weight: 1, on: ['floor'], foot: 0.24, max: 16, put: (p, a, k, rnd) => {
    const r = lerp(0.12, 0.34, rnd()); if (Placer.onFloor(a.x, a.z, r) && Placer.clearance(a.x, a.z) > r) p.put('mound', a.x, 0, a.z, { s: [r, r * lerp(0.3, 0.9, rnd()), r], color: hsv(k.tone, k.same ? 0.1 : 0.45, lerp(0.05, 0.5, k.variant)) });
  } },
];

const LOOK = { count: real(0, 1, 10), a: turn(12), b: real(0, 1, 5), c: real(0, 1, 4), size: real(0.85, 1.2, 3), tone: real(0, 1, 4), same: coin(0.4), variant: real(0, 1, 4), mess: oneOf(0, 0.15, 0.5, 1.4), sway: real(0, 1, 3) };
type Arr = Look & { count: number; a: number; b: number; c: number };
/** 並べ方と物の、ありうる組の数 */
const pairs = (area: Layout['area']) => LAYOUTS.filter((l) => l.area === area).reduce((n, l) => n + THINGS.filter((t) => t.on.includes(l.on) && l.min <= t.max).length, 0);

/** 物と並べ方を選び、地点を求めて、置く手順を積む */
function arrange(s: CellState, area: Layout['area'], k: Arr, d: Dice, rnd: () => number, fix: { thing?: string; layout?: string } = {}) {
  const thing = fix.thing ? THINGS.find((t) => t.id === fix.thing)! : d.pick(THINGS, (t) => t.weight, 'thing')!;
  const layout = fix.layout ? LAYOUTS.find((l) => l.id === fix.layout)! : d.pick(LAYOUTS, (l) => (l.area === area && thing.on.includes(l.on) && l.min <= thing.max ? 1 : 0), 'layout')!;
  const n = Math.round(lerp(layout.min, Math.min(layout.max, thing.max), Math.pow(k.count, 1.5)));
  const spots = layout.make({ n, a: k.a / (Math.PI * 2), b: k.b, c: k.c, foot: thing.foot, rnd });
  if (thing.glow && spots.length) {
    const m = [0, 0, 0], v = thing.glow * Math.pow(spots.length, 0.8);
    for (const p of spots) { m[0] += p.x / spots.length; m[1] += p.y / spots.length; m[2] += p.z / spots.length; }
    addGlow(s, area === 'room' ? 0 : 1, { x: m[0], y: m[1] + 0.3, z: m[2], rgb: [v, v * 0.62, v * 0.3], soft: 0.05 + 0.02 * spots.length, move: (e) => 0.86 + 0.09 * Math.sin(e.t * 2.7) + 0.05 * Math.sin(e.t * 4.9 + 1) });
    s.lamps.forEach((l) => { l.light *= 0.6; l.look *= 0.75; });
  }
  s.props.push((p) => spots.forEach((a) => thing.put(p, a, k, rnd)));
  s.odd.push(`${layout.id}/${thing.id}`);
}
/** 開発用: 物と並べ方を指定して置く */
export function arrangeWith(s: CellState, c: Ctx, d: Dice, thing: string, layout: string, over: Partial<Arr> = {}) {
  const l = LAYOUTS.find((x) => x.id === layout);
  if (!l || !THINGS.some((t) => t.id === thing)) throw new Error(`並べ方か物がありません: ${layout}/${thing}`);
  arrange(s, l.area, { count: 0.5, a: 0, b: 0.5, c: 0.2, size: 1, tone: 0.5, same: false, variant: 0.2, mess: 0.15, sway: 0, ...over }, d, d.rng('~'), { thing, layout });
}

/** 棚に立てかけた梯子 */
const leanLadder = (p: Placer, wall: number, u: number, tilt = 0.14) => {
  const phi = SHELF_WALLS[wall], l = A - SHELF_DEPTH - 0.06 - Math.sin(tilt) * 2.36;
  p.put('ladder', Math.cos(phi) * l - Math.sin(phi) * u, 0, Math.sin(phi) * l + Math.cos(phi) * u, { yaw: Math.atan2(Math.cos(phi), Math.sin(phi)), pitch: tilt });
};
/** 閲覧室の床の点。t = 角度、f = 換気孔からの遠さ (0..1) */
const at = (t: number, f: number): [number, number] => hexPoint(lerp(1.75, 2.95, f), t);
const TAU = Math.PI * 2;
/** 換気孔のほうを向く角度 */
const inward = (x: number, z: number) => Math.atan2(-x, -z);
const flicker = (e: { t: number }) => 0.88 + 0.12 * Math.sin(e.t * 2.6);
const HUNG: Record<string, number> = { book: 0.27, sheet: 0.14, key: 0.09, bell: 0.15, lantern: 0.36, cup: 0.08, umbrella: 0.9, orb: 0.18 };

export const SCENE = new Slot<CellState>('scene', '閲覧室に並べられたもの', () => 3)
  .add('arrange', 'ものの並び', 9, { ...LOOK }, (s, k, c, rnd, d) => arrange(s, 'room', k, d, rnd), pairs('room'))
  .add('columns', '天井まで届く本の柱', 1.2, { n: int(1, 6), a: int(0, 5), lean: real(0, 0.5, 3) }, (s, k, c, rnd) => {
    s.props.push((p) => { for (let i = 0; i < k.n; i++) { const t = Math.PI / 6 + ((i + k.a) * Math.PI) / 3, r = 3.45; if (Math.abs(Math.sin(t)) > 0.9) p.pile(Math.cos(t) * r, Math.sin(t) * r, 54, rnd, { lean: k.lean * 0.4, twist: 0.08, force: true }); else p.pile(Math.cos(t) * 3.02, Math.sin(t) * 3.02, 54, rnd, { lean: k.lean, twist: 0.08 }); } });
  })
  .add('ladders', '立てかけられた梯子', 1.2, { n: int(2, 7), wall: int(0, 3), tilt: real(0.08, 0.26, 4) }, (s, k, c, rnd) => { s.props.push((p) => { for (let i = 0; i < k.n; i++) leanLadder(p, (k.wall + i) % 4, (rnd() - 0.5) * 1.3 + (i > 3 ? 0.4 : 0), k.tilt * (0.8 + rnd() * 0.4)); }); })
  .add('study', '誰かの机', 1.6, { a: turn(), chair: oneOf(0, 1, 2), lit: coin(0.6), n: int(1, 9), cup: coin(), specs: coin() }, (s, k, c, rnd) => {
    // 机は棚の前の角に寄せる。道をふさぐ向きなら、いちばん近い空いた場所へ
    let t = k.a, x = 0, z = 0;
    for (let i = 0; i < 24; i++) { [x, z] = at((t = k.a + (i % 2 ? 1 : -1) * i * 0.13), 0.98); if (Placer.clearance(x, z) > 0.74) break; }
    const yaw = inward(x, z), fx = Math.sin(yaw), fz = Math.cos(yaw);
    if (k.lit) addGlow(s, 0, { x, y: 1.1, z, rgb: [0.22, 0.14, 0.07], soft: 0.03, move: flicker });
    s.props.push((p) => {
      p.floor('desk', x, z, { yaw, force: true });
      /** 机の上の点: u = 右へ、w = 手前へ */
      const on = (u: number, w: number, y = 0.741): [number, number, number] => [x + fz * u + fx * w, y, z - fx * u + fz * w];
      p.put('open', ...on(-0.05, 0.03), { yaw, tint: rnd(), s: 0.85 }); p.put('ink', ...on(0.18, -0.15), { yaw });
      if (k.lit) { const [cx, cy, cz] = on(0.34, -0.12); p.candle(cx, cy, cz, 0.13, true, rnd()); }
      for (let i = 0; i < k.n; i++) p.put('sheet', ...on((rnd() - 0.5) * 0.7, (rnd() - 0.5) * 0.3, 0.7412 + i * 0.0006), { yaw: rnd() * TAU, tint: rnd() });
      if (k.cup) p.put('cup', ...on(0.27, 0.1), { yaw: rnd() * 6 });
      if (k.specs) p.put('specs', ...on(-0.3, 0.12), { yaw: yaw + 0.4 });
      if (k.chair) p.floor('chair', x + fx * 0.52, z + fz * 0.52, { yaw: yaw + (k.chair === 1 ? Math.PI : 2.2) });
    });
  })
  .add('tea', '用意された茶会', 1.3, { n: int(2, 8), side: coin(), cups: coin(0.8), lit: coin(0.4), gone: int(0, 3) }, (s, k, c, rnd) => {
    const x = k.side ? 2.45 : -2.45;
    if (k.lit) addGlow(s, 0, { x, y: 1, z: 0, rgb: [0.16, 0.1, 0.05], soft: 0.03, move: flicker });
    s.props.push((p) => {
      p.put('stool', x, 0, 0, { yaw: 0.2 }); p.solids.push([x, 0, 0.24]);
      if (k.lit) p.candle(x, 0.42, 0, 0.12, true, rnd());
      for (let i = 0; i < k.n; i++) {
        if (i === k.gone) continue; // ひとつだけ、席が空いている
        const t = (i / k.n) * TAU + 0.4, u = Math.cos(t), w = Math.sin(t);
        p.floor(i % 2 ? 'stool' : 'chair', x + u * 0.6, w * 0.6, { yaw: Math.atan2(-u, -w) });
        if (k.cups) p.put('cup', x + u * 0.12, 0.42, w * 0.1, { yaw: t, s: 0.8 });
      }
    });
  })
  .add('departure', '旅支度', 1.4, { a: turn(), n: int(1, 4), hat: coin(0.7), shoes: coin(0.7), umb: coin(0.6), blanket: coin() }, (s, k, c, rnd) => {
    s.props.push((p) => { for (let j = 0; j < 12; j++) {
      const [x, z] = at(k.a + j * 0.5, 0.95), yaw = inward(x, z), ux = Math.cos(yaw), uz = -Math.sin(yaw);
      if (!p.floor('trunk', x, z, { yaw })) continue;
      let y = 0.2;
      for (let i = 1; i < k.n; i++) { p.put('trunk', x + (rnd() - 0.5) * 0.06, y, z + (rnd() - 0.5) * 0.06, { yaw: yaw + (rnd() - 0.5) * 0.5, s: 1 - i * 0.1, tint: rnd() }); y += 0.2 * (1 - i * 0.1); }
      if (k.blanket) { p.put('blanket', x, y, z, { yaw: yaw + 0.1, s: 0.85 }); y += 0.09; }
      if (k.hat) p.put('hat', x, y, z, { yaw });
      if (k.shoes) p.floor('shoes', x + ux * 0.52, z + uz * 0.52, { yaw });
      if (k.umb) p.put('umbrella', x - ux * 0.36, 0, z - uz * 0.36, { yaw: yaw + 1.57, pitch: 0.1 });
      return;
    } });
  })
  .add('vigil', '灯りを囲む靴', 1.2, { n: int(3, 14), a: turn(6), out: coin(0.4) }, (s, k) => {
    addGlow(s, 0, { x: 0, y: 1.3, z: 0, rgb: [0.4, 0.24, 0.11], soft: 0.08, move: flicker });
    s.lamps.forEach((l) => { l.light *= 0.35; l.look *= 0.4; });
    s.props.push((p) => { for (let i = 0; i < k.n; i++) {
      const [x, z] = hexPoint(1.68, k.a + (i / k.n) * TAU), [rx, rz] = railPoint((i / k.n) * 6);
      p.floor('shoes', x, z, { yaw: inward(x, z) + (k.out ? Math.PI : 0), s: 1.1, tint: i / k.n });
      p.candle(rx, RAIL_TOP, rz, 0.1 + (i % 3) * 0.03, true, i / k.n);
    } });
  })
  .add('bookstairs', '本でできた段', 1.2, { side: coin(), n: int(4, 7), z: real(-0.5, 0.5, 3) }, (s, k, c, rnd) => { s.props.push((p) => { const m = k.side ? 1 : -1; for (let i = 0; i < k.n; i++) p.pile(m * (2.95 - i * 0.2), k.z, 2 + i * 3, rnd, { force: true }); }); })
  .add('wall', '本を積んだ低い壁', 1.1, { side: coin(), h: int(3, 11), len: real(0.7, 1.4, 3), gap: coin(0.5) }, (s, k, c, rnd) => {
    s.props.push((p) => {
      const x = k.side ? 2.5 : -2.5;
      for (let j = 0; j < k.h; j++) for (let i = 0; i * 0.29 < k.len; i++) {
        const z = i * 0.29 + (j % 2) * 0.145 - k.len / 2;
        if (k.gap && Math.abs(z) < 0.18 && j > 1) continue;
        p.put('book', x + (rnd() - 0.5) * 0.02, j * 0.05, z, { yaw: (rnd() - 0.5) * 0.06, s: [0.2, 0.049, 0.28], tint: rnd() });
      }
      for (const m of [-1, 0, 1]) p.solids.push([x, (m * k.len) / 3, 0.16]);
    });
  })
  .add('inverted', '天井にある家具', 1.3, { what: oneOf('chair', 'desk', 'cot', 'trunk', 'stool', 'cage'), a: turn(), n: int(1, 6), f: real(0.1, 0.9, 3) }, (s, k) => { s.props.push((p) => { for (let i = 0; i < k.n; i++) { const it = itemOf(k.what), [x, z] = Placer.aside(...at(k.a + (i / k.n) * TAU, k.f), it.foot * 0.7, CEIL - it.h, CEIL); p.put(k.what, x, CEIL - 0.003, z, { roll: Math.PI, yaw: inward(x, z) }); } }); })
  .add('sinking', '床に沈みかけたもの', 1.3, { what: oneOf('chair', 'desk', 'trunk', 'clock', 'ladder', 'frame', 'phono', 'globe'), a: turn(), f: real(0.1, 0.95, 3), deep: real(0.25, 0.7, 4), tilt: real(-0.35, 0.35, 4), n: few(1, 4) }, (s, k, c, rnd) => {
    s.props.push((p) => { let left = k.n; for (let i = 0; i < 14 && left; i++) { const [x, z] = at(k.a + i * 1.9, k.f); if (Placer.clearance(x, z) < 0.45) continue; left--; p.put(k.what, x, -itemOf(k.what).h * k.deep, z, { yaw: rnd() * TAU, pitch: k.tilt, roll: k.tilt * 0.6 }); } });
  })
  .add('giant', '大きすぎる本', 1, { a: turn(), n: few(1, 3), size: real(0.5, 0.85, 3), open: coin(0.4) }, (s, k, c, rnd) => {
    s.props.push((p) => {
      let x = 0, z = 0; for (let i = 0; i < 20; i++) { [x, z] = at(k.a + i * 0.31, 0.7); if (Placer.clearance(x, z) > 0.62) break; }
      if (k.open) p.put('open', x, 0, z, { s: k.size * 3, yaw: inward(x, z), tint: rnd() });
      else { let y = 0; for (let i = 0; i < k.n; i++) { const h = 0.13 * k.size; p.put('book', x, y, z, { s: [k.size, h, k.size * 1.35], yaw: inward(x, z) + (rnd() - 0.5) * 0.3, tint: rnd() }); y += h; } }
    });
  })
  .add('tiny', '小さすぎる室内', 1, { a: turn(), n: int(2, 7), size: real(0.14, 0.3, 3) }, (s, k, c, rnd) => {
    s.props.push((p) => { let [x, z] = at(k.a, 0.6); for (let i = 1; i < 24 && Placer.clearance(x, z) < k.size + 0.3; i++) [x, z] = at(k.a + (i % 2 ? 1 : -1) * i * 0.13, i % 3 ? 0.6 : 0.85); const yaw = rnd() * 6; ['desk', 'chair', 'ladder', 'cot', 'trunk', 'chair', 'globe'].slice(0, k.n).forEach((id, i) => { const t = i * 2.1 + yaw, r = i ? k.size : 0; p.put(id, x + Math.cos(t) * r, 0, z + Math.sin(t) * r, { s: k.size, yaw: Math.atan2(-Math.cos(t), -Math.sin(t)) }); }); });
  })
  .add('hanging', '天井から下がるもの', 1.4, { what: oneOf('book', 'sheet', 'key', 'bell', 'lantern', 'cup', 'umbrella', 'orb'), n: int(3, 26), a: turn(6), y: real(1.8, 2.3, 3), even: coin(0.4), swing: real(0, 0.12, 3) }, (s, k, c, rnd) => {
    if (k.what === 'lantern' || k.what === 'orb') addGlow(s, 0, { x: 0, y: k.y, z: 0, rgb: [0.6, 0.4, 0.2], soft: 0.4 });
    s.props.push((p) => { for (let i = 0; i < k.n; i++) {
      const t = k.even ? k.a + (i / k.n) * TAU : rnd() * TAU, h = HUNG[k.what], at0 = hexPoint(k.even ? 2.5 : lerp(1.6, 3, rnd()), t), y = Math.max(k.y + (k.even ? 0 : (rnd() - 0.5) * 0.4), 1.72 + h * 0.6), [x, z] = Placer.aside(at0[0], at0[1], 0.1, y - h, y);
      p.put('rope', x, CEIL, z, { s: [0.3, Math.max(0.04, CEIL - y), 0.3] });
      const o = { yaw: rnd() * TAU, swing: k.swing, phase: rnd(), tint: rnd() };
      if (k.what === 'book') p.put('book', x, y - h, z, { ...o, s: [0.19, 0.27, 0.045] });
      else if (k.what === 'sheet' || k.what === 'key') p.put(k.what, x, y - h, z, { ...o, pitch: Math.PI / 2 });
      else p.put(k.what, x, y - h, z, k.what === 'orb' ? { ...o, color: [0.9, 0.66, 0.4] } : o);
    } });
  });

export const HALLSCENE = new Slot<CellState>('hallscene', 'ホールに置かれたもの', () => 1.8)
  .add('arrange', 'ものの並び', 6, { ...LOOK }, (s, k, c, rnd, d) => arrange(s, 'hall', k, d, rnd), pairs('hall'))
  .add('waiting', '扉に向かう椅子', 1.4, { yaw: real(-0.4, 0.4, 4), what: oneOf('chair', 'chair', 'stool', 'trunk'), with: oneOf('', 'hat', 'shoes', 'cup', 'open') }, (s, k) => {
    s.props.push((p) => {
      p.floor(k.what, 4.35, -1.4, { yaw: Math.PI + k.yaw, force: true });
      if (k.with === 'shoes') p.put('shoes', 4.72, 0, -1.5, { yaw: Math.PI, s: 1.1 });
      else if (k.with) p.put(k.with, 4.35, { chair: 0.464, stool: 0.421, trunk: 0.202 }[k.what]!, -1.4, { yaw: k.yaw + 2.6 });
    });
  })
  .add('mirrorside', '鏡の前に置かれたもの', 1.2, { what: oneOf('candle', 'hat', 'cup', 'shoes', 'bell', 'hourglass', 'orb', 'open'), n: int(1, 5) }, (s, k, c, rnd) => {
    if (k.what === 'candle' || k.what === 'orb') addGlow(s, 1, { x: 5.62, y: 0.35, z: 1.45, rgb: [0.12, 0.075, 0.035], soft: 0.03, move: flicker });
    s.props.push((p) => { for (let i = 0; i < k.n; i++) {
      const x = 5.62 + (i - (k.n - 1) / 2) * 0.24, z = HALL_HW - 0.17;
      if (k.what === 'candle') p.candle(x, 0, z, 0.08 + rnd() * 0.12, true, rnd());
      else p.put(k.what, x, 0, z, { yaw: Math.PI + (rnd() - 0.5) * 0.4, tint: rnd(), ...(k.what === 'orb' ? { color: [0.9, 0.66, 0.4] as RGB, s: 0.8 } : {}) });
    } });
  });

// ── 日常の痕跡 ── 誰かが少し前までいたような、ささやかな置き忘れ。異変とは別に、ふつうの室にも現れる
const spot = { a: turn(), f: real(0, 1, 4), yaw: turn(8) };
export const TRACE = new Slot<CellState>('trace', '日常の痕跡（閲覧室）')
  .add('open', '床に開いたままの本', 3, { ...spot, n: few(1, 3) }, (s, k, c, rnd) => { s.props.push((p) => { for (let i = 0; i < k.n; i++) { const [x, z] = at(k.a + i * 0.32, k.f); p.floor('open', x, z, { yaw: k.yaw + i, tint: rnd() }); } }); })
  .add('rail', '手すりに置かれたもの', 3, { t: real(0, 6, 18), n: few(1, 4), what: oneOf('book', 'book', 'book', 'cup', 'specs', 'open', 'key') }, (s, k, c, rnd) => {
    s.props.push((p) => {
      const [x, z, yaw] = railPoint(k.t);
      if (k.what !== 'book') { p.put(k.what, x, RAIL_TOP, z, { yaw: yaw + (rnd() - 0.5), tint: rnd() }); return; }
      let y = RAIL_TOP; for (let i = 0; i < k.n; i++) y += p.book(x, y, z, yaw + Math.PI / 2 + (rnd() - 0.5) * 0.4, rnd);
    });
  })
  .add('stack', '積まれた数冊', 3, { ...spot, n: int(2, 7), heaps: few(1, 3) }, (s, k, c, rnd) => { s.props.push((p) => { for (let i = 0; i < k.heaps; i++) { const [x, z] = at(k.a + i * 0.24, 0.55 + 0.42 * k.f); p.pile(x, z, Math.max(1, k.n - i * 2), rnd); } }); })
  .add('dropped', '落ちた本', 2.4, { ...spot, n: few(1, 6) }, (s, k, c, rnd) => { s.props.push((p) => { for (let i = 0; i < k.n; i++) { const [x, z] = at(k.a + (rnd() - 0.5) * 0.5 * i, k.f); p.floor('book', x, z, { yaw: rnd() * TAU, tint: rnd(), s: [0.19, 0.045, 0.27] }); } }); })
  .add('chair', '置かれた椅子', 1.6, { a: turn(24), f: real(0, 1, 3), yaw: real(-0.6, 0.6, 5), face: oneOf(0, 0, 1, 2), with: oneOf('', '', 'open', 'book', 'hat', 'cup', 'specs') }, (s, k, c, rnd) => {
    // 道をふさがない場所が見つかるまで、少しずつずらす
    s.props.push((p) => { for (let i = 0; i < 12; i++) {
      const [x, z] = at(k.a + i * 0.52, k.f), yaw = inward(x, z) + k.yaw + [0, Math.PI, 1.57][k.face];
      if (!p.floor('chair', x, z, { yaw })) continue;
      if (k.with === 'book') p.book(x, 0.464, z, yaw + 0.3, rnd); else if (k.with) p.put(k.with, x, 0.464, z, { yaw: yaw + 0.3, tint: rnd() });
      return;
    } });
  })
  .add('heap', '隅に積み上がった本', (c) => 0.6 + 2 * c.air.disorder, { corner: int(0, 1), n: int(3, 9), h: int(5, 20) }, (s, k, c, rnd) => {
    s.props.push((p) => { const cz = k.corner ? 3.32 : -3.32; for (let i = 0; i < k.n; i++) { const t = i * 2.4, r = 0.2 * Math.sqrt(i); p.pile(Math.cos(t) * r, cz + Math.sin(t) * r, Math.ceil(k.h * (0.3 + rnd() * 0.7)), rnd); } });
  })
  .add('ladder', '立てかけた梯子', 1.6, { wall: int(0, 3), u: real(-0.8, 0.8, 6), tilt: real(0.1, 0.2, 3) }, (s, k) => { s.props.push((p) => leanLadder(p, k.wall, k.u, k.tilt)); })
  .add('papers', '散らばった紙', (c) => 0.5 + 2 * c.air.disorder, { ...spot, n: few(3, 28), wide: coin() }, (s, k, c, rnd) => {
    s.props.push((p) => { for (let i = 0; i < k.n; i++) { const [x, z] = at(k.wide ? rnd() * TAU : k.a + (rnd() - 0.5) * 1.1, Math.pow(rnd(), 1.3)); p.floor(rnd() < 0.35 ? 'curl' : 'sheet', x, z, { yaw: rnd() * TAU, tint: rnd() }); } });
  })
  .add('candle', '燃え残りの蝋燭', 1.2, { ...spot, n: few(1, 4), h: real(0.03, 0.12, 3) }, (s, k, c, rnd) => { s.props.push((p) => { for (let i = 0; i < k.n; i++) { const [x, z] = at(k.a + i * 0.06, k.f); p.floor('candle', x, z, { s: [1.1, k.h * (0.6 + rnd()), 1.1], tint: rnd() }); } }); })
  .add('belongings', '誰かの忘れもの', 1.6, { ...spot, what: oneOf('hat', 'shoes', 'umbrella', 'key', 'specs', 'cup', 'trunk', 'blanket', 'bucket', 'lantern', 'stool', 'crate') }, (s, k) => {
    s.props.push((p) => { for (let i = 0; i < 12; i++) { const [x, z] = at(k.a + i * 0.52, 0.4 + 0.6 * k.f); if (p.floor(k.what, x, z, { yaw: k.yaw, ...(k.what === 'umbrella' ? { pitch: Math.PI / 2 - 0.04 } : {}) })) return; } });
  });

export const HALLTRACE = new Slot<CellState>('halltrace', '日常の痕跡（ホール）')
  .add('book', '床に落ちた本', 3, { x: real(3.9, 7.3, 8), z: real(-1, 1, 6), n: few(1, 4), yaw: turn(8) }, (s, k, c, rnd) => {
    s.props.push((p) => { for (let i = 0; i < k.n; i++) p.floor('book', k.x + i * 0.12, (k.z < 0 ? -1 : 1) * (1.2 + Math.abs(k.z) * 0.4) + (rnd() - 0.5) * 0.3, { yaw: k.yaw + rnd() * 2 * i, tint: rnd(), s: [0.19, 0.044, 0.26], force: i === 0 }); });
  })
  .add('step', '段に置かれた本', 2.5, { a: real(0, 1, 16), c: real(0.2, 0.9, 3), what: oneOf('open', 'open', 'book', 'cup', 'candle'), n: few(1, 3) }, (s, k, c, rnd) => {
    s.props.push((p) => { for (const a of LAYOUTS.find((l) => l.id === 'steps')!.make({ n: k.n, a: k.a, b: 0, c: k.c, foot: 0.2, rnd })) { if (k.what === 'book') p.book(a.x, a.y, a.z, a.yaw, rnd); else if (k.what === 'candle') p.candle(a.x, a.y, a.z, 0.07, false, rnd()); else p.put(k.what, a.x, a.y, a.z, { yaw: a.yaw, tint: rnd() }); } });
  })
  .add('papers', '散らばった紙', (c) => 0.6 + 2 * c.air.disorder, { n: int(3, 14) }, (s, k, c, rnd) => { s.props.push((p) => { for (let i = 0; i < k.n; i++) p.floor(rnd() < 0.35 ? 'curl' : 'sheet', 3.9 + rnd() * 3.4, (rnd() < 0.5 ? -1 : 1) * (0.95 + rnd() * 0.7), { yaw: rnd() * TAU, tint: rnd() }); }); })
  .add('stack', '壁ぎわに積まれた本', 1.6, { x: oneOf(5.1, 6.2, 7.42), side: coin(), n: int(3, 7) }, (s, k, c, rnd) => { s.props.push((p) => { p.pile(k.x, (k.side ? 1 : -1) * 1.62, k.n, rnd, { force: true }); }); })
  .add('chair', '扉に向かう椅子', 0.8, { yaw: real(-0.3, 0.3, 5) }, (s, k) => { s.props.push((p) => { p.floor('chair', 4.35, -1.44, { yaw: Math.PI + k.yaw, force: true }); }); })
  .add('lean', '壁に立てかけられたもの', 1.2, { what: oneOf('umbrella', 'frame', 'ladder'), x: real(5, 6.2, 5), side: coin() }, (s, k) => {
    s.props.push((p) => { const m = k.side ? 1 : -1, tilt = Math.min(0.13, 0.12 / itemOf(k.what).h); p.put(k.what, k.x, 0, m * (HALL_HW - 0.06 - Math.sin(tilt) * itemOf(k.what).h), { yaw: m > 0 ? 0 : Math.PI, pitch: tilt }); });
  });
