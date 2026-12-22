import { Dice, RGB, Slot, coin, few, hue, int, lightColor, oneOf, real } from './core';
import { lerp } from '../../util/math';
import { NEUTRAL } from './air';
import type { Volume } from './state';

// 渡ってくるもの。室に留まらず、図書館を通り過ぎていく出来事（翳り・明るみ・色・霧・渡る灯り…）。
// 位置は「先頭がいまいる所から何室ぶん離れているか」だけで決まる。灯りに掛ける倍率と、混ぜる色を返せばよい。
// ここの出来事だけは座標からではなく、そのときの乱数で起こる。

/** 通り過ぎるもの 1 つ */
export interface Passage {
  /** 進む向き（室・回廊・階）。長さは 1 でなくてもよい（大きいほど、その向きに速く消える） */ dir: [number, number, number];
  /** 進む速さ（室/秒）、幅（室）、続く波の数と間隔 */ speed: number; width: number; trains: number; gap: number;
  /** 通り過ぎる瞬間の明るさ（倍率）と、混ざる色・その濃さ */ level: number; rgb?: RGB; mix?: number;
  /** 灯りの最低の明るさ（暗い灯りも、これだけは明るくなる） */ lift?: number;
  /** 一緒に流れてくる空気の塊（回廊に沿って動く） */ cloud?: Volume;
  /** 現れる遠さ（室） */ start: number;
}
export const blankPassage = (): Passage => ({ dir: [1, 0, 0], speed: 0.95, width: 1.7, trains: 1, gap: 6, level: 0.07, start: 18 });

/** 進む向き: 回廊に沿って・横通路の方向へ・上下に・斜めに */
const DIRS: [number, number, number][] = [[1, 0, 0], [1, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1], [0, 0, 1], [0.8, 0.6, 0]];
const way = { dir: int(0, DIRS.length - 1), back: coin() };
const course = (p: Passage, k: { dir: number; back: boolean }, speed: number) => {
  p.dir = DIRS[k.dir].map((v) => (k.back ? -v : v)) as Passage['dir'];
  p.speed = speed * (k.dir === 4 || k.dir === 5 ? 1.5 : 1); // 上下は階が近いぶん、速く渡る
  if (k.dir === 3) p.start = 11;
};

export const EVENTS = new Slot<Passage>('event', '渡ってくるもの')
  .add('shade', '翳りの波', 3, { ...way, v: real(0.6, 1.4), w: real(1, 3.2), low: real(0.04, 0.3) }, (p, k) => { course(p, k, k.v); p.width = k.w; p.level = k.low; })
  .add('swell', '明るみの波', 2, { ...way, v: real(0.6, 1.5), w: real(1, 3), high: real(1.7, 2.6), lift: real(0.3, 0.8) }, (p, k) => { course(p, k, k.v); p.width = k.w; p.level = k.high; p.lift = k.lift; })
  .add('hue', '色の波', 2.4, { ...way, v: real(0.5, 1.2), w: real(1.4, 4), h: hue(), s: real(0.5, 0.9, 4), level: real(0.6, 1.3) }, (p, k) => { course(p, k, k.v); p.width = k.w; p.level = k.level; p.rgb = lightColor(k.h, k.s); p.mix = 1; })
  .add('train', '続けて寄せる波', 1.6, { ...way, v: real(0.8, 1.6), w: real(0.7, 1.3), n: int(2, 7), gap: real(2.6, 5), low: real(0.05, 0.4) }, (p, k) => { course(p, k, k.v); p.width = k.w; p.trains = k.n; p.gap = k.gap; p.level = k.low; })
  .add('walker', '渡っていく灯り', 2, { ...way, v: real(0.45, 1), h: hue(0, 0.65, 8), s: real(0.2, 0.7, 3), high: real(1.8, 3) }, (p, k) => { course(p, k, k.v); p.width = 0.55; p.level = k.high; p.lift = 1; p.rgb = lightColor(k.h, k.s); p.mix = 0.8; })
  .add('fogbank', '流れてくる霧', 2, { back: coin(), v: real(0.18, 0.4), d: real(0.35, 1), v2: real(0.15, 0.4), rx: real(4, 11), top: real(0.8, 2.4), dim: real(0.5, 0.9) }, (p, k) => {
    course(p, { dir: 0, back: k.back }, k.v); p.width = k.rx / 9; p.level = k.dim; p.start = 7;
    p.cloud = { x: 0, y: 0.6, z: 0, rx: k.rx, ry: k.top, rz: 2.6, density: k.d, rgb: [k.v2, k.v2 * 0.95, k.v2 * 0.88], rough: 0.9, flow: 0.15 };
  })
  .add('breath', '図書館が、ひとつ息をする', 1.4, { sec: real(5, 12), low: real(0.05, 0.4), n: few(1, 3) }, (p, k) => {
    // 向きのない波: すべての灯りがいっせいに沈み、また戻る
    p.dir = [0, 0, 0]; p.width = 1; p.level = k.low; p.start = 3; p.speed = 6 / k.sec; p.trains = k.n; p.gap = 5;
  })
  .add('narrow', '一室ずつ消えていく灯り', 1.4, { back: coin(), v: real(0.3, 0.6), low: real(0.04, 0.1), n: int(1, 3) }, (p, k) => { course(p, { dir: 0, back: k.back }, k.v); p.width = 0.75; p.level = k.low; p.trains = k.n; p.gap = 2.2; p.start = 10; })
  .add('dye', '色の抜ける波', 1.2, { ...way, v: real(0.5, 1), w: real(2, 5), level: real(0.5, 1) }, (p, k) => { course(p, k, k.v); p.width = k.w; p.level = k.level; p.rgb = lightColor(0.6, 0.03); p.mix = 1; })
  .add('pair', '追いかけ合うふたつの灯り', 1.2, { ...way, v: real(0.6, 1.2), h: oneOf(0.03, 0.12, 0.45, 0.58, 0.95), gap: real(1.6, 4) }, (p, k) => { course(p, k, k.v); p.width = 0.6; p.trains = 2; p.gap = k.gap; p.level = 2.2; p.lift = 0.9; p.rgb = lightColor(k.h, 0.6); p.mix = 0.8; });

