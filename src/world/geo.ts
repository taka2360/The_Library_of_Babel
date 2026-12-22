import * as THREE from 'three';

// 材質 ID（シェーダー側と一致させる）
export const M = {
  PLASTER: 0,
  WOOD: 1,
  BOOK: 2,
  BRASS: 3,
  LAMP: 4,
  FLOOR: 5,
  MIRROR: 6,
  CEILING: 7,
  DARKWOOD: 8,
  BOOKWALL: 9,
  STONE: 10,
  PLATE: 11,
  GLOW: 12,
  /** つやのない面・つやのある面・炎。色は頂点の aBook（線形 RGB）で渡すので、小物を足すときに材質を増やさなくてよい */
  MATTE: 13,
  GLOSS: 14,
  FLAME: 15,
  /** 布・金属（銀や鉄。色は反射の色）・蝋・革。色は MATTE と同じく aBook で渡す */
  CLOTH: 16,
  METAL: 17,
  WAX: 18,
  HIDE: 19,
} as const;
const GRAINED = (m: number) => m === M.WOOD || m === M.DARKWOOD;

/** 室ごとに様子の変わる、建物の部品の印（頂点シェーダーが aVar で見分ける） */
export const PART_OF = { BED_LEAF: 1, WC_LEAF: 2, BED_ROOM: 3, WC_ROOM: 4, STEP: 5, SHELF_BOOK: 6, BED_LIGHT: 7, WC_LIGHT: 8 } as const;
/** group = PART_OF、choice = その中の番号（段の番号など、0..15） */
export const variant = (group: number, choice = 0) => group * 16 + choice;

/** 小物の表（props.ts と libraryMaterial.ts の uProps）の幅と高さ。小物 1 つに 4 画素を使う */
export const PROP_COLS = 256, PROP_ROWS = 80;

type V3 = THREE.Vector3;
const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

export interface QuadOpt {
  nu?: number;
  nv?: number;
  uv?: [number, number, number, number]; // u0 v0 u1 v1。省略時はメートル単位
  book?: [number, number, number];
  /** u と v を入れ替える（木目を長いほうへ通す） */
  turn?: boolean;
}

/** 頂点属性を手で積み上げる非インデックスのジオメトリビルダー */
export class Geo {
  pos: number[] = [];
  nor: number[] = [];
  uvs: number[] = [];
  mat: number[] = [];
  book: number[] = [];
  vars: number[] = [];
  /** 0 = 常に同じ姿。ほかは variant() の印: 室の状態によって、消えたり動いたりする */
  curVar = 0;
  /** aBook の既定値。MATTE・GLOSS・FLAME では色 */
  curBook: [number, number, number] = [0, 0, 0];
  /** ランプの影を落とさない部品か（ランプ自身の金具と、影をシェーダーで計算する手すり） */
  noShadow = false;
  private quiet: number[] = [];
  private boards = 0;
  /** 板ごとに木目をずらす量。同じ木目の板が並ばないように */
  shift(): [number, number] { const k = ++this.boards; return [(k * 0.6180339) % 1 * 7, (k * 0.7548776) % 1 * 7]; }

  private vert(p: V3, n: V3, u: number, w: number, m: number, b?: [number, number, number]) {
    this.pos.push(p.x, p.y, p.z);
    this.nor.push(n.x, n.y, n.z);
    this.uvs.push(u, w);
    this.mat.push(m);
    this.vars.push(this.curVar);
    this.quiet.push(this.noShadow ? 1 : 0);
    if (b) this.book.push(b[0], b[1], b[2]);
    else this.book.push(...this.curBook);
  }

  tri(a: V3, b: V3, c: V3, n: V3, ua: [number, number], ub: [number, number], uc: [number, number], m: number, bk?: [number, number, number]) {
    // 法線と巻き方向を揃える
    const e1 = b.clone().sub(a), e2 = c.clone().sub(a);
    const cn = e1.cross(e2);
    if (cn.lengthSq() < 1e-16) return; // つぶれた三角形
    if (cn.dot(n) < 0) { [b, c] = [c, b]; [ub, uc] = [uc, ub]; }
    this.vert(a, n, ua[0], ua[1], m, bk);
    this.vert(b, n, ub[0], ub[1], m, bk);
    this.vert(c, n, uc[0], uc[1], m, bk);
  }

