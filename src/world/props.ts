import * as THREE from 'three';
import { P } from './layout';
import { PARTS, partOf } from '../render/libraryMaterial';
import { PROP_COLS, PROP_ROWS } from './geo';
import { ITEMS, buildItem } from './anomaly/items';
import type { Prop } from './anomaly/placer';

// 小物の描画。種類ごとに 1 つの形状をインスタンス描画する。
// 建物と同じシェーダーを使うので、灯り・水の映り込み・霧は、小物にも同じように掛かる。

/** インスタンスごとの頂点属性: 室の位置と乱数 4、室の表の列と印 3、小物の表の番号 1 */
const STRIDE = 8;
/** 描ける数の上限（番号 0 は「小物ではない」の印に使う） */
const MOST = (PROP_COLS / 4) * PROP_ROWS;
/** 小物の表: 1 つにつき 16 個の数値（placer.ts の Prop.d）。シェーダーが番号で読む */
export function createPropTable(): THREE.DataTexture {
  const t = new THREE.DataTexture(new Float32Array(MOST * 16), PROP_COLS, PROP_ROWS, THREE.RGBAFormat, THREE.FloatType);
  t.minFilter = t.magFilter = THREE.NearestFilter; t.generateMipmaps = false; t.needsUpdate = true;
  return t;
}
/** Item.far ごとの、描く距離（m） */
const REACH = [14, 36, 90];
/** 三角形を材質の組ごとに分けた索引 */
export function splitParts(g: THREE.BufferGeometry): THREE.BufferAttribute[] {
  const mat = g.attributes.aMat, src = g.index, n = src ? src.count : g.attributes.position.count;
  const parts: number[][] = Array.from({ length: PARTS }, () => []);
  for (let i = 0; i < n; i += 3) {
    const a = src ? src.getX(i) : i, b = src ? src.getX(i + 1) : i + 1, c = src ? src.getX(i + 2) : i + 2;
    parts[partOf(Math.round(mat.getX(a)))].push(a, b, c);
  }
  return parts.map((p) => new THREE.BufferAttribute(new Uint32Array(p), 1));
}

/** 描く室 1 つ */
export interface PropRoom { x: number; y: number; z: number; seed: number; index: number; flags: number; props: Prop[] }
interface Kind { shape: THREE.BufferGeometry; parts: THREE.BufferAttribute[]; meshes: THREE.Mesh[]; data: Float32Array; buf: THREE.InstancedInterleavedBuffer; count: number; reach: number }

export class PropField {
  readonly group = new THREE.Group();
  private kinds: (Kind | null)[] = ITEMS.map(() => null);
  /** 描いている小物の数（開発用） */ total = 0;
  /** 並べ直したばかりか */ fresh = false;
  /** 小物のある室か（左隣・いる室・右隣） */ near = [false, false, false];

  constructor(private materials: THREE.Material[], private depth: THREE.Material, private table: THREE.DataTexture) { this.group.matrixAutoUpdate = false; }

  /** 形状は、はじめて使うときに作る */
  private kind(k: number): Kind {
    const old = this.kinds[k]; if (old) return old;
    const shape = buildItem(ITEMS[k]);
    const n: Kind = { shape, parts: splitParts(shape), meshes: [], data: new Float32Array(0), buf: null!, count: 0, reach: REACH[ITEMS[k].far] };
    this.grow(n, 32);
    return (this.kinds[k] = n);
  }
  private grow(n: Kind, cap: number) {
    for (const m of n.meshes) { this.group.remove(m); m.geometry.dispose(); }
    n.meshes = [];
    const data = new Float32Array(cap * STRIDE); data.set(n.data);
    n.data = data;
    n.buf = new THREE.InstancedInterleavedBuffer(data, STRIDE, 1); n.buf.setUsage(THREE.DynamicDrawUsage);
    const attr = (name: string, size: number, at: number, g: THREE.InstancedBufferGeometry) => g.setAttribute(name, new THREE.InterleavedBufferAttribute(n.buf, size, at));
    const add = (index: THREE.BufferAttribute | null, mat: THREE.Material, order: number) => {
      const g = new THREE.InstancedBufferGeometry();
      if (index) g.index = index;
      for (const name in n.shape.attributes) g.setAttribute(name, n.shape.attributes[name]);
      attr('aCell', 4, 0, g); attr('aState', 4, 4, g);
      const m = new THREE.Mesh(g, mat);
      m.renderOrder = order; if (order < 0) m.layers.enable(1); /* 影の地図にも描く（render/propShadow.ts） */ m.frustumCulled = false; m.matrixAutoUpdate = false; m.visible = false;
      this.group.add(m); n.meshes.push(m);
    };
    add(n.shape.index, this.depth, -1);
    n.parts.forEach((index, part) => { if (index.count) add(index, this.materials[part], 0); });
  }

  /** 見えている室の小物を並べ直す。(cx, cz) はカメラの位置 */
  fill(rooms: PropRoom[], cx: number, cz: number) {
    for (const n of this.kinds) if (n) n.count = 0;
    this.total = 0; this.fresh = true;
    this.near = [-1, 0, 1].map((dr) => rooms.some((r) => r.y === 0 && r.z === 0 && Math.round(r.x / P) === dr));
    const T = this.table.image.data as Float32Array;
    // 近い室から順に入れる（万一あふれても、欠けるのは遠くのもの）
    const near = rooms.map((r) => [r, Math.hypot(r.x - cx, r.z - cz, r.y * 1.4)] as const).sort((a, b) => a[1] - b[1]);
    for (const [r, d] of near) {
      for (const p of r.props) {
        const n = this.kind(p.k);
        if (d > n.reach || this.total >= MOST - 1) continue;
        if ((n.count + 1) * STRIDE > n.data.length) this.grow(n, (n.data.length / STRIDE) * 2);
        const o = n.count++ * STRIDE, a = n.data;
        a[o] = r.x; a[o + 1] = r.y; a[o + 2] = r.z; a[o + 3] = r.seed; a[o + 4] = r.index; a[o + 5] = 0; a[o + 6] = r.flags; a[o + 7] = ++this.total;
        T.set(p.d, this.total * 16);
      }
    }
    if (this.total) this.table.needsUpdate = true;
    for (const n of this.kinds) if (n) {
      if (n.count) { n.buf.clearUpdateRanges(); n.buf.addUpdateRange(0, n.count * STRIDE); n.buf.needsUpdate = true; }
      for (const m of n.meshes) { m.visible = n.count > 0; (m.geometry as THREE.InstancedBufferGeometry).instanceCount = n.count; }
    }
  }
}
