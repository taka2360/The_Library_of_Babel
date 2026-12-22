import { type BookId, shortCoord, spineTitle } from '../book/text';
import { SHELF_WALLS } from '../world/layout';
import { hash01 } from '../util/random';
import { bearing, hexPath, roman, roomName, sigil } from '../world/names';

// 見返しに貼る蔵書票。換気孔を真上から覗いた銅版画の底に、その本のある室の紋章を刻む。
// 赤く刷った棚が、本の差してあった壁。巻末の見返しには FINIS の小札だけを貼る。

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const f = (v: number) => v.toFixed(1);

/** 歩いて行ける室なら番号を、桁の多すぎる室なら null を返す */
function near(b: BookId): [number, number, number] | null {
  const v = [b.q, b.r, b.z].map(Number) as [number, number, number];
  return v.every((x) => Math.abs(x) <= 2e9) ? v : null;
}
/** 室の名と請求記号。桁の多すぎる室には名がなく、番号も途中を略す */
export function bookRoom(b: BookId): { name: string; mark: string } {
  const n = near(b);
  if (n) return { name: roomName(...n).en, mark: bearing(...n) || 'O' };
  const ax = ([[b.r, 'EW'], [b.q, 'SN'], [b.z, 'AB']] as const).map(([v, w]) => { const s = String(v); return s === '0' ? 'O' : `${w[s.startsWith('-') ? 1 : 0]}·${shortCoord(v).replace(/[-−]/, '').replace(/（.*/, '')}`; });
  return { name: 'A Hexagon Beyond Reckoning', mark: ax.join('  ') };
}
export const bookSpot = (b: BookId) => `Wall ${roman(b.wall + 1)} · Shelf ${roman(b.shelf + 1)} · Volume ${roman(b.vol + 1)}`;

/** 換気孔の版画（中心が原点、外の半径 118） */
function engraving(b: BookId): string {
  const n = near(b), key = n ?? [b.q, b.r, b.z].map((v) => { let h = 7; for (const ch of String(v).slice(0, 400)) h = (h * 31 + ch.charCodeAt(0)) | 0; return h; }) as [number, number, number];
  const at = (deg: number, r: number) => [Math.cos((deg * Math.PI) / 180) * r, Math.sin((deg * Math.PI) / 180) * r];
  const lit = Math.round((SHELF_WALLS[b.wall] * 180) / Math.PI);
  let thin = '', rings = '', red = '', hatch = '';
  const R = [118, 90, 70, 55.5, 45];
  for (let k = 0; k < R.length - 1; k++) {
    const r = R[k], r1 = R[k + 1], gap = r - r1;
    rings += `<path d="${hexPath(1)}" transform="scale(${r})" stroke-width="${f(k ? 1 : 2)}" vector-effect="non-scaling-stroke"/>`;
    for (let s = 0; s < 360; s += 60) {
      const [ax, ay] = at(s - 30, r), [bx, by] = at(s + 30, r), [cx, cy] = at(s - 30, r1), [ix, iy] = at(s + 180, 1);
      thin += `M${f(ax)} ${f(ay)}L${f(cx)} ${f(cy)}`;
      const P = (t: number, d: number) => `${f(ax + (bx - ax) * t + ix * d)} ${f(ay + (by - ay) * t + iy * d)}`;
      const inner = gap * Math.cos(Math.PI / 6);
      if (s % 180 === 0) { // ホールへの口
        thin += `M${P(0.36, 0)}L${P(0.4, inner * 0.8)}L${P(0.6, inner * 0.8)}L${P(0.64, 0)}`;
        for (let i = 1; i < 8; i++) hatch += `M${P(0.38 + i * 0.03, inner * 0.08)}L${P(0.4 + i * 0.025, inner * 0.74)}`;
        continue;
      }
      let d = '';
      for (let i = 0; i < 32; i++) { const t = 0.13 + (0.74 * (i + 0.5)) / 32; d += `M${P(t, inner * 0.12)}L${P(t, inner * (0.5 + 0.34 * hash01(b.wall * 9 + k, s, i + b.vol)))}`; }
      d += `M${P(0.12, inner * 0.12)}L${P(0.88, inner * 0.12)}`;
      if (!k && s === lit) red = d; else hatch += d;
    }
  }
  return `<g fill="none" stroke="currentColor"><g>${rings}</g><path d="${thin}" stroke-width=".8"/><path d="${hatch}" stroke-width=".85"/><path class="red" d="${red}" stroke-width="1.7"/>
    <path d="${hexPath(1)}" transform="scale(45)" class="heart" stroke-width="1.6" vector-effect="non-scaling-stroke"/><path d="${sigil(...key)}" transform="scale(41)" stroke-width="1.5" stroke-linecap="round" vector-effect="non-scaling-stroke"/></g>`;
}

