import { A, P, D, HALL_HW, PASS_DOOR, STAIR_X, STAIR_R } from '../world/layout';
import type { Player } from './controls';

// 漫歩: 回廊に沿って自動で歩き続ける。視線は自由で、進路は変わらない。
// ホールでは、しばらく見つめた先へ曲がる:
//   ・横通路の小扉を見る → 横通路へ
//   ・（横通路から出て）回廊の先を見る → 回廊へ
//   ・階段の手前で、階段を見上げる / 見下ろす → 上り下り

/** 回廊を歩く道筋: 中心線からの距離。室では換気孔をよけて外へふくらむ */
const LANE = 1.34, LANE_BULGE = 0.8, BULGE_X = 3.1;
export const laneZ = (x: number) => {
  const l = Math.abs(x - P * Math.round(x / P));
  const c = l < BULGE_X ? Math.cos((l / BULGE_X) * (Math.PI / 2)) : 0;
  return LANE + LANE_BULGE * c * c;
};
/** 横通路の小扉の中心（セル局所の x） */
const DOOR_X = (PASS_DOOR.x0 + PASS_DOOR.x1) / 2;
/** 見つめてから曲がるまでの秒数 */
const DWELL = 0.35;
const AHEAD = 0.55;

type Mode = 'x' | 'z' | 'stair';

export class AutoWalk {
  active = false;
  private mode: Mode = 'x';
  /** 進む向き（x なら ±X、z なら ±Z、stair なら上り = 1） */
  private dir = 1;
  /** 回廊の中心線のどちら側を歩くか */
  private side = 1;
  private dwell = 0;
  private dwellKey = '';
  /** 階段の入口へ向かっている途中か（上り = 1、下り = -1） */
  private toStair = 0;
  onChange?: (on: boolean) => void;

  toggle(p: Player) { if (this.active) this.stop(); else this.start(p); }

  stop() {
    if (!this.active) return;
    this.active = false;
    this.toStair = 0;
    this.onChange?.(false);
  }

  start(p: Player) {
    this.active = true;
    this.toStair = 0;
    this.dwell = 0;
    const fx = -Math.sin(p.yaw), fz = -Math.cos(p.yaw);
    const x = p.pos.x, z = p.pos.z;
    if (p.onStair) {
      // 体の向きに近いほうへ
      const a = Math.atan2(z - p.stairC[1], x - p.stairC[0]);
      this.mode = 'stair';
      this.dir = fx * -Math.sin(a) + fz * Math.cos(a) >= 0 ? 1 : -1;
    } else if (Math.abs(z - D * Math.round(z / D)) > HALL_HW && this.hallX(x) > A + 1) {
      this.mode = 'z';
      this.dir = fz >= 0 ? 1 : -1;
    } else if (this.inHall(x, z) && Math.abs(fz) > 0.8 && Math.abs(this.hallX(x) - DOOR_X) < 1.2) {
      this.mode = 'z';
      this.dir = Math.sign(fz);
    } else {
      this.mode = 'x';
      this.dir = fx >= 0 ? 1 : -1;
      this.side = this.pickSide(p);
    }
    this.onChange?.(true);
  }

  /** いまの位置から近いほうの側。真ん中にいるときは、見ているほうの側 */
  private pickSide(p: Player) {
    const z = p.pos.z - D * Math.round(p.pos.z / D);
    if (Math.abs(z) > 0.25) return Math.sign(z);
    return -Math.cos(p.yaw) >= 0 ? 1 : -1;
  }

  /** ホールの局所座標での x（0..P） */
  private hallX(x: number) { return x - P * Math.floor(x / P); }
  private inHall(x: number, z: number) {
    const hx = this.hallX(x);
    return hx > A && hx < P - A && Math.abs(z - D * Math.round(z / D)) < HALL_HW;
  }

  /** 同じ先を DWELL 秒見つめたら true */
  private gaze(key: string, dt: number) {
    if (key !== this.dwellKey) { this.dwellKey = key; this.dwell = 0; }
    if (!key) return false;
    this.dwell += dt;
    if (this.dwell < DWELL) return false;
    this.dwell = 0; this.dwellKey = '';
    return true;
  }

