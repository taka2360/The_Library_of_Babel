import { LOG_LIB_X } from './scale';
import { WHOLES } from './layers/weave';

// 第Ⅶ層の入れ子のズーム。
// 画面の幅の桁数 xl = log10(log10 m) を、「いくつ目の全体を見ているか」G（0 = 第Ⅵ層の球, 1・2 = 途中の全体, 3 = 図書館の全体）に直す。
// 整数のところ（全体がちょうど見えるところ）では、ゆっくり進む。

const XL0 = 3.6, STEP = (Math.log10(LOG_LIB_X) - XL0) / WHOLES;
export function wholeAt(xl: number) {
  const u = Math.min(WHOLES, Math.max(0, (xl - XL0) / STEP));
  return u - (0.75 * Math.sin(u * Math.PI * 2)) / (Math.PI * 2);
}
const smooth = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
/** n 番目の全体が、どれくらい「全体」として見えているか（1 = ちょうど全体） */
export const wholeness = (G: number, n: number) => (G < n ? 1 - smooth(0.05, 0.3, n - G) : 1 - smooth(0.06, 0.3, G - n));
export const nearestWhole = (G: number) => Math.min(WHOLES, Math.max(1, Math.round(G)));
