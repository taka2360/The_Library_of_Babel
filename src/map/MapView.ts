import { P, D } from '../world/layout';
import {
  LOG_BOOKS, LOG_ROOMS, LOG_SIDE, LOG_LIB_X, LANDMARKS, UNIVERSE_LOG, WALK_SPEED,
  sci, lengthText, durationText, niceLength, ratioText, BOOKS_PER_ROOM,
} from './scale';
import { ACTS, MILESTONES, Milestone, actAt, NEST, PAGE_CHARS, LIB_DIGITS, LIB_PAGES } from './acts';
import { Map3D, Label, supNum } from './Map3D';
import { Rot4 } from './rot4';
import { WHOLES } from './layers/weave';
import { nearestWhole } from './nest';
import { supRuns } from '../ui/text';
import { bearing, roomName } from '../world/names';

// 立体マップ。three.js の描画（Map3D）の上に、注記を 2D キャンバスで重ねる。
// ズームは「log10(1px あたりのメートル) = Z」をさらに対数にした U = log10(Z + 4) で持つ。
// ホイールは目標値 targetU を動かし、U はそこへ指数的に滑らかに近づく。
//
// 画面の構成
//   左上   図書館の名・現在地・いま見えているものの数
//   上中央 画面の幅（大きな数字。指数は回転する数字盤）
//   右     縮尺の梯子（全体の中のどこにいるか。ドラッグで移動）
//   下三分 章の題（層が変わったとき）
//   左下   節目（閲覧室の数が人口・原子・グーゴル…を越えたとき）

const ZMIN = Math.log10(0.006);
const INK = (a: number) => `rgba(236,229,214,${a})`;
const AMB = (a: number) => `rgba(222,172,102,${a})`;
const GOLD = (a: number) => `rgba(255,214,150,${a})`;
const COOLC = (a: number) => `rgba(165,204,214,${a})`;
const FONT = '"Hiragino Mincho ProN","Yu Mincho","YuMincho","Noto Serif JP",serif';
const SERIF = '"Cormorant Garamond","EB Garamond","Garamond","Times New Roman",serif';
const YAW0 = -0.62, PITCH0 = 1.12;
const LIGHT_LOG = Math.log10(2.998e8);

export interface MapPlayer { x: number; z: number; y: number; q: number; r: number; floor: number; yaw: number }

/** 検索で見つけた本。座標は巨大なので、現在地からの差を「符号 と log10(m)」で持つ */
export interface MapTarget { sx: number; lx: number; sz: number; lz: number; sy?: number; ly?: number; ld: number; floorText: string }

interface Streak { a: number; r: number; s: number }

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const smooth = (a: number, b: number, x: number) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const easeOut = (t: number) => 1 - Math.pow(1 - clamp01(t), 3);

export class MapView {
  target: MapTarget | null = null;
  private goalU: number | null = null;
  el: HTMLElement;
  private gl: HTMLCanvasElement;
  private cv: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private hintEl!: HTMLElement; private hint4 = false;
  private m3: Map3D | null = null;
  private sized = false;   // m3 に画面の大きさを伝えたか
  isOpen = false;
  U = 0;
  private targetU = 0;
  private placed = false;   // はじめの縮尺を決めたか
  private yaw = YAW0; private pitch = PITCH0;
  private yawV = 0;
  // 第Ⅶ層の四次元の回転（入れ子の全体ごとに一つ）
  private rots = Array.from({ length: WHOLES }, () => new Rot4()); private moveT = 0;
  private get rot4() { return this.rots[nearestWhole(this.m3?.G ?? 0) - 1]; }
  private panX = 0; private panZ = 0;
  private retreat = false;
  private drag: { x: number; y: number; ladder: boolean; pan: boolean; moved: number } | null = null;
  private pinch: number | null = null;
  private idle = 0;
  player: MapPlayer = { x: 0, z: 0, y: 0, q: 0, r: 0, floor: 0, yaw: 0 };
  onClose?: () => void;
  /** 層が変わったとき（音などに） */
  onChapter?: (act: number) => void;
  private btns: Record<string, HTMLButtonElement> = {};
  private W = 0; private Hh = 0; private dpr = 1;
  // 描画用の縮尺のずれ（格子は自己相似なので、整数ぶんずれても見た目は同じ）
  private off = 0;
  private lastZ: number | null = null;
  private zVel = 0;
  private warp = 0;
  private streaks: Streak[] = [];
  private time = 0;
  private openT = 0;
  private icons: Record<string, string> = {};
  // 章と節目
  private act = 0; private actPending = 0; private actPendT = 0; private actT = -99;
  private lastLogW: number | null = null;
  private toast: { m: Milestone; t: number } | null = null;
  private passed = new Set<Milestone>();
  private maxT = -1;

  constructor() {
    this.el = document.createElement('div');
    this.el.id = 'map';
    this.gl = document.createElement('canvas');
    this.cv = document.createElement('canvas');
    this.cv.className = 'hud';
    this.el.append(this.gl, this.cv);
    const ic = {
      view: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5"/><path d="M12 5.5l2.2 6.5L12 18.5 9.8 12z"/></svg>',
      close: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>',
      here: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="1.6"/><path d="M12 2.5v3.5M12 18v3.5M2.5 12H6M18 12h3.5"/></svg>',
      retreat: '<svg viewBox="0 0 24 24"><path d="M8 6l9 6-9 6z"/></svg>',
      stop: '<svg viewBox="0 0 24 24"><path d="M8 6v12M16 6v12"/></svg>',
    };
    this.icons = ic;
    const group = (cls: string, items: [string, string, string][]) => {
      const g = document.createElement('div');
      g.className = `grp ${cls}`;
      for (const [k, html, title] of items) {
        const b = document.createElement('button');
        b.className = 'btn'; b.innerHTML = html; b.title = title; b.setAttribute('aria-label', title);
        b.addEventListener('click', () => this.action(k));
        g.appendChild(b);
        this.btns[k] = b;
      }
      this.el.appendChild(g);
    };
    group('tr', [['view', ic.view, '視点を戻す'], ['close', ic.close, '閉じる']]);
    group('br', [['retreat', `${ic.retreat}<span>後退</span>`, 'ゆっくり後退する（R）'], ['home', ic.here, '現在地（0）'], ['max', '全体', '図書館の全体（9）']]);
    for (const [k, t] of [['zin', '+'], ['zout', '−']]) {
      const b = document.createElement('button');
      b.className = 'btn zb'; b.textContent = t;
      b.title = k === 'zin' ? '近づく（+）' : '離れる（−）';
      b.setAttribute('aria-label', b.title);
      b.addEventListener('click', () => this.userZoom(k === 'zin' ? -0.05 : 0.05));
      this.el.appendChild(b);
      this.btns[k] = b;
    }
    const hint = document.createElement('div');
    this.hintEl = hint;
    hint.className = 'hint'; hint.textContent = 'ドラッグで回転　·　右ドラッグで移動　·　右端の梯子で縮尺';
    this.el.appendChild(hint);
    document.body.appendChild(this.el);
    this.ctx = this.cv.getContext('2d')!;
    for (let i = 0; i < 260; i++) this.streaks.push({ a: Math.random() * Math.PI * 2, r: Math.random(), s: 0.4 + Math.random() * 0.9 });
    this.bindInput();
    // 館内を歩いているあいだの、手の空いたときに済ませておく
    const idle = window.requestIdleCallback ?? ((f: () => void) => window.setTimeout(f, 200));
    // （スマホでは記憶域が惜しいので、開いたときに用意する）
    if (!matchMedia('(pointer: coarse)').matches) window.setTimeout(() => idle(() => this.warm(), { timeout: 6000 }), 7000);
  }

  private action(k: string) {
    if (k === 'retreat') {
      this.retreat = !this.retreat;
      this.goalU = null;
      this.btns.retreat.classList.toggle('on', this.retreat);
      this.btns.retreat.innerHTML = `${this.retreat ? this.icons.stop : this.icons.retreat}<span>${this.retreat ? '停止' : '後退'}</span>`;
    }
    if (k === 'max') { this.setRetreat(false); this.goalU = this.Umax; }
    if (k === 'home') {
      this.setRetreat(false); this.goalU = null;
      this.targetU = this.homeU; this.panX = this.panZ = 0;
      this.yaw = YAW0; this.pitch = PITCH0;
    }
    if (k === 'home' || k === 'view') for (const r of this.rots) r.reset();
    if (k === 'view') { this.yaw = YAW0; this.pitch = PITCH0; this.yawV = 0; this.idle = 0; }
    if (k === 'close') this.close();
  }
  private setRetreat(v: boolean) { if (this.retreat !== v) this.action('retreat'); }

  /** 見つけた本が画面に収まる縮尺まで、ゆっくり引いていく */
  focusTarget() {
    if (!this.target) return;
    this.resize();
    this.panX = this.panZ = 0;
    const z = this.target.ld - Math.log10(Math.min(this.W, this.Hh) * 0.3);
    this.goalU = Math.min(this.Umax, Math.max(this.Umin, this.uForZ(Math.max(ZMIN, z))));
  }

  /** 地図の描画器を用意し、大きなシェーダーを裏で組み立てはじめる */
  private warm() {
    if (!this.m3) this.m3 = new Map3D(this.gl);
    this.m3.warm();
  }
  open() {
    this.isOpen = true; this.el.classList.add('open');
    this.warm();
    this.lastZ = null; this.openT = this.time;
    this.lastLogW = null;
    // 開いたら、いまいる層の題を出す
    this.resize();
    if (!this.placed) { this.placed = true; if (this.goalU === null) this.U = this.targetU = this.homeU; }
    this.act = this.actPending = actAt(this.Z + Math.log10(this.W));
    this.actT = this.time + 0.9;
  }
  close() { if (!this.isOpen) return; this.isOpen = false; this.setRetreat(false); this.goalU = null; this.el.classList.remove('open'); this.onClose?.(); }

