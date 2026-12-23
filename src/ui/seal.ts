import { TAU } from '../util/math';
import { axes, type Axis, type RoomName } from '../world/names';
import { hexPath, sigilSvg } from '../world/sigil';

// いまいる室の印章と、請求記号の札。
// 印章は、中世の印にならって、室の紋章のまわりに銘文を巡らせる（「この室の印。すべては既に書かれている」）。

const f = (v: number) => v.toFixed(3);
const polar = (r: number, deg: number) => { const a = (deg * TAU) / 360; return `${f(Math.cos(a) * r)} ${f(Math.sin(a) * r)}`; };
const circle = (r: number) => `M${polar(r, 180)}A${r} ${r} 0 1 1 ${polar(r, 0)}A${r} ${r} 0 1 1 ${polar(r, 180)}`;

/** 銘文の輪の半径と、字の大きさ（紋章の枠の頂点までが 1） */
const LEGEND = 1.115, LETTER = 0.135;
const MOTTO = 'OMNIA IAM SCRIPTA SUNT';

/** 目盛りの輪 */
const DIAL = (() => {
  let fine = '', main = '', gems = '';
  for (let d = 0; d < 360; d += 3) { if (d % 15) fine += `M${polar(1.33, d)}L${polar(1.365, d)}`; else main += `M${polar(1.33, d)}L${polar(d % 30 ? 1.385 : 1.41, d)}`; }
  for (let d = 0; d < 360; d += 60) gems += `<path d="${hexPath(0.042)}" transform="translate(${polar(1.45, d)})"/>`;
  return `<path class="fine" d="${fine}"/><path class="main" d="${main}"/><path class="line" d="${circle(1.33)}"/><g class="gem">${gems}</g>`;
})();
const EDGE = `<path class="line" d="${circle(1.045)}"/><path class="line" d="${circle(1.265)}"/>`;

const layer = (cls: string, body: string) => `<svg class="${cls}" viewBox="-1.5 -1.5 3 3">${body}</svg>`;

export function seal(q: number, r: number, z: number, n: RoomName): string {
  const text = `✦ SIGILLUM ${(n.at || 'HEXAGONI PRIMI').toUpperCase()} ✦ ${MOTTO} `, round = TAU * LEGEND;
  // 一周にちょうど収まるように、字間を配る。長い名は字を縮める
  const size = Math.min(LETTER, round / (text.length * 0.8));
  let rivets = '';
  for (let d = 30; d < 390; d += 60) rivets += `<path d="${hexPath(0.05)}" transform="translate(${polar(1, d)})"/>`;
  return `<div class="seal" aria-hidden="true">${layer('dial', DIAL)}${layer('edge', EDGE)}
    ${layer('legend', `<path id="legend" d="${circle(LEGEND)}" fill="none"/><text font-size="${f(size)}"><textPath href="#legend" textLength="${f(round * 0.995)}">${text}</textPath></text>`)}
    ${layer('sigil', `<path class="rim" pathLength="100" d="${hexPath(1)}"/><g class="cut">${sigilSvg(q, r, z)}</g><g class="rivets">${rivets}</g>`)}</div>`;
}

/** 軸の向きを示す小さな図: 六角の中の矢印。上下は、換気孔を覗いた二重の六角に山形 */
function glyph(i: number, sign: number): string {
  const turn = i === 0 ? (sign > 0 ? 90 : -90) : i === 1 ? (sign > 0 ? 180 : 0) : sign > 0 ? 0 : 180;
  const mark = !sign ? `<path d="${hexPath(2.6)}" class="on"/>` : i < 2 ? '<path d="M0 5V-4M-3.4 -.8L0 -4.6L3.4 -.8"/>' : '<path d="M-4 -.6L0 -4.4L4 -.6M-4 4L0 .2L4 4"/>';
  return `<svg viewBox="-11 -11 22 22" aria-hidden="true"><path class="hex" d="${hexPath(10)}"/><g transform="rotate(${turn})">${mark}</g></svg>`;
}
const CENTRE = ['Meridian', 'Gallery', 'Floor'];
const tab = (a: Axis, i: number) => `<div class="tab${a.sign ? '' : ' nil'}">${glyph(i, a.sign)}<div><b>${a.sign ? `<i>${a.en[0]}</i>${a.num}` : 'O'}</b><span>${a.sign ? a.en : CENTRE[i]}${a.digits ? ` · ${a.digits.toLocaleString('en-US')} digits` : ''}</span></div></div>`;

/** 請求記号（書き方は names.ts）。中心の軸は O */
export function callNumber(q: number, r: number, z: number): string {
  const ax = axes(q, r, z), size = ax.reduce((a, x) => a + x.num.length, 0);
  return `<div class="ax${size > 22 ? ' long' : ''}">${ax.map(tab).join('')}</div>`;
}
