import { hash01 } from '../world/layout';

// 図書館の紋: 換気孔を真上から覗いた、どこまでも下へ続く六角形の版画。
// 読み込み中は外側の階から順に彫り進み、終わるとゆっくり落ちつづける。

const LEVELS = 15;
const TICKS = 32;           // 一段に三十二冊
const OPEN = [0, 3];        // 0° と 180° の辺はホールへの口（棚がない）
const TAU = Math.PI * 2;
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const still = matchMedia('(prefers-reduced-motion: reduce)');

export class Emblem {
  /** 彫り上がった割合 0..1（読み込みの進み具合） */
  progress = 0;
  private shown = 0;
  private fall = 0;
  private raf = 0;
  private last = 0;
  private c: CanvasRenderingContext2D;

  constructor(private cv: HTMLCanvasElement) { this.c = cv.getContext('2d')!; }

  /** 見えているあいだだけ動かす */
  run(on: boolean) {
    cancelAnimationFrame(this.raf);
    if (!on) return;
    this.last = performance.now();
    const step = (t: number) => {
      this.raf = requestAnimationFrame(step);
      if (t - this.last < 30) return; // 毎秒 30 枚で足りる
      const dt = Math.min(0.1, (t - this.last) / 1000);
      this.last = t;
      this.shown += (this.progress - this.shown) * (1 - Math.exp(-dt * 3));
      if (this.shown > 0.97 && !still.matches) this.fall += dt * 0.05;
      this.draw();
    };
    this.raf = requestAnimationFrame(step);
  }

  private draw() {
    const dpr = Math.min(devicePixelRatio, 2), w = this.cv.clientWidth, h = this.cv.clientHeight;
    if (!w || !h) return;
    if (this.cv.width !== Math.round(w * dpr) || this.cv.height !== Math.round(h * dpr)) {
      this.cv.width = Math.round(w * dpr); this.cv.height = Math.round(h * dpr);
    }
    const c = this.c, R = Math.min(w, h) * 0.49;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, w, h);
    c.translate(w / 2, h / 2);
    // 底の見えない底の、かすかな光
    const g = c.createRadialGradient(0, 0, 0, 0, 0, R * 0.36);
    g.addColorStop(0, `rgba(255,222,160,${0.34 * this.shown})`); g.addColorStop(1, 'rgba(255,222,160,0)');
    c.fillStyle = g; c.beginPath(); c.arc(0, 0, R * 0.36, 0, TAU); c.fill();
    c.lineCap = 'butt';
    const whole = Math.floor(this.fall), f = this.fall - whole;
    for (let k = LEVELS; k >= 0; k--) {
      const z = k - f;
      const r = R / (1 + Math.max(-0.6, z) * 0.42), r1 = R / (1 + (z + 1) * 0.42);
      if (r > R * 1.001 && z < 0) { this.level(r, r1, k + whole, clamp01(1 + z) * 0.9, 1); continue; }
      const cut = clamp01(this.shown * (LEVELS + 3) - k * 0.9);
      if (cut > 0) this.level(r, r1, k + whole, 0.9 * Math.pow(0.93, z) , cut);
    }
  }

  /** 一つの階。r = 手すりの縁、r1 = 一つ下の階の縁 */
  private level(r: number, r1: number, id: number, a: number, cut: number) {
    const c = this.c;
    if (a < 0.01) return;
    const at = (i: number, rr: number): [number, number] => [Math.cos((i + 0.5) * TAU / 6) * rr, Math.sin((i + 0.5) * TAU / 6) * rr];
    const ring = (rr: number, w: number, al: number) => {
      const per = rr * 6;
      c.lineWidth = w; c.strokeStyle = `rgba(226,190,126,${al * a})`;
      if (cut < 1) c.setLineDash([per * cut, per]);
      c.beginPath();
      for (let i = 0; i < 6; i++) { const [x, y] = at(i, rr); if (i) c.lineTo(x, y); else c.moveTo(x, y); }
      c.closePath(); c.stroke(); c.setLineDash([]);
    };
    const gap = r - r1;
    ring(r, Math.max(0.5, Math.min(1.5, r * 0.006)), 0.95);
    if (gap > 5) ring(r - gap * 0.1, 0.6, 0.45);
    if (gap < 3) return;
    // 隅の柱
    c.strokeStyle = `rgba(226,190,126,${0.32 * a * cut})`; c.lineWidth = 0.7;
    c.beginPath();
    for (let i = 0; i < 6; i++) { const [x, y] = at(i, r), [u, v] = at(i, r1); c.moveTo(x, y); c.lineTo(x + (u - x) * cut, y + (v - y) * cut); }
    c.stroke();
    // 四つの壁に並ぶ本の背。長さが一冊ずつ違う
    if (gap < 7) return;
    c.strokeStyle = `rgba(226,190,126,${0.42 * a})`; c.lineWidth = Math.min(1, r * 0.006);
    c.beginPath();
    for (let s = 0; s < 6; s++) {
      const [ax, ay] = at(s - 1, r), [bx, by] = at(s, r), side = s % 6;
      const inx = -Math.cos(s * TAU / 6), iny = -Math.sin(s * TAU / 6);
      if (OPEN.includes(side)) {
        // 口: 扉の枠だけ
        for (const t of [0.36, 0.64]) {
          const x = ax + (bx - ax) * t, y = ay + (by - ay) * t;
          c.moveTo(x + inx * gap * 0.12, y + iny * gap * 0.12); c.lineTo(x + inx * gap * 0.62 * cut, y + iny * gap * 0.62 * cut);
        }
        continue;
      }
      for (let i = 0; i < TICKS * cut; i++) {
        const t = 0.12 + (0.76 * (i + 0.5)) / TICKS, x = ax + (bx - ax) * t, y = ay + (by - ay) * t;
        const l = gap * (0.3 + 0.34 * hash01(id, s, i));
        c.moveTo(x + inx * gap * 0.14, y + iny * gap * 0.14); c.lineTo(x + inx * (gap * 0.14 + l), y + iny * (gap * 0.14 + l));
      }
    }
    c.stroke();
  }
}
