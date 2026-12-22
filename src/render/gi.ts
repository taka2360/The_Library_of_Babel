import * as THREE from 'three';
import { A, D, H, P, lampPositions } from '../world/layout';
import { M } from '../world/geo';
import { cacheGet, cachePut, fingerprint } from './bake';
import { REL, type GiSetup } from './gi.worker';

// 跳ね返った光。壁・床・天井・本に当たって何度も跳ね返り、部屋を満たす光を、起動時に経路追跡で求めておく。
// 光の届き方は灯りの色や明るさに比例するので、「どの灯りから、どれだけ届くか」を格子点ごとに分けて持っておけば、
// 室ごとに違う灯りの色にも、揺らぐ灯りにも、そのまま追いつく。全室が同じ造りなので、1 室ぶんで足りる。

/** 格子: 閲覧室＋ホール＋横通路（横通路の奥の半分は、使っていない所へ折り返して入れる） */
const STEP = 0.2, X0 = -4.0, Y0 = -0.1, Z0 = -4.6, NX = 61, NY = 17, NZ = 47;
/** 光の届け元の枠: 自室のランプ 0・1、+X の室、−X の室（横通路では +Z の室）、上の階、下の階 */
const SLOTS = 6, BLOCKS = SLOTS * 2;
const POWER = 1.25;

export const GI_GLSL = /* glsl */ `
uniform highp sampler3D uGI;
uniform float uGIPower;
vec3 giL0; vec3 giL1; // 直前の gather の結果: まわりの平均の明るさと、明るい向き
vec3 giCoord(vec3 p) {
  if (p.x > ${(A + 2).toFixed(2)} && p.z > ${(D / 2).toFixed(3)}) p.z -= ${D.toFixed(3)};
  return vec3((p.x - ${(X0 - STEP / 2).toFixed(4)}) / ${(STEP * NX).toFixed(4)}, clamp((p.y - ${Y0.toFixed(3)}) / ${STEP.toFixed(3)}, 0.0, ${(NY - 1).toFixed(1)}) + 0.5, (p.z - ${(Z0 - STEP / 2).toFixed(4)}) / ${(STEP * NZ).toFixed(4)});
}
vec3 giTap(vec3 q, int k) { return textureLod(uGI, vec3(q.x, (q.y + float(k) * ${NY}.0) / ${(NY * BLOCKS).toFixed(1)}, q.z), 0.0).rgb; }
// 室 c の中の位置 p に届く、跳ね返った光を集める。full = 上下の階と、明るい向きまで
void giGather(ivec3 c, int row, vec3 p, bool full) {
  vec3 q = giCoord(p);
  ivec3 side = p.x > ${(A + 2).toFixed(2)} && p.z > 1.95 ? ivec3(0, 0, 1) : ivec3(-1, 0, 0);
  giL0 = vec3(0.0); giL1 = vec3(0.0);
  for (int s = 0; s < 6; s++) {
    if (s > 3 && !full) break;
    int i = s < 2 ? row : cellIndex(c + (s == 2 ? ivec3(1, 0, 0) : s == 3 ? side : s == 4 ? ivec3(0, 1, 0) : ivec3(0, -1, 0)));
    vec3 e = s < 2 ? lightRow(i, s).rgb : 0.5 * (lightRow(i, 0).rgb + lightRow(i, 1).rgb);
    giL0 += e * giTap(q, s * 2);
    if (full) giL1 += dot(e, vec3(0.2126, 0.7152, 0.0722)) * giTap(q, s * 2 + 1);
  }
  giL0 *= uGIPower; giL1 *= uGIPower * 1.29; // 1.29 = 灯りの明るさの単位（0.775）をそろえる
}
// 向き n の面が受ける光（明るい向きを、鋭すぎない余弦の山で近似する）
vec3 giDiffuse(vec3 n) {
  float l0 = max(dot(giL0, vec3(0.2126, 0.7152, 0.0722)), 1e-6), l1 = length(giL1), r = min(l1 / l0, 0.98);
  float q = 0.5 + 0.5 * dot(giL1, n) / max(l1, 1e-6), p = 1.0 + 2.0 * r, a = (1.0 - r) / (1.0 + r);
  return giL0 * (a + (1.0 - a) * (p + 1.0) * pow(max(q, 1e-4), p));
}
// 向き r に見える、ぼんやりした明るさ
vec3 giRadiance(vec3 r) { float l0 = max(dot(giL0, vec3(0.2126, 0.7152, 0.0722)), 1e-6); return giL0 * max(1.0 + 2.4 * dot(giL1, r) / l0, 0.12); }
`;

