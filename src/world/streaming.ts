import * as THREE from 'three';
import { P, D, H } from './layout';
import { MAX_SCATTER, partOf } from '../render/libraryMaterial';
import { cellState, cellObstacles, revisit, REVISIT_SEC, CellState } from './climate';
import type { LampField } from './lamps';

// プレイヤーの基準セルのまわりに、3 段階の詳細度のセルをインスタンス描画で並べる。
//   0: 近景（本 1 冊ずつ）  1: 中景（本棚は一枚板）  2: 換気孔越しの遠景（縁と手すりだけ）

interface Slot { dr: number; dq: number; dz: number; lod: 0 | 1 | 2 }

const SHAFT_FAR = 48;

function layoutSlots(): Slot[] {
  const map = new Map<string, Slot>();
  const put = (dr: number, dq: number, dz: number, lod: 0 | 1 | 2) => {
    const k = `${dr},${dq},${dz}`;
    const old = map.get(k);
    if (!old || old.lod > lod) map.set(k, { dr, dq, dz, lod });
  };
  // 換気孔の柱
  for (let dz = -SHAFT_FAR; dz <= SHAFT_FAR; dz++) put(0, 0, dz, Math.abs(dz) <= 7 ? 1 : 2);
  // 同じ階: 回廊方向に長く、横通路方向にも
  for (let dr = -14; dr <= 14; dr++) put(dr, 0, 0, 1);
  for (let dq = -9; dq <= 9; dq++) { put(0, dq, 0, 1); put(-1, dq, 0, 1); }
  for (let dz = -1; dz <= 1; dz++) for (let dr = -5; dr <= 5; dr++) put(dr, 0, dz, 1);
  for (let dr = -2; dr <= 2; dr++) for (let dq = -1; dq <= 1; dq++) put(dr, dq, 0, 1);
  // 上下の階のホールにある階段の穴の、さらに先の階（描かないと、穴が真っ黒に抜けて見える）
  for (const s of [-1, 1]) {
    for (let dr = -2; dr <= 2; dr++) put(dr, 0, s * 2, 1);
    for (let dr = -1; dr <= 1; dr++) put(dr, 0, s * 3, 1);
  }
  // 近景
  for (let dr = -1; dr <= 1; dr++) for (let dq = -1; dq <= 1; dq++) put(dr, dq, 0, 0);
  for (let dr = -1; dr <= 1; dr++) { put(dr, 0, 1, 0); put(dr, 0, -1, 0); }
  for (const dz of [-3, -2, 2, 3]) put(0, 0, dz, 0);
  return [...map.values()];
}

/** 描く室の一覧（基準の室からのずれ） */
export const SLOTS = layoutSlots();

// セル 1 つ分（室＋ホール＋横通路、上のスラブと階段まで）を包む箱。セル局所座標
const CELL_BOX = new THREE.Box3(new THREE.Vector3(-4.3, -0.5, -4.4), new THREE.Vector3(P - 3.4, H + 0.6, D - 1.5));

/** 三角形を材質の組ごとに分けた索引 */
function splitParts(g: THREE.BufferGeometry): THREE.BufferAttribute[] {
  const mat = g.attributes.aMat, src = g.index, n = src ? src.count : g.attributes.position.count;
  const parts: number[][] = [[], [], []];
  for (let i = 0; i < n; i += 3) {
    const a = src ? src.getX(i) : i, b = src ? src.getX(i + 1) : i + 1, c = src ? src.getX(i + 2) : i + 2;
    parts[partOf(Math.round(mat.getX(a)))].push(a, b, c);
  }
  return parts.map((p) => new THREE.BufferAttribute(new Uint32Array(p), 1));
}

export class LibraryStreamer {
  /** 描画するメッシュ（深度の前処理パス用と本描画用） */
  meshes: THREE.Mesh[] = [];
  /** 詳細度ごとの形状（全体と、材質の組ごと。頂点とインスタンス属性は共有） */
  private geos: THREE.InstancedBufferGeometry[][] = [];
  /** 室ごとのインスタンス属性: aCell = 位置と乱数、aState = 小物・扉・階段の選択、aClim = 湿り・背表紙の色 */
  private attrs: { cell: THREE.InstancedBufferAttribute; state: THREE.InstancedBufferAttribute; clim: THREE.InstancedBufferAttribute }[] = [];
  private slots = SLOTS;
  private states: CellState[] = [];
  /** 当たり判定のある小物が変わったとき（基準の室からの座標の円） */
  onObstacles?: (list: [number, number, number][]) => void;
  /** 歩いて通った室が、最後に視界に入っていた時刻 */
  private seen = new Map<string, number>();
  private base = { q: 0, r: 0, z: 0 };
  private key = '';
  private frustum = new THREE.Frustum();
  private projView = new THREE.Matrix4();
  private box = new THREE.Box3();
  private off = new THREE.Vector3();
  private visible = new Uint8Array(this.slots.length);
  private dirty = true;

