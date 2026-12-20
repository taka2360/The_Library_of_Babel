import * as THREE from 'three';
import { P, D, H, hash01, lampPositions } from './layout';
import { MAX_SCATTER } from '../render/libraryMaterial';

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
  // 近景
  for (let dr = -1; dr <= 1; dr++) for (let dq = -1; dq <= 1; dq++) put(dr, dq, 0, 0);
  for (let dr = -1; dr <= 1; dr++) { put(dr, 0, 1, 0); put(dr, 0, -1, 0); }
  for (const dz of [-3, -2, 2, 3]) put(0, 0, dz, 0);
  return [...map.values()];
}

// セル 1 つ分（室＋ホール＋横通路、上のスラブと階段まで）を包む箱。セル局所座標
const CELL_BOX = new THREE.Box3(new THREE.Vector3(-4.3, -0.5, -4.4), new THREE.Vector3(P - 3.4, H + 0.6, D - 1.5));

export class LibraryStreamer {
  /** 描画するメッシュ（深度の前処理パス用と本描画用） */
  meshes: THREE.Mesh[] = [];
  private geos: THREE.InstancedBufferGeometry[] = [];
  private attrs: THREE.InstancedBufferAttribute[] = [];
  private slots = layoutSlots();
  private seeds = new Float32Array(this.slots.length);
  private lampLocal = lampPositions().map((p) => new THREE.Vector3(...p));
  private key = '';
  private frustum = new THREE.Frustum();
  private projView = new THREE.Matrix4();
  private box = new THREE.Box3();
  private off = new THREE.Vector3();
  private visible = new Uint8Array(this.slots.length);
  private dirty = true;

  constructor(geos: THREE.BufferGeometry[], material: THREE.ShaderMaterial, depthMaterial: THREE.ShaderMaterial) {
    geos.forEach((g, lod) => {
      const ig = new THREE.InstancedBufferGeometry();
      ig.index = g.index;
      for (const name in g.attributes) ig.setAttribute(name, g.attributes[name]);
      const max = this.slots.filter((s) => s.lod === lod).length + 4;
      const attr = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4);
      attr.setUsage(THREE.DynamicDrawUsage);
      ig.setAttribute('aCell', attr);
      ig.instanceCount = 0;
      // 同じジオメトリを 2 回描く: 先に深度だけ（renderOrder -1）、次に色を LEQUAL で
      const pre = new THREE.Mesh(ig, depthMaterial);
      pre.renderOrder = -1;
      const mesh = new THREE.Mesh(ig, material);
      for (const m of [pre, mesh]) {
        m.frustumCulled = false;
        m.matrixAutoUpdate = false;
        this.meshes.push(m);
      }
      this.geos.push(ig);
      this.attrs.push(attr);
    });
  }

  /** 基準セル (q, r, z) が変わったときだけ、部屋ごとの乱数を求め直す */
  update(q: number, r: number, z: number) {
    const key = `${q},${r},${z}`;
    if (key === this.key) return;
    this.key = key;
    this.slots.forEach((s, i) => { this.seeds[i] = hash01(q + s.dq, r + s.dr, z + s.dz, 77); });
    this.dirty = true;
  }

  /** 視錐台に入るセルだけをインスタンスとして並べる（見えないセルの頂点処理を省く） */
  cull(camera: THREE.Camera) {
    camera.updateMatrixWorld();
    this.projView.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.projView);
    let changed = this.dirty;
    this.slots.forEach((s, i) => {
      this.off.set(s.dr * P, s.dz * H, s.dq * D);
      this.box.copy(CELL_BOX).translate(this.off);
      const v = this.frustum.intersectsBox(this.box) ? 1 : 0;
      if (v !== this.visible[i]) { this.visible[i] = v; changed = true; }
    });
    if (!changed) return;
    this.dirty = false;
    const counts = [0, 0, 0];
    this.slots.forEach((s, i) => {
      if (!this.visible[i]) return;
      this.attrs[s.lod].setXYZW(counts[s.lod]++, s.dr * P, s.dz * H, s.dq * D, this.seeds[i]);
    });
    this.attrs.forEach((a, lod) => {
      a.needsUpdate = true;
      this.geos[lod].instanceCount = counts[lod];
    });
  }

  /** カメラに近いランプを散乱計算用に選ぶ */
  scatterLamps(cam: THREE.Vector3, out: THREE.Vector3[]): number {
    const cand: { p: THREE.Vector3; d: number }[] = [];
    for (let dz = -5; dz <= 5; dz++) for (let dr = -2; dr <= 2; dr++) for (let dq = 0; dq <= 0; dq++) {
      if (Math.abs(dz) > 1 && (dr !== 0 || dq !== 0)) continue;
      for (const l of this.lampLocal) {
        const p = new THREE.Vector3(l.x + dr * P, l.y + dz * H, l.z + dq * D);
        cand.push({ p, d: p.distanceToSquared(cam) });
      }
    }
    cand.sort((a, b) => a.d - b.d);
    const n = Math.min(MAX_SCATTER, cand.length);
    for (let i = 0; i < n; i++) out[i].copy(cand[i].p);
    return n;
  }
}
