// 数百万ビットの数の計算。
//
// JavaScript の BigInt は使わない。Safari（iPhone のブラウザはすべてこれ）では約 105 万ビットまでしか持てず、
// 約 609 万ビットの本の番号を作ろうとすると例外になる。Android の Chrome では持てるが、大きな数のための速い算法が省かれている。
// そこで、小さな桁の並び（下の桁が先）として持ち、掛け算は FFT で行う。どのブラウザでも同じ答えになる。

/** 数。0 以上 base 未満の桁を、下から並べたもの。上の桁の 0 は、あってもなくてもよい */
export type Big = Uint16Array;
export interface Signed { neg: boolean; mag: Big }

// ── FFT ──
// 長さ n の複素数列を x^n − 1 の根での値に直す。途中の並べ替えはせず、順序の入れ替わったまま掛けて戻す。
// 節 s（s 番目の塊）で使う回転は長さによらないので、表は一つで足りる。

let cap = 0;
let re = new Float64Array(0), im = new Float64Array(0);
let tc = new Float64Array(0), ts = new Float64Array(0);
function reserve(n: number) {
  if (n <= cap) return;
  cap = n;
  re = new Float64Array(n); im = new Float64Array(n);
  const m = Math.max(1, n >> 2), th = new Float64Array(m);
  tc = new Float64Array(m); ts = new Float64Array(m);
  for (let s = 0; s < m; s++) {
    th[s] = th[s >> 1] / 2 + (s & 1 ? Math.PI / 2 : 0);
    tc[s] = Math.cos(th[s] / 2); ts[s] = Math.sin(th[s] / 2);
  }
}