const ALBEDO: Record<number, [number, number, number]> = {
  [M.PLASTER]: [0.32, 0.288, 0.242], [M.CEILING]: [0.255, 0.228, 0.190], [M.WOOD]: [0.118, 0.072, 0.045], [M.DARKWOOD]: [0.064, 0.041, 0.028], [M.BOOK]: [0.125, 0.082, 0.053],
  [M.BRASS]: [0.20, 0.142, 0.080], [M.FLOOR]: [0.150, 0.131, 0.109], [M.STONE]: [0.27, 0.243, 0.204], [M.MIRROR]: [0.3, 0.3, 0.28], [M.PLATE]: [0.2, 0.15, 0.08],
};

export async function bakeGI(geo: THREE.BufferGeometry, onProgress?: (f: number) => void, rays = 192): Promise<THREE.Data3DTexture> {
  const pos = geo.attributes.position.array as Float32Array, nor = geo.attributes.normal.array as Float32Array, mat = geo.attributes.aMat.array;
  const tex = (data: Uint16Array) => {
    const t = new THREE.Data3DTexture(data as Uint16Array<ArrayBuffer>, NX, NY * BLOCKS, NZ);
    t.format = THREE.RGBAFormat; t.type = THREE.HalfFloatType; t.minFilter = t.magFilter = THREE.LinearFilter; t.generateMipmaps = false; t.unpackAlignment = 4; t.needsUpdate = true;
    return t;
  };
  const key = `gi-v1-vol-${rays}-${fingerprint([pos, nor, Object.values(ALBEDO).flat()])}`, size = NX * NY * NZ * BLOCKS * 4;
  const cached = await cacheGet(key);
  if (cached && cached.byteLength === size * 2) { onProgress?.(1); return tex(new Uint16Array(cached.buffer.slice(cached.byteOffset, cached.byteOffset + cached.byteLength))); }

  // 頂点の数を減らさず、灯りと、光るだけの面を除く
  const src = geo.index!.array, index: number[] = [];
  for (let i = 0; i < src.length; i += 3) { const m = mat[src[i]]; if (m !== M.LAMP && m !== M.GLOW && m !== M.FLAME) index.push(src[i], src[i + 1], src[i + 2]); }
  const cells: number[][] = [[0, 0, 0], [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
  for (const c of [[1, 1, 0], [1, -1, 0], [-1, 1, 0], [-1, -1, 0], [1, 0, 1], [1, 0, -1], [-1, 0, 1], [-1, 0, -1], [0, 2, 0], [0, -2, 0], [2, 0, 0], [-2, 0, 0]]) cells.push(c);
  const n = cells.length, rel = new Int8Array(n * n).fill(-1);
  cells.forEach((a, i) => cells.forEach((b, j) => { rel[i * n + j] = cells.findIndex((c, k) => k < 7 && c[0] === a[0] - b[0] && c[1] === a[1] - b[1] && c[2] === a[2] - b[2]); }));

  const count = NX * NY * NZ, probes = new Float32Array(count * 3), passage = new Uint8Array(count), use = new Uint8Array(count);
  const id = (x: number, y: number, z: number) => x + NX * (y + NY * z);
  for (let z = 0; z < NZ; z++) for (let y = 0; y < NY; y++) for (let x = 0; x < NX; x++) {
    const i = id(x, y, z), px = X0 + x * STEP, pz = Z0 + z * STEP, back = px > A + 2 && pz < -1.95, wz = back ? pz + D : pz;
    probes.set([px, Y0 + y * STEP, wz], i * 3); passage[i] = px > A + 2 && wz > 1.95 ? 1 : 0;
    // 室の輪郭の外（隣との隙間）は、はじめから調べない
    const hex = Math.max(Math.abs(px), Math.abs(0.5 * px + 0.866 * pz), Math.abs(0.5 * px - 0.866 * pz));
    use[i] = hex < A + 0.1 || (px > A - 0.4 && Math.abs(pz) < 2) || (px < -A + 0.4 && Math.abs(pz) < 2) || passage[i] ? 1 : 0;
  }
  const setup: GiSetup = { pos, nor, index: new Uint32Array(index), offsets: cells.map(([r, z, q]) => [r * P, z * H, q * D]), rel, lamps: lampPositions(), power: POWER, slots: { room: [0, 0, 1, 2, 3, 4], pass: [0, 0, 1, 5, 3, 4] }, probes, passage, rays, reach: 15 };
  // 調べる格子点だけを詰めて渡す
  const list = Array.from({ length: count }, (_, i) => i).filter((i) => use[i]), m = list.length;
  setup.probes = new Float32Array(m * 3); setup.passage = new Uint8Array(m);
  list.forEach((i, k) => { setup.probes.set(probes.subarray(i * 3, i * 3 + 3), k * 3); setup.passage[k] = passage[i]; });

  const crew = Array.from({ length: Math.max(1, Math.min(12, (navigator.hardwareConcurrency || 4) - 1)) }, () => new Worker(new URL('./gi.worker.ts', import.meta.url), { type: 'module' }));
  crew.forEach((w) => w.postMessage({ setup }));
  const whose = new Map<number, Worker>();
  /** 仕事を分けて配る。sum は、gather をした者に返す */
  const run = <T extends Uint8Array | Float32Array>(job: string, total: number, chunk: number, take: (from: number, out: T) => void, tick?: (f: number) => void) => new Promise<void>((res, rej) => {
    const todo: number[] = []; for (let i = 0; i < total; i += chunk) todo.push(i);
    let left = todo.length, done = 0;
    const give = (w: Worker) => { const from = todo.shift(); if (from !== undefined) { whose.set(from, w); w.postMessage({ job, from, to: Math.min(total, from + chunk) }); } };
    for (const w of crew) {
      w.onerror = (e) => rej(new Error(e.message));
      w.onmessage = (e: MessageEvent<{ from: number; out: T }>) => { take(e.data.from, e.data.out); left--; tick?.(++done / Math.ceil(total / chunk)); if (!left) res(); else if (job !== 'sum') give(w); };
    }
    if (job === 'sum') { const jobs = todo.splice(0); for (const w of crew) { const mine = jobs.filter((f) => whose.get(f) === w); mine.forEach((from) => w.postMessage({ job, from, to: Math.min(total, from + chunk) })); } } else crew.forEach(give);
  });

  const nv = pos.length / 3, direct = new Float32Array(nv * REL), CH = 128;
  await run<Float32Array>('direct', nv, 1024, (from, out) => direct.set(out, from * REL), (f) => onProgress?.(f * 0.3));
  const ok = new Uint8Array(m);
  whose.clear();
  await run<Uint8Array>('gather', m, CH, (from, out) => ok.set(out, from), (f) => onProgress?.(0.3 + f * 0.6));

  // 隣り合う格子点どうしのつながり（埋まった点は、まわりの空いた点で埋める）
  const valid = new Uint8Array(count); list.forEach((i, k) => { valid[i] = ok[k]; });
  const vol = new Float32Array(count * 36), light = new Float32Array(nv * REL * 3), res = new Float32Array(m * 36);
  const fill = () => {
    const have = valid.slice();
    for (let pass = 0; pass < 4; pass++) {
      const next: [number, Float32Array][] = [];
      for (let z = 0; z < NZ; z++) for (let y = 0; y < NY; y++) for (let x = 0; x < NX; x++) {
        const i = id(x, y, z); if (have[i]) continue;
        const sum = new Float32Array(36); let w = 0;
        for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) {
          const X = x + a, Y = y + b, Z = z + c; if (X < 0 || Y < 0 || Z < 0 || X >= NX || Y >= NY || Z >= NZ) continue;
          const j = id(X, Y, Z); if (!have[j]) continue;
          const k = 1 / (a * a + b * b + c * c); w += k; for (let q = 0; q < 36; q++) sum[q] += vol[j * 36 + q] * k;
        }
        if (w) { for (let q = 0; q < 36; q++) sum[q] /= w; next.push([i, sum]); }
      }
      for (const [i, s] of next) { vol.set(s, i * 36); have[i] = 1; }
    }
  };
  /** 頂点に届く跳ね返り。枠（光の届け元）を、直接光の表の列へ読みかえて足す */
  const relOf = { room: [0, 1, 2, 3, 4, 5], pass: [0, 1, 2, 6, 4, 5] }, E = new Float32Array(36);
  const bounce = (v: number, out: Float32Array) => {
    const nx = nor[v * 3], ny = nor[v * 3 + 1], nz = nor[v * 3 + 2]; let px = pos[v * 3] + nx * 0.1, pz = pos[v * 3 + 2] + nz * 0.1; const py = pos[v * 3 + 1] + ny * 0.1, pass = px > A + 2 && pz > 1.95;
    if (px > A + 2 && pz > D / 2) pz -= D;
    const fx = Math.min(NX - 1.001, Math.max(0, (px - X0) / STEP)), fy = Math.min(NY - 1.001, Math.max(0, (py - Y0) / STEP)), fz = Math.min(NZ - 1.001, Math.max(0, (pz - Z0) / STEP)), x = Math.floor(fx), y = Math.floor(fy), z = Math.floor(fz), a = fx - x, b = fy - y, c = fz - z;
    E.fill(0);
    for (let k = 0; k < 8; k++) { const w = (k & 1 ? a : 1 - a) * (k & 2 ? b : 1 - b) * (k & 4 ? c : 1 - c), j = id(x + (k & 1), y + ((k >> 1) & 1), z + (k >> 2)) * 36; for (let q = 0; q < 36; q++) E[q] += vol[j + q] * w; }
    out.fill(0);
    for (let s = 0; s < 6; s++) {
      const o = s * 6, l0 = Math.max(1e-7, 0.2126 * E[o] + 0.7152 * E[o + 1] + 0.0722 * E[o + 2]), k = Math.max(0.1, 1 + (2 * (E[o + 3] * nx + E[o + 4] * ny + E[o + 5] * nz)) / l0), r = (pass ? relOf.pass : relOf.room)[s] * 3;
      out[r] += E[o] * k; out[r + 1] += E[o + 1] * k; out[r + 2] += E[o + 2] * k;
    }
  };
  const ind = new Float32Array(REL * 3), BOUNCES = 4;
  for (let b = 0; b < BOUNCES; b++) {
    for (let v = 0; v < nv; v++) {
      const al = ALBEDO[mat[v]] ?? [0, 0, 0];
      if (b) bounce(v, ind);
      for (let r = 0; r < REL; r++) for (let c = 0; c < 3; c++) light[(v * REL + r) * 3 + c] = al[c] * (direct[v * REL + r] + (b ? ind[r * 3 + c] : 0));
    }
    // 明るさの表は大きいので、それぞれの者に 1 回だけ渡す
    for (const w of crew) w.postMessage({ share: light });
    await run<Float32Array>('sum', m, CH, (from, out) => res.set(out, from * 36));
    list.forEach((i, k) => { if (ok[k]) vol.set(res.subarray(k * 36, k * 36 + 36), i * 36); });
    fill();
    onProgress?.(0.9 + (0.1 * (b + 1)) / BOUNCES);
  }
  crew.forEach((w) => w.terminate());

  const half = new Uint16Array(size), F = THREE.DataUtils.toHalfFloat;
  for (let z = 0; z < NZ; z++) for (let y = 0; y < NY; y++) for (let x = 0; x < NX; x++) {
    const i = id(x, y, z) * 36;
    for (let s = 0; s < SLOTS; s++) for (let q = 0; q < 2; q++) {
      const o = (x + NX * (y + NY * (s * 2 + q) + NY * BLOCKS * z)) * 4, a = i + s * 6 + q * 3;
      half[o] = F(vol[a]); half[o + 1] = F(vol[a + 1]); half[o + 2] = F(vol[a + 2]); half[o + 3] = F(1);
    }
  }
  cachePut(key, 'gi-v1-vol', new Uint8Array(half.buffer));
  return tex(half);
}
