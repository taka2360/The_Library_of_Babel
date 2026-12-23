import { t } from '../../i18n';
import { LANDMARKS, LOG_LIB_X, UNIVERSE_LOG, lengthText, supNum } from '../scale';
import { ACTS, MILESTONES, NEST } from '../acts';
import { AMB, FONT, GOLD, INK, SERIF, hexPath, spacedC, txt } from './draw';
import type { Zoom } from '../zoom';
import { easeOut, type HudView } from './view';

// 縮尺の梯子（右端）。全体の中のどこにいるか。

/** 梯子の場所。狭い画面では出さない */
export function ladderBox(z: Zoom) {
  const show = z.W >= 560 && z.H >= 420;
  const x = z.W - (z.W < 900 ? 56 : 84);
  return { show, x, y0: 142, y1: z.H - 156 };
}
const ladderY = (z: Zoom, u: number) => { const L = ladderBox(z); return L.y1 - ((u - z.Umin) / (z.Umax - z.Umin)) * (L.y1 - L.y0); };
/** 梯子の高さ y の指す縮尺 */
export const ladderU = (z: Zoom, y: number) => { const L = ladderBox(z), t = (L.y1 - y) / (L.y1 - L.y0); return z.clampU(z.Umin + t * (z.Umax - z.Umin)); };

