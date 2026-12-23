import { TAU, mod } from '../util/math';
import { hash01 } from '../util/random';
import { AZURE, BRASS, GOLD, hexagon, IVORY, JA, jewel, Surface, tablet, TYPE } from './engrave';

// 方位の弧。頭の上に中心のある、大きな輪の下の縁だけが見えている。北は -Z（yaw 0）。
//   上から　方位の読み（N 18° E）／方位の字と度の目盛り／輪の縁／噛み合って逆に回る、本の背の列／目印
// 向きは、測量の書き方にならって、北か南から東か西へ何度振れているかで示す。

export interface Mark { /** 北から時計回り（ラジアン） */ at: number; text: string; kind: 'home' | 'book' }

const RAD = Math.PI / 180;
/** 弧に見えている角度 */
const SPAN = 130 * RAD;
const NAMES: Record<number, string> = { 0: 'N', 45: 'NE', 90: 'E', 135: 'SE', 180: 'S', 225: 'SW', 270: 'W', 315: 'NW' };
export const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/** 北か南から、東か西へ何度か */
function quadrant(head: number): string {
  const d = Math.round(head / RAD) % 360, side = d < 180 ? 'E' : 'W', off = d < 180 ? d : 360 - d;
  if (off === 0 || off === 180) return off ? 'S' : 'N';
  if (off === 90) return side;
  return off < 90 ? `N ${off}° ${side}` : `S ${180 - off}° ${side}`;
}

/** 本の背の列: 一棚 32 冊と、棚のあいだの六角 */
const SPINES = 32, SLOT = 36;
/** 上の余白。画面の外から描きはじめ、弧の端が画面の縁で終わって見えるように */
const TOP = 30;
/** 弧の両脇の余白。端に寄せた目印の字を、弧の外へ逃がす（狭い画面では取らない） */
const SIDE = 46;

export class Compass {
  private face: Surface;
  private last = '';
  constructor(cv: HTMLCanvasElement) { this.face = new Surface(cv); }

  draw(yaw: number, marks: Mark[]) {
    const { face } = this, head = mod(-yaw, TAU);
    const key = `${head.toFixed(4)}|${face.rev}|${marks.map((m) => m.at.toFixed(3) + m.text).join()}`;
    if (key === this.last || !face.begin()) return;
    this.last = key;
    const { c, w, u } = face, cx = w / 2, y0 = (TOP + 76) * u, ax = cx - (w > 640 * u ? SIDE * u : 0), sag = ax * 0.104;
    // 輪の半径と中心、方位 1 rad あたりの輪の回り
    const R = (ax * ax + sag * sag) / (2 * sag), oy = y0 - R, half = Math.asin(ax / R), k = half / (SPAN / 2);
    const at = (t: number, r: number): [number, number] => [cx + Math.sin(t) * r, oy + Math.cos(t) * r];
    const arc = (r: number, width: number, ink: string) => { c.lineWidth = width; c.strokeStyle = ink; c.beginPath(); c.arc(cx, oy, r, Math.PI / 2 - half, Math.PI / 2 + half); c.stroke(); };
    const ticks = (width: number, ink: string, list: [t: number, r0: number, r1: number][]) => {
      c.lineWidth = width; c.strokeStyle = ink; c.beginPath();
      for (const [t, r0, r1] of list) { c.moveTo(...at(t, r0)); c.lineTo(...at(t, r1)); }
      c.stroke();
    };
    const upright = (t: number, r: number, draw: () => void) => { const [x, y] = at(t, r); c.save(); c.translate(x, y); c.rotate(-t); draw(); c.restore(); };
    c.textAlign = 'center'; c.textBaseline = 'middle';

    // 輪の縁と、字の帯の上の縁
    arc(R, 1.5 * u, GOLD(0.95)); arc(R - 3.5 * u, 0.7 * u, BRASS(0.4));
    arc(R - 45 * u, 0.8 * u, BRASS(0.55)); arc(R - 48 * u, 0.6 * u, BRASS(0.22));
    arc(R + 17 * u, 0.8 * u, BRASS(0.5));

    // 度の目盛りと、方位の字
    const fine: [number, number, number][] = [], mid: [number, number, number][] = [], main: [number, number, number][] = [];
    const h0 = head / RAD, reach = SPAN / 2 / RAD, one = (k * R * RAD) / u >= 4;
    for (let d = Math.ceil(h0 - reach); d <= h0 + reach; d++) {
      const t = (d - h0) * RAD * k, deg = mod(d, 360);
      if (d % 5) { if (one) fine.push([t, R - 3.5 * u, R - 7 * u]); continue; }
      if (d % 15) { mid.push([t, R - 3.5 * u, R - 10 * u]); continue; }
      main.push([t, R - 3.5 * u, R - 14 * u]); main.push([t, R - 45 * u, R - 41 * u]);
      const name = NAMES[deg], big = deg % 90 === 0;
      upright(t, R - (name ? 29 : 25) * u, () => {
        if (big) {
          c.beginPath(); hexagon(c, 0, 0, 14.5 * u); c.fillStyle = 'rgba(10,7,4,.82)'; c.fill(); c.lineWidth = 1.2 * u; c.strokeStyle = GOLD(0.95); c.stroke();
          c.beginPath(); hexagon(c, 0, 0, 11.6 * u); c.lineWidth = 0.6 * u; c.strokeStyle = BRASS(0.45); c.stroke();
        }
        c.font = `${big ? 700 : 400} ${(big ? 15 : name ? 14 : 11) * u}px ${TYPE}`; c.fillStyle = big ? IVORY(1) : name ? GOLD(0.95) : BRASS(0.8);
        c.fillText(name ?? String(deg), 0, 0.8 * u);
      });
    }
    ticks(0.8 * u, BRASS(0.55), fine); ticks(u, GOLD(0.75), mid); ticks(1.4 * u, GOLD(1), main);

    // 本の背の列は、縁の輪と噛み合って逆に回る。一回りで、ちょうど棚の数だけ進む
    const slot = 5 * u, shelves = Math.max(1, Math.round((0.4 * TAU * k * R) / (SLOT * slot))), from = -(head / TAU) * shelves * SLOT, n = Math.ceil((half * R) / slot);
    const spines: [number, number, number][] = [];
    c.fillStyle = BRASS(0.7);
    for (let i = Math.floor(from) - n; i <= from + n; i++) {
      const t = ((i - from) * slot) / R, j = mod(i, SLOT), shelf = mod(Math.floor(i / SLOT), shelves);
      if (j < SPINES) spines.push([t, R + 3.5 * u, R + (6.5 + 7 * hash01(83, shelf, j)) * u]);
      else if (j === SPINES + 1) { c.beginPath(); hexagon(c, ...at(t + slot / 2 / R, R + 9.5 * u), 3 * u); c.fill(); }
    }
    ticks(1.9 * u, BRASS(0.6), spines);
    face.feather(0.2);

    this.needle(quadrant(head), cx, y0, u);
    this.marks(marks, head, (off) => at(off * k, R + 10 * u), w, u);
  }