const W = 400, H = 560;
const frame = (d: number, cut: number, w: number) => `<path d="M${d + cut} ${d}H${W - d - cut}L${W - d} ${d + cut}V${H - d - cut}L${W - d - cut} ${H - d}H${d + cut}L${d} ${H - d - cut}V${d + cut}Z" stroke-width="${w}"/>`;
const line = (t: string, y: number, size: number, gap: number, cls = '', max = 320) => {
  const s = Math.min(size, max / (t.length * (0.56 + gap))); // 長い名は縮める
  return `<text x="${W / 2 + (s * gap) / 2}" y="${y}" font-size="${f(s)}" letter-spacing="${f(s * gap)}" class="${cls}" xml:space="preserve">${esc(t)}</text>`;
};
const rule = (y: number) => `<path d="M70 ${y}H182M218 ${y}H330" stroke-width=".9"/><path d="${hexPath(1)}" transform="translate(200 ${y}) scale(6)" stroke-width="1.1" vector-effect="non-scaling-stroke"/><path d="M190 ${y}H186M210 ${y}H214" stroke-width="2.4"/>`;

export function bookplate(b: BookId): string {
  const { name, mark } = bookRoom(b), m = name.match(/^(Hexagon of|The|A)\s+(.*)$/);
  let corners = '';
  for (const x of [29, W - 29]) for (const y of [29, H - 29]) corners += `<path d="${hexPath(1)}" transform="translate(${x} ${y}) scale(8)" stroke-width="1.2" vector-effect="non-scaling-stroke"/><path d="${hexPath(1)}" transform="translate(${x} ${y}) scale(3)" fill="currentColor" stroke="none"/>`;
  return `<svg class="exlibris" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(`Ex libris: ${name}, ${bookSpot(b)}`)}">
    <g fill="none" stroke="currentColor">${frame(14, 22, 2.6)}${frame(20, 22, 0.9)}${corners}${rule(368)}${rule(478)}</g>
    <g fill="currentColor" text-anchor="middle">
      ${line('EX LIBRIS', 68, 33, 0.24)}${line('THE LIBRARY OF BABEL', 92, 13, 0.32)}
      ${line(m ? m[1] : '', 397, 16, 0.05, 'it')}${line(m ? m[2] : name, 426, 27, 0.03)}${line(mark, 456, 19, 0.08, 'red')}
      ${line(bookSpot(b).toUpperCase(), 506, 13.5, 0.1)}${line('Omnia iam scripta sunt', 529, 14, 0.05, 'it')}
    </g><g transform="translate(200 229)">${engraving(b)}</g></svg>
    <svg class="finis" viewBox="-110 -100 220 200" aria-hidden="true"><g fill="none" stroke="currentColor"><path d="${hexPath(1)}" transform="scale(92)" stroke-width="2.4" vector-effect="non-scaling-stroke"/><path d="${hexPath(1)}" transform="scale(86)" stroke-width=".9" vector-effect="non-scaling-stroke"/><path d="M-46 14H46" stroke-width=".9"/></g>
    <g fill="currentColor" text-anchor="middle"><text x="4" y="2" font-size="30" letter-spacing="7">FINIS</text><text y="34" font-size="14" class="it">${esc(spineTitle(b))}</text><text x="1" y="-34" font-size="12" letter-spacing="2">CDX</text></g></svg>`;
}
