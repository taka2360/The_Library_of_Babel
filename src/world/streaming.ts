import * as THREE from 'three';
import { P, D, H } from './layout';
import { MAX_SCATTER, PARTS } from '../render/libraryMaterial';
import { cellState, cellObstacles, propsOf, revisit, REVISIT_SEC, CellState } from './anomaly';
import { FULL, type LampField } from './lamps';
import { PropField, PropRoom, splitParts } from './props';
import { Sight } from './sight';

// プレイヤーの基準セルのまわりに、3 段階の詳細度のセルをインスタンス描画で並べる。
//   至近: 繰形や面取りまで作り込んだ形（cellFine.ts）。画質「低」では使わない
//   0: 近景（本 1 冊ずつ）  1: 中景（本棚は一枚板）  2: 換気孔越しの遠景（縁と手すりだけ）

interface Slot { dr: number; dq: number; dz: number; lod: 0 | 1 | 2; /** 至近（いる室と、すぐ隣）。0 をさらに作り込んだ形で描く */ hero?: boolean }

const SHAFT_FAR = 48;
/** 形状の種類の数 */
const LAYERS = 5;
/** 描く目: 0 = 本描画、1 = 床への映り込み。見える室が違うので、並びを別に持つ。three の Layers の番号は、小物の影（1）と重ならないようにする */
const VIEWS = 2;
/** 本描画だけ・映り込みだけに現れる建物の、Layers の番号（小物や埃は、どちらにも写る 0 のまま） */
export const VIEW_LAYER = [3, 2] as const;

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
  // 上の階の横通路の先。階段を上る途中で、基準の階が替わる（player/controls.ts の stairMove）より先に目が上の階へ出て、
  // その階の小扉の奥が見える（描かないと、扉の向こうの壁も床もなく、外まで透けて見える）
  for (let dq = -9; dq <= 9; dq++) { put(0, dq, 1, 1); put(-1, dq, 1, 1); }
  // 上下の階の、小扉のすぐ奥。階段の穴越しにも見える
  for (const dz of [-1, 1]) for (let dr = -2; dr <= 2; dr++) for (let dq = -1; dq <= 1; dq++) put(dr, dq, dz, 1);
  // 近景
  for (let dr = -1; dr <= 1; dr++) for (let dq = -1; dq <= 1; dq++) put(dr, dq, 0, 0);
  for (let dr = -1; dr <= 1; dr++) { put(dr, 0, 1, 0); put(dr, 0, -1, 0); }
  for (let dr = -1; dr <= 0; dr++) for (const dq of [-1, 1]) put(dr, dq, 1, 0);
  for (const dz of [-3, -2, 2, 3]) put(0, 0, dz, 0);
  for (const [dr, dq, dz] of [[0, 0, 0], [-1, 0, 0], [1, 0, 0], [0, -1, 0], [0, 1, 0], [0, 0, -1], [0, 0, 1]]) map.get(`${dr},${dq},${dz}`)!.hero = true;
  return [...map.values()];
}

const slotKey = (dr: number, dq: number, dz: number) => ((dr + 64) * 256 + dq + 64) * 256 + dz + 64;
/** 描く室の一覧（基準の室からのずれ） */
export const SLOTS = layoutSlots();

// セル 1 つ分（室＋ホール＋横通路、上のスラブと階段まで）を包む箱。セル局所座標
const CELL_BOX = new THREE.Box3(new THREE.Vector3(-4.3, -0.5, -4.4), new THREE.Vector3(P - 3.4, H + 0.6, D - 1.5));

export class LibraryStreamer {
  /** 描画するメッシュ（深度の前処理パス用と本描画用） */
  meshes: THREE.Mesh[] = [];
  /** 詳細度ごとの形状（全体と、材質の組ごと。頂点とインスタンス属性は共有） */
  private geos: { all: THREE.InstancedBufferGeometry[]; meshes: THREE.Mesh[] }[] = [];
  /** 室ごとのインスタンス属性: aCell = 位置と乱数、aState = 灯りと見た目の表の列・扉と階段の様子・室の印（lamps.ts の FLAG） */
  private attrs: { cell: THREE.InstancedBufferAttribute; state: THREE.InstancedBufferAttribute }[] = [];
  /** 小物 */
  readonly props: PropField;
  private slots = SLOTS;
  private states: CellState[] = [];
  /** 当たり判定のある小物が変わったとき（基準の室からの座標の円） */
  onObstacles?: (list: [number, number, number][]) => void;
  /** 歩いて通った室が、最後に視界に入っていた時刻 */
  private seen = new Map<string, number>();
  private base = { q: 0, r: 0, z: 0 };
  private key = '';
  private frustum = new THREE.Frustum();
  private below = new THREE.Frustum();
  private projView = new THREE.Matrix4();
  private box = new THREE.Box3();
  private off = new THREE.Vector3();
  /** 目ごとの、描く室（1 = 描く） */
  private visible = Array.from({ length: VIEWS }, () => new Uint8Array(this.slots.length));
  private sighted = Array.from({ length: VIEWS }, () => new Uint8Array(this.slots.length));
  private sight = new Sight(this.slots);
  /** 基準の室からのずれ → slots の番号 + 1 */
  private slotAt = new Map(this.slots.map((s, i) => [slotKey(s.dr, s.dq, s.dz), i]));
  /** 小物を並べたときの、室の並びと目の位置 */
  private placed = { key: '', x: 0, z: 0 };
  private dirty = true;