export function drawLadder(v: HudView) {
  const L = ladderBox(v.zoom);
  if (!L.show) return;
  const a = v.intro(0.45);
  if (a <= 0) return;
  const c = v.c;
  const x = L.x, y0 = L.y0, y1 = L.y1;
  const yc = ladderY(v.zoom, v.zoom.U), yt = ladderY(v.zoom, v.zoom.targetU);
  const grow = easeOut((v.openAge - 0.45) / 1.1);
  c.save(); c.globalAlpha = a;
  // 背骨
  const top = y1 - (y1 - y0) * grow;
  c.strokeStyle = INK(0.22); c.lineWidth = 1;
  c.beginPath(); c.moveTo(x + 0.5, top); c.lineTo(x + 0.5, y1); c.stroke();
  // 10 m ごとの細かい目盛り（log W = 0..30）: 下にぎっしり詰まる
  c.strokeStyle = INK(0.18);
  c.beginPath();
  for (let k = -1; k <= 30; k++) {
    const y = Math.round(ladderY(v.zoom, v.zoom.uForW(k))) + 0.5;
    if (y < top) continue;
    c.moveTo(x - 3, y); c.lineTo(x + 3, y);
  }
  c.stroke();
  // 層の境と番号（右側）
  for (let i = 0; i < ACTS.length; i++) {
    const u0 = i === 0 ? v.zoom.Umin : v.zoom.uForW(ACTS[i].from);
    const u1 = i + 1 < ACTS.length ? v.zoom.uForW(ACTS[i + 1].from) : v.zoom.Umax;
    const ya = ladderY(v.zoom, u0), yb = ladderY(v.zoom, u1);
    if (ya < top) continue;
    const on = i === v.chapters.act;
    c.strokeStyle = on ? AMB(0.7) : INK(0.25); c.lineWidth = 1;
    c.beginPath(); c.moveTo(x + 8.5, ya - 1); c.lineTo(x + 8.5, Math.max(top, yb + 2)); c.stroke();
    c.beginPath(); c.moveTo(x + 5, Math.round(ya) + 0.5); c.lineTo(x + 12, Math.round(ya) + 0.5); c.stroke();
    const ym = (ya + Math.max(top, yb)) / 2;
    if (ya - yb > 14) {
      c.font = `${on ? 17 : 13}px ${SERIF}`; c.textAlign = 'left'; c.textBaseline = 'middle';
      c.fillStyle = on ? GOLD(1) : INK(0.62);
      txt(c, ACTS[i].n, x + 16, ym);
    }
  }
  // 目印の名（左側）。重なるものは省く
  c.font = `12px ${FONT}`; c.textAlign = 'right'; c.textBaseline = 'middle';
  let lastY = 1e9;
  const marks: [string, number][] = [...[0, 1, 3, 4, 6].map((i): [string, number] => [t(`land.${LANDMARKS[i].id}`), LANDMARKS[i].log]),
    [t('land.galaxy'), LANDMARKS[8].log], [t('land.universe'), UNIVERSE_LOG], [t('map.nest'), UNIVERSE_LOG + NEST],
    ['10¹⁰⁰⁰ m', 1000], ['10¹⁰⁰⁰⁰ m', 10000], ['10¹⁰⁰⁰⁰⁰ m', 100000], [t('map.librarySide'), LOG_LIB_X]];
  for (const [name, lg] of marks) {
    const y = ladderY(v.zoom, Math.min(v.zoom.Umax, v.zoom.uForW(lg)));
    if (y < top || Math.abs(lastY - y) < 15) continue;
    lastY = y;
    const near = Math.abs(y - yc) < 13;
    c.fillStyle = near ? INK(0) : INK(lg <= UNIVERSE_LOG ? 0.8 : 0.66);
    txt(c, name, x - 10, y);
    c.strokeStyle = INK(0.3);
    c.beginPath(); c.moveTo(x - 6, Math.round(y) + 0.5); c.lineTo(x - 1, Math.round(y) + 0.5); c.stroke();
  }
  // 節目（小さな点）
  for (const m of MILESTONES) {
    const y = ladderY(v.zoom, v.zoom.uForW(m.at));
    if (y < top) continue;
    const done = v.chapters.passed.has(m);
    c.fillStyle = done ? GOLD(0.85) : INK(0.25);
    c.beginPath(); c.arc(x + 0.5, y, done ? 1.8 : 1.4, 0, Math.PI * 2); c.fill();
  }
  // ここまでを金色で
  const g = c.createLinearGradient(0, y1, 0, yc);
  g.addColorStop(0, AMB(0.25)); g.addColorStop(1, AMB(0.95));
  c.strokeStyle = g; c.lineWidth = 1.6;
  c.beginPath(); c.moveTo(x + 0.5, y1); c.lineTo(x + 0.5, Math.max(top, yc)); c.stroke();
  // 目標
  if (Math.abs(yt - yc) > 2) {
    c.strokeStyle = AMB(0.45); c.lineWidth = 1;
    c.beginPath(); c.moveTo(x - 7, Math.round(yt) + 0.5); c.lineTo(x + 7, Math.round(yt) + 0.5); c.stroke();
  }
  // 現在地: 菱形と、横へ伸びる指示線
  if (yc >= top) {
    c.fillStyle = GOLD(1);
    c.beginPath(); c.closePath(); hexPath(c, x + 0.5, yc, 7); c.fill();
    c.strokeStyle = GOLD(0.5); c.lineWidth = 1; hexPath(c, x + 0.5, yc, 11.5); c.stroke();
    c.strokeStyle = GOLD(0.6); c.lineWidth = 1;
    c.beginPath(); c.moveTo(x - 11, Math.round(yc) + 0.5); c.lineTo(x - 22, Math.round(yc) + 0.5); c.stroke();
    const logW = v.zoom.Z + Math.log10(v.W);
    c.font = `12px ${FONT}`; c.fillStyle = GOLD(0.9); c.textAlign = 'right'; c.textBaseline = 'middle';
    txt(c, logW < 24 ? lengthText(logW) : `10${supNum(Math.floor(logW))} m`, x - 26, yc);
  }
  // 上下の見出し
  c.font = `11px ${FONT}`; c.textAlign = 'center'; c.fillStyle = INK(0.7);
  c.textBaseline = 'bottom'; spacedC(c, t('map.ladderTop'), x, y0 - 12, 3);
  c.textBaseline = 'top'; spacedC(c, t('map.ladderBottom'), x, y1 + 12, 3);
  c.restore();
}
