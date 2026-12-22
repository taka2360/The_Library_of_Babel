import { smooth } from '../../util/math';
import { nearestWhole } from '../nest';
import { FONT, GOLD, INK, SERIF, txt, txtW } from './draw';
import type { HudView } from './view';

// 第Ⅶ層の、四次元の回転の目盛り。

/** 第Ⅶ層: 四次元の回転の目盛り。二周で一回り */
export function drawDial(v: HudView) {
  const a = smooth(0.35, 0.95, v.m3.whole) * smooth(0.5, 1, v.m3.hyperA) * v.intro(0.6) * smooth(3.6, 4.6, v.actAge);
  if (a < 0.01 || v.W < 340) return;
  const narrow = v.narrow;
  const c = v.c, cx = v.W / 2, cy = narrow ? 226 : v.H - 186 + (v.atMax ? 56 * smooth(1, 2.6, v.maxAge) : 0);
  const deg = v.rot4.degrees, turn = (deg / 360) * Math.PI * 2;
  c.save(); c.globalAlpha = a;
  // 文字が像に沈まないよう、下に薄い影を敷く
  c.save(); c.translate(cx, cy + (narrow ? 16 : -16)); c.scale(1, 0.22);
  const sh = c.createRadialGradient(0, 0, 0, 0, 0, 340);
  sh.addColorStop(0, 'rgba(2,2,3,0.86)'); sh.addColorStop(0.5, 'rgba(2,2,3,0.74)'); sh.addColorStop(1, 'rgba(2,2,3,0)');
  c.fillStyle = sh; c.fillRect(-340, -340, 680, 680); c.restore();
  // 二重の輪: 内側が一周目、外側が二周目
  c.lineWidth = 1; c.strokeStyle = INK(0.18);
  for (const r of [15, 21]) { c.beginPath(); c.arc(cx, cy, r, 0, Math.PI * 2); c.stroke(); }
  c.lineWidth = 2; c.strokeStyle = GOLD(0.95);
  const arc = (r: number, t: number) => { if (t <= 0) return; c.beginPath(); c.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + Math.min(t, Math.PI * 2)); c.stroke(); };
  arc(15, turn); arc(21, turn - Math.PI * 2);
  const rr = deg > 360 ? 21 : 15;
  c.fillStyle = GOLD(1); c.beginPath(); c.arc(cx + Math.sin(turn) * rr, cy - Math.cos(turn) * rr, 2.6, 0, Math.PI * 2); c.fill();
  c.textBaseline = 'middle'; c.textAlign = 'right';
  c.font = `12px ${FONT}`; c.fillStyle = INK(0.8); txt(c, '四次元の回転', cx - 36, cy);
  c.textAlign = 'left'; c.font = `16px ${SERIF}`; c.fillStyle = INK(0.92);
  txt(c, `${Math.round(deg)}°`, cx + 34, cy + 0.5);
  const w = txtW(c, '720°');
  c.font = `12px ${FONT}`; c.fillStyle = INK(0.7); txt(c, '/ 720°', cx + 40 + w, cy + 1);
  // ひとこと
  const x = v.rot4.crossed, since = x ? v.time - x.t : 99;
  const msg = x && since < 7 ? (x.half ? '一周した。なのに、あなたの室はちょうど反対側にいる。' : '二周して、ようやく元に戻った。')
    : v.rot4.touched ? '' : ['これが全体に見える。けれど、まだ引ける。', 'これも、全体ではなかった。', 'ドラッグで回す。ただし、これは三次元の回転ではない。'][nearestWhole(v.m3.G) - 1];
  if (msg) {
    c.globalAlpha = a * (x && since < 7 ? smooth(0, 0.6, since) * (1 - smooth(5.8, 7, since)) : 0.8);
    c.textAlign = 'center'; c.font = `14px ${FONT}`; c.fillStyle = INK(0.85);
    txt(c, msg, cx, cy + (narrow ? 42 : -40));
  }
  c.restore();
}
