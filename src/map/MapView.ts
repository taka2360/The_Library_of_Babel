import { translate, tx, type TextKey } from '../i18n';
import { Chapters } from './chapters';
import { drawChapter, drawChapterBand, drawFinale, drawToast } from './hud/chapter';
import { drawFrame, drawVeil } from './hud/frame';
import { drawInfo } from './hud/info';
import { drawLabels } from './hud/labels';
import { drawLadder } from './hud/ladder';
import { drawDecadeBar, drawReadout, drawScaleBar } from './hud/readout';
import { HudView, barBox } from './hud/view';
import { Map3D } from './Map3D';
import { MapInput, type MapAction } from './mapInput';
import { Zoom } from './zoom';

// 立体マップ。three.js の描画（Map3D）の上に、注記（hud/）を 2D キャンバスで重ねる。
// 縮尺は zoom.ts、操作と視点は mapInput.ts、層と節目の移り変わりは chapters.ts。
//
// 画面の構成
//   左上   図書館の名・現在地・いま見えているものの数
//   上中央 画面の幅（大きな数字。指数は回転する数字盤）
//   右     縮尺の梯子（全体の中のどこにいるか。ドラッグで移動）
//   下三分 章の題（層が変わったとき）
//   左下   節目（閲覧室の数が人口・原子・グーゴル…を越えたとき）

export interface MapPlayer { x: number; z: number; y: number; q: number; r: number; floor: number; yaw: number }

/** 遠い場所への隔たり（現在地から見つけた本まで、など）。巨大なので「符号 と log10(m)」で持つ */
export interface MapTarget { sx: number; lx: number; sz: number; lz: number; sy?: number; ly?: number; ld: number; /** 上下に隔たる階数の log10 */ lf?: number }

const ICONS = {
  view: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5"/><path d="M12 5.5l2.2 6.5L12 18.5 9.8 12z"/></svg>',
  close: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  here: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="1.6"/><path d="M12 2.5v3.5M12 18v3.5M2.5 12H6M18 12h3.5"/></svg>',
  retreat: '<svg viewBox="0 0 24 24"><path d="M8 6l9 6-9 6z"/></svg>',
  stop: '<svg viewBox="0 0 24 24"><path d="M8 6v12M16 6v12"/></svg>',
};

export class MapView {
  target: MapTarget | null = null;
  /** 図書館の中心（はじめの六角形）から現在地まで。中心の室にいれば null */
  origin: MapTarget | null = null;
  player: MapPlayer = { x: 0, z: 0, y: 0, q: 0, r: 0, floor: 0, yaw: 0 };
  isOpen = false;
  onClose?: () => void;
  /** 層が変わったとき（音などに） */
  onChapter?: (act: number) => void;
  readonly el: HTMLElement;
  readonly zoom = new Zoom();
  m3: Map3D | null = null;
  private gl: HTMLCanvasElement;
  private cv: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private btns: Record<string, HTMLButtonElement> = {};
  private input: MapInput;
  private chapters = new Chapters();
  private sized = false;    // m3 に画面の大きさを伝えたか
  private placed = false;   // はじめの縮尺を決めたか
  private dpr = 1;
  private time = 0;
  private openT = 0;

  private hint = document.createElement('div');

  constructor() {
    this.el = document.createElement('div');
    this.el.id = 'map';
    this.gl = document.createElement('canvas');
    this.cv = document.createElement('canvas');
    this.cv.className = 'hud';
    this.el.append(this.gl, this.cv);
    this.buildButtons();
    this.hint.className = 'hint'; this.hint.setAttribute('data-i18n', 'map.hint');
    this.el.appendChild(this.hint);
    translate(this.el);
    document.body.appendChild(this.el);
    this.ctx = this.cv.getContext('2d')!;
    this.input = new MapInput(this.cv, this.zoom, this);
    this.zoom.onRetreat = (on) => {
      this.btns.retreat.classList.toggle('on', on);
      this.btns.retreat.innerHTML = on ? `${ICONS.stop}<span ${tx('map.stop')}></span>` : `${ICONS.retreat}<span ${tx('map.retreat')}></span>`;
      translate(this.btns.retreat);
    };
    this.chapters.onChange = (act) => this.onChapter?.(act);
    // 館内を歩いているあいだの、手の空いたときに済ませておく
    const idle = window.requestIdleCallback ?? ((f: () => void) => window.setTimeout(f, 200));
    // （スマホでは記憶域が惜しいので、開いたときに用意する）
    if (!matchMedia('(pointer: coarse)').matches) window.setTimeout(() => idle(() => this.warm(), { timeout: 6000 }), 7000);
  }

  /** いまの縮尺（zoom.ts）。開発者ツールから見るため */
  get Z() { return this.zoom.Z; }
  get U() { return this.zoom.U; }

