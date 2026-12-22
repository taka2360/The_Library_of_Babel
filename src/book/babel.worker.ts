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
//
// 数は 3125 = 5^5 進の桁の並びで持つ（bignum.ts）。N も 5 の冪なので、mod N は下の桁を残すだけ、
// 前後半の入れ替えは桁の入れ替えだけ、25 進との書き直しは 2 桁 ↔ 5 字の置き換えだけで済む。

import { ALPHABET } from '../world/layout';
import { Big, Signed, add, addSigned, big, cmp, divSmall, inverse, invCbrt20, mul, rebase, scale, shr, sub, trim } from './bignum';

const K = 1_312_000;
const BPR = 640; // 1 室あたりの冊数

const B = 3125;
const LEN = (K * 2) / 5; // N = B^LEN
const DEC = 10_000; // 10 進の座標を読み書きするときの進数

// ── 乱数（定数の生成用、決定論的）──
function prng(seed: number) {
  let s = seed >>> 0;
  return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0); };
}
/** 上の桁から 32 ビットずつ引いた数を、mod N で */
function randBig(seed: number): Big {
  const r = prng(seed), words = Math.ceil((Math.floor((K * Math.log2(25)) / 4) + 9) / 8), d = new Uint16Array(words * 2);
  for (let i = words - 1; i >= 0; i--) { const v = r(); d[2 * i] = v & 0xffff; d[2 * i + 1] = v >>> 16; }
  return rebase(d, 65536, B).slice(0, LEN);
}
const unit = (a: Big) => (a[0] % 5 === 0 ? add(a, Uint16Array.of(1), B, LEN) : a);

// ── 定数 ──
// 図書館の一辺は side = ⌈∛(N / 640)⌉ 室。N = 5^(3m+2) なので side = ⌈5^m · ∛20 / 8⌉ = ⌈5^m · 2.5 y²⌉（y = 20^(−1/3)）、
// 逆数は 1/side ≈ 8y / 5^m。5^m = 5 · B^SIDE_EXP。
const SIDE_EXP = ((K * 2 - 2) / 3 - 1) / 5;
const PREC = SIDE_EXP + 8; // y の小数の桁数

/** 本を読むのに要るもの */
interface Reading { a1: Big; b1: Big; a2: Big; b2: Big; side: Big }
/** 本を探すのに要るもの。recip = (1/side) · B^(PREC + SIDE_EXP) */
interface Seeking { a1i: Big; a2i: Big; recip: Big }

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
/** 重い定数は IndexedDB に保存しておき、2 回目からはそれを使う */
async function kept<T extends object>(key: string, make: () => T | Promise<T>): Promise<T> {
  const db = await idb();
  const old = db && await new Promise<T | null>((res) => {
    try {
      const t = db.transaction('c').objectStore('c').get(key);
      t.onsuccess = () => res(t.result ?? null); t.onerror = () => res(null);
    } catch { res(null); }
  });
  if (old) return old;
  const v = await make();
  try {
    const c = db?.transaction('c', 'readwrite').objectStore('c');
    c?.put(v, key);
    for (const k of ['v1a1i', 'v1a2i', 'v1side']) c?.delete(k); // BigInt で計算していたころのもの
  } catch { /* 保存できない環境 */ }
  return v;
}
/** 待っている問い合わせがあれば、先に通す */
const rest = () => new Promise<void>((res) => setTimeout(res));

let half: Big, ready: Promise<Reading> | null = null, deep: Promise<Seeking> | null = null;
function prepare() {
  if (ready) return;
  ready = kept<Reading>('v2read', () => {
    const y = invCbrt20(B, PREC);
    const side = add(shr(divSmall(scale(mul(y, y, B), 25, 0, B), 2, B)[0], 2 * PREC - SIDE_EXP), Uint16Array.of(1), B);
    return { a1: unit(randBig(0xb0e1)), b1: randBig(0xb0e3), a2: unit(randBig(0xb0e2)), b2: randBig(0xb0e4), side: trim(side) };
  }).then((c) => { half = divSmall(c.side, 2, B)[0]; return c; });
  deep = ready.then(async (c) => {
    await rest();
    return kept<Seeking>('v2seek', async () => {
      const a1i = inverse(c.a1, B, LEN); await rest();
      const a2i = inverse(c.a2, B, LEN); await rest();
      return { a1i, a2i, recip: divSmall(scale(invCbrt20(B, PREC), 8, 0, B), 5, B)[0] };
    });
  });
  deep.catch(() => { /* 使うときに伝える */ });
}

