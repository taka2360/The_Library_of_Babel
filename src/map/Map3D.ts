import * as THREE from 'three';
import { EffectComposer, RenderPass, EffectPass, BloomEffect, ToneMappingEffect, ToneMappingMode } from 'postprocessing';
import { P, D, H } from '../world/layout';
import { t } from '../i18n';
import { LOG_LIB_X, LOG_LIB_Y, LOG_LIB_Z, LOG_SIDE, UNIVERSE_LOG, sci, supNum } from './scale';
import { CoreLayer, CUT } from './layers/core';
import { LightsLayer } from './layers/lights';
import { GridLayer } from './layers/grid';
import { CosmosLayer } from './layers/cosmos';
import { SLOPE, SurgeLayer } from './layers/surge';
import { Binding } from './layers/bind';
import { WholeLayer } from './layers/whole';
import { Markers } from './layers/markers';
import { warpJs } from './layers/warp';
import type { MapTarget } from './MapView';
import { GradeEffect } from './grade';
import { lerp, smooth } from '../util/math';

// 立体マップの描画。層（layers/）を縮尺に応じて重ね、つなぐ。
// 図書館の大きさは 10^611,366 m に達するので、座標は「カメラまでの距離 = 1」の単位（view unit）に毎フレーム換算し、
// CPU 側の倍精度で現在地との差をとってから GPU に渡す。
//
//  Ⅰ 閲覧室 / Ⅱ 回廊   … core（切り出した塔の線画）
//  Ⅱ〜Ⅴ              … lights（光の格子）と grid（区画の格子）
//  Ⅲ・Ⅳ               … cosmos（知っている宇宙のホログラム）
//  Ⅵ 数の深淵          … grid と lights が warp() で球の中へ曲がっていく
//  Ⅶ 全体              … surge（それまでのすべてが一粒に縮み、果てのない竪穴の底へ落ちていく）と whole（図書館の全体。端と端を綴じ合わせた、入れ子の環）
//
// 現在地はいつも本当の場所にある。見つけた本は、画面に入らないほど遠ければ、本当の向きへ伸びる線で示し、
// 第Ⅵ層では球の縁に、全体が見えたら、その中の本当の位置に現れる。

const FOV = 38;
const TAN = Math.tan((FOV / 2) * Math.PI / 180);
const LOG_P = Math.log10(P);
const BALL_R = 0.265;

export interface FrameState {
  Z: number;          // log10(1px あたりの m)（真の値）
  Zr: number;         // 格子の描画に使う値（真の値から整数ぶんずれてよい）
  yaw: number; pitch: number;
  T: { x: number; y: number; z: number };   // 注視点（m）
  player: { x: number; y: number; z: number; yaw: number; r: number; q: number; floor: number };
  target: MapTarget | null;
  W: number; H: number; dpr: number; time: number; dt: number;
  openAge: number;    // マップを開いてからの秒数（開く演出用）
  /** 図書館の中心から現在地まで（中心の近くなら null） */
  origin: MapTarget | null;
  /** 全体が収まるまでの残りの桁数、像に見せている速さ（桁/秒）、見せきれない度合い（zoom.ts） */
  left: number; shown: number; warp: number;
}

export interface Label {
  x: number; y: number; text: string; sub?: string; a: number;
  kind: 'land' | 'block' | 'player' | 'target' | 'universe' | 'first' | 'whole' | 'floors' | 'decade';
  r?: number; behind?: boolean;
  /** 見つけた本が画面に収まらないほど遠い */
  far?: boolean;
  pts?: { x: number; y: number; k: number }[];   // 階の目盛り（k = 現在の階からの差）
}

const band = (x: number, a0: number, a1: number, b0: number, b1: number) => smooth(a0, a1, x) * (1 - smooth(b0, b1, x));

