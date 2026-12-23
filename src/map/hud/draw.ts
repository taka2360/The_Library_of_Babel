import { lang, onLangChange } from '../../i18n';
import { supRuns } from '../../ui/text';

// 注記を描く道具: 色・字体・字の置き方。

export const INK = (a: number) => `rgba(236,229,214,${a})`;
export const AMB = (a: number) => `rgba(222,172,102,${a})`;
export const GOLD = (a: number) => `rgba(255,214,150,${a})`;
export const COOLC = (a: number) => `rgba(165,204,214,${a})`;
/** 本文の字体。言語で替わる */
const bodyFont = () => (lang() === 'ja' ? '"Hiragino Mincho ProN","Yu Mincho","YuMincho","Noto Serif JP",serif' : '"Palatino Linotype",Palatino,"Book Antiqua","Times New Roman",serif');
export let FONT = bodyFont();
onLangChange(() => { FONT = bodyFont(); });
export const SERIF = '"Cormorant Garamond","EB Garamond","Garamond","Times New Roman",serif';

const fontPx = (c: CanvasRenderingContext2D) => parseFloat(/([\d.]+)px/.exec(c.font)![1]);
/** fillText と同じ。ただし指数は、ふつうの数字を小さく持ち上げて描く */
export function txt(c: CanvasRenderingContext2D, t: string, x: number, y: number) {
  const runs = supRuns(t);
  if (!runs.some((r) => r.up)) { c.fillText(t, x, y); return; }
  const al = c.textAlign, font = c.font, px = fontPx(c), small = font.replace(/[\d.]+px/, `${px * 0.7}px`);
  const w = txtW(c, t);
  let xx = al === 'center' ? x - w / 2 : al === 'right' ? x - w : x;
  c.textAlign = 'left';
  // 上揃え・下揃えでも、指数は本体の字の右肩にのる
  const lift = c.textBaseline === 'top' ? -px * 0.1 : c.textBaseline === 'middle' ? px * 0.3 : c.textBaseline === 'bottom' ? px * 0.46 : px * 0.38;
  for (const r of runs) {
    c.font = r.up ? small : font;
    c.fillText(r.t, xx, r.up ? y - lift : y);
    xx += c.measureText(r.t).width + (r.up ? px * 0.06 : 0);
  }
  c.font = font; c.textAlign = al;
}
export function txtW(c: CanvasRenderingContext2D, t: string) {
  const runs = supRuns(t);
  if (!runs.some((r) => r.up)) return c.measureText(t).width;
  const font = c.font, px = fontPx(c);
  let w = 0;
  for (const r of runs) { c.font = r.up ? font.replace(/[\d.]+px/, `${px * 0.7}px`) : font; w += c.measureText(r.t).width + (r.up ? px * 0.06 : 0); }
  c.font = font;
  return w;
}
export function hexPath(c: CanvasRenderingContext2D, x: number, y: number, r: number) {
  c.beginPath();
  for (let i = 0; i < 6; i++) { const t = (i + 0.5) * Math.PI / 3; if (i) c.lineTo(x + Math.cos(t) * r, y + Math.sin(t) * r); else c.moveTo(x + Math.cos(t) * r, y + Math.sin(t) * r); }
  c.closePath();
}

/** 字間をあけて描く */
export function spaced(c: CanvasRenderingContext2D, t: string, x: number, y: number, sp: number) {
  const al = c.textAlign;
  c.textAlign = 'left';
  for (const ch of t) { txt(c, ch, x, y); x += txtW(c, ch) + sp; }
  c.textAlign = al;
}
/** 字間をあけたときの幅 */
export function spacedW(c: CanvasRenderingContext2D, t: string, sp: number) {
  const chars = [...t];
  return chars.reduce((w, ch) => w + txtW(c, ch), sp * Math.max(0, chars.length - 1));
}
/** 字間をあけて、中央揃えで描く */
export function spacedC(c: CanvasRenderingContext2D, t: string, cx: number, y: number, sp: number) {
  spaced(c, t, cx - spacedW(c, t, sp) / 2, y, sp);
}
/** 幅に収まるよう折り返す。日本語は文字単位（句読点で切れやすく）、欧文は語の切れ目で */
export function wrap(c: CanvasRenderingContext2D, t: string, w: number): string[] {
  if (txtW(c, t) <= w) return [t];
  const out: string[] = [];
  let line = '';
  for (const ch of lang() === 'ja' ? t : t.match(/\S+\s*/g) ?? []) {
    if (txtW(c, line + ch) > w && line) {
      // 行頭に句読点を置かない
      if ('、。，．）」'.includes(ch)) { line += ch; out.push(line); line = ''; continue; }
      out.push(line); line = ch;
    } else line += ch;
  }
  if (line) out.push(line);
  return out;
}
/** 文字が像に沈まないように敷く、縁のぼけた影 */
export function shade(c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, a: number) {
  c.save(); c.translate(x, y); c.scale(w, h);
  const g = c.createRadialGradient(0, 0, 0, 0, 0, 1);
  g.addColorStop(0, `rgba(3,3,5,${0.8 * a})`); g.addColorStop(0.55, `rgba(3,3,5,${0.62 * a})`); g.addColorStop(1, 'rgba(3,3,5,0)');
  c.fillStyle = g; c.fillRect(-1, -1, 2, 2); c.restore();
}
