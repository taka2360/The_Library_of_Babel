import * as THREE from 'three';
import {
  A, P, D, H, HALL_HW, PASS, PASS_DOOR, RAIL_H, SHAFT_A, SHELF_DEPTH, SHELF_INNER_W,
  STAIR_ENTRY, STAIR_POST, STAIR_R, STAIR_STEPS, STAIR_X, STAIR_Z, lampPositions,
} from '../../world/layout';
import { lerp, mod, smooth } from '../../util/math';
import { cutFrag, floorFrag, lampFrag, lampVert, lineFrag, lineVert, plateVert, sideFrag, sideVert, tubeFrag, tubeVert, wallFrag, wallVert } from './core.glsl';

// 第Ⅰ・Ⅱ層: 果てのない図書館から切り出した、階段状の六角の塔。
//
// 頂上がいまいる階で、外の段ほど下の階にある。どの段も床から uCut の高さで水平に切ってあり、上からは平面図、横からは断面が見える。
// 引くにつれて切り出す範囲は広がり、画面の上での塔の形は変わらない。変わるのは、その中の室の細かさだけ。
//
// 描く順は、いちばん下の段から上へ。上の段はいつも手前にあるので、重ね塗りだけで正しく隠れ、縁の線もなめらかになる。
// 段の中では 縦穴 → 床 → 壁 → 線 → 切断面 → 側面 の順で、壁と線だけが奥行きを調べ合う。

/** 段の数と、頂上の段の、中心から辺まで（m）の下限。両隣の室がちょうど入る */
const TIERS = 4, PATCH = P + A + 0.2;
export const CUT = 1.8;
/** 段の縁の、画面の上での位置（view unit）と、下限（m） */
const RADII: [number, number][] = [[0.27, PATCH], [0.40, PATCH + 9.4], [0.58, PATCH + 22], [1.25, PATCH + 75]];
/** 段の深さ（view unit）と、下限（階） */
const DEPTHS: [number, number][] = [[0, 0], [0.095, 2], [0.215, 5], [0.38, 9]];
const MAX_CELLS = 1500;

const RC = 2 / Math.sqrt(3);                                            // 中心から辺までを 1 としたときの、角まで
const corner = (k: number) => { const a = Math.PI / 6 + (k * Math.PI) / 3; return [Math.cos(a) * RC, Math.sin(a) * RC] as const; };
const hexDist = (x: number, z: number) => Math.max(Math.abs(x), Math.abs(x) * 0.5 + Math.abs(z) * (Math.sqrt(3) / 2));

type V2 = [number, number];
interface Wall { a: V2; b: V2; /** 空いている側へ向く */ n: V2; shelf: boolean }

/** 1 室ぶんの壁（室・東のホール・南の横通路） */
function wallsOf(): Wall[] {
  const w: Wall[] = [], half = A / Math.sqrt(3), sw = SHELF_INNER_W / 2 + 0.035;
  const add = (a: V2, b: V2, n: V2, shelf = false) => w.push({ a, b, n, shelf });
  for (const deg of [60, 120, 240, 300]) {
    const f = (deg * Math.PI) / 180, n: V2 = [Math.cos(f), Math.sin(f)], t: V2 = [-n[1], n[0]];
    const at = (u: number, d: number): V2 => [n[0] * d + t[0] * u, n[1] * d + t[1] * u], back: V2 = [-n[0], -n[1]];
    add(at(-half, A), at(-sw, A), back); add(at(sw, A), at(half, A), back);
    add(at(-sw, A - SHELF_DEPTH), at(sw, A - SHELF_DEPTH), back, true);
    add(at(-sw, A - SHELF_DEPTH), at(-sw, A), [-t[0], -t[1]]); add(at(sw, A - SHELF_DEPTH), at(sw, A), t);
  }
  for (const s of [-1, 1]) for (const e of [-1, 1]) add([s * A, e * HALL_HW], [s * A, e * half], [-s, 0]);
  for (const s of [-1, 1]) {
    add([A, s * HALL_HW], [PASS_DOOR.x0, s * HALL_HW], [0, -s]); add([PASS_DOOR.x1, s * HALL_HW], [P - A, s * HALL_HW], [0, -s]);
  }
  const z0 = HALL_HW, z1 = D - HALL_HW, j = 0.15;
  for (const [x, px, s] of [[PASS_DOOR.x0, PASS.x0, 1], [PASS_DOOR.x1, PASS.x1, -1]]) {
    add([x, z0], [x, z0 + j], [s, 0]); add([x, z1 - j], [x, z1], [s, 0]);
    add([px, z0 + j], [px, z1 - j], [s, 0]);
    add([px, z0 + j], [x, z0 + j], [0, 1]); add([px, z1 - j], [x, z1 - j], [0, -1]);
  }
  return w;
}

