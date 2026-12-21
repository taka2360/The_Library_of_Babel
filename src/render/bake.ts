import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

// 全室が同一構造なので、1 セル分の AO を起動時に一度だけ焼けば全室で使い回せる。
// 隣接セルのコピーも置いてレイを飛ばす（開口部・吹き抜け・縁の陰影のため）。

const BAKE_VERSION = 'ao-v5'; // v5: ホールの銘板に文字の面を足した形状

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
async function cacheGet(key: string): Promise<Float32Array | null> {
  const db = await idb();
  if (!db) return null;
  return new Promise((res) => {
    const t = db.transaction('ao', 'readonly').objectStore('ao').get(key);
    t.onsuccess = () => res(t.result instanceof Float32Array ? t.result : null);
    t.onerror = () => res(null);
  });
}
async function cachePut(key: string, data: Float32Array) {
  const db = await idb();
  if (!db) return;
  db.transaction('ao', 'readwrite').objectStore('ao').put(data, key);
}

export async function bakeAO(
  geo: THREE.BufferGeometry,
  offsets: THREE.Vector3[],
  opts: { rays: number; maxDist: number; label: string },
  onProgress?: (f: number) => void,
): Promise<void> {
  const n = geo.attributes.position.count;
  const key = `${BAKE_VERSION}-${opts.label}-${n}-${opts.rays}`;
  const cached = await cacheGet(key);
  if (cached && cached.length === n) {
    geo.setAttribute('aAO', new THREE.BufferAttribute(cached, 1));
    onProgress?.(1);
    return;
  }
  // 文脈ジオメトリ（位置だけ）
  const base = new THREE.BufferGeometry();
  base.setAttribute('position', geo.attributes.position.clone());
  const parts = [base, ...offsets.map((o) => base.clone().translate(o.x, o.y, o.z))];
  const ctx = mergeGeometries(parts)!;
  const bvh = new MeshBVH(ctx);

  // 余弦重み付きの半球方向（層別化）
  const dirs: THREE.Vector3[] = [];
  const N = opts.rays;
  for (let i = 0; i < N; i++) {
    const u = (i + 0.5) / N, ph = i * 2.399963;
    const r = Math.sqrt(u);
    dirs.push(new THREE.Vector3(Math.cos(ph) * r, Math.sin(ph) * r, Math.sqrt(1 - u)));
  }
  const pos = geo.attributes.position, nor = geo.attributes.normal;
  const out = new Float32Array(n);
  const ray = new THREE.Ray();
  const p = new THREE.Vector3(), nn = new THREE.Vector3(), t1 = new THREE.Vector3(), t2 = new THREE.Vector3(), d = new THREE.Vector3();
  const chunk = 3000;
  for (let s = 0; s < n; s += chunk) {
    const e = Math.min(n, s + chunk);
    for (let i = s; i < e; i++) {
      p.fromBufferAttribute(pos, i);
      nn.fromBufferAttribute(nor, i).normalize();
      t1.set(Math.abs(nn.x) < 0.9 ? 1 : 0, Math.abs(nn.x) < 0.9 ? 0 : 1, 0).cross(nn).normalize();
      t2.crossVectors(nn, t1);
      const rot = (i * 0.618034) % 1 * Math.PI * 2, cr = Math.cos(rot), sr = Math.sin(rot);
      let occ = 0;
      for (let k = 0; k < N; k++) {
        const a = dirs[k];
        const x = a.x * cr - a.y * sr, y = a.x * sr + a.y * cr;
        d.copy(t1).multiplyScalar(x).addScaledVector(t2, y).addScaledVector(nn, a.z).normalize();
        ray.origin.copy(p).addScaledVector(nn, 0.004);
        ray.direction.copy(d);
        const hit = bvh.raycastFirst(ray, THREE.DoubleSide, 0, opts.maxDist);
        if (hit) { const q = hit.distance / opts.maxDist; occ += 1 - q * q; }
      }
      out[i] = Math.pow(1 - occ / N, 1.4);
    }
    onProgress?.(e / n);
    await new Promise((r) => setTimeout(r, 0));
  }
  geo.setAttribute('aAO', new THREE.BufferAttribute(out, 1));
  cachePut(key, out);
}
