import { P, D } from '../world/layout';
import {
  LOG_BOOKS, LOG_ROOMS, LOG_SIDE, LOG_LIB_X, LANDMARKS, UNIVERSE_LOG, WALK_SPEED,
  sci, lengthText, durationText, niceLength, ratioText, BOOKS_PER_ROOM,
} from './scale';
import { Map3D, Label, supNum } from './Map3D';

// 立体マップ。three.js の図書館模型（Map3D）の上に、製図風の注記を 2D キャンバスで重ねる。
// ズームは「log10(1px あたりのメートル) = Z」をさらに対数にした U = log10(Z + 4) で持つ。
// ホイールは目標値 targetU を動かし、U はそこへ指数的に滑らかに近づく。

const ZMIN = Math.log10(0.006);
const U_HOME = Math.log10(Math.log10(0.042) + 4);
const INK = (a: number) => `rgba(232,226,212,${a})`;
const AMB = (a: number) => `rgba(214,168,100,${a})`;
const COOLC = (a: number) => `rgba(165,198,206,${a})`;
const FONT = '"Hiragino Mincho ProN","Yu Mincho","YuMincho","Noto Serif JP",serif';
const MONO = '"Courier New",ui-monospace,monospace';
const YAW0 = -0.38, PITCH0 = 1.12;

export interface MapPlayer { x: number; z: number; y: number; q: number; r: number; floor: number; yaw: number }

/** 検索で見つけた本。座標は巨大なので、現在地からの差を「符号 と log10(m)」で持つ */
export interface MapTarget { sx: number; lx: number; sz: number; lz: number; sy?: number; ly?: number; ld: number; floorText: string }

interface Streak { a: number; r: number; s: number }

export class MapView {
  target: MapTarget | null = null;
  private goalU: number | null = null;
  el: HTMLElement;
  private gl: HTMLCanvasElement;
  private cv: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private m3: Map3D | null = null;
  isOpen = false;
  U = U_HOME;
  private targetU = U_HOME;
  private yaw = YAW0; private pitch = PITCH0;
  private yawV = 0;
  private panX = 0; private panZ = 0;
  private retreat = false;
  private drag: { x: number; y: number; rail: boolean; pan: boolean; moved: number } | null = null;
  private pinch: number | null = null;
  private idle = 0;
  player: MapPlayer = { x: 0, z: 0, y: 0, q: 0, r: 0, floor: 0, yaw: 0 };
  onClose?: () => void;
  standalone = false;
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

