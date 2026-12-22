import * as THREE from 'three';
import { P, D, H, EYE, PLAYER_R, STAIR_R, STAIR_POST, STAIR_ENTRY } from '../world/layout';
import { slide, nearestStair, sdf } from './collision';
import { AutoWalk } from './autowalk';
import { Leap } from './leap';
import { TAU } from '../util/math';

/** 横の視野の下限と、そのために広げてよい縦の視野の上限（度） */
const MIN_HFOV = 50, MAX_VFOV = 90;
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

export interface Settings {
  headBob: boolean;
  fov: number;
  sensitivity: number;
}

/**
 * 一人称プレイヤー。位置は「基準セル (q, r, z)」＋そのセル内の局所座標で持つ（フローティングオリジン）。
 */
export class Player {
  q = 0; r = 0; z = 0;
  pos = new THREE.Vector3(-1.2, 0, 1.0); // 局所座標。y は足元の高さ（基準階の床 = 0）
  yaw = -0.35;
  pitch = 0.05;
  vel = new THREE.Vector2();
  onStair = false;
  stairC: [number, number] = [0, 0];
  theta = 0; // 螺旋上の角度（巻き戻さない）。STAIR_ENTRY で基準階の床
  bobPhase = 0;
  bob = 0;
  keys = new Set<string>();
  locked = false;
  /** マウスを固定できずに待っているあいだ。視点は、ポインタの動きについてくる */
  free = false;
  settings: Settings = { headBob: true, fov: 70, sensitivity: 1 };
  /** 漫歩（自動で歩き続ける） */
  auto = new AutoWalk();
  /** 跳ぶ・換気孔へ飛び降りる */
  leap = new Leap();
  /** 画面の左に置いた指の傾き（-1..1。y は手前が正）。run = 大きく倒している */
  stick = { x: 0, y: 0, run: false };
  /** 立ち止まっている秒数 */
  still = 0;
  /** 歩いた距離の合計（m） */
  travelled = 0;
  private breath = 0;
  /** foot: -1 = 左足、1 = 右足 */
  onStep?: (strength: number, foot: number) => void;
  onFloorChange?: () => void;