/** 節 s の塊（長さ 4q）を四つに分ける */
function split(x: Float64Array, y: Float64Array, o: number, q: number, s: number) {
  const c2 = tc[s], s2 = ts[s], c1 = c2 * c2 - s2 * s2, s1 = 2 * c2 * s2, c3 = c1 * c2 - s1 * s2, s3 = c1 * s2 + s1 * c2;
  for (let i = o, e = o + q; i < e; i++) {
    const i1 = i + q, i2 = i1 + q, i3 = i2 + q;
    const ax = x[i], ay = y[i];
    const bx = x[i1] * c2 - y[i1] * s2, by = x[i1] * s2 + y[i1] * c2;
    const cx = x[i2] * c1 - y[i2] * s1, cy = x[i2] * s1 + y[i2] * c1;
    const dx = x[i3] * c3 - y[i3] * s3, dy = x[i3] * s3 + y[i3] * c3;
    const px = ax + cx, py = ay + cy, qx = ax - cx, qy = ay - cy, ux = bx + dx, uy = by + dy, vx = bx - dx, vy = by - dy;
    x[i] = px + ux; y[i] = py + uy; x[i1] = px - ux; y[i1] = py - uy;
    x[i2] = qx - vy; y[i2] = qy + vx; x[i3] = qx + vy; y[i3] = qy - vx;
  }
}
/** split の逆（4 倍になる） */
function join(x: Float64Array, y: Float64Array, o: number, q: number, s: number) {
  const c2 = tc[s], s2 = ts[s], c1 = c2 * c2 - s2 * s2, s1 = 2 * c2 * s2, c3 = c1 * c2 - s1 * s2, s3 = c1 * s2 + s1 * c2;
  for (let i = o, e = o + q; i < e; i++) {
    const i1 = i + q, i2 = i1 + q, i3 = i2 + q;
    const px = x[i] + x[i1], py = y[i] + y[i1], ux = x[i] - x[i1], uy = y[i] - y[i1];
    const qx = x[i2] + x[i3], qy = y[i2] + y[i3], vx = y[i2] - y[i3], vy = x[i3] - x[i2];
    const bx = ux + vx, by = uy + vy, cx = px - qx, cy = py - qy, dx = ux - vx, dy = uy - vy;
    x[i] = px + qx; y[i] = py + qy;
    x[i1] = bx * c2 + by * s2; y[i1] = by * c2 - bx * s2;
    x[i2] = cx * c1 + cy * s1; y[i2] = cy * c1 - cx * s1;
    x[i3] = dx * c3 + dy * s3; y[i3] = dy * c3 - dx * s3;
  }
}
// 大きな塊は一つずつ最後まで下りる（キャッシュに収まるように）
const NEAR = 4096;
function down(x: Float64Array, y: Float64Array, o: number, n: number, s: number) {
  if (n > NEAR) {
    const q = n >> 2;
    split(x, y, o, q, s);
    for (let k = 0; k < 4; k++) down(x, y, o + k * q, q, 4 * s + k);
  } else for (let q = n >> 2, c = 1; q > 0; q >>= 2, c *= 4, s *= 4) for (let k = 0; k < c; k++) split(x, y, o + 4 * q * k, q, s + k);
}
function up(x: Float64Array, y: Float64Array, o: number, n: number, s: number) {
  if (n > NEAR) {
    const q = n >> 2;
    for (let k = 0; k < 4; k++) up(x, y, o + k * q, q, 4 * s + k);
    join(x, y, o, q, s);
  } else for (let q = 1, c = n >> 2; c > 0; q *= 4, c >>= 2) for (let k = 0; k < c; k++) join(x, y, o + 4 * q * k, q, s * c + k);
}
const oddLog = (n: number) => (31 - Math.clz32(n)) & 1;
function halves(x: Float64Array, y: Float64Array, h: number) {
  for (let i = 0; i < h; i++) {
    const ax = x[i], ay = y[i], bx = x[i + h], by = y[i + h];
    x[i] = ax + bx; y[i] = ay + by; x[i + h] = ax - bx; y[i + h] = ay - by;
  }
}
function forward(x: Float64Array, y: Float64Array, n: number) {
  if (!oddLog(n)) { down(x, y, 0, n, 0); return; }
  halves(x, y, n >> 1);
  down(x, y, 0, n >> 1, 0); down(x, y, n >> 1, n >> 1, 1);
}
/** forward の逆（n 倍になる） */
function backward(x: Float64Array, y: Float64Array, n: number) {
  if (!oddLog(n)) { up(x, y, 0, n, 0); return; }
  up(x, y, 0, n >> 1, 0); up(x, y, n >> 1, n >> 1, 1);
  halves(x, y, n >> 1);
}

// ── 四則 ──

export function trim(a: Big): Big {
  let n = a.length;
  while (n > 0 && a[n - 1] === 0) n--;
  return n === a.length ? a : a.slice(0, n);
}
export const big = (v: number, base: number): Big => {
  const d: number[] = [];
  for (; v > 0; v = Math.floor(v / base)) d.push(v % base);
  return Uint16Array.from(d);
};
/** base^k で割った商（下の k 桁を捨てる） */
export const shr = (a: Big, k: number): Big => a.slice(k);
export function shl(a: Big, k: number): Big { const o = new Uint16Array(a.length + k); o.set(a, k); return o; }

