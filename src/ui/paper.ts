import { mulberry32 } from '../world/layout';

// 頁の紙・表紙の革・見返しのマーブル紙。どれも起動後に一度だけ描き、CSS の変数として渡す。

function canvas(w: number, h: number) {
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  return [cv, cv.getContext('2d')!] as const;
}

function grain(c: CanvasRenderingContext2D, w: number, h: number, amp: number, rnd: () => number) {
  const im = c.getImageData(0, 0, w, h), d = im.data;
  for (let i = 0; i < d.length; i += 4) { const n = (rnd() - 0.5) * amp; d[i] += n; d[i + 1] += n; d[i + 2] += n; }
  c.putImageData(im, 0, 0);
}

function paper(): HTMLCanvasElement {
  const w = 700, h = 840, rnd = mulberry32(1941), [cv, c] = canvas(w, h);
  c.fillStyle = '#dccba8'; c.fillRect(0, 0, w, h);
  // 漉きむら
  for (let i = 0; i < 90; i++) {
    const x = rnd() * w, y = rnd() * h, r = 40 + rnd() * 160, g = c.createRadialGradient(x, y, 0, x, y, r), light = rnd() < 0.5;
    g.addColorStop(0, light ? 'rgba(244,232,204,.16)' : 'rgba(158,118,62,.075)'); g.addColorStop(1, light ? 'rgba(244,232,204,0)' : 'rgba(158,118,62,0)');
    c.fillStyle = g; c.fillRect(x - r, y - r, r * 2, r * 2);
  }
  // 繊維
  c.lineWidth = 0.6;
  for (let i = 0; i < 900; i++) {
    const x = rnd() * w, y = rnd() * h, a = rnd() * 6.3, l = 4 + rnd() * 14;
    c.strokeStyle = rnd() < 0.5 ? 'rgba(110,82,44,.10)' : 'rgba(255,246,222,.16)';
    c.beginPath(); c.moveTo(x, y); c.quadraticCurveTo(x + Math.cos(a) * l, y + Math.sin(a) * l, x + Math.cos(a + 0.6) * l * 1.6, y + Math.sin(a + 0.6) * l * 1.6); c.stroke();
  }
  // しみ。縁に多い
  for (let i = 0; i < 70; i++) {
    const e = Math.pow(rnd(), 2.2) * 0.5, side = Math.floor(rnd() * 4), t = rnd();
    const x = (side === 0 ? e : side === 1 ? 1 - e : t) * w, y = (side === 2 ? e : side === 3 ? 1 - e : t) * h, r = 1.5 + rnd() * 7;
    const g = c.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, `rgba(128,82,32,${0.08 + rnd() * 0.16})`); g.addColorStop(1, 'rgba(128,82,32,0)');
    c.fillStyle = g; c.fillRect(x - r, y - r, r * 2, r * 2);
  }
  grain(c, w, h, 9, rnd);
  return cv;
}

function leather(): HTMLCanvasElement {
  const s = 360, rnd = mulberry32(77), [cv, c] = canvas(s, s);
  c.fillStyle = '#2c1610'; c.fillRect(0, 0, s, s);
  for (let i = 0; i < 5200; i++) {
    const x = rnd() * s, y = rnd() * s, r = 1.2 + rnd() * 2.6;
    c.fillStyle = `rgba(10,4,2,${0.12 + rnd() * 0.2})`; c.beginPath(); c.arc(x, y, r, 0, 6.3); c.fill();
    c.fillStyle = `rgba(150,84,52,${0.05 + rnd() * 0.08})`; c.beginPath(); c.arc(x - 0.7, y - 0.8, r * 0.6, 0, 6.3); c.fill();
  }
  grain(c, s, s, 8, rnd);
  return cv;
}

/** 見返しのマーブル紙。絵の具の層を櫛で引いた、貝殻の並ぶ模様 */
function marble(): HTMLCanvasElement {
  const w = 700, h = 770, rnd = mulberry32(410), [cv, c] = canvas(w, h), im = c.createImageData(w, h), d = im.data;
  const INKS = [[92, 26, 22], [34, 42, 54], [70, 20, 20], [150, 108, 50], [40, 48, 40], [104, 36, 26], [24, 28, 38], [186, 160, 112]];
  // 層ごとに色と厚みを決める
  const rows: number[] = []; // 高さ 1px ごとの層の番号
  const inks: number[][] = [], edge: number[] = [];
  while (rows.length < 1400) {
    const k = inks.length, ink = INKS[Math.floor(rnd() * INKS.length)], t = (ink[0] > 140 ? 3 : 7) + Math.floor(rnd() * 11);
    const tone = 0.72 + rnd() * 0.26, grey = (ink[0] + ink[1] + ink[2]) / 3;
    inks.push(ink.map((v) => (v + (grey - v) * 0.16) * tone)); // 古びて、少し褪せた色
    for (let i = 0; i < t; i++) { rows.push(k); edge.push(Math.min(i, t - 1 - i)); }
  }
  const P = 50;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const wx = x + 7 * Math.sin(y * 0.017 + 1) + 3 * Math.sin(y * 0.051 + x * 0.01), col = Math.floor(wx / P), u = wx / P - col - 0.5;
    const wob = 9 * Math.sin(x * 0.013 + y * 0.008) + 4 * Math.sin(x * 0.037 - y * 0.021);
    // 櫛の歯のあいだで、層が丸く垂れる
    const v = y + 300 + wob + 62 * Math.sqrt(Math.max(0, 0.25 - u * u)) * 2 - 30 * Math.exp(-u * u * 160) + 9 * Math.sin(col * 2.4);
    const i = Math.max(0, Math.min(rows.length - 1, Math.floor(v))), q = inks[rows[i]], o = (y * w + x) * 4;
    const vein = edge[i] === 0 ? 0.72 : 1, n = (rnd() - 0.5) * 9;
    d[o] = q[0] * vein + n; d[o + 1] = q[1] * vein + n; d[o + 2] = q[2] * vein + n; d[o + 3] = 255;
  }
  c.putImageData(im, 0, 0);
  // 擦れと、紙の地の透け
  for (let i = 0; i < 60; i++) {
    const x = rnd() * w, y = rnd() * h, r = 30 + rnd() * 120, g = c.createRadialGradient(x, y, 0, x, y, r), a = 0.03 + rnd() * 0.06;
    g.addColorStop(0, i % 2 ? `rgba(214,190,142,${a})` : `rgba(12,6,2,${a * 2})`); g.addColorStop(1, i % 2 ? 'rgba(214,190,142,0)' : 'rgba(12,6,2,0)');
    c.fillStyle = g; c.fillRect(x - r, y - r, r * 2, r * 2);
  }
  return cv;
}

const JOBS: [string, () => HTMLCanvasElement][] = [['--paper', paper], ['--leather', leather], ['--marble', marble]];
function work() {
  const job = JOBS.shift();
  if (job) job[1]().toBlob((b) => { if (b) document.documentElement.style.setProperty(job[0], `url("${URL.createObjectURL(b)}")`); });
}
/** 本を開くとき: まだ描いていないものを、すべて描く */
export function preparePaper() { while (JOBS.length) work(); }
/** 起動後の手の空いたときに、一枚ずつ描いておく */
export function preparePaperIdly() {
  const idle = window.requestIdleCallback ?? ((f: () => void) => window.setTimeout(f, 200));
  const step = () => { work(); if (JOBS.length) idle(step); };
  idle(step);
}