// ── 10 進の文字列 ──
function parseDec(s: string): Signed {
  const neg = s[0] === '-', from = neg ? 1 : 0, n = s.length - from, d = new Uint16Array(Math.ceil(n / 4));
  for (let i = 0, e = s.length; i < d.length; i++, e -= 4) d[i] = Number(s.slice(Math.max(from, e - 4), e));
  const mag = trim(d);
  return { neg: neg && mag.length > 0, mag };
}
function decText(v: Signed): string {
  const n = v.mag.length;
  if (!n) return '0';
  const out = new Array<string>(n);
  out[0] = String(v.mag[n - 1]);
  for (let i = 1; i < n; i++) out[i] = String(v.mag[n - 1 - i]).padStart(4, '0');
  return (v.neg ? '-' : '') + out.join('');
}

// ── 写像 ──
/** a·x + b (mod N) */
const affine = (a: Big, x: Big, b: Big) => add(mul(a, x, B, LEN), b, B, LEN);
/** 前半と後半の入れ替え（自分自身が逆） */
function rot(x: Big): Big { const o = new Uint16Array(LEN); o.set(x.subarray(LEN / 2)); o.set(x.subarray(0, LEN / 2), LEN / 2); return o; }

export interface Addr { q: string; r: string; z: string; local: number } // 座標は 10 進の文字列（巨大になりうる）

function addrToIndex(c: Reading, a: Addr): Big | null {
  /** 図書館の端から数えた位置。外なら null */
  const at = (s: string) => {
    const v = parseDec(s), x = addSigned({ neg: v.neg, mag: rebase(v.mag, DEC, B) }, { neg: false, mag: half }, B);
    return x.neg || cmp(x.mag, c.side) >= 0 ? null : x.mag;
  };
  const x = at(a.r), y = at(a.q), z = at(a.z);
  if (!x || !y || !z) return null;
  const room = add(x, mul(c.side, trim(add(y, mul(c.side, z, B), B)), B), B);
  const I = scale(room, BPR, a.local, B);
  return I.length <= LEN ? I : null;
}
/** 番号 → 本文（文字コードの列） */
function indexToText(c: Reading, I: Big): Uint8Array {
  const C3 = affine(c.a2, rot(affine(c.a1, I, c.b1)), c.b2), out = new Uint8Array(K);
  for (let i = 0, e = K; e > 0; i += 2, e -= 5) {
    let v = C3[i] + C3[i + 1] * B;
    for (let k = 1; k <= 5; k++) { out[e - k] = CODE[v % 25]; v = Math.floor(v / 25); }
  }
  return out;
}
function textToIndex(c: Reading, s: Seeking, t: Uint8Array): Big {
  const C3 = new Uint16Array(LEN);
  for (let i = 0, e = K; e > 0; i += 2, e -= 5) {
    let v = 0;
    for (let k = 5; k >= 1; k--) v = v * 25 + DIGIT[t[e - k]];
    C3[i] = v % B; C3[i + 1] = Math.floor(v / B);
  }
  const C1 = rot(mul(sub(C3, c.b2, B, LEN), s.a2i, B, LEN));
  return mul(sub(C1, c.b1, B, LEN), s.a1i, B, LEN);
}
/** 商の見積もり q を正して [v / d, v % d] にする */
function settle(v: Big, q: Big, d: Big): [Big, Big] {
  const one = Uint16Array.of(1);
  let t = mul(q, d, B);
  while (cmp(t, v) > 0) { q = sub(q, one, B); t = sub(t, d, B); }
  let r = trim(sub(v, t, B));
  while (cmp(r, d) >= 0) { q = add(q, one, B); r = trim(sub(r, d, B)); }
  return [trim(q), r];
}
function indexToAddr(c: Reading, s: Seeking, I: Big): { r: Signed; q: Signed; z: Signed; local: number } {
  const [room, local] = divSmall(I, BPR, B), { side } = c, { recip } = s;
  // room / side² は、下の桁を捨ててから 1/side を二度掛ける
  const z0 = shr(mul(shr(mul(shr(room, 2 * SIDE_EXP - 8), recip, B), PREC), recip, B), PREC + 8);
  const [z, rem] = settle(room, trim(z0), trim(mul(side, side, B)));
  const [y, x] = settle(rem, trim(shr(mul(rem, recip, B), PREC + SIDE_EXP)), side);
  /** 中央から数えた 10 進の座標 */
  const from = (v: Big): Signed => { const d = addSigned({ neg: false, mag: v }, { neg: true, mag: half }, B); return { neg: d.neg, mag: rebase(d.mag, B, DEC) }; };
  return { r: from(x), q: from(y), z: from(z), local };
}

