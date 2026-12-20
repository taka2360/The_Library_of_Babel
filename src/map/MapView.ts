import {
  A, S, P, D, H, CEIL, HALL_HW, SHAFT_A, SHELF_DEPTH, SHELF_INNER_W, SHELF_WALLS, STAIR_X, STAIR_Z, STAIR_R,
  STAIR_POST, STAIR_STEPS, STAIR_ENTRY, BED_DOOR, SIDE_ROOM, PASS_DOOR, PASS, MIRROR, BOOKS_PER_SHELF, lampPositions,
} from '../world/layout';
import {
  LOG_BOOKS, LOG_ROOMS, LOG_SIDE, LOG_LIB_X, LOG_LIB_Z, LOG_LIB_Y, LANDMARKS, UNIVERSE_LOG, WALK_SPEED,
  sci, lengthText, durationText, niceLength, ratioText, BOOKS_PER_ROOM,
} from './scale';

// 製図風のマップ。黒地に白の極細線。
// ズームは「log10(1px あたりのメートル) = Z」をさらに対数にした U = log10(Z + 4) で持つ。
// こうすると、部屋の寸法から図書館全体（≈ 10^611,366 m）までをホイール数百回ぶんで行き来できる。

const ZMIN = Math.log10(0.006);
const LOG_P = Math.log10(P), LOG_D = Math.log10(D), LOG_H = Math.log10(H);
const INK = (a: number) => `rgba(236,230,218,${a})`;
const FONT = '"Hiragino Mincho ProN","Yu Mincho","YuMincho","Noto Serif JP",serif';
const MONO = '"Courier New",ui-monospace,monospace';
const LAMPS = lampPositions();

export interface MapPlayer { x: number; z: number; y: number; q: number; r: number; floor: number; yaw: number }

/** 検索で見つけた本。座標は巨大なので、現在地からの差を「符号 と log10(m)」で持つ */
export interface MapTarget { sx: number; lx: number; sz: number; lz: number; ld: number; floorText: string }

export class MapView {
  target: MapTarget | null = null;
  private goalU: number | null = null;
  el: HTMLElement;
  private cv: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private hatch: CanvasPattern | null = null;
  isOpen = false;
  U = Math.log10(Math.log10(0.02) + 4);
  private panX = 0; private panZ = 0; private panY = 0;
  private retreat = false;
  private drag: { x: number; y: number; rail: boolean; elev: boolean } | null = null;
  private pinch: number | null = null;
  player: MapPlayer = { x: 0, z: 0, y: 0, q: 0, r: 0, floor: 0, yaw: 0 };
  onClose?: () => void;
  standalone = false;
  private btns: Record<string, HTMLButtonElement> = {};
  // レイアウト（CSS px）
  private W = 0; private Hh = 0; private planW = 0; private railX = 0;

  constructor() {
    const st = document.createElement('style');
    st.textContent = `
      #map { position: fixed; inset: 0; z-index: 7; display: none; background: rgba(0,0,0,.94); touch-action: none; }
      #map.open { display: block; animation: mp-in .35s ease; }
      @keyframes mp-in { from { opacity: 0 } to { opacity: 1 } }
      #map canvas { position: absolute; inset: 0; width: 100%; height: 100%; cursor: grab; }
      #map .btns { position: absolute; left: 22px; bottom: 20px; display: flex; gap: 10px; flex-wrap: wrap; }
      #map button { background: rgba(0,0,0,.6); border: 1px solid rgba(236,230,218,.35); color: #ece6da; font: 11px ${FONT};
        letter-spacing: .25em; padding: 7px 14px; cursor: pointer; }
      #map button:hover, #map button.on { border-color: rgba(236,230,218,.9); }
    `;
    document.head.appendChild(st);
    this.el = document.createElement('div');
    this.el.id = 'map';
    this.cv = document.createElement('canvas');
    this.el.appendChild(this.cv);
    const bw = document.createElement('div');
    bw.className = 'btns';
    for (const [k, label] of [['retreat', 'ゆっくり後退する'], ['home', '現在地に戻る'], ['close', '閉じる（M）']]) {
      const b = document.createElement('button');
      b.textContent = label;
      b.addEventListener('click', () => this.action(k));
      bw.appendChild(b);
      this.btns[k] = b;
    }
    this.el.appendChild(bw);
    document.body.appendChild(this.el);
    this.ctx = this.cv.getContext('2d')!;
    this.bindInput();
  }

  private action(k: string) {
    if (k === 'retreat') { this.retreat = !this.retreat; this.btns.retreat.classList.toggle('on', this.retreat); this.btns.retreat.textContent = this.retreat ? '止める' : 'ゆっくり後退する'; }
    if (k === 'home') { this.setRetreat(false); this.goalU = null; this.U = Math.log10(Math.log10(0.02) + 4); this.panX = this.panZ = this.panY = 0; }
    if (k === 'close') this.close();
  }
  private setRetreat(v: boolean) { if (this.retreat !== v) this.action('retreat'); }

  /** 見つけた本が画面に収まる縮尺まで、ゆっくり引いていく */
  focusTarget() {
    if (!this.target) return;
    this.resize();
    this.panX = this.panZ = 0;
    const z = this.target.ld - Math.log10(Math.min(this.planW, this.Hh) * 0.32);
    this.goalU = Math.min(this.Umax, Math.max(this.Umin, this.uForZ(Math.max(ZMIN, z))));
  }

  open() { this.isOpen = true; this.el.classList.add('open'); this.btns.close.style.display = this.standalone ? 'none' : ''; }
  close() { if (!this.isOpen) return; this.isOpen = false; this.setRetreat(false); this.el.classList.remove('open'); this.onClose?.(); }

  // ───────── ズーム ─────────
  private get Umin() { return Math.log10(ZMIN + 4); }
  private get Umax() { return Math.log10(LOG_LIB_X - Math.log10(Math.max(200, this.planW * 0.6)) + 4); }
  get Z() { return Math.pow(10, Math.min(this.U, this.Umax)) - 4; }
  private setU(u: number) { this.U = Math.min(this.Umax, Math.max(this.Umin, u)); }
  private uForZ(z: number) { return Math.log10(z + 4); }