  // ───────── ズーム ─────────
  /** はじめの縮尺。切り出した実体（幅 30 m ほど）が、針金に囲まれて画面の中央に収まる */
  private get homeU() { return this.uForZ(Math.log10(Math.max(34 / Math.max(300, this.Hh), 46 / Math.max(300, this.W)))); }
  private get Umin() { return Math.log10(ZMIN + 4); }
  private get Umax() { return Math.log10(LOG_LIB_X - Math.log10(Math.max(300, Math.min(this.W, this.Hh * 1.6) * 0.21)) + 4); }
  /** 近景で視点を下げる角度（this.pitch から引く） */
  private get lowAngle() { return 0.56 * (1 - smooth(2.2, 4.6, this.Z + Math.log10(Math.max(1, this.W)))); }
  get Z() { return Math.pow(10, Math.min(this.U, this.Umax)) - 4; }
  private clampU(u: number) { return Math.min(this.Umax, Math.max(this.Umin, u)); }
  private uForZ(z: number) { return Math.log10(Math.max(ZMIN, z) + 4); }
  private userZoom(du: number) { this.setRetreat(false); this.goalU = null; this.targetU = this.clampU(this.targetU + du * this.zoomGain(this.targetU)); this.idle = 0; }
  /** 観測可能な宇宙を越えたら、ズームを速くする（そこから先は 60 万桁ある）。入れ子の全体に入ると、一つずつ見届けられる速さに戻す */
  private zoomGain(u: number, top = 6) {
    const uu = Math.log10(UNIVERSE_LOG + 4);
    const t = clamp01((u - uu + 0.02) / 0.3);
    const n = clamp01((u - 3.4) / 0.4);
    return (1 + (top - 1) * t * t * (3 - 2 * t)) * (1 - 0.45 * n * n * (3 - 2 * n));
  }