  /** 頂点ごとに法線を決める三角形（管や曲面用） */
  triN(p: [V3, V3, V3], n: [V3, V3, V3], u: [[number, number], [number, number], [number, number]], m: number, bk?: [number, number, number]) {
    const c = p[1].clone().sub(p[0]).cross(p[2].clone().sub(p[0]));
    if (c.lengthSq() < 1e-16) return;
    const o = c.dot(n[0]) + c.dot(n[1]) + c.dot(n[2]) < 0 ? [0, 2, 1] : [0, 1, 2];
    for (const i of o) this.vert(p[i], n[i], u[i][0], u[i][1], m, bk);
  }

  /** p0→p1 が u、p0→p3 が v。双一次で nu×nv に分割（ベイク AO の解像度用） */
  quad(p0: V3, p1: V3, p2: V3, p3: V3, n: V3, m: number, o: QuadOpt = {}) {
    const nu = o.nu ?? 1, nv = o.nv ?? 1;
    const lu = p0.distanceTo(p1), lv = p0.distanceTo(p3);
    const [u0, v0, u1, v1] = o.uv ?? [0, 0, lu, lv];
    const P = (s: number, t: number) => {
      const a = p0.clone().lerp(p1, s), b = p3.clone().lerp(p2, s);
      return a.lerp(b, t);
    };
    for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) {
      const s0 = i / nu, s1 = (i + 1) / nu, t0 = j / nv, t1 = (j + 1) / nv;
      const q00 = P(s0, t0), q10 = P(s1, t0), q11 = P(s1, t1), q01 = P(s0, t1);
      const U = (s: number) => u0 + (u1 - u0) * s, W = (t: number) => v0 + (v1 - v0) * t;
      const T = (s: number, t: number): [number, number] => (o.turn ? [W(t), U(s)] : [U(s), W(t)]);
      this.tri(q00, q10, q11, n, T(s0, t0), T(s1, t0), T(s1, t1), m, o.book);
      this.tri(q00, q11, q01, n, T(s0, t0), T(s1, t1), T(s0, t1), m, o.book);
    }
  }

  /** 行列 mtx（正規直交基底＋平行移動）で置いた直方体。fine>0 なら面をその長さで分割 */
  box(mtx: THREE.Matrix4, sx: number, sy: number, sz: number, m: number,
      o: { fine?: number; book?: (face: number) => [number, number, number]; skip?: string; spineUV?: boolean } = {}) {
    const hx = sx / 2, hy = sy / 2, hz = sz / 2;
    const rot = new THREE.Matrix3().setFromMatrix4(mtx);
    const T = (x: number, y: number, z: number) => v(x, y, z).applyMatrix4(mtx);
    const N = (x: number, y: number, z: number) => v(x, y, z).applyMatrix3(rot).normalize();
    const seg = (len: number) => (o.fine ? Math.max(1, Math.ceil(len / o.fine)) : 1);
    const skip = o.skip ?? '';
    // face kind: 0=-z(背) 1=+z(背表紙/正面) 2=±y 3=±x
    const faces: [string, V3, V3, V3, V3, V3, number, number, number][] = [
      ['+z', T(-hx, -hy, hz), T(hx, -hy, hz), T(hx, hy, hz), T(-hx, hy, hz), N(0, 0, 1), 1, sx, sy],
      ['-z', T(hx, -hy, -hz), T(-hx, -hy, -hz), T(-hx, hy, -hz), T(hx, hy, -hz), N(0, 0, -1), 0, sx, sy],
      ['+x', T(hx, -hy, hz), T(hx, -hy, -hz), T(hx, hy, -hz), T(hx, hy, hz), N(1, 0, 0), 3, sz, sy],
      ['-x', T(-hx, -hy, -hz), T(-hx, -hy, hz), T(-hx, hy, hz), T(-hx, hy, -hz), N(-1, 0, 0), 3, sz, sy],
      ['+y', T(-hx, hy, hz), T(hx, hy, hz), T(hx, hy, -hz), T(-hx, hy, -hz), N(0, 1, 0), 2, sx, sz],
      ['-y', T(-hx, -hy, -hz), T(hx, -hy, -hz), T(hx, -hy, hz), T(-hx, -hy, hz), N(0, -1, 0), 2, sx, sz],
    ];
    const [ou, ow] = GRAINED(m) ? this.shift() : [0, 0];
    for (const [name, a, b, c, d, n, kind, lu, lv] of faces) {
      if (skip.includes(name)) continue;
      const opt: QuadOpt = { nu: seg(lu), nv: seg(lv), uv: [ou, ow, ou + lu, ow + lv], turn: GRAINED(m) && lu > lv };
      if (o.book) opt.book = o.book(kind);
      if (o.spineUV && kind === 1) opt.uv = [0, 0, 1, 1];
      this.quad(a, b, c, d, n, m, opt);
    }
  }

  /** XZ 平面上の多角形（凸、反時計回り/時計回りどちらでも）を y0..y1 に押し出す */
  prism(poly: [number, number][], y0: number, y1: number, m: number, o: { caps?: boolean; sides?: boolean; nv?: number } = {}) {
    const caps = o.caps ?? true, sides = o.sides ?? true;
    const n = poly.length;
    // 重心
    let cx = 0, cz = 0;
    for (const [x, z] of poly) { cx += x; cz += z; }
    cx /= n; cz /= n;
    if (sides) for (let i = 0; i < n; i++) {
      const [ax, az] = poly[i], [bx, bz] = poly[(i + 1) % n];
      let nx = bz - az, nz = -(bx - ax);
      const l = Math.hypot(nx, nz) || 1; nx /= l; nz /= l;
      // 外向きにする
      if (nx * ((ax + bx) / 2 - cx) + nz * ((az + bz) / 2 - cz) < 0) { nx = -nx; nz = -nz; }
      this.quad(v(ax, y0, az), v(bx, y0, bz), v(bx, y1, bz), v(ax, y1, az), v(nx, 0, nz), m, { nv: o.nv ?? 1 });
    }
    if (caps) for (let i = 0; i < n; i++) {
      const [ax, az] = poly[i], [bx, bz] = poly[(i + 1) % n];
      this.tri(v(cx, y1, cz), v(ax, y1, az), v(bx, y1, bz), v(0, 1, 0), [cx, cz], [ax, az], [bx, bz], m);
      this.tri(v(cx, y0, cz), v(bx, y0, bz), v(ax, y0, az), v(0, -1, 0), [cx, cz], [bx, bz], [ax, az], m);
    }
  }

  cylinder(cx: number, cz: number, y0: number, y1: number, r: number, segs: number, m: number, caps = true) {
    const poly: [number, number][] = [];
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      poly.push([cx + Math.cos(a) * r, cz + Math.sin(a) * r]);
    }
    // 側面は滑らかな法線で
    for (let i = 0; i < segs; i++) {
      const a0 = (i / segs) * Math.PI * 2, a1 = ((i + 1) / segs) * Math.PI * 2;
      const p0 = v(cx + Math.cos(a0) * r, y0, cz + Math.sin(a0) * r);
      const p1 = v(cx + Math.cos(a1) * r, y0, cz + Math.sin(a1) * r);
      const am = (a0 + a1) / 2;
      this.quad(p0, p1, v(p1.x, y1, p1.z), v(p0.x, y1, p0.z), v(Math.cos(am), 0, Math.sin(am)), m);
    }
    if (caps) this.prism(poly, y0, y1, m, { sides: false });
  }

  /** 中心まわりに角度 steps・同心 rings で内側境界と外側境界の間を埋める（床・天井用） */
  radialFill(inner: (t: number) => [number, number], outer: (t: number) => [number, number],
             steps: number, rings: number, y: number, up: boolean, m: number) {
    const n = v(0, up ? 1 : -1, 0);
    const pt = (i: number, j: number) => {
      const t = (i / steps) * Math.PI * 2;
      const [ax, az] = inner(t), [bx, bz] = outer(t);
      const s = j / rings;
      return v(ax + (bx - ax) * s, y, az + (bz - az) * s);
    };
    for (let i = 0; i < steps; i++) for (let j = 0; j < rings; j++) {
      const a = pt(i, j), b = pt(i + 1, j), c = pt(i + 1, j + 1), d = pt(i, j + 1);
      this.tri(a, b, c, n, [a.x, a.z], [b.x, b.z], [c.x, c.z], m);
      this.tri(a, c, d, n, [a.x, a.z], [c.x, c.z], [d.x, d.z], m);
    }
  }

  get count() { return this.pos.length / 3; }

  /** 法線をなめらかにする: from 番目以降の頂点のうち、同じ位置にあって面の向きの差が deg 度以内のものを、面積の重みで平均する */
  soften(from: number, deg: number) {
    const P = this.pos, N = this.nor, n = this.count, cos = Math.cos((deg * Math.PI) / 180), Q = 20000;
    const fn = new Float64Array((n - from) * 3), ar = new Float64Array(n - from), at = new Map<number, number[]>();
    for (let i = from; i < n; i += 3) {
      const a = i * 3, ux = P[a + 3] - P[a], uy = P[a + 4] - P[a + 1], uz = P[a + 5] - P[a + 2], wx = P[a + 6] - P[a], wy = P[a + 7] - P[a + 1], wz = P[a + 8] - P[a + 2];
      const x = uy * wz - uz * wy, y = uz * wx - ux * wz, z = ux * wy - uy * wx, l = Math.hypot(x, y, z) || 1;
      for (let k = 0; k < 3; k++) {
        const j = i + k, o = (j - from) * 3, b = j * 3;
        fn[o] = x / l; fn[o + 1] = y / l; fn[o + 2] = z / l; ar[j - from] = l;
        const h = Math.imul(Math.round(P[b] * Q), 73856093) ^ Math.imul(Math.round(P[b + 1] * Q), 19349663) ^ Math.imul(Math.round(P[b + 2] * Q), 83492791);
        const e = at.get(h); if (e) e.push(j); else at.set(h, [j]);
      }
    }
    for (const e of at.values()) for (const i of e) {
      const o = (i - from) * 3, p = i * 3; let x = 0, y = 0, z = 0;
      for (const j of e) {
        const q = (j - from) * 3, r = j * 3;
        if (Math.abs(P[p] - P[r]) + Math.abs(P[p + 1] - P[r + 1]) + Math.abs(P[p + 2] - P[r + 2]) > 1.5e-4) continue;
        if (fn[o] * fn[q] + fn[o + 1] * fn[q + 1] + fn[o + 2] * fn[q + 2] < cos) continue;
        const w = ar[j - from]; x += fn[q] * w; y += fn[q + 1] * w; z += fn[q + 2] * w;
      }
      const l = Math.hypot(x, y, z); if (l < 1e-12) continue;
      N[p] = x / l; N[p + 1] = y / l; N[p + 2] = z / l;
    }
  }

  /** 同じ頂点をまとめて、索引つきの形状にする（頂点の計算と、光の焼き付けが何分の一かになる） */
  build(): THREE.BufferGeometry {
    const n = this.count, S = 13, src = new Float32Array(n * S);
    for (let i = 0; i < n; i++) {
      const o = i * S, a = i * 3;
      for (let k = 0; k < 3; k++) { src[o + k] = this.pos[a + k]; src[o + 3 + k] = Math.round(this.nor[a + k] * 4096) / 4096; src[o + 9 + k] = this.book[a + k]; }
      src[o + 6] = this.uvs[i * 2]; src[o + 7] = this.uvs[i * 2 + 1]; src[o + 8] = this.mat[i]; src[o + 12] = this.vars[i];
    }
    const bits = new Uint32Array(src.buffer), size = 1 << Math.ceil(Math.log2(Math.max(16, n * 2))), table = new Int32Array(size).fill(-1);
    const index = new Uint32Array(n), keep: number[] = [];
    for (let i = 0; i < n; i++) {
      const o = i * S; let h = 0x811c9dc5;
      for (let k = 0; k < S; k++) { h = Math.imul(h ^ bits[o + k], 0x01000193); h ^= h >>> 15; }
      let s = (h >>> 0) & (size - 1);
      for (; ; s = (s + 1) & (size - 1)) {
        const j = table[s];
        if (j < 0) { table[s] = keep.length; index[i] = keep.length; keep.push(i); break; }
        const q = keep[j] * S; let same = true;
        for (let k = 0; k < S && same; k++) same = bits[q + k] === bits[o + k];
        if (same) { index[i] = j; break; }
      }
    }
    const pick = (at: number, w: number) => {
      const a = new Float32Array(keep.length * w);
      keep.forEach((i, j) => { for (let k = 0; k < w; k++) a[j * w + k] = src[i * S + at + k]; });
      return new THREE.BufferAttribute(a, w);
    };
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', pick(0, 3)); g.setAttribute('normal', pick(3, 3)); g.setAttribute('uv', pick(6, 2));
    g.setAttribute('aMat', pick(8, 1)); g.setAttribute('aBook', pick(9, 3)); g.setAttribute('aVar', pick(12, 1));
    // 焼き付けた光: 隅の暗さと、室の 2 つのランプがそれぞれ見えている割合（bake.ts）
    g.setAttribute('aAO', new THREE.BufferAttribute(new Uint8Array(keep.length * 4).fill(255), 4, true));
    g.setIndex(new THREE.BufferAttribute(index, 1));
    g.userData.quiet = Uint8Array.from(keep, (i) => this.quiet[i]);
    return g;
  }
}