  constructor() {
    const st = document.createElement('style');
    st.textContent = `
      #map { position: fixed; inset: 0; z-index: 7; display: none; background: #151511; touch-action: none; }
      #map.open { display: block; animation: mp-in .5s ease; }
      @keyframes mp-in { from { opacity: 0 } to { opacity: 1 } }
      #map canvas { position: absolute; inset: 0; width: 100%; height: 100%; }
      #map canvas.hud { cursor: grab; }
      #map canvas.hud:active { cursor: grabbing; }
      #map .grp { position: absolute; display: flex; background: rgba(22,22,18,.62); border: 1px solid rgba(232,226,212,.2);
        border-radius: 5px; backdrop-filter: blur(6px); overflow: hidden; }
      #map .grp.tr { top: 34px; right: 34px; }
      #map .grp.br { bottom: 26px; right: 34px; }
      #map .grp button + button { border-left: 1px solid rgba(232,226,212,.16); }
      #map .grp button, #map .zb { background: none; border: 0; color: #e8e2d4; font: 13px ${FONT}; letter-spacing: .12em;
        min-width: 58px; height: 42px; padding: 0 16px; cursor: pointer; display: flex; align-items: center; justify-content: center; gap: 8px;
        transition: background .2s, color .2s; }
      #map .grp button:hover, #map .zb:hover { background: rgba(232,226,212,.08); }
      #map .grp button.on { color: #d6a864; background: rgba(214,168,100,.1); }
      #map svg { width: 18px; height: 18px; stroke: currentColor; fill: none; stroke-width: 1.4; }
      #map .zb { position: absolute; bottom: 31px; min-width: 40px; width: 40px; height: 40px; padding: 0; font-size: 22px; font-weight: 300; }
      #map .hint { position: absolute; top: 47px; right: 196px; font: 11px ${FONT}; letter-spacing: .12em; color: rgba(232,226,212,.55); pointer-events: none; }
    `;
    document.head.appendChild(st);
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
        b.innerHTML = html; b.title = title;
        b.addEventListener('click', () => this.action(k));
        g.appendChild(b);
        this.btns[k] = b;
      }
      this.el.appendChild(g);
    };
    group('tr', [['view', ic.view, '視点を戻す'], ['close', ic.close, '閉じる（M）']]);
    group('br', [['retreat', `${ic.retreat}<span>後退</span>`, 'ゆっくり後退する（R）'], ['home', ic.here, '現在地（0）'], ['max', '全体', '図書館の全体（9）']]);
    for (const [k, t] of [['zin', '+'], ['zout', '−']]) {
      const b = document.createElement('button');
      b.className = 'zb'; b.textContent = t;
      b.addEventListener('click', () => this.userZoom(k === 'zin' ? -0.05 : 0.05));
      this.el.appendChild(b);
      this.btns[k] = b;
    }
    const hint = document.createElement('div');
    hint.className = 'hint'; hint.textContent = 'ドラッグで回転　·　右ドラッグで移動';
    this.el.appendChild(hint);
    document.body.appendChild(this.el);
    this.ctx = this.cv.getContext('2d')!;
    for (let i = 0; i < 260; i++) this.streaks.push({ a: Math.random() * Math.PI * 2, r: Math.random(), s: 0.4 + Math.random() * 0.9 });
    this.bindInput();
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
      this.targetU = U_HOME; this.panX = this.panZ = 0;
      this.yaw = YAW0; this.pitch = PITCH0;
    }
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

  open() {
    this.isOpen = true; this.el.classList.add('open');
    this.btns.close.style.display = this.standalone ? 'none' : '';
    if (!this.m3) this.m3 = new Map3D(this.gl);
    this.lastZ = null; this.openT = this.time;
  }
  close() { if (!this.isOpen) return; this.isOpen = false; this.setRetreat(false); this.goalU = null; this.el.classList.remove('open'); this.onClose?.(); }

  // ───────── ズーム ─────────
  private get Umin() { return Math.log10(ZMIN + 4); }
  private get Umax() { return Math.log10(LOG_LIB_X - Math.log10(Math.max(300, Math.min(this.W, this.Hh * 1.6) * 0.21)) + 4); }
  get Z() { return Math.pow(10, Math.min(this.U, this.Umax)) - 4; }
  private clampU(u: number) { return Math.min(this.Umax, Math.max(this.Umin, u)); }
  private uForZ(z: number) { return Math.log10(z + 4); }
  private userZoom(du: number) { this.setRetreat(false); this.goalU = null; this.targetU = this.clampU(this.targetU + du * this.zoomGain(this.targetU)); this.idle = 0; }
  /** 観測可能な宇宙を越えたら、ズームの速さを一気に上げる（そこから先は 60 万桁ある） */
  private zoomGain(u: number) {
    const uu = Math.log10(UNIVERSE_LOG + 4);
    const t = Math.min(1, Math.max(0, (u - uu + 0.02) / 0.25));
    return 1 + 7 * t * t * (3 - 2 * t);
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
      const rail = Math.abs(e.offsetY - this.rulerY) < 22 && e.offsetX > this.rulerX0 - 8 && e.offsetX < this.rulerX1 + 8;
      this.drag = { x: e.offsetX, y: e.offsetY, rail, pan: e.button === 2 || e.button === 1 || e.shiftKey, moved: 0 };
      this.idle = 0; this.yawV = 0;
      if (rail) { this.setRetreat(false); this.goalU = null; this.railTo(e.offsetX); }
    });
    cv.addEventListener('pointermove', (e) => {
      if (!this.drag || this.pinch !== null) return;
      if (this.drag.rail) { this.railTo(e.offsetX); return; }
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
        const k = 1 / Math.max(0.35, Math.sin(this.pitch));
        this.panX += (-dx * rx + dy * fx * k) * m;
        this.panZ += (-dx * rz + dy * fz * k) * m;
      } else {
        this.yaw -= dx * 0.0062;
        this.yawV = -dx * 0.0062 * 60;
        this.pitch = Math.min(1.5, Math.max(0.08, this.pitch + dy * 0.005));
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
      if (e.code === 'ArrowLeft') { this.yaw += 0.12; this.idle = 0; }
      if (e.code === 'ArrowRight') { this.yaw -= 0.12; this.idle = 0; }
      if (e.code === 'ArrowUp') { this.pitch = Math.min(1.5, this.pitch + 0.08); this.idle = 0; }
      if (e.code === 'ArrowDown') { this.pitch = Math.max(0.08, this.pitch - 0.08); this.idle = 0; }
      if ((e.code === 'Escape' || e.code === 'KeyM') && !this.standalone) this.close();
    });
  }
  private touchDist(e: TouchEvent) { const a = e.touches[0], b = e.touches[1]; return Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY); }
  // 下部中央の縮尺の目盛り
  private get rulerW() { return Math.max(220, Math.min(440, this.W - 640)); }
  private get rulerX0() { return this.W / 2 - this.rulerW / 2; }
  private get rulerX1() { return this.W / 2 + this.rulerW / 2; }
  private get rulerY() { return this.Hh - 44; }
  private rulerX(u: number) { const t = (u - this.Umin) / (this.Umax - this.Umin); return this.rulerX0 + t * this.rulerW; }
  private railTo(x: number) { const t = (x - this.rulerX0) / this.rulerW; this.targetU = this.clampU(this.Umin + t * (this.Umax - this.Umin)); }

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
      this.targetU = this.clampU(this.targetU + dt * 0.085 * this.zoomGain(this.targetU));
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
      const auto = this.idle > 3 ? Math.min(1, (this.idle - 3) / 3) * (Z > 1.2 ? 0.05 : 0.018) : 0;
      this.yaw += auto * dt;
    }

    const m3 = this.m3!;
    m3.render({
      Z, Zr: Z + this.off, yaw: this.yaw, pitch: this.pitch,
      T: { x: this.player.x + this.panX, y: this.player.y, z: this.player.z + this.panZ },
      player: { x: this.player.x, y: this.player.y, z: this.player.z, yaw: this.player.yaw, r: this.player.r, q: this.player.q, floor: this.player.floor },
      target: this.target ? { sx: this.target.sx, lx: this.target.lx, sz: this.target.sz, lz: this.target.lz, sy: this.target.sy ?? 0, ly: this.target.ly ?? -Infinity } : null,
      W: this.W, H: this.Hh, dpr: this.dpr, time: this.time,
    });
    this.drawHud(dt);
  }

  private resize() {
    const dpr = Math.min(devicePixelRatio, 2);
    const w = innerWidth, h = innerHeight;
    if (this.cv.width !== Math.round(w * dpr) || this.cv.height !== Math.round(h * dpr) || this.dpr !== dpr) {
      this.cv.width = Math.round(w * dpr); this.cv.height = Math.round(h * dpr);
      this.m3?.resize(w, h, Math.min(dpr, 1.5));
    }
    this.dpr = dpr;
    this.W = w; this.Hh = h;
    this.btns.zin.style.left = `${this.rulerX0 - 58}px`;
    this.btns.zout.style.left = `${this.rulerX1 + 18}px`;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  // ───────── 注記 ─────────
  private drawHud(dt: number) {
    const c = this.ctx;
    c.clearRect(0, 0, this.W, this.Hh);
    c.lineCap = 'round'; c.lineJoin = 'round';
    this.drawWarp(dt);
    this.drawLabels(this.m3!.labels);
    this.drawRuler();
    this.drawReadout();
    this.drawDecadeBar();
    this.drawInfo();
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

  private drawLabels(labels: Label[]) {
    const c = this.ctx;
    for (const l of labels) {
      if (l.a < 0.01) continue;
      if (l.kind === 'land') {
        c.strokeStyle = COOLC(0.5 * l.a); c.lineWidth = 0.6;
        c.beginPath(); c.moveTo(l.x, l.y - 4); c.lineTo(l.x, l.y - 18); c.stroke();
        c.fillStyle = COOLC(0.95 * l.a); c.font = `12px ${FONT}`; c.textAlign = 'center'; c.textBaseline = 'bottom';
        c.fillText(l.text, l.x, l.y - 34);
        if (l.sub) { c.fillStyle = COOLC(0.6 * l.a); c.font = `10px ${FONT}`; c.fillText(l.sub, l.x, l.y - 21); }
      } else if (l.kind === 'block') {
        c.fillStyle = INK(0.85 * l.a); c.font = `11px ${FONT}`; c.textAlign = 'left'; c.textBaseline = 'bottom';
        c.fillText(l.text, l.x + 6, l.y - 6);
        if (l.sub) { c.fillStyle = INK(0.45 * l.a); c.font = `10px ${FONT}`; c.textBaseline = 'top'; c.fillText(l.sub, l.x + 6, l.y + 3); }
      } else if (l.kind === 'lib') {
        c.fillStyle = INK(0.95 * l.a); c.font = `13px ${FONT}`; c.textAlign = 'center'; c.textBaseline = 'bottom';
        c.fillText(l.text, l.x, l.y - 4);
        if (l.sub) { c.fillStyle = INK(0.55 * l.a); c.font = `10px ${FONT}`; c.textBaseline = 'top'; c.fillText(l.sub, l.x, l.y + 3); }
      } else if (l.kind === 'universe') {
        // 点になった宇宙: 引き出し線つきの丸
        const r = Math.max(3.5, Math.min(l.r ?? 0, 40));
        c.strokeStyle = COOLC(0.9 * l.a); c.lineWidth = 0.8;
        c.beginPath(); c.arc(l.x, l.y, r, 0, Math.PI * 2); c.stroke();
        const ex = l.x - 120, ey = l.y + 78;
        c.strokeStyle = COOLC(0.5 * l.a);
        c.beginPath(); c.moveTo(l.x - r * 0.7, l.y + r * 0.7); c.lineTo(ex + 40, ey); c.lineTo(ex - 60, ey); c.stroke();
        c.fillStyle = COOLC(0.95 * l.a); c.font = `12px ${FONT}`; c.textAlign = 'left'; c.textBaseline = 'bottom';
        c.fillText(l.text, ex - 60, ey - 4);
        c.fillStyle = COOLC(0.65 * l.a); c.font = `10px ${FONT}`; c.textBaseline = 'top';
        c.fillText(l.sub ?? '', ex - 60, ey + 4);
      } else if (l.kind === 'player' && l.text) {
        c.strokeStyle = INK(0.6); c.lineWidth = 0.7;
        c.beginPath(); c.moveTo(l.x + 6, l.y - 6); c.lineTo(l.x + 30, l.y - 30); c.lineTo(l.x + 140, l.y - 30); c.stroke();
        c.fillStyle = INK(0.95); c.font = `12px ${FONT}`; c.textAlign = 'left'; c.textBaseline = 'bottom';
        c.fillText(l.text, l.x + 34, l.y - 34);
        c.fillStyle = INK(0.5); c.font = `10px ${FONT}`; c.textBaseline = 'top';
        const roomsPerPx = this.Z - Math.log10(P);
        if (roomsPerPx > 0.3) c.fillText(`画面の 1 画素 ≈ ${sci(roomsPerPx)} 室ぶんの幅`, l.x + 34, l.y - 26);
      } else if (l.kind === 'target' && this.target) {
        this.drawTarget(l);
      }
    }
  }

  private drawTarget(l: Label & { behind?: boolean }) {
    const c = this.ctx, t = this.target!;
    const m = 60;
    const inside = l.a > 0.5 && !l.behind && l.x > m && l.x < this.W - m && l.y > m && l.y < this.Hh - m;
    const blink = 0.6 + 0.4 * Math.sin(this.time * 3.3);
    c.font = `11px ${FONT}`; c.textBaseline = 'bottom';
    if (inside) {
      c.fillStyle = COOLC(0.95); c.textAlign = 'left';
      c.fillText('見つけた本', l.x + 16, l.y - 8);
      c.fillStyle = COOLC(0.6); c.font = `10px ${FONT}`; c.textBaseline = 'top';
      c.fillText(t.floorText, l.x + 16, l.y + 2);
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
    c.fillText(`見つけた本まで ${lengthText(t.ld)}`, lx, ly - 4);
    c.fillStyle = COOLC(0.55); c.font = `10px ${FONT}`; c.textBaseline = 'top';
    c.fillText(t.floorText, lx, ly + 2);
  }

  /** 画面上部中央: 画面の幅を大きな数字で */
  private drawReadout() {
    const c = this.ctx;
    const logW = this.Z + Math.log10(this.W);
    const fa = Math.min(1, Math.max(0, (this.Z + 0.4) / 1.2));
    if (fa <= 0) return;
    c.save(); c.globalAlpha = fa;
    const cx = this.W / 2;
    c.textAlign = 'center'; c.textBaseline = 'alphabetic';
    c.fillStyle = INK(0.5); c.font = `11px ${FONT}`;
    c.fillText('画　面　の　幅', cx, 40);
    let main: string, exp = '';
    if (logW < 6) main = lengthText(logW);
    else if (logW < 24) main = lengthText(logW);
    else { main = '10'; exp = Math.floor(logW).toLocaleString('en-US'); }
    const big = 40;
    c.font = `${big}px ${FONT}`;
    if (!exp) {
      c.fillStyle = INK(0.96);
      c.fillText(main, cx, 86);
    } else {
      c.font = `${big}px ${FONT}`;
      const wMain = c.measureText(main).width;
      c.font = `${big * 0.6}px ${FONT}`;
      const wExp = c.measureText(exp).width;
      c.font = `${big * 0.5}px ${FONT}`;
      const wUnit = c.measureText(' m').width;
      const total = wMain + wExp + wUnit + 4;
      let x = cx - total / 2;
      c.textAlign = 'left';
      c.fillStyle = INK(0.96); c.font = `${big}px ${FONT}`; c.fillText(main, x, 86); x += wMain + 2;
      // 指数は、変化が速いときほど琥珀色に光る
      c.fillStyle = this.warp > 0.05 ? `rgba(255,${Math.round(230 - 60 * this.warp)},${Math.round(200 - 110 * this.warp)},0.98)` : INK(0.96);
      c.font = `${big * 0.6}px ${FONT}`; c.fillText(exp, x, 64); x += wExp + 2;
      c.fillStyle = INK(0.7); c.font = `${big * 0.5}px ${FONT}`; c.fillText(' m', x, 86);
      c.textAlign = 'center';
    }
    // 比較の一行
    let cmp = '';
    if (logW > UNIVERSE_LOG + 0.3) cmp = `観測可能な宇宙の 10${supNum(Math.floor(logW - UNIVERSE_LOG))} 倍`;
    else {
      let best = LANDMARKS[0];
      for (const l of LANDMARKS) if (l.log <= logW + 0.15) best = l;
      const ratio = Math.pow(10, logW - best.log);
      cmp = ratio < 1.5 ? `≈ ${best.name}の大きさ` : `≈ ${best.name}の ${ratio < 100 ? ratio.toFixed(1) : Math.round(ratio).toLocaleString('en-US')} 倍`;
    }
    c.fillStyle = INK(0.7); c.font = `12px ${FONT}`;
    c.fillText(cmp, cx, 112);
    c.restore();
  }

  /** 宇宙を越えたら出る、桁数の一直線。人から宇宙までの 27 桁が、どれほど小さいか */
  private drawDecadeBar() {
    const logW = this.Z + Math.log10(this.W);
    const a = Math.min(1, Math.max(0, (logW - (UNIVERSE_LOG + 1)) / 4));
    if (a <= 0) return;
    const c = this.ctx;
    const x0 = Math.max(40, this.W / 2 - 380), x1 = Math.min(this.W - 250, this.W / 2 + 380);
    if (x1 - x0 < 200) return;
    const y = this.Hh - 150;
    const max = LOG_LIB_X;
    const X = (d: number) => x0 + (d / max) * (x1 - x0);
    c.save();
    c.globalAlpha = a;
    this.panel(x0 - 16, y - 40, x1 - x0 + 32, 70);
    c.strokeStyle = INK(0.4); c.lineWidth = 0.6;
    c.beginPath(); c.moveTo(x0, y); c.lineTo(x1, y); c.stroke();
    c.font = `9px ${MONO}`; c.fillStyle = INK(0.45); c.textAlign = 'center'; c.textBaseline = 'top';
    for (let d = 0; d <= max; d += 100000) {
      const x = X(d);
      c.beginPath(); c.moveTo(x, y - 4); c.lineTo(x, y + 4); c.stroke();
      c.fillText(d === 0 ? '10⁰' : `10${supNum(d)}`, x, y + 8);
    }
    // 既知のすべて（人〜宇宙）
    const xu = X(UNIVERSE_LOG);
    c.strokeStyle = COOLC(0.95); c.lineWidth = 2;
    c.beginPath(); c.moveTo(x0, y); c.lineTo(Math.max(x0 + 1, xu), y); c.stroke();
    c.lineWidth = 0.6;
    c.beginPath(); c.moveTo(x0, y - 2); c.lineTo(x0 + 6, y - 22); c.lineTo(x0 + 26, y - 22); c.stroke();
    c.fillStyle = COOLC(0.9); c.textAlign = 'left'; c.textBaseline = 'bottom'; c.font = `10px ${FONT}`;
    c.fillText(`人から観測可能な宇宙まで — 27 桁。この線の ${(27 / max * 100).toFixed(4)}%`, x0 + 30, y - 16);
    // 現在
    const xc = X(Math.min(max, logW));
    c.fillStyle = AMB(0.95);
    c.beginPath(); c.moveTo(xc, y - 3); c.lineTo(xc - 5, y - 11); c.lineTo(xc + 5, y - 11); c.closePath(); c.fill();
    c.strokeStyle = AMB(0.9); c.lineWidth = 2;
    c.beginPath(); c.moveTo(xu, y); c.lineTo(xc, y); c.stroke();
    c.fillStyle = INK(0.55); c.textAlign = 'right'; c.font = `10px ${FONT}`;
    c.fillText(`図書館の一辺 10${supNum(Math.floor(max))} m`, x1, y - 16);
    c.restore();
  }

  /** 角の丸い半透明の枠 */
  private panel(x: number, y: number, w: number, h: number) {
    const c = this.ctx;
    c.fillStyle = 'rgba(22,22,18,.62)';
    c.strokeStyle = INK(0.2); c.lineWidth = 1;
    c.beginPath(); c.roundRect(x + 0.5, y + 0.5, w, h, 5); c.fill(); c.stroke();
  }

  // ───────── 縮尺の目盛り（下部中央） ─────────
  private drawRuler() {
    const c = this.ctx;
    const x0 = this.rulerX0, x1 = this.rulerX1, y = this.rulerY;
    this.panel(x0 - 66, y - 40, x1 - x0 + 132, 58);
    c.strokeStyle = INK(0.16);
    c.beginPath(); c.moveTo(x0 - 18.5, y - 30); c.lineTo(x0 - 18.5, y + 10); c.moveTo(x1 + 18.5, y - 30); c.lineTo(x1 + 18.5, y + 10); c.stroke();
    // 細かい目盛り
    c.strokeStyle = INK(0.38); c.lineWidth = 1;
    c.beginPath();
    const n = Math.round(this.rulerW / 6);
    for (let i = 0; i <= n; i++) {
      const x = Math.round(x0 + (i / n) * this.rulerW) + 0.5;
      const big = i % 10 === 0, mid = i % 5 === 0;
      c.moveTo(x, y); c.lineTo(x, y - (big ? 11 : mid ? 7 : 4));
    }
    c.moveTo(x0, y + 0.5); c.lineTo(x1, y + 0.5);
    c.stroke();
    // 目印（部屋・地球・銀河・宇宙）
    const fitZ = (logLen: number) => logLen - Math.log10(this.W * 0.6);
    c.font = `9px ${FONT}`; c.textAlign = 'center'; c.textBaseline = 'top';
    for (const [name, log] of [['室', Math.log10(7.2)], ['宇宙', UNIVERSE_LOG]] as [string, number][]) {
      const u = this.uForZ(fitZ(log));
      if (u < this.Umin) continue;
      const x = this.rulerX(u);
      c.fillStyle = INK(0.42); c.fillText(name, x, y + 4);
    }
    c.fillStyle = INK(0.42); c.fillText('全体', x1, y + 4);
    // 現在までを金色で
    const xc = this.rulerX(this.U), xt = this.rulerX(this.targetU);
    c.strokeStyle = AMB(0.95); c.lineWidth = 1.6;
    c.beginPath(); c.moveTo(x0, y + 0.5); c.lineTo(xc, y + 0.5); c.stroke();
    c.strokeStyle = AMB(0.4); c.lineWidth = 1;
    c.beginPath(); c.moveTo(xt + 0.5, y - 12); c.lineTo(xt + 0.5, y); c.stroke();
    c.fillStyle = AMB(1);
    c.beginPath(); c.moveTo(xc, y - 3); c.lineTo(xc + 4.5, y + 1.5); c.lineTo(xc, y + 6); c.lineTo(xc - 4.5, y + 1.5); c.closePath(); c.fill();
    c.strokeStyle = AMB(0.9); c.lineWidth = 1;
    c.beginPath(); c.moveTo(xc + 0.5, y - 12); c.lineTo(xc + 0.5, y - 3); c.stroke();
    // 縮尺バー: ├── 10 m ──┤
    const Z = this.Z;
    const nl = niceLength(Z + Math.log10(70));
    const len = Math.pow(10, nl - Z);
    const label = lengthText(nl);
    c.font = `12px ${FONT}`; c.textBaseline = 'middle';
    const tw = c.measureText(label).width;
    const cx = (x0 + x1) / 2, by = y - 26;
    c.strokeStyle = INK(0.75); c.lineWidth = 1;
    c.beginPath();
    c.moveTo(cx - len / 2 - tw / 2 - 8, by - 4); c.lineTo(cx - len / 2 - tw / 2 - 8, by + 4);
    c.moveTo(cx - len / 2 - tw / 2 - 8, by); c.lineTo(cx - tw / 2 - 6, by);
    c.moveTo(cx + tw / 2 + 6, by); c.lineTo(cx + len / 2 + tw / 2 + 8, by);
    c.moveTo(cx + len / 2 + tw / 2 + 8, by - 4); c.lineTo(cx + len / 2 + tw / 2 + 8, by + 4);
    c.stroke();
    c.fillStyle = INK(0.9); c.textAlign = 'center';
    c.fillText(label, cx, by + 1);
  }

  private drawInfo() {
    const c = this.ctx;
    const Z = this.Z;
    const logW = Z + Math.log10(this.W), logH = Z + Math.log10(this.Hh);
    const logRX = Math.min(LOG_SIDE, Math.max(0, logW - Math.log10(P))), logRZ = Math.min(LOG_SIDE, Math.max(0, logH - Math.log10(D)));
    const logRY = Math.min(LOG_SIDE, Math.max(0, logH - Math.log10(3)));
    const atMax = this.U >= this.Umax - 1e-4;
    const logRooms = logRX + logRZ + (Z > 0 ? logRY : 0);
    const x = 38;
    c.textAlign = 'left'; c.textBaseline = 'alphabetic';
    c.font = `11px ${FONT}`; c.fillStyle = AMB(0.95);
    spaced(c, 'バベルの図書館　立体図', x, 50, 2.2);
    c.font = `24px ${FONT}`; c.fillStyle = INK(0.95);
    c.fillText(`六角形　/　${this.player.q} · ${this.player.r}`, x, 88);
    let y = 120;
    const row = (k: string, v: string, a = 0.88) => {
      c.font = `12px ${FONT}`; c.fillStyle = AMB(0.9); c.fillText(k, x, y);
      const kw = c.measureText(k).width;
      c.fillStyle = INK(a); c.fillText(v, x + kw + 12, y);
      y += 23;
    };
    row('縮尺', ratioText(Z));
    row('見えている閲覧室', sci(logRooms));
    row('その本', `${sci(logRooms + Math.log10(BOOKS_PER_ROOM))} 冊`);
    row('端から端まで歩くと', durationText(logW - Math.log10(WALK_SPEED)));
    if (this.target) {
      c.fillStyle = COOLC(0.9); c.font = `12px ${FONT}`;
      c.fillText(`見つけた本まで　${lengthText(this.target.ld)}`, x, y); y += 21;
      c.fillStyle = COOLC(0.6);
      c.fillText(`歩いて　${durationText(this.target.ld - Math.log10(WALK_SPEED))}`, x, y); y += 23;
    }
    if (atMax) {
      y += 10;
      c.font = `14px ${FONT}`; c.fillStyle = INK(0.96); c.fillText('これが図書館の全体。', x, y); y += 24;
      c.font = `12px ${FONT}`; c.fillStyle = INK(0.78);
      c.fillText('あなたのいる六角形も、観測可能な宇宙も、', x, y); y += 19;
      c.fillText('この立方体の中では点ですらない。', x, y); y += 30;
      c.font = `11px ${FONT}`; c.fillStyle = AMB(0.8);
      spaced(c, '想像図　·　四次元の超立方体', x, y, 1.6); y += 20;
      c.font = `12px ${FONT}`; c.fillStyle = INK(0.62);
      c.fillText('果ての面は、反対側の面へつながっているのかもしれない。', x, y); y += 19;
      c.fillText('立方体を四次元の超立方体の一つの胞として回すと、', x, y); y += 19;
      c.fillText('内側と外側が入れ替わりつづけ、どこにも端がない。', x, y);
    }
    // 左下: 階と座標
    const by = this.Hh - 58;
    c.font = `15px ${FONT}`; c.fillStyle = AMB(0.95);
    spaced(c, `第 ${this.player.floor} 階`, x, by, 3);
    c.font = `11px ${MONO}`; c.fillStyle = INK(0.7);
    c.fillText(`( 回廊 ${this.player.q}   室 ${this.player.r}   階 ${this.player.floor} )`, x, by + 24);
    c.font = `10px ${FONT}`; c.fillStyle = INK(0.38);
    c.fillText(`全体　本 ${sci(LOG_BOOKS, 0).replace('1 × ', '')} 冊　·　室 ${sci(LOG_ROOMS, 0)}　·　一辺 ${sci(LOG_LIB_X, 0).replace('1 × ', '')} m`, x, by + 44);
    if (logW > UNIVERSE_LOG) {
      c.fillStyle = INK(0.34);
      c.fillText('大きさは、25 記号で書けるあらゆる本（410 頁）が 1 冊ずつ存在し、閲覧室が立方体状に並ぶと仮定した場合のもの。', x, by - 30);
    }
  }
}

/** 字間をあけて描く */
function spaced(c: CanvasRenderingContext2D, t: string, x: number, y: number, sp: number) {
  for (const ch of t) { c.fillText(ch, x, y); x += c.measureText(ch).width + sp; }
}
