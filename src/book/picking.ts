import * as THREE from 'three';
import { A, P, D } from '../world/layout';
import { BOOKS } from '../world/cell';

// 本はセルの局所座標で 640 冊ぶんの直方体として記録してある（全室同一）。
// 視線のレイを各冊の局所座標へ移してスラブ判定する。

const inv: THREE.Matrix4[] = [];
const rot: THREE.Matrix3[] = [];
function prepare() {
  if (inv.length) return;
  for (const b of BOOKS) {
    const m = b.frame.clone().invert();
    inv.push(m);
    rot.push(new THREE.Matrix3().setFromMatrix4(m));
  }
}

export interface Hit { dr: number; dq: number; index: number; wall: number; shelf: number; vol: number; dist: number }

const o = new THREE.Vector3(), lo = new THREE.Vector3(), ld = new THREE.Vector3();

export function pickBook(cam: THREE.Vector3, dir: THREE.Vector3, reach = 2.4): Hit | null {
  prepare();
  let best: Hit | null = null;
  if (cam.y < 0 || cam.y > 2.6) return null; // 階段の途中などでは手が届かない
  for (let dr = -1; dr <= 1; dr++) for (let dq = -1; dq <= 1; dq++) {
    o.set(cam.x - dr * P, cam.y, cam.z - dq * D);
    if (Math.hypot(o.x, o.z) > A + reach) continue;
    for (let i = 0; i < BOOKS.length; i++) {
      const b = BOOKS[i];
      lo.copy(o).applyMatrix4(inv[i]);
      ld.copy(dir).applyMatrix3(rot[i]);
      let t0 = 0, t1 = best ? best.dist : reach;
      let ok = true;
      for (let a = 0; a < 3 && ok; a++) {
        const h = b.size[a] / 2;
        const oo = lo.getComponent(a), dd = ld.getComponent(a);
        if (Math.abs(dd) < 1e-9) { if (Math.abs(oo) > h) ok = false; continue; }
        let ta = (-h - oo) / dd, tb = (h - oo) / dd;
        if (ta > tb) [ta, tb] = [tb, ta];
        t0 = Math.max(t0, ta); t1 = Math.min(t1, tb);
        if (t0 > t1) ok = false;
      }
      if (ok) best = { dr, dq, index: i, wall: b.wall, shelf: b.shelf, vol: b.vol, dist: t0 };
    }
  }
  return best;
}

