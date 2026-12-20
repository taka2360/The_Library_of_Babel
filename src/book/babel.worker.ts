// 本の番号 ⇄ 本の中身 ⇄ 書架の位置 を、逆にたどれる写像で結ぶ。
//
//   位置 (q, r, z, 壁, 段, 巻) ──→ 本の番号 I ∈ [0, N)      N = 25^1,312,000
//   C1 = a1·I + b1  (mod N)      … 掛け算で全体をかき混ぜる
//   C2 = C1 の前半と後半を入れ替え  … 下の桁が上の桁にも左右されるように
//   C3 = a2·C2 + b2 (mod N)
//   C3 を 25 進で 1,312,000 桁に書いたものが本文
//
// どの段も逆にたどれる（a1, a2 は 5 と互いに素なので mod N の逆元がある）ので、
// 任意の文章から、それが載っている本の位置を計算できる。数は約 609 万ビット。

import { ALPHABET } from '../world/layout';

const K = 1_312_000;
const HALF = K / 2;
const BPR = 640n; // 1 室あたりの冊数

let N = 0n, M = 0n;
let a1 = 0n, b1 = 0n, a2 = 0n, b2 = 0n, a1i = 0n, a2i = 0n;
let side = 0n, half = 0n, side2 = 0n;
let ready: Promise<void> | null = null;

const DIG = '0123456789abcdefghijklmno';
const toChar = new Map<string, string>();
const toDig = new Map<string, string>();
for (let i = 0; i < 25; i++) { toChar.set(DIG[i], ALPHABET[i]); toDig.set(ALPHABET[i], DIG[i]); }

// ── 乱数（定数の生成用、決定論的）──
function prng(seed: number) {
  let s = seed >>> 0;
  return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0); };
}
function randBig(seed: number, hexLen: number, mod: bigint) {
  const r = prng(seed);
  const parts: string[] = [];
  for (let i = 0; i < hexLen; i += 8) parts.push(r().toString(16).padStart(8, '0'));
  return BigInt('0x' + parts.join('')) % mod;
}
const mod = (x: bigint, m: bigint) => { const r = x % m; return r < 0n ? r + m : r; };

/** a の mod 5^m の逆元（ヘンゼル持ち上げ: 精度を倍々にしていく） */
function inv5(a: bigint, m: number) {
  let x = 1n;
  const a5 = a % 5n;
  for (let i = 1n; i < 5n; i++) if ((a5 * i) % 5n === 1n) x = i;
  let e = 1;
  while (e < m) {
    e = Math.min(m, e * 2);
    const md = 5n ** BigInt(e);
    x = mod(x * (2n - mod(a % md * x, md)), md);
  }
  return x;
}

/** 立方根（切り上げ）。ニュートン法 */
function cbrtCeil(R: bigint) {
  let x = 1n << BigInt(Math.ceil((R.toString(16).length * 4) / 3) + 1);
  for (;;) { const y = (2n * x + R / (x * x)) / 3n; if (y >= x) break; x = y; }
  while (x * x * x > R) x--;
  while (x * x * x < R) x++;
  return x;
}

/** 25 進の桁の文字列 → BigInt（分割統治） */
const pow25 = new Map<number, bigint>();
const p25 = (n: number) => { let v = pow25.get(n); if (v === undefined) { v = 25n ** BigInt(n); pow25.set(n, v); } return v; };
function parse25(str: string): bigint {
  const rec = (lo: number, hi: number): bigint => {
    const n = hi - lo;
    if (n <= 2048) {
      let x = 0n;
      for (let i = lo; i < hi; i += 10) { const e = Math.min(hi, i + 10); x = x * p25(e - i) + BigInt(parseInt(str.slice(i, e), 25)); }
      return x;
    }
    const h = 1 << Math.floor(Math.log2(n - 1));
    const mid = hi - h;
    return rec(lo, mid) * p25(h) + rec(mid, hi);
  };
  return rec(0, str.length);
}

