import { H } from '../layout';
import { hash01 } from '../../util/random';
import { RGB, Slot, coin, hsv, hue, int, lightColor, oneOf, real, turn } from './core';
import { CellState, Drift, Volume, addGlow } from './state';

// 空気の異変。霧や煙（HAZE）・漂うもの（MOTES）は室ごと、換気孔（SHAFT）は柱ごとに数階ぶん続く。
// 霧も煙も光の柱も暗がりも、すべて「縁に向かって薄くなる楕円体」（state.ts の Volume）で書く。

const vol = (v: Partial<Volume> & Pick<Volume, 'density' | 'rgb'>): Volume => ({ x: 0, y: 1.2, z: 0, rx: 3.4, ry: 2, rz: 3.4, rough: 0.5, flow: 0.15, ...v });
const air = (s: CellState, a: CellState['air']) => { s.air = { ...s.air, ...a }; };
const soft = (h: number, s: number, v: number): RGB => hsv(h, s, v);

export const HAZE = new Slot<CellState>('haze', '室の空気', () => 2.8)
  .add('floormist', '床を這う霧', 1.6, { h: hue(0.05, 0.65, 6), s: real(0, 0.35, 3), top: real(0.25, 0.9), d: real(0.6, 2.4), rough: real(0.3, 1), flow: real(0.05, 0.4) }, (s, k) => { s.volumes.push(vol({ y: 0, ry: k.top, density: k.d, rgb: soft(k.h, k.s, 0.34), rough: k.rough, flow: k.flow })); })
  .add('smoke', '天井に溜まった煙', 1.3, { h: hue(0.02, 0.12, 3), v: real(0.05, 0.3), thick: real(0.4, 1.1), d: real(0.6, 2.2), flow: real(0.05, 0.3) }, (s, k) => { s.volumes.push(vol({ y: 2.6, ry: k.thick, density: k.d, rgb: soft(k.h, 0.3, k.v), rough: 0.8, flow: k.flow })); })
  .add('fill', '霧に満ちた室', 1.4, { h: hue(), s: real(0, 0.5, 4), v: real(0.15, 0.45), d: real(0.25, 1.1) }, (s, k) => { s.volumes.push(vol({ ry: 2.2, density: k.d, rgb: soft(k.h, k.s, k.v), rough: 0.35 })); air(s, { echo: 0.5 }); })
  .add('band', '腰の高さの霧の帯', 1, { y: real(0.6, 1.9), t: real(0.1, 0.3), d: real(1, 3.4), h: hue(0, 1, 9), s: real(0, 0.3, 3) }, (s, k) => { s.volumes.push(vol({ y: k.y, ry: k.t, density: k.d, rgb: soft(k.h, k.s, 0.32), rough: 0.6, flow: 0.08 })); })
  .add('dark', '灯りの届かない暗がり', 1.4, { a: turn(), r: real(1.2, 2.7), y: real(0.4, 1.7), size: real(0.8, 1.7), d: real(1.4, 4.5) }, (s, k) => { s.volumes.push(vol({ x: Math.cos(k.a) * k.r, y: k.y, z: Math.sin(k.a) * k.r, rx: k.size, ry: k.size, rz: k.size, density: k.d, rgb: [0, 0, 0], rough: 0.2, flow: 0.04 })); })
  .add('cloud', '浮かぶ雲', 1.2, { n: int(1, 4), a: turn(), y: real(1.4, 2.2), size: real(0.35, 0.9), d: real(1.6, 4), flow: real(0.02, 0.1) }, (s, k, c, rnd) => {
    for (let i = 0; i < k.n; i++) { const t = k.a + (i / k.n) * 6.28, r = 1.9 + rnd() * 0.7; s.volumes.push(vol({ x: Math.cos(t) * r, y: k.y + (rnd() - 0.5) * 0.4, z: Math.sin(t) * r, rx: k.size * (0.9 + rnd() * 0.5), ry: k.size * 0.42, rz: k.size * (0.9 + rnd() * 0.5), density: k.d, rgb: [0.4, 0.38, 0.35], rough: 1, flow: k.flow })); }
  })
  .add('pillar', '光の柱', 1.3, { a: turn(), r: real(1.7, 2.8), w: real(0.12, 0.45), h: hue(), s: real(0, 0.7, 4), v: real(0.05, 0.25), n: int(1, 3) }, (s, k) => {
    const c = lightColor(k.h, k.s);
    for (let i = 0; i < k.n; i++) { const t = k.a + (i / k.n) * 6.28; s.volumes.push(vol({ x: Math.cos(t) * k.r, y: 1.3, z: Math.sin(t) * k.r, rx: k.w, ry: 2.6, rz: k.w, density: 0.9, rgb: [0.02, 0.02, 0.02], emit: c.map((v) => v * k.v) as RGB, rough: 0.3, flow: 0.06 })); }
    addGlow(s, 0, { x: Math.cos(k.a) * k.r, y: 0.25, z: Math.sin(k.a) * k.r, rgb: c.map((v) => v * k.v * 1.6) as RGB, soft: k.w * k.w + 0.04 });
  })
  .add('gas', '色のついた空気', 1.3, { h: hue(), s: real(0.25, 0.65, 3), v: real(0.12, 0.32), d: real(0.3, 1), low: coin(), rough: real(0.3, 1) }, (s, k) => { s.volumes.push(vol({ y: k.low ? 0.2 : 1.4, ry: k.low ? 1.1 : 1.9, density: k.d, rgb: soft(k.h, k.s, k.v), rough: k.rough, flow: 0.12 })); })
  .add('halo', '灯りのまわりの暈', 1.1, { h: hue(), s: real(0.1, 0.8, 4), size: real(0.35, 1), v: real(0.05, 0.25), side: int(0, 2) }, (s, k) => {
    const c = lightColor(k.h, k.s).map((v) => v * k.v) as RGB, L: [number, number][] = [[1.59 - 0.849, 2.754 + 0.49], [-1.59 + 0.849, -2.754 - 0.49]];
    L.forEach(([x, z], i) => { if (k.side !== i) s.volumes.push(vol({ x, y: 2.02, z, rx: k.size, ry: k.size, rz: k.size, density: 1.1, rgb: [0.1, 0.1, 0.1], emit: c, rough: 0.2, flow: 0.05 })); });
  })
  .add('grey', '色の抜けた室', 1.1, { sat: real(0, 0.35), haze: real(0, 1) }, (s, k) => { air(s, { sat: k.sat, haze: k.haze }); })
  .add('vivid', '色の濃い室', 0.8, { sat: real(1.35, 1.8) }, (s, k) => { air(s, { sat: k.sat }); })
  .add('frozen', '埃の止まった室', 1, { dust: real(2, 4.5) }, (s, k) => { air(s, { dust: k.dust, fall: 0, drift: 0, wind: 0.05, hum: 0.1 }); })
  .add('updraft', '埃の昇る室', 1, { v: real(2, 6), dust: real(1.5, 3.5) }, (s, k) => { air(s, { dust: k.dust, fall: -k.v }); })
  .add('draught', '風の抜ける室', 1, { v: real(0.6, 1.8), dust: real(1.2, 2.6), wind: real(2, 4) }, (s, k) => { air(s, { dust: k.dust, drift: k.v, wind: k.wind }); })
  .add('hush', '音の吸われる室', 1.2, { echo: real(0, 0.1), hum: real(0, 0.15) }, (s, k) => { air(s, { echo: k.echo, hum: k.hum, wind: 0.1 }); })
  .add('choir', '響きすぎる室', 1, { echo: real(1.7, 2.4), hum: real(1.2, 2.4), tone: real(0.1, 0.95) }, (s, k) => { air(s, { echo: k.echo, hum: k.hum, tone: k.tone }); });

