import { D, H, HALL_HW, A, CEIL, EYE, P, PASS, PASS_DOOR, PLAYER_R, RAIL_H, SHAFT_A } from '../world/layout';
import { hexMax, sdf } from './collision';
import type { Player } from './controls';

// 跳ぶ・換気孔へ飛び降りる。
//   ground … 床や階段の上。跳んだ高さ（lift）だけをここで持つ
//   vault  … 手すりを乗り越えている
//   fall   … 換気孔を落ちている。底はないので、止まるには手すりにつかまる
//   brake  … つかまる階を決めて、そこへ向けて減速している
//   climb  … つかまった手すりを乗り越えて、その階の床へ戻っている

const G = 9.8;
/** 跳び上がる速さ（高さ約 0.5 m） */
const JUMP = 3.1;
/** 落ちる速さの上限。床の縁が毎秒 3 回を超えて目の前を通ると、明滅になってしまうので、それより遅く抑える */
const TERMINAL = 8.5;
/** つかまるときの減速 */
const BRAKE = 14;
/** 手すりに届く距離（孔の中心から辺へ測った、体の中心まで） */
const REACH = SHAFT_A + 0.09 + PLAYER_R + 0.2;
/** 手すりの上を越えるときの足の高さ、つかまったときの足の高さ（床から） */
const OVER = RAIL_H + 0.05, HANG = -0.45;
/** 孔の中で体の中心が動ける範囲と、手すりの外に降り立つ位置（中心から辺へ） */
const INNER = 0.98, OUTER = SHAFT_A + 0.09 + PLAYER_R + 0.12;
const VAULT_SEC = 0.8, CLIMB_SEC = 1.05;
/** 乗り越えるあいだ、天井の縁に頭が当たらないように屈む深さ */
const CROUCH = 0.6;

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const ease = (t: number) => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

type State = 'ground' | 'vault' | 'fall' | 'brake' | 'climb';
/** 六角形の辺: 外向きの法線と、辺に沿った位置 */
interface Side { nx: number; nz: number; t: number }

/** 頭の上の空き（床から）。横通路と小扉は低い */
function headroom(x: number, z: number) {
  const hx = x - P * Math.floor(x / P), zl = Math.abs(z - D * Math.round(z / D));
  if (hx < A || hx > P - A || zl < HALL_HW - 0.35) return CEIL;
  return zl < HALL_HW + 0.45 ? PASS_DOOR.h : PASS.h;
}

export class Leap {
  state: State = 'ground';
  /** 足元の床や段からの高さ（ground のときだけ使う） */
  lift = 0;
  /** 上向きの速さ */
  vy = 0;
  /** 屈んでいる深さと、着地の沈みこみ */
  crouch = 0;
  dip = 0;
  private p = 0;
  /** つかまる高さ（足元。基準階の床から） */
  private rest = 0;
  private side: Side = { nx: 1, nz: 0, t: 0 };
  private from = { x: 0, y: 0, z: 0 };
  onEvent?: (e: 'jump' | 'land' | 'vault' | 'fall' | 'grab', strength: number) => void;

  /** 床や階段から離れて、換気孔の側にいるか */
  get away() { return this.state !== 'ground'; }
  get falling() { return this.state === 'fall' || this.state === 'brake'; }
  /** 落ちる速さ（0..1） */
  get rush() { return this.falling ? clamp(-this.vy / TERMINAL, 0, 1) : 0; }
  /** いま跳ぶ釦を押すと起きること */
  action(p: Player): 'jump' | 'vault' | 'grab' | null {
    if (this.state === 'fall') return 'grab';
    if (this.away) return null;
    return this.facingRail(p) ? 'vault' : 'jump';
  }

  reset() { this.state = 'ground'; this.lift = this.vy = this.crouch = this.dip = this.p = 0; }

