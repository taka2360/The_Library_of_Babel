import { A, HALL_HW, D } from '../world/layout';
import type { LampField } from '../world/lamps';

// 目の慣れ。暗いところでは数秒かけて見えてきて、明るい室へ出ると一瞬まぶしい。
// 近くのランプの明るさから計算するので、画面の読み戻しはしない。

/** 明るさの差をどれだけ埋めるか（1 なら完全に打ち消す） */
const STRENGTH = 0.42;
const MIN = 0.92, MAX = 3.6;
/** 慣れにかかる時間（秒）: 暗がりへ / 明るいほうへ */
const TO_DARK = 4.2, TO_LIGHT = 0.7;

const ss = (a: number, b: number, x: number) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

export class Eye {
  value = 1;
  private first = true;

  update(dt: number, lamps: LampField, x: number, z: number, onStair: boolean): number {
    const room = (dr: number) => (lamps.level(dr, 0, 0, 0) + lamps.level(dr, 0, 0, 1)) / 2 + lamps.other(dr);
    const own = room(0), prev = room(-1), next = room(1);
    const near = own + (prev + next) * 0.04;
    const across = x > 0 ? next : prev;
    const hall = (own + across) * 0.16;
    const w = onStair ? 1 : ss(A - 0.8, A + 0.8, Math.abs(x));
    let e = near + (hall - near) * w;
    // 横通路はさらに暗い
    const zl = Math.abs(z - D * Math.round(z / D));
    if (Math.abs(x) > A && zl > HALL_HW - 0.2) e *= 1 - 0.45 * ss(HALL_HW - 0.2, HALL_HW + 0.8, zl);
    const target = Math.min(MAX, Math.max(MIN, Math.pow(Math.max(e, 0.01), -STRENGTH)));
    if (this.first) { this.first = false; this.value = target; return target; }
    this.value += (target - this.value) * (1 - Math.exp(-dt / (target > this.value ? TO_DARK : TO_LIGHT)));
    return this.value;
  }
  /** 離れた場所へ移ったときは、すぐに慣れた状態から */
  reset() { this.first = true; }
}
