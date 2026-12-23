import { t } from '../../i18n';
import { smooth } from '../../util/math';
import { P } from '../../world/layout';
import { bearing, floorText } from '../../world/names';
import { floorsText, lengthText, sci } from '../scale';
import { COOLC, FONT, GOLD, INK, SERIF, hexPath, shade, spaced, spacedC, spacedW, txt, txtW } from './draw';
import { chapterSize, chapterY } from './chapter';
import type { Label } from '../Map3D';
import type { HudView } from './view';

// 像の中の場所につく札（Map3D の labels）。

export function drawLabels(v: HudView, labels: Label[]) {
  const c = v.c;
  const ia = v.intro(0.5), age = v.actAge;
  const chap = smooth(0, 0.4, age) * (1 - smooth(3.6, 4.6, age));
  for (const l of labels) {
    // 章の題が出ているあいだ、題の上にかかる札は退く
    const under = Math.abs(l.x - v.W / 2) < 460 && l.y > chapterY(v) - chapterSize(v) * 2 && l.y < chapterY(v) + 110;
    const la = l.a * ia * (under ? 1 - chap : 1);
    if (la < 0.01) continue;
    if (l.kind === 'land') shade(c, l.x, l.y - 34, 96, 34, la * 0.7);
    else if (l.kind === 'block') shade(c, l.x + 100, l.y - 14, 150, 38, la * 0.75);
    else if (l.kind === 'universe') shade(c, l.x - 80, l.y + 78, 150, 40, la * 0.8);
    
    if (l.kind === 'land') {
      c.strokeStyle = COOLC(0.5 * la); c.lineWidth = 0.6;
      c.beginPath(); c.moveTo(l.x, l.y - 4); c.lineTo(l.x, l.y - 18); c.stroke();
      c.fillStyle = COOLC(0.95 * la); c.font = `14px ${FONT}`; c.textAlign = 'center'; c.textBaseline = 'bottom';
      spacedC(c, l.text, l.x, l.y - 34, 2);
      if (l.sub) { c.fillStyle = COOLC(0.6 * la); c.font = `12px ${FONT}`; txt(c, l.sub, l.x, l.y - 21); }
    } else if (l.kind === 'block') {
      c.strokeStyle = GOLD(0.5 * la); c.lineWidth = 0.7;
      c.beginPath(); c.moveTo(l.x + 2, l.y - 2); c.lineTo(l.x + 14, l.y - 14); c.lineTo(l.x + 120, l.y - 14); c.stroke();
      c.fillStyle = GOLD(0.92 * la); c.font = `14px ${FONT}`; c.textAlign = 'left'; c.textBaseline = 'bottom';
      txt(c, l.text, l.x + 16, l.y - 18);
      if (l.sub) { c.fillStyle = INK(0.5 * la); c.font = `12px ${FONT}`; c.textBaseline = 'top'; txt(c, l.sub, l.x + 16, l.y - 9); }
    } else if (l.kind === 'universe') {
      // 点になった宇宙: 引き出し線つきの丸
      const r = Math.max(3.5, Math.min(l.r ?? 0, 40));
      c.strokeStyle = COOLC(0.9 * la); c.lineWidth = 0.8;
      c.beginPath(); c.arc(l.x, l.y, r, 0, Math.PI * 2); c.stroke();
      const ex = l.x - 120, ey = l.y + 78;
      c.strokeStyle = COOLC(0.5 * la);
      c.beginPath(); c.moveTo(l.x - r * 0.7, l.y + r * 0.7); c.lineTo(ex + 40, ey); c.lineTo(ex - 60, ey); c.stroke();
      c.fillStyle = COOLC(0.95 * la); c.font = `14px ${FONT}`; c.textAlign = 'left'; c.textBaseline = 'bottom';
      txt(c, l.text, ex - 60, ey - 4);
      c.fillStyle = COOLC(0.65 * la); c.font = `12px ${FONT}`; c.textBaseline = 'top';
      txt(c, l.sub ?? '', ex - 60, ey + 4);
    } else if (l.kind === 'player' && l.text) {
      drawPlayer(v, l, la);
    } else if (l.kind === 'floors') {
      drawFloors(v, l, la);
    } else if (l.kind === 'whole') {
      drawWhole(v, l, la);
    } else if (l.kind === 'first') {
      drawFirst(v, l, la);
    } else if (l.kind === 'decade') {
      drawDecade(v, l, la);
    } else if (l.kind === 'target' && v.target) {
      drawTarget(v, l, labels.find((p) => p.kind === 'player' && !!p.text && !p.behind));
    }
  }
}