/** 1 フレームのあいだ変わらない値 */
interface Frame {
  W: number; Hh: number; pr: number; minWH: number;
  /** 1 view unit の m（巨大な縮尺では Infinity になりうるが、その帯では使わない）と、その逆数・log10 */
  unit: number; inv: number; logUnit: number;
  /** 1 view unit の画素数、1 画素の見込む角 */
  unitPx: number; pxAng: number;
  /** 画面の幅（log10 m）と、その指数の桁（第Ⅴ層より先の進み具合） */
  lw: number; xl: number;
  /** 1 室の画面上の幅、unit が有限か */
  cellPx: number; finite: boolean;
  /** 格子の描画に使う縮尺の、真の値からのずれと、その logUnit */
  off: number; logUnitR: number;
  /** 現在地（view）、いまの階 */
  pv: THREE.Vector3; floorIdx: number;
  /** 図書館の全体の大きさと中心（view。曲げる前の、まっすぐな座標で）、その中での現在地（一辺を 1 とした、中心からのずれ） */
  box: THREE.Vector3; ctr: THREE.Vector3; frac: THREE.Vector3;
  /** 切り出した塔の重み */
  coreA: number;
  /** 空間の曲がり、第Ⅶ層の現れ方、図書館の全体の現れ方 */
  kappa: number; hyperA: number; boxA: number;
  /** 格子の重みと球の半径（第Ⅶ層では、一粒へ縮んでいく）、宇宙の外の色味 */
  flatA: number; ballR: number; beyondT: number;
}

/** v を 10^ki 室ごとの区画に分けたときの [いちばん近い境からのずれ, 境の番号] */
const fracOf = (v: number, pitch: number, ki: number) => {
  if (ki > 14) return [0, 0];
  const t = v / (pitch * Math.pow(10, ki));
  const b = Math.round(t);
  return [t - b, b];
};

const LOG_LIB = [LOG_LIB_X, LOG_LIB_Y, LOG_LIB_Z] as const;
/** 符号と log10(m) で持つ隔たりを、10^log m を 1 として */
const scaled = (w: MapTarget | null, log: readonly [number, number, number]) => {
  const c = (s: number | undefined, l: number | undefined, u: number) => (s && Number.isFinite(l) ? s * Math.pow(10, Math.min(300, l! - u)) : 0);
  return w ? new THREE.Vector3(c(w.sx, w.lx, log[0]), c(w.sy, w.ly, log[1]), c(w.sz, w.lz, log[2])) : new THREE.Vector3();
};

export class Map3D {
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(FOV, 1, 0.002, 400);
  private composer: EffectComposer;
  private bloom: BloomEffect;
  private grade: GradeEffect;
  labels: Label[] = [];
  /** 第Ⅵ層の曲がり（0..1）と、第Ⅶ層の現れ方（0..1） */
  kappa = 0; hyperA = 0;
  /** 図書館の全体が収まりきった度合い（0..1） */
  whole = 0;

  core = new CoreLayer();
  lights = new LightsLayer();
  grid = new GridLayer();
  cosmos = new CosmosLayer();
  surge = new SurgeLayer();
  binding = new Binding();
  whole3 = new WholeLayer(this.binding);
  markers = new Markers();

  private res = new THREE.Vector2(1, 1);
  private baseDpr = 1; private prScale = 1; private fts: number[] = []; private prT = 0;
  private W = 1; private Hh = 1;
  /** 速く引いているあいだ、竪穴の壁を流れていく桁の札 */
  private passing: { rho: number; n: number }[] = [];
  private calm = matchMedia('(prefers-reduced-motion: reduce)');
  private warmed = false;

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', stencil: false, depth: false });
    this.renderer.setClearColor(0x000000, 1);
    this.scene.background = new THREE.Color(0, 0, 0);
    this.composer = new EffectComposer(this.renderer, { frameBufferType: THREE.HalfFloatType, multisampling: 0 });
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new BloomEffect({ intensity: 0.9, luminanceThreshold: 0.55, luminanceSmoothing: 0.3, mipmapBlur: true, radius: 0.72 });
    const tone = new ToneMappingEffect({ mode: ToneMappingMode.ACES_FILMIC });
    this.composer.addPass(new EffectPass(this.camera, this.bloom, tone));
    this.grade = new GradeEffect();
    this.composer.addPass(new EffectPass(this.camera, this.grade));

