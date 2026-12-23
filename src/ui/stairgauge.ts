import { TAU, clamp } from '../util/math';
import { far } from '../world/far';
import { H, STAIR_ENTRY, STAIR_STEPS } from '../world/layout';
import { floorText } from '../world/names';
import { BRASS, GOLD, IVORY, Surface, tablet, TYPE } from './engrave';

// 階の計器。館内と同じ 1 階 16 段の螺旋階段を、真横から見た姿。
// 上り下りすると柱のまわりを回りながら流れ、いま踏んでいる段に灯りがつく。

/** 一階ぶんの高さ */
const FLOOR = 66;
/** 段の先までの長さと、奥行きの見え（少し上から見下ろす） */
const REACH = 19, TILT = 4.5;
/** 手すりの高さ */
const RAIL = 13;
/** 落ちる速さ（階/秒）。これより速く流れるあいだは、一段ずつは描かない（細かな線が、ちらつきになる） */
const BLUR = 1.2;

export class StairGauge {
  private face: Surface;
  private last = '';
  private was = NaN;
  private rush = 0;
  private names = new Map<number, string>();
  private at: number | undefined;
  constructor(cv: HTMLCanvasElement) { this.face = new Surface(cv); }

  /** 遠い一帯では番号の計算が重いので、覚えておく */
  private label(i: number): string {
    const id = far()?.id;
    if (id !== this.at || this.names.size > 400) { this.at = id; this.names.clear(); }
    let s = this.names.get(i);
    if (s === undefined) this.names.set(i, s = floorText(i));
    return s;
  }

  /** z = 基準の階、y = そこからの高さ（m）、stair = 階段の上にいるか */
  draw(dt: number, z: number, y: number, stair: boolean) {
    const { face } = this, now = z + y / H, floor = z + Math.round(y / H);
    const speed = dt > 0 && Math.abs(now - this.was) < 2 ? Math.abs(now - this.was) / dt : 0;
    this.was = now;
    this.rush += (clamp((speed - BLUR * 0.5) / BLUR) - this.rush) * (1 - Math.exp(-dt * 6));
    if (this.rush < 0.01) this.rush = 0;
    const key = `${now.toFixed(3)}|${far()?.id ?? ''}|${stair}|${this.rush.toFixed(2)}|${face.rev}`;
    if (key === this.last || !face.begin()) return;
    this.last = key;
    const { c, w, h, u } = face, x0 = 33 * u, cy = h / 2, span = h / 2 / (FLOOR * u);
    const Y = (l: number) => cy - (l - now) * FLOOR * u;
    /** 高さ l（階）にある段の先 */
    const tip = (l: number, lift = 0): [number, number, number] => { const t = STAIR_ENTRY + l * TAU, d = Math.sin(t); return [x0 + Math.cos(t) * REACH * u, Y(l) + (d * TILT - lift) * u, d]; };

    // 奥の段と手すり → 柱 → 手前の段と手すり
    const i0 = Math.floor((now - span) * STAIR_STEPS) - 6, i1 = Math.ceil((now + span) * STAIR_STEPS) + 2;
    const flight = (front: boolean) => {
      c.beginPath();
      for (let i = i0; i <= i1; i++) { const l = i / STAIR_STEPS, [x, y1, d] = tip(l); if (d > 0 === front) { c.moveTo(x0, Y(l)); c.lineTo(x, y1); } }
      c.globalAlpha = 1 - this.rush; c.strokeStyle = front ? GOLD(0.92) : BRASS(0.4); c.lineWidth = (front ? 1.7 : 1.1) * u; c.stroke();
      c.beginPath();
      let on = false;
      for (let i = i0 * 2; i <= i1 * 2; i++) { const [x, y1, d] = tip(i / STAIR_STEPS / 2, RAIL); if (front ? d < -0.01 : d > 0.01) { on = false; continue; } if (on) c.lineTo(x, y1); else c.moveTo(x, y1); on = true; }
      c.globalAlpha = 1 - this.rush * 0.6; c.strokeStyle = front ? IVORY(0.95) : BRASS(0.5); c.lineWidth = (front ? 1.5 : 0.9) * u; c.stroke();
    };
    flight(false);
    c.globalAlpha = 1; c.fillStyle = '#0d0905'; c.fillRect(x0 - 2 * u, 0, 4 * u, h);
    c.fillStyle = GOLD(0.85); c.fillRect(x0 - 2 * u, 0, u, h); c.fillStyle = BRASS(0.5); c.fillRect(x0 + u, 0, u, h);
    flight(true);
    c.globalAlpha = 1;

    // 階の番号
    const lx = x0 + (REACH + 9) * u;
    c.textBaseline = 'middle'; c.textAlign = 'left';
    for (let i = Math.floor(now - span); i <= Math.ceil(now + span); i++) for (let j = 0; j < 4; j++) {
      const y1 = Y(i + j / 4), k = clamp((Math.abs(y1 - cy) / u - 13) / 10); // いまの階の札に近いものは、よける
      if (k <= 0 || (j && this.rush > 0.5)) continue;
      c.globalAlpha = k; c.fillStyle = GOLD(j ? 0.45 : 0.9); c.fillRect(lx, y1, (j ? 4 : 9) * u, Math.max(1, u));
      if (!j && i !== floor) { c.font = `${12.5 * u}px ${TYPE}`; c.fillText(this.label(i), lx + 13 * u, y1 + 0.5 * u); }
    }
    c.globalAlpha = 1;
    face.feather(0.24, true);

    // いま踏んでいる段の灯りと、いまの階
    const [px, py, d] = tip(now), r = (stair ? 13 : 9) * u, g = c.createRadialGradient(px, py, 0, px, py, r);
    g.addColorStop(0, 'rgba(255,248,230,1)'); g.addColorStop(0.2, 'rgba(255,222,160,.85)'); g.addColorStop(1, 'rgba(255,190,100,0)');
    c.globalAlpha = d < -0.2 ? 0.6 : 1; c.fillStyle = g; c.beginPath(); c.arc(px, py, r, 0, TAU); c.fill(); c.globalAlpha = 1;
    const text = this.label(floor), size = text.length > 4 ? 12.5 : text.length > 3 ? 14 : text.length > 2 ? 17 : 20, left = lx - 5 * u, wide = w - left - u;
    c.beginPath(); tablet(c, left + wide / 2, cy, wide, 27 * u); c.fillStyle = 'rgba(10,7,4,.88)'; c.fill(); c.strokeStyle = GOLD(0.95); c.lineWidth = 1.3 * u; c.stroke();
    c.textAlign = 'center'; c.font = `700 ${size * u}px ${TYPE}`; c.fillStyle = IVORY(1); c.fillText(text, left + wide / 2, cy + u);
  }
}
