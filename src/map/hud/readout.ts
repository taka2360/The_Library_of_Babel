import { t } from '../../i18n';
import { smooth } from '../../util/math';
import { LANDMARKS, LOG_LIB_X, UNIVERSE_LOG, lengthText, niceLength, ratioText, supNum } from '../scale';
import { AMB, COOLC, FONT, GOLD, INK, shade, spacedC, txt, txtW } from './draw';
import { barBox, type HudView } from './view';

// 縮尺の数字: 画面の幅（上中央）、桁数の一直線、縮尺バー（下中央）。

/** 画面上部中央: 画面の幅を大きな数字で。指数は回転する数字盤 */
export function drawReadout(v: HudView) {
  const c = v.c;
  const logW = v.zoom.Z + Math.log10(v.W);
  const fa = v.intro(0.35);
  if (fa <= 0) return;
  const narrow = v.narrow;
  c.save(); c.globalAlpha = fa;
  const cx = v.W / 2;
  const y0 = v.short ? 30 : narrow ? 134 : 48;
  c.textAlign = 'center'; c.textBaseline = 'alphabetic';
  c.fillStyle = AMB(0.95); c.font = `13px ${FONT}`;
  spacedC(c, t('map.width'), cx, y0, 5);
  const big = v.short ? 28 : narrow ? 32 : 56;
  const yb = y0 + big + 4;
  if (logW < 24) {
    c.fillStyle = INK(0.97); c.font = `300 ${big}px ${FONT}`;
    txt(c, lengthText(logW), cx, yb);
  } else {
    // 10^N m: 指数 N は桁ごとに回る
    c.font = `300 ${big}px ${FONT}`;
    const wMain = txtW(c, '10');
    const es = big * 0.56;
    const wExp = odometerWidth(c, logW, es);
    c.font = `${big * 0.42}px ${FONT}`;
    const wUnit = txtW(c, ' m');
    let x = cx - (wMain + wExp + wUnit + 4) / 2;
    c.textAlign = 'left';
    c.fillStyle = INK(0.97); c.font = `300 ${big}px ${FONT}`; txt(c, '10', x, yb); x += wMain + 2;
    const hot = Math.min(1, v.zoom.warp * 1.4);
    const col = hot > 0.05 ? `rgba(255,${Math.round(232 - 50 * hot)},${Math.round(200 - 100 * hot)},0.98)` : INK(0.97);
    odometer(c, logW, x, yb - big * 0.5, es, col); x += wExp + 2;
    c.fillStyle = INK(0.65); c.font = `${big * 0.42}px ${FONT}`; txt(c, ' m', x, yb);
    c.textAlign = 'center';
  }
  // 比較の一行
  let cmp = '';
  if (logW > UNIVERSE_LOG + 0.3) {
    const k = logW - UNIVERSE_LOG;
    cmp = t('map.universeTimes', k < 6 ? Math.round(Math.pow(10, k)).toLocaleString('en-US') : `10${supNum(Math.floor(k))}`);
  } else {
    let best = LANDMARKS[0];
    for (const l of LANDMARKS) if (l.log <= logW + 0.15) best = l;
    const ratio = Math.pow(10, logW - best.log);
    const name = t(`landOf.${best.id}`);
    cmp = ratio < 1.5 ? t('map.sizeOf', name) : t('map.timesOf', ratio < 100 ? ratio.toFixed(1) : Math.round(ratio).toLocaleString('en-US'), name);
  }
  c.fillStyle = INK(0.8); c.font = `${narrow ? 13 : 15}px ${FONT}`;
  txt(c, cmp, cx, yb + 29);
  // 縮尺の変わる、本当の速さ
  const speed = Math.abs(v.zoom.vel), sa = logW > UNIVERSE_LOG ? smooth(3, 12, speed) : 0;
  if (sa > 0.01) {
    c.globalAlpha = fa * sa; c.font = `${narrow ? 13 : 15}px ${FONT}`;
    c.fillStyle = v.zoom.vel > 0 ? AMB(1) : COOLC(1);
    txt(c, t(v.zoom.vel > 0 ? 'map.rate' : 'map.rateIn', `10${supNum(Math.round(speed))}`), cx, yb + 53);
  }
  c.restore();
}

/** 桁ごとに回る数字（v の整数部を表示。下の桁が 9→0 へ回るときだけ上の桁も回る） */
function odometer(c: CanvasRenderingContext2D, v: number, x: number, yMid: number, size: number, col: string) {
  v += 1e-3;   // 99,999.9999 のとき、繰り上がった先頭の桁が欠けないように
  const n = Math.floor(v);
  const digits = String(n).length;
  c.font = `${size}px ${FONT}`;
  const dw = txtW(c, '0'), cw = txtW(c, ',');
  const h = size * 1.05;
  c.save();
  c.fillStyle = col; c.textAlign = 'left'; c.textBaseline = 'middle';
  let xx = x;
  for (let i = digits - 1; i >= 0; i--) {
    const p = Math.pow(10, i);
    const d = Math.floor(v / p) % 10;
    const lower = v - Math.floor(v / p) * p;          // この桁より下の値
    const roll = Math.max(0, lower - (p - 1));        // 下が全部 9 のときだけ回る
    c.save();
    c.beginPath(); c.rect(xx - 1, yMid - h / 2, dw + 2, h); c.clip();
    const y = yMid - roll * h;
    txt(c, String(d), xx, y);
    txt(c, String((d + 1) % 10), xx, y + h);
    c.restore();
    xx += dw;
    if (i > 0 && i % 3 === 0) { txt(c, ',', xx, yMid); xx += cw; }
  }
  c.restore();
}

