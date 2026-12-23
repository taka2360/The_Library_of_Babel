import { t } from '../i18n';
import type { TrueRoom } from '../world/far';
import { ALPHABET } from '../world/layout';

// 写像を計算するワーカーへの窓口。

export interface Addr extends TrueRoom { local: number }
export interface SearchResult { verified: boolean; ms: number; book: string; pos: number; addr: Addr }

const worker = new Worker(new URL('./babel.worker.ts', import.meta.url), { type: 'module' });
let nextId = 1;
const pending = new Map<number, { res: (v: unknown) => void; rej: (e: Error) => void }>();
worker.onmessage = (e) => {
  const p = pending.get(e.data.id);
  if (!p) return;
  pending.delete(e.data.id);
  if (e.data.ok) p.res(e.data); else p.rej(new Error(e.data.error));
};
// ワーカーそのものが動かなかったとき。いま待っている側も、これから頼む側も、待たせたままにしない
let dead: Error | null = null;
worker.onerror = (e) => {
  dead = new Error(e.message || 'ワーカーを読み込めませんでした');
  for (const p of pending.values()) p.rej(dead);
  pending.clear();
};
function call<T>(msg: object): Promise<T> {
  if (dead) return Promise.reject(dead);
  const id = nextId++;
  return new Promise((res, rej) => { pending.set(id, { res: res as (v: unknown) => void, rej }); worker.postMessage({ id, ...msg }); });
}

/** 起動直後に定数の準備を始めておく（初回は数秒、2 回目からは保存済み） */
export const libraryReady = call<void>({ type: 'init' });

export function bookText(addr: Addr): Promise<string> {
  return call<{ text: string }>({ type: 'book', addr }).then((r) => r.text);
}

export function search(text: string, mode: 'contains' | 'only', seed: number) {
  return call<SearchResult>({ type: 'search', text, mode, seed });
}

/** くじ（16 進 24 桁）の指す室。館のどの室も、同じように当たりうる */
export function drawRoom(lot: string): Promise<TrueRoom> {
  return call<{ room: TrueRoom }>({ type: 'lot', lot }).then((r) => r.room);
}
export const newLot = () => [...crypto.getRandomValues(new Uint32Array(3))].map((v) => v.toString(16).padStart(8, '0')).join('');

/** 図書館の中の座標か */
export function insideLibrary(room: TrueRoom): Promise<boolean> {
  return call<{ inside: boolean }>({ type: 'inside', room }).then((r) => r.inside);
}

/** 入力を図書館の 25 記号に寄せる。置き換えた内容も返す */
export function normalize(input: string): { text: string; notes: string[] } {
  const notes = new Set<string>();
  let out = '';
  const map: Record<string, string> = { j: 'i', q: 'k', x: 'ks', z: 's' };
  for (const ch0 of input.normalize('NFKD').replace(/[\u0300-\u036f]/g, '')) {
    const ch = ch0.toLowerCase();
    if (ALPHABET.includes(ch)) { out += ch; continue; }
    if (map[ch]) { out += map[ch]; notes.add(`${ch} → ${map[ch]}`); continue; }
    if (/[\n\r\t]/.test(ch)) { out += ' '; continue; }
    if (/[!?;:。．、，]/.test(ch)) { const c = /[、，;]/.test(ch) ? ',' : '.'; out += c; notes.add(`${ch} → ${c}`); continue; }
    if (/[0-9]/.test(ch)) { notes.add(t('normalize.digits')); continue; }
    if (/[\u3000-\u9fff\uff00-\uffef]/.test(ch)) { notes.add(t('normalize.japanese')); continue; }
    if (ch.trim() === '') { out += ' '; continue; }
    notes.add(t('normalize.unusable', ch));
    out += ' ';
  }
  return { text: out, notes: [...notes] };
}
