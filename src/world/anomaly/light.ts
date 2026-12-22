import { Placer } from './placer';
import { CEIL, SHELF_WALLS } from '../layout';
import { Slot, coin, few, hue, int, lightColor, oneOf, real, turn } from './core';
import { lerp, smooth } from '../../util/math';
import { CellState, Glow, Lamp, Move, addGlow } from './state';

// 光の異変。色と明るさ（LIGHT）・動き（PULSE）・ランプではない光（GLOW）は別々の枠なので、重なって現れる。
//
// 灯りの動きは「時刻や歩く人の様子 → 明るさ」の関数を 1 つ書くだけでよい。描画・音・目の慣れのすべてに同じ値が使われ、
// 変化の速さは lamps.ts が抑えるので、どんな書き方をしても、速い明滅にはならない。

const each = (s: CellState, f: (l: Lamp, i: number) => void) => s.lamps.forEach(f);
const set = (l: Lamp, v: number, look = v) => { l.light = v; l.look = look; };
const scale = (l: Lamp, k: number) => { l.light *= k; l.look *= k; };

// ── 色と明るさ ──
export const LIGHT = new Slot<CellState>('light', '灯りの色と明るさ', () => 3)
  .add('gloom', '灯りの沈んだ室', 1.4, { v: real(0.05, 0.14), other: real(0.6, 1.4) }, (s, k) => { set(s.lamps[0], k.v); set(s.lamps[1], k.v * k.other); })
  .add('one', '片方だけの灯り', 1.4, { side: coin(), low: real(0.05, 0.16), high: real(0.8, 1.5) }, (s, k) => { set(s.lamps[k.side ? 0 : 1], k.low); set(s.lamps[k.side ? 1 : 0], k.high); })
  .add('hue', 'ひと色に染まった室', 2, { h: hue(), s: real(0.4, 0.95, 5), v: real(0.55, 1.15) }, (s, k) => each(s, (l) => { l.rgb = lightColor(k.h, k.s); set(l, k.v); }))
  .add('split', '二色に分かれた室', 1.8, { h: hue(), gap: real(0.25, 0.5), s: real(0.45, 0.9, 4), v: real(0.6, 1.1), even: real(0.6, 1.4) }, (s, k) => {
    s.lamps[0].rgb = lightColor(k.h, k.s); s.lamps[1].rgb = lightColor(k.h + k.gap, k.s); set(s.lamps[0], k.v); set(s.lamps[1], k.v * k.even);
  })
  .add('noon', '眩しい室', 1, { v: real(1.7, 2.7), h: hue(0.09, 0.16), s: real(0, 0.25), wall: real(1.5, 3) }, (s, k) => { each(s, (l) => { l.rgb = lightColor(k.h, k.s); set(l, k.v, 1.5); }); s.ambient = k.wall * 1.6; })
  .add('bleach', '色のない灯り', 0.9, { v: real(0.6, 1.3), sat: real(0, 0.3) }, (s, k) => { each(s, (l) => { l.rgb = lightColor(0.6, 0.04); set(l, k.v); }); s.air = { ...s.air, sat: k.sat }; })
  .add('tide', '室ごとに移ろう色', 1.2, { h: hue(), step: real(0.03, 0.12), s: real(0.4, 0.75, 4) }, (s, k, c) => each(s, (l, i) => { l.rgb = lightColor(k.h + (c.r + i * 0.5) * k.step, k.s); }))
  .add('hollow', '灯っているのに照らさない灯り', 1, { v: real(0.08, 0.2), look: real(0.9, 1.6), both: coin(0.6), side: coin() }, (s, k) => each(s, (l, i) => { if (k.both || (i === 0) === k.side) set(l, k.v, k.look); }))
  .add('unseen', '消えているのに明るい室', 1, { v: real(0.7, 1.3), h: hue(0.05, 0.65, 8), s: real(0.05, 0.4) }, (s, k) => { each(s, (l) => { l.rgb = lightColor(k.h, k.s); set(l, k.v, 0.05); }); s.ambient = 2.2; })
  .add('ember', '芯だけが赤い灯り', 1.1, { h: hue(0, 0.04, 3), v: real(0.12, 0.35), s: real(0.8, 0.95) }, (s, k) => each(s, (l) => { l.rgb = lightColor(k.h, k.s); set(l, k.v, k.v * 1.3); }))
  .add('phosphor', '燐光', 0.9, { h: hue(0.3, 0.45), v: real(0.3, 0.7), look: real(0.3, 1) }, (s, k) => { each(s, (l) => { l.rgb = lightColor(k.h, 0.72); set(l, k.v, k.look); }); s.ambient = 1.6; })
  .add('uneven', '釣り合わない灯り', 1, { a: real(0.2, 1.7), b: real(0.2, 1.7), h: hue(0.03, 0.14, 5), s: real(0.3, 0.75) }, (s, k) => { set(s.lamps[0], k.a); set(s.lamps[1], k.b); s.lamps[0].rgb = lightColor(k.h, k.s); })
  .add('shadowless', '影のない室', 0.8, { v: real(0.12, 0.4), amb: real(9, 20), h: hue(0.05, 0.65, 8), s: real(0.03, 0.25) }, (s, k) => { each(s, (l) => { l.rgb = lightColor(k.h, k.s); set(l, k.v); }); s.ambient = k.amb; })
  .add('deepshadow', '影の濃い室', 0.8, { side: coin(), v: real(1.4, 2.2), amb: real(0, 0.25) }, (s, k) => { set(s.lamps[k.side ? 0 : 1], k.v); set(s.lamps[k.side ? 1 : 0], 0.05); s.ambient = k.amb; });

