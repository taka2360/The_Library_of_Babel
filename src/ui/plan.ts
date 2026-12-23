import { SHELF_WALLS, SHELF_LEVELS, SHELF_INNER_W } from '../world/layout';
import { BOOKS } from '../world/cell';

// 本の在りかを示す図。室の平面図と、棚の立面図。立面図の本は、館内に並んでいる本と同じ寸法で描く。

const pt = (r: number, deg: number) => `${(Math.cos((deg * Math.PI) / 180) * r).toFixed(2)},${(Math.sin((deg * Math.PI) / 180) * r).toFixed(2)}`;
const hex = (r: number) => [30, 90, 150, 210, 270, 330].map((d) => pt(r, d)).join(' ');

/** 室を上から見た図。wall の棚に灯りがともる */
export function roomPlan(wall: number): string {
  let s = `<polygon class="p-wall" points="${hex(46)}"/><polygon class="p-shaft" points="${hex(16)}"/><polygon class="p-shaft" points="${hex(13.5)}"/>`;
  SHELF_WALLS.forEach((phi, i) => {
    s += `<rect class="${i === wall ? 'p-on' : 'p-shelf'}" x="32.6" y="-14.5" width="5.4" height="29" transform="rotate(${(phi * 180) / Math.PI})"/>`;
  });
  for (const d of [0, 180]) s += `<path class="p-gap" d="M39.8 -9V9" transform="rotate(${d})"/><path class="p-wall" d="M39.8 -9h8M39.8 9h8" transform="rotate(${d})"/>`;
  return `<svg class="plan" viewBox="-50 -50 100 100" aria-hidden="true">${s}</svg>`;
}

/** 本の札に添える図: 五段のどれかと、その段に並ぶ 32 冊のうちの一冊。本の幅と高さは実物の比 */
export function shelfRow(wall: number, shelf: number, vol: number): string {
  const W = 240, H = 40, X = 26, k = W / SHELF_INNER_W;
  let dim = '', on = '', x = X, steps = '';
  for (let l = 0; l < SHELF_LEVELS; l++) steps += `<path class="${l === shelf ? 'e-on' : 'e-book'}" d="M0 ${H - l * 8.4 - 5}h14v4.4h-14z"/>`;
  for (const b of BOOKS.slice(wall * 160 + shelf * 32, wall * 160 + (shelf + 1) * 32)) {
    const w = b.size[0] * k, h = b.size[1] * 92, me = b.vol === vol, y = H - (me ? 7 : 0);
    const box = `M${(x + 0.6).toFixed(1)} ${y}v${(-h).toFixed(1)}h${(w - 1.2).toFixed(1)}v${h.toFixed(1)}z`;
    if (me) on = `<path class="e-on" d="${box}"/>`; else dim += box;
    x += w;
  }
  return `<svg class="elev row" viewBox="-1 -1 ${X + W + 2} ${H + 4}" aria-hidden="true">${steps}<path class="e-book" d="${dim}"/><path class="e-board" d="M${X - 3} ${H + 1.4}H${X + W}"/>${on}</svg>`;
}

/** 一面の棚を正面から見た図。shelf 段・vol 巻の本に灯りがともる */
export function shelfElevation(wall: number, shelf: number, vol: number): string {
  const W = 300, pitch = 46, H = SHELF_LEVELS * pitch, k = W / SHELF_INNER_W;
  let dim = '', on = '';
  for (let l = 0; l < SHELF_LEVELS; l++) {
    const base = H - l * pitch; // 第 1 段がいちばん下
    let x = 1;
    for (const b of BOOKS.slice(wall * 160 + l * 32, wall * 160 + (l + 1) * 32)) {
      const w = b.size[0] * k, h = b.size[1] * 100;
      const box = `M${(x + 0.5).toFixed(1)} ${base}v${(-h).toFixed(1)}h${(w - 1).toFixed(1)}v${h.toFixed(1)}z`;
      if (l === shelf && b.vol === vol) on = `<path class="e-on" d="${box}"/><path class="e-lead" d="M${(x + w / 2).toFixed(1)} ${(base - h - 3).toFixed(1)}V-10"/>`;
      else dim += box;
      x += w;
    }
  }
  let boards = '';
  for (let l = 0; l <= SHELF_LEVELS; l++) boards += `M-4 ${l * pitch + 1}H${W + 4}`;
  return `<svg class="elev" preserveAspectRatio="xMinYMid meet" viewBox="-6 -12 ${W + 12} ${H + 18}" aria-hidden="true"><path class="e-book" d="${dim}"/><path class="e-board" d="${boards}M-4 1V${H + 1}M${W + 4} 1V${H + 1}"/>${on}</svg>`;
}
