import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';

// 大域照明の焼き付けの本体。
//   1. direct: 形状の各頂点に、まわりの室のランプから届く直接光
//   2. gather: 格子点から四方八方へレイを飛ばし、当たった頂点を覚える
//   3. sum:    当たった頂点の明るさを集めて、格子点の明るさと向き（球面調和の 1 次まで）を求める。跳ね返りの回数だけ繰り返す

export interface GiSetup {
  pos: Float32Array; nor: Float32Array; index: Uint32Array;
  /** 隣の室へのずれ（m）の一覧。先頭は自室 */ offsets: number[][];
  /** offsets どうしの差が、直接光の表（REL）のどれに当たるか。-1 = なし */ rel: Int8Array;
  lamps: number[][]; power: number;
  /** 光を届ける相手（枠）ごとの、光源の室（offsets の番号） */ slots: { room: number[]; pass: number[] };
  probes: Float32Array; passage: Uint8Array; rays: number; reach: number;
}
/** 直接光の表の列の数: 自室のランプ 2 つ、隣の 6 室（2 灯の和） */
export const REL = 8;

let light: Float32Array;
let S: GiSetup, bvh: MeshBVH, box = new THREE.Box3(), dirs: Float32Array, tris: ArrayLike<number>;
const hits = new Map<number, { vert: Int32Array; cell: Uint8Array; ok: Uint8Array }>();

const ray = new THREE.Ray(), o0 = new THREE.Vector3(), inv = new THREE.Vector3();
/** 周期構造の中で、いちばん近い当たりを探す。返り値は距離（なければ -1）。当たった面と室は found に */
const found = { face: 0, cell: 0 };
const order: number[] = [], entry: number[] = [];
function trace(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, far: number, any: boolean): number {
  inv.set(1 / dx, 1 / dy, 1 / dz);
  order.length = 0;
  for (let c = 0; c < S.offsets.length; c++) {
    const f = S.offsets[c], px = ox - f[0], py = oy - f[1], pz = oz - f[2];
    let a = (box.min.x - px) * inv.x, b = (box.max.x - px) * inv.x, t0 = Math.min(a, b), t1 = Math.max(a, b);
    a = (box.min.y - py) * inv.y; b = (box.max.y - py) * inv.y; t0 = Math.max(t0, Math.min(a, b)); t1 = Math.min(t1, Math.max(a, b));
    a = (box.min.z - pz) * inv.z; b = (box.max.z - pz) * inv.z; t0 = Math.max(t0, Math.min(a, b)); t1 = Math.min(t1, Math.max(a, b));
    if (t1 < Math.max(t0, 0) || t0 > far) continue;
    entry[c] = Math.max(t0, 0);
    let i = order.length; order.push(c);
    while (i > 0 && entry[order[i - 1]] > entry[c]) { order[i] = order[i - 1]; i--; }
    order[i] = c;
  }
  let best = far, hit = -1;
  ray.direction.set(dx, dy, dz);
  for (const c of order) {
    if (entry[c] > best) break;
    const f = S.offsets[c];
    ray.origin.copy(o0.set(ox - f[0], oy - f[1], oz - f[2]));
    const h = bvh.raycastFirst(ray, THREE.DoubleSide, 0, best);
    if (h && h.distance < best) { best = h.distance; hit = best; found.face = h.faceIndex!; found.cell = c; if (any) return best; }
  }
  return hit;
}

