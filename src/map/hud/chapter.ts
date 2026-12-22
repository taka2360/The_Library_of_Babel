import { smooth } from '../../util/math';
import { LOG_LIB_X, supNum } from '../scale';
import { ACTS, LIB_DIGITS, LIB_PAGES } from '../acts';
import { AMB, FONT, GOLD, INK, SERIF, hexPath, shade, spaced, spacedC, txt, wrap } from './draw';
import { easeOut, type HudView } from './view';

// 層が変わったときの題、節目の知らせ、終幕の文。

export const chapterY = (v: HudView) => v.H * (v.short ? 0.52 : v.narrow ? 0.62 : 0.7);
export const chapterSize = (v: HudView) => (v.narrow || v.short ? 34 : Math.min(84, v.H * 0.078));

/** 章の題の下に敷く、画面を横切る暗い帯。格子や星の上でも読めるように（梯子や節目は、この上に描く） */
export function drawChapterBand(v: HudView) {
  const age = v.actAge;
  if (age < 0 || age > 4.6 || (v.atMax && v.chapters.act === ACTS.length - 1 && age > 0.5)) return;
  const c = v.c, a = smooth(0, 0.6, age) * (1 - smooth(3.4, 4.6, age));
  const size = chapterSize(v), t = chapterY(v) - size * 2.1, h = size * 2.1 + 118, g = c.createLinearGradient(0, t, 0, t + h);
  g.addColorStop(0, 'rgba(3,2,1,0)'); g.addColorStop(0.3, 'rgba(3,2,1,.76)'); g.addColorStop(0.78, 'rgba(3,2,1,.76)'); g.addColorStop(1, 'rgba(3,2,1,0)');
  c.save(); c.globalAlpha = a; c.fillStyle = g; c.fillRect(0, t, v.W, h); c.restore();
}

/** 層が変わったときの章の題（下三分の一） */
export function drawChapter(v: HudView) {
  const age = v.actAge;
  if (age < 0 || age > 4.6) return;
  if (v.atMax && v.chapters.act === ACTS.length - 1 && age > 0.5) return; // 終幕の文と重ねない
  const c = v.c;
  const act = ACTS[v.chapters.act];
  const a = smooth(0, 0.6, age) * (1 - smooth(3.4, 4.6, age));
  const narrow = v.narrow;
  const cx = v.W / 2, cy = chapterY(v), size = chapterSize(v);
  c.save(); c.globalAlpha = a;
  c.textAlign = 'center'; c.textBaseline = 'alphabetic';
  // 番号を囲む六角形と、両脇から伸びる線
  const ny = cy - size - 26, g = easeOut(age / 1.6);
  c.strokeStyle = GOLD(0.9); c.lineWidth = 1.2; hexPath(c, cx, ny, 22 + 14 * (1 - g)); c.stroke();
  c.strokeStyle = GOLD(0.35); c.lineWidth = 1; hexPath(c, cx, ny, 27 + 40 * (1 - g)); c.stroke();
  c.font = `${narrow ? 15 : 18}px ${SERIF}`; c.fillStyle = GOLD(1); c.textBaseline = 'middle';
  txt(c, act.n, cx, ny + 1); c.textBaseline = 'alphabetic';
  const len = g * Math.min(420, v.W * 0.32);
  for (const s of [-1, 1]) {
    const lg = c.createLinearGradient(cx + s * 34, 0, cx + s * (34 + len), 0);
    lg.addColorStop(0, GOLD(0.9)); lg.addColorStop(1, GOLD(0));
    c.strokeStyle = lg;
    c.beginPath(); c.moveTo(cx + s * 34, Math.round(ny) + 0.5); c.lineTo(cx + s * (34 + len), Math.round(ny) + 0.5); c.stroke();
  }
  // 題は一字ずつ灯る。字間が少しずつ開く
  c.font = `300 ${size}px ${FONT}`; c.fillStyle = INK(1);
  const chars = [...act.title], sp = size * (0.24 + 0.14 * easeOut(age / 4));
  const ws = chars.map((ch) => c.measureText(ch).width);
  let x = cx - (ws.reduce((p, w) => p + w, 0) + sp * (chars.length - 1)) / 2;
  c.textAlign = 'left';
  chars.forEach((ch, i) => {
    const k = smooth(0.15 + i * 0.13, 0.85 + i * 0.13, age);
    c.globalAlpha = a * k;
    c.fillText(ch, x, cy + 10 * (1 - k));
    x += ws[i] + sp;
  });
  c.textAlign = 'center';
  c.globalAlpha = a * smooth(0.6, 1.3, age);
  c.font = `${narrow ? 11 : 14}px ${SERIF}`; c.fillStyle = GOLD(0.9);
  spacedC(c, act.en, cx, cy + 32, narrow ? 3 : 6);
  c.globalAlpha = a * smooth(0.9, 1.6, age);
  c.font = `${narrow ? 14 : 17}px ${FONT}`; c.fillStyle = INK(0.95);
  let yy = cy + 68;
  for (const l of wrap(c, act.line, narrow ? v.W - 48 : 820)) { txt(c, l, cx, yy); yy += 26; }
  c.restore();
}

