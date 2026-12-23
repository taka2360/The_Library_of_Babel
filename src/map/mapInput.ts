import { smooth } from '../util/math';
import { ladderBox, ladderU } from './hud/ladder';
import type { Map3D } from './Map3D';
import type { Zoom } from './zoom';

// 立体マップの操作と、それで決まる視点（向き・ずらし）。

const YAW0 = -0.62, PITCH0 = 1.12;

export type MapAction = 'view' | 'close' | 'retreat' | 'home' | 'max';

export interface MapInputHost {
  readonly isOpen: boolean;
  readonly m3: Pick<Map3D, 'whole' | 'hyperA' | 'binding'> | null;
  action(k: MapAction): void;
}

export class MapInput {
  yaw = YAW0; pitch = PITCH0;
  /** 注視点の、現在地からのずれ（m） */
  panX = 0; panZ = 0;
  private yawV = 0;
  /** 4 次元の回転の、直前の速さ（ラジアン/秒）と、その時刻 */
  private spin = { x: 0, y: 0, t: 0 };
  /** 最後に触れてからの秒数 */
  private idle = 0;
  private drag: { x: number; y: number; ladder: boolean; pan: boolean } | null = null;
  private pinch: number | null = null;

  constructor(cv: HTMLCanvasElement, private zoom: Zoom, private host: MapInputHost) { this.bind(cv); }

  /** 視点を下げる角度（pitch から引く）。近景と、図書館の全体を見るとき */
  private get lowAngle() {
    return 0.56 * (1 - smooth(2.2, 4.6, this.zoom.Z + Math.log10(Math.max(1, this.zoom.W)))) + 0.52 * (this.host.m3?.whole ?? 0);
  }
  /** 実際に描く俯角。近くでは低く構えて塔の側面を見せ、引くにつれて見下ろす */
  get tilt() { return this.pitch - this.lowAngle; }
  /** 図書館の全体が見えているあいだ、ふつうのドラッグは 4 次元の回転になる */
  get fourth() { return (this.host.m3?.whole ?? 0) > 0.6; }
  zoomBy(du: number) { this.zoom.by(du); this.idle = 0; }
  center() { this.panX = this.panZ = 0; }
  face() { this.yaw = YAW0; this.pitch = PITCH0; }
  /** 回る勢いも止める */
  still() { this.yawV = 0; this.idle = 0; }

  /** 慣性と、放っておくとゆっくり回る動き */
  update(dt: number) {
    this.idle += dt;
    if (!this.drag) {
      this.yaw += this.yawV * dt;
      this.yawV *= Math.exp(-dt * 3);
      const auto = this.idle > 3 ? Math.min(1, (this.idle - 3) / 3) * (this.zoom.Z > 1.2 ? 0.05 : 0.018) : 0;
      this.yaw += auto * dt;
    }
  }
  clampPitch() {
    // 竪穴の中では、すり鉢の縁より低くは下がれない
    const low = this.lowAngle, m = this.host.m3, floor = 0.08 + 0.76 * (m ? m.hyperA * (1 - m.whole) : 0);
    this.pitch = Math.min(1.5 + low, Math.max(floor + low, this.pitch));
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
      this.still(); this.host.m3?.binding.fling(0, 0);
      if (ladder) { this.zoom.setRetreat(false); this.zoom.goalU = null; this.zoom.targetU = ladderU(this.zoom, e.offsetY); }
    });
    cv.addEventListener('pointermove', (e) => {
      if (!this.drag || this.pinch !== null) return;
      if (this.drag.ladder) { this.zoom.targetU = ladderU(this.zoom, e.offsetY); return; }
      const dx = e.offsetX - this.drag.x, dy = e.offsetY - this.drag.y;
      this.drag.x = e.offsetX; this.drag.y = e.offsetY;
      this.idle = 0;
      if (this.fourth && !this.drag.pan) {
        const k = 0.0052, now = performance.now(), dt = Math.max(8, now - this.spin.t) / 1000;
        this.host.m3!.binding.drag(dx * k, -dy * k);
        this.spin = { x: (dx * k) / dt, y: (-dy * k) / dt, t: now };
      } else if (this.drag.pan && !this.fourth) this.panBy(dx, dy);
      else {
        this.yaw -= dx * 0.0062;
        this.yawV = -dx * 0.0062 * 60;
        this.pitch += dy * 0.005;
      }
    });
    const end = () => {
      // 止めてから離したなら、勢いは残さない
      const s = this.spin, cap = (v: number) => Math.max(-3, Math.min(3, v));
      if (this.drag && this.fourth && performance.now() - s.t < 60) this.host.m3!.binding.fling(cap(s.x), cap(s.y));
      this.spin = { x: 0, y: 0, t: 0 }; this.drag = null;
    };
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
    if (code === 'ArrowLeft') { this.yaw += 0.12; this.idle = 0; }
    if (code === 'ArrowRight') { this.yaw -= 0.12; this.idle = 0; }
    if (code === 'ArrowUp') { this.pitch += 0.08; this.idle = 0; }
    if (code === 'ArrowDown') { this.pitch -= 0.08; this.idle = 0; }
    if (code === 'Escape' || code === 'KeyM') this.host.action('close');
  }
}