  private bindInput() {
    const cv = this.cv;
    cv.addEventListener('wheel', (e) => {
      e.preventDefault();
      const dy = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaMode === 2 ? e.deltaY * 400 : e.deltaY;
      this.userZoom(Math.max(-0.12, Math.min(0.12, dy * 0.00036)));
    }, { passive: false });
    cv.addEventListener('contextmenu', (e) => e.preventDefault());
    cv.addEventListener('pointerdown', (e) => {
      cv.setPointerCapture(e.pointerId);
      const L = this.ladder;
      const ladder = L.show && Math.abs(e.offsetX - L.x) < 30 && e.offsetY > L.y0 - 14 && e.offsetY < L.y1 + 14;
      this.drag = { x: e.offsetX, y: e.offsetY, ladder, pan: e.button === 2 || e.button === 1 || e.shiftKey, moved: 0 };
      this.idle = 0; this.yawV = 0; this.rot4.hold(); this.moveT = performance.now();
      if (ladder) { this.setRetreat(false); this.goalU = null; this.ladderTo(e.offsetY); }
    });
    cv.addEventListener('pointermove', (e) => {
      if (!this.drag || this.pinch !== null) return;
      if (this.drag.ladder) { this.ladderTo(e.offsetY); return; }
      const dx = e.offsetX - this.drag.x, dy = e.offsetY - this.drag.y;
      this.drag.x = e.offsetX; this.drag.y = e.offsetY;
      this.drag.moved += Math.abs(dx) + Math.abs(dy);
      this.idle = 0;
      if (this.drag.pan) {
        if (this.Z > 6) return; // 天文的な縮尺では動かしても意味がない
        const m = Math.pow(10, this.Z);
        // 画面の右・奥（地面に投影）へ
        const rx = Math.cos(this.yaw), rz = -Math.sin(this.yaw);
        const fx = -Math.sin(this.yaw), fz = -Math.cos(this.yaw);
        const k = 1 / Math.max(0.35, Math.sin(this.pitch - this.lowAngle));
        this.panX += (-dx * rx + dy * fx * k) * m;
        this.panZ += (-dx * rz + dy * fz * k) * m;
      } else if (this.in4d) {
        const now = performance.now(), ax = this.camAxes();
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
    cv.addEventListener('touchstart', (e) => { if (e.touches.length === 2) this.pinch = this.touchDist(e); }, { passive: true });
    cv.addEventListener('touchmove', (e) => {
      if (e.touches.length === 2 && this.pinch !== null) {
        const d = this.touchDist(e);
        this.userZoom(-Math.log(d / this.pinch) * 0.08);
        this.pinch = d;
      }
    }, { passive: true });
    cv.addEventListener('touchend', (e) => { if (e.touches.length < 2) this.pinch = null; });
    addEventListener('keydown', (e) => {
      if (!this.isOpen) return;
      if (e.code === 'Equal' || e.code === 'NumpadAdd') this.userZoom(-0.04);
      if (e.code === 'Minus' || e.code === 'NumpadSubtract') this.userZoom(0.04);
      if (e.code === 'KeyR') this.action('retreat');
      if (e.code === 'Digit0') this.action('home');
      if (e.code === 'Digit9') this.action('max');
      if (this.in4d && e.code.startsWith('Arrow')) {
        const d = { ArrowLeft: [-22, 0], ArrowRight: [22, 0], ArrowUp: [0, -22], ArrowDown: [0, 22] }[e.code]!, ax = this.camAxes();
        this.rot4.drag(d[0], d[1], ax.right, ax.up, 1 / 30); this.idle = 0;
        return;
      }
      if (e.code === 'ArrowLeft') { this.yaw += 0.12; this.idle = 0; }
      if (e.code === 'ArrowRight') { this.yaw -= 0.12; this.idle = 0; }
      if (e.code === 'ArrowUp') { this.pitch += 0.08; this.idle = 0; }
      if (e.code === 'ArrowDown') { this.pitch -= 0.08; this.idle = 0; }
      if (e.code === 'Escape' || e.code === 'KeyM') this.close();
    });
  }
  /** 第Ⅶ層では、ドラッグが四次元の回転になる */
  private get in4d() { return (this.m3?.hyperA ?? 0) > 0.5 && (this.m3?.whole ?? 0) > 0.3; }
  private camAxes() {
    const p = this.pitch - this.lowAngle, sy = Math.sin(this.yaw), cy = Math.cos(this.yaw), sp = Math.sin(p), cp = Math.cos(p);
    return { right: [cy, 0, -sy], up: [-sy * sp, cp, -cy * sp] };
  }
  private touchDist(e: TouchEvent) { const a = e.touches[0], b = e.touches[1]; return Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY); }

  // 右端の縮尺の梯子
  private get ladder() {
    const show = this.W >= 560 && this.Hh >= 420;
    const x = this.W - (this.W < 900 ? 56 : 84);
    return { show, x, y0: 142, y1: this.Hh - 156 };
  }
  private ladderY(u: number) { const L = this.ladder; return L.y1 - ((u - this.Umin) / (this.Umax - this.Umin)) * (L.y1 - L.y0); }
  private ladderTo(y: number) { const L = this.ladder; const t = (L.y1 - y) / (L.y1 - L.y0); this.targetU = this.clampU(this.Umin + t * (this.Umax - this.Umin)); }
  /** 画面の幅 logW になる U */
  private uForW(logW: number) { return this.uForZ(logW - Math.log10(this.W)); }
  // 下中央の縮尺バー
  /** 横に持ったスマホのような、背の低い画面。注記を減らして重なりを避ける */
  private get short() { return this.Hh < 480 && this.W >= 500; }
  private get barW() { return this.short ? 130 : Math.max(200, Math.min(320, this.W - 520)); }
  private get barX() { return this.W / 2 - (this.short ? 44 : 0); }

  // ───────── 毎フレーム ─────────
  update(dt: number) {
    if (!this.isOpen) return;
    dt = Math.min(dt, 0.1);
    this.time += dt;
    this.resize();
    if (this.goalU !== null) {
      const d = this.goalU - this.targetU;
      this.targetU = this.clampU(this.targetU + Math.sign(d) * Math.min(Math.abs(d), Math.max(0.006, Math.abs(d) * 0.9) * dt));
      if (Math.abs(this.goalU - this.targetU) < 1e-5) this.goalU = null;
    }
    if (this.retreat) {
      // 宇宙の外では、章を読めるくらいの速さに抑える
      this.targetU = this.clampU(this.targetU + dt * 0.08 * this.zoomGain(this.targetU, 3.2) * (1 - 0.3 * clamp01((this.targetU - 3.4) / 0.4)));
      if (this.targetU >= this.Umax - 1e-9) this.setRetreat(false);
    }
    this.targetU = this.clampU(this.targetU);
    // 目標へ指数的に近づく（ホイールの段差をならす）
    this.U += (this.targetU - this.U) * (1 - Math.exp(-dt * 5.5));
    if (Math.abs(this.targetU - this.U) < 1e-7) this.U = this.targetU;

    // 真の縮尺の変化と、格子に見せる変化（速すぎる分は整数ぶんの「ずれ」に逃がす）
    const Z = this.Z;
    const dZ = this.lastZ === null ? 0 : Z - this.lastZ;
    this.lastZ = Z;
    const cap = (Z < UNIVERSE_LOG + 4 ? 14 : 2.6) * dt;
    const shown = Math.max(-cap, Math.min(cap, dZ));
    this.off += shown - dZ;
    this.off += (Math.round(this.off) - this.off) * (1 - Math.exp(-dt * 1.6));
    if (Math.abs(this.off) > 1e12) this.off = Math.round(this.off) % 1e6;
    this.zVel = dZ / Math.max(dt, 1e-4);
    const excess = Math.abs(dZ - shown) / Math.max(dt, 1e-4);
    const w = Math.min(1, Math.log10(1 + excess / 3) / 2.2);
    this.warp += (w - this.warp) * (1 - Math.exp(-dt * (w > this.warp ? 6 : 2.5)));

    // 慣性と、放っておくとゆっくり回る
    this.idle += dt;
    if (!this.drag) {
      this.yaw += this.yawV * dt;
      this.yawV *= Math.exp(-dt * 3);
      const auto = this.idle > 3 && !this.in4d ? Math.min(1, (this.idle - 3) / 3) * (Z > 1.2 ? 0.05 : 0.018) : 0;
      this.yaw += auto * dt;
    }
    { // 四次元の回転。見えなくなった全体は、元の向きへ戻しておく
      const G = this.m3?.G ?? 0, ax = this.camAxes();
      this.rots.forEach((r, i) => { if (G < i + 0.5 || G > i + 1.97) r.reset(); });
      if ((this.m3?.whole ?? 0) > 0) this.rot4.update(dt, !!this.drag && this.in4d, clamp01((this.idle - 2.5) / 3) * (this.m3?.whole ?? 0), this.time, ax.up, ax.right);
    }

    this.track();
    // 近くでは低く構えて断面の崖を見上げ、引くにつれて見下ろす角度へ
    const low = this.lowAngle;
    this.pitch = Math.min(1.5 + low, Math.max(0.08 + low, this.pitch));
    const pitch = this.pitch - low;

    const m3 = this.m3!;
    m3.render({
      Z, Zr: Z + this.off, yaw: this.yaw, pitch,
      T: { x: this.player.x + this.panX, y: this.player.y, z: this.player.z + this.panZ },
      player: { x: this.player.x, y: this.player.y, z: this.player.z, yaw: this.player.yaw, r: this.player.r, q: this.player.q, floor: this.player.floor },
      target: this.target ? { sx: this.target.sx, lx: this.target.lx, sz: this.target.sz, lz: this.target.lz, sy: this.target.sy ?? 0, ly: this.target.ly ?? -Infinity } : null,
      W: this.W, H: this.Hh, dpr: this.dpr, time: this.time, dt, openAge: this.time - this.openT, rots: this.rots,
    });
    this.drawHud(dt);
  }

  /** 層の移り変わりと、節目を越えたことを見張る */
  private track() {
    const logW = this.Z + Math.log10(this.W);
    const a = actAt(logW);
    if (a !== this.actPending) { this.actPending = a; this.actPendT = this.time; }
    if (this.actPending !== this.act && this.time - this.actPendT > 0.3) {
      this.act = this.actPending; this.actT = this.time;
      this.onChapter?.(this.act);
    }
    const prev = this.lastLogW;
    this.lastLogW = logW;
    if (prev !== null && logW > prev) {
      let hit: Milestone | null = null;
      for (const m of MILESTONES) if (prev < m.at && logW >= m.at) { hit = m; this.passed.add(m); }
      if (hit) this.toast = { m: hit, t: this.time };
    }
    for (const m of MILESTONES) if (logW >= m.at) this.passed.add(m);
    const atMax = this.U >= this.Umax - 2e-4;
    if (atMax && this.maxT < 0) this.maxT = this.time;
    if (!atMax) this.maxT = -1;
  }

  private resize() {
    const dpr = Math.min(devicePixelRatio, 2);
    const w = innerWidth, h = innerHeight;
    if (this.cv.width !== Math.round(w * dpr) || this.cv.height !== Math.round(h * dpr) || this.dpr !== dpr || (this.m3 && !this.sized)) {
      this.cv.width = Math.round(w * dpr); this.cv.height = Math.round(h * dpr);
      this.m3?.resize(w, h, Math.min(dpr, 1.5));
      this.sized = !!this.m3;
    }
    this.dpr = dpr;
    this.W = w; this.Hh = h;
    this.btns.zin.style.left = `${this.barX - this.barW / 2 - 52}px`;
    this.btns.zout.style.left = `${this.barX + this.barW / 2 + 6}px`;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  // ───────── 注記 ─────────
  private get openAge() { return this.time - this.openT; }
  /** 開く演出: 要素ごとに少しずつ遅れて現れる */
  private intro(delay: number) { return easeOut((this.openAge - delay) / 0.7); }

  private drawHud(dt: number) {
    const c = this.ctx;
    c.clearRect(0, 0, this.W, this.Hh);
    c.lineCap = 'round'; c.lineJoin = 'round';
    this.drawWarp(dt);
    this.drawVeil();
    this.drawFrame();
    this.drawChapterBand();
    this.drawLabels(this.m3!.labels);
    this.drawPreparing(dt);
    this.drawScaleBar();
    this.drawLadder();
    this.drawReadout();
    this.drawDecadeBar();
    this.drawInfo();
    this.drawToast();
    this.drawChapter();
    this.drawFinale();
    this.drawDial();
    if (this.in4d !== this.hint4) {
      this.hint4 = this.in4d;
      this.hintEl.textContent = this.hint4 ? 'ドラッグで四次元に回す　·　ホイールで縮尺' : 'ドラッグで回転　·　右ドラッグで移動　·　右端の梯子で縮尺';
    }
  }

  /** 断面模型の準備が間に合わなかったとき、待ってもらう一言 */
  private prepA = 0;
  /** 画面の隅まで像が埋まる第Ⅰ・Ⅶ層では、文字の置き場だけを淡く暗くする */
  private drawVeil() {
    const W = this.W, H = this.Hh, logW = this.Z + Math.log10(W);
    const a = Math.max(this.m3!.hyperA * 0.85, 0.6 * (1 - clamp01((logW - 2.4) / 0.8)));
    if (a < 0.02) return;
    this.shade(W / 2, 84, 260, 96, a * 0.85);
    if (W < 760) return;
    this.shade(190, 190, 390, 270, a);
    this.shade(W - 60, H * 0.5, 130, H * 0.46, a * 0.75);
    this.shade(W - 270, 50, 240, 34, a * 0.6);
  }

  private drawPreparing(dt: number) {
    const wait = !this.m3!.hiveReady && this.openAge > 0.6 && Math.log10(P / 2.4) > this.Z;
    this.prepA += ((wait ? 1 : 0) - this.prepA) * (1 - Math.exp(-dt * 4));
    if (this.prepA < 0.02) return;
    const c = this.ctx, cx = this.W / 2, cy = this.Hh / 2 + (this.short ? 88 : this.W < 700 || this.Hh < 900 ? -110 : 46), w = 90;
    c.save(); c.globalAlpha = this.prepA;
    c.font = `14px ${FONT}`; c.fillStyle = INK(0.8); c.textBaseline = 'alphabetic';
    spacedC(c, '図面を広げています', cx, cy, 4);
    c.strokeStyle = INK(0.18); c.lineWidth = 1;
    c.beginPath(); c.moveTo(cx - w, cy + 16.5); c.lineTo(cx + w, cy + 16.5); c.stroke();
    const t = (this.time * 0.55) % 1, a = Math.max(0, t * 1.4 - 0.4), b = Math.min(1, t * 1.4);
    c.strokeStyle = GOLD(0.95);
    c.beginPath(); c.moveTo(cx - w + a * w * 2, cy + 16.5); c.lineTo(cx - w + b * w * 2, cy + 16.5); c.stroke();
    c.restore();
  }

  /** 縮尺の変化が速すぎて見せきれないとき、中心へ流れ込む光の筋 */
  private drawWarp(dt: number) {
    const w = this.warp;
    if (w < 0.02) return;
    const c = this.ctx;
    const cx = this.W / 2, cy = this.Hh / 2, R = Math.hypot(cx, cy);
    const dir = this.zVel >= 0 ? -1 : 1;
    c.lineWidth = 1;
    for (const s of this.streaks) {
      s.r += dir * s.r * dt * (0.6 + 2.6 * w) * s.s;
      if (s.r < 0.04) { s.r = 1; s.a = Math.random() * Math.PI * 2; }
      if (s.r > 1) { s.r = 0.05; s.a = Math.random() * Math.PI * 2; }
      const r0 = s.r * R, r1 = r0 * (1 + 0.25 * w * s.s);
      const a = w * 0.5 * Math.min(1, s.r * 3) * s.s;
      const g = c.createLinearGradient(cx + Math.cos(s.a) * r0, cy + Math.sin(s.a) * r0, cx + Math.cos(s.a) * r1, cy + Math.sin(s.a) * r1);
      g.addColorStop(0, AMB(dir < 0 ? a : 0)); g.addColorStop(1, AMB(dir < 0 ? 0 : a));
      c.strokeStyle = g;
      c.beginPath(); c.moveTo(cx + Math.cos(s.a) * r0, cy + Math.sin(s.a) * r0); c.lineTo(cx + Math.cos(s.a) * r1, cy + Math.sin(s.a) * r1); c.stroke();
    }
  }

  /** ファインダーの枠: 四隅の鉤と、縁の細かな目盛り */
  private drawFrame() {
    const c = this.ctx, W = this.W, H = this.Hh;
    const a = this.intro(0.1);
    if (a <= 0) return;
    // 縁を暗くして、注記を読みやすく（映画の画面のように）
    {
      const sl = c.createLinearGradient(0, 0, Math.min(520, W * 0.4), 0);
      sl.addColorStop(0, `rgba(3,2,1,${0.82 * a})`); sl.addColorStop(1, 'rgba(3,2,1,0)');
      c.fillStyle = sl; c.fillRect(0, 0, Math.min(520, W * 0.4), H);
      const sr = c.createLinearGradient(W, 0, W - Math.min(300, W * 0.3), 0);
      sr.addColorStop(0, `rgba(3,2,1,${0.78 * a})`); sr.addColorStop(1, 'rgba(3,2,1,0)');
      c.fillStyle = sr; c.fillRect(W - Math.min(300, W * 0.3), 0, Math.min(300, W * 0.3), H);
      const st = c.createLinearGradient(0, 0, 0, 170);
      st.addColorStop(0, `rgba(3,2,1,${0.72 * a})`); st.addColorStop(1, 'rgba(3,2,1,0)');
      c.fillStyle = st; c.fillRect(0, 0, W, 170);
      const sb = c.createLinearGradient(0, H, 0, H - 150);
      sb.addColorStop(0, `rgba(3,2,1,${0.72 * a})`); sb.addColorStop(1, 'rgba(3,2,1,0)');
      c.fillStyle = sb; c.fillRect(0, H - 150, W, 150);
    }
    const m = 16, k = 46 * a, cut = 11;
    for (const [x, y, sx, sy] of [[m, m, 1, 1], [W - m, m, -1, 1], [m, H - m, 1, -1], [W - m, H - m, -1, -1]]) {
      // 隅を六角形の角度で落とした、二重の罫
      for (const [d, al] of [[0, 0.62], [5, 0.24]]) {
        c.strokeStyle = GOLD(al * a); c.lineWidth = 1;
        c.beginPath();
        c.moveTo(x + sx * d + 0.5, y + sy * (k + cut) + 0.5); c.lineTo(x + sx * d + 0.5, y + sy * (cut * 1.73 + d * 0.4) + 0.5);
        c.lineTo(x + sx * (cut + d * 0.4) + 0.5, y + sy * d + 0.5); c.lineTo(x + sx * (k + cut) * 1.6 + 0.5, y + sy * d + 0.5);
        c.stroke();
      }
    }
    // 上下の縁の目盛り（中央が細かい）
    c.strokeStyle = GOLD(0.34 * a);
    c.beginPath();
    for (let i = -12; i <= 12; i++) {
      const x = Math.round(W / 2 + i * 14) + 0.5, l = i % 4 === 0 ? 6 : 3;
      c.moveTo(x, m); c.lineTo(x, m + l);
      c.moveTo(x, H - m); c.lineTo(x, H - m - l);
    }
    c.stroke();
    // 中心の十字（ごく淡く）
    const cx = W / 2, cy = H / 2;
    c.strokeStyle = INK(0.1 * a);
    c.beginPath(); c.moveTo(cx - 40, cy + 0.5); c.lineTo(cx - 26, cy + 0.5); c.moveTo(cx + 26, cy + 0.5); c.lineTo(cx + 40, cy + 0.5);
    c.moveTo(cx + 0.5, cy - 40); c.lineTo(cx + 0.5, cy - 26); c.moveTo(cx + 0.5, cy + 26); c.lineTo(cx + 0.5, cy + 40); c.stroke();
  }

  private drawLabels(labels: Label[]) {
    const c = this.ctx;
    const ia = this.intro(0.5), age = this.time - this.actT;
    const chap = smooth(0, 0.4, age) * (1 - smooth(3.6, 4.6, age));
    for (const l of labels) {
      // 章の題が出ているあいだ、題の上にかかる札は退く
      const under = Math.abs(l.x - this.W / 2) < 460 && l.y > this.chapterY - this.chapterSize * 2 && l.y < this.chapterY + 110;
      const la = l.a * ia * (under ? 1 - chap : 1);
      if (la < 0.01) continue;
      if (l.kind === 'land') this.shade(l.x, l.y - 34, 96, 34, la * 0.7);
      else if (l.kind === 'block') this.shade(l.x + 100, l.y - 14, 150, 38, la * 0.75);
      else if (l.kind === 'universe') this.shade(l.x - 80, l.y + 78, 150, 40, la * 0.8);
      else if (l.kind === 'player' && l.text) this.shade(l.x + 130, l.y - 28, 170, 42, la * 0.8);
      if (l.kind === 'land') {
        c.strokeStyle = COOLC(0.5 * la); c.lineWidth = 0.6;
        c.beginPath(); c.moveTo(l.x, l.y - 4); c.lineTo(l.x, l.y - 18); c.stroke();
        c.fillStyle = COOLC(0.95 * la); c.font = `14px ${FONT}`; c.textAlign = 'center'; c.textBaseline = 'bottom';
        spacedC(c, l.text, l.x, l.y - 34, 2);
        if (l.sub) { c.fillStyle = COOLC(0.6 * la); c.font = `12px ${FONT}`; txt(c, l.sub, l.x, l.y - 21); }
      } else if (l.kind === 'block') {
        c.strokeStyle = GOLD(0.5 * la); c.lineWidth = 0.7;
        c.beginPath(); c.moveTo(l.x + 2, l.y - 2); c.lineTo(l.x + 14, l.y - 14); c.lineTo(l.x + 120, l.y - 14); c.stroke();
        c.fillStyle = GOLD(0.92 * la); c.font = `14px ${FONT}`; c.textAlign = 'left'; c.textBaseline = 'bottom';
        txt(c, l.text, l.x + 16, l.y - 18);
        if (l.sub) { c.fillStyle = INK(0.5 * la); c.font = `12px ${FONT}`; c.textBaseline = 'top'; txt(c, l.sub, l.x + 16, l.y - 9); }
      } else if (l.kind === 'universe') {
        // 点になった宇宙: 引き出し線つきの丸
        const r = Math.max(3.5, Math.min(l.r ?? 0, 40));
        c.strokeStyle = COOLC(0.9 * la); c.lineWidth = 0.8;
        c.beginPath(); c.arc(l.x, l.y, r, 0, Math.PI * 2); c.stroke();
        const ex = l.x - 120, ey = l.y + 78;
        c.strokeStyle = COOLC(0.5 * la);
        c.beginPath(); c.moveTo(l.x - r * 0.7, l.y + r * 0.7); c.lineTo(ex + 40, ey); c.lineTo(ex - 60, ey); c.stroke();
        c.fillStyle = COOLC(0.95 * la); c.font = `14px ${FONT}`; c.textAlign = 'left'; c.textBaseline = 'bottom';
        txt(c, l.text, ex - 60, ey - 4);
        c.fillStyle = COOLC(0.65 * la); c.font = `12px ${FONT}`; c.textBaseline = 'top';
        txt(c, l.sub ?? '', ex - 60, ey + 4);
      } else if (l.kind === 'player' && l.text) {
        c.strokeStyle = INK(0.55 * la); c.lineWidth = 0.7;
        c.beginPath(); c.moveTo(l.x + 8, l.y - 8); c.lineTo(l.x + 30, l.y - 30); c.lineTo(l.x + 150, l.y - 30); c.stroke();
        c.fillStyle = INK(0.95 * la); c.font = `14px ${FONT}`; c.textAlign = 'left'; c.textBaseline = 'bottom';
        spaced(c, l.text, l.x + 34, l.y - 34, 1.5);
        c.fillStyle = INK(0.5 * la); c.font = `12px ${FONT}`; c.textBaseline = 'top';
        const roomsPerPx = this.Z - Math.log10(P);
        if (roomsPerPx > 0.3) txt(c, `画面の 1 画素 ≈ ${sci(roomsPerPx)} 室ぶんの幅`, l.x + 34, l.y - 26);
        else txt(c, bearing(this.player.q, this.player.r, this.player.floor) || 'The First Hexagon', l.x + 34, l.y - 26);
      } else if (l.kind === 'floors') {
        this.drawFloors(l, la);
      } else if (l.kind === 'whole') {
        this.drawWhole(l, la);
      } else if (l.kind === 'room4') {
        this.drawRoom4(l, la);
      } else if (l.kind === 'target' && this.target) {
        this.drawTarget(l);
      }
    }
  }

  /** 文字が像に沈まないように敷く、縁のぼけた影 */
  private shade(x: number, y: number, w: number, h: number, a: number) {
    const c = this.ctx;
    c.save(); c.translate(x, y); c.scale(w, h);
    const g = c.createRadialGradient(0, 0, 0, 0, 0, 1);
    g.addColorStop(0, `rgba(3,3,5,${0.8 * a})`); g.addColorStop(0.55, `rgba(3,3,5,${0.62 * a})`); g.addColorStop(1, 'rgba(3,3,5,0)');
    c.fillStyle = g; c.fillRect(-1, -1, 2, 2); c.restore();
  }

  /** 第Ⅰ層: 上下に重なる階の目盛り */
  private drawFloors(l: Label, a: number) {
    const c = this.ctx, p = l.pts!;
    if (p.length < 2 || l.x > this.W - 190) return;
    c.lineWidth = 1; c.textAlign = 'left'; c.textBaseline = 'middle';
    let lastY = -1e9;
    for (let i = 0; i < p.length; i++) {
      const { x, y, k } = p[i], f = a * (k === 0 ? 1 : Math.exp(-Math.abs(k) / (k > 0 ? 1.6 : 6)));
      if (i + 1 < p.length) { c.strokeStyle = INK(0.34 * f); c.beginPath(); c.moveTo(x, y); c.lineTo(p[i + 1].x, p[i + 1].y); c.stroke(); }
      if (k !== 0 && (Math.abs(y - lastY) < 17 || Math.abs(y - p.find((q) => q.k === 0)!.y) < 17)) continue;
      lastY = y;
      const n = this.player.floor + k, len = k === 0 ? 26 : 9;
      c.strokeStyle = k === 0 ? GOLD(0.95 * f) : COOLC(0.6 * f);
      c.beginPath(); c.moveTo(x, y); c.lineTo(x + len, y); c.stroke();
      if (k === 0) this.shade(x + 78, y, 92, 24, f * 0.9);
      c.font = `${k === 0 ? 13 : 10}px ${FONT}`; c.fillStyle = k === 0 ? GOLD(1 * f) : COOLC(0.95 * f);
      if (k === 0) spaced(c, `第 ${n} 階`, x + len + 8, y + 0.5, 1.5); else txt(c, `${n}`, x + len + 6, y + 0.5);
    }
  }

  /** 第Ⅶ層: 一粒の光へ縮んでいく、さっきまでの全体 */
  private drawWhole(l: Label, a: number) {
    if (l.behind) return;
    const c = this.ctx, r = Math.max(7, (l.r ?? 0) * 1.06), k = Math.SQRT1_2;
    c.strokeStyle = GOLD(0.55 * a); c.lineWidth = 0.9;
    c.setLineDash([2, 5]); c.beginPath(); c.arc(l.x, l.y, r, 0, Math.PI * 2); c.stroke(); c.setLineDash([]);
    const w = this.W < 700 ? 172 : 190, ax = l.x + r * k, y = l.y - r * k, x = Math.min(ax, this.W - w - 40);
    c.beginPath(); c.moveTo(ax, y); c.lineTo(x + 26, y - 26); c.lineTo(x + 26 + w, y - 26); c.stroke();
    this.shade(x + 30 + w / 2, y - 28, w * 0.8, 44, a);
    c.textAlign = 'left'; c.textBaseline = 'bottom';
    c.fillStyle = INK(0.96 * a); c.font = `${this.W < 700 ? 12 : 14}px ${FONT}`; spaced(c, l.text, x + 30, y - 31, 1.5);
    c.fillStyle = GOLD(0.75 * a); c.font = `13px ${FONT}`; c.textBaseline = 'top'; txt(c, l.sub ?? '', x + 30, y - 20);
  }

  /** 第Ⅶ層: あなたの室の印 */
  private drawRoom4(l: Label, a: number) {
    const c = this.ctx, r = 9 + 1.5 * Math.sin(this.time * 2.4);
    if (a < 0.01 || l.behind) return;
    const s = l.x > this.W * 0.72 ? -1 : 1;
    this.shade(l.x + s * 70, l.y - 36, 86, 30, a * 0.42);
    c.strokeStyle = GOLD(1 * a); c.lineWidth = 1.5;
    c.beginPath();
    for (let i = 0; i < 6; i++) { const t = (i * Math.PI) / 3; c[i ? 'lineTo' : 'moveTo'](l.x + Math.cos(t) * r, l.y + Math.sin(t) * r); }
    c.closePath(); c.stroke();
    c.strokeStyle = GOLD(0.5 * a); c.lineWidth = 0.7;
    c.beginPath(); c.moveTo(l.x + s * 9, l.y - 9); c.lineTo(l.x + s * 26, l.y - 26); c.lineTo(l.x + s * 110, l.y - 26); c.stroke();
    c.fillStyle = INK(0.95 * a); c.font = `14px ${FONT}`; c.textBaseline = 'bottom'; c.textAlign = 'left';
    spaced(c, l.text, s > 0 ? l.x + 30 : l.x - 108, l.y - 30, 1.5);
  }

  /** 第Ⅶ層: 四次元の回転の目盛り。二周で一回り */
  private drawDial() {
    const a = smooth(0.35, 0.95, this.m3?.whole ?? 0) * smooth(0.5, 1, this.m3?.hyperA ?? 0) * this.intro(0.6) * smooth(3.6, 4.6, this.time - this.actT);
    if (a < 0.01 || this.W < 340) return;
    const narrow = this.W < 700;
    const c = this.ctx, cx = this.W / 2, cy = narrow ? 226 : this.Hh - 186 + (this.maxT >= 0 ? 56 * smooth(1, 2.6, this.time - this.maxT) : 0);
    const deg = this.rot4.degrees, turn = (deg / 360) * Math.PI * 2;
    c.save(); c.globalAlpha = a;
    // 文字が像に沈まないよう、下に薄い影を敷く
    c.save(); c.translate(cx, cy + (narrow ? 16 : -16)); c.scale(1, 0.22);
    const sh = c.createRadialGradient(0, 0, 0, 0, 0, 340);
    sh.addColorStop(0, 'rgba(2,2,3,0.86)'); sh.addColorStop(0.5, 'rgba(2,2,3,0.74)'); sh.addColorStop(1, 'rgba(2,2,3,0)');
    c.fillStyle = sh; c.fillRect(-340, -340, 680, 680); c.restore();
    // 二重の輪: 内側が一周目、外側が二周目
    c.lineWidth = 1; c.strokeStyle = INK(0.18);
    for (const r of [15, 21]) { c.beginPath(); c.arc(cx, cy, r, 0, Math.PI * 2); c.stroke(); }
    c.lineWidth = 2; c.strokeStyle = GOLD(0.95);
    const arc = (r: number, t: number) => { if (t <= 0) return; c.beginPath(); c.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + Math.min(t, Math.PI * 2)); c.stroke(); };
    arc(15, turn); arc(21, turn - Math.PI * 2);
    const rr = deg > 360 ? 21 : 15;
    c.fillStyle = GOLD(1); c.beginPath(); c.arc(cx + Math.sin(turn) * rr, cy - Math.cos(turn) * rr, 2.6, 0, Math.PI * 2); c.fill();
    c.textBaseline = 'middle'; c.textAlign = 'right';
    c.font = `12px ${FONT}`; c.fillStyle = INK(0.8); txt(c, '四次元の回転', cx - 36, cy);
    c.textAlign = 'left'; c.font = `16px ${SERIF}`; c.fillStyle = INK(0.92);
    txt(c, `${Math.round(deg)}°`, cx + 34, cy + 0.5);
    const w = txtW(c, '720°');
    c.font = `12px ${FONT}`; c.fillStyle = INK(0.7); txt(c, '/ 720°', cx + 40 + w, cy + 1);
    // ひとこと
    const x = this.rot4.crossed, since = x ? this.time - x.t : 99;
    const msg = x && since < 7 ? (x.half ? '一周した。なのに、あなたの室はちょうど反対側にいる。' : '二周して、ようやく元に戻った。')
      : this.rot4.touched ? '' : ['これが全体に見える。けれど、まだ引ける。', 'これも、全体ではなかった。', 'ドラッグで回す。ただし、これは三次元の回転ではない。'][nearestWhole(this.m3?.G ?? 0) - 1];
    if (msg) {
      c.globalAlpha = a * (x && since < 7 ? smooth(0, 0.6, since) * (1 - smooth(5.8, 7, since)) : 0.8);
      c.textAlign = 'center'; c.font = `14px ${FONT}`; c.fillStyle = INK(0.85);
      txt(c, msg, cx, cy + (narrow ? 42 : -40));
    }
    c.restore();
  }

  private drawTarget(l: Label & { behind?: boolean }) {
    const c = this.ctx, t = this.target!;
    const m = 70;
    const inside = l.a > 0.5 && !l.behind && l.x > m && l.x < this.W - m && l.y > m && l.y < this.Hh - m;
    const blink = 0.6 + 0.4 * Math.sin(this.time * 3.3);
    c.font = `13px ${FONT}`; c.textBaseline = 'bottom';
    if (inside) {
      c.fillStyle = COOLC(0.95); c.textAlign = 'left';
      txt(c, '見つけた本', l.x + 16, l.y - 8);
      c.fillStyle = COOLC(0.6); c.font = `12px ${FONT}`; c.textBaseline = 'top';
      txt(c, t.floorText, l.x + 16, l.y + 2);
      return;
    }
    const cx = this.W / 2, cy = this.Hh / 2;
    let dx = l.x - cx, dy = l.y - cy;
    if (l.behind) { dx = -dx; dy = -dy; }
    if (dx === 0 && dy === 0) dx = 1;
    const k = Math.min((this.W / 2 - m) / Math.abs(dx || 1e-9), (this.Hh / 2 - m) / Math.abs(dy || 1e-9));
    const ex = cx + dx * k, ey = cy + dy * k, ang = Math.atan2(dy, dx);
    c.save(); c.translate(ex, ey); c.rotate(ang);
    c.strokeStyle = COOLC(0.9 * blink); c.lineWidth = 1;
    c.beginPath(); c.moveTo(-24, 0); c.lineTo(0, 0); c.moveTo(-8, -5); c.lineTo(0, 0); c.lineTo(-8, 5); c.stroke();
    c.restore();
    c.fillStyle = COOLC(0.9); c.textAlign = ex > cx ? 'right' : 'left';
    const lx = ex - Math.cos(ang) * 32, ly = ey - Math.sin(ang) * 32;
    txt(c, `見つけた本まで ${lengthText(t.ld)}`, lx, ly - 4);
    c.fillStyle = COOLC(0.55); c.font = `12px ${FONT}`; c.textBaseline = 'top';
    txt(c, t.floorText, lx, ly + 2);
  }

  /** 画面上部中央: 画面の幅を大きな数字で。指数は回転する数字盤 */
  private drawReadout() {
    const c = this.ctx;
    const logW = this.Z + Math.log10(this.W);
    const fa = this.intro(0.35);
    if (fa <= 0) return;
    const narrow = this.W < 700;
    c.save(); c.globalAlpha = fa;
    const cx = this.W / 2;
    const y0 = this.short ? 30 : narrow ? 134 : 48;
    c.textAlign = 'center'; c.textBaseline = 'alphabetic';
    c.fillStyle = AMB(0.95); c.font = `13px ${FONT}`;
    spacedC(c, '画面の幅', cx, y0, 5);
    const big = this.short ? 28 : narrow ? 32 : 56;
    const yb = y0 + big + 4;
    if (logW < 24) {
      c.fillStyle = INK(0.97); c.font = `300 ${big}px ${FONT}`;
      txt(c, lengthText(logW), cx, yb);
    } else {
      // 10^N m: 指数 N は桁ごとに回る
      c.font = `300 ${big}px ${FONT}`;
      const wMain = txtW(c, '10');
      const es = big * 0.56;
      const wExp = this.odometerWidth(logW, es);
      c.font = `${big * 0.42}px ${FONT}`;
      const wUnit = txtW(c, ' m');
      let x = cx - (wMain + wExp + wUnit + 4) / 2;
      c.textAlign = 'left';
      c.fillStyle = INK(0.97); c.font = `300 ${big}px ${FONT}`; txt(c, '10', x, yb); x += wMain + 2;
      const hot = Math.min(1, this.warp * 1.4);
      const col = hot > 0.05 ? `rgba(255,${Math.round(232 - 50 * hot)},${Math.round(200 - 100 * hot)},0.98)` : INK(0.97);
      this.odometer(logW, x, yb - big * 0.5, es, col); x += wExp + 2;
      c.fillStyle = INK(0.65); c.font = `${big * 0.42}px ${FONT}`; txt(c, ' m', x, yb);
      c.textAlign = 'center';
    }
    // 比較の一行
    let cmp = '';
    if (logW > UNIVERSE_LOG + 0.3) {
      const k = logW - UNIVERSE_LOG;
      cmp = k < 6 ? `観測可能な宇宙の ${Math.round(Math.pow(10, k)).toLocaleString('en-US')} 倍` : `観測可能な宇宙の 10${supNum(Math.floor(k))} 倍`;
    } else {
      let best = LANDMARKS[0];
      for (const l of LANDMARKS) if (l.log <= logW + 0.15) best = l;
      const ratio = Math.pow(10, logW - best.log);
      cmp = ratio < 1.5 ? `≈ ${best.name}の大きさ` : `≈ ${best.name}の ${ratio < 100 ? ratio.toFixed(1) : Math.round(ratio).toLocaleString('en-US')} 倍`;
    }
    c.fillStyle = INK(0.8); c.font = `${narrow ? 13 : 15}px ${FONT}`;
    txt(c, cmp, cx, yb + 29);
    c.restore();
  }

  /** 桁ごとに回る数字（v の整数部を表示。下の桁が 9→0 へ回るときだけ上の桁も回る） */
  private odometer(v: number, x: number, yMid: number, size: number, col: string) {
    const c = this.ctx;
    const n = Math.floor(v);
    const digits = String(n).length;
    c.font = `${size}px ${FONT}`;
    const dw = txtW(c, '0'), cw = txtW(c, ',');
    const h = size * 1.05;
    c.save();
    c.fillStyle = col; c.textAlign = 'left'; c.textBaseline = 'middle';
    let xx = x;
    for (let i = digits - 1; i >= 0; i--) {
      const p = Math.pow(10, i);
      const d = Math.floor(v / p) % 10;
      const lower = v - Math.floor(v / p) * p;          // この桁より下の値
      const roll = Math.max(0, lower - (p - 1));        // 下が全部 9 のときだけ回る
      c.save();
      c.beginPath(); c.rect(xx - 1, yMid - h / 2, dw + 2, h); c.clip();
      const y = yMid - roll * h;
      txt(c, String(d), xx, y);
      txt(c, String((d + 1) % 10), xx, y + h);
      c.restore();
      xx += dw;
      if (i > 0 && i % 3 === 0) { txt(c, ',', xx, yMid); xx += cw; }
    }
    c.restore();
  }
  private odometerWidth(v: number, size: number) {
    const c = this.ctx;
    c.font = `${size}px ${FONT}`;
    const n = String(Math.floor(v)).length;
    return n * txtW(c, '0') + Math.floor((n - 1) / 3) * txtW(c, ',');
  }

  /** 宇宙を越えたら出る、桁数の一直線。人から宇宙までの 27 桁が、どれほど小さいか */
  private drawDecadeBar() {
    const logW = this.Z + Math.log10(this.W);
    const a = smooth(UNIVERSE_LOG + 1, UNIVERSE_LOG + 5, logW) * (this.maxT >= 0 ? 1 - smooth(0.5, 2, this.time - this.maxT) : 1);
    if (a <= 0) return;
    const c = this.ctx;
    const x0 = Math.max(40, this.W / 2 - 360), x1 = Math.min(this.W - 160, this.W / 2 + 360);
    if (x1 - x0 < 240) return;
    const y = this.Hh - 120;
    const max = LOG_LIB_X;
    const X = (d: number) => x0 + (d / max) * (x1 - x0);
    c.save();
    c.globalAlpha = a;
    this.shade((x0 + x1) / 2, y - 4, (x1 - x0) * 0.62, 46, 0.9);
    c.strokeStyle = INK(0.5); c.lineWidth = 1;
    c.beginPath(); c.moveTo(x0, y); c.lineTo(x1, y); c.stroke();
    c.font = `11px ${FONT}`; c.fillStyle = INK(0.68); c.textAlign = 'center'; c.textBaseline = 'top';
    for (let d = 0; d <= max; d += 100000) {
      const x = X(d);
      c.beginPath(); c.moveTo(x, y - 3); c.lineTo(x, y + 3); c.stroke();
      txt(c, d === 0 ? '10⁰' : `10${supNum(d)}`, x, y + 9);
    }
    // 既知のすべて（人〜宇宙）
    const xu = X(UNIVERSE_LOG);
    c.strokeStyle = COOLC(0.95); c.lineWidth = 2;
    c.beginPath(); c.moveTo(x0, y); c.lineTo(Math.max(x0 + 1, xu), y); c.stroke();
    c.lineWidth = 0.6;
    c.beginPath(); c.moveTo(x0, y - 2); c.lineTo(x0 + 6, y - 18); c.lineTo(x0 + 26, y - 18); c.stroke();
    c.fillStyle = COOLC(0.9); c.textAlign = 'left'; c.textBaseline = 'bottom'; c.font = `12px ${FONT}`;
    txt(c, `人から観測可能な宇宙まで 27 桁 ── この線の ${(27 / max * 100).toFixed(4)}%`, x0 + 30, y - 12);
    // 現在
    const xc = X(Math.min(max, logW));
    c.strokeStyle = AMB(0.9); c.lineWidth = 2;
    c.beginPath(); c.moveTo(xu, y); c.lineTo(xc, y); c.stroke();
    c.fillStyle = GOLD(0.95);
    c.beginPath(); c.moveTo(xc, y - 3); c.lineTo(xc - 4.5, y - 10); c.lineTo(xc + 4.5, y - 10); c.closePath(); c.fill();
    c.fillStyle = INK(0.75); c.textAlign = 'right'; c.font = `12px ${FONT}`;
    txt(c, `図書館の一辺 10${supNum(Math.floor(max))} m`, x1, y - 12);
    c.restore();
  }

  // ───────── 縮尺バー（下中央） ─────────
  private drawScaleBar() {
    const c = this.ctx;
    const a = this.intro(0.6);
    if (a <= 0) return;
    const Z = this.Z;
    const logW = Z + Math.log10(this.W);
    const cx = this.barX, by = this.Hh - (this.W < 700 && !this.short ? 100 : 54);   // 狭い画面では、右下のボタンと重ならないように一段上へ
    const bw = this.barW;
    c.save(); c.globalAlpha = a;
    c.fillStyle = 'rgba(13,10,7,.86)'; c.strokeStyle = GOLD(0.42); c.lineWidth = 1;
    {
      const l = cx - bw / 2 + 0.5, rr = cx + bw / 2 - 0.5, n = 9;
      c.beginPath(); c.moveTo(l, by); c.lineTo(l + n, by - 19.5); c.lineTo(rr - n, by - 19.5); c.lineTo(rr, by); c.lineTo(rr - n, by + 19.5); c.lineTo(l + n, by + 19.5); c.closePath();
      c.fill(); c.stroke();
    }
    if (logW < 28) {
      // ├── 10 m ──┤
      const nl = niceLength(Z + Math.log10(Math.min(90, bw * 0.4)));
      const len = Math.pow(10, nl - Z);
      const label = lengthText(nl);
      c.font = `14px ${FONT}`; c.textBaseline = 'middle';
      const tw = txtW(c, label);
      const half = len / 2 + tw / 2 + 8;
      c.strokeStyle = INK(0.75); c.lineWidth = 1;
      c.beginPath();
      c.moveTo(cx - half, by - 4); c.lineTo(cx - half, by + 4);
      c.moveTo(cx - half, by); c.lineTo(cx - tw / 2 - 6, by);
      c.moveTo(cx + tw / 2 + 6, by); c.lineTo(cx + half, by);
      c.moveTo(cx + half, by - 4); c.lineTo(cx + half, by + 4);
      c.stroke();
      c.fillStyle = INK(0.9); c.textAlign = 'center';
      txt(c, label, cx, by + 1);
    } else {
      // 長さの物差しは意味を失う。かわりに縮尺の比
      c.font = `13px ${FONT}`; c.textBaseline = 'middle'; c.textAlign = 'center';
      c.fillStyle = INK(0.7);
      txt(c, `縮尺　${ratioText(Z)}`, cx, by + 1);
    }
    c.restore();
  }

  // ───────── 縮尺の梯子（右端） ─────────
  private drawLadder() {
    const L = this.ladder;
    if (!L.show) return;
    const a = this.intro(0.45);
    if (a <= 0) return;
    const c = this.ctx;
    const x = L.x, y0 = L.y0, y1 = L.y1;
    const yc = this.ladderY(this.U), yt = this.ladderY(this.targetU);
    const grow = easeOut((this.openAge - 0.45) / 1.1);
    c.save(); c.globalAlpha = a;
    // 背骨
    const top = y1 - (y1 - y0) * grow;
    c.strokeStyle = INK(0.22); c.lineWidth = 1;
    c.beginPath(); c.moveTo(x + 0.5, top); c.lineTo(x + 0.5, y1); c.stroke();
    // 10 m ごとの細かい目盛り（log W = 0..30）: 下にぎっしり詰まる
    c.strokeStyle = INK(0.18);
    c.beginPath();
    for (let k = -1; k <= 30; k++) {
      const y = Math.round(this.ladderY(this.uForW(k))) + 0.5;
      if (y < top) continue;
      c.moveTo(x - 3, y); c.lineTo(x + 3, y);
    }
    c.stroke();
    // 層の境と番号（右側）

    for (let i = 0; i < ACTS.length; i++) {
      const u0 = i === 0 ? this.Umin : this.uForW(ACTS[i].from);
      const u1 = i + 1 < ACTS.length ? this.uForW(ACTS[i + 1].from) : this.Umax;
      const ya = this.ladderY(u0), yb = this.ladderY(u1);

      if (ya < top) continue;
      const on = i === this.act;
      c.strokeStyle = on ? AMB(0.7) : INK(0.25); c.lineWidth = 1;
      c.beginPath(); c.moveTo(x + 8.5, ya - 1); c.lineTo(x + 8.5, Math.max(top, yb + 2)); c.stroke();
      c.beginPath(); c.moveTo(x + 5, Math.round(ya) + 0.5); c.lineTo(x + 12, Math.round(ya) + 0.5); c.stroke();
      const ym = (ya + Math.max(top, yb)) / 2;
      if (ya - yb > 14) {
        c.font = `${on ? 17 : 13}px ${SERIF}`; c.textAlign = 'left'; c.textBaseline = 'middle';
        c.fillStyle = on ? GOLD(1) : INK(0.62);
        txt(c, ACTS[i].n, x + 16, ym);
      }
    }
    // 目印の名（左側）。重なるものは省く
    c.font = `12px ${FONT}`; c.textAlign = 'right'; c.textBaseline = 'middle';
    let lastY = 1e9;
    const marks: [string, number][] = [['人', LANDMARKS[0].log], ['閲覧室', LANDMARKS[1].log], ['都市', LANDMARKS[3].log], ['地球', LANDMARKS[4].log],
      ['太陽系', LANDMARKS[6].log], ['銀河', LANDMARKS[8].log], ['観測可能な宇宙', UNIVERSE_LOG], ['プランクの入れ子', UNIVERSE_LOG + NEST],
      ['10¹⁰⁰⁰ m', 1000], ['10¹⁰⁰⁰⁰ m', 10000], ['10¹⁰⁰⁰⁰⁰ m', 100000], ['図書館の一辺', LOG_LIB_X]];
    for (const [name, lg] of marks) {
      const y = this.ladderY(Math.min(this.Umax, this.uForW(lg)));
      if (y < top || Math.abs(lastY - y) < 15) continue;
      lastY = y;
      const near = Math.abs(y - yc) < 13;
      c.fillStyle = near ? INK(0) : INK(lg <= UNIVERSE_LOG ? 0.8 : 0.66);
      txt(c, name, x - 10, y);
      c.strokeStyle = INK(0.3);
      c.beginPath(); c.moveTo(x - 6, Math.round(y) + 0.5); c.lineTo(x - 1, Math.round(y) + 0.5); c.stroke();
    }
    // 節目（小さな点）
    for (const m of MILESTONES) {
      const y = this.ladderY(this.uForW(m.at));
      if (y < top) continue;
      const done = this.passed.has(m);
      c.fillStyle = done ? GOLD(0.85) : INK(0.25);
      c.beginPath(); c.arc(x + 0.5, y, done ? 1.8 : 1.4, 0, Math.PI * 2); c.fill();
    }
    // ここまでを金色で
    const g = c.createLinearGradient(0, y1, 0, yc);
    g.addColorStop(0, AMB(0.25)); g.addColorStop(1, AMB(0.95));
    c.strokeStyle = g; c.lineWidth = 1.6;
    c.beginPath(); c.moveTo(x + 0.5, y1); c.lineTo(x + 0.5, Math.max(top, yc)); c.stroke();
    // 目標
    if (Math.abs(yt - yc) > 2) {
      c.strokeStyle = AMB(0.45); c.lineWidth = 1;
      c.beginPath(); c.moveTo(x - 7, Math.round(yt) + 0.5); c.lineTo(x + 7, Math.round(yt) + 0.5); c.stroke();
    }
    // 現在地: 菱形と、横へ伸びる指示線
    if (yc >= top) {
      c.fillStyle = GOLD(1);
      c.beginPath(); c.closePath(); hexPath(c, x + 0.5, yc, 7); c.fill();
      c.strokeStyle = GOLD(0.5); c.lineWidth = 1; hexPath(c, x + 0.5, yc, 11.5); c.stroke();
      c.strokeStyle = GOLD(0.6); c.lineWidth = 1;
      c.beginPath(); c.moveTo(x - 11, Math.round(yc) + 0.5); c.lineTo(x - 22, Math.round(yc) + 0.5); c.stroke();
      const logW = this.Z + Math.log10(this.W);
      c.font = `12px ${FONT}`; c.fillStyle = GOLD(0.9); c.textAlign = 'right'; c.textBaseline = 'middle';
      txt(c, logW < 24 ? lengthText(logW) : `10${supNum(Math.floor(logW))} m`, x - 26, yc);
    }
    // 上下の見出し
    c.font = `11px ${FONT}`; c.textAlign = 'center'; c.fillStyle = INK(0.7);
    c.textBaseline = 'bottom'; spacedC(c, '全体', x, y0 - 12, 3);
    c.textBaseline = 'top'; spacedC(c, '一室', x, y1 + 12, 3);
    c.restore();
  }

  // ───────── 左上の情報 ─────────
  private drawInfo() {
    const c = this.ctx;
    const Z = this.Z;
    const logW = Z + Math.log10(this.W), logH = Z + Math.log10(this.Hh);
    const logRX = Math.min(LOG_SIDE, Math.max(0, logW - Math.log10(P))), logRZ = Math.min(LOG_SIDE, Math.max(0, logH - Math.log10(D)));
    const logRY = Math.min(LOG_SIDE, Math.max(0, logH - Math.log10(3)));
    const logRooms = logRX + logRZ + (Z > 0 ? logRY : 0);
    const narrow = this.W < 700;
    const x = narrow ? 22 : 38;
    const a0 = this.intro(0.2);
    if (a0 <= 0) return;
    c.save(); c.globalAlpha = a0;
    const act = ACTS[this.act];
    c.textAlign = 'left'; c.textBaseline = 'alphabetic';
    c.font = `13px ${FONT}`; c.fillStyle = AMB(0.95);
    spaced(c, 'バベルの図書館　立体図', x, 52, 2);
    c.font = `300 ${narrow ? 22 : 32}px ${FONT}`; c.fillStyle = INK(0.98);
    txt(c, act.title, x, narrow ? 82 : 94);
    {
      const tw = txtW(c, act.title);
      c.font = `13px ${FONT}`; c.fillStyle = GOLD(0.95);
      spaced(c, `第${['一', '二', '三', '四', '五', '六', '七'][this.act]}層`, x + tw + 16, narrow ? 82 : 93, 1.5);
      // 七つの層。通りすぎた層には灯りがともる
      for (let k = 0; k < ACTS.length; k++) {
        hexPath(c, x + 6 + k * 19, narrow ? 100 : 117, 5.5);
        if (k <= this.act) { c.fillStyle = k === this.act ? GOLD(1) : AMB(0.5); c.fill(); }
        else { c.strokeStyle = INK(0.4); c.lineWidth = 1; c.stroke(); }
      }
    }
    if (this.short) { c.restore(); return; }
    if (narrow) { c.restore(); this.drawCorner(x); return; }
    let y = 158;
    let i = 0;
    const row = (k: string, v: string, a = 0.9) => {
      const ra = this.intro(0.35 + i * 0.07); i++;
      if (ra <= 0) { y += 27; return; }
      c.globalAlpha = a0 * ra;
      const RW = this.W >= 1100 ? 446 : 372;
      c.strokeStyle = GOLD(0.16); c.lineWidth = 1;
      c.beginPath(); c.moveTo(x, y + 8.5); c.lineTo(x + RW, y + 8.5); c.stroke();
      c.font = `13px ${FONT}`; c.fillStyle = AMB(0.85); txt(c, k, x, y);
      const kw = txtW(c, k);
      c.fillStyle = INK(a); c.font = `14px ${FONT}`;
      // 長い値は右揃えをやめ、見出しのすぐ後ろから
      if (kw + txtW(c, v) + 16 > RW) txt(c, v, x + kw + 12, y);
      else { c.textAlign = 'right'; txt(c, v, x + RW, y); c.textAlign = 'left'; }
      y += 27;
    };
    row('縮尺', ratioText(Z));
    row('見えている閲覧室', sci(logRooms));
    row('その本', `${sci(logRooms + Math.log10(BOOKS_PER_ROOM))} 冊`);
    row('端から端まで歩くと', durationText(logW - Math.log10(WALK_SPEED)));
    row('光でも', lightText(logW - LIGHT_LOG));
    if (logW > UNIVERSE_LOG + 0.5) {
      const k = logW - UNIVERSE_LOG;
      row('並ぶ宇宙', k < 6 ? `${Math.round(Math.pow(10, k)).toLocaleString('en-US')} 個ぶんの幅` : `10${supNum(Math.floor(k))} 個ぶんの幅`);
      const nest = k / NEST;
      if (nest >= 0.5) row('プランクの入れ子', `${nest < 10 ? nest.toFixed(1) : Math.floor(nest).toLocaleString('en-US')} 段`);
    }
    if (logW >= 100) {
      const digits = Math.floor(logW) + 1;
      row('幅を書き下すと', digits < PAGE_CHARS ? `${digits.toLocaleString('en-US')} 桁` : `${digits.toLocaleString('en-US')} 桁（${(digits / PAGE_CHARS).toFixed(1)} 頁）`);
    }
    c.globalAlpha = a0;
    if (this.target) {
      y += 6;
      c.fillStyle = COOLC(0.9); c.font = `14px ${FONT}`;
      txt(c, `見つけた本まで　${lengthText(this.target.ld)}`, x, y); y += 20;
      c.fillStyle = COOLC(0.6);
      txt(c, `歩いて　${durationText(this.target.ld - Math.log10(WALK_SPEED))}`, x, y); y += 22;
    }
    c.restore();
    this.drawCorner(x);
  }

  /** 左下: 階と座標、図書館全体の数 */
  private drawCorner(x: number) {
    const c = this.ctx;
    const a = this.intro(0.7);
    if (a <= 0) return;
    c.save(); c.globalAlpha = a;
    c.textAlign = 'left'; c.textBaseline = 'alphabetic';
    const by = this.Hh - (this.W < 700 ? 156 : 72);
    c.font = `13px ${FONT}`; c.fillStyle = AMB(0.95);
    spaced(c, `あなたの居る室　${bearing(this.player.q, this.player.r, this.player.floor)}`, x, by - 6, 2);
    c.font = `19px ${FONT}`; c.fillStyle = INK(0.96);
    c.font = `21px "Palatino Linotype", Palatino, "Times New Roman", serif`;
    txt(c, roomName(this.player.q, this.player.r, this.player.floor).en, x, by + 20);
    if (this.W >= 700) {
      c.font = `12px ${FONT}`; c.fillStyle = INK(0.66);
      txt(c, `全体　本 ${sci(LOG_BOOKS, 0).replace('1 × ', '')} 冊　·　室 ${sci(LOG_ROOMS, 0).replace('1 × ', '')}　·　一辺 ${sci(LOG_LIB_X, 0).replace('1 × ', '')} m`, x, by + 42);
    }
    c.restore();
  }

  /** 節目を越えたときの短い知らせ（左、中ほど） */
  private drawToast() {
    const t = this.toast;
    if (!t) return;
    const age = this.time - t.t;
    if (age > 7) { this.toast = null; return; }
    if (this.maxT >= 0) return;
    const a = smooth(0, 0.5, age) * (1 - smooth(5.8, 7, age));
    const c = this.ctx;
    const narrow = this.W < 700;
    const x = narrow ? 22 : 38;
    const y = this.short ? 158 : narrow ? this.Hh - 262 : Math.max(424, this.Hh * 0.56);
    const w = Math.min(400, this.W - x * 2);
    c.save(); c.globalAlpha = a;
    this.shade(x + 170, y + 26, 330, 92, 0.9);
    // 金の細線が伸びる
    const g = easeOut(age / 0.8);
    c.strokeStyle = GOLD(0.8); c.lineWidth = 1;
    c.beginPath(); c.moveTo(x, y - 0.5); c.lineTo(x + w * g, y - 0.5); c.stroke();
    c.fillStyle = GOLD(0.95);
    c.beginPath(); c.moveTo(x, y - 4); c.lineTo(x + 3.5, y - 0.5); c.lineTo(x, y + 3); c.lineTo(x - 3.5, y - 0.5); c.closePath(); c.fill();
    c.textAlign = 'left'; c.textBaseline = 'alphabetic';
    c.font = `11px ${FONT}`; c.fillStyle = AMB(0.85);
    spaced(c, '節目', x + 10, y - 9, 4);
    c.font = `300 27px ${FONT}`; c.fillStyle = INK(0.98);
    txt(c, t.m.head, x, y + 37);
    c.font = `14px ${FONT}`; c.fillStyle = INK(0.86);
    let yy = y + 65;
    for (const line of wrap(c, t.m.body, w)) { txt(c, line, x, yy); yy += 22; }
    c.restore();
  }

  /** 章の題の下に敷く、画面を横切る暗い帯。格子や星の上でも読めるように（梯子や節目は、この上に描く） */
  private drawChapterBand() {
    const age = this.time - this.actT;
    if (age < 0 || age > 4.6 || (this.maxT >= 0 && this.act === ACTS.length - 1 && age > 0.5)) return;
    const c = this.ctx, a = smooth(0, 0.6, age) * (1 - smooth(3.4, 4.6, age));
    const size = this.chapterSize, t = this.chapterY - size * 2.1, h = size * 2.1 + 118, g = c.createLinearGradient(0, t, 0, t + h);
    g.addColorStop(0, 'rgba(3,2,1,0)'); g.addColorStop(0.3, 'rgba(3,2,1,.76)'); g.addColorStop(0.78, 'rgba(3,2,1,.76)'); g.addColorStop(1, 'rgba(3,2,1,0)');
    c.save(); c.globalAlpha = a; c.fillStyle = g; c.fillRect(0, t, this.W, h); c.restore();
  }
  private get chapterY() { return this.Hh * (this.short ? 0.52 : this.W < 700 ? 0.62 : 0.7); }
  private get chapterSize() { return this.W < 700 || this.short ? 34 : Math.min(84, this.Hh * 0.078); }

  /** 層が変わったときの章の題（下三分の一） */
  private drawChapter() {
    const age = this.time - this.actT;
    if (age < 0 || age > 4.6) return;
    if (this.maxT >= 0 && this.act === ACTS.length - 1 && age > 0.5) return; // 終幕の文と重ねない
    const c = this.ctx;
    const act = ACTS[this.act];
    const a = smooth(0, 0.6, age) * (1 - smooth(3.4, 4.6, age));
    const narrow = this.W < 700;
    const cx = this.W / 2, cy = this.chapterY, size = this.chapterSize;
    c.save(); c.globalAlpha = a;
    c.textAlign = 'center'; c.textBaseline = 'alphabetic';
    // 番号を囲む六角形と、両脇から伸びる線
    const ny = cy - size - 26, g = easeOut(age / 1.6);
    c.strokeStyle = GOLD(0.9); c.lineWidth = 1.2; hexPath(c, cx, ny, 22 + 14 * (1 - g)); c.stroke();
    c.strokeStyle = GOLD(0.35); c.lineWidth = 1; hexPath(c, cx, ny, 27 + 40 * (1 - g)); c.stroke();
    c.font = `${narrow ? 15 : 18}px ${SERIF}`; c.fillStyle = GOLD(1); c.textBaseline = 'middle';
    txt(c, act.n, cx, ny + 1); c.textBaseline = 'alphabetic';
    const len = g * Math.min(420, this.W * 0.32);
    for (const s of [-1, 1]) {
      const lg = c.createLinearGradient(cx + s * 34, 0, cx + s * (34 + len), 0);
      lg.addColorStop(0, GOLD(0.9)); lg.addColorStop(1, GOLD(0));
      c.strokeStyle = lg;
      c.beginPath(); c.moveTo(cx + s * 34, Math.round(ny) + 0.5); c.lineTo(cx + s * (34 + len), Math.round(ny) + 0.5); c.stroke();
    }
    // 題は一字ずつ灯る。字間が少しずつ開く
    c.font = `300 ${size}px ${FONT}`; c.fillStyle = INK(1);
    const chars = [...act.title], sp = size * (0.24 + 0.14 * easeOut(age / 4));
    const ws = chars.map((ch) => c.measureText(ch).width);
    let x = cx - (ws.reduce((p, w) => p + w, 0) + sp * (chars.length - 1)) / 2;
    c.textAlign = 'left';
    chars.forEach((ch, i) => {
      const k = smooth(0.15 + i * 0.13, 0.85 + i * 0.13, age);
      c.globalAlpha = a * k;
      c.fillText(ch, x, cy + 10 * (1 - k));
      x += ws[i] + sp;
    });
    c.textAlign = 'center';
    c.globalAlpha = a * smooth(0.6, 1.3, age);
    c.font = `${narrow ? 11 : 14}px ${SERIF}`; c.fillStyle = GOLD(0.9);
    spacedC(c, act.en, cx, cy + 32, narrow ? 3 : 6);
    c.globalAlpha = a * smooth(0.9, 1.6, age);
    c.font = `${narrow ? 14 : 17}px ${FONT}`; c.fillStyle = INK(0.95);
    let yy = cy + 68;
    for (const l of wrap(c, act.line, narrow ? this.W - 48 : 820)) { txt(c, l, cx, yy); yy += 26; }
    c.restore();
  }

  /** 最大の縮尺: 終幕の文 */
  private drawFinale() {
    if (this.maxT < 0) return;
    const age = this.time - this.maxT;
    const c = this.ctx;
    const narrow = this.W < 700;
    const x = narrow ? 22 : 38;
    let y = this.short ? 140 : narrow ? Math.max(this.Hh * 0.47, this.Hh - 392) : Math.max(424, this.Hh * 0.5);
    const lines: [string, number, number, string][] = [
      // 文, 大きさ, 透明度, 色
      ['これが図書館の全体。', narrow ? 17 : 20, 0.97, 'ink'],
      [`一辺は 10${supNum(Math.floor(LOG_LIB_X))} m。`, 13, 0.82, 'ink'],
      [`この数を書き下すと ${LIB_DIGITS.toLocaleString('en-US')} 桁、${Math.round(LIB_PAGES)} 頁。`, 13, 0.82, 'ink'],
      ['図書館の本の、半冊にも満たない。', 13, 0.82, 'ink'],
      ['その一冊も、どこかの棚に並んでいる。', 13, 0.82, 'ink'],
      ['', 10, 0, 'ink'],
      ['想像図　·　三次元球面に巻かれた図書館', 10, 0.8, 'amb'],
      ['糸はどれも、昇りつづけると元の階へ戻る塔。', 12, 0.72, 'ink'],
      ['光の一粒が、さっきまで「全体」に見えていたもの。', 12, 0.72, 'ink'],
    ];
    c.save();
    if (!narrow) this.shade(x + 150, y + 78, 330, 190, smooth(0.3, 1.4, age) * 0.95);
    else { // 狭い画面では像の真上に載るので、下に影を敷く
      const g = c.createLinearGradient(0, y - 60, 0, y + 260), k = 0.78 * smooth(0.3, 1.4, age);
      g.addColorStop(0, 'rgba(3,3,4,0)'); g.addColorStop(0.2, `rgba(3,3,4,${k})`); g.addColorStop(0.85, `rgba(3,3,4,${k})`); g.addColorStop(1, 'rgba(3,3,4,0)');
      c.fillStyle = g; c.fillRect(0, y - 60, this.W, 320);
    }
    c.textAlign = 'left'; c.textBaseline = 'alphabetic';
    for (let i = 0; i < lines.length; i++) {
      const [t, size, al, col] = lines[i];
      const a = smooth(0.6 + i * 0.35, 1.4 + i * 0.35, age);
      if (t && a > 0) {
        c.globalAlpha = a;
        c.font = `${i === 0 ? '300 ' : ''}${size}px ${FONT}`;
        c.fillStyle = col === 'amb' ? AMB(al) : INK(al);
        if (col === 'amb') spaced(c, t, x, y, 1.6);
        else if (narrow) { for (const l of wrap(c, t, this.W - 44)) { txt(c, l, x, y); y += size * 1.6; } y -= size * 1.6; }
        else txt(c, t, x, y);
      }
      y += i === 0 ? 32 : size * 1.7;
    }
    c.restore();
  }
}

const fontPx = (c: CanvasRenderingContext2D) => parseFloat(/([\d.]+)px/.exec(c.font)![1]);
/** fillText と同じ。ただし指数は、ふつうの数字を小さく持ち上げて描く */
function txt(c: CanvasRenderingContext2D, t: string, x: number, y: number) {
  const runs = supRuns(t);
  if (!runs.some((r) => r.up)) { c.fillText(t, x, y); return; }
  const al = c.textAlign, font = c.font, px = fontPx(c), small = font.replace(/[\d.]+px/, `${px * 0.7}px`);
  const w = txtW(c, t);
  let xx = al === 'center' ? x - w / 2 : al === 'right' ? x - w : x;
  c.textAlign = 'left';
  // 上揃え・下揃えでも、指数は本体の字の右肩にのる
  const lift = c.textBaseline === 'top' ? -px * 0.1 : c.textBaseline === 'middle' ? px * 0.3 : c.textBaseline === 'bottom' ? px * 0.46 : px * 0.38;
  for (const r of runs) {
    c.font = r.up ? small : font;
    c.fillText(r.t, xx, r.up ? y - lift : y);
    xx += c.measureText(r.t).width + (r.up ? px * 0.06 : 0);
  }
  c.font = font; c.textAlign = al;
}
function txtW(c: CanvasRenderingContext2D, t: string) {
  const runs = supRuns(t);
  if (!runs.some((r) => r.up)) return c.measureText(t).width;
  const font = c.font, px = fontPx(c);
  let w = 0;
  for (const r of runs) { c.font = r.up ? font.replace(/[\d.]+px/, `${px * 0.7}px`) : font; w += c.measureText(r.t).width + (r.up ? px * 0.06 : 0); }
  c.font = font;
  return w;
}
function hexPath(c: CanvasRenderingContext2D, x: number, y: number, r: number) {
  c.beginPath();
  for (let i = 0; i < 6; i++) { const t = (i + 0.5) * Math.PI / 3; if (i) c.lineTo(x + Math.cos(t) * r, y + Math.sin(t) * r); else c.moveTo(x + Math.cos(t) * r, y + Math.sin(t) * r); }
  c.closePath();
}

/** 光の所要時間（1 秒未満も） */
function lightText(logSec: number) {
  if (logSec >= 0) return durationText(logSec);
  const v = (x: number) => (x >= 100 ? Math.round(x).toString() : x >= 10 ? x.toFixed(1) : x.toFixed(2));
  if (logSec < -6) return `${v(Math.pow(10, logSec + 9))} ナノ秒`;
  if (logSec < -3) return `${v(Math.pow(10, logSec + 6))} マイクロ秒`;
  return `${v(Math.pow(10, logSec + 3))} ミリ秒`;
}

/** 字間をあけて描く */
function spaced(c: CanvasRenderingContext2D, t: string, x: number, y: number, sp: number) {
  const al = c.textAlign;
  c.textAlign = 'left';
  for (const ch of t) { txt(c, ch, x, y); x += txtW(c, ch) + sp; }
  c.textAlign = al;
}
/** 字間をあけて、中央揃えで描く */
function spacedC(c: CanvasRenderingContext2D, t: string, cx: number, y: number, sp: number) {
  const chars = [...t];
  let w = 0;
  for (const ch of chars) w += txtW(c, ch);
  w += sp * Math.max(0, chars.length - 1);
  spaced(c, t, cx - w / 2, y, sp);
}
/** 幅に収まるよう、文字単位で折り返す（句読点で切れやすく） */
function wrap(c: CanvasRenderingContext2D, t: string, w: number): string[] {
  if (txtW(c, t) <= w) return [t];
  const out: string[] = [];
  let line = '';
  for (const ch of t) {
    if (txtW(c, line + ch) > w && line) {
      // 行頭に句読点を置かない
      if ('、。，．）」'.includes(ch)) { line += ch; out.push(line); line = ''; continue; }
      out.push(line); line = ch;
    } else line += ch;
  }
  if (line) out.push(line);
  return out;
}