// ── 定数の準備（逆元と一辺は重いので IndexedDB に保存）──
function idb(): Promise<IDBDatabase | null> {
  return new Promise((res) => {
    try {
      const r = indexedDB.open('babel-math', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('c');
      r.onsuccess = () => res(r.result);
      r.onerror = () => res(null);
    } catch { res(null); }
  });
}
async function cacheGet(k: string): Promise<string | null> {
  const db = await idb(); if (!db) return null;
  return new Promise((res) => { const t = db.transaction('c').objectStore('c').get(k); t.onsuccess = () => res(typeof t.result === 'string' ? t.result : null); t.onerror = () => res(null); });
}
async function cachePut(k: string, v: string) { const db = await idb(); if (db) db.transaction('c', 'readwrite').objectStore('c').put(v, k); }

async function init() {
  N = 25n ** BigInt(K);
  M = 25n ** BigInt(HALF);
  const hexLen = N.toString(16).length + 8;
  a1 = randBig(0xb0e1, hexLen, N); if (a1 % 5n === 0n) a1 += 1n;
  a2 = randBig(0xb0e2, hexLen, N); if (a2 % 5n === 0n) a2 += 1n;
  b1 = randBig(0xb0e3, hexLen, N);
  b2 = randBig(0xb0e4, hexLen, N);
  const key = 'v1';
  const [c1, c2, cs] = await Promise.all([cacheGet(key + 'a1i'), cacheGet(key + 'a2i'), cacheGet(key + 'side')]);
  if (c1 && c2 && cs) {
    a1i = BigInt('0x' + c1); a2i = BigInt('0x' + c2); side = BigInt('0x' + cs);
  } else {
    a1i = inv5(a1, 2 * K); a2i = inv5(a2, 2 * K);
    side = cbrtCeil((N + BPR - 1n) / BPR);
    cachePut(key + 'a1i', a1i.toString(16)); cachePut(key + 'a2i', a2i.toString(16)); cachePut(key + 'side', side.toString(16));
  }
  side2 = side * side;
  half = side / 2n;
}

// ── 写像 ──
function rot(x: bigint) { return (x % M) * M + x / M; } // 前半と後半の入れ替え（自分自身が逆）

export interface Addr { q: string; r: string; z: string; local: number } // 座標は 10 進の文字列（巨大になりうる）

function addrToIndex(a: Addr): bigint | null {
  const x = BigInt(a.r) + half, y = BigInt(a.q) + half, z = BigInt(a.z) + half;
  if (x < 0n || y < 0n || z < 0n || x >= side || y >= side || z >= side) return null;
  const I = (x + side * (y + side * z)) * BPR + BigInt(a.local);
  return I < N ? I : null;
}
function indexToText(I: bigint): string {
  const C1 = mod(a1 * I + b1, N);
  const C3 = mod(a2 * rot(C1) + b2, N);
  const d = C3.toString(25).padStart(K, '0');
  let out = '';
  const CH = 65536;
  for (let i = 0; i < K; i += CH) {
    const part = d.slice(i, i + CH);
    let s = '';
    for (let j = 0; j < part.length; j++) s += toChar.get(part[j])!;
    out += s;
  }
  return out;
}
function textToIndex(t: string): bigint {
  let d = '';
  for (let i = 0; i < t.length; i++) d += toDig.get(t[i]) ?? '0';
  const C3 = parse25(d);
  const C1 = rot(mod((C3 - b2) * a2i, N));
  return mod((C1 - b1) * a1i, N);
}
function indexToAddr(I: bigint) {
  const local = Number(I % BPR);
  const room = I / BPR;
  const x = room % side, y = (room / side) % side, z = room / side2;
  return { r: x - half, q: y - half, z: z - half, local };
}

/** BigInt の符号と log10（巨大でも double で） */
function logInfo(v: bigint) {
  const sign = v < 0n ? -1 : v > 0n ? 1 : 0;
  const a = v < 0n ? -v : v;
  if (a === 0n) return { sign, log: -Infinity, digits: 1, head: '0', tail: '0' };
  const hex = a.toString(16);
  const bits = hex.length * 4;
  const top = bits > 60 ? Number(a >> BigInt(bits - 60)) : Number(a);
  const log = Math.log10(top) + (bits > 60 ? (bits - 60) * Math.LOG10E * Math.LN2 : 0);
  const dec = a.toString(10);
  return { sign, log, digits: dec.length, head: dec.slice(0, 14), tail: dec.slice(-6) };
}

// ── 検索 ──
function searchBook(text: string, mode: 'contains' | 'only', seed: number) {
  let pos = 0;
  const chars = new Array<string>(K);
  if (mode === 'only') {
    chars.fill(' ');
  } else {
    const r = prng(seed * 2654435761 + 17);
    for (let i = 0; i < K; i++) chars[i] = ALPHABET[r() % 25];
    pos = r() % (K - text.length + 1);
  }
  for (let i = 0; i < text.length; i++) chars[pos + i] = text[i];
  const book = chars.join('');
  const I = textToIndex(book);
  const a = indexToAddr(I);
  return { book, pos, I, a };
}

// ── メッセージ ──
const cacheText = new Map<string, string>();

self.onmessage = async (e: MessageEvent) => {
  const { id, type } = e.data;
  try {
    if (!ready) ready = init();
    await ready;
    if (type === 'init') { (self as any).postMessage({ id, ok: true }); return; }
    if (type === 'book') {
      const a: Addr = e.data.addr;
      const key = `${a.q},${a.r},${a.z},${a.local}`;
      let text = cacheText.get(key);
      if (!text) {
        const I = addrToIndex(a);
        text = I === null ? ' '.repeat(K) : indexToText(I);
        cacheText.set(key, text);
        if (cacheText.size > 6) cacheText.delete(cacheText.keys().next().value!);
      }
      (self as any).postMessage({ id, ok: true, text });
      return;
    }
    if (type === 'search') {
      const { text, mode, seed, from } = e.data as { text: string; mode: 'contains' | 'only'; seed: number; from: { q: number; r: number; z: number } };
      const t0 = performance.now();
      const res = searchBook(text, mode, seed);
      // 検算: 求めた位置から本文を作り直し、一致するか
      const back = indexToText(res.I);
      const verified = back === res.book;
      const ms = performance.now() - t0;
      (self as any).postMessage({
        id, ok: true, verified, ms,
        book: res.book, pos: res.pos,
        addr: { q: res.a.q.toString(), r: res.a.r.toString(), z: res.a.z.toString(), local: res.a.local },
        info: {
          q: logInfo(res.a.q), r: logInfo(res.a.r), z: logInfo(res.a.z),
          dq: logInfo(res.a.q - BigInt(from.q)), dr: logInfo(res.a.r - BigInt(from.r)), dz: logInfo(res.a.z - BigInt(from.z)),
        },
      });
      return;
    }
  } catch (err) {
    (self as any).postMessage({ id, ok: false, error: String(err) });
  }
};
