import { clamp, smooth } from '../util/math';
import { ladderBox, ladderU } from './hud/ladder';
import { WHOLES } from './layers/weave';
import type { Map3D } from './Map3D';
import { nearestWhole } from './nest';
import { Rot4 } from './rot4';
import type { Zoom } from './zoom';

// 立体マップの操作と、それで決まる視点（向き・ずらし・四次元の回転）。

const YAW0 = -0.62, PITCH0 = 1.12;

export type MapAction = 'view' | 'close' | 'retreat' | 'home' | 'max';

export interface MapInputHost {
  readonly isOpen: boolean;
  readonly m3: Pick<Map3D, 'G' | 'whole' | 'hyperA'> | null;
  action(k: MapAction): void;
}

export class MapInput {
  yaw = YAW0; pitch = PITCH0;
  /** 注視点の、現在地からのずれ（m） */
  panX = 0; panZ = 0;
  /** 第Ⅶ層の四次元の回転（入れ子の全体ごとに一つ） */
  readonly rots = Array.from({ length: WHOLES }, () => new Rot4());
  private yawV = 0;
  /** 最後に触れてからの秒数 */
  private idle = 0;
  private moveT = 0;
  private drag: { x: number; y: number; ladder: boolean; pan: boolean } | null = null;
  private pinch: number | null = null;

  constructor(cv: HTMLCanvasElement, private zoom: Zoom, private host: MapInputHost) { this.bind(cv); }

  get rot4() { return this.rots[nearestWhole(this.host.m3?.G ?? 0) - 1]; }
  /** 第Ⅶ層では、ドラッグが四次元の回転になる */
  get in4d() { const m = this.host.m3; return (m?.hyperA ?? 0) > 0.5 && (m?.whole ?? 0) > 0.3; }
  /** 近景で視点を下げる角度（pitch から引く） */
  private get lowAngle() { return 0.56 * (1 - smooth(2.2, 4.6, this.zoom.Z + Math.log10(Math.max(1, this.zoom.W)))); }
  /** 実際に描く俯角。近くでは低く構えて断面の崖を見上げ、引くにつれて見下ろす */
  get tilt() { return this.pitch - this.lowAngle; }
  private axes() {
    const p = this.tilt, sy = Math.sin(this.yaw), cy = Math.cos(this.yaw), sp = Math.sin(p), cp = Math.cos(p);
    return { right: [cy, 0, -sy], up: [-sy * sp, cp, -cy * sp] };
  }

  zoomBy(du: number) { this.zoom.by(du); this.idle = 0; }
  center() { this.panX = this.panZ = 0; }
  face() { this.yaw = YAW0; this.pitch = PITCH0; for (const r of this.rots) r.reset(); }
  /** 回る勢いも止める */
  still() { this.yawV = 0; this.idle = 0; }

  /** 慣性と、放っておくとゆっくり回る動き */
  update(dt: number, time: number) {
    this.idle += dt;
    if (!this.drag) {
      this.yaw += this.yawV * dt;
      this.yawV *= Math.exp(-dt * 3);
      const auto = this.idle > 3 && !this.in4d ? Math.min(1, (this.idle - 3) / 3) * (this.zoom.Z > 1.2 ? 0.05 : 0.018) : 0;
      this.yaw += auto * dt;
    }
    // 四次元の回転。見えなくなった全体は、元の向きへ戻しておく
    const G = this.host.m3?.G ?? 0, whole = this.host.m3?.whole ?? 0, ax = this.axes();
    this.rots.forEach((r, i) => { if (G < i + 0.5 || G > i + 1.97) r.reset(); });
    if (whole > 0) this.rot4.update(dt, !!this.drag && this.in4d, clamp((this.idle - 2.5) / 3) * whole, time, ax.up, ax.right);
  }
  clampPitch() {
    const low = this.lowAngle;
    this.pitch = Math.min(1.5 + low, Math.max(0.08 + low, this.pitch));
  }

