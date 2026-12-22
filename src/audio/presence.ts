import { P } from '../world/layout';
import { hash01 } from '../util/random';
import { laneZ } from '../player/autowalk';
import { distanceTo, Listener, Spot, spotAt } from './spatial';
import type { Ambience } from './ambience';

// 気配。人は決して現れず、音だけがある。
//  ・通りすがり … 上下の階や隣の回廊を、道筋どおりに歩いていく足音
//  ・ついてくる足音 … こちらの足音にわずかに遅れて聞こえる。止まると、1〜3 歩遅れて止む

/** 通りすがりなどの間隔（秒） */
const EVENT_EVERY = [45, 110];
/** ついてくる足音が始まるまでに歩く秒数 */
const FOLLOW_EVERY = [420, 900];
const FOLLOW_FOR = [45, 85];
/** 後ろをどれだけ離れて歩くか（m）。これより近づいたら消える */
const FOLLOW_GAP = 21, FOLLOW_VANISH = 1.5 * P;

/** 歩幅（m）。自分の足音（controls.ts の π / 1.9）と揃える */
const STRIDE = Math.PI / 1.9, WALK = 1.3;

const between = ([a, b]: number[]) => a + Math.random() * (b - a);

interface Walk { t: number; next: number; x: number; dir: number; y: number; q: number; r0: number; z: number; side: number; left: number; stair: number }

export class Presence {
  private nextEvent = 14 + Math.random() * 16;
  private walk: Walk | null = null;
  private trail: Spot[] = [];
  private followIn = between(FOLLOW_EVERY);
  private follow: { left: number; lag: number; quiet: number; owed: number; next: number; at: Spot } | null = null;
  private pending: { t: number; at: Spot; s: number }[] = [];
  private t = 0;

  constructor(private a: Ambience) {}

  get following() { return !!this.follow; }
  /** 開発用 */
  startFollow() { if (this.trail.length > 8) this.follow = { left: between(FOLLOW_FOR), lag: 0.34, quiet: 0, owed: 0, next: 0, at: this.trail[0] }; return !!this.follow; }
  startWalk(l: Listener) { this.beginWalk(l); }

  /** 自分の足音のたびに呼ぶ */
  onOwnStep(l: Listener, strength: number) {
    this.trail.push(spotAt(l, l.x, l.y - 1.6, l.w));
    if (this.trail.length > 60) this.trail.shift();
    const f = this.follow;
    if (!f) return;
    const at = this.behind(l);
    if (!at) return;
    f.at = at;
    f.quiet = 0;
    f.owed = 1 + Math.floor(Math.random() * 3); // 止まったときに余分に鳴る歩数
    f.lag += (0.24 + Math.random() * 0.24 - f.lag) * 0.35;
    this.pending.push({ t: this.t + f.lag, at, s: strength });
  }

  /** 自分が通った道の、FOLLOW_GAP だけ後ろの地点 */
  private behind(l: Listener): Spot | null {
    for (let i = this.trail.length - 1; i >= 0; i--) if (distanceTo(l, this.trail[i]) > FOLLOW_GAP) return this.trail[i];
    return null;
  }

  update(l: Listener, dt: number, moving: boolean) {
    this.t += dt;
    this.updateFollow(l, dt, moving);
    if (this.walk) this.updateWalk(l, dt);
    this.nextEvent -= dt;
    if (this.nextEvent > 0) return;
    this.nextEvent = between(EVENT_EVERY);
    const kind = Math.random();
    if (kind < 0.55) { if (!this.walk && !this.follow) this.beginWalk(l); return; }
    // 2〜4 室離れたどこか
    const dir = Math.random() < 0.5 ? 1 : -1;
    const at: Spot = {
      q: l.q + (Math.random() < 0.3 ? dir : 0), r: l.r + dir * (2 + Math.floor(Math.random() * 3)), z: l.z + Math.floor(Math.random() * 3) - 1,
      x: Math.random() * 4 - 2, y: 1, w: Math.random() * 4 - 2,
    };
    if (kind < 0.78) this.a.pages(at, 1 + Math.floor(Math.random() * 3));
    else if (kind < 0.9) this.a.thump(0.9, at);
    else this.a.door(at);
  }

  private updateFollow(l: Listener, dt: number, moving: boolean) {
    this.pending = this.pending.filter((p) => { if (p.t > this.t) return true; this.a.step(p.s * 0.85, { at: p.at }); return false; });
    const f = this.follow;
    if (!f) {
      if (moving) this.followIn -= dt;
      if (this.followIn <= 0 && this.behind(l)) {
        this.followIn = between(FOLLOW_EVERY);
        this.follow = { left: between(FOLLOW_FOR), lag: 0.34, quiet: 0, owed: 0, next: 0, at: this.trail[0] };
      }
      return;
    }
    f.left -= dt;
    if (!moving) {
      // こちらが止まったあとの、余分な数歩
      f.quiet += dt;
      f.next -= dt;
      if (f.owed > 0 && f.quiet > 0.5 && f.next <= 0) { f.owed--; f.next = STRIDE / WALK * (0.95 + Math.random() * 0.15); this.a.step(0.42, { at: f.at }); }
    }
    // 振り返って近づくと、もういない。長く止まっても、いつのまにか消えている
    if (f.left <= 0 || f.quiet > 14 || distanceTo(l, f.at) < FOLLOW_VANISH) this.follow = null;
  }

  private beginWalk(l: Listener) {
    // 上か下の階、または隣の回廊。同じ回廊の同じ階には現れない
    const other = Math.random() < 0.72 ? { z: Math.random() < 0.6 ? 1 : -1, q: 0 } : { z: 0, q: Math.random() < 0.5 ? 1 : -1 };
    const dir = Math.random() < 0.5 ? 1 : -1;
    this.walk = {
      t: 0, next: 0, x: l.x - dir * (9 + Math.random() * 7), dir, y: 0, q: l.q + other.q, r0: l.r, z: l.z + other.z,
      side: Math.random() < 0.5 ? 1 : -1, left: 14 + Math.random() * 16, stair: 0,
    };
  }
  private updateWalk(l: Listener, dt: number) {
    const w = this.walk!;
    w.left -= dt;
    if (w.left <= 0) { this.walk = null; return; }
    w.x += w.dir * WALK * dt;
    w.next -= dt;
    if (w.next > 0) return;
    w.next = STRIDE / WALK * (0.97 + Math.random() * 0.06);
    w.t++;
    const r = Math.round(w.x / P), x = w.x - r * P;
    this.a.step(0.75, { at: { q: w.q, r: w.r0 + r, z: w.z, x, y: 0.05, w: w.side * laneZ(x) } });
  }
}

/** 湿った室のどこかで落ちる水滴の位置 */
export function dripSpot(q: number, r: number, z: number, n: number): Spot {
  const a = hash01(q, r, z, 700 + n) * Math.PI * 2, rad = 1.8 + hash01(q, r, z, 720 + n) * 1.2;
  return { q, r, z, x: Math.cos(a) * rad, y: 0.05, w: Math.sin(a) * rad };
}