  private buildButtons() {
    const group = (cls: string, items: [MapAction, string, TextKey][]) => {
      const g = document.createElement('div');
      g.className = `grp ${cls}`;
      for (const [k, html, title] of items) {
        const b = document.createElement('button');
        b.className = 'btn'; b.innerHTML = html; b.setAttribute('data-i18n-title', title); b.setAttribute('data-i18n-label', title);
        b.addEventListener('click', () => this.action(k));
        g.appendChild(b);
        this.btns[k] = b;
      }
      this.el.appendChild(g);
    };
    group('tr', [['view', ICONS.view, 'map.resetView'], ['close', ICONS.close, 'common.close']]);
    group('br', [['retreat', `${ICONS.retreat}<span ${tx('map.retreat')}></span>`, 'map.retreatTitle'], ['home', ICONS.here, 'map.home'], ['max', `<span ${tx('map.all')}></span>`, 'map.allTitle']]);
    for (const [k, sign, title, du] of [['zin', '+', 'map.zoomIn', -0.05], ['zout', '−', 'map.zoomOut', 0.05]] as const) {
      const b = document.createElement('button');
      b.className = 'btn zb'; b.textContent = sign;
      b.setAttribute('data-i18n-title', title);
      b.setAttribute('data-i18n-label', title);
      b.addEventListener('click', () => this.input.zoomBy(du));
      this.el.appendChild(b);
      this.btns[k] = b;
    }
  }

  action(k: MapAction) {
    const z = this.zoom;
    if (k === 'retreat') z.setRetreat(!z.retreat);
    else if (k === 'max') { z.setRetreat(false); z.goalU = z.Umax; }
    else if (k === 'home') { z.setRetreat(false); z.goalU = null; z.targetU = z.homeU; this.input.center(); this.input.face(); }
    else if (k === 'view') { this.input.face(); this.input.still(); this.m3?.binding.upright(); }
    else this.close();
  }

  /** 見つけた本が画面に収まる縮尺まで、ゆっくり引いていく */
  focusTarget() {
    if (!this.target) return;
    this.resize();
    this.input.center();
    this.zoom.goTo(this.target.ld - Math.log10(Math.min(this.zoom.W, this.zoom.H) * 0.3));
  }

  /** 地図の描画器を用意し、シェーダーを裏で組み立てはじめる */
  private warm() {
    if (!this.m3) this.m3 = new Map3D(this.gl);
    this.m3.warm();
  }
  open() {
    const z = this.zoom;
    this.isOpen = true; this.el.classList.add('open');
    this.warm();
    z.rest(); this.openT = this.time;
    this.resize();
    if (!this.placed) { this.placed = true; if (z.goalU === null) z.U = z.targetU = z.homeU; }
    this.chapters.open(z, this.time);
  }
  close() {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.zoom.setRetreat(false); this.zoom.goalU = null;
    this.el.classList.remove('open');
    this.onClose?.();
  }

  update(dt: number) {
    if (!this.isOpen) return;
    dt = Math.min(dt, 0.1);
    this.time += dt;
    this.resize();
    const z = this.zoom, view = this.input, p = this.player, t = this.target, m3 = this.m3!;
    z.update(dt);
    view.update(dt);
    this.chapters.update(z, this.time);
    view.clampPitch();
    m3.render({
      Z: z.Z, Zr: z.Z + z.off, yaw: view.yaw, pitch: view.tilt,
      T: { x: p.x + view.panX, y: p.y, z: p.z + view.panZ },
      player: p, target: t, origin: this.origin, left: z.left, shown: z.shown, warp: z.warp,
      W: z.W, H: z.H, dpr: this.dpr, time: this.time, dt, openAge: this.time - this.openT,
    });
    const hint = view.fourth ? 'map.hintFourth' : 'map.hint';
    if (this.hint.getAttribute('data-i18n') !== hint) { this.hint.setAttribute('data-i18n', hint); translate(this.hint); }
    this.drawHud(m3);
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
    this.zoom.W = w; this.zoom.H = h;
    const bar = barBox(this.zoom);
    this.btns.zin.style.left = `${bar.x - bar.w / 2 - 52}px`;
    this.btns.zout.style.left = `${bar.x + bar.w / 2 + 6}px`;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  /** 注記。下に敷くものから順に */
  private drawHud(m3: Map3D) {
    const c = this.ctx, v = new HudView(c, this.zoom, this.chapters, m3, this.player, this.target, this.time, this.time - this.openT);
    c.clearRect(0, 0, v.W, v.H);
    c.lineCap = 'round'; c.lineJoin = 'round';
    drawVeil(v);
    drawFrame(v);
    drawChapterBand(v);
    drawLabels(v, m3.labels);
    drawScaleBar(v);
    drawLadder(v);
    drawReadout(v);
    drawDecadeBar(v);
    drawInfo(v);
    drawToast(v);
    drawChapter(v);
    drawFinale(v);
  }
}