// ── 動き ──
/** 両方の灯りに同じ動きを掛ける */
const both = (f: (e: Parameters<Move>[1], i: 0 | 1) => number): Move => (l, e, i) => scale(l, f(e, i));
const wave = (t: number) => 0.5 + 0.5 * Math.sin(t);

export const PULSE = new Slot<CellState>('pulse', '灯りの動き', () => 2.4)
  .add('breathe', '息をする灯り', 1.4, { sec: real(5, 14), depth: real(0.35, 0.8), off: real(0, 0.5) }, (s, k) => { s.moves.push(both((e, i) => 1 - k.depth * wave((e.t / k.sec + i * k.off) * 6.2832))); })
  .add('sink', 'ときどき沈む灯り', 1.3, { depth: real(0.5, 0.9), rate: real(0.25, 0.6), p: turn(6), side: int(0, 2) }, (s, k) => {
    s.moves.push(both((e, i) => i === k.side ? 1 : 1 - k.depth * smooth(0.4, 0.95, Math.sin(e.t * k.rate * 3 + k.p) * Math.sin(e.t * k.rate * 0.73 + k.p * 2))));
  })
  .add('seesaw', '代わるがわる灯る', 1.3, { sec: real(4, 16), low: real(0.05, 0.35), soft: real(1, 4) }, (s, k) => { s.moves.push(both((e, i) => lerp(k.low, 1.15, smooth(0, 1, 0.5 + 0.5 * k.soft * Math.sin((e.t / k.sec) * 6.2832 + i * Math.PI))))); })
  .add('heart', '脈打つ灯り', 1, { bpm: real(34, 52), depth: real(0.15, 0.4) }, (s, k) => {
    const beat = (x: number) => { const f = x - Math.floor(x); return Math.exp(-(((f - 0.1) / 0.09) ** 2)) + 0.6 * Math.exp(-(((f - 0.38) / 0.1) ** 2)); };
    s.moves.push(both((e) => 1 - k.depth + k.depth * 1.4 * beat((e.t * k.bpm) / 60)));
  })
  .add('candle', '風に揺れる灯り', 1.2, { depth: real(0.25, 0.6), speed: real(0.7, 1.6), p: turn(4) }, (s, k) => {
    s.moves.push(both((e, i) => { const t = e.t * k.speed + k.p + i * 5; return 1 - k.depth * (0.5 + 0.22 * Math.sin(t * 2.1) + 0.17 * Math.sin(t * 3.7 + 1) + 0.11 * Math.sin(t * 5.3 + 2)); }));
  })
  .add('shy', '近づくと暗くなる灯り', 1.4, { reach: real(4, 9), low: real(0.04, 0.25) }, (s, k) => { s.moves.push(both((e) => lerp(k.low, 1, smooth(k.reach * 0.35, k.reach, e.dist)))); })
  .add('greet', '近づくと灯る灯り', 1.5, { reach: real(5, 12), low: real(0.05, 0.15), high: real(1, 1.6) }, (s, k) => { s.moves.push(both((e) => lerp(k.high, k.low, smooth(k.reach * 0.4, k.reach, e.dist)))); })
  .add('fade', '入ると、ゆっくり暮れていく', 1.2, { sec: real(8, 30), low: real(0.05, 0.3) }, (s, k) => { s.moves.push(both((e) => (e.here ? lerp(1, k.low, smooth(0, k.sec, e.since)) : 1))); })
  .add('wake', '入ると、しばらくして灯る', 1.2, { wait: real(1, 6), sec: real(1.5, 8), high: real(1, 1.7) }, (s, k) => { s.moves.push(both((e) => (e.here ? lerp(0.06, k.high, smooth(k.wait, k.wait + k.sec, e.since)) : 0.06))); })
  .add('step', '足音に合わせて沈む灯り', 1.1, { depth: real(0.3, 0.75), up: coin(0.3) }, (s, k) => { s.moves.push(both((e) => (e.dist < 9 ? (k.up ? 1 - k.depth + k.depth * 1.5 * e.step : 1 - k.depth * e.step) : 1))); })
  .add('still', '立ち止まると暗くなる', 1, { after: real(2, 6), sec: real(3, 9), low: real(0.05, 0.3), up: coin(0.35) }, (s, k) => {
    s.moves.push(both((e) => { const f = e.here ? smooth(k.after, k.after + k.sec, e.still) : 0; return k.up ? lerp(0.25, 1.4, f) : lerp(1, k.low, f); }));
  })
  .add('count', '数をかぞえる灯り', 1.1, { n: int(2, 9), gap: real(1.3, 2), rest: real(4, 12), low: real(0.1, 0.4) }, (s, k) => {
    const len = k.n * k.gap + k.rest;
    s.moves.push(both((e) => { const t = e.t % len, i = Math.floor(t / k.gap); return i < k.n ? lerp(k.low, 1.1, Math.sin(((t / k.gap) % 1) * Math.PI) ** 2) : k.low; }));
  })
  .add('drift', '色がゆっくり移ろう', 1.4, { h: hue(), span: real(0.15, 1), sec: real(14, 60), s: real(0.4, 0.8, 4) }, (s, k) => { s.moves.push((l, e, i) => { l.rgb = lightColor(k.h + k.span * (0.5 + 0.5 * Math.sin((e.t / k.sec) * 6.2832 + i * 0.8)), k.s); }); })
  .add('gaze', '目をそらすと灯る', 1.1, { inv: coin(0.4), low: real(0.05, 0.25), high: real(1, 1.5) }, (s, k) => { s.moves.push(both((e) => { const f = smooth(-0.1, 0.75, e.gaze); return lerp(k.low, k.high, k.inv ? f : 1 - f); })); })
  .add('chase', '灯りが室から室へ渡っていく', 1.2, { n: int(3, 7), sec: real(1, 2.6), low: real(0.1, 0.35), dir: coin() }, (s, k, c) => {
    s.moves.push(both((e) => { const f = (((e.t / k.sec + (k.dir ? -1 : 1) * c.r) % k.n) + k.n) % k.n; return lerp(k.low, 1.2, Math.max(0, 1 - Math.min(f, k.n - f) * 0.9)); }));
  })
  .add('wane', '月のように満ち欠けする', 0.9, { sec: real(60, 180), low: real(0.05, 0.2), p: turn(6) }, (s, k) => { s.moves.push(both((e) => lerp(k.low, 1.15, wave((e.t / k.sec) * 6.2832 + k.p)))); })
  .add('warm', '近づくと色づく灯り', 1, { h: hue(), s: real(0.5, 0.9, 3), reach: real(5, 10), inv: coin(0.35) }, (s, k) => {
    s.moves.push((l, e) => { const f = smooth(k.reach * 0.3, k.reach, e.dist), a = lightColor(k.h, k.s), b = lightColor(0.6, 0.05), t = k.inv ? 1 - f : f; l.rgb = [0, 1, 2].map((j) => lerp(a[j], b[j], t)) as Lamp['rgb']; });
  });

