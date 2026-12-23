import { clamp } from '../../util/math';
import { GOLD, INK, shade } from './draw';
import type { HudView } from './view';

// 画面の縁と、像の上に敷くもの。

/** 画面の隅まで像が埋まる第Ⅰ・Ⅶ層では、文字の置き場だけを淡く暗くする */
export function drawVeil(v: HudView) {
  const c = v.c;
  const W = v.W, H = v.H, logW = v.zoom.Z + Math.log10(W);
  const a = Math.max(v.m3.hyperA * 0.85, 0.6 * (1 - clamp((logW - 2.4) / 0.8)));
  if (a < 0.02) return;
  shade(c, W / 2, 84, 260, 96, a * 0.85);
  if (W < 760) return;
  shade(c, 190, 190, 390, 270, a);
  shade(c, W - 60, H * 0.5, 130, H * 0.46, a * 0.75);
  shade(c, W - 270, 50, 240, 34, a * 0.6);
}

/** ファインダーの枠: 四隅の鉤と、縁の細かな目盛り */
export function drawFrame(v: HudView) {
  const c = v.c, W = v.W, H = v.H;
  const a = v.intro(0.1);
  if (a <= 0) return;
  // 縁を暗くして、注記を読みやすく（映画の画面のように）
  {
    const sl = c.createLinearGradient(0, 0, Math.min(520, W * 0.4), 0);
    sl.addColorStop(0, `rgba(3,2,1,${0.82 * a})`); sl.addColorStop(1, 'rgba(3,2,1,0)');
    c.fillStyle = sl; c.fillRect(0, 0, Math.min(520, W * 0.4), H);
    const sr = c.createLinearGradient(W, 0, W - Math.min(300, W * 0.3), 0);
    sr.addColorStop(0, `rgba(3,2,1,${0.78 * a})`); sr.addColorStop(1, 'rgba(3,2,1,0)');
    c.fillStyle = sr; c.fillRect(W - Math.min(300, W * 0.3), 0, Math.min(300, W * 0.3), H);
    const st = c.createLinearGradient(0, 0, 0, 170);
    st.addColorStop(0, `rgba(3,2,1,${0.72 * a})`); st.addColorStop(1, 'rgba(3,2,1,0)');
    c.fillStyle = st; c.fillRect(0, 0, W, 170);
    const sb = c.createLinearGradient(0, H, 0, H - 150);
    sb.addColorStop(0, `rgba(3,2,1,${0.72 * a})`); sb.addColorStop(1, 'rgba(3,2,1,0)');
    c.fillStyle = sb; c.fillRect(0, H - 150, W, 150);
  }
  const m = 16, k = 46 * a, cut = 11;
  for (const [x, y, sx, sy] of [[m, m, 1, 1], [W - m, m, -1, 1], [m, H - m, 1, -1], [W - m, H - m, -1, -1]]) {
    // 隅を六角形の角度で落とした、二重の罫
    for (const [d, al] of [[0, 0.62], [5, 0.24]]) {
      c.strokeStyle = GOLD(al * a); c.lineWidth = 1;
      c.beginPath();
      c.moveTo(x + sx * d + 0.5, y + sy * (k + cut) + 0.5); c.lineTo(x + sx * d + 0.5, y + sy * (cut * 1.73 + d * 0.4) + 0.5);
      c.lineTo(x + sx * (cut + d * 0.4) + 0.5, y + sy * d + 0.5); c.lineTo(x + sx * (k + cut) * 1.6 + 0.5, y + sy * d + 0.5);
      c.stroke();
    }
  }
  // 上下の縁の目盛り（中央が細かい）
  c.strokeStyle = GOLD(0.34 * a);
  c.beginPath();
  for (let i = -12; i <= 12; i++) {
    const x = Math.round(W / 2 + i * 14) + 0.5, l = i % 4 === 0 ? 6 : 3;
    c.moveTo(x, m); c.lineTo(x, m + l);
    c.moveTo(x, H - m); c.lineTo(x, H - m - l);
  }
  c.stroke();
  // 中心の十字（ごく淡く）
  const cx = W / 2, cy = H / 2;
  c.strokeStyle = INK(0.1 * a);
  c.beginPath(); c.moveTo(cx - 40, cy + 0.5); c.lineTo(cx - 26, cy + 0.5); c.moveTo(cx + 26, cy + 0.5); c.lineTo(cx + 40, cy + 0.5);
  c.moveTo(cx + 0.5, cy - 40); c.lineTo(cx + 0.5, cy - 26); c.moveTo(cx + 0.5, cy + 26); c.lineTo(cx + 0.5, cy + 40); c.stroke();
}
