import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';

// 光の焼き付けの本体。頂点の一部を受け取り、まわりの隠れ具合と、2 つのランプの見え具合を返す。

export interface BakeSetup { ctx: Float32Array; own: Float32Array | null; pos: Float32Array; nor: Float32Array; lamps: number[][]; rays: number; maxDist: number }
/** ランプの実の半径。影の縁の柔らかさになる */
const LAMP_R = 0.075, LAMP_RAYS = 8;

const tree = (soup: Float32Array) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(soup, 3)); return new MeshBVH(g); };
let S: BakeSetup, around: MeshBVH, room: MeshBVH | null, dirs: THREE.Vector3[], ball: THREE.Vector3[];

onmessage = (e: MessageEvent<{ setup?: BakeSetup; from?: number; to?: number }>) => {
  if (e.data.setup) {
    S = e.data.setup; around = tree(S.ctx); room = S.own ? tree(S.own) : null;
    dirs = Array.from({ length: S.rays }, (_, i) => { const u = (i + 0.5) / S.rays, ph = i * 2.399963, r = Math.sqrt(u); return new THREE.Vector3(Math.cos(ph) * r, Math.sin(ph) * r, Math.sqrt(1 - u)); }); // 余弦重み付きの半球（層別化）
    ball = Array.from({ length: LAMP_RAYS }, (_, i) => { const y = 1 - (2 * (i + 0.5)) / LAMP_RAYS, r = Math.sqrt(1 - y * y), a = i * 2.399963; return new THREE.Vector3(Math.cos(a) * r, y, Math.sin(a) * r).multiplyScalar(LAMP_R); });
    return;
  }
  const from = e.data.from!, to = e.data.to!, out = new Uint8Array((to - from) * 4);
  const ray = new THREE.Ray(), p = new THREE.Vector3(), n = new THREE.Vector3(), t1 = new THREE.Vector3(), t2 = new THREE.Vector3(), d = new THREE.Vector3();
  for (let i = from; i < to; i++) {
    p.fromArray(S.pos, i * 3); n.fromArray(S.nor, i * 3).normalize();
    t1.set(Math.abs(n.x) < 0.9 ? 1 : 0, Math.abs(n.x) < 0.9 ? 0 : 1, 0).cross(n).normalize(); t2.crossVectors(n, t1);
    ray.origin.copy(p).addScaledVector(n, 0.004);
    const turn = ((i * 0.618034) % 1) * Math.PI * 2, cr = Math.cos(turn), sr = Math.sin(turn), o = (i - from) * 4;
    let occ = 0;
    for (const a of dirs) {
      ray.direction.copy(t1).multiplyScalar(a.x * cr - a.y * sr).addScaledVector(t2, a.x * sr + a.y * cr).addScaledVector(n, a.z).normalize();
      const hit = around.raycastFirst(ray, THREE.DoubleSide, 0, S.maxDist);
      if (hit) { const q = hit.distance / S.maxDist; occ += 1 - q * q; }
    }
    out[o] = Math.round(255 * Math.pow(1 - occ / dirs.length, 1.4)); out[o + 1] = out[o + 2] = out[o + 3] = 255;
    if (!room || Math.abs(p.x) > 3.65) continue; // 室の中だけ。ホールより先はシェーダーが開口から判定する
    S.lamps.forEach((l, k) => {
      let seen = 0;
      for (const b of ball) {
        d.set(l[0] + b.x, l[1] + b.y, l[2] + b.z).sub(ray.origin);
        const len = d.length(); ray.direction.copy(d).divideScalar(len);
        if (!room!.raycastFirst(ray, THREE.DoubleSide, 0, len - 0.02)) seen++;
      }
      out[o + 1 + k] = Math.round((255 * seen) / ball.length);
    });
  }
  (postMessage as (m: unknown, t: Transferable[]) => void)({ from, out }, [out.buffer]);
};