// ── 漂うもの ──
type K = Drift['kind'];
/** 種類ごとの既定値: 大きさ・落ちる速さ・揺れ・回り方・色・光り方 */
const KINDS: Record<K, Omit<Drift, 'kind' | 'where' | 'count'>> = {
  paper: { size: 0.19, fall: 0.7, sway: 1, spin: 1, rgb: [0.5, 0.44, 0.33], emit: 0 },
  ash: { size: 0.02, fall: 0.22, sway: 0.8, spin: 1.4, rgb: [0.24, 0.23, 0.22], emit: 0 },
  snow: { size: 0.016, fall: 0.35, sway: 0.7, spin: 0.6, rgb: [0.7, 0.72, 0.75], emit: 0 },
  ember: { size: 0.011, fall: -0.3, sway: 1.1, spin: 1, rgb: [1.6, 0.55, 0.12], emit: 1 },
  glyph: { size: 0.075, fall: 0.18, sway: 0.5, spin: 0.35, rgb: [0.025, 0.02, 0.016], emit: 0 },
  feather: { size: 0.07, fall: 0.28, sway: 1.8, spin: 0.7, rgb: [0.62, 0.6, 0.56], emit: 0 },
  mote: { size: 0.013, fall: -0.05, sway: 1.4, spin: 0, rgb: [0.9, 0.95, 0.7], emit: 1 },
  drop: { size: 0.011, fall: 3.4, sway: 0, spin: 0, rgb: [0.35, 0.4, 0.42], emit: 0.25 },
  petal: { size: 0.042, fall: 0.3, sway: 1.5, spin: 1.2, rgb: [0.4, 0.09, 0.08], emit: 0 },
};
export const drift = (kind: K, where: Drift['where'], count: number, o: Partial<Drift> = {}): Drift => ({ kind, where, count, ...KINDS[kind], ...o });

