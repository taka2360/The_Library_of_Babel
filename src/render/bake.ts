import * as THREE from 'three';
import { lampPositions } from '../world/layout';
import { M } from '../world/geo';
import type { BakeSetup } from './bake.worker';

// 全室が同一構造なので、1 セル分の光を起動時に一度だけ焼けば全室で使い回せる。
// 焼くのは、まわりの隠れ具合（AO）と、室の 2 つのランプがどれだけ見えているか（柔らかい影）。
// 隣接セルのコピーも置いてレイを飛ばす（開口部・吹き抜け・縁の陰影のため）。手分けして計算し、結果はブラウザに取っておく。

const BAKE_VERSION = 'light-v1';

function idb(): Promise<IDBDatabase | null> {
  return new Promise((res) => {
    try {
      const r = indexedDB.open('babel-bake', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('ao');
      r.onsuccess = () => res(r.result);
      r.onerror = () => res(null);
    } catch { res(null); }
  });
}
async function cacheGet(key: string): Promise<Uint8Array | null> {
  const db = await idb();
  if (!db) return null;
  return new Promise((res) => {
    const t = db.transaction('ao', 'readonly').objectStore('ao').get(key);
    t.onsuccess = () => res(t.result instanceof Uint8Array ? t.result : null);
    t.onerror = () => res(null);
  });
}
/** 新しい結果をしまう。形の変わる前の古い結果は、場所をとるだけなので捨てる */
async function cachePut(key: string, label: string, data: Uint8Array) {
  const db = await idb();
  if (!db) return;
  const s = db.transaction('ao', 'readwrite').objectStore('ao');
  s.getAllKeys().onsuccess = (e) => {
    for (const k of (e.target as IDBRequest<IDBValidKey[]>).result) if (typeof k === 'string' && (k.startsWith('ao-v') || k.startsWith(`${BAKE_VERSION}-${label}-`))) s.delete(k);
    s.put(data, key);
  };
}

/** 形そのものから決まる印。形が少しでも変われば焼き直す */
function fingerprint(a: ArrayLike<number>[]) {
  let h = 0x811c9dc5;
  for (const x of a) for (let i = 0; i < x.length; i++) h = Math.imul(h ^ Math.round(x[i] * 8192), 0x01000193);
  return (h >>> 0).toString(36);
}

export interface BakeOptions { rays: number; maxDist: number; label: string; /** ランプの影も焼くか（粗い形では、影が大きくにじむので焼かない） */ shadows: boolean }

export async function bakeLight(geo: THREE.BufferGeometry, offsets: THREE.Vector3[], opts: BakeOptions, onProgress?: (f: number) => void): Promise<void> {
  const pos = geo.attributes.position.array as Float32Array, nor = geo.attributes.normal.array as Float32Array, n = pos.length / 3;
  const put = (a: Uint8Array) => geo.setAttribute('aAO', new THREE.BufferAttribute(a, 4, true));
  const key = `${BAKE_VERSION}-${opts.label}-${n}-${opts.rays}-${fingerprint([pos, nor])}`;
  const cached = await cacheGet(key);
  if (cached && cached.length === n * 4) { put(cached); onProgress?.(1); return; }

  const index = geo.index!.array, mat = geo.attributes.aMat.array, quiet = geo.userData.quiet as Uint8Array;
  const own: number[] = [], ctx: number[] = [], R = opts.maxDist;
  geo.computeBoundingBox();
  const box = geo.boundingBox!.clone().expandByScalar(R);
  for (const o of [new THREE.Vector3(), ...offsets]) for (let i = 0; i < index.length; i += 3) {
    const t = [index[i] * 3, index[i + 1] * 3, index[i + 2] * 3];
    const self = o.x === 0 && o.y === 0 && o.z === 0;
    // 隣の室は、レイの届く所だけ
    if (!self && !t.some((k) => pos[k] + o.x > box.min.x && pos[k] + o.x < box.max.x && pos[k + 1] + o.y > box.min.y && pos[k + 1] + o.y < box.max.y && pos[k + 2] + o.z > box.min.z && pos[k + 2] + o.z < box.max.z)) continue;
    for (const k of t) ctx.push(pos[k] + o.x, pos[k + 1] + o.y, pos[k + 2] + o.z);
    if (self && opts.shadows && !quiet[index[i]] && mat[index[i]] !== M.LAMP) for (const k of t) own.push(pos[k], pos[k + 1], pos[k + 2]);
  }
  const setup: BakeSetup = { ctx: new Float32Array(ctx), own: opts.shadows ? new Float32Array(own) : null, pos, nor, lamps: lampPositions(), rays: opts.rays, maxDist: R };

  const out = new Uint8Array(n * 4), chunk = 2500;
  let next = 0, done = 0;
  const crew = Math.max(1, Math.min(8, (navigator.hardwareConcurrency || 4) - 1));
  await Promise.all(Array.from({ length: crew }, () => new Promise<void>((res, rej) => {
    const w = new Worker(new URL('./bake.worker.ts', import.meta.url), { type: 'module' });
    const give = () => {
      if (next >= n) { w.terminate(); res(); return; }
      const from = next; next = Math.min(n, next + chunk);
      w.postMessage({ from, to: next });
    };
    w.onmessage = (e: MessageEvent<{ from: number; out: Uint8Array }>) => { out.set(e.data.out, e.data.from * 4); done += e.data.out.length / 4; onProgress?.(done / n); give(); };
    w.onerror = (e) => { w.terminate(); rej(new Error(e.message)); };
    w.postMessage({ setup });
    give();
  })));
  put(out);
  cachePut(key, opts.label, out);
}