  press(p: Player) {
    const a = this.action(p);
    if (a === 'grab') {
      // 無理なく止まれる、いちばん近い階
      const stop = (this.vy * this.vy) / (2 * BRAKE);
      this.rest = Math.floor((p.pos.y - HANG - stop) / H) * H + HANG;
      this.state = 'brake';
    }
    else if (a === 'vault') this.vault(p);
    else if (a === 'jump' && this.lift === 0) { this.vy = JUMP; this.lift = 1e-4; this.onEvent?.('jump', 0.6); }
  }

  /** 手すりのそばで、孔のほうを向いているか（歩いているときは、進む向きで見る） */
  private facingRail(p: Player) {
    const { x, z } = p.pos;
    if (p.onStair || hexMax(x, z) > REACH) return false;
    const l = Math.hypot(x, z) || 1, v = Math.hypot(p.vel.x, p.vel.y);
    const [dx, dz] = v > 0.5 ? [p.vel.x / v, p.vel.y / v] : [-Math.sin(p.yaw), -Math.cos(p.yaw)];
    return -(x * dx + z * dz) / l > 0.6;
  }

  /** (dx, dz) の向きにいちばん近い辺 */
  private sideToward(dx: number, dz: number, x: number, z: number, lim: number): Side {
    let best = -Infinity, s: Side = { nx: 1, nz: 0, t: 0 };
    for (let i = 0; i < 6; i++) {
      const nx = Math.cos((i * Math.PI) / 3), nz = Math.sin((i * Math.PI) / 3), d = nx * dx + nz * dz;
      if (d > best) { best = d; s = { nx, nz, t: clamp(-nz * x + nx * z, -lim, lim) }; }
    }
    return s;
  }
  private put(p: Player, r: number, t: number, y: number) {
    const s = this.side;
    p.pos.set(s.nx * r - s.nz * t, y, s.nz * r + s.nx * t);
  }

  private vault(p: Player) {
    const { x, z } = p.pos;
    this.side = this.sideToward(x, z, x, z, 0.45);
    this.begin(p, 'vault');
    this.from.y = this.lift;
    this.lift = this.vy = 0;
    p.auto.stop();
    this.onEvent?.('vault', 0.7);
  }
  private begin(p: Player, s: 'vault' | 'climb') {
    this.state = s; this.p = 0;
    this.from = { x: p.pos.x, y: p.pos.y, z: p.pos.z };
    p.vel.set(0, 0);
  }

  /** 床や階段の上: 跳んだ高さだけを進める */
  hop(p: Player, dt: number) {
    if (this.lift > 0) {
      // 手すりへ向かって跳んだら、そのまま乗り越える
      if (Math.hypot(p.vel.x, p.vel.y) > 0.5 && this.facingRail(p)) { this.vault(p); return; }
      this.vy -= G * dt;
      this.lift += this.vy * dt;
      const room = p.onStair ? CEIL : headroom(p.pos.x, p.pos.z);
      const top = Math.max(0, room - EYE - 0.12);
      if (this.lift > top) { this.lift = top; this.vy = Math.min(this.vy, 0); }
      if (this.lift <= 0) this.land();
    }
    this.settle(dt, 0);
  }
  private land() {
    const v = -this.vy;
    this.lift = this.vy = 0;
    this.dip = Math.min(0.1, v * 0.025);
    this.onEvent?.('land', Math.min(1, v / 3.5));
  }
  private settle(dt: number, crouch: number) {
    this.crouch += (crouch - this.crouch) * (1 - Math.exp(-dt * 9));
    this.dip *= Math.exp(-dt * 8);
  }