  private bind(cv: HTMLCanvasElement) {
    cv.addEventListener('wheel', (e) => {
      e.preventDefault();
      const dy = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaMode === 2 ? e.deltaY * 400 : e.deltaY;
      this.zoomBy(Math.max(-0.12, Math.min(0.12, dy * 0.00036)));
    }, { passive: false });
    cv.addEventListener('contextmenu', (e) => e.preventDefault());
    cv.addEventListener('pointerdown', (e) => {
      cv.setPointerCapture(e.pointerId);
      const L = ladderBox(this.zoom);
      const ladder = L.show && Math.abs(e.offsetX - L.x) < 30 && e.offsetY > L.y0 - 14 && e.offsetY < L.y1 + 14;
      this.drag = { x: e.offsetX, y: e.offsetY, ladder, pan: e.button === 2 || e.button === 1 || e.shiftKey };
      this.still(); this.rot4.hold(); this.moveT = performance.now();
      if (ladder) { this.zoom.setRetreat(false); this.zoom.goalU = null; this.zoom.targetU = ladderU(this.zoom, e.offsetY); }
    });
    cv.addEventListener('pointermove', (e) => {
      if (!this.drag || this.pinch !== null) return;
      if (this.drag.ladder) { this.zoom.targetU = ladderU(this.zoom, e.offsetY); return; }
      const dx = e.offsetX - this.drag.x, dy = e.offsetY - this.drag.y;
      this.drag.x = e.offsetX; this.drag.y = e.offsetY;
      this.idle = 0;
      if (this.drag.pan) this.panBy(dx, dy);
      else if (this.in4d) {
        const now = performance.now(), ax = this.axes();
        this.rot4.drag(dx, dy, ax.right, ax.up, (now - this.moveT) / 1000);
        this.moveT = now;
      } else {
        this.yaw -= dx * 0.0062;
        this.yawV = -dx * 0.0062 * 60;
        this.pitch += dy * 0.005;
      }
    });
    const end = () => { this.drag = null; };
    cv.addEventListener('pointerup', end);
    cv.addEventListener('pointercancel', end);
    // ピンチ（スマホ）
    const dist = (e: TouchEvent) => { const a = e.touches[0], b = e.touches[1]; return Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY); };
    cv.addEventListener('touchstart', (e) => { if (e.touches.length === 2) this.pinch = dist(e); }, { passive: true });
    cv.addEventListener('touchmove', (e) => {
      if (e.touches.length === 2 && this.pinch !== null) {
        const d = dist(e);
        this.zoomBy(-Math.log(d / this.pinch) * 0.08);
        this.pinch = d;
      }
    }, { passive: true });
    cv.addEventListener('touchend', (e) => { if (e.touches.length < 2) this.pinch = null; });
    addEventListener('keydown', (e) => { if (this.host.isOpen) this.key(e.code); });
  }

  private panBy(dx: number, dy: number) {
    if (this.zoom.Z > 6) return; // 天文的な縮尺では動かしても意味がない
    const m = Math.pow(10, this.zoom.Z);
    // 画面の右・奥（地面に投影）へ
    const rx = Math.cos(this.yaw), rz = -Math.sin(this.yaw);
    const fx = -Math.sin(this.yaw), fz = -Math.cos(this.yaw);
    const k = 1 / Math.max(0.35, Math.sin(this.tilt));
    this.panX += (-dx * rx + dy * fx * k) * m;
    this.panZ += (-dx * rz + dy * fz * k) * m;
  }

  private key(code: string) {
    if (code === 'Equal' || code === 'NumpadAdd') this.zoomBy(-0.04);
    if (code === 'Minus' || code === 'NumpadSubtract') this.zoomBy(0.04);
    if (code === 'KeyR') this.host.action('retreat');
    if (code === 'Digit0') this.host.action('home');
    if (code === 'Digit9') this.host.action('max');
    if (this.in4d && code.startsWith('Arrow')) {
      const d = { ArrowLeft: [-22, 0], ArrowRight: [22, 0], ArrowUp: [0, -22], ArrowDown: [0, 22] }[code]!, ax = this.axes();
      this.rot4.drag(d[0], d[1], ax.right, ax.up, 1 / 30); this.idle = 0;
      return;
    }
    if (code === 'ArrowLeft') { this.yaw += 0.12; this.idle = 0; }
    if (code === 'ArrowRight') { this.yaw -= 0.12; this.idle = 0; }
    if (code === 'ArrowUp') { this.pitch += 0.08; this.idle = 0; }
    if (code === 'ArrowDown') { this.pitch -= 0.08; this.idle = 0; }
    if (code === 'Escape' || code === 'KeyM') this.host.action('close');
  }
}