// ── ランプではない光 ──
const move = (kind: number, sec: number): Glow['move'] => kind === 0 ? undefined
  : kind === 1 ? (e) => 0.55 + 0.45 * Math.sin((e.t / sec) * 6.2832)
  : kind === 2 ? (e) => smooth(1.5, 7, e.dist) : (e) => 0.75 + 0.15 * Math.sin(e.t * 2.3) + 0.1 * Math.sin(e.t * 4.1 + 1);
/** 0 = 変わらない、1 = 満ち引き、2 = 近づくと消える、3 = 揺れる */
const live = oneOf(0, 0, 1, 2, 3);

export const GLOW = new Slot<CellState>('glow', '出どころの知れない光', () => 2.4)
  .add('abyss', '換気孔の底からの光', 1.6, { h: hue(), s: real(0.1, 0.8, 4), v: real(0.8, 2.6), y: real(-2.6, -0.9), live, sec: real(5, 20) }, (s, k) => { addGlow(s, 0, { x: 0, y: k.y, z: 0, rgb: lightColor(k.h, k.s).map((v) => v * k.v) as Lamp['rgb'], soft: 0.35, move: move(k.live, k.sec) }); })
  .add('zenith', '換気孔の上からの光', 1.6, { h: hue(), s: real(0.05, 0.7, 4), v: real(1.5, 4), y: real(3.7, 5.4), live, sec: real(5, 20) }, (s, k) => {
    const c = lightColor(k.h, k.s);
    addGlow(s, 0, { x: 0, y: k.y, z: 0, rgb: c.map((v) => v * k.v) as Lamp['rgb'], soft: 0.3, move: move(k.live, k.sec) });
    s.volumes.push({ x: 0, y: 1.5, z: 0, rx: 1.1, ry: 3.4, rz: 1.1, density: 0.05 + 0.03 * k.v, rgb: [0.02, 0.02, 0.02], emit: c.map((v) => v * 0.05 * k.v) as Lamp['rgb'], rough: 0.4, flow: 0.1 });
  })
  .add('corner', '隅にたまった光', 1.2, { n: int(0, 5), h: hue(), s: real(0.2, 0.9, 4), v: real(0.15, 0.6), y: real(0.1, 2.3), live, sec: real(4, 14) }, (s, k) => {
    const t = Math.PI / 6 + (k.n * Math.PI) / 3, r = k.n % 3 === 1 ? 3.45 : 3.55; addGlow(s, 0, { x: Math.cos(t) * r, y: k.y, z: Math.sin(t) * r, rgb: lightColor(k.h, k.s).map((v) => v * k.v) as Lamp['rgb'], soft: 0.2, move: move(k.live, k.sec) });
  })
  .add('shelf', '棚の一角が明るい', 1.3, { wall: int(0, 3), u: real(-0.8, 0.8, 5), row: int(0, 4), h: hue(), s: real(0.2, 0.8, 4), v: real(0.08, 0.32), live, sec: real(4, 14) }, (s, k) => {
    const phi = SHELF_WALLS[k.wall], l = 3.05; addGlow(s, 0, { x: Math.cos(phi) * l - Math.sin(phi) * k.u * 0.75, y: 0.35 + k.row * 0.48, z: Math.sin(phi) * l + Math.cos(phi) * k.u * 0.75, rgb: lightColor(k.h, k.s).map((v) => v * k.v) as Lamp['rgb'], soft: 0.05, move: move(k.live, k.sec) });
  })
  .add('orb', '床に落ちた灯り', 1.3, { a: turn(), r: real(1.65, 3), h: hue(0.02, 0.6, 9), s: real(0.2, 0.8, 3), v: real(0.2, 0.7), n: few(1, 4) }, (s, k, c, rnd) => {
    const rgb = lightColor(k.h, k.s), at = Array.from({ length: k.n }, (_, i) => { const t = k.a + i * 0.35 * (1 + rnd()), r = k.r + (rnd() - 0.5) * 0.5 * Math.min(i, 1); return [Math.cos(t) * r, Math.sin(t) * r]; });
    addGlow(s, 0, { x: at[0][0], y: 0.16, z: at[0][1], rgb: rgb.map((v) => v * k.v) as Lamp['rgb'], soft: 0.03 });
    s.props.push((p) => at.forEach(([x, z]) => p.floor('orb', x, z, { color: rgb, roll: 1.35, yaw: x * 7 })));
  })
  .add('float', '宙に浮く灯り', 1.4, { in: coin(0.6), a: turn(), y: real(0.7, 2.1), h: hue(), s: real(0.1, 0.8, 4), v: real(0.3, 1), size: real(0.5, 1.6), n: few(1, 5) }, (s, k, c, rnd) => {
    const rgb = lightColor(k.h, k.s), r = k.in ? 0.55 : 2.4, spots = Array.from({ length: k.n }, (_, i) => { const t = k.a + (i / k.n) * 6.2832, y = k.y + (rnd() - 0.5) * 0.5 * Math.min(i, 1), [x, z] = Placer.aside(Math.cos(t) * r, Math.sin(t) * r, 0.09 * k.size, y - 0.15, y + 0.15); return { x, y, z, ph: rnd() }; });
    addGlow(s, 0, { x: k.n > 1 && k.in ? 0 : spots[0].x, y: k.y, z: k.n > 1 && k.in ? 0 : spots[0].z, rgb: rgb.map((v) => v * k.v) as Lamp['rgb'], soft: 0.06 });
    s.props.push((p) => spots.forEach((o) => p.put('orb', o.x, o.y - 0.09, o.z, { color: rgb, s: k.size, bob: 0.05, phase: o.ph })));
  })
  .add('ceiling', '天井を這う光', 1, { a: turn(), r: real(1.7, 3), h: hue(), s: real(0.1, 0.8, 4), v: real(0.1, 0.4), live, sec: real(4, 16) }, (s, k) => { addGlow(s, 0, { x: Math.cos(k.a) * k.r, y: CEIL - 0.12, z: Math.sin(k.a) * k.r, rgb: lightColor(k.h, k.s).map((v) => v * k.v) as Lamp['rgb'], soft: 0.05, move: move(k.live, k.sec) }); })
  .add('under', '床すれすれの光', 1, { a: turn(), r: real(1.6, 2.9), h: hue(), s: real(0.1, 0.8, 4), v: real(0.1, 0.35), live, sec: real(4, 16) }, (s, k) => { addGlow(s, 0, { x: Math.cos(k.a) * k.r, y: 0.07, z: Math.sin(k.a) * k.r, rgb: lightColor(k.h, k.s).map((v) => v * k.v) as Lamp['rgb'], soft: 0.03, move: move(k.live, k.sec) }); })
  .add('stairs', '階段の先の光', 1.3, { up: coin(), h: hue(), s: real(0.05, 0.75, 4), v: real(1, 3.5), live, sec: real(5, 18) }, (s, k) => { addGlow(s, 1, { x: 5.6, y: k.up ? 3.7 : -1.3, z: 0, rgb: lightColor(k.h, k.s).map((v) => v * k.v) as Lamp['rgb'], soft: 0.3, move: move(k.live, k.sec) }); })
  .add('passage', '横通路の奥の光', 1.3, { z: real(2.6, 6), y: real(0.3, 1.8), h: hue(), s: real(0.05, 0.8, 4), v: real(0.25, 0.9), live, sec: real(4, 14) }, (s, k) => { addGlow(s, 1, { x: 6.9, y: k.y, z: k.z, rgb: lightColor(k.h, k.s).map((v) => v * k.v) as Lamp['rgb'], soft: 0.12, move: move(k.live, k.sec) }); })
  .add('mirror', '鏡の前だけが明るい', 0.9, { h: hue(0.05, 0.62, 8), s: real(0.05, 0.5, 3), v: real(0.15, 0.5), live, sec: real(4, 14) }, (s, k) => { addGlow(s, 1, { x: 5.62, y: 2.2, z: 1.55, rgb: lightColor(k.h, k.s).map((v) => v * k.v) as Lamp['rgb'], soft: 0.08, move: move(k.live, k.sec) }); });