onmessage = (e: MessageEvent) => {
  const m = e.data as { setup?: GiSetup; job?: 'direct' | 'gather' | 'sum'; from: number; to: number; share?: Float32Array };
  if (m.share) { light = m.share; return; }
  if (m.setup) {
    S = m.setup;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(S.pos, 3)); g.setIndex(new THREE.BufferAttribute(S.index, 1));
    bvh = new MeshBVH(g); tris = g.index!.array; g.computeBoundingBox(); box = g.boundingBox!;
    dirs = new Float32Array(S.rays * 3);
    for (let i = 0; i < S.rays; i++) { const y = 1 - (2 * (i + 0.5)) / S.rays, r = Math.sqrt(1 - y * y), a = i * 2.399963; dirs.set([Math.cos(a) * r, y, Math.sin(a) * r], i * 3); }
    return;
  }
  const { from, to } = m;
  if (m.job === 'direct') {
    const out = new Float32Array((to - from) * REL);
    for (let i = from; i < to; i++) {
      const nx = S.nor[i * 3], ny = S.nor[i * 3 + 1], nz = S.nor[i * 3 + 2], x = S.pos[i * 3] + nx * 0.01, y = S.pos[i * 3 + 1] + ny * 0.01, z = S.pos[i * 3 + 2] + nz * 0.01;
      for (let c = 0; c < 7; c++) for (let l = 0; l < 2; l++) {
        const f = S.offsets[c], dx = S.lamps[l][0] + f[0] - x, dy = S.lamps[l][1] + f[1] - y, dz = S.lamps[l][2] + f[2] - z, d2 = dx * dx + dy * dy + dz * dz, d = Math.sqrt(d2), nl = (nx * dx + ny * dy + nz * dz) / d;
        if (nl <= 0 || d > 15) continue;
        if (trace(x, y, z, dx / d, dy / d, dz / d, d - 0.1, true) >= 0) continue;
        out[(i - from) * REL + (c === 0 ? l : c + 1)] += (S.power / (d2 + 0.25)) * nl;
      }
    }
    (postMessage as (m: unknown, t: Transferable[]) => void)({ from, out }, [out.buffer]);
  } else if (m.job === 'gather') {
    const n = to - from, N = S.rays, vert = new Int32Array(n * N), cell = new Uint8Array(n * N), ok = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      const p = (from + i) * 3, x = S.probes[p], y = S.probes[p + 1], z = S.probes[p + 2];
      let back = 0, seen = 0, inside = false;
      // 先に粗く見て、壁や本の中に埋まった格子点は、すぐに見切る
      for (let pass = 0; pass < 8 && !inside; pass++) {
        for (let k = pass; k < N; k += 8) {
          const dx = dirs[k * 3], dy = dirs[k * 3 + 1], dz = dirs[k * 3 + 2], at = i * N + k, d = trace(x, y, z, dx, dy, dz, S.reach, false);
          seen++;
          if (d < 0) { vert[at] = -1; continue; }
          const a = tris[found.face * 3], b = tris[found.face * 3 + 1], c = tris[found.face * 3 + 2];
          if (S.nor[a * 3] * dx + S.nor[a * 3 + 1] * dy + S.nor[a * 3 + 2] * dz > 0.02) { vert[at] = -1; back++; continue; }
          // 当たった所にいちばん近い頂点で代表する
          const f = S.offsets[found.cell], hx = x + dx * d - f[0], hy = y + dy * d - f[1], hz = z + dz * d - f[2];
          let bv = a, bd = 1e9;
          for (const q of [a, b, c]) { const r = (S.pos[q * 3] - hx) ** 2 + (S.pos[q * 3 + 1] - hy) ** 2 + (S.pos[q * 3 + 2] - hz) ** 2; if (r < bd) { bd = r; bv = q; } }
          vert[at] = bv; cell[at] = found.cell;
        }
        if (back > seen * 0.22) inside = true;
      }
      ok[i] = inside ? 0 : 1;
    }
    hits.set(from, { vert, cell, ok });
    postMessage({ from, out: ok });
  } else if (m.job === 'sum') {
    const h = hits.get(from)!, n = to - from, N = S.rays, nc = S.offsets.length, out = new Float32Array(n * 36);
    for (let i = 0; i < n; i++) {
      if (!h.ok[i]) continue;
      const slots = S.passage[from + i] ? S.slots.pass : S.slots.room, o = i * 36;
      for (let k = 0; k < N; k++) {
        const v = h.vert[i * N + k]; if (v < 0) continue;
        const c = h.cell[i * N + k], dx = dirs[k * 3], dy = dirs[k * 3 + 1], dz = dirs[k * 3 + 2];
        for (let s = 0; s < 6; s++) {
          const r = S.rel[slots[s] * nc + c]; if (r < 0) continue;
          let R: number, G: number, B: number, a = v * REL * 3 + (r === 0 ? 0 : (r + 1) * 3);
          if (s < 2) { // 自室のランプは、1 灯ずつ
            if (r === 0) { a += s * 3; R = light[a]; G = light[a + 1]; B = light[a + 2]; } else { R = light[a] * 0.5; G = light[a + 1] * 0.5; B = light[a + 2] * 0.5; }
          } else if (r === 0) { R = light[a] + light[a + 3]; G = light[a + 1] + light[a + 4]; B = light[a + 2] + light[a + 5]; } else { R = light[a]; G = light[a + 1]; B = light[a + 2]; }
          const y = 0.2126 * R + 0.7152 * G + 0.0722 * B, q = o + s * 6;
          out[q] += R; out[q + 1] += G; out[q + 2] += B; out[q + 3] += y * dx; out[q + 4] += y * dy; out[q + 5] += y * dz;
        }
      }
      for (let k = 0; k < 36; k++) out[o + k] /= N;
    }
    (postMessage as (m: unknown, t: Transferable[]) => void)({ from, out }, [out.buffer]);
  }
};