/** 符号と log10（巨大でも double で） */
function logInfo(v: Signed) {
  const dec = decText({ neg: false, mag: v.mag }), n = dec.length;
  return {
    sign: v.neg ? -1 : v.mag.length ? 1 : 0, log: v.mag.length ? Math.log10(Number(dec.slice(0, 17))) + Math.max(0, n - 17) : -Infinity,
    digits: n, head: dec.slice(0, 14), tail: dec.slice(-6),
  };
}

// ── 検索 ──
const CODE = Uint8Array.from(ALPHABET, (ch) => ch.charCodeAt(0));
const DIGIT = new Uint8Array(256);
CODE.forEach((v, i) => { DIGIT[v] = i; });
const ascii = new TextDecoder();

function writeBook(text: string, mode: 'contains' | 'only', seed: number) {
  const book = new Uint8Array(K);
  let pos = 0;
  if (mode === 'only') book.fill(CODE[ALPHABET.indexOf(' ')]);
  else {
    const r = prng(seed * 2654435761 + 17);
    for (let i = 0; i < K; i++) book[i] = CODE[r() % 25];
    pos = r() % (K - text.length + 1);
  }
  for (let i = 0; i < text.length; i++) book[pos + i] = text.charCodeAt(i);
  return { book, pos };
}

// ── メッセージ ──
const cacheText = new Map<string, string>();
const keyOf = (a: Addr) => `${a.q},${a.r},${a.z},${a.local}`;
function remember(key: string, text: string) {
  cacheText.set(key, text);
  if (cacheText.size > 6) cacheText.delete(cacheText.keys().next().value!);
}

/** 頼んだ側へ返す（型の一覧に DOM しかないので、窓の postMessage と取り違えないように包む） */
const reply = (m: object) => (self as unknown as { postMessage(m: object): void }).postMessage(m);

self.onmessage = async (e: MessageEvent) => {
  const { id, type } = e.data;
  try {
    prepare();
    const c = await ready!;
    if (type === 'book') {
      const a: Addr = e.data.addr;
      const key = keyOf(a);
      let text = cacheText.get(key);
      if (!text) {
        const I = addrToIndex(c, a);
        text = I === null ? ' '.repeat(K) : ascii.decode(indexToText(c, I));
        remember(key, text);
      }
      reply({ id, ok: true, text });
      return;
    }
    const s = await deep!;
    if (type === 'init') { reply({ id, ok: true }); return; }
    if (type === 'search') {
      const { text, mode, seed, from } = e.data as { text: string; mode: 'contains' | 'only'; seed: number; from: { q: number; r: number; z: number } };
      const t0 = performance.now();
      const { book, pos } = writeBook(text, mode, seed);
      const I = textToIndex(c, s, book), at = indexToAddr(c, s, I);
      // 検算: 求めた位置から本文を作り直し、一致するか
      const back = indexToText(c, I);
      const verified = back.every((v, i) => v === book[i]);
      const ms = performance.now() - t0;
      const addr: Addr = { q: decText(at.q), r: decText(at.r), z: decText(at.z), local: at.local }, body = ascii.decode(book);
      if (verified) remember(keyOf(addr), body); // すぐに開かれるので
      /** v − n */
      const away = (v: Signed, n: number) => logInfo(addSigned(v, { neg: n > 0, mag: big(Math.abs(n), DEC) }, DEC));
      reply({
        id, ok: true, verified, ms,
        book: body, pos, addr,
        info: {
          q: logInfo(at.q), r: logInfo(at.r), z: logInfo(at.z),
          dq: away(at.q, from.q), dr: away(at.r, from.r), dz: away(at.z, from.z),
        },
      });
      return;
    }
  } catch (err) {
    reply({ id, ok: false, error: String(err) });
  }
};