/** 現在地。右の端に近いときは、札を左へ */
const playerSide = (v: HudView, l: Label) => (l.x > v.W - (v.narrow ? 170 : 300) ? -1 : 1);
function drawPlayer(v: HudView, l: Label, a: number) {
  const c = v.c, s = playerSide(v, l);
  if (l.behind) return;
  shade(c, l.x + s * 130, l.y - 28, 180, 46, a);
  c.strokeStyle = INK(0.55 * a); c.lineWidth = 0.7;
  c.beginPath(); c.moveTo(l.x + s * 8, l.y - 8); c.lineTo(l.x + s * 30, l.y - 30); c.lineTo(l.x + s * 150, l.y - 30); c.stroke();
  c.textAlign = 'left'; c.textBaseline = 'bottom'; c.fillStyle = INK(0.95 * a); c.font = `14px ${FONT}`;
  spaced(c, l.text, s > 0 ? l.x + 34 : l.x - 34 - spacedW(c, l.text, 1.5), l.y - 34, 1.5);
  if (v.narrow) return;
  c.fillStyle = INK(0.68 * a); c.font = `12px ${FONT}`; c.textBaseline = 'top'; c.textAlign = s > 0 ? 'left' : 'right';
  const roomsPerPx = v.zoom.Z - Math.log10(P);
  txt(c, roomsPerPx > 0.3 ? t('map.pixelRooms', sci(roomsPerPx)) : bearing(v.player.q, v.player.r, v.player.floor) || 'The First Hexagon', l.x + s * 34, l.y - 26);
}

/** 第Ⅰ・Ⅱ層: 塔の段ごとの階 */
function drawFloors(v: HudView, l: Label, a: number) {
  const c = v.c;
  c.lineWidth = 1; c.textAlign = 'left'; c.textBaseline = 'middle';
  for (const { x, y, k } of l.pts!) {
    if (x > v.W - 190 || y > v.H - 110) continue;
    const top = k === 0, f = a * (top ? 1 : 0.8), len = top ? 30 : 20, text = t('map.floor', floorText(v.player.floor + k));
    c.strokeStyle = top ? GOLD(0.9 * f) : COOLC(0.6 * f);
    c.beginPath(); c.moveTo(x + 4, y); c.lineTo(x + 4 + len, y); c.stroke();
    c.font = `${top ? 13 : 12}px ${FONT}`; c.fillStyle = top ? GOLD(f) : COOLC(0.9 * f);
    spaced(c, text, x + len + 12, y + 0.5, 1.5);
  }
}

/** 第Ⅶ層: 一粒の光へ縮んでいく、さっきまでの全体 */
function drawWhole(v: HudView, l: Label, a: number) {
  if (l.behind) return;
  const c = v.c, r = Math.max(7, (l.r ?? 0) * 1.06), k = Math.SQRT1_2;
  c.strokeStyle = GOLD(0.55 * a); c.lineWidth = 0.9;
  c.setLineDash([2, 5]); c.beginPath(); c.arc(l.x, l.y, r, 0, Math.PI * 2); c.stroke(); c.setLineDash([]);
  // 線の長さは、二行のうち長い方に合わせる
  c.font = `13px ${FONT}`;
  const subW = txtW(c, l.sub ?? '');
  c.font = `${v.narrow ? 12 : 14}px ${FONT}`;
  const w = Math.max(v.narrow ? 172 : 190, spacedW(c, l.text, 1.5) + 8, subW + 8), ax = l.x + r * k, y = l.y - r * k, x = Math.min(ax, v.W - w - 40);
  c.beginPath(); c.moveTo(ax, y); c.lineTo(x + 26, y - 26); c.lineTo(x + 26 + w, y - 26); c.stroke();
  shade(c, x + 30 + w / 2, y - 28, w * 0.8, 44, a);
  c.textAlign = 'left'; c.textBaseline = 'bottom';
  c.fillStyle = INK(0.96 * a); c.font = `${v.narrow ? 12 : 14}px ${FONT}`; spaced(c, l.text, x + 30, y - 31, 1.5);
  c.fillStyle = GOLD(0.75 * a); c.font = `13px ${FONT}`; c.textBaseline = 'top'; txt(c, l.sub ?? '', x + 30, y - 20);
}

