import { TAU } from '../util/math';

// 館内の計器を彫る道具: 金の色、字体、六角形と、画面の大きさに合わせて測り直すキャンバス。

export const TYPE = '"Palatino Linotype", "Book Antiqua", Palatino, "Times New Roman", serif', JA = '"Yu Mincho", "Hiragino Mincho ProN", "Noto Serif JP", serif';
export const GOLD = (a: number) => `rgba(244,213,156,${a})`;
export const BRASS = (a: number) => `rgba(214,180,122,${a})`;
export const IVORY = (a: number) => `rgba(255,241,214,${a})`;
/** 探した本の色 */
export const AZURE = (a: number) => `rgba(169,212,234,${a})`;

/** (x, y) を中心とする六角形をなぞる。頂点が真上に来る向き */
export function hexagon(p: CanvasPath, x: number, y: number, r: number) {
  for (let i = 0; i < 6; i++) { const t = ((i + 0.5) * TAU) / 6; if (i) p.lineTo(x + Math.cos(t) * r, y + Math.sin(t) * r); else p.moveTo(x + Math.cos(t) * r, y + Math.sin(t) * r); }
  p.closePath();
}
/** 左右が尖った、横長の六角の札をなぞる（幅 w、高さ h） */
export function tablet(p: CanvasPath, x: number, y: number, w: number, h: number) {
  const a = w / 2, b = h / 2, k = b * 0.58;
  p.moveTo(x - a, y); p.lineTo(x - a + k, y - b); p.lineTo(x + a - k, y - b); p.lineTo(x + a, y); p.lineTo(x + a - k, y + b); p.lineTo(x - a + k, y + b); p.closePath();
}

/** 目印の玉: はじめの六角形は金の六角、探した本は青い菱 */
export function jewel(c: CanvasRenderingContext2D, x: number, y: number, r: number, book: boolean) {
  const shape = (k: number) => { c.beginPath(); if (book) { c.moveTo(x, y - k); c.lineTo(x + k * 0.72, y); c.lineTo(x, y + k); c.lineTo(x - k * 0.72, y); c.closePath(); } else hexagon(c, x, y, k); };
  const ink = book ? AZURE : GOLD, g = c.createRadialGradient(x, y, 0, x, y, r * 2.6);
  g.addColorStop(0, ink(0.5)); g.addColorStop(1, ink(0));
  c.fillStyle = g; c.beginPath(); c.arc(x, y, r * 2.6, 0, TAU); c.fill();
  shape(r); c.fillStyle = 'rgba(8,6,4,.92)'; c.fill(); c.strokeStyle = ink(1); c.lineWidth = r * 0.24; c.stroke();
  shape(r * 0.45); c.fillStyle = ink(1); c.fill();
}

/** CSS px で描けるキャンバス。大きさは、変わったときにだけ測る（毎フレーム測ると、組み直しを待たされる） */
export class Surface {
  readonly c: CanvasRenderingContext2D;
  w = 0; h = 0;
  /** 1rem の 16 分の 1（1080p で 1） */
  u = 1;
  /** 測り直すたびに増える。描き置きの絵を作り直す合図 */
  rev = 0;
  /** 画面の画素の細かさと、それに ui.css の zoom を掛けた、1px あたりの画素 */
  private dpr = 0; private d = 0;

  constructor(private cv: HTMLCanvasElement) {
    this.c = cv.getContext('2d')!;
    new ResizeObserver(() => this.measure()).observe(cv);
  }

  private measure() {
    const { cv } = this;
    this.w = cv.clientWidth; this.h = cv.clientHeight; this.dpr = devicePixelRatio; this.d = Math.min(devicePixelRatio, 2);
    for (let e: Element | null = cv; e; e = e.parentElement) this.d *= parseFloat(getComputedStyle(e).zoom) || 1;
    if (!this.w || !this.h) return;
    this.u = parseFloat(getComputedStyle(document.documentElement).fontSize) / 16;
    cv.width = Math.round(this.w * this.d); cv.height = Math.round(this.h * this.d);
    this.rev++;
  }

  /** 消して、描きはじめる。見えていなければ false */
  begin(): boolean {
    if (this.w && this.dpr !== devicePixelRatio) this.measure(); // 別の画面へ移した
    if (!this.w || !this.h) return false;
    this.c.setTransform(this.d, 0, 0, this.d, 0, 0);
    this.c.clearRect(0, 0, this.w, this.h);
    return true;
  }

  /** 同じ大きさの、描き置きの絵 */
  still(draw: (c: CanvasRenderingContext2D) => void): HTMLCanvasElement {
    const o = document.createElement('canvas'), c = o.getContext('2d')!;
    o.width = Math.round(this.w * this.d); o.height = Math.round(this.h * this.d);
    c.setTransform(this.d, 0, 0, this.d, 0, 0);
    draw(c);
    return o;
  }
  paste(o: HTMLCanvasElement) { this.c.drawImage(o, 0, 0, this.w, this.h); }

  /** 描いたものの縁を消す。横なら左右の、縦なら上下の端から k（0..0.5）まで */
  feather(k: number, vertical = false) {
    const { c, w, h } = this, g = vertical ? c.createLinearGradient(0, 0, 0, h) : c.createLinearGradient(0, 0, w, 0);
    g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(k * 0.5, 'rgba(0,0,0,.3)'); g.addColorStop(k, '#000'); g.addColorStop(1 - k, '#000'); g.addColorStop(1 - k * 0.5, 'rgba(0,0,0,.3)'); g.addColorStop(1, 'rgba(0,0,0,0)');
    c.globalCompositeOperation = 'destination-in'; c.fillStyle = g; c.fillRect(0, 0, w, h);
    c.globalCompositeOperation = 'source-over';
  }
}