/** 節目を越えたときの短い知らせ（左、中ほど） */
export function drawToast(v: HudView) {
  const t = v.chapters.toast;
  if (!t) return;
  const age = v.time - t.t;
  if (age > 7) { v.chapters.toast = null; return; }
  if (v.atMax) return;
  const a = smooth(0, 0.5, age) * (1 - smooth(5.8, 7, age));
  const c = v.c;
  const narrow = v.narrow;
  const x = narrow ? 22 : 38;
  const y = v.short ? 158 : narrow ? v.H - 262 : Math.max(424, v.H * 0.56);
  const w = Math.min(400, v.W - x * 2);
  c.save(); c.globalAlpha = a;
  shade(c, x + 170, y + 26, 330, 92, 0.9);
  // 金の細線が伸びる
  const g = easeOut(age / 0.8);
  c.strokeStyle = GOLD(0.8); c.lineWidth = 1;
  c.beginPath(); c.moveTo(x, y - 0.5); c.lineTo(x + w * g, y - 0.5); c.stroke();
  c.fillStyle = GOLD(0.95);
  c.beginPath(); c.moveTo(x, y - 4); c.lineTo(x + 3.5, y - 0.5); c.lineTo(x, y + 3); c.lineTo(x - 3.5, y - 0.5); c.closePath(); c.fill();
  c.textAlign = 'left'; c.textBaseline = 'alphabetic';
  c.font = `11px ${FONT}`; c.fillStyle = AMB(0.85);
  spaced(c, '節目', x + 10, y - 9, 4);
  c.font = `300 27px ${FONT}`; c.fillStyle = INK(0.98);
  txt(c, t.m.head, x, y + 37);
  c.font = `14px ${FONT}`; c.fillStyle = INK(0.86);
  let yy = y + 65;
  for (const line of wrap(c, t.m.body, w)) { txt(c, line, x, yy); yy += 22; }
  c.restore();
}

/** 最大の縮尺: 終幕の文 */
export function drawFinale(v: HudView) {
  if (!v.atMax) return;
  const age = v.maxAge;
  const c = v.c;
  const narrow = v.narrow;
  const x = narrow ? 22 : 38;
  let y = v.short ? 140 : narrow ? Math.max(v.H * 0.47, v.H - 392) : Math.max(424, v.H * 0.5);
  const lines: [string, number, number, string][] = [
    // 文, 大きさ, 透明度, 色
    ['これが図書館の全体。', narrow ? 17 : 20, 0.97, 'ink'],
    [`一辺は 10${supNum(Math.floor(LOG_LIB_X))} m。`, 13, 0.82, 'ink'],
    [`この数を書き下すと ${LIB_DIGITS.toLocaleString('en-US')} 桁、${Math.round(LIB_PAGES)} 頁。`, 13, 0.82, 'ink'],
    ['図書館の本の、半冊にも満たない。', 13, 0.82, 'ink'],
    ['その一冊も、どこかの棚に並んでいる。', 13, 0.82, 'ink'],
    ['', 10, 0, 'ink'],
    ['想像図　·　三次元球面に巻かれた図書館', 10, 0.8, 'amb'],
    ['糸はどれも、昇りつづけると元の階へ戻る塔。', 12, 0.72, 'ink'],
    ['光の一粒が、さっきまで「全体」に見えていたもの。', 12, 0.72, 'ink'],
  ];
  c.save();
  if (!narrow) shade(c, x + 150, y + 78, 330, 190, smooth(0.3, 1.4, age) * 0.95);
  else { // 狭い画面では像の真上に載るので、下に影を敷く
    const g = c.createLinearGradient(0, y - 60, 0, y + 260), k = 0.78 * smooth(0.3, 1.4, age);
    g.addColorStop(0, 'rgba(3,3,4,0)'); g.addColorStop(0.2, `rgba(3,3,4,${k})`); g.addColorStop(0.85, `rgba(3,3,4,${k})`); g.addColorStop(1, 'rgba(3,3,4,0)');
    c.fillStyle = g; c.fillRect(0, y - 60, v.W, 320);
  }
  c.textAlign = 'left'; c.textBaseline = 'alphabetic';
  for (let i = 0; i < lines.length; i++) {
    const [t, size, al, col] = lines[i];
    const a = smooth(0.6 + i * 0.35, 1.4 + i * 0.35, age);
    if (t && a > 0) {
      c.globalAlpha = a;
      c.font = `${i === 0 ? '300 ' : ''}${size}px ${FONT}`;
      c.fillStyle = col === 'amb' ? AMB(al) : INK(al);
      if (col === 'amb') spaced(c, t, x, y, 1.6);
      else if (narrow) { for (const l of wrap(c, t, v.W - 44)) { txt(c, l, x, y); y += size * 1.6; } y -= size * 1.6; }
      else txt(c, t, x, y);
    }
    y += i === 0 ? 32 : size * 1.7;
  }
  c.restore();
}