export function cmp(a: Big, b: Big): number {
  for (let i = Math.max(a.length, b.length) - 1; i >= 0; i--) {
    const d = (i < a.length ? a[i] : 0) - (i < b.length ? b[i] : 0);
    if (d) return d;
  }
  return 0;
}
/** a + b の下 keep 桁 */
export function add(a: Big, b: Big, base: number, keep = Math.max(a.length, b.length) + 1): Big {
  const o = new Uint16Array(keep);
  for (let i = 0, c = 0; i < keep; i++) {
    const t = (i < a.length ? a[i] : 0) + (i < b.length ? b[i] : 0) + c;
    c = t >= base ? 1 : 0; o[i] = t - c * base;
  }
  return o;
}
/** a − b の下 keep 桁（負になるときは base^keep を足したもの） */
export function sub(a: Big, b: Big, base: number, keep = a.length): Big {
  const o = new Uint16Array(keep);
  for (let i = 0, c = 0; i < keep; i++) {
    const t = (i < a.length ? a[i] : 0) - (i < b.length ? b[i] : 0) - c;
    c = t < 0 ? 1 : 0; o[i] = t + c * base;
  }
  return o;
}
export function addSigned(a: Signed, b: Signed, base: number): Signed {
  if (a.neg === b.neg) return { neg: a.neg, mag: trim(add(a.mag, b.mag, base)) };
  const d = cmp(a.mag, b.mag);
  if (d === 0) return { neg: false, mag: new Uint16Array(0) };
  return d > 0 ? { neg: a.neg, mag: trim(sub(a.mag, b.mag, base)) } : { neg: b.neg, mag: trim(sub(b.mag, a.mag, base)) };
}
/** a × m + c（m, c は小さな数） */
export function scale(a: Big, m: number, c: number, base: number): Big {
  const o = new Uint16Array(a.length + 2);
  for (let i = 0; i < o.length; i++) { const t = (i < a.length ? a[i] * m : 0) + c; c = Math.floor(t / base); o[i] = t - c * base; }
  return trim(o);
}
/** 小さな数 m で割った [商, 余り] */
export function divSmall(a: Big, m: number, base: number): [Big, number] {
  const o = new Uint16Array(a.length);
  let r = 0;
  for (let i = a.length - 1; i >= 0; i--) { const t = r * base + a[i]; o[i] = Math.floor(t / m); r = t % m; }
  return [trim(o), r];
}

/** 積の長さが 2 の冪をこれだけ超えても、倍の長さの FFT にはせず、あふれた分を手で直す */
const SPILL = 1024;
/** a × b の下 keep 桁 */
export function mul(a: Big, b: Big, base: number, keep = a.length + b.length): Big {
  const o = new Uint16Array(keep), la = a.length, lb = b.length, total = la + lb - 1;
  if (!la || !lb) return o;
  /** 桁上げの前の、i 桁目 */
  const digit = (i: number) => {
    let v = 0;
    for (let j = Math.max(0, i - lb + 1), e = Math.min(i, la - 1); j <= e; j++) v += a[j] * b[i - j];
    return v;
  };
  let c = 0;
  const put = (i: number, v: number) => { const t = v + c; c = Math.floor(t / base); o[i] = t - c * base; };
  if (Math.min(la, lb) <= 32) {
    for (let i = 0; i < keep; i++) put(i, digit(i));
    return o;
  }
  let n = 64;
  while (n < la || n < lb || n < total - SPILL) n *= 2;
  reserve(n);
  // (a + bi)² の虚部は 2ab
  const x = re, y = im;
  x.set(a); x.fill(0, la, n); y.set(b); y.fill(0, lb, n);
  forward(x, y, n);
  for (let i = 0; i < n; i++) { const u = x[i], v = y[i]; x[i] = u * u - v * v; y[i] = 2 * u * v; }
  backward(x, y, n);
  const k = 0.5 / n, spill = Math.max(0, total - n), high = new Float64Array(spill);
  for (let i = 0; i < keep; i++) {
    let v = i < n ? Math.floor(y[i] * k + 0.5) : i - n < spill ? high[i - n] : 0;
    if (i < spill) { const low = digit(i); high[i] = v - low; v = low; }
    put(i, v);
  }
  return o;
}