/** 次の出来事までの秒数（最初の 1 回は少し早め） */
const EVERY = [240, 540], FIRST = [150, 300];
const between = ([a, b]: number[]) => a + Math.random() * (b - a);

export class Happenings {
  now: Passage | null = null;
  /** いまの出来事の id（開発用） */ id = '';
  private next = between(FIRST);
  private pos = 0;

  /** dt は歩いているあいだだけ渡す（本を読んでいるあいだに、過ぎてしまわないように） */
  update(dt: number, allowed: boolean) {
    if (!this.now) { this.next -= dt; if (this.next <= 0 && allowed) this.start(); return; }
    this.pos += this.now.speed * dt;
    if (this.pos > this.now.start + (this.now.trains - 1) * this.now.gap) this.end();
  }
  /** 基準の室が動いたとき。出来事は、図書館の中の同じ場所に留まる */
  shift(dr: number, dq: number, dz: number) {
    const p = this.now; if (!p) return;
    const d = dr * p.dir[0] + dq * p.dir[1] + dz * p.dir[2];
    if (Math.abs(d) > p.start) this.end(); else this.pos -= d;
  }
  /** id と調整値を指定して起こすこともできる */
  start(id?: string, over?: Record<string, unknown>) {
    const d = new Dice(Math.floor(Math.random() * 1e9), 0, 0, 77), c = { q: 0, r: 0, z: 0, calm: 1, air: NEUTRAL };
    const def = id ? EVENTS.defs.find((x) => x.id === id || x.id === `event.${id}`) : EVENTS.pick(c, d);
    if (!def) throw new Error(`出来事がありません: ${id}`);
    const p = blankPassage(); def.apply(p, c, d, over);
    this.now = p; this.id = def.id; this.pos = -p.start;
  }
  end() { this.now = null; this.id = ''; this.next = between(EVERY); }

  /** その室が、いまどれだけ波の中にいるか（0..1） */
  at(dr: number, dq: number, dz: number): number {
    const p = this.now; if (!p) return 0;
    const s = dr * p.dir[0] + dq * p.dir[1] + dz * p.dir[2] - this.pos;
    let v = 0;
    for (let i = 0; i < p.trains; i++) { const w = (s + i * p.gap) / p.width; v = Math.max(v, Math.exp(-w * w)); }
    return v;
  }
  /** 灯りに出来事を掛ける。out は [赤, 緑, 青, 見た目の明るさ]（light を掛け済み） */
  tint(out: Float32Array, o: number, f: number) {
    const p = this.now!; if (f < 0.002) return;
    const l = 0.2126 * out[o] + 0.7152 * out[o + 1] + 0.0722 * out[o + 2], k = lerp(1, p.level, f), up = p.lift ? Math.max(1, (p.lift * f * 0.775) / Math.max(l * k, 1e-4)) : 1;
    for (let i = 0; i < 3; i++) { const own = out[o + i]; out[o + i] = (p.rgb ? lerp(own, (p.rgb[i] * l) / 0.775, (p.mix ?? 1) * f) : own) * k * up; }
    out[o + 3] *= k * Math.min(up, 6);
  }
  /** 流れてくる空気の塊（基準の室からの座標） */
  cloud(pitch: number): Volume | null {
    const p = this.now; if (!p?.cloud) return null;
    return { ...p.cloud, x: this.pos * pitch * Math.sign(p.dir[0]) };
  }
}