export const MOTES = new Slot<CellState>('motes', '室に漂うもの', () => 1.7)
  .add('snow', '雪の降る室', 1.2, { n: int(6, 22), v: real(0.15, 0.6), size: real(0.6, 1.6), up: coin(0.15) }, (s, k) => { s.drifts.push(drift('snow', 'room', k.n * 26, { fall: k.up ? -k.v : k.v, size: 0.019 * k.size })); if (s.floor.cover === 0) { s.floor.cover = 0.55; s.floor.coverRgb = [0.62, 0.64, 0.68]; } })
  .add('ash', '灰の降る室', 1.2, { n: int(6, 22), v: real(0.08, 0.4), size: real(0.6, 1.8), g: real(0.05, 0.35) }, (s, k) => { s.drifts.push(drift('ash', 'room', k.n * 24, { fall: k.v, size: 0.024 * k.size, rgb: [k.g, k.g * 0.96, k.g * 0.92] })); })
  .add('ember', '火の粉の漂う室', 1, { n: int(3, 14), v: real(-0.6, 0.2), h: hue(0.01, 0.1, 3), e: real(0.6, 2) }, (s, k) => { s.drifts.push(drift('ember', 'room', k.n * 16, { fall: k.v, rgb: hsv(k.h, 0.85, k.e * 1.6) })); })
  .add('glyph', '文字の漂う室', 1.5, { n: int(4, 22), v: real(-0.35, 0.35), size: real(0.6, 2.2), sway: real(0.1, 1), lit: coin(0.3), h: hue(0.05, 0.6, 5) }, (s, k) => { s.drifts.push(drift('glyph', 'room', k.n * 10, { fall: k.v, size: 0.06 * k.size, sway: k.sway, ...(k.lit ? { emit: 1, rgb: hsv(k.h, 0.5, 0.7) } : {}) })); })
  .add('feather', '羽根の舞う室', 1, { n: int(2, 9), v: real(0.1, 0.4), size: real(0.7, 1.5), dark: coin(0.35) }, (s, k) => { s.drifts.push(drift('feather', 'room', k.n * 8, { fall: k.v, size: 0.07 * k.size, ...(k.dark ? { rgb: [0.04, 0.04, 0.045] as RGB } : {}) })); })
  .add('mote', '光の粒の漂う室', 1.4, { n: int(3, 18), v: real(-0.25, 0.15), h: hue(), s: real(0.1, 0.9, 4), e: real(0.5, 1.8), sway: real(0.6, 2) }, (s, k) => { s.drifts.push(drift('mote', 'room', k.n * 12, { fall: k.v, sway: k.sway, rgb: hsv(k.h, k.s, k.e) })); })
  .add('drop', '天井から滴る室', 1, { n: int(1, 8), v: real(2.4, 4.4), up: coin(0.2) }, (s, k) => { s.drifts.push(drift('drop', 'room', k.n * 6, { fall: k.up ? -k.v * 0.35 : k.v })); s.floor.damp = Math.max(s.floor.damp, 0.75); })
  .add('petal', '花びらの散る室', 1, { n: int(3, 14), v: real(0.12, 0.45), h: hue(0.9, 1.12, 5), s: real(0.2, 0.85, 4), l: real(0.3, 0.8) }, (s, k) => { s.drifts.push(drift('petal', 'room', k.n * 14, { fall: k.v, rgb: hsv(k.h, k.s, k.l) })); })
  .add('paper', '紙の舞う室', 1.2, { n: int(1, 6), v: real(-0.3, 0.4), size: real(0.5, 1.1), sway: real(0.8, 2.4) }, (s, k) => { s.drifts.push(drift('paper', 'room', k.n * 8, { fall: k.v, sway: k.sway, size: 0.17 * k.size })); });

// ── 換気孔 ──
/** 換気孔の異変は、同じ柱の、この階数ごとに決まる（上下の階へ途切れずに続く） */
export const SHAFT_SPAN = 14;
/** 階の絶対の高さ（m）。繰り返しがずれないように、階の番号の余りから作る */
const height = (z: number) => (((z % 56) + 56) % 56) * H;