/** 楕円体 */
export function sphereInto(g: Geo, cx: number, cy: number, cz: number, rx: number, ry: number, rz: number, m: number, ws = 12, hs = 8) {
  for (let j = 0; j < hs; j++) for (let i = 0; i < ws; i++) {
    const P = (ii: number, jj: number) => {
      const th = (ii / ws) * Math.PI * 2, ph = (jj / hs) * Math.PI;
      const n = v(Math.sin(ph) * Math.cos(th), Math.cos(ph), Math.sin(ph) * Math.sin(th));
      return { p: v(cx + n.x * rx, cy + n.y * ry, cz + n.z * rz), n: v(n.x / rx, n.y / ry, n.z / rz).normalize() };
    };
    const a = P(i, j), b = P(i + 1, j), c = P(i + 1, j + 1), d = P(i, j + 1);
    const n = a.n.clone().add(b.n).add(c.n).add(d.n).normalize();
    if (j > 0) g.tri(a.p, b.p, c.p, n, [0, 0], [1, 0], [1, 1], m);
    if (j < hs - 1) g.tri(a.p, c.p, d.p, n, [0, 0], [1, 1], [0, 1], m);
  }
}

/** 2 点間を結ぶ細い角材 */
export function beam(g: Geo, a: V3, b: V3, w: number, h: number, m: number) {
  const dir = b.clone().sub(a);
  const len = dir.length();
  dir.normalize();
  const up = Math.abs(dir.y) > 0.95 ? v(1, 0, 0) : v(0, 1, 0);
  const side = up.clone().cross(dir).normalize();
  const up2 = dir.clone().cross(side).normalize();
  const mtx = new THREE.Matrix4().makeBasis(side, up2, dir);
  mtx.setPosition(a.clone().add(b).multiplyScalar(0.5));
  g.box(mtx, w, h, len, m);
}