/** 第Ⅶ層: 竪穴の段に書かれた桁。底へ近いほど小さい */
function drawDecade(v: HudView, l: Label, a: number) {
  const c = v.c, px = Math.max(10, Math.min(v.narrow ? 16 : 24, 9 + 40 * l.r!));
  if (l.x > v.W - (v.narrow ? 90 : 300)) return;   // 右の梯子にはかけない
  c.font = `${px}px ${FONT}`; c.textAlign = 'left'; c.textBaseline = 'middle';
  const w = txtW(c, l.text), x = l.x + 12 + px * 0.6;
  shade(c, x + w / 2, l.y, w * 0.75, px * 1.5, a * 0.8);
  c.strokeStyle = GOLD(0.7 * a); c.lineWidth = 1;
  c.beginPath(); c.moveTo(l.x, l.y); c.lineTo(x - 6, l.y); c.stroke();
  c.fillStyle = GOLD(0.95 * a); txt(c, l.text, x, l.y + 1);
}

/** 図書館の全体の中の、はじめの六角形 */
function drawFirst(v: HudView, l: Label, a: number) {
  if (a < 0.01 || l.behind) return;
  const c = v.c;
  c.strokeStyle = INK(0.7 * a); c.lineWidth = 1;
  hexPath(c, l.x, l.y, 5); c.stroke();
  c.fillStyle = INK(0.7 * a); c.font = `italic 14px ${SERIF}`; c.textAlign = 'center'; c.textBaseline = 'top';
  spacedC(c, l.text, l.x, l.y + 11, 1);
}

function drawTarget(v: HudView, l: Label, me?: Label) {
  const c = v.c, target = v.target!;
  // 上の数字・右の梯子・下の釦にかからない範囲
  const mx = v.narrow ? 56 : 130, top = v.short ? 128 : v.narrow ? 236 : 170, bottom = v.narrow ? 210 : 150;
  const inside = !l.behind && l.x > mx && l.x < v.W - mx && l.y > top && l.y < v.H - bottom;
  const blink = 0.6 + 0.4 * Math.sin(v.time * 3.3);
  c.font = `13px ${FONT}`; c.textBaseline = 'bottom';
  if (inside) {
    // 画面の右寄りと、現在地の札にかかるところでは、札を左へ
    const s = me ? playerSide(v, me) : 1, hit = !!me && Math.abs(l.x + 80 - (me.x + s * 110)) < 190 && l.y > me.y - 75 && l.y < me.y + 12;
    const left = l.x > v.W * 0.7 || (hit && l.x > 180), x = l.x + (left ? -24 : 24);
    c.textAlign = left ? 'right' : 'left';
    shade(c, x + (left ? -70 : 70), l.y, 110, 34, 0.55);
    if (l.far) { c.strokeStyle = COOLC(0.9 * blink); c.lineWidth = 1; hexPath(c, l.x, l.y, 6); c.stroke(); }
    c.fillStyle = COOLC(0.98); c.font = `14px ${FONT}`; txt(c, t('map.found'), x, l.y - 3);
    c.fillStyle = COOLC(0.72); c.font = `12px ${FONT}`; c.textBaseline = 'top';
    txt(c, l.far || target.ld > 27 ? lengthText(target.ld) : floorsText(target), x, l.y + 3);
    return;
  }
  const cx = v.W / 2, cy = v.H / 2;
  let dx = l.x - cx, dy = l.y - cy;
  if (l.behind) { dx = -dx; dy = -dy; }
  if (dx === 0 && dy === 0) dx = 1;
  const k = Math.min((v.W / 2 - mx) / Math.abs(dx || 1e-9), (dy < 0 ? cy - top : v.H - bottom - cy) / Math.abs(dy || 1e-9));
  const ex = cx + dx * k, ey = cy + dy * k, ang = Math.atan2(dy, dx);
  c.save(); c.translate(ex, ey); c.rotate(ang);
  c.strokeStyle = COOLC(0.9 * blink); c.lineWidth = 1;
  c.beginPath(); c.moveTo(-24, 0); c.lineTo(0, 0); c.moveTo(-8, -5); c.lineTo(0, 0); c.lineTo(-8, 5); c.stroke();
  c.restore();
  c.fillStyle = COOLC(0.9); c.textAlign = ex > cx ? 'right' : 'left';
  const lx = ex - Math.cos(ang) * 32, ly = ey - Math.sin(ang) * 32;
  txt(c, t('map.foundTo', lengthText(target.ld)), lx, ly - 4);
  c.fillStyle = COOLC(0.55); c.font = `12px ${FONT}`; c.textBaseline = 'top';
  txt(c, floorsText(target), lx, ly + 2);
}
