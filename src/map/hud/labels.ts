import { t } from '../../i18n';
import { smooth } from '../../util/math';
import { P } from '../../world/layout';
import { bearing, floorText } from '../../world/names';
import { floorsText, lengthText, sci } from '../scale';
import { COOLC, FONT, GOLD, INK, shade, spaced, spacedC, spacedW, txt, txtW } from './draw';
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
    else if (l.kind === 'player' && l.text) shade(c, l.x + 130, l.y - 28, 170, 42, la * 0.8);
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
      c.strokeStyle = INK(0.55 * la); c.lineWidth = 0.7;
      c.beginPath(); c.moveTo(l.x + 8, l.y - 8); c.lineTo(l.x + 30, l.y - 30); c.lineTo(l.x + 150, l.y - 30); c.stroke();
      c.fillStyle = INK(0.95 * la); c.font = `14px ${FONT}`; c.textAlign = 'left'; c.textBaseline = 'bottom';
      spaced(c, l.text, l.x + 34, l.y - 34, 1.5);
      c.fillStyle = INK(0.5 * la); c.font = `12px ${FONT}`; c.textBaseline = 'top';
      const roomsPerPx = v.zoom.Z - Math.log10(P);
      if (roomsPerPx > 0.3) txt(c, t('map.pixelRooms', sci(roomsPerPx)), l.x + 34, l.y - 26);
      else txt(c, bearing(v.player.q, v.player.r, v.player.floor) || 'The First Hexagon', l.x + 34, l.y - 26);
    } else if (l.kind === 'floors') {
      drawFloors(v, l, la);
    } else if (l.kind === 'whole') {
      drawWhole(v, l, la);
    } else if (l.kind === 'room4') {
      drawRoom4(v, l, la);
    } else if (l.kind === 'target' && v.target) {
      drawTarget(v, l);
    }
  }
}

/** 第Ⅰ層: 上下に重なる階の目盛り */
function drawFloors(v: HudView, l: Label, a: number) {
  const c = v.c, p = l.pts!;
  if (p.length < 2 || l.x > v.W - 190) return;
  c.lineWidth = 1; c.textAlign = 'left'; c.textBaseline = 'middle';
  let lastY = -1e9;
  for (let i = 0; i < p.length; i++) {
    const { x, y, k } = p[i], f = a * (k === 0 ? 1 : Math.exp(-Math.abs(k) / (k > 0 ? 1.6 : 6)));
    if (i + 1 < p.length) { c.strokeStyle = INK(0.34 * f); c.beginPath(); c.moveTo(x, y); c.lineTo(p[i + 1].x, p[i + 1].y); c.stroke(); }
    if (k !== 0 && (Math.abs(y - lastY) < 17 || Math.abs(y - p.find((q) => q.k === 0)!.y) < 17)) continue;
    lastY = y;
    const n = v.player.floor + k, len = k === 0 ? 26 : 9;
    c.strokeStyle = k === 0 ? GOLD(0.95 * f) : COOLC(0.6 * f);
    c.beginPath(); c.moveTo(x, y); c.lineTo(x + len, y); c.stroke();
    if (k === 0) shade(c, x + 78, y, 92, 24, f * 0.9);
    c.font = `${k === 0 ? 13 : 10}px ${FONT}`; c.fillStyle = k === 0 ? GOLD(1 * f) : COOLC(0.95 * f);
    if (k === 0) spaced(c, t('map.floor', floorText(n)), x + len + 8, y + 0.5, 1.5); else txt(c, floorText(n), x + len + 6, y + 0.5);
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

/** 第Ⅶ層: あなたの室の印 */
function drawRoom4(v: HudView, l: Label, a: number) {
  const c = v.c, r = 9 + 1.5 * Math.sin(v.time * 2.4);
  if (a < 0.01 || l.behind) return;
  const s = l.x > v.W * 0.72 ? -1 : 1;
  shade(c, l.x + s * 70, l.y - 36, 86, 30, a * 0.42);
  c.strokeStyle = GOLD(1 * a); c.lineWidth = 1.5;
  c.beginPath();
  for (let i = 0; i < 6; i++) { const t = (i * Math.PI) / 3; c[i ? 'lineTo' : 'moveTo'](l.x + Math.cos(t) * r, l.y + Math.sin(t) * r); }
  c.closePath(); c.stroke();
  c.strokeStyle = GOLD(0.5 * a); c.lineWidth = 0.7;
  c.beginPath(); c.moveTo(l.x + s * 9, l.y - 9); c.lineTo(l.x + s * 26, l.y - 26); c.lineTo(l.x + s * 110, l.y - 26); c.stroke();
  c.fillStyle = INK(0.95 * a); c.font = `14px ${FONT}`; c.textBaseline = 'bottom'; c.textAlign = 'left';
  spaced(c, l.text, s > 0 ? l.x + 30 : l.x - 108, l.y - 30, 1.5);
}

function drawTarget(v: HudView, l: Label & { behind?: boolean }) {
  const c = v.c, target = v.target!;
  const m = 70;
  const inside = l.a > 0.5 && !l.behind && l.x > m && l.x < v.W - m && l.y > m && l.y < v.H - m;
  const blink = 0.6 + 0.4 * Math.sin(v.time * 3.3);
  c.font = `13px ${FONT}`; c.textBaseline = 'bottom';
  if (inside) {
    c.fillStyle = COOLC(0.95); c.textAlign = 'left';
    txt(c, t('map.found'), l.x + 16, l.y - 8);
    c.fillStyle = COOLC(0.6); c.font = `12px ${FONT}`; c.textBaseline = 'top';
    txt(c, floorsText(target), l.x + 16, l.y + 2);
    return;
  }
  const cx = v.W / 2, cy = v.H / 2;
  let dx = l.x - cx, dy = l.y - cy;
  if (l.behind) { dx = -dx; dy = -dy; }
  if (dx === 0 && dy === 0) dx = 1;
  const k = Math.min((v.W / 2 - m) / Math.abs(dx || 1e-9), (v.H / 2 - m) / Math.abs(dy || 1e-9));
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