/** 線を積む。各線は、画面で太さをそろえる 1 枚の四角になる */
class Lines {
  a: number[] = []; b: number[] = []; e: number[] = []; ix: number[] = [];
  add(p: number[], q: number[], i: number) {
    const o = this.a.length / 3;
    for (const [end, side] of [[0, -1], [1, -1], [1, 1], [0, 1]]) { this.a.push(...p); this.b.push(...q); this.e.push(end, side, i); }
    this.ix.push(o, o + 1, o + 2, o, o + 2, o + 3);
  }
}

const PRE = { transparent: true, depthWrite: false, depthTest: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendEquation: THREE.AddEquation } as const;
type U = Record<string, THREE.IUniform>;

export interface CoreFrame {
  /** 注視点・現在地の、基準の室からの位置（m） */
  o: { x: number; y: number; z: number }; you: { x: number; y: number; z: number };
  /** 基準の室の番号と、現在いる室の、基準からの室数 */
  base: { r: number; floor: number; q: number }; here: { r: number; q: number };
  gaze: number; unit: number; unitPx: number; cellPx: number; dpr: number; res: THREE.Vector2; time: number; dt: number;
  /** 開いてからの秒数と、層全体の現れ方 */
  age: number; alpha: number; cam: THREE.PerspectiveCamera;
}

export class CoreLayer {
  group = new THREE.Group();
  /** 段ごとの、床の深さ（基準の階から何階下か）と半径（m）。注記に使う */
  readonly tiers = Array.from({ length: TIERS }, () => ({ k: 0, y: 0, r: PATCH }));
  private common: U = {
    uCut: { value: CUT }, uBlock: { value: new THREE.Vector3() }, uCtr: { value: new THREE.Vector2() }, uCam: { value: new THREE.Vector3() },
    uUnit: { value: 1 }, uCell: { value: 1 }, uLine: { value: 1.1 }, uTime: { value: 0 }, uFade: { value: 1 }, uDraw: { value: 1e5 },
    uHere: { value: new THREE.Vector2() }, uYou: { value: new THREE.Vector3() }, uGaze: { value: 0 },
    uRes: { value: new THREE.Vector2() }, uUnitPx: { value: 1000 }, uDpr: { value: 1 }, uFlat: { value: 0 },
  };
  private levels: {
    u: U; cells: THREE.InstancedBufferAttribute; geos: THREE.InstancedBufferGeometry[];
    tube: THREE.Mesh; sub: THREE.Mesh; floor: THREE.Mesh; wall: THREE.Mesh; frame: THREE.Mesh; fine: THREE.Mesh; cut: THREE.Mesh; side: THREE.Mesh; lamp: THREE.Points;
  }[] = [];
  private open = 0;            // 開く演出で、段がどこまで沈んだか

  constructor() {
    const walls = wallsOf();
    for (let i = TIERS - 1; i >= 0; i--) this.levels[i] = this.build(i, walls);
    this.group.visible = false;
  }