    this.scene.add(this.core.group);
    for (const p of this.lights.levels) this.scene.add(p);
    for (const g of this.grid.levels) this.scene.add(g.mesh);
    this.scene.add(this.grid.box.mesh);
    this.scene.add(this.cosmos.group);
    this.scene.add(this.surge.group);
    this.scene.add(this.whole3.group);
    this.scene.add(this.markers.group);
  }

  /** シェーダーを、地図を開く前に裏で組み立てておく */
  warm() {
    if (this.warmed) return;
    this.warmed = true;
    // 組み立ては描く先の色空間ごとに分かれるので、本番と同じ描き先を選んでおく
    const r = this.renderer, was = r.getRenderTarget();
    r.setRenderTarget(this.composer.inputBuffer);
    r.compileAsync(this.scene, this.camera).catch(() => { /* 間に合わなければ、描くときに組み立てられる */ });
    r.setRenderTarget(was);
  }

  resize(w: number, h: number, dpr: number) {
    this.W = w; this.Hh = h;
    this.baseDpr = dpr;
    this.applySize();
  }
  private applySize() {
    const pr = this.baseDpr * this.prScale;
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(this.W, this.Hh, false);
    this.composer.setSize(this.W, this.Hh, false);
    this.camera.aspect = this.W / this.Hh;
    this.camera.updateProjectionMatrix();
    this.res.set(Math.round(this.W * pr), Math.round(this.Hh * pr));
  }
  /** フレーム時間を見て、描画解像度を自動で上下させる。
   *  平均ではなく分布の 65% の位置で見る（ほかの処理のせいでときどき途切れるだけなら、粗くしない） */
  private adapt(dt: number, time: number) {
    if (dt <= 0 || dt > 0.25) return;
    this.fts.push(dt);
    if (time - this.prT < 1.2 || this.fts.length < 40) return;
    const q = this.fts.sort((a, b) => a - b)[Math.floor(this.fts.length * 0.65)];
    this.fts = []; this.prT = time;
    if (q > 1 / 44 && this.prScale > 0.5) { this.prScale = Math.max(0.5, this.prScale * 0.85); this.applySize(); }
    else if (q < 1 / 55 && this.prScale < 1) { this.prScale = Math.min(1, this.prScale * 1.1); this.applySize(); }
  }

  /** view 座標 → 画面（CSS px） */
  private tmp = new THREE.Vector3();
  project(x: number, y: number, z: number, W: number, Hh: number) {
    const v = this.tmp.set(x, y, z).project(this.camera);
    return { x: (v.x * 0.5 + 0.5) * W, y: (-v.y * 0.5 + 0.5) * Hh, behind: v.z > 1 };
  }

  render(s: FrameState) {
    this.adapt(s.dt, s.time);
    this.labels = [];
    const f = this.measure(s);
    this.drawCore(s, f);
    this.drawLights(s, f);
    this.drawGrid(s, f);
    this.drawCosmos(s, f);
    this.drawDeep(s, f);
    this.drawWhole(s, f);
    this.drawHere(s, f);
    this.drawTarget(s, f);
    // 仕上げ
    const { coreA, kappa, hyperA } = f;
    const rush = s.warp * (this.calm.matches ? 0.3 : 1);
    this.bloom.intensity = lerp(lerp(0.5, 1.2, 1 - coreA), 0.75, hyperA) + 0.15 * rush;
    this.grade.set(lerp(0.0005, 0.0045, Math.max(kappa * (1 - hyperA * 0.85), 0)) + 0.007 * rush, 0.022, 0.62, s.time % 10);
    this.composer.render(s.dt);
  }

  /** このフレームの縮尺・カメラ・背景と、層ごとの重みを決める */
  private measure(s: FrameState): Frame {
    const { W, H: Hh, T, player: pl } = s;
    const pxPerUnitLog = Math.log10(Hh / (2 * TAN));
    const logUnit = s.Z + pxPerUnitLog;
    const unit = Math.pow(10, logUnit);
    const inv = 1 / unit;
    const lw = s.Z + Math.log10(W);
    const xl = Math.log10(Math.max(lw, 1));

    // カメラ
    const cp = Math.cos(s.pitch);
    this.camera.position.set(Math.sin(s.yaw) * cp, Math.sin(s.pitch), Math.cos(s.yaw) * cp);
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(0, 0, 0);
    this.camera.updateMatrixWorld();
    this.binding.face(new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 0), new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 1));
    // 終幕の文や左の数表と重ならないように、全体の像を右（縦に持ったスマホでは上）へ寄せる
    const span = 0.24 * Math.min(W * 0.9, Hh * 1.6), side = Math.max(0, Math.min(500 + span - W / 2, W / 2 - 150 - span));
    const sx = W < 500 ? 0 : Hh < 480 ? -0.17 : W < 700 ? 0 : -side / W, sy = W < 700 && Hh >= 480 ? 0.13 : 0, sh = this.whole;
    if ((sx || sy) && sh > 0) this.camera.setViewOffset(W, Hh, sx * W * sh, sy * Hh * sh, W, Hh);
    else if (this.camera.view?.enabled) this.camera.clearViewOffset();
    // 速さに視野が引き伸ばされる
    const fov = FOV + 30 * s.warp * s.warp * (this.calm.matches ? 0.2 : 1);
    if (Math.abs(fov - this.camera.fov) > 1e-3) { this.camera.fov = fov; this.camera.updateProjectionMatrix(); }

    const cellPx = Math.pow(10, LOG_P - s.Z);
    const finite = unit < 1e300;

    // 層の重み
    const coreA = smooth(0.45, 1.8, cellPx);
    const kappa = smooth(1.9, 3.62, xl);            // 画面の幅 10^80 m あたりから 10^4000 m で完全に
    // 第Ⅵ層の球は一粒の光に縮み、まわりに竪穴が口を開ける
    const hyperA = smooth(3.66, 3.92, xl), ballR = BALL_R * Math.pow(10, -2.4 * smooth(3.62, 3.94, xl));
    const boxA = 1 - smooth(1.5, 2.6, s.left);
    this.kappa = kappa; this.hyperA = hyperA; this.whole = 1 - smooth(0.02, 1.0, s.left);
    // 全体が見えてくるにつれて、注視点は現在地から図書館の中心へ移る
    const box = new THREE.Vector3(), ctr = new THREE.Vector3(), frac = scaled(s.origin, LOG_LIB);
    if (boxA > 0) {
      box.set(...(LOG_LIB.map((l) => Math.pow(10, l - logUnit)) as [number, number, number]));
      ctr.copy(frac).multiply(box).multiplyScalar(-smooth(0, 1.0, s.left));
    }
    // 最後の数桁で、空間は端と端を綴じ合わせるように曲がっていき、全体が見えるころには入れ子の環になっている
    this.binding.step(s.left, s.dt, this.calm.matches, s.yaw);
    if (boxA > 0) this.binding.set(box, ctr, frac, smooth(0, 1.0, s.left));
    const pv = boxA > 0 ? this.binding.at(frac)
      : finite ? new THREE.Vector3((pl.x - T.x) * inv, (pl.y - T.y) * inv, (pl.z - T.z) * inv) : new THREE.Vector3();
    const beyondT = smooth(26.5, 30, lw);
    this.paintSky(smooth(4.5, 8, lw), beyondT, kappa, hyperA);

    return {
      W, Hh, pr: this.renderer.getPixelRatio(), minWH: Math.min(W, Hh), unit, inv, logUnit, unitPx: Math.pow(10, pxPerUnitLog), pxAng: 2 * TAN / this.res.y,
      lw, xl, cellPx, finite, off: s.Zr - s.Z, logUnitR: s.Zr + pxPerUnitLog,
      pv, floorIdx: Math.floor((pl.y + 0.2) / H), box, ctr, frac,
      coreA, kappa, hyperA, boxA, flatA: 1 - smooth(3.7, 3.93, xl), ballR, beyondT,
    };
  }

  /** 背景。引くにつれて、館内の暗がりから宇宙の色へ */
  private paintSky(cosmicT: number, beyondT: number, kappa: number, hyperA: number) {
    const warm = new THREE.Color(0.0045, 0.0038, 0.003), space = new THREE.Color(0.0016, 0.0022, 0.0045);
    const abyss = new THREE.Color(0.0035, 0.0016, 0.0058), whole = new THREE.Color(0.0022, 0.0016, 0.0011);
    const c = warm.clone().lerp(space, cosmicT).lerp(new THREE.Color(0.001, 0.001, 0.0016), beyondT).lerp(abyss, kappa * (1 - hyperA)).lerp(whole, hyperA);
    (this.scene.background as THREE.Color).copy(c);
  }

  /** Ⅰ・Ⅱ 切り出した塔 */
  private drawCore(s: FrameState, f: Frame) {
    const { W, Hh, pr, unit, inv, unitPx, cellPx, finite, floorIdx, coreA } = f, T = s.T, pl = s.player;
    const br = Math.round(T.x / P), bq = Math.round(T.z / D), o = { x: T.x - br * P, y: T.y - floorIdx * H, z: T.z - bq * D };
    this.core.render({
      o, you: { x: pl.x - br * P, y: pl.y - floorIdx * H, z: pl.z - bq * D }, base: { r: br, floor: floorIdx, q: bq }, here: { r: pl.r - br, q: pl.q - bq },
      gaze: pl.yaw, unit, unitPx, cellPx, dpr: pr, res: this.res, time: s.time, dt: s.dt, age: s.openAge, alpha: finite ? coreA : 0, cam: this.camera,
    });
    // 段ごとの階の札: 画面でいちばん右の角に
    const fa = band(cellPx, 60, 130, 900, 1500) * smooth(1.6, 2.6, s.openAge);
    if (fa < 0.01 || !finite) return;
    const pts: NonNullable<Label['pts']> = [];
    for (const t of this.core.tiers.slice(0, 3)) {
      let best = { x: -1e9, y: 0 };
      for (let i = 0; i < 6; i++) {
        const a = ((i + 0.5) * Math.PI) / 3, R = t.r / Math.cos(Math.PI / 6), q = this.project(Math.cos(a) * R * inv, (t.y + CUT - o.y) * inv, Math.sin(a) * R * inv, W, Hh);
        if (!q.behind && q.x > best.x) best = q;
      }
      if (best.x > 0) pts.push({ ...best, k: -Math.round(t.k) });
    }
    this.labels.push({ x: pts[0]?.x ?? 0, y: 0, kind: 'floors', a: fa, text: '', pts });
  }

  /** 光の格子 */
  private drawLights(s: FrameState, f: Frame) {
    const { pr, inv, logUnit, floorIdx, coreA, kappa, flatA, ballR, beyondT, logUnitR, off } = f;
    const T = s.T, cutM = floorIdx * H + CUT - T.y;
    const tint = new THREE.Vector3(1, 1, 1).lerp(new THREE.Vector3(1.05, 0.98, 0.92), beyondT).lerp(new THREE.Vector3(0.95, 0.85, 1.25), kappa);
    // 描画用の縮尺 Zr で「1 区画の間隔が 5px 以上」になる最も細かい桁から 4 段
    const kr0 = Math.ceil(s.Zr - LOG_P + Math.log10(5));
    for (let l = 0; l < 4; l++) {
      const kr = kr0 + l;
      const pts = this.lights.levels[l];
      const u = (pts.material as THREE.ShaderMaterial).uniforms;
      const kt = kr - off;
      const spacingPx = Math.pow(10, kr + LOG_P - s.Zr);
      let a = smooth(4, 16, spacingPx) * smooth(-0.6, -0.05, kt);
      a *= 1 - coreA;
      a *= 1 - smooth(LOG_SIDE - 0.2, LOG_SIDE + 0.4, kt);
      a *= flatA;
      pts.visible = a > 0.003;
      if (!pts.visible) continue;
      const sc = Math.pow(10, kr - logUnitR);
      u.uStep.value.set(P * sc, H * sc, D * sc);
      const ki = Math.round(kt);
      const [fx, bx] = fracOf(T.x, P, ki), [fy, by] = fracOf(T.y - 1.5, H, ki), [fz, bz] = fracOf(T.z, D, ki);
      u.uFrac.value.set(fx, fy, fz);
      u.uSeed.value.set(bx % 997, by % 997, bz % 997);
      u.uAlpha.value = a * Math.min(1, Math.max(0.2, Math.pow(spacingPx / 45, 0.9))) * (1 + 0.6 * kappa);
      u.uJitter.value = ki >= 1 ? lerp(0.35, 0.6, smooth(1, 4, ki)) : 0;
      u.uYFall.value = ki <= 0 ? 4 : ki === 1 ? 5 : lerp(7, 1e3, smooth(2, 5, ki));
      u.uSize.value = Math.min(9, Math.max(1.8, spacingPx * 0.035 + 1.2 + l * 0.9)) * 0.9;
      u.uDpr.value = pr;
      u.uCut.value = ki <= 1 ? (cutM + 1.6) * inv : 1e9;
      u.uGhost.value = 0.12;
      u.uK.value = kappa; u.uR.value = ballR;
      u.uTint.value.copy(tint);
      u.uTime.value = s.time;
      const libH = (x: number) => Math.min(1e6, Math.pow(10, Math.min(8, x - logUnit)) / 2);
      u.uBox.value.set(libH(LOG_LIB_X), libH(LOG_LIB_Y), libH(LOG_LIB_Z));
    }
  }

  /** 区画の格子と、現在地を含む区画の箱 */
  private drawGrid(s: FrameState, f: Frame) {
    const { W, Hh, pr, minWH, coreA, kappa, flatA, ballR, beyondT, logUnitR, off } = f;
    const T = s.T;
    const kg0 = Math.ceil(s.Zr - LOG_P + Math.log10(42));
    const gridBase = lerp(0.4, 0.6, beyondT);
    let focus: { kt: number; step: THREE.Vector3; center: THREE.Vector3; px: number } | null = null;
    for (let l = 0; l < 3; l++) {
      const g = this.grid.levels[l];
      const kr = kg0 + l;
      const kt = kr - off;
      const sPx = Math.pow(10, kr + LOG_P - s.Zr);
      let a = smooth(42, 150, sPx) * (1 - smooth(minWH * 0.45, minWH * 1.3, sPx));
      a *= smooth(0.55, 1.0, kt) * (1 - smooth(LOG_SIDE - 0.2, LOG_SIDE + 0.4, kt)) * flatA * gridBase;
      a *= 1 - coreA;
      g.mesh.visible = a > 0.004;
      if (!g.mesh.visible) continue;
      const sc = Math.pow(10, kr - logUnitR);
      const u = g.mat.uniforms;
      u.uStep.value.set(P * sc, H * sc, D * sc);
      const ki = Math.round(kt);
      const [fx] = fracOf(T.x, P, ki), [fy] = fracOf(T.y - 1.5, H, ki), [fz] = fracOf(T.z, D, ki);
      u.uFrac.value.set(fx, fy, fz);
      u.uAlpha.value = a;
      u.uK.value = kappa; u.uR.value = ballR;
      u.uFadeR.value = lerp(Math.min(5, Math.max(1.3, minWH * 0.8 / sPx)), 5.0, kappa);
      u.uColor.value.setRGB(1.0, 0.74, 0.45).lerp(new THREE.Color(1.0, 0.92, 0.8), beyondT).lerp(new THREE.Color(0.86, 0.78, 1.0), kappa);
      g.set(this.res, pr);
      if (ki >= 1 && sPx > 70 && sPx < minWH * 0.75) focus = { kt, step: u.uStep.value.clone(), center: new THREE.Vector3(-fx, -fy, -fz).multiply(u.uStep.value), px: sPx };
    }
    // いま現在地を含む区画の箱と、その注記
    const bx = this.grid.box;
    bx.mesh.visible = false;
    if (focus && flatA > 0.01) {
      const a = band(focus.px, 70, 160, minWH * 0.45, minWH * 0.75) * flatA * (1 - coreA);
      if (a > 0.01) {
        bx.mesh.visible = true;
        const u = bx.mat.uniforms;
        u.uStep.value.copy(focus.step); u.uCenter.value.copy(focus.center);
        u.uK.value = kappa; u.uR.value = ballR; u.uAlpha.value = a * 0.6;
        bx.set(this.res, pr);
        const k = Math.round(focus.kt);
        const c = focus.center, st = focus.step;
        const wp = warpJs(c.x - st.x / 2, c.y + st.y / 2, c.z + st.z / 2, kappa, ballR);
        const corner = this.project(wp[0], wp[1], wp[2], W, Hh);
        const near = 1 - Math.abs(focus.kt - k) * 5;
        if (!corner.behind && near > 0) {
          this.labels.push({ x: corner.x, y: corner.y, kind: 'block', a: a * near,
            text: t('map.blockSide', k < 6 ? Math.pow(10, k).toLocaleString('en-US') : '10' + supNum(k)),
            sub: t('map.blockSub', sci(3 * k, 0).replace('1 × ', ''), sci(3 * k + Math.log10(640), 1)) });
        }
      }
    }
  }

  /** Ⅲ・Ⅳ 知っている宇宙 */
  private drawCosmos(s: FrameState, f: Frame) {
    const { W, Hh, pr, logUnit, minWH, finite, pv, kappa, hyperA } = f;
    const cf = { time: s.time, dpr: pr, res: this.res };
    for (const l of this.cosmos.lands) {
      const dPx = Math.pow(10, l.log - s.Z);
      const a = band(dPx, 14, 60, minWH * 0.8, minWH * 1.9) * (1 - hyperA);
      l.obj.visible = a > 0.01 && finite;
      if (!l.obj.visible) continue;
      const r = Math.pow(10, l.log - logUnit);
      l.obj.scale.setScalar(r);
      l.obj.position.copy(pv);
      l.obj.rotation.y = s.time * 0.02;
      l.set(a, cf);
      const top = this.project(pv.x, pv.y + (l.flat ? 0 : r / 2), pv.z - (l.flat ? r / 2 : 0), W, Hh);
      const vol = (4 / 3) * Math.PI * Math.pow(Math.pow(10, l.log) / 2, 3);
      const rooms = Math.log10(vol / (P * D * H));
      this.labels.push({ x: top.x, y: top.y, kind: 'land', a, text: t(`land.${l.id}`), sub: rooms > 0.5 ? t('map.holdsRooms', sci(rooms, 1)) : undefined });
    }
    // 宇宙が点になったあとも、その位置を示しつづける
    const uPx = UNIVERSE_LOG - s.Z;
    const a = smooth(Math.log10(30), Math.log10(6), uPx) * (1 - smooth(0.2, 0.6, kappa));
    if (a > 0.01) {
      const p = this.project(pv.x, pv.y, pv.z, W, Hh);
      this.labels.push({ x: p.x, y: p.y, kind: 'universe', a, text: t('land.universe'),
        sub: uPx > 0 ? t('map.onScreen', Math.pow(10, uPx).toFixed(1)) : t('map.onScreenFraction', `10${supNum(Math.floor(uPx))}`),
        r: Math.max(0, Math.pow(10, uPx) / 2) });
    }
  }

  /** Ⅴ から先の速さと、Ⅶ の竪穴 */
  private drawDeep(s: FrameState, f: Frame) {
    const { W, Hh, pr, unitPx, xl, logUnit, logUnitR, off, hyperA, ballR, boxA } = f;
    const well = smooth(3.68, 3.86, xl) * smooth(0.9, 2.1, s.left);
    this.surge.update({
      logUnitR, shown: s.shown, warp: s.warp, well, hole: ballR * 1.12, end: Math.pow(10, Math.min(6, LOG_LIB_Y - logUnit)) * 0.5,
      grain: smooth(3.72, 3.92, xl) * smooth(0.95, 1.6, s.left) * (1 - 0.35 * s.warp), res: this.res, dpr: pr, time: s.time,
    });
    // 縮んでいく、さっきまでのすべて
    const wa = band(xl, 3.66, 3.72, 3.92, 4.02);
    if (wa > 0.01) {
      const p = this.project(0, 0, 0, W, Hh);
      this.labels.push({ x: p.x, y: p.y, kind: 'whole', r: ballR * unitPx, a: wa, text: t('map.whole'), sub: t('map.becoming') });
    }
    if (hyperA < 0.5) { this.passing.length = 0; return; }
    // 桁の札。ゆっくりなら本当の半径のところに、速ければ、いま通りすぎた桁を書いて流す
    const cx = Math.cos(s.yaw), cz = -Math.sin(s.yaw), an = Math.atan2(cz, cx), hr = 1 / Math.cos(an - Math.round(an / (Math.PI / 3)) * (Math.PI / 3));
    const put = (rho: number, n: number, a: number) => {
      const R = Math.pow(10, rho), p = this.project(cx * R * hr, SLOPE * R, cz * R * hr, W, Hh);
      a *= smooth(-1.75, -1.35, rho) * (1 - smooth(-0.42, -0.2, rho)) * (hyperA - 0.5) * 2 * (1 - boxA);
      if (a > 0.01 && !p.behind) this.labels.push({ x: p.x, y: p.y, kind: 'decade', a, r: R, text: `10${supNum(n)} m` });
    };
    const v = Math.abs(s.shown), slow = 1 - smooth(1.4, 2.6, v), dir = Math.sign(s.shown) || 1;
    if (slow > 0.01) for (let m = Math.ceil(logUnitR - 1.8); m < logUnitR - 0.1; m++) put(m - logUnitR, Math.round(m - off), slow);
    for (const q of this.passing) q.rho -= dir * s.dt * 1.7;
    this.passing = this.passing.filter((q) => q.rho > -1.9 && q.rho < 0);
    if (v > 1.4 && (dir > 0 ? this.passing.every((q) => q.rho < -0.62) : this.passing.every((q) => q.rho > -1.28))) this.passing.push({ rho: dir > 0 ? -0.12 : -1.8, n: Math.round(logUnit) });
    for (const q of this.passing) put(q.rho, q.n, 1 - slow);
  }

  /** Ⅶ 図書館の全体 */
  private drawWhole(s: FrameState, f: Frame) {
    const { W, Hh, pr, ctr, frac, boxA } = f;
    const book = s.target && scaled(s.target, LOG_LIB).add(frac);
    this.whole3.update({ a: boxA, ctr, bind: this.binding, you: frac, book, res: this.res, dpr: pr, time: s.time });
    if (boxA < 0.01) return;
    // 中心の「はじめの六角形」。現在地と重なるときは書かない
    const o = this.binding.at(new THREE.Vector3()), c = this.project(o.x, o.y, o.z, W, Hh), p = this.project(f.pv.x, f.pv.y, f.pv.z, W, Hh);
    this.labels.push({ x: c.x, y: c.y, kind: 'first', a: this.whole * smooth(24, 60, Math.hypot(c.x - p.x, c.y - p.y)), text: 'The First Hexagon', behind: c.behind });
  }

  /** 現在地 */
  private drawHere(s: FrameState, f: Frame) {
    const { W, Hh, inv, unitPx, cellPx, pv, hyperA, xl } = f;
    this.markers.update(pv, cellPx, unitPx, inv, s.player.yaw, s.time, 1 - hyperA);
    const p = this.project(pv.x, pv.y, pv.z, W, Hh);
    this.labels.push({ x: p.x, y: p.y, kind: 'player', a: 1 - band(xl, 3.6, 3.7, 3.94, 4.04), text: cellPx > 3 ? '' : t('map.youAreHere'), behind: p.behind });
  }

  /** 見つけた本。遠すぎて画面に入らないあいだも、現在地から本当の向きへ線を伸ばす */
  private drawTarget(s: FrameState, f: Frame) {
    const { W, Hh, logUnit, pv, kappa, ballR, hyperA, boxA } = f, mk = this.markers, tg = s.target;
    if (!tg) { mk.target(null); return; }
    const lm = Math.max(...[tg.lx, tg.ly, tg.lz].filter((l): l is number => l !== undefined && Number.isFinite(l)), -Infinity);
    const at = new THREE.Vector3();
    let far = false;
    if (Number.isFinite(lm)) {
      // 向きは縮尺によらない。長さだけを、対数で決める
      const dir = scaled(tg, [lm, lm, lm]), len = dir.length();
      let lr = lm + Math.log10(len) - logUnit;
      far = lr > 2;
      // 第Ⅵ層では空間が球に畳まれ、どんなに遠い本も、その向きの縁に見えてくる
      const k = smooth(0.25, 0.86, kappa) * (1 - smooth(0, 0.5, hyperA));
      if (k > 0) { const r = Math.pow(10, Math.min(3, lr)); lr = lerp(Math.min(2.5, lr), Math.log10(ballR * Math.tanh(Math.min(12, r / ballR)) + 1e-9), k); }
      at.copy(dir).multiplyScalar(Math.pow(10, Math.min(2.5, lr)) / len);
    }
    // 全体の中では、綴じ具合に合わせた場所に
    const tv = boxA > 0.5 ? this.binding.at(scaled(tg, LOG_LIB).add(f.frac)) : at.clone().add(pv);
    if (boxA > 0.5) at.copy(tv).sub(pv);
    const dist = at.length(), p = this.project(tv.x, tv.y, tv.z, W, Hh), o = this.project(pv.x, pv.y, pv.z, W, Hh);
    const near = dist < 6, reach = 45, sep = p.behind ? 1e4 : Math.hypot(p.x - o.x, p.y - o.y);
    mk.target({ from: pv, to: near ? tv : pv.clone().addScaledVector(at, Math.min(1, reach / dist)), open: !near, mark: near, beacon: boxA < 0.5 && kappa < 0.4, line: smooth(26, 70, sep) * (1 - 0.75 * boxA) * (1 - smooth(0, 0.2, this.binding.fold)), time: s.time, res: this.res, dpr: f.pr });
    this.labels.push({ x: p.x, y: p.y, kind: 'target', a: 1, text: t('map.found'), behind: p.behind, far: !near || far });
  }
}
