import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';

// 光の焼き付けの本体。頂点の一部を受け取り、まわりの隠れ具合と、遮るもののない向きの平均を返す。

export interface BakeSetup { ctx: Float32Array; pos: Float32Array; nor: Float32Array; rays: number; maxDist: number }

let S: BakeSetup, around: MeshBVH, dirs: THREE.Vector3[];

/** 光線の束の回し方。場所から決めるので、面と面の継ぎ目で接する頂点は同じ明るさになり、段差が出ない */
function spin(p: THREE.Vector3) {
  let h = 0x811c9dc5;
  for (const x of [p.x, p.y, p.z]) h = Math.imul(h ^ Math.round(x * 512 + 0.25), 0x01000193);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
}

onmessage = (e: MessageEvent<{ setup?: BakeSetup; from?: number; to?: number }>) => {
  if (e.data.setup) {
    S = e.data.setup;
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(S.ctx, 3)); around = new MeshBVH(g);
    dirs = Array.from({ length: S.rays }, (_, i) => { const u = (i + 0.5) / S.rays, ph = i * 2.399963, r = Math.sqrt(u); return new THREE.Vector3(Math.cos(ph) * r, Math.sin(ph) * r, Math.sqrt(1 - u)); }); // 余弦重み付きの半球（層別化）
    return;
  }
  const from = e.data.from!, to = e.data.to!, out = new Uint8Array((to - from) * 4);
  const ray = new THREE.Ray(), p = new THREE.Vector3(), n = new THREE.Vector3(), t1 = new THREE.Vector3(), t2 = new THREE.Vector3(), open = new THREE.Vector3();
  for (let i = from; i < to; i++) {
    p.fromArray(S.pos, i * 3); n.fromArray(S.nor, i * 3).normalize();
    t1.set(Math.abs(n.x) < 0.9 ? 1 : 0, Math.abs(n.x) < 0.9 ? 0 : 1, 0).cross(n).normalize(); t2.crossVectors(n, t1);
    ray.origin.copy(p).addScaledVector(n, 0.004);
    const turn = spin(p) * Math.PI * 2, cr = Math.cos(turn), sr = Math.sin(turn), o = (i - from) * 4;
    let occ = 0;
    open.copy(n).multiplyScalar(0.35);
    for (const a of dirs) {
      ray.direction.copy(t1).multiplyScalar(a.x * cr - a.y * sr).addScaledVector(t2, a.x * sr + a.y * cr).addScaledVector(n, a.z).normalize();
      const hit = around.raycastFirst(ray, THREE.DoubleSide, 0, S.maxDist);
      let k = 0;
      if (hit) { const q = hit.distance / S.maxDist; k = 1 - q * q; occ += k; }
      open.addScaledVector(ray.direction, 1 - k);
    }
    open.normalize();
    out[o] = Math.round(255 * Math.pow(1 - occ / dirs.length, 1.4));
    out[o + 1] = Math.round(127.5 + 127 * open.x); out[o + 2] = Math.round(127.5 + 127 * open.y); out[o + 3] = Math.round(127.5 + 127 * open.z);
  }
  (postMessage as (m: unknown, t: Transferable[]) => void)({ from, out }, [out.buffer]);
};