  constructor(private dom: HTMLElement) {
    addEventListener('keydown', (e) => { this.keys.add(e.code); });
    addEventListener('keyup', (e) => { this.keys.delete(e.code); });
    addEventListener('blur', () => this.keys.clear());
    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === this.dom;
      if (!this.locked) this.keys.clear();
    });
    addEventListener('mousemove', (e) => {
      if (!this.locked && !this.free) return;
      this.look(e.movementX, e.movementY, 0.0022);
    });
  }

  /** 視線を動かす。k = 1 px あたりの角度 */
  look(dx: number, dy: number, k: number) {
    const s = k * this.settings.sensitivity;
    this.yaw -= dx * s;
    this.pitch = THREE.MathUtils.clamp(this.pitch - dy * s, -1.45, 1.45);
  }
  /** 押したままの操作を、すべて離したことにする */
  release() { this.keys.clear(); this.stick.x = this.stick.y = 0; this.stick.run = false; }

  /** 断られることがある（pointerlockerror）。待つかどうかは main が決める */
  lock() { try { Promise.resolve(this.dom.requestPointerLock()).catch(() => {}); } catch { /* 固定できない環境 */ } }

  /** 現在の階（ホールの階段途中でも四捨五入した階） */
  get floor() { return this.z + Math.round(this.pos.y / H); }

  update(dt: number) {
    dt = Math.min(dt, 0.05);
    // 入力（前 = -Z 方向を yaw で回す）
    let fx = 0, fz = 0;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) fz -= 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) fz += 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) fx -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) fx += 1;
    let il = Math.hypot(fx, fz);
    if (il > 0) { fx /= il; fz /= il; }
    else { fx = this.stick.x; fz = this.stick.y; il = Math.hypot(fx, fz); }
    const run = this.stick.run || this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
    const speed = (run ? 2.7 : 1.35) * (this.onStair ? 0.75 : 1);
    if (il > 0) this.auto.stop();
    const cy = Math.cos(this.yaw), sy = Math.sin(this.yaw);
    let wx = fx * cy + fz * sy, wz = -fx * sy + fz * cy;
    const auto = this.auto.active;
    if (auto) [wx, wz] = this.auto.steer(this, dt);
    // 滑らかな加減速（漫歩では、ゆっくり歩きはじめる）
    // 宙に浮いているあいだは、向きを変えにくい
    if (!this.leap.away) {
      const k = 1 - Math.exp(-dt * (this.leap.lift > 0 ? 2.5 : auto ? 6 : 9));
      this.vel.x += (wx * speed - this.vel.x) * k;
      this.vel.y += (wz * speed - this.vel.y) * k;
    }
    if (this.leap.away) this.leap.update(this, dt, wx, wz);
    const away = this.leap.away;
    const dx = this.vel.x * dt, dz = this.vel.y * dt;
    const th0 = this.theta;

    if (away) { /* 動きは leap が決めた */ }
    else if (this.onStair) {
      this.stairMove(dx, dz);
      // 漫歩で螺旋を回るあいだは、体と一緒に視線も回る
      if (auto && this.onStair) this.yaw -= wrap(this.theta - th0);
    }
    else this.floorMove(dx, dz);
    if (!away) this.leap.hop(this, dt);

    // 基準セルの付け替え（局所座標を小さく保つ）
    while (this.pos.x > P / 2) { this.pos.x -= P; this.r++; if (this.onStair) this.stairC[0] -= P; }
    while (this.pos.x < -P / 2) { this.pos.x += P; this.r--; if (this.onStair) this.stairC[0] += P; }
    while (this.pos.z > D / 2) { this.pos.z -= D; this.q++; if (this.onStair) this.stairC[1] -= D; }
    while (this.pos.z < -D / 2) { this.pos.z += D; this.q--; if (this.onStair) this.stairC[1] += D; }

    // 頭の揺れと足音
    const air = this.leap.away || this.leap.lift > 0;
    const sp = this.leap.away ? 0 : Math.hypot(this.vel.x, this.vel.y);
    const prev = this.bobPhase;
    if (!air) this.bobPhase += sp * dt * 1.9;
    if (Math.floor(prev / Math.PI) !== Math.floor(this.bobPhase / Math.PI) && sp > 0.4) {
      this.onStep?.(Math.min(1, sp / 2.7), Math.floor(this.bobPhase / Math.PI) % 2 ? 1 : -1);
    }
    this.travelled += sp * dt;
    this.still = sp > 0.15 || air ? 0 : this.still + dt;
    // 立ち止まると、呼吸でごくわずかに揺れる
    this.breath += dt;
    const rest = Math.min(1, this.still / 2.5);
    const target = this.settings.headBob
      ? (air ? 0 : 1) * Math.sin(this.bobPhase * 2) * 0.022 * Math.min(1, sp / 1.3) + Math.sin(this.breath * 1.35) * 0.0045 * rest : 0;
    this.bob += (target - this.bob) * (1 - Math.exp(-dt * 12));
  }

  private floorMove(dx: number, dz: number) {
    const [nx, nz] = slide(this.pos.x, this.pos.z, dx, dz, PLAYER_R);
    // 螺旋階段の入口に踏み込んだか
    const [cx, cz] = nearestStair(this.pos.x, this.pos.z);
    const ox = this.pos.x - cx, oz = this.pos.z - cz;
    const dist = Math.hypot(ox, oz);
    const ang = Math.atan2(oz, ox);
    const toward = -(ox * dx + oz * dz) > 0.0002;
    if (dist < STAIR_R + PLAYER_R + 0.06 && Math.abs(wrap(ang - STAIR_ENTRY)) < 0.55 && toward) {
      this.onStair = true;
      this.stairC = [cx, cz];
      this.theta = STAIR_ENTRY + wrap(ang - STAIR_ENTRY);
      const rr = STAIR_R - 0.14;
      this.pos.x = cx + Math.cos(ang) * rr;
      this.pos.z = cz + Math.sin(ang) * rr;
      this.pos.y = ((this.theta - STAIR_ENTRY) / TAU) * H;
      return;
    }
    this.pos.x = nx; this.pos.z = nz; this.pos.y = 0;
  }

  private stairMove(dx: number, dz: number) {
    const [cx, cz] = this.stairC;
    const ox = this.pos.x - cx, oz = this.pos.z - cz;
    const a0 = Math.atan2(oz, ox);
    let nx = ox + dx, nz = oz + dz;
    let rr = Math.hypot(nx, nz);
    const a1 = Math.atan2(nz, nx);
    const rIn = STAIR_POST + 0.2, rOut = STAIR_R - 0.13;
    // 降り口: 入口の角度付近（1 回転ごと）で外へ踏み出した
    const rel = this.theta + wrap(a1 - a0) - STAIR_ENTRY;
    const k = Math.round(rel / TAU);
    if (rr > rOut && Math.abs(rel - k * TAU) < 0.42) {
      const ex = cx + (nx / rr) * (STAIR_R + PLAYER_R + 0.08);
      const ez = cz + (nz / rr) * (STAIR_R + PLAYER_R + 0.08);
      if (sdf(ex, ez) >= PLAYER_R) {
        this.onStair = false;
        this.z += k;
        this.pos.set(ex, 0, ez);
        this.onFloorChange?.();
        return;
      }
    }
    rr = THREE.MathUtils.clamp(rr, rIn, rOut);
    nx = Math.cos(a1) * rr; nz = Math.sin(a1) * rr;
    this.theta += wrap(a1 - a0);
    // 基準階の付け替え（ヒステリシスつき）
    if (this.theta - STAIR_ENTRY > TAU * 0.85) { this.theta -= TAU; this.z++; this.onFloorChange?.(); }
    if (this.theta - STAIR_ENTRY < -TAU * 0.25) { this.theta += TAU; this.z--; this.onFloorChange?.(); }
    this.pos.x = cx + nx; this.pos.z = cz + nz;
    this.pos.y = ((this.theta - STAIR_ENTRY) / TAU) * H;
  }

  applyCamera(cam: THREE.PerspectiveCamera) {
    cam.position.set(this.pos.x, this.pos.y + EYE + this.bob + this.leap.lift - this.leap.crouch - (this.settings.headBob ? this.leap.dip : 0), this.pos.z);
    cam.rotation.set(this.pitch, this.yaw, 0, 'YXZ');
    // 縦長の画面では、横の視野が狭くなりすぎないように広げる
    const wide = 2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(MIN_HFOV / 2)) / cam.aspect);
    const fov = Math.max(this.settings.fov, Math.min(MAX_VFOV, THREE.MathUtils.radToDeg(wide)));
    if (cam.fov !== fov) { cam.fov = fov; cam.updateProjectionMatrix(); }
  }
}
