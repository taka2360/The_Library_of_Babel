import { D, P } from '../../world/layout';
import { bearing, fullName, roomName } from '../../world/names';
import { BOOKS_PER_ROOM, LOG_BOOKS, LOG_LIB_X, LOG_ROOMS, LOG_SIDE, UNIVERSE_LOG, WALK_SPEED, durationText, lengthText, ratioText, sci, supNum } from '../scale';
import { ACTS, NEST, PAGE_CHARS } from '../acts';
import { AMB, COOLC, FONT, GOLD, INK, hexPath, spaced, txt, txtW } from './draw';
import type { HudView } from './view';

// 左上の数の一覧と、左下の現在地。

const LIGHT_LOG = Math.log10(2.998e8); // 光の速さ

/** 左上の情報 */
export function drawInfo(v: HudView) {
  const c = v.c;
  const Z = v.zoom.Z;
  const logW = Z + Math.log10(v.W), logH = Z + Math.log10(v.H);
  const logRX = Math.min(LOG_SIDE, Math.max(0, logW - Math.log10(P))), logRZ = Math.min(LOG_SIDE, Math.max(0, logH - Math.log10(D)));
  const logRY = Math.min(LOG_SIDE, Math.max(0, logH - Math.log10(3)));
  const logRooms = logRX + logRZ + (Z > 0 ? logRY : 0);
  const narrow = v.narrow;
  const x = narrow ? 22 : 38;
  const a0 = v.intro(0.2);
  if (a0 <= 0) return;
  c.save(); c.globalAlpha = a0;
  const act = ACTS[v.chapters.act];
  c.textAlign = 'left'; c.textBaseline = 'alphabetic';
  c.font = `13px ${FONT}`; c.fillStyle = AMB(0.95);
  spaced(c, 'バベルの図書館　立体図', x, 52, 2);
  c.font = `300 ${narrow ? 22 : 32}px ${FONT}`; c.fillStyle = INK(0.98);
  txt(c, act.title, x, narrow ? 82 : 94);
  {
    const tw = txtW(c, act.title);
    c.font = `13px ${FONT}`; c.fillStyle = GOLD(0.95);
    spaced(c, `第${['一', '二', '三', '四', '五', '六', '七'][v.chapters.act]}層`, x + tw + 16, narrow ? 82 : 93, 1.5);
    // 七つの層。通りすぎた層には灯りがともる
    for (let k = 0; k < ACTS.length; k++) {
      hexPath(c, x + 6 + k * 19, narrow ? 100 : 117, 5.5);
      if (k <= v.chapters.act) { c.fillStyle = k === v.chapters.act ? GOLD(1) : AMB(0.5); c.fill(); }
      else { c.strokeStyle = INK(0.4); c.lineWidth = 1; c.stroke(); }
    }
  }
  if (v.short) { c.restore(); return; }
  if (narrow) { c.restore(); drawCorner(v, x); return; }
  let y = 158;
  let i = 0;
  const row = (k: string, text: string, a = 0.9) => {
    const ra = v.intro(0.35 + i * 0.07); i++;
    if (ra <= 0) { y += 27; return; }
    c.globalAlpha = a0 * ra;
    const RW = v.W >= 1100 ? 446 : 372;
    c.strokeStyle = GOLD(0.16); c.lineWidth = 1;
    c.beginPath(); c.moveTo(x, y + 8.5); c.lineTo(x + RW, y + 8.5); c.stroke();
    c.font = `13px ${FONT}`; c.fillStyle = AMB(0.85); txt(c, k, x, y);
    const kw = txtW(c, k);
    c.fillStyle = INK(a); c.font = `14px ${FONT}`;
    // 長い値は右揃えをやめ、見出しのすぐ後ろから
    if (kw + txtW(c, text) + 16 > RW) txt(c, text, x + kw + 12, y);
    else { c.textAlign = 'right'; txt(c, text, x + RW, y); c.textAlign = 'left'; }
    y += 27;
  };
  row('縮尺', ratioText(Z));
  row('見えている閲覧室', sci(logRooms));
  row('その本', `${sci(logRooms + Math.log10(BOOKS_PER_ROOM))} 冊`);
  row('端から端まで歩くと', durationText(logW - Math.log10(WALK_SPEED)));
  row('光でも', lightText(logW - LIGHT_LOG));
  if (logW > UNIVERSE_LOG + 0.5) {
    const k = logW - UNIVERSE_LOG;
    row('並ぶ宇宙', k < 6 ? `${Math.round(Math.pow(10, k)).toLocaleString('en-US')} 個ぶんの幅` : `10${supNum(Math.floor(k))} 個ぶんの幅`);
    const nest = k / NEST;
    if (nest >= 0.5) row('プランクの入れ子', `${nest < 10 ? nest.toFixed(1) : Math.floor(nest).toLocaleString('en-US')} 段`);
  }
  if (logW >= 100) {
    const digits = Math.floor(logW) + 1;
    row('幅を書き下すと', digits < PAGE_CHARS ? `${digits.toLocaleString('en-US')} 桁` : `${digits.toLocaleString('en-US')} 桁（${(digits / PAGE_CHARS).toFixed(1)} 頁）`);
  }
  c.globalAlpha = a0;
  if (v.target) {
    y += 6;
    c.fillStyle = COOLC(0.9); c.font = `14px ${FONT}`;
    txt(c, `見つけた本まで　${lengthText(v.target.ld)}`, x, y); y += 20;
    c.fillStyle = COOLC(0.6);
    txt(c, `歩いて　${durationText(v.target.ld - Math.log10(WALK_SPEED))}`, x, y); y += 22;
  }
  c.restore();
  drawCorner(v, x);
}

/** 左下: 階と座標、図書館全体の数 */
function drawCorner(v: HudView, x: number) {
  const c = v.c;
  const a = v.intro(0.7);
  if (a <= 0) return;
  c.save(); c.globalAlpha = a;
  c.textAlign = 'left'; c.textBaseline = 'alphabetic';
  const by = v.H - (v.narrow ? 156 : 72);
  c.font = `13px ${FONT}`; c.fillStyle = AMB(0.95);
  spaced(c, `あなたの居る室　${bearing(v.player.q, v.player.r, v.player.floor)}`, x, by - 6, 2);
  c.font = `19px ${FONT}`; c.fillStyle = INK(0.96);
  c.font = `21px "Palatino Linotype", Palatino, "Times New Roman", serif`;
  txt(c, fullName(roomName(v.player.q, v.player.r, v.player.floor)), x, by + 20);
  if (v.W >= 700) {
    c.font = `12px ${FONT}`; c.fillStyle = INK(0.66);
    txt(c, `全体　本 ${sci(LOG_BOOKS, 0).replace('1 × ', '')} 冊　·　室 ${sci(LOG_ROOMS, 0).replace('1 × ', '')}　·　一辺 ${sci(LOG_LIB_X, 0).replace('1 × ', '')} m`, x, by + 42);
  }
  c.restore();
}

/** 光の所要時間（1 秒未満も） */
function lightText(logSec: number) {
  if (logSec >= 0) return durationText(logSec);
  const v = (x: number) => (x >= 100 ? Math.round(x).toString() : x >= 10 ? x.toFixed(1) : x.toFixed(2));
  if (logSec < -6) return `${v(Math.pow(10, logSec + 9))} ナノ秒`;
  if (logSec < -3) return `${v(Math.pow(10, logSec + 6))} マイクロ秒`;
  return `${v(Math.pow(10, logSec + 3))} ミリ秒`;
}