  /** 換気孔の側にいるあいだの動き。(wx, wz) は進みたい向き */
  update(p: Player, dt: number, wx: number, wz: number) {
    const s = this.side, f = this.from;
    const r0 = f.x * s.nx + f.z * s.nz, t0 = -s.nz * f.x + s.nx * f.z;
    if (this.state === 'vault') {
      this.p += dt / VAULT_SEC;
      const up = ease(this.p / 0.5), over = ease((this.p - 0.25) / 0.75);
      this.put(p, mix(r0, 0.86, over), mix(t0, s.t, up), mix(f.y, OVER, up));
      this.settle(dt, CROUCH);
      if (this.p >= 1) { this.state = 'fall'; this.vy = -0.4; this.onEvent?.('fall', 1); }
      return;
    }
    if (this.state === 'climb') {
      this.p += dt / CLIMB_SEC;
      const up = ease(this.p / 0.55), over = ease((this.p - 0.35) / 0.5), down = ease((this.p - 0.72) / 0.28);
      this.put(p, mix(r0, OUTER, over), mix(t0, s.t, over), mix(mix(f.y, OVER, up), 0, down));
      this.settle(dt, this.p < 0.8 ? CROUCH : 0);
      if (this.p >= 1) { p.pos.y = 0; this.state = 'ground'; this.vy = -2; this.land(); }
      return;
    }
    // 落下: 速いほど風に支えられて、一定の速さに落ち着く
    this.vy -= G * (1 - (this.vy / TERMINAL) ** 2) * dt;
    let step = -this.vy * dt, held = false;
    if (this.state === 'brake') {
      const rest = Math.max(0, p.pos.y - this.rest);
      const v = Math.min(-this.vy, Math.sqrt(2 * BRAKE * rest));
      this.vy = -v;
      step = Math.min(v * dt, rest);
      held = rest - step < 0.012;
      if (held) step = rest;
    }
    p.pos.y -= step;
    // 孔の中では、少しだけ体を寄せられる
    const k = 1 - Math.exp(-dt * 2.5);
    p.vel.x += (wx * 0.9 - p.vel.x) * k; p.vel.y += (wz * 0.9 - p.vel.y) * k;
    p.pos.x += p.vel.x * dt; p.pos.z += p.vel.y * dt;
    if (this.state === 'brake') {
      // つかまる辺（見ているほう）へ寄る
      const e = this.sideToward(-Math.sin(p.yaw), -Math.cos(p.yaw), p.pos.x, p.pos.z, 0.45), b = 1 - Math.exp(-dt * 5);
      const r = p.pos.x * e.nx + p.pos.z * e.nz;
      p.pos.x += e.nx * (INNER - r) * b; p.pos.z += e.nz * (INNER - r) * b;
    }
    for (let it = 0; it < 2; it++) for (let i = 0; i < 6; i++) {
      const nx = Math.cos((i * Math.PI) / 3), nz = Math.sin((i * Math.PI) / 3), over = p.pos.x * nx + p.pos.z * nz - INNER;
      if (over > 0) { p.pos.x -= nx * over; p.pos.z -= nz * over; }
    }
    // 基準階の付け替え
    while (p.pos.y < -H * 0.5) { p.pos.y += H; this.rest += H; p.z--; p.onFloorChange?.(); }
    this.settle(dt, 0);
    if (held) this.climb(p);
  }

  /** つかまった階の床へ上がる。椅子などでふさがっていない所を、向いている辺から順に探す */
  private climb(p: Player) {
    this.vy = 0;
    const { x, z } = p.pos;
    let found: Side | null = null;
    for (const turn of [0, 1, -1, 2, -2, 3]) {
      const a = p.yaw + (turn * Math.PI) / 3, s = this.sideToward(-Math.sin(a), -Math.cos(a), x, z, 0.45);
      const t = [s.t, 0, 0.45, -0.45].find((t) => sdf(s.nx * OUTER - s.nz * t, s.nz * OUTER + s.nx * t) >= PLAYER_R);
      if (t !== undefined) { found = { ...s, t }; break; }
    }
    this.side = found ?? this.sideToward(-Math.sin(p.yaw), -Math.cos(p.yaw), x, z, 0.45);
    this.begin(p, 'climb');
    this.onEvent?.('grab', 1);
  }
}

/** 換気孔の上や手すり際にいるとき、その階の床の上の、いちばん近い位置 */
export function onFloor(x: number, z: number): [number, number] {
  const d = hexMax(x, z);
  if (d >= SHAFT_A + 0.09 + PLAYER_R) return [x, z];
  return d < 0.05 ? [-OUTER, 0] : [(x / d) * OUTER, (z / d) * OUTER];
}