function odometerWidth(c: CanvasRenderingContext2D, v: number, size: number) {
  c.font = `${size}px ${FONT}`;
  const n = String(Math.floor(v + 1e-3)).length;
  return n * txtW(c, '0') + Math.floor((n - 1) / 3) * txtW(c, ',');
}

/** 宇宙を越えたら出る、桁数の一直線。人から宇宙までの 27 桁が、どれほど小さいか */
export function drawDecadeBar(v: HudView) {
  const logW = v.zoom.Z + Math.log10(v.W);
  const a = smooth(UNIVERSE_LOG + 1, UNIVERSE_LOG + 5, logW) * (v.atMax ? 1 - smooth(0.5, 2, v.maxAge) : 1);
  if (a <= 0) return;
  const c = v.c;
  const x0 = Math.max(40, v.W / 2 - 360), x1 = Math.min(v.W - 160, v.W / 2 + 360);
  if (x1 - x0 < 240) return;
  const y = v.H - 120;
  const max = LOG_LIB_X;
  const X = (d: number) => x0 + (d / max) * (x1 - x0);
  c.save();
  c.globalAlpha = a;
  shade(c, (x0 + x1) / 2, y - 4, (x1 - x0) * 0.62, 46, 0.9);
  c.strokeStyle = INK(0.5); c.lineWidth = 1;
  c.beginPath(); c.moveTo(x0, y); c.lineTo(x1, y); c.stroke();
  c.font = `11px ${FONT}`; c.fillStyle = INK(0.68); c.textAlign = 'center'; c.textBaseline = 'top';
  for (let d = 0; d <= max; d += 100000) {
    const x = X(d);
    c.beginPath(); c.moveTo(x, y - 3); c.lineTo(x, y + 3); c.stroke();
    txt(c, d === 0 ? '10⁰' : `10${supNum(d)}`, x, y + 9);
  }
  // 既知のすべて（人〜宇宙）
  const xu = X(UNIVERSE_LOG);
  c.strokeStyle = COOLC(0.95); c.lineWidth = 2;
  c.beginPath(); c.moveTo(x0, y); c.lineTo(Math.max(x0 + 1, xu), y); c.stroke();
  c.lineWidth = 0.6;
  c.beginPath(); c.moveTo(x0, y - 2); c.lineTo(x0 + 6, y - 18); c.lineTo(x0 + 26, y - 18); c.stroke();
  c.fillStyle = COOLC(0.9); c.textAlign = 'left'; c.textBaseline = 'bottom'; c.font = `12px ${FONT}`;
  txt(c, t('map.decades', (27 / max * 100).toFixed(4)), x0 + 30, y - 12);
  // 現在
  const xc = X(Math.min(max, logW));
  c.strokeStyle = AMB(0.9); c.lineWidth = 2;
  c.beginPath(); c.moveTo(xu, y); c.lineTo(xc, y); c.stroke();
  c.fillStyle = GOLD(0.95);
  c.beginPath(); c.moveTo(xc, y - 3); c.lineTo(xc - 4.5, y - 10); c.lineTo(xc + 4.5, y - 10); c.closePath(); c.fill();
  c.fillStyle = INK(0.75); c.textAlign = 'right'; c.font = `12px ${FONT}`;
  txt(c, t('map.librarySideIs', `10${supNum(Math.floor(max))} m`), x1, y - 12);
  c.restore();
}

/** 縮尺バー（下中央） */
export function drawScaleBar(v: HudView) {
  const c = v.c;
  const a = v.intro(0.6);
  if (a <= 0) return;
  const Z = v.zoom.Z;
  const logW = Z + Math.log10(v.W);
  const { x: cx, w: bw } = barBox(v.zoom), by = v.H - (v.narrow && !v.short ? 100 : 54);   // 狭い画面では、右下のボタンと重ならないように一段上へ
  c.save(); c.globalAlpha = a;
  c.fillStyle = 'rgba(13,10,7,.86)'; c.strokeStyle = GOLD(0.42); c.lineWidth = 1;
  {
    const l = cx - bw / 2 + 0.5, rr = cx + bw / 2 - 0.5, n = 9;
    c.beginPath(); c.moveTo(l, by); c.lineTo(l + n, by - 19.5); c.lineTo(rr - n, by - 19.5); c.lineTo(rr, by); c.lineTo(rr - n, by + 19.5); c.lineTo(l + n, by + 19.5); c.closePath();
    c.fill(); c.stroke();
  }
  if (logW < 28) {
    // ├── 10 m ──┤
    const nl = niceLength(Z + Math.log10(Math.min(90, bw * 0.4)));
    const len = Math.pow(10, nl - Z);
    const label = lengthText(nl);
    c.font = `14px ${FONT}`; c.textBaseline = 'middle';
    const tw = txtW(c, label);
    const half = len / 2 + tw / 2 + 8;
    c.strokeStyle = INK(0.75); c.lineWidth = 1;
    c.beginPath();
    c.moveTo(cx - half, by - 4); c.lineTo(cx - half, by + 4);
    c.moveTo(cx - half, by); c.lineTo(cx - tw / 2 - 6, by);
    c.moveTo(cx + tw / 2 + 6, by); c.lineTo(cx + half, by);
    c.moveTo(cx + half, by - 4); c.lineTo(cx + half, by + 4);
    c.stroke();
    c.fillStyle = INK(0.9); c.textAlign = 'center';
    txt(c, label, cx, by + 1);
  } else {
    // 長さの物差しは意味を失う。かわりに縮尺の比
    c.font = `13px ${FONT}`; c.textBaseline = 'middle'; c.textAlign = 'center';
    c.fillStyle = INK(0.7);
    txt(c, t('map.scaleRatio', ratioText(Z)), cx, by + 1);
  }
  c.restore();
}