  private build(i: number, walls: Wall[]) {
    const own: U = { uY: { value: 0 }, uR: { value: PATCH }, uRi: { value: 0 }, uYb: { value: -10 } };
    const cells = new THREE.InstancedBufferAttribute(new Float32Array(MAX_CELLS * 4), 4);
    cells.setUsage(THREE.DynamicDrawUsage);
    const base = -100 + (TIERS - 1 - i) * 10, geos: THREE.InstancedBufferGeometry[] = [];
    const mat = (vertexShader: string, fragmentShader: string, extra: U = {}, o: THREE.ShaderMaterialParameters = {}) =>
      new THREE.ShaderMaterial({ vertexShader, fragmentShader, ...PRE, ...o, uniforms: { ...this.common, ...own, ...extra } });
    const put = <T extends THREE.Object3D>(m: T, order: number) => { m.frustumCulled = false; m.renderOrder = base + order; this.group.add(m); return m; };
    const inst = () => { const g = new THREE.InstancedBufferGeometry(); g.setAttribute('iCell', cells); g.instanceCount = 0; geos.push(g); return g; };
    const lineMesh = (l: Lines, order: number, wide: number, gain: number, depthTest = true) => {
      const g = inst();
      g.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(l.a.length), 3));
      g.setAttribute('aA', new THREE.Float32BufferAttribute(l.a, 3)); g.setAttribute('aB', new THREE.Float32BufferAttribute(l.b, 3));
      g.setAttribute('aE', new THREE.Float32BufferAttribute(l.e, 3)); g.setIndex(l.ix);
      return put(new THREE.Mesh(g, mat(lineVert, lineFrag, { uWide: { value: wide }, uGain: { value: gain } }, { depthTest, side: THREE.DoubleSide })), order);
    };

    // 床と切断面: 六角の輪
    const hx: number[] = [], hi: number[] = [];
    for (let k = 0; k <= 6; k++) { const [x, z] = corner(k); hx.push(x, z, 0, x, z, 1); if (k < 6) hi.push(k * 2, k * 2 + 1, k * 2 + 2, k * 2 + 1, k * 2 + 3, k * 2 + 2); }
    const plate = new THREE.BufferGeometry();
    plate.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(hx.length), 3));
    plate.setAttribute('aHex', new THREE.Float32BufferAttribute(hx, 3)); plate.setIndex(hi);
    const floor = put(new THREE.Mesh(plate, mat(plateVert, floorFrag, { uLift: { value: 0 }, uInset: { value: 9 } }, { side: THREE.DoubleSide })), 2);
    const cut = put(new THREE.Mesh(plate, mat(plateVert, cutFrag, { uLift: this.common.uCut, uInset: { value: 0 } }, { side: THREE.DoubleSide })), 6);
    // 側面
    const sx: number[] = [], sn: number[] = [], si: number[] = [];
    for (let k = 0; k < 6; k++) {
      const a = corner(k - 1), b = corner(k), n = [Math.cos((k * Math.PI) / 3), Math.sin((k * Math.PI) / 3)], o = sx.length / 3;
      sx.push(a[0], a[1], 0, b[0], b[1], 0, b[0], b[1], 1, a[0], a[1], 1);
      for (let j = 0; j < 4; j++) sn.push(n[0], n[1]);
      si.push(o, o + 1, o + 2, o, o + 2, o + 3);
    }
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(sx.length), 3));
    sg.setAttribute('aHex', new THREE.Float32BufferAttribute(sx, 3)); sg.setAttribute('aN', new THREE.Float32BufferAttribute(sn, 2)); sg.setIndex(si);
    const side = put(new THREE.Mesh(sg, mat(sideVert, sideFrag, {}, { side: THREE.FrontSide })), 7);

    // 壁
    const wp: number[] = [], wa: number[] = [], wi: number[] = [];
    for (const w of walls) {
      const dx = w.b[0] - w.a[0], dz = w.b[1] - w.a[1], len = Math.hypot(dx, dz), o = wp.length / 3, u0 = w.shelf ? -len / 2 : 0;
      wp.push(w.a[0], 0, w.a[1], w.b[0], 0, w.b[1], w.b[0], 1, w.b[1], w.a[0], 1, w.a[1]);
      const east = (w.a[0] + w.b[0]) / 2 > P / 2, c = east ? P : 0, s = w.shelf ? 1 : 0;
      for (const [p, u] of [[w.a, u0], [w.b, u0 + len], [w.b, u0 + len], [w.a, u0]] as [V2, number][]) wa.push(u, s, p[0] - c, p[1]);
      // 空いている側が表になる向きに
      if (dz * w.n[0] - dx * w.n[1] < 0) wi.push(o, o + 1, o + 2, o, o + 2, o + 3); else wi.push(o, o + 2, o + 1, o, o + 3, o + 2);
    }
    const wg = inst();
    wg.setAttribute('position', new THREE.Float32BufferAttribute(wp, 3)); wg.setAttribute('aWall', new THREE.Float32BufferAttribute(wa, 4)); wg.setIndex(wi);
    const wall = put(new THREE.Mesh(wg, mat(wallVert, wallFrag, {}, { depthTest: true, depthWrite: true, side: THREE.FrontSide })), 3);

    // 縦穴
    const tp: number[] = [], ta: number[] = [], ti: number[] = [];
    const tube = (n: number, r: number, cx: number, cz: number, a0: number, kind: number) => {
      for (let k = 0; k < n; k++) {
        const a = a0 + (k / n) * Math.PI * 2, b = a0 + ((k + 1) / n) * Math.PI * 2, o = tp.length / 3;
        const p = [cx + Math.cos(a) * r, cz + Math.sin(a) * r], q = [cx + Math.cos(b) * r, cz + Math.sin(b) * r], e = Math.hypot(q[0] - p[0], q[1] - p[1]) / 2;
        const u = kind ? [(k / n) * Math.PI * 2, ((k + 1) / n) * Math.PI * 2] : [-e, e];
        tp.push(p[0], 0, p[1], q[0], 0, q[1], q[0], -1, q[1], p[0], -1, p[1]);
        ta.push(u[0], kind, u[1], kind, u[1], kind, u[0], kind); ti.push(o, o + 1, o + 2, o, o + 2, o + 3);
      }
    };
    tube(6, SHAFT_A * RC, 0, 0, Math.PI / 6, 0); tube(20, STAIR_R, STAIR_X, STAIR_Z, STAIR_ENTRY, 1);
    const tg = inst();
    tg.setAttribute('position', new THREE.Float32BufferAttribute(tp, 3)); tg.setAttribute('aTube', new THREE.Float32BufferAttribute(ta, 2)); tg.setIndex(ti);
    const tubes = put(new THREE.Mesh(tg, mat(tubeVert, tubeFrag, {}, { depthTest: true, depthWrite: true, side: THREE.BackSide })), 0);

    // 線: 骨組み（frame）・細部（fine）・床下に見える階段（sub）
    const frame = new Lines(), fine = new Lines(), sub = new Lines(), top = CUT + 1, seen = new Set<string>();
    for (const w of walls) {
      const key = (p: V2) => `${p[0].toFixed(2)},${p[1].toFixed(2)}`;
      frame.add([w.a[0], 0, w.a[1]], [w.b[0], 0, w.b[1]], 0.62);
      for (const p of [w.a, w.b]) { if (seen.has(key(p))) continue; seen.add(key(p)); frame.add([p[0], 0, p[1]], [p[0], top, p[1]], 0.72); }
    }
    const ring = (l: Lines, ap: number, y: number, i: number) => { for (let k = 0; k < 6; k++) { const a = corner(k), b = corner(k + 1); l.add([a[0] * ap, y, a[1] * ap], [b[0] * ap, y, b[1] * ap], i); } };
    const ra = SHAFT_A + 0.05;
    ring(frame, ra, RAIL_H, 1.35); ring(fine, ra, 0.1, 0.45);
    for (let k = 0; k < 6; k++) {
      const a = corner(k), b = corner(k + 1);
      fine.add([a[0] * ra, 0, a[1] * ra], [a[0] * ra, RAIL_H + 0.1, a[1] * ra], 1.1);
      for (let j = 1; j < 10; j++) { const x = lerp(a[0], b[0], j / 10) * ra, z = lerp(a[1], b[1], j / 10) * ra; fine.add([x, 0.1, z], [x, RAIL_H, z], 0.42); }
    }
    const rise = H / STAIR_STEPS, dt = (Math.PI * 2) / STAIR_STEPS, ro = STAIR_R - 0.05;
    const sp = (r: number, a: number, y: number) => [STAIR_X + Math.cos(STAIR_ENTRY + a) * r, y, STAIR_Z + Math.sin(STAIR_ENTRY + a) * r];
    for (let k = -STAIR_STEPS * 2; k < STAIR_STEPS; k++) {
      const l = k < 0 ? sub : fine, y = (k + 1) * rise, a = k * dt, b = a + dt;
      l.add(sp(STAIR_POST, a, y), sp(ro, a, y), 0.75); l.add(sp(ro, a, y), sp(ro, b, y), 0.95); l.add(sp(ro, a, y - rise), sp(ro, a, y), 0.5);
      l.add(sp(ro, a, y + 0.86), sp(ro, b, y + 0.86 + rise), 0.8); l.add(sp(ro, a + dt / 2, y), sp(ro, a + dt / 2, y + 0.9), 0.28);
    }
    fine.add([STAIR_X, 0, STAIR_Z], [STAIR_X, top, STAIR_Z], 0.8); sub.add([STAIR_X, -H * 2, STAIR_Z], [STAIR_X, 0, STAIR_Z], 0.6);
    // 頂上の段は太めに、下の段ほど細く
    const wide = [1.15, 1, 0.9, 0.9][i];
    const subM = lineMesh(sub, 1, 1, 0.6), frameM = lineMesh(frame, 4, wide, 0.95), fineM = lineMesh(fine, 5, 0.95, 0.8);

    // 灯り
    const lg = inst();
    lg.setAttribute('position', new THREE.Float32BufferAttribute(lampPositions().flat(), 3));
    const lamp = put(new THREE.Points(lg, mat(lampVert, lampFrag)), 8);
    return { u: own, cells, geos, tube: tubes, sub: subM, floor, wall, frame: frameM, fine: fineM, cut, side, lamp };
  }

  render(f: CoreFrame) {
    const u = this.common, { unit, cellPx, o } = f;
    this.group.visible = f.alpha > 0.004;
    if (!this.group.visible) { this.open = 0; return; }
    const inv = 1 / unit;
    this.group.scale.setScalar(inv); this.group.position.set(-o.x * inv, -o.y * inv, -o.z * inv);
    // 引くと壁は低くなり、室が小さくなるころには、一枚の頁になる
    // （切り替えは、画面に室がいくつ並ぶかで決める。画面の大きさによらず、第Ⅱ層に入るころ）
    const many = (cellPx * 2560 * f.dpr) / Math.sqrt(f.res.x * f.res.y * 2.05), up = smooth(118, 205, many), flat = up <= 0;
    u.uCut.value = lerp(0.02, CUT, up); u.uFlat.value = 1 - smooth(118, 172, many);
    u.uBlock.value.set(mod(f.base.r, 10000), mod(f.base.floor, 10000), mod(f.base.q, 10000));
    u.uCtr.value.set(o.x, o.z); u.uCam.value.set(f.cam.position.x * unit + o.x, f.cam.position.y * unit + o.y, f.cam.position.z * unit + o.z);
    u.uUnit.value = unit; u.uCell.value = cellPx; u.uLine.value = 1.05 * f.dpr; u.uTime.value = f.time % 1000; u.uFade.value = f.alpha;
    u.uDraw.value = f.age > 3 ? 1e5 : 2 + Math.pow(Math.max(0, f.age - 0.1), 2.1) * unit * 0.85;
    u.uHere.value.set(f.here.r, f.here.q); u.uYou.value.set(f.you.x, f.you.y, f.you.z); u.uGaze.value = f.gaze;
    u.uRes.value.copy(f.res); u.uUnitPx.value = f.unitPx * f.dpr; u.uDpr.value = f.dpr;
    // 開くとき、一枚の床から段が沈んで塔になる
    this.open = 1 - Math.pow(1 - Math.min(1, Math.max(0, (f.age - 0.35) / 1.5)), 4);

    for (let i = 0; i < TIERS; i++) {
      const t = this.tiers[i];
      t.r = Math.max(RADII[i][1], RADII[i][0] * unit);
      // 段はいつも、どこかの階にぴったり止まる。引くにつれて、一階ずつなめらかに沈む
      const k = Math.max(DEPTHS[i][1], Math.round((DEPTHS[i][0] * unit) / H));
      if (Math.abs(k - t.k) > Math.max(3, k * 0.04) || f.age < 0.05) t.k = k; else t.k += (k - t.k) * (1 - Math.exp(-f.dt * 7));
      if (Math.abs(k - t.k) < 0.002) t.k = k;
      t.y = -t.k * H * this.open;
    }
    for (let i = 0; i < TIERS; i++) {
      const t = this.tiers[i], l = this.levels[i], next = this.tiers[i + 1], inner = i ? this.tiers[i - 1].r : 0;
      l.u.uY.value = t.y; l.u.uR.value = t.r; l.u.uRi.value = inner; l.u.uYb.value = next ? next.y + u.uCut.value - unit * 0.0007 : t.y;   // 下の段と、髪の毛一本ぶん重ねる
      l.side.visible = i < TIERS - 1; l.floor.visible = u.uFlat.value < 1;
      // 室ごとの形は、大きく見えるあいだだけ
      const n = flat ? 0 : this.fill(l.cells, f, i, inner - 9, t.r + 6, t.y);
      for (const g of l.geos) g.instanceCount = n;
      const deep = i < 2;
      l.wall.visible = l.frame.visible = l.lamp.visible = n > 0;
      l.fine.visible = l.sub.visible = n > 0 && deep && cellPx > 105;
      l.tube.visible = n > 0 && (deep || cellPx > 150);
      gain(l.frame, 0.95 * smooth(118, 190, many)); gain(l.fine, 0.8 * smooth(105, 190, cellPx)); gain(l.sub, 0.6 * smooth(105, 190, cellPx));
    }
  }

  /** 段の輪にかかり、画面に入る室を並べる */
  private fill(cells: THREE.InstancedBufferAttribute, f: CoreFrame, tier: number, r0: number, r1: number, y: number) {
    const a = cells.array as Float32Array, { o, unit } = f, inv = 1 / unit;
    const vp = this.vp.multiplyMatrices(f.cam.projectionMatrix, f.cam.matrixWorldInverse), v = this.v, pad = (9 * inv) / 0.34;
    let n = 0;
    const q0 = Math.floor((o.z - r1 * RC) / D), q1 = Math.ceil((o.z + r1 * RC) / D), p0 = Math.floor((o.x - r1 * RC) / P) - 1, p1 = Math.ceil((o.x + r1 * RC) / P);
    for (let q = q0; q <= q1; q++) for (let r = p0; r <= p1 && n < MAX_CELLS; r++) {
      const x = r * P, z = q * D, d = hexDist(x + P / 2 - 1.8 - o.x, z + 1.5 - o.z);
      if (d > r1 + 3 || d < r0 - 3) continue;
      if (tier === TIERS - 1 && Math.hypot(x - o.x, z - o.z) > unit * 1.15) continue;
      v.set((x + 3 - o.x) * inv, (y - o.y) * inv, (z + 1 - o.z) * inv, 1).applyMatrix4(vp);
      const w = Math.max(v.w, 0.05), m = 1 + (pad * 1.4) / w;
      if (v.w < -pad || Math.abs(v.x) > w * m || Math.abs(v.y) > w * m) continue;
      a[n * 4] = x; a[n * 4 + 1] = z; a[n * 4 + 2] = r; a[n * 4 + 3] = q; n++;
    }
    cells.clearUpdateRanges(); cells.addUpdateRange(0, n * 4); cells.needsUpdate = true;
    return n;
  }
  private vp = new THREE.Matrix4(); private v = new THREE.Vector4();
}

const gain = (m: THREE.Mesh, g: number) => { (m.material as THREE.ShaderMaterial).uniforms.uGain.value = g; };