  /** geos = 詳細度 0-2 の形状と、詳細度 0-1 の小物（3 + 詳細度）。小物は、それがある室だけに描く */
  constructor(geos: THREE.BufferGeometry[], materials: THREE.ShaderMaterial[], depthMaterial: THREE.ShaderMaterial, readonly lamps: LampField) {
    geos.forEach((g, layer) => {
      const ig = new THREE.InstancedBufferGeometry();
      ig.index = g.index;
      for (const name in g.attributes) ig.setAttribute(name, g.attributes[name]);
      const max = this.slots.filter((s) => s.lod === layer % 3).length + 4;
      const make = (name: string, n: number) => {
        const a = new THREE.InstancedBufferAttribute(new Float32Array(max * n), n);
        a.setUsage(THREE.DynamicDrawUsage);
        ig.setAttribute(name, a);
        return a;
      };
      const attr = { cell: make('aCell', 4), state: make('aState', 4), clim: make('aClim', 2) };
      ig.instanceCount = 0;
      const add = (geo: THREE.BufferGeometry, mat: THREE.Material, order: number) => {
        const m = new THREE.Mesh(geo, mat);
        m.renderOrder = order;
        m.frustumCulled = false;
        m.matrixAutoUpdate = false;
        this.meshes.push(m);
      };
      // 同じ形状を 2 回描く: 先に全体の深度だけ（renderOrder -1）、次に色を材質の組ごとに LEQUAL で。
      // 1 つのメッシュに材質の配列を渡すと、n8ao が透明物とみなして全体をもう一度描いてしまう
      add(ig, depthMaterial, -1);
      const all = [ig];
      splitParts(g).forEach((index, part) => {
        if (!index.count) return;
        const pg = new THREE.InstancedBufferGeometry();
        pg.index = index;
        for (const name in ig.attributes) pg.setAttribute(name, ig.attributes[name]);
        pg.instanceCount = 0;
        add(pg, materials[part], 0);
        all.push(pg);
      });
      this.geos.push(all);
      this.attrs.push(attr);
    });
  }

  /** 基準セル (q, r, z) が変わったときだけ、周囲の室の状態を求め直す */
  update(q: number, r: number, z: number) {
    const key = `${q},${r},${z}`;
    if (key === this.key) return;
    this.key = key;
    this.base = { q, r, z };
    this.refresh();
    this.lamps.rebase(q, r, z);
  }

  private refresh() {
    const { q, r, z } = this.base;
    this.slots.forEach((s, i) => { this.states[i] = cellState(q + s.dq, r + s.dr, z + s.dz); });
    const list: [number, number, number][] = [];
    for (let dr = -1; dr <= 1; dr++) for (let dq = -1; dq <= 1; dq++) {
      for (const [x, y, rad] of cellObstacles(cellState(q + dq, r + dr, z))) list.push([x + dr * P, y + dq * D, rad]);
    }
    this.onObstacles?.(list);
    this.dirty = true;
  }

  /** 視錐台に入るセルだけをインスタンスとして並べる（見えないセルの頂点処理を省く） */
  cull(camera: THREE.Camera, time: number) {
    camera.updateMatrixWorld();
    this.projView.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.projView);
    const { q, r, z } = this.base;
    this.seen.set(this.key, time);
    let changed = false, altered = false;
    this.slots.forEach((s, i) => {
      this.off.set(s.dr * P, s.dz * H, s.dq * D);
      this.box.copy(CELL_BOX).translate(this.off);
      const v = this.frustum.intersectsBox(this.box) ? 1 : 0;
      if (s.dz === 0 && this.seen.size > 1) {
        // 通った室がしばらくぶりに視界へ戻ってくる瞬間に、ときどき小物が変わっている
        const k = `${q + s.dq},${r + s.dr},${z}`, last = this.seen.get(k);
        if (last !== undefined) {
          if (v && time - last > REVISIT_SEC && revisit(q + s.dq, r + s.dr, z)) altered = true;
          if (v) this.seen.set(k, time);
        }
      }
      if (v !== this.visible[i]) { this.visible[i] = v; changed = true; }
    });
    if (this.seen.size > 4000) this.seen.clear();
    if (altered) this.refresh();
    if (!changed && !this.dirty) return;
    this.dirty = false;
    const counts = this.attrs.map(() => 0);
    this.slots.forEach((s, i) => {
      if (!this.visible[i]) return;
      const st = this.states[i];
      const put = (layer: number) => {
        const a = this.attrs[layer], n = counts[layer]++;
        a.cell.setXYZW(n, s.dr * P, s.dz * H, s.dq * D, st.seed);
        a.state.setXYZW(n, st.room, st.hall, st.door, st.stair);
        a.clim.setXY(n, st.damp, st.spine);
      };
      put(s.lod);
      if (s.lod < 2 && (st.room || st.hall || st.door)) put(3 + s.lod);
    });
    this.attrs.forEach((a, layer) => {
      a.cell.needsUpdate = a.state.needsUpdate = a.clim.needsUpdate = true;
      for (const g of this.geos[layer]) g.instanceCount = counts[layer];
    });
  }

  /** カメラに近いランプを散乱計算用に選ぶ */
  scatterLamps(cam: THREE.Vector3, out: THREE.Vector4[]): number {
    const cand: { p: THREE.Vector3; d: number; lv: number }[] = [];
    for (let dz = -5; dz <= 5; dz++) for (let dr = -2; dr <= 2; dr++) for (let dq = 0; dq <= 0; dq++) {
      if (Math.abs(dz) > 1 && (dr !== 0 || dq !== 0)) continue;
      for (const i of [0, 1] as const) {
        const p = this.lamps.position(dr, dq, dz, i, new THREE.Vector3());
        cand.push({ p, d: p.distanceToSquared(cam), lv: this.lamps.level(dr, dq, dz, i) });
      }
    }
    cand.sort((a, b) => a.d - b.d);
    const n = Math.min(MAX_SCATTER, cand.length);
    for (let i = 0; i < n; i++) out[i].set(cand[i].p.x, cand[i].p.y, cand[i].p.z, cand[i].lv);
    return n;
  }
}