/** 回転体: profile = [半径, 高さ] の列（下から上へ、または外形に沿って）。面はなめらかにつながる */
export function lathe(g: Geo, profile: [number, number][], segs: number, m: number, cx = 0, cz = 0) {
  for (let k = 0; k + 1 < profile.length; k++) {
    const [r0, y0] = profile[k], [r1, y1] = profile[k + 1];
    const l = Math.hypot(r1 - r0, y1 - y0) || 1, nr = (y1 - y0) / l, ny = -(r1 - r0) / l;
    for (let i = 0; i < segs; i++) {
      const a0 = (i / segs) * Math.PI * 2, a1 = ((i + 1) / segs) * Math.PI * 2, am = (a0 + a1) / 2;
      const p = (r: number, y: number, a: number) => v(cx + Math.cos(a) * r, y, cz + Math.sin(a) * r);
      const n = v(Math.cos(am) * nr, ny, Math.sin(am) * nr);
      if (r0 > 1e-6) g.tri(p(r0, y0, a0), p(r0, y0, a1), p(r1, y1, a1), n, [0, 0], [1, 0], [1, 1], m);
      if (r1 > 1e-6) g.tri(p(r0, y0, a0), p(r1, y1, a1), p(r1, y1, a0), n, [0, 0], [1, 1], [0, 1], m);
    }
  }
}