  /** 至近の形を使うか */
  set fine(on: boolean) { if (on !== this.hero) { this.hero = on; this.dirty = true; } }
  private hero = true;

  /** geos = 詳細度 0-2 の形状と、扉の奥（扉に異変のある室だけに描く）と、至近の形。materials は createLibraryMaterials の並び */
  constructor(geos: THREE.BufferGeometry[], materials: THREE.ShaderMaterial[], depthMaterial: THREE.ShaderMaterial, readonly lamps: LampField) {
    this.props = new PropField(materials, depthMaterial, materials[0].uniforms.uProps.value);
    const parts = geos.map(splitParts);
    // 並び: 0-2 = 異変のある室、3 = 扉の奥、4 = 至近、5-9 = 同じ並びの、異変のない室（軽いほうのシェーダーで描く。8 は使わない）
    for (let view = 0; view < VIEWS; view++) [...geos, ...geos].forEach((g, layer) => {
      const ig = new THREE.InstancedBufferGeometry();
      ig.index = g.index;
      for (const name in g.attributes) ig.setAttribute(name, g.attributes[name]);
      const max = this.slots.filter((s) => (layer % LAYERS === 3 ? s.lod < 2 : layer % LAYERS === 4 ? s.hero : s.lod === layer % LAYERS)).length + 4;
      const make = (name: string, n: number) => {
        const a = new THREE.InstancedBufferAttribute(new Float32Array(max * n), n);
        a.setUsage(THREE.DynamicDrawUsage);
        ig.setAttribute(name, a);
        return a;
      };
      const attr = { cell: make('aCell', 4), state: make('aState', 4) };
      ig.instanceCount = 0;
      const add = (geo: THREE.BufferGeometry, mat: THREE.Material, order: number) => {
        const m = new THREE.Mesh(geo, mat);
        m.renderOrder = order;
        m.frustumCulled = false;
        m.matrixAutoUpdate = false;
        m.layers.set(VIEW_LAYER[view]);
        this.meshes.push(m); meshes.push(m);
      };
      // 同じ形状を 2 回描く: 先に全体の深度だけ（renderOrder -1）、次に色を材質の組ごとに LEQUAL で。
      // 1 つのメッシュに材質の配列を渡すと、n8ao が透明物とみなして全体をもう一度描いてしまう
      const all = [ig], meshes: THREE.Mesh[] = [];
      add(ig, depthMaterial, -1);
      parts[layer % LAYERS].forEach((index, part) => {
        if (!index.count) return;
        const pg = new THREE.InstancedBufferGeometry();
        pg.index = index;
        for (const name in ig.attributes) pg.setAttribute(name, ig.attributes[name]);
        pg.instanceCount = 0;
        add(pg, materials[layer >= LAYERS ? part + PARTS : part], 0);
        all.push(pg);
      });
      this.geos.push({ all, meshes });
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
  }

  /** 周囲の室の状態を求め直す（室の様子が変わったときにも呼ぶ） */
  refresh() {
    const { q, r, z } = this.base;
    this.lamps.rebase(q, r, z);
    this.slots.forEach((s, i) => { this.states[i] = cellState(q + s.dq, r + s.dr, z + s.dz); });
    const list: [number, number, number][] = [];
    for (let dr = -1; dr <= 1; dr++) for (let dq = -1; dq <= 1; dq++) {
      for (const [x, y, rad] of cellObstacles(cellState(q + dq, r + dr, z))) list.push([x + dr * P, y + dq * D, rad]);
    }
    this.onObstacles?.(list);
    this.dirty = this.props.fresh = true;
  }

  /** 画面に入り、開口を通して見通せる室だけをインスタンスとして並べる（壁や床の向こうの、見えない室の処理を省く） */
  cull(camera: THREE.Camera, time: number, mirror: THREE.Camera | null) {
    camera.updateMatrixWorld();
    this.projView.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.projView);
    const look = (view: number, mirrored: boolean) => {
      const s = this.sighted[view].fill(0);
      this.sight.look(camera.position, this.projView, mirrored, (dr, dq, dz) => { const i = this.slotAt.get(slotKey(dr, dq, dz)); if (i !== undefined) s[i] = 1; });
    };
    look(0, false);
    if (mirror) { this.below.setFromProjectionMatrix(this.projView.multiplyMatrices(mirror.projectionMatrix, mirror.matrixWorldInverse)); look(1, true); }
    const { q, r, z } = this.base;
    this.seen.set(this.key, time);
    let changed = false, altered = false;
    this.slots.forEach((s, i) => {
      this.off.set(s.dr * P, s.dz * H, s.dq * D);
      this.box.copy(CELL_BOX).translate(this.off);
      const a = this.frustum.intersectsBox(this.box), b = !!mirror && this.below.intersectsBox(this.box), v = a || (b && s.dz >= 0); // b = 床に映る
      if (s.dz === 0 && this.seen.size > 1) {
        // 通った室がしばらくぶりに視界へ戻ってくる瞬間に、ときどき小物が変わっている
        const k = `${q + s.dq},${r + s.dr},${z}`, last = this.seen.get(k);
        if (last !== undefined) {
          if (v && time - last > REVISIT_SEC && revisit(q + s.dq, r + s.dr, z)) altered = true;
          if (v) this.seen.set(k, time);
        }
      }
      [a, b].forEach((on, view) => { const w = on && this.sighted[view][i] ? 1 : 0; if (w !== this.visible[view][i]) { this.visible[view][i] = w; changed = true; } });
    });
    if (this.seen.size > 4000) this.seen.clear();
    if (altered) this.refresh();
    if (!changed && !this.dirty) return;
    const counts = this.attrs.map(() => 0), rooms: PropRoom[] = [], cam = camera.position, was = this.placed; let key = '';
    this.slots.forEach((s, i) => {
      const main = this.visible[0][i], below = this.visible[1][i];
      // 小物は、換気孔で上下の階へはみ出すものと、いる室と両隣の影（render/propShadow.ts）のために、少し広めに残す
      const near = s.dq === 0 && (s.dz === 0 ? Math.abs(s.dr) <= 1 : s.dr === 0 && Math.abs(s.dz) <= 2);
      if (!main && !below && !near) return;
      const st = this.states[i];
      const index = this.lamps.indexOf(s.dr, s.dz, s.dq), flags = this.lamps.flags(s.dr, s.dq, s.dz);
      const put = (view: number, kind: number) => {
        const layer = view * LAYERS * 2 + kind, a = this.attrs[layer], n = counts[layer]++;
        a.cell.setXYZW(n, s.dr * P, s.dz * H, s.dq * D, st.seed);
        a.state.setXYZW(n, index, st.doors + st.missing * 16, flags, 0);
      };
      const level = s.hero && this.hero ? 4 : s.lod;
      for (let view = 0; view < VIEWS; view++) {
        if (!(view ? below : main)) continue;
        put(view, flags & FULL ? level : LAYERS + level);
        if (s.lod < 2 && st.doors) put(view, 3);
      }
      if (st.props.length) key += `${i},`;
      if (st.props.length) rooms.push({ x: s.dr * P, y: s.dz * H, z: s.dq * D, seed: st.seed, index, flags, props: propsOf(st) });
    });
    if (this.dirty || key !== was.key || Math.hypot(cam.x - was.x, cam.z - was.z) > 1.5) { this.props.fill(rooms, cam.x, cam.z); this.placed = { key, x: cam.x, z: cam.z }; }
    this.dirty = false;
    this.attrs.forEach((a, layer) => {
      a.cell.needsUpdate = a.state.needsUpdate = true;
      for (const g of this.geos[layer].all) g.instanceCount = counts[layer];
      for (const m of this.geos[layer].meshes) m.visible = counts[layer] > 0;
    });
  }

  /** カメラに近い灯りを、光の散乱の計算用に選ぶ */
  scatterLamps(cam: THREE.Vector3, pos: THREE.Vector3[], col: THREE.Vector3[]): number {
    let n = 0;
    const add = (p: THREE.Vector3, c: THREE.Vector3) => { const o = this.pool[n] ?? (this.pool[n] = { p: new THREE.Vector3(), c: new THREE.Vector3(), d: 0 }); o.p.copy(p); o.c.copy(c); o.d = p.distanceToSquared(cam); n++; };
    for (let dz = -5; dz <= 5; dz++) for (let dr = -2; dr <= 2; dr++) {
      if (Math.abs(dz) > 1 && dr !== 0) continue;
      for (const i of [0, 1] as const) {
        this.lamps.position(dr, 0, dz, i, PT); this.lamps.halo(dr, 0, dz, i, CT); add(PT, CT);
        if (Math.abs(dz) <= 1 && this.lamps.glow(dr, 0, dz, i, CT, PT)) add(PT, CT.multiplyScalar(0.55));
      }
    }
    const cand = this.pool.slice(0, n).sort((a, b) => a.d - b.d), m = Math.min(MAX_SCATTER, n);
    for (let i = 0; i < m; i++) { pos[i].copy(cand[i].p); col[i].copy(cand[i].c); }
    return m;
  }
  private pool: { p: THREE.Vector3; c: THREE.Vector3; d: number }[] = [];
}
const PT = new THREE.Vector3(), CT = new THREE.Vector3();