export const SHAFT = new Slot<CellState>('shaft', '換気孔', () => 1)
  .add('paper', '紙の降り続ける換気孔', 1.6, { n: int(3, 14), v: real(0.35, 1), size: real(0.7, 1.15), up: coin(0.25) }, (s, k) => { s.drifts.push(drift('paper', 'shaft', k.n * 10, { fall: k.up ? -k.v * 0.6 : k.v, size: 0.19 * k.size })); })
  .add('glyph', '文字の昇る換気孔', 1.2, { n: int(5, 22), v: real(-0.8, 0.6), size: real(0.7, 2.4), lit: coin(0.4), h: hue(0.05, 0.6, 5) }, (s, k) => { s.drifts.push(drift('glyph', 'shaft', k.n * 10, { fall: k.v, size: 0.075 * k.size, ...(k.lit ? { emit: 1, rgb: hsv(k.h, 0.45, 0.8) } : {}) })); })
  .add('ash', '灰か雪の降る換気孔', 1.1, { n: int(8, 24), v: real(0.15, 0.7), snow: coin(), up: coin(0.2), size: real(0.8, 1.8) }, (s, k) => { s.drifts.push(drift(k.snow ? 'snow' : 'ash', 'shaft', k.n * 24, { fall: k.up ? -k.v : k.v, size: 0.024 * k.size })); })
  .add('ember', '火の粉の昇る換気孔', 1.1, { n: int(4, 20), v: real(0.3, 1.3), h: hue(0.01, 0.1, 3), glow: real(0.5, 2) }, (s, k) => { s.drifts.push(drift('ember', 'shaft', k.n * 10, { fall: -k.v, rgb: hsv(k.h, 0.85, 1.8) })); addGlow(s, 0, { x: 0, y: -1.6, z: 0, rgb: lightColor(k.h, 0.85).map((v) => v * k.glow) as RGB, soft: 0.4, move: (e) => 0.8 + 0.12 * Math.sin(e.t * 1.7) + 0.08 * Math.sin(e.t * 3.1) }); })
  .add('feather', '羽根の落ちる換気孔', 0.9, { n: int(3, 12), v: real(0.15, 0.5), dark: coin(0.4) }, (s, k) => { s.drifts.push(drift('feather', 'shaft', k.n * 8, { fall: k.v, ...(k.dark ? { rgb: [0.04, 0.04, 0.045] as RGB } : {}) })); })
  .add('drop', '滴の落ちる換気孔', 1, { n: int(3, 20), v: real(3, 6), up: coin(0.25) }, (s, k) => { s.drifts.push(drift('drop', 'shaft', k.n * 8, { fall: k.up ? -k.v * 0.4 : k.v })); s.floor.damp = Math.max(s.floor.damp, 0.55); })
  .add('mist', '霧の溜まった換気孔', 1.3, { h: hue(0.05, 0.65, 6), s: real(0, 0.4, 3), v: real(0.1, 0.4), d: real(0.4, 1.6), flow: real(0.1, 0.6) }, (s, k) => { s.volumes.push(vol({ y: 0, rx: 1.35, ry: 40, rz: 1.35, density: k.d, rgb: hsv(k.h, k.s, k.v), rough: 1, flow: k.flow })); })
  .add('beam', '光の立つ換気孔', 1.4, { h: hue(), s: real(0, 0.75, 4), v: real(0.03, 0.16), w: real(0.25, 1.1), power: real(0.6, 2.2), up: coin() }, (s, k) => {
    const c = lightColor(k.h, k.s);
    s.volumes.push(vol({ y: 0, rx: k.w, ry: 60, rz: k.w, density: 0.6, rgb: [0.01, 0.01, 0.01], emit: c.map((v) => v * k.v) as RGB, rough: 0.25, flow: 0.2 }));
    addGlow(s, 0, { x: 0, y: k.up ? -1.2 : 3.9, z: 0, rgb: c.map((v) => v * k.power) as RGB, soft: 0.35 });
  })
  .add('dark', '底の見えない換気孔', 1, { d: real(1.5, 5), y: real(-3, -0.6) }, (s, k) => { s.volumes.push(vol({ y: k.y - 12, rx: 1.4, ry: 12, rz: 1.4, density: k.d, rgb: [0, 0, 0], rough: 0.1, flow: 0 })); })
  .add('rope', '綱の下がる換気孔', 1.3, { n: int(1, 5), a: turn(), r: real(0, 0.95), thick: real(0.6, 2), sway: real(0, 0.012, 3) }, (s, k) => {
    s.props.push((p) => { for (let i = 0; i < k.n; i++) { const t = k.a + (i / k.n) * 6.2832; p.put('rope', Math.cos(t) * k.r, H, Math.sin(t) * k.r, { s: [k.thick, H, k.thick], tint: i / 7 }); } });
  })
  .add('hung', '吊るされたものの並ぶ換気孔', 1.3, { what: oneOf('book', 'lantern', 'chair', 'bell', 'cage', 'key', 'orb', 'umbrella', 'frame', 'clock'), every: int(1, 3), a: turn(), r: real(0, 0.7), y: real(0.9, 2.1), swing: real(0, 0.1, 3) }, (s, k, c) => {
    s.props.push((p) => {
      const x = Math.cos(k.a) * k.r, z = Math.sin(k.a) * k.r, n = ((c.z % k.every) + k.every) % k.every;
      p.put('rope', x, H, z, { s: [0.5, n === 0 ? H - k.y : H, 0.5] });
      if (n !== 0) return;
      const top: Record<string, number> = { book: 0.27, lantern: 0.36, chair: 0.96, bell: 0.15, cage: 0.5, key: 0.07, orb: 0.18, umbrella: 0.9, frame: 1.3, clock: 0.35 };
      const o = { yaw: k.a + c.z * 0.7, swing: k.swing, phase: hash01(c.z, 3) };
      if (k.what === 'book') p.put('book', x, k.y - top.book, z, { ...o, pitch: 0, s: [0.19, 0.27, 0.045], tint: hash01(c.z, 5) });
      else p.put(k.what, x, k.y - top[k.what], z, k.what === 'orb' ? { ...o, color: [1, 0.74, 0.46] } : o);
      if (k.r < 0.02) return;
      p.put('rope', x, k.y - top[k.what], z, { s: [0.5, Math.max(0.05, k.y - top[k.what]), 0.5] });
    });
    if (k.what === 'lantern' || k.what === 'orb') { const n = ((c.z % k.every) + k.every) % k.every; if (n === 0) addGlow(s, 0, { x: Math.cos(k.a) * k.r, y: k.y - 0.2, z: Math.sin(k.a) * k.r, rgb: [0.5, 0.35, 0.2], soft: 0.05 }); }
  })
  .add('books', '本の昇っていく換気孔', 1.5, { n: int(4, 26), turns: int(1, 3), r: real(0.45, 1), open: coin(0.35), bob: coin(0.4), spin: real(-0.4, 0.4, 4), dir: coin() }, (s, k, c) => {
    // 螺旋は階をまたいでつながる
    s.props.push((p) => { for (let i = 0; i < k.n; i++) {
      const f = i / k.n, t = (k.dir ? 1 : -1) * f * 6.2832 * k.turns, id = hash01(c.z, i, 11), o = { yaw: -t, spin: k.spin, bob: k.bob ? 0.05 : 0, phase: hash01(c.z, i, 12) };
      if (k.open) p.put('open', Math.cos(t) * k.r, f * H, Math.sin(t) * k.r, { ...o, tint: id, pitch: 0.2 });
      else p.put('book', Math.cos(t) * k.r, f * H, Math.sin(t) * k.r, { ...o, tint: id, pitch: 0.3 * (hash01(c.z, i, 13) - 0.5), s: [0.18, 0.045, 0.26] });
    } });
  })
  .add('steps', '宙に架かった段', 1, { n: int(8, 16), r: real(0.55, 0.9), stone: coin(), gap: int(0, 5) }, (s, k, c) => {
    s.props.push((p) => { for (let i = 0; i < k.n; i++) {
      if (k.gap && (i + (height(c.z) | 0)) % 6 === k.gap) continue;
      const f = i / k.n, t = f * 6.2832; p.put(k.stone ? 'cube' : 'book', Math.cos(t) * k.r, f * H, Math.sin(t) * k.r, { yaw: -t, s: [0.5, 0.05, 0.24], tint: hash01(i, 21) });
    } });
  })
  .add('threads', '垂れ下がる糸と紙', 1.1, { n: int(3, 12), r: real(0.3, 1.1), per: int(1, 6) }, (s, k, c) => {
    s.props.push((p) => { for (let i = 0; i < k.n; i++) {
      const t = (i / k.n) * 6.2832 + hash01(i, 31), r = k.r * (0.5 + 0.5 * hash01(i, 32)), x = Math.cos(t) * r, z = Math.sin(t) * r;
      p.put('rope', x, H, z, { s: [0.12, H, 0.12] });
      for (let j = 0; j < k.per; j++) p.put('sheet', x, ((j + hash01(c.z, i, j)) / k.per) * H, z, { pitch: Math.PI / 2, yaw: hash01(c.z, i, j, 1) * 6.28, tint: hash01(i, j), swing: 0.08, phase: hash01(i, j, 2) });
    } });
  });