  /** 進みたい向き（単位ベクトル） */
  steer(p: Player, dt: number): [number, number] {
    if (p.onStair) {
      if (this.mode !== 'stair') { this.mode = 'stair'; this.dir = this.toStair || 1; this.toStair = 0; }
      return this.steerStair(p);
    }
    if (this.mode === 'stair') { this.mode = 'x'; this.dir = -Math.sin(p.yaw) >= 0 ? 1 : -1; this.side = this.pickSide(p); }
    const x = p.pos.x, zc = D * Math.round(p.pos.z / D), z = p.pos.z - zc;
    const xc = P * Math.floor(x / P), hx = x - xc;
    const fx = -Math.sin(p.yaw), fz = -Math.cos(p.yaw);
    const hall = this.inHall(x, p.pos.z);
    let tx: number, tz: number;

    if (this.toStair) {
      // 階段の入口（-X 側）へ
      tx = xc + STAIR_X - STAIR_R * 0.5; tz = zc;
      if (!hall || hx > STAIR_X) this.toStair = 0;
    } else if (this.mode === 'x') {
      let key = '';
      if (hall && Math.abs(hx - DOOR_X) < 0.95 && Math.abs(fz) > 0.72) key = fz > 0 ? 'z+' : 'z-';
      else if (hx > A - 0.4 && hx < STAIR_X - STAIR_R - 0.15 && Math.abs(p.pitch) > 0.38 && fx * (STAIR_X - hx) - fz * z > 0.75 * Math.hypot(STAIR_X - hx, z)) key = p.pitch > 0 ? 'up' : 'down';
      if (this.gaze(key, dt)) {
        if (key === 'up' || key === 'down') this.toStair = key === 'up' ? 1 : -1;
        else { this.mode = 'z'; this.dir = key === 'z+' ? 1 : -1; }
      }
      tx = x + this.dir * AHEAD;
      tz = zc + this.side * laneZ(tx);
    } else {
      // 横通路: 小扉の正面に寄ってから、まっすぐ
      if (hall && this.gaze(Math.abs(fx) > 0.77 && Math.abs(hx - DOOR_X) < 0.3 && Math.abs(z) < 1.45 ? (fx > 0 ? 'x+' : 'x-') : '', dt)) {
        this.mode = 'x'; this.dir = fx > 0 ? 1 : -1;
        this.side = Math.abs(z) > 0.3 ? Math.sign(z) : -this.dir;
      }
      const off = xc + DOOR_X - x;
      if (hall && Math.abs(off) > 0.12) {
        // まだ小扉の筋に乗っていない: 階段の脇の道筋を通って近づく
        tx = x + Math.sign(off) * Math.min(AHEAD, Math.abs(off));
        tz = zc + (Math.sign(z) || 1) * Math.min(LANE, Math.max(Math.abs(z), LANE - 0.2));
      } else { tx = xc + DOOR_X; tz = p.pos.z + this.dir * AHEAD; }
    }
    const dx = tx - x, dz = tz - p.pos.z, l = Math.hypot(dx, dz) || 1;
    return [dx / l, dz / l];
  }

  private steerStair(p: Player): [number, number] {
    const ox = p.pos.x - p.stairC[0], oz = p.pos.z - p.stairC[1];
    const r = Math.hypot(ox, oz) || 1, a = Math.atan2(oz, ox);
    // 接線方向に進みながら、踏み幅の真ん中 (r = 0.55) を保つ
    const pull = (0.55 - r) * 2.5;
    const dx = -Math.sin(a) * this.dir + Math.cos(a) * pull, dz = Math.cos(a) * this.dir + Math.sin(a) * pull;
    const l = Math.hypot(dx, dz);
    return [dx / l, dz / l];
  }

  /** 進路の説明（開発用） */
  get debug() { return this.active ? `${this.mode}${this.dir > 0 ? '+' : '-'} side=${this.side}` : 'off'; }
}