/** 壁の局所座標系: x = 壁に沿う, y = 上, z = 室内側。原点は壁面の中央・床 */
export function wallFrame(phi: number, apothem: number): THREE.Matrix4 {
  const n = v(Math.cos(phi), 0, Math.sin(phi));
  const t = v(-Math.sin(phi), 0, Math.cos(phi));
  const inward = n.clone().negate();
  const m = new THREE.Matrix4().makeBasis(t, v(0, 1, 0), inward);
  m.setPosition(n.multiplyScalar(apothem));
  return m;
}

/** 局所座標の行列に、さらに局所平行移動・回転を合成するヘルパー */
export function local(frame: THREE.Matrix4, x: number, y: number, z: number, rotZ = 0, rotY = 0): THREE.Matrix4 {
  const m = frame.clone().multiply(new THREE.Matrix4().makeTranslation(x, y, z));
  if (rotY) m.multiply(new THREE.Matrix4().makeRotationY(rotY));
  if (rotZ) m.multiply(new THREE.Matrix4().makeRotationZ(rotZ));
  return m;
}

export const at = (x: number, y: number, z: number) => new THREE.Matrix4().makeTranslation(x, y, z);

/** 六角形の境界上、角度 t 方向の点（平らな辺が ±X を向く） */
export function hexPoint(apothem: number, t: number): [number, number] {
  let mx = 0;
  for (let i = 0; i < 6; i++) mx = Math.max(mx, Math.cos(t - (i * Math.PI) / 3));
  const r = apothem / mx;
  return [Math.cos(t) * r, Math.sin(t) * r];
}

export function hexPoly(apothem: number, cx = 0, cz = 0): [number, number][] {
  const r = apothem / Math.cos(Math.PI / 6);
  const out: [number, number][] = [];
  for (let i = 0; i < 6; i++) {
    const a = Math.PI / 6 + (i * Math.PI) / 3;
    out.push([cx + Math.cos(a) * r, cz + Math.sin(a) * r]);
  }
  return out;
}
