import { TAU } from '../util/math';
// 方位の帯。上端の中央に、いま向いている方角を目盛りで示す。北は -Z（yaw 0）。

export interface Mark { /** 北から時計回り（ラジアン） */ at: number; text: string; kind: 'home' | 'book' }

const SPAN = (130 * Math.PI) / 180; // 帯に見えている角度
const NAMES: Record<number, string> = { 0: 'N', 45: 'NE', 90: 'E', 135: 'SE', 180: 'S', 225: 'SW', 270: 'W', 315: 'NW' };
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const TYPE = '"Palatino Linotype", "Book Antiqua", Palatino, "Times New Roman", serif', JA = '"Yu Mincho", "Hiragino Mincho ProN", "Noto Serif JP", serif';

/** 表示の大きさに合わせてキャンバスを整え、CSS px で描けるようにする */
export function fit(cv: HTMLCanvasElement): { c: CanvasRenderingContext2D; w: number; h: number; u: number; changed: boolean } | null {
  const w = cv.clientWidth, h = cv.clientHeight, d = Math.min(devicePixelRatio, 2);
  if (!w || !h) return null;
  const W = Math.round(w * d), H = Math.round(h * d), changed = cv.width !== W || cv.height !== H;
  if (changed) { cv.width = W; cv.height = H; }
  const c = cv.getContext('2d')!;
  c.setTransform(d, 0, 0, d, 0, 0);
  return { c, w, h, u: parseFloat(getComputedStyle(document.documentElement).fontSize) / 16, changed };
}

export class Compass {
  private last = '';
  constructor(private cv: HTMLCanvasElement) {}

  draw(yaw: number, marks: Mark[]) {
    const head = ((-yaw % TAU) + TAU) % TAU;
    const key = `${head.toFixed(3)}|${this.cv.clientWidth}|${marks.map((m) => m.at.toFixed(2) + m.text).join()}`;
    if (key === this.last) return;
    const f = fit(this.cv);
    if (!f) return;
    this.last = key;
    const { c, w, h, u } = f, cx = w / 2, y = 30 * u;
    c.clearRect(0, 0, w, h);
    c.shadowColor = 'rgba(0,0,0,.95)'; c.shadowBlur = 5 * u;
    c.textAlign = 'center'; c.textBaseline = 'alphabetic';
    const X = (a: number) => cx + (a / SPAN) * w, fade = (x: number) => Math.pow(Math.max(0, 1 - Math.abs(x - cx) / cx), 0.7);
    for (let d = 0; d < 360; d += 5) {
      const x = X(wrap((d * Math.PI) / 180 - head)), a = fade(x);
      if (x < 0 || x > w || a <= 0) continue;
      const name = NAMES[d], main = d % 90 === 0;
      c.fillStyle = `rgba(230,196,134,${a * (name ? 1 : d % 15 ? 0.45 : 0.75)})`;
      const l = (name ? 11 : d % 15 ? 4 : 7) * u;
      c.fillRect(x - 0.5 * u, y - l, Math.max(1, u), l);
      if (name) {
        c.font = `${main ? 700 : 400} ${(main ? 19 : 12) * u}px ${TYPE}`;
        c.fillStyle = main ? `rgba(255,241,214,${a})` : `rgba(214,190,150,${a})`;
        c.fillText(name, x, y - 15 * u);
      }
    }
    // 基線は中央が明るく、両端へ消える
    const g = c.createLinearGradient(0, 0, w, 0);
    g.addColorStop(0, 'rgba(214,180,122,0)'); g.addColorStop(0.5, 'rgba(244,213,156,.95)'); g.addColorStop(1, 'rgba(214,180,122,0)');
    c.fillStyle = g; c.fillRect(0, y, w, Math.max(1, u)); c.globalAlpha = 0.45; c.fillRect(w * 0.12, y + 3.5 * u, w * 0.76, Math.max(1, 0.7 * u)); c.globalAlpha = 1;
    // 目印: 帯の外にあるものは、端に寄せる
    const placed: number[] = [];
    for (const m of marks) {
      const off = wrap(m.at - head), edge = Math.abs(off) > SPAN * 0.43, x = edge ? cx + Math.sign(off) * w * 0.43 : X(off), my = y + 13 * u;
      c.save(); c.translate(x, my);
      c.strokeStyle = c.fillStyle = m.kind === 'book' ? '#a9d4ea' : '#f4d59c'; c.lineWidth = 1.4 * u;
      c.beginPath();
      if (edge) { const s = Math.sign(off); c.moveTo(-3 * u * s, -5 * u); c.lineTo(3 * u * s, 0); c.lineTo(-3 * u * s, 5 * u); c.stroke(); }
      else { for (let i = 0; i < 6; i++) { const t = ((i * 60 + 30) * Math.PI) / 180; c.lineTo(Math.cos(t) * 5.5 * u, Math.sin(t) * 5.5 * u); } c.closePath(); c.stroke(); c.beginPath(); c.arc(0, 0, 1.6 * u, 0, TAU); c.fill(); }
      c.restore();
      const row = placed.some((p) => Math.abs(p - x) < 130 * u) ? 1 : 0;
      placed.push(x);
      c.font = `${12 * u}px ${JA}`; const half = c.measureText(m.text).width / 2 + 4 * u; c.fillStyle = m.kind === 'book' ? '#c3e2f2' : '#e8d9ba';
      c.fillText(m.text, Math.min(w - half, Math.max(half, x)), my + (20 + row * 16) * u);
    }
    // 正面の針
    c.fillStyle = '#fff1d6'; c.beginPath(); c.moveTo(cx - 5 * u, y + 1); c.lineTo(cx + 5 * u, y + 1); c.lineTo(cx, y - 7 * u); c.closePath(); c.fill();
  }
}