/** from 進の数を to 進に書き直す。隣どうしの塊を、二つずつ、倍々にまとめていく */
export function rebase(d: Big, from: number, to: number): Big {
  let w = 64;
  const leaf = Math.floor((w * Math.log(to)) / Math.log(from)); // from^leaf < to^w
  let blocks = Math.max(1, Math.ceil(d.length / leaf)), room = 1;
  while (room < blocks) room *= 2;
  const o = new Uint16Array(room * w);
  /** o の at 桁目からの w 桁を m 倍して c を足す */
  const step = (t: Big, at: number, m: number, c: number) => {
    for (let i = at; i < at + w; i++) { const v = t[i] * m + c; c = Math.floor(v / to); t[i] = v - c * to; }
  };
  for (let b = 0; b < blocks; b++) for (let i = Math.min(d.length, (b + 1) * leaf) - 1; i >= b * leaf; i--) step(o, b * w, from, d[i]);
  // p = from^(一つの塊の桁数)
  let p: ArrayLike<number> = new Uint16Array(w);
  (p as Big)[0] = 1;
  for (let i = 0; i < leaf; i++) step(p as Big, 0, from, 0);
  for (; blocks > 1; blocks = (blocks + 1) >> 1, w *= 2) {
    const n = 2 * w, k = 1 / n, px = new Float64Array(n), py = new Float64Array(n);
    reserve(n);
    px.set(p);
    forward(px, py, n);
    const x = re, y = im;
    /** 下の塊に、上の塊 × p を足す */
    const merge = (at: number, v: Float64Array) => {
      for (let i = 0, c = 0; i < n; i++) { const t = Math.floor(v[i] * k + 0.5) + (i < w ? o[at + i] : 0) + c; c = Math.floor(t / to); o[at + i] = t - c * to; }
    };
    // 実部と虚部に一つずつ載せて、二組をいちどに
    for (let b = 0; b + 1 < blocks; b += 4) {
      const at = b * w, two = b + 3 < blocks;
      x.set(o.subarray(at + w, at + n)); x.fill(0, w, n);
      if (two) y.set(o.subarray(at + n + w, at + 2 * n)); else y.fill(0, 0, w);
      y.fill(0, w, n);
      forward(x, y, n);
      for (let i = 0; i < n; i++) { const u = x[i], v = y[i]; x[i] = u * px[i] - v * py[i]; y[i] = u * py[i] + v * px[i]; }
      backward(x, y, n);
      merge(at, x);
      if (two) merge(at + n, y);
    }
    if (blocks > 2) {
      for (let i = 0; i < n; i++) { const u = px[i], v = py[i]; px[i] = u * u - v * v; py[i] = 2 * u * v; }
      backward(px, py, n);
      const next = new Uint16Array(n);
      for (let i = 0, c = 0; i < n; i++) { const t = Math.floor(px[i] * k + 0.5) + c; c = Math.floor(t / to); next[i] = t - c * to; }
      p = next;
    }
  }
  return trim(o);
}

/** a の、base^n を法とする逆元（ヘンゼル持ち上げ: 正しい桁を倍々にしていく）。base は 5 の冪 */
export function inverse(a: Big, base: number, n: number): Big {
  if (n === 1) {
    for (let x = 1; x < base; x++) if ((a[0] * x) % base === 1) return Uint16Array.of(x);
    throw new Error('逆元がない');
  }
  const x = inverse(a, base, Math.ceil(n / 2));
  // x (2 − a x)
  return mul(x, sub(Uint16Array.of(2), mul(a.subarray(0, n), x, base, n), base, n), base, n);
}

/** 20^(−1/3) × base^p（下の数桁は誤差）。ニュートン法 */
export function invCbrt20(base: number, p: number): Big {
  if (p <= 3) return big(Math.floor(Math.pow(20, -1 / 3) * base ** p), base);
  const h = Math.ceil((p + 1) / 2), y = invCbrt20(base, h), f = p + 1;
  // y + y (1 − 20 y³) / 3
  const sq = shr(mul(y, y, base), 2 * h - f);
  const cube = scale(shr(mul(sq, y, base), h), 20, 0, base);
  const err = addSigned({ neg: false, mag: shl(Uint16Array.of(1), f) }, { neg: true, mag: cube }, base);
  const d = divSmall(shr(mul(err.mag, y, base), h + 1), 3, base)[0];
  return addSigned({ neg: false, mag: shl(y, p - h) }, { neg: err.neg, mag: d }, base).mag;
}