  /** 正面を指す針と、読み */
  private needle(text: string, cx: number, y0: number, u: number) {
    const { c } = this.face, y = (TOP + 15) * u;
    const g = c.createRadialGradient(cx, y0, 0, cx, y0, 26 * u);
    g.addColorStop(0, 'rgba(255,206,128,.42)'); g.addColorStop(1, 'rgba(255,190,100,0)');
    c.fillStyle = g; c.fillRect(cx - 26 * u, y0 - 26 * u, 52 * u, 52 * u);
    c.beginPath(); tablet(c, cx, y, 104 * u, 25 * u); c.fillStyle = 'rgba(10,7,4,.86)'; c.fill(); c.lineWidth = 1.2 * u; c.strokeStyle = GOLD(0.95); c.stroke();
    c.beginPath(); tablet(c, cx, y, 95 * u, 19 * u); c.lineWidth = 0.6 * u; c.strokeStyle = BRASS(0.45); c.stroke();
    c.font = `700 ${14 * u}px ${TYPE}`; c.fillStyle = IVORY(1); c.fillText(text, cx, y + 0.8 * u);
    c.fillStyle = IVORY(1);
    c.beginPath(); c.moveTo(cx, y0 - 13 * u); c.lineTo(cx + 4.6 * u, y0 + 1.5 * u); c.lineTo(cx, y0 + 21 * u); c.lineTo(cx - 4.6 * u, y0 + 1.5 * u); c.closePath();
    c.strokeStyle = 'rgba(0,0,0,.8)'; c.lineWidth = 2.4 * u; c.stroke(); c.fill();
    c.fillStyle = 'rgba(120,84,36,.9)'; c.beginPath(); c.moveTo(cx, y0 - 13 * u); c.lineTo(cx + 4.6 * u, y0 + 1.5 * u); c.lineTo(cx, y0 + 21 * u); c.closePath(); c.fill();
  }

  /** 目印。弧の外にあるものは、端に寄せる */
  private marks(marks: Mark[], head: number, on: (off: number) => [number, number], w: number, u: number) {
    const { c } = this.face, placed: number[] = [], edge = SPAN * 0.42;
    c.textBaseline = 'alphabetic';
    for (const m of marks) {
      const book = m.kind === 'book', off = wrap(m.at - head), out = Math.abs(off) > edge, [x, y] = on(out ? Math.sign(off) * edge : off);
      jewel(c, x, y, 7.5 * u, book);
      if (out) {
        const s = Math.sign(off);
        c.strokeStyle = book ? AZURE(1) : GOLD(1); c.lineWidth = 1.6 * u; c.beginPath();
        for (const d of [15, 20]) { c.moveTo(x + s * d * u, y - 5 * u); c.lineTo(x + s * (d + 4) * u, y); c.lineTo(x + s * d * u, y + 5 * u); }
        c.stroke();
      }
      const row = placed.some((p) => Math.abs(p - x) < 170 * u) ? 1 : 0;
      placed.push(x);
      c.font = `${13 * u}px ${TYPE}, ${JA}`;
      const side = c.measureText(m.text).width / 2 + 4 * u, tx = Math.min(w - side, Math.max(side, x + (out ? Math.sign(off) * 48 * u : 0))), ty = y + (28 + row * 17) * u;
      c.lineWidth = 3 * u; c.lineJoin = 'round'; c.strokeStyle = 'rgba(5,3,2,.78)'; c.strokeText(m.text, tx, ty);
      c.fillStyle = book ? '#cfe8f5' : '#f3e4c4'; c.fillText(m.text, tx, ty);
    }
  }
}