  private bindInput() {
    this.cv.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.setRetreat(false); this.goalU = null;
      const dy = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY;
      this.setU(this.U + dy * 0.00032);
    }, { passive: false });
    this.cv.addEventListener('pointerdown', (e) => {
      this.cv.setPointerCapture(e.pointerId);
      const rail = Math.abs(e.offsetX - this.railX) < 22 && e.offsetY > 70 && e.offsetY < this.Hh - 70;
      this.drag = { x: e.offsetX, y: e.offsetY, rail, elev: e.offsetX > this.planW };
      if (rail) { this.setRetreat(false); this.railTo(e.offsetY); }
    });
    this.cv.addEventListener('pointermove', (e) => {
      if (!this.drag || this.pinch !== null) return;
      if (this.drag.rail) { this.railTo(e.offsetY); return; }
      const m = Math.pow(10, this.Z);
      const dx = e.offsetX - this.drag.x, dy = e.offsetY - this.drag.y;
      this.drag.x = e.offsetX; this.drag.y = e.offsetY;
      if (this.Z > 6) return; // 天文的な縮尺では動かしても意味がない
      this.panX -= dx * m;
      if (this.drag.elev) this.panY += dy * m; else this.panZ += dy * m;
    });
    const end = () => { this.drag = null; };
    this.cv.addEventListener('pointerup', end);
    this.cv.addEventListener('pointercancel', end);
    // ピンチ（スマホ）
    this.cv.addEventListener('touchstart', (e) => { if (e.touches.length === 2) this.pinch = this.touchDist(e); }, { passive: true });
    this.cv.addEventListener('touchmove', (e) => {
      if (e.touches.length === 2 && this.pinch !== null) {
        const d = this.touchDist(e);
        this.setU(this.U - Math.log(d / this.pinch) * 0.06);
        this.pinch = d;
      }
    }, { passive: true });
    this.cv.addEventListener('touchend', (e) => { if (e.touches.length < 2) this.pinch = null; });
    addEventListener('keydown', (e) => {
      if (!this.isOpen) return;
      if (e.code === 'Equal' || e.code === 'NumpadAdd') this.setU(this.U - 0.03);
      if (e.code === 'Minus' || e.code === 'NumpadSubtract') this.setU(this.U + 0.03);
      if (e.code === 'KeyR') this.action('retreat');
      if (e.code === 'Digit0') this.action('home');
      if ((e.code === 'Escape' || e.code === 'KeyM') && !this.standalone) this.close();
    });
  }
  private touchDist(e: TouchEvent) { const a = e.touches[0], b = e.touches[1]; return Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY); }
  private railY(u: number) { const t = (u - this.Umin) / (this.Umax - this.Umin); return 90 + t * (this.Hh - 200); }
  private railTo(y: number) { const t = (y - 90) / (this.Hh - 200); this.setU(this.Umin + t * (this.Umax - this.Umin)); }

  // ───────── 描画 ─────────
  update(dt: number) {
    if (!this.isOpen) return;
    if (this.goalU !== null) {
      const d = this.goalU - this.U;
      this.setU(this.U + Math.sign(d) * Math.min(Math.abs(d), Math.max(0.004, Math.abs(d) * 1.4) * dt));
      if (Math.abs(this.goalU - this.U) < 1e-5 || this.retreat || this.drag) this.goalU = null;
    }
    if (this.retreat) {
      this.setU(this.U + dt * 0.085);
      if (this.U >= this.Umax - 1e-9) this.setRetreat(false);
    }
    this.draw();
  }

  private resize() {
    const dpr = Math.min(devicePixelRatio, 2);
    const w = innerWidth, h = innerHeight;
    if (this.cv.width !== Math.round(w * dpr) || this.cv.height !== Math.round(h * dpr)) {
      this.cv.width = Math.round(w * dpr); this.cv.height = Math.round(h * dpr);
      this.hatch = null;
    }
    this.W = w; this.Hh = h;
    const elevW = w < 700 ? 0 : Math.max(240, Math.min(420, w * 0.27));
    this.planW = w - elevW;
    this.railX = this.planW - 34;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (!this.hatch) {
      const c = document.createElement('canvas'); c.width = c.height = 7;
      const g = c.getContext('2d')!;
      g.strokeStyle = INK(0.22); g.lineWidth = 0.6;
      g.beginPath(); g.moveTo(0, 7); g.lineTo(7, 0); g.moveTo(-1, 1); g.lineTo(1, -1); g.moveTo(6, 8); g.lineTo(8, 6); g.stroke();
      this.hatch = this.ctx.createPattern(c, 'repeat');
    }
  }

  draw() {
    this.resize();
    const c = this.ctx;
    c.clearRect(0, 0, this.W, this.Hh);
    c.lineCap = 'round'; c.lineJoin = 'round';
    this.drawPlan();
    if (this.planW < this.W) this.drawElevation();
    this.drawRail();
    this.drawInfo();
  }

  // 平面図の座標変換
  private Zv = 0; private m = 1; private cX = 0; private cZ = 0; private sx0 = 0; private sy0 = 0;
  private X(x: number) { return this.sx0 + (x - this.cX) / this.m; }
  private Y(z: number) { return this.sy0 - (z - this.cZ) / this.m; }

  private drawPlan() {
    const c = this.ctx;
    this.Zv = this.Z;
    this.m = Math.pow(10, this.Zv);
    this.cX = this.player.x + this.panX; this.cZ = this.player.z + this.panZ;
    this.sx0 = this.planW / 2; this.sy0 = this.Hh / 2;
    c.save();
    c.beginPath(); c.rect(0, 0, this.planW, this.Hh); c.clip();
    const cellPx = P / this.m;
    if (cellPx > 55) this.planCells(cellPx);
    else if (cellPx > 14) this.planHexes();
    else if (cellPx > 3) this.planLines(cellPx);
    else this.fractal(this.planW, this.Hh, this.sx0, this.sy0, LOG_P, LOG_D, this.Zv, (0 - this.cX) / this.m, (0 + this.cZ) / this.m, LOG_LIB_X, LOG_LIB_Z, '室');
    this.landmarks();
    this.playerMark(cellPx);
    this.targetMark();
    c.restore();
    // 区切り線
    c.strokeStyle = INK(0.3); c.lineWidth = 0.6;
    c.beginPath(); c.moveTo(this.planW + 0.5, 0); c.lineTo(this.planW + 0.5, this.Hh); c.stroke();
  }

  private visRange() {
    const hw = (this.planW / 2) * this.m, hh = (this.Hh / 2) * this.m;
    return {
      r0: Math.floor((this.cX - hw) / P) - 1, r1: Math.ceil((this.cX + hw) / P) + 1,
      q0: Math.floor((this.cZ - hh) / D) - 1, q1: Math.ceil((this.cZ + hh) / D) + 1,
    };
  }

  /** 1 室ずつの製図 */
  private planCells(cellPx: number) {
    const c = this.ctx;
    const { r0, r1, q0, q1 } = this.visRange();
    const detail = cellPx > 260, fine = cellPx > 650;
    // 1) 石造部を全面ハッチング → 2) 空間を黒で抜く → 3) 線
    c.fillStyle = this.hatch!;
    c.fillRect(0, 0, this.planW, this.Hh);
    c.fillStyle = '#000';
    for (let q = q0; q <= q1; q++) for (let r = r0; r <= r1; r++) this.cellSpace(r * P, q * D);
    for (let q = q0; q <= q1; q++) for (let r = r0; r <= r1; r++) this.cellLines(r * P, q * D, detail, fine, cellPx);
    if (detail) this.dims();
  }

  private poly(pts: [number, number][], ox: number, oz: number) {
    const c = this.ctx;
    c.moveTo(this.X(ox + pts[0][0]), this.Y(oz + pts[0][1]));
    for (let i = 1; i < pts.length; i++) c.lineTo(this.X(ox + pts[i][0]), this.Y(oz + pts[i][1]));
    c.closePath();
  }
  private rect(ox: number, oz: number, x0: number, x1: number, z0: number, z1: number) {
    this.poly([[x0, z0], [x1, z0], [x1, z1], [x0, z1]], ox, oz);
  }
  private seg(ox: number, oz: number, x0: number, z0: number, x1: number, z1: number) {
    const c = this.ctx;
    c.moveTo(this.X(ox + x0), this.Y(oz + z0)); c.lineTo(this.X(ox + x1), this.Y(oz + z1));
  }
  private circ(ox: number, oz: number, x: number, z: number, r: number, a0 = 0, a1 = Math.PI * 2) {
    // 平面図は Z が上向きなので角度の向きが反転する
    const c = this.ctx;
    c.moveTo(this.X(ox + x + Math.cos(a0) * r), this.Y(oz + z + Math.sin(a0) * r));
    c.arc(this.X(ox + x), this.Y(oz + z), r / this.m, -a0, -a1, true);
  }

  private hexPts(ap: number): [number, number][] {
    const r = ap / Math.cos(Math.PI / 6);
    return Array.from({ length: 6 }, (_, i) => { const a = Math.PI / 6 + (i * Math.PI) / 3; return [Math.cos(a) * r, Math.sin(a) * r] as [number, number]; });
  }

  private cellSpace(ox: number, oz: number) {
    const c = this.ctx;
    c.beginPath();
    this.poly(this.hexPts(A), ox, oz);
    this.rect(ox, oz, A - 0.01, P - A + 0.01, -HALL_HW, HALL_HW);
    this.rect(ox, oz, PASS.x0, PASS.x1, HALL_HW - 0.01, D - HALL_HW + 0.01);
    this.rect(ox, oz, SIDE_ROOM.x0, SIDE_ROOM.x1, HALL_HW - 0.01, HALL_HW + SIDE_ROOM.depth);
    this.rect(ox, oz, SIDE_ROOM.x0, SIDE_ROOM.x1, -HALL_HW - SIDE_ROOM.depth, -HALL_HW + 0.01);
    c.fill();
  }

  private cellLines(ox: number, oz: number, detail: boolean, fine: boolean, cellPx: number) {
    const c = this.ctx;
    const lw = Math.min(1.1, 0.45 + cellPx / 900);
    // 壁（太め）
    c.strokeStyle = INK(0.92); c.lineWidth = lw * 1.3;
    c.beginPath();
    const hx = this.hexPts(A);
    for (let i = 0; i < 6; i++) {
      const a = hx[i], b = hx[(i + 1) % 6];
      const mid = Math.atan2((a[1] + b[1]) / 2, (a[0] + b[0]) / 2);
      const isOpen = Math.abs(Math.cos(mid)) > 0.99;
      if (!isOpen) { this.seg(ox, oz, a[0], a[1], b[0], b[1]); continue; }
      const sx = Math.sign(a[0]);
      this.seg(ox, oz, sx * A, S / 2, sx * A, HALL_HW); this.seg(ox, oz, sx * A, -HALL_HW, sx * A, -S / 2);
    }
    // ホールの側壁（扉の開口を抜く）
    for (const sz of [1, -1]) {
      const z = sz * HALL_HW;
      this.seg(ox, oz, A, z, BED_DOOR.x0, z);
      this.seg(ox, oz, BED_DOOR.x1, z, PASS_DOOR.x0, z);
      this.seg(ox, oz, PASS_DOOR.x1, z, P - A, z);
      // 寝室・トイレ
      const z1 = z + sz * SIDE_ROOM.depth;
      this.seg(ox, oz, SIDE_ROOM.x0, z, SIDE_ROOM.x0, z1); this.seg(ox, oz, SIDE_ROOM.x0, z1, SIDE_ROOM.x1, z1);
      this.seg(ox, oz, SIDE_ROOM.x1, z1, SIDE_ROOM.x1, z);
      this.seg(ox, oz, SIDE_ROOM.x0, z, BED_DOOR.x0, z); this.seg(ox, oz, BED_DOOR.x1, z, SIDE_ROOM.x1, z);
    }
    // 横通路
    this.seg(ox, oz, PASS.x0, HALL_HW, PASS.x0, D - HALL_HW); this.seg(ox, oz, PASS.x1, HALL_HW, PASS.x1, D - HALL_HW);
    c.stroke();

    // 換気孔と手すり
    c.lineWidth = lw; c.strokeStyle = INK(0.8);
    c.beginPath(); this.poly(this.hexPts(SHAFT_A), ox, oz); this.poly(this.hexPts(SHAFT_A + 0.06), ox, oz); c.stroke();
    // 吹き抜けの記号（破線の対角線）
    c.setLineDash([3, 3]); c.strokeStyle = INK(0.45);
    c.beginPath();
    const sp = this.hexPts(SHAFT_A);
    this.seg(ox, oz, sp[0][0], sp[0][1], sp[3][0], sp[3][1]); this.seg(ox, oz, sp[1][0], sp[1][1], sp[4][0], sp[4][1]); this.seg(ox, oz, sp[2][0], sp[2][1], sp[5][0], sp[5][1]);
    c.stroke(); c.setLineDash([]);

    // 螺旋階段
    c.strokeStyle = INK(0.8);
    c.beginPath();
    this.circ(ox, oz, STAIR_X, STAIR_Z, STAIR_R);
    this.circ(ox, oz, STAIR_X, STAIR_Z, STAIR_POST);
    if (cellPx > 120) for (let i = 0; i < STAIR_STEPS; i++) {
      const a = STAIR_ENTRY + (i * Math.PI * 2) / STAIR_STEPS;
      this.seg(ox, oz, STAIR_X + Math.cos(a) * STAIR_POST, STAIR_Z + Math.sin(a) * STAIR_POST, STAIR_X + Math.cos(a) * STAIR_R, STAIR_Z + Math.sin(a) * STAIR_R);
    }
    c.stroke();

    // 本棚
    c.lineWidth = lw * 0.9; c.strokeStyle = INK(0.75);
    c.beginPath();
    for (const phi of SHELF_WALLS) {
      const n = [Math.cos(phi), Math.sin(phi)], t = [-Math.sin(phi), Math.cos(phi)];
      const W = (x: number, zin: number): [number, number] => [n[0] * (A - zin) + t[0] * x, n[1] * (A - zin) + t[1] * x];
      const iw = SHELF_INNER_W / 2 + 0.035;
      this.poly([W(-iw, 0), W(iw, 0), W(iw, SHELF_DEPTH), W(-iw, SHELF_DEPTH)], ox, oz);
      if (detail) {
        for (const s of [-1, 1]) this.poly([W(s * iw, 0), W(s * 1.07, 0), W(s * 1.07, 0.16), W(s * iw, 0.16)], ox, oz);
      }
      if (fine) {
        for (let k = 1; k < BOOKS_PER_SHELF; k++) {
          const x = -SHELF_INNER_W / 2 + (k * SHELF_INNER_W) / BOOKS_PER_SHELF;
          const a = W(x, SHELF_DEPTH - 0.04), b = W(x, SHELF_DEPTH - 0.24);
          this.seg(ox, oz, a[0], a[1], b[0], b[1]);
        }
      }
    }
    c.stroke();

    if (!detail) return;
    c.lineWidth = lw * 0.8; c.strokeStyle = INK(0.55);
    c.beginPath();
    // 扉の開き（製図記号）
    for (const sz of [1, -1]) {
      const z = sz * HALL_HW, w = BED_DOOR.x1 - BED_DOOR.x0;
      this.seg(ox, oz, BED_DOOR.x1, z, BED_DOOR.x1, z + sz * w);
      this.circ(ox, oz, BED_DOOR.x1, z, w, sz > 0 ? Math.PI / 2 : -Math.PI, sz > 0 ? Math.PI : -Math.PI / 2);
    }
    const pw = PASS_DOOR.x1 - PASS_DOOR.x0;
    this.seg(ox, oz, PASS_DOOR.x1, HALL_HW, PASS_DOOR.x1, HALL_HW + pw);
    this.circ(ox, oz, PASS_DOOR.x1, HALL_HW, pw, Math.PI / 2, Math.PI);
    // 階段の昇り方向の矢印
    const r = 0.55, a0 = STAIR_ENTRY + 0.25, a1 = STAIR_ENTRY + Math.PI * 2 - 0.5;
    this.circ(ox, oz, STAIR_X, STAIR_Z, r, a0, a1);
    const ax = STAIR_X + Math.cos(a1) * r, az = STAIR_Z + Math.sin(a1) * r;
    const tx = -Math.sin(a1), tz = Math.cos(a1);
    this.seg(ox, oz, ax, az, ax - tx * 0.16 + Math.cos(a1) * 0.08, az - tz * 0.16 + Math.sin(a1) * 0.08);
    this.seg(ox, oz, ax, az, ax - tx * 0.16 - Math.cos(a1) * 0.08, az - tz * 0.16 - Math.sin(a1) * 0.08);
    c.stroke();
    // ランプ（照明記号）
    c.strokeStyle = INK(0.8);
    c.beginPath();
    for (const [lx, , lz] of LAMPS) {
      this.circ(ox, oz, lx, lz, 0.09);
      this.seg(ox, oz, lx - 0.13, lz - 0.13, lx + 0.13, lz + 0.13); this.seg(ox, oz, lx - 0.13, lz + 0.13, lx + 0.13, lz - 0.13);
    }
    c.stroke();
    // 鏡
    c.lineWidth = lw * 2.2; c.strokeStyle = INK(0.9);
    c.beginPath(); this.seg(ox, oz, MIRROR.x - MIRROR.w / 2, HALL_HW - 0.05, MIRROR.x + MIRROR.w / 2, HALL_HW - 0.05); c.stroke();
    // 小さな注記
    if (cellPx > 420) {
      c.fillStyle = INK(0.55); c.font = `${Math.min(12, cellPx / 70)}px ${FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle';
      const mx = (SIDE_ROOM.x0 + SIDE_ROOM.x1) / 2;
      c.fillText('寝室', this.X(ox + mx), this.Y(oz + HALL_HW + SIDE_ROOM.depth / 2));
      c.fillText('トイレ', this.X(ox + mx), this.Y(oz - HALL_HW - SIDE_ROOM.depth / 2));
      c.fillText('上', this.X(ox + STAIR_X - 0.38), this.Y(oz + STAIR_Z + 0.02));
      c.fillText('換気孔', this.X(ox), this.Y(oz - SHAFT_A - 0.45));
      c.fillText('鏡', this.X(ox + MIRROR.x), this.Y(oz + HALL_HW - 0.3));
    }
  }

  /** 寸法線（現在いる室のまわりだけ） */
  private dims() {
    const c = this.ctx;
    const ox = this.player.r * P, oz = this.player.q * D;
    c.strokeStyle = INK(0.5); c.fillStyle = INK(0.65); c.lineWidth = 0.5;
    c.font = `10px ${MONO}`; c.textAlign = 'center'; c.textBaseline = 'bottom';
    const dim = (x0: number, z0: number, x1: number, z1: number, label: string, off: number) => {
      const dx = x1 - x0, dz = z1 - z0, l = Math.hypot(dx, dz), nx = -dz / l * off, nz = dx / l * off;
      c.beginPath();
      this.seg(ox, oz, x0 + nx, z0 + nz, x1 + nx, z1 + nz);
      this.seg(ox, oz, x0, z0, x0 + nx * 1.25, z0 + nz * 1.25); this.seg(ox, oz, x1, z1, x1 + nx * 1.25, z1 + nz * 1.25);
      for (const [x, z] of [[x0 + nx, z0 + nz], [x1 + nx, z1 + nz]]) {
        this.seg(ox, oz, x - 0.06, z - 0.06, x + 0.06, z + 0.06);
      }
      c.stroke();
      c.save();
      c.translate(this.X(ox + (x0 + x1) / 2 + nx), this.Y(oz + (z0 + z1) / 2 + nz));
      c.rotate(-Math.atan2(dz, dx));
      c.fillText(label, 0, -3);
      c.restore();
    };
    dim(-A, -S / 2, A, -S / 2, `${(2 * A).toFixed(2)}`, -0.9);
    dim(A, -HALL_HW, P - A, -HALL_HW, `${(P - 2 * A).toFixed(2)}`, -1.9);
    dim(P - A + 0.3, -HALL_HW, P - A + 0.3, HALL_HW, `${(2 * HALL_HW).toFixed(2)}`, -0.4);
    dim(PASS.x0, D / 2, PASS.x1, D / 2, `${(PASS.x1 - PASS.x0).toFixed(2)}`, 0.5);
    dim(-SHAFT_A, 0, SHAFT_A, 0, `${(2 * SHAFT_A).toFixed(2)}`, 0.25);
  }

  /** 六角形の輪郭だけ */
  private planHexes() {
    const c = this.ctx;
    const { r0, r1, q0, q1 } = this.visRange();
    const hx = this.hexPts(A);
    c.strokeStyle = INK(0.55); c.lineWidth = 0.6;
    c.beginPath();
    for (let q = q0; q <= q1; q++) for (let r = r0; r <= r1; r++) {
      const ox = r * P, oz = q * D;
      this.poly(hx, ox, oz);
      this.seg(ox, oz, A, 0, P - A, 0);
      this.seg(ox, oz, (PASS.x0 + PASS.x1) / 2, 0, (PASS.x0 + PASS.x1) / 2, D);
    }
    c.stroke();
    c.strokeStyle = INK(0.3);
    c.beginPath();
    for (let q = q0; q <= q1; q++) for (let r = r0; r <= r1; r++) this.poly(this.hexPts(SHAFT_A), r * P, q * D);
    c.stroke();
  }

  /** 回廊を線で */
  private planLines(cellPx: number) {
    const c = this.ctx;
    const { r0, r1, q0, q1 } = this.visRange();
    const a = Math.min(0.5, 0.12 + cellPx / 60);
    c.strokeStyle = INK(a); c.lineWidth = 0.6;
    c.beginPath();
    for (let q = q0; q <= q1; q++) { const y = this.Y(q * D); c.moveTo(0, y); c.lineTo(this.planW, y); }
    c.stroke();
    c.strokeStyle = INK(a * 0.55);
    c.beginPath();
    for (let r = r0; r <= r1; r++) { const x = this.X(r * P + (PASS.x0 + PASS.x1) / 2); c.moveTo(x, 0); c.lineTo(x, this.Hh); }
    c.stroke();
  }

  /**
   * 10^k 室ごとの区画を重ねた格子（何桁ズームアウトしても構造が続くことを示す）。
   * 図書館の外周（log 値で与える）でクリップし、外周が画面に収まる大きさなら輪郭と寸法を描く。
   */
  private fractal(w: number, h: number, cx: number, cy: number, logCellX: number, logCellY: number, Z: number,
                  originPxX: number, originPxY: number, logLibX: number, logLibY: number, unit: string, label = true) {
    const c = this.ctx;
    // 図書館の外周（画素）
    const halfX = Math.pow(10, Math.min(8, logLibX - Z)) / 2, halfY = Math.pow(10, Math.min(8, logLibY - Z)) / 2;
    c.save();
    c.beginPath(); c.rect(cx + originPxX - halfX, cy + originPxY - halfY, halfX * 2, halfY * 2); c.clip();
    let labelK = -1;
    for (const [logCell, dir] of [[logCellX, 0], [logCellY, 1]] as [number, number][]) {
      const kmin = Math.ceil(Z - logCell + Math.log10(5));
      const kmax = Math.floor(Z - logCell + Math.log10(3000));
      for (let k = Math.max(0, kmin), guard = 0; k <= kmax && guard < 8; k++, guard++) {
        const spacing = Math.pow(10, k + logCell - Z);
        if (spacing > 3000 || spacing < 5) continue;
        const alpha = Math.min(1, (Math.log10(spacing) - Math.log10(5)) / 1.2) * Math.max(0, Math.min(1, (Math.log10(3000) - Math.log10(spacing)) / 0.8));
        c.strokeStyle = INK(0.06 + 0.42 * alpha * alpha); c.lineWidth = 0.6;
        c.beginPath();
        const o = dir === 0 ? cx + originPxX : cy + originPxY;
        const len = dir === 0 ? w : h;
        const start = o - Math.ceil(o / spacing) * spacing;
        for (let s = start; s <= len; s += spacing) {
          if (dir === 0) { c.moveTo(s, 0); c.lineTo(s, h); } else { c.moveTo(0, s); c.lineTo(w, s); }
        }
        c.stroke();
        if (dir === 0 && alpha > 0.6 && spacing > 60 && labelK < 0) labelK = k;
      }
    }
    c.restore();
    // 外周と寸法
    if (logLibX - Z < 7) {
      c.strokeStyle = INK(0.95); c.lineWidth = 1.2;
      c.strokeRect(cx + originPxX - halfX, cy + originPxY - halfY, halfX * 2, halfY * 2);
      c.fillStyle = INK(0.75); c.font = `11px ${FONT}`; c.textAlign = 'center'; c.textBaseline = 'bottom';
      c.fillText(`${sci(logLibX - Math.log10(1))} m`, cx + originPxX, cy + originPxY - halfY - 8);
      c.fillText(`一辺 ${sci(LOG_SIDE)} ${unit}`, cx + originPxX, cy + originPxY + halfY + 22);
    }
    if (labelK >= 0 && label) {
      c.fillStyle = INK(0.45); c.font = `10px ${FONT}`; c.textAlign = 'left'; c.textBaseline = 'top';
      c.fillText(`格子 1 マス = ${labelK < 6 ? Math.pow(10, labelK).toLocaleString('en-US') : sci(labelK, 0).replace('1.0 × ', '')} ${unit}`, 22, h - 112);
    }
  }

  /** 大きさの目印（破線の円） */
  private landmarks() {
    const c = this.ctx;
    const px = this.X(this.player.x), py = this.Y(this.player.z);
    const maxPx = Math.min(this.planW, this.Hh) * 0.92;
    c.font = `11px ${FONT}`; c.textAlign = 'center'; c.textBaseline = 'bottom';
    for (const l of LANDMARKS) {
      if (l.name === '閲覧室') continue;
      const d = Math.pow(10, l.log - this.Zv);
      if (d < 26 || d > maxPx) continue;
      const fade = Math.min(1, (d - 26) / 40) * Math.min(1, (maxPx - d) / 120);
      c.strokeStyle = INK(0.55 * fade); c.lineWidth = 0.7; c.setLineDash([4, 4]);
      c.beginPath(); c.arc(px, py, d / 2, 0, Math.PI * 2); c.stroke(); c.setLineDash([]);
      c.fillStyle = INK(0.8 * fade);
      c.fillText(l.name, px, py - d / 2 - 5);
    }
  }

  private playerMark(cellPx: number) {
    const c = this.ctx;
    const px = this.X(this.player.x), py = this.Y(this.player.z);
    const t = performance.now() / 1000;
    if (cellPx > 3) {
      const s = Math.max(6, Math.min(14, 0.5 / this.m));
      const fx = -Math.sin(this.player.yaw), fz = -Math.cos(this.player.yaw);
      const ang = Math.atan2(-fz, fx);
      c.save(); c.translate(px, py); c.rotate(ang);
      c.fillStyle = '#fff'; c.strokeStyle = '#000'; c.lineWidth = 1;
      c.beginPath(); c.moveTo(s, 0); c.lineTo(-s * 0.6, s * 0.55); c.lineTo(-s * 0.3, 0); c.lineTo(-s * 0.6, -s * 0.55); c.closePath(); c.fill(); c.stroke();
      c.restore();
      c.strokeStyle = INK(0.5 * (1 - (t % 2) / 2)); c.lineWidth = 0.8;
      c.beginPath(); c.arc(px, py, s + ((t % 2) / 2) * 22, 0, Math.PI * 2); c.stroke();
    } else {
      // 点にすらならない。十字の細線で位置だけを示す
      c.strokeStyle = INK(0.35); c.lineWidth = 0.5; c.setLineDash([2, 5]);
      c.beginPath(); c.moveTo(px, 0); c.lineTo(px, this.Hh); c.moveTo(0, py); c.lineTo(this.planW, py); c.stroke(); c.setLineDash([]);
      c.fillStyle = INK(0.85); c.font = `12px ${FONT}`; c.textAlign = 'left'; c.textBaseline = 'bottom';
      c.fillText('あなたはここにいる', px + 10, py - 8);
      c.fillStyle = INK(0.5); c.font = `10px ${FONT}`; c.textBaseline = 'top';
      const roomsPerPx = this.Zv - LOG_P;
      c.fillText(roomsPerPx > 0.3 ? `画面の 1 画素 ≈ ${sci(roomsPerPx)} 室ぶんの幅` : '', px + 10, py + 6);
    }
  }

  private targetMark() {
    const t = this.target;
    if (!t) return;
    const c = this.ctx;
    // 画面上の位置（遠すぎる場合は画面外の大きな値に丸める）
    const px = (s: number, l: number) => (s === 0 ? 0 : s * Math.pow(10, Math.min(8, l - this.Zv)));
    const pX = this.X(this.player.x), pY = this.Y(this.player.z);
    const tx = pX + px(t.sx, t.lx), ty = pY - px(t.sz, t.lz);
    const m = 46;
    const inside = tx > m && tx < this.planW - m && ty > m && ty < this.Hh - m;
    const blink = 0.6 + 0.4 * Math.sin(performance.now() / 300);
    c.font = `11px ${FONT}`; c.textBaseline = 'bottom';
    if (inside) {
      c.strokeStyle = INK(0.45); c.lineWidth = 0.6; c.setLineDash([3, 6]);
      c.beginPath(); c.moveTo(pX, pY); c.lineTo(tx, ty); c.stroke(); c.setLineDash([]);
      c.strokeStyle = INK(0.95 * blink); c.lineWidth = 1;
      c.strokeRect(tx - 5, ty - 5, 10, 10);
      c.beginPath(); c.moveTo(tx - 12, ty); c.lineTo(tx - 7, ty); c.moveTo(tx + 7, ty); c.lineTo(tx + 12, ty);
      c.moveTo(tx, ty - 12); c.lineTo(tx, ty - 7); c.moveTo(tx, ty + 7); c.lineTo(tx, ty + 12); c.stroke();
      c.fillStyle = INK(0.9); c.textAlign = 'left';
      c.fillText('見つけた本', tx + 14, ty - 6);
      c.fillStyle = INK(0.55); c.font = `10px ${FONT}`; c.textBaseline = 'top';
      c.fillText(t.floorText, tx + 14, ty + 4);
    } else {
      // 画面の縁に矢印
      const cx = this.planW / 2, cy = this.Hh / 2;
      let dx = tx - cx, dy = ty - cy;
      if (dx === 0 && dy === 0) dx = 1;
      const k = Math.min((this.planW / 2 - m) / Math.abs(dx || 1e-9), (this.Hh / 2 - m) / Math.abs(dy || 1e-9));
      const ex = cx + dx * k, ey = cy + dy * k;
      const ang = Math.atan2(dy, dx);
      c.save(); c.translate(ex, ey); c.rotate(ang);
      c.strokeStyle = INK(0.9 * blink); c.lineWidth = 1;
      c.beginPath(); c.moveTo(-22, 0); c.lineTo(0, 0); c.moveTo(-7, -5); c.lineTo(0, 0); c.lineTo(-7, 5); c.stroke();
      c.restore();
      c.fillStyle = INK(0.85); c.textAlign = ex > cx ? 'right' : 'left';
      const lx = ex - Math.cos(ang) * 30, ly = ey - Math.sin(ang) * 30;
      c.fillText(`見つけた本まで ${lengthText(t.ld)}`, lx, ly - 4);
      c.fillStyle = INK(0.5); c.font = `10px ${FONT}`; c.textBaseline = 'top';
      c.fillText(t.floorText, lx, ly + 2);
    }
  }

  // ───────── 断面図 ─────────
  private drawElevation() {
    const c = this.ctx;
    const x0 = this.planW, w = this.W - this.planW, h = this.Hh;
    // 断面図は幅が狭いので、平面図より少し引いた縮尺で描く
    const k = Math.max(1, (this.planW / w) * 0.8);
    const m = this.m * k, Z = this.Zv + Math.log10(k);
    const cx = x0 + w / 2, cy = h * 0.55;
    const wX = this.player.x + this.panX, wY = this.player.y + this.panY;
    const X = (x: number) => cx + (x - wX) / m, Y = (y: number) => cy - (y - wY) / m;
    c.save();
    c.beginPath(); c.rect(x0 + 1, 0, w - 1, h); c.clip();
    const floorPx = H / m;
    if (floorPx > 22) {
      const f0 = Math.floor((wY - (h / 2) * m) / H) - 1, f1 = Math.ceil((wY + (h / 2) * m) / H) + 1;
      const r0 = Math.floor((wX - (w / 2) * m) / P) - 1, r1 = Math.ceil((wX + (w / 2) * m) / P) + 1;
      for (let f = f0; f <= f1; f++) for (let r = r0; r <= r1; r++) {
        const ox = r * P, oy = f * H;
        // スラブ（切断面はハッチング）
        const slabs: [number, number][] = [[SHAFT_A, STAIR_X - STAIR_R], [STAIR_X + STAIR_R, P - SHAFT_A]];
        for (const [a, b] of slabs) {
          const sx = X(ox + a), sy = Y(oy), ex = X(ox + b), ey = Y(oy - 0.4);
          c.fillStyle = this.hatch!; c.fillRect(sx, sy, ex - sx, ey - sy);
          c.strokeStyle = INK(0.85); c.lineWidth = 0.8; c.strokeRect(sx, sy, ex - sx, ey - sy);
        }
        c.lineWidth = 0.6; c.strokeStyle = INK(0.6);
        c.beginPath();
        // 楣（開口の上）
        for (const lx of [A, P - A - 0.3]) { c.rect(X(ox + lx), Y(oy + CEIL), 0.3 / m, (CEIL - 2.34) / m); }
        // 手すり
        for (const rx of [SHAFT_A + 0.05, P - SHAFT_A - 0.05]) { c.moveTo(X(ox + rx), Y(oy + 0.1)); c.lineTo(X(ox + rx), Y(oy + 1.0)); }
        c.moveTo(X(ox + SHAFT_A), Y(oy + 1.0)); c.lineTo(X(ox + SHAFT_A + 0.4), Y(oy + 1.0));
        c.moveTo(X(ox + P - SHAFT_A), Y(oy + 1.0)); c.lineTo(X(ox + P - SHAFT_A - 0.4), Y(oy + 1.0));
        c.stroke();
        // 螺旋階段（螺旋の投影）と芯柱
        c.strokeStyle = INK(0.32);
        c.beginPath();
        for (let i = 0; i <= 48; i++) {
          const th = STAIR_ENTRY + (i / 48) * Math.PI * 2;
          const px = X(ox + STAIR_X + Math.cos(th) * (STAIR_R - 0.05)), py = Y(oy + (i / 48) * H);
          if (i === 0) c.moveTo(px, py); else c.lineTo(px, py);
        }
        c.moveTo(X(ox + STAIR_X - STAIR_POST), Y(oy)); c.lineTo(X(ox + STAIR_X - STAIR_POST), Y(oy + H));
        c.moveTo(X(ox + STAIR_X + STAIR_POST), Y(oy)); c.lineTo(X(ox + STAIR_X + STAIR_POST), Y(oy + H));
        c.stroke();
        // ランプ
        if (floorPx > 60) {
          c.strokeStyle = INK(0.5);
          c.beginPath();
          for (const [lx, ly] of LAMPS) { const lxx = lx < 0 ? lx + P : lx; c.moveTo(X(ox + lxx) + 0.08 / m, Y(oy + ly)); c.arc(X(ox + lxx), Y(oy + ly), 0.08 / m, 0, Math.PI * 2); }
          c.stroke();
        }
      }
    } else if (floorPx > 2.5) {
      const f0 = Math.floor((wY - (h / 2) * m) / H) - 1, f1 = Math.ceil((wY + (h / 2) * m) / H) + 1;
      c.strokeStyle = INK(Math.min(0.55, 0.1 + floorPx / 40)); c.lineWidth = 0.6;
      c.beginPath();
      for (let f = f0; f <= f1; f++) { const y = Y(f * H); c.moveTo(x0, y); c.lineTo(x0 + w, y); }
      c.stroke();
    } else {
      c.save(); c.translate(x0, 0);
      this.fractal(w, h, cx - x0, cy, LOG_P, LOG_H, Z, (0 - wX) / m, (0 + wY) / m, LOG_LIB_X, LOG_LIB_Y, '階', false);
      c.restore();
    }
    // 現在地
    const py = Y(this.player.y + 0.85), px = X(this.player.x);
    c.fillStyle = '#fff';
    if (floorPx > 2.5) { c.beginPath(); c.arc(px, py, 3.5, 0, Math.PI * 2); c.fill(); }
    c.restore();
    // 見出し
    c.fillStyle = INK(0.8); c.font = `12px ${FONT}`; c.textAlign = 'left'; c.textBaseline = 'top';
    c.fillText('断面図　換気孔を通る切断', x0 + 18, 20);
    c.fillStyle = INK(0.5); c.font = `10px ${FONT}`;
    c.fillText(`上下に ${sci(LOG_SIDE)} 階`, x0 + 18, 40);
  }

  // ───────── 目盛りのレール ─────────
  private drawRail() {
    const c = this.ctx;
    const x = this.railX, y0 = this.railY(this.Umin), y1 = this.railY(this.Umax);
    const g = c.createLinearGradient(x - 130, 0, x + 30, 0);
    g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(0.45, 'rgba(0,0,0,.78)'); g.addColorStop(1, 'rgba(0,0,0,.85)');
    c.fillStyle = g; c.fillRect(x - 130, y0 - 30, 160 + 3, y1 - y0 + 60);
    c.strokeStyle = INK(0.45); c.lineWidth = 0.6;
    c.beginPath(); c.moveTo(x, y0); c.lineTo(x, y1); c.stroke();
    const fitZ = (logLen: number) => logLen - Math.log10(this.planW * 0.6);
    // 宇宙より先の区間
    const yU = this.railY(this.uForZ(fitZ(UNIVERSE_LOG)));
    c.fillStyle = INK(0.06); c.fillRect(x - 3, yU, 6, y1 - yU);
    c.font = `10px ${FONT}`; c.textAlign = 'right'; c.textBaseline = 'middle';
    for (const l of [...LANDMARKS.filter((l) => ['人', '閲覧室', '都市', '地球', '太陽系', '天の川銀河', '観測可能な宇宙'].includes(l.name))]) {
      const u = this.uForZ(fitZ(l.log));
      if (u < this.Umin) continue;
      const y = this.railY(u);
      c.strokeStyle = INK(0.5); c.beginPath(); c.moveTo(x - 5, y); c.lineTo(x + 5, y); c.stroke();
      c.fillStyle = INK(0.6); c.fillText(l.name, x - 9, y);
    }
    c.fillStyle = INK(0.45); c.save(); c.translate(x + 12, (yU + y1) / 2); c.rotate(Math.PI / 2);
    c.textAlign = 'center'; c.fillText('ここから先、比べられるものはない', 0, 0); c.restore();
    c.fillStyle = INK(0.8); c.fillText('図書館全体', x - 9, y1);
    c.strokeStyle = INK(0.8); c.beginPath(); c.moveTo(x - 6, y1); c.lineTo(x + 6, y1); c.stroke();
    // 現在
    const yc = this.railY(this.U);
    c.fillStyle = '#fff'; c.beginPath(); c.moveTo(x - 7, yc); c.lineTo(x + 2, yc - 5); c.lineTo(x + 2, yc + 5); c.closePath(); c.fill();
  }

  // ───────── 注記 ─────────
  private drawInfo() {
    const c = this.ctx;
    const Z = this.Zv;
    const logW = Z + Math.log10(this.planW), logH = Z + Math.log10(this.Hh);
    const logRX = Math.min(LOG_SIDE, Math.max(0, logW - LOG_P)), logRZ = Math.min(LOG_SIDE, Math.max(0, logH - LOG_D));
    const logRooms = logRX + logRZ;
    c.textAlign = 'left'; c.textBaseline = 'top';
    c.fillStyle = 'rgba(0,0,0,.78)'; c.fillRect(10, 10, 380, (this.U >= this.Umax - 1e-6 ? 200 : 158) + (this.target ? 44 : 0));
    c.fillStyle = 'rgba(0,0,0,.78)'; c.fillRect(12, this.Hh - 100, 640, 40);
    c.fillRect(this.planW - 310, this.Hh - 150, 270, 140);
    let y = 20;
    const line = (t: string, size = 11, a = 0.7, gap = 8) => { c.font = `${size}px ${FONT}`; c.fillStyle = INK(a); c.fillText(t, 22, y); y += size + gap; };
    line(`平面図　第 ${this.player.floor} 階`, 13, 0.9, 12);
    line(`画面の幅　${lengthText(logW)}`);
    line(`縮尺　${ratioText(Z)}`);
    line(`この階の、画面の中の閲覧室　${sci(logRooms)}`);
    line(`その本　${sci(logRooms + Math.log10(BOOKS_PER_ROOM))} 冊`);
    line(`画面の端から端まで歩くと　${durationText(logW - Math.log10(WALK_SPEED))}`);
    // 比較
    let cmp = '';
    if (logW > UNIVERSE_LOG + 0.3) cmp = `観測可能な宇宙の ${sci(logW - UNIVERSE_LOG, 0)} 倍。比べられるものは、もう何もない`;
    else {
      let best = LANDMARKS[0];
      for (const l of LANDMARKS) if (l.log <= logW + 0.15) best = l;
      const ratio = Math.pow(10, logW - best.log);
      cmp = ratio < 1.5 ? `≈ ${best.name}の大きさ` : `≈ ${best.name}の ${ratio < 100 ? ratio.toFixed(1) : Math.round(ratio).toLocaleString('en-US')} 倍`;
    }
    y += 4; line(cmp, 12, 0.85);
    if (this.target) {
      y += 4;
      line(`見つけた本まで　${lengthText(this.target.ld)}`, 11, 0.85, 6);
      line(`歩いて　${durationText(this.target.ld - Math.log10(WALK_SPEED))}`, 11, 0.6);
    }
    if (this.U >= this.Umax - 1e-6) {
      y += 6;
      line('これが図書館の全体。', 12, 0.95, 6);
      line('あなたのいる六角形は、もはや点ですらない。', 12, 0.95);
    }
    // 表題欄（右下）
    const bx = this.planW - 300, by = this.Hh - 108;
    c.strokeStyle = INK(0.45); c.lineWidth = 0.6;
    c.strokeRect(bx, by, 250, 88);
    c.beginPath(); c.moveTo(bx, by + 30); c.lineTo(bx + 250, by + 30); c.moveTo(bx + 125, by + 30); c.lineTo(bx + 125, by + 88); c.stroke();
    c.font = `11px ${FONT}`; c.fillStyle = INK(0.85); c.fillText('バベルの図書館　平面・断面', bx + 10, by + 9);
    c.font = `10px ${FONT}`; c.fillStyle = INK(0.6);
    c.fillText(`回廊 ${this.player.q}`, bx + 10, by + 40); c.fillText(`室 ${this.player.r}`, bx + 10, by + 56); c.fillText(`階 ${this.player.floor}`, bx + 10, by + 72);
    c.fillText(`本 ${sci(LOG_BOOKS, 0).replace('1 × ', '')} 冊`, bx + 135, by + 40);
    c.fillText(`室 ${sci(LOG_ROOMS, 0)}`, bx + 135, by + 56);
    c.fillText(`一辺 ${sci(LOG_LIB_X, 0).replace('1 × ', '')} m`, bx + 135, by + 72);
    // 縮尺バー
    const nl = niceLength(Z + Math.log10(150));
    const len = Math.pow(10, nl - Z);
    const sx = bx, sy = by - 26;
    c.strokeStyle = INK(0.8); c.lineWidth = 0.8;
    c.beginPath(); c.moveTo(sx, sy); c.lineTo(sx + len, sy);
    for (let i = 0; i <= 4; i++) { const xx = sx + (len * i) / 4; c.moveTo(xx, sy - (i % 2 ? 3 : 5)); c.lineTo(xx, sy); }
    c.stroke();
    c.fillStyle = INK(0.75); c.font = `10px ${FONT}`; c.textBaseline = 'bottom';
    c.fillText(lengthText(nl), sx + len + 8, sy + 4);
    // 前提の注記
    c.textBaseline = 'top'; c.fillStyle = INK(0.38); c.font = `10px ${FONT}`;
    c.fillText('大きさは、25 記号で書けるあらゆる本（410 頁）が 1 冊ずつ存在し、閲覧室が立方体状に並ぶと仮定した場合のもの。', 22, this.Hh - 92);
    c.fillText('原作では、図書館は無限で周期的であるとも読める。　ホイール / レールで縮尺 · ドラッグで移動 · R 後退 · 0 現在地', 22, this.Hh - 78);
  }
}
