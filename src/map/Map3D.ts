import * as THREE from 'three';
import { EffectComposer, RenderPass, EffectPass, BloomEffect, ToneMappingEffect, ToneMappingMode, TiltShiftEffect, KernelSize } from 'postprocessing';
import { A, P, D, H } from '../world/layout';
import { t } from '../i18n';
import { LOG_LIB_X, LOG_LIB_Y, LOG_LIB_Z, LOG_SIDE, UNIVERSE_LOG, sci, supNum } from './scale';
import { HiveLayer } from './layers/hive';
import { LightsLayer } from './layers/lights';
import { GridLayer } from './layers/grid';
import { CosmosLayer } from './layers/cosmos';
import { WeaveLayer, Whole, WHOLES, SHRINK, S0, CHI, mat4d } from './layers/weave';
import { wholeAt, wholeness, nearestWhole } from './nest';
import type { Quat, Rot4 } from './rot4';
import { Markers } from './layers/markers';
import { warpJs } from './layers/warp';
import { GradeEffect } from './grade';
import { lerp, mod, smooth } from '../util/math';

// 立体マップの描画。層（layers/）を縮尺に応じて重ね、つなぐ。
// 図書館の大きさは 10^611,366 m に達するので、座標は「カメラまでの距離 = 1」の単位（view unit）に毎フレーム換算し、
// CPU 側の倍精度で現在地との差をとってから GPU に渡す。
//
//  Ⅰ 閲覧室 / Ⅱ 回廊   … hive（レイマーチングの断面模型）
//  Ⅱ〜Ⅴ              … lights（光の格子）と grid（区画の格子）
//  Ⅲ・Ⅳ               … cosmos（知っている宇宙のホログラム）
//  Ⅵ 数の深淵          … grid と lights が warp() で球の中へ曲がっていく
//  Ⅶ 全体              … weave（三次元球面を埋める光の糸。全体が一粒に縮み、もっと大きな全体が現れる）

const FOV = 38;
const TAN = Math.tan((FOV / 2) * Math.PI / 180);
const LOG_P = Math.log10(P);
const BALL_R = 0.265;
const PATCH = P + A + 0.2;                       // 実体を見せる六角形の、中心から辺まで（m）。両隣の室がちょうど入る

export interface FrameState {
  Z: number;          // log10(1px あたりの m)（真の値）
  Zr: number;         // 格子の描画に使う値（真の値から整数ぶんずれてよい）
  yaw: number; pitch: number;
  T: { x: number; y: number; z: number };   // 注視点（m）
  player: { x: number; y: number; z: number; yaw: number; r: number; q: number; floor: number };
  target: { sx: number; lx: number; sy: number; ly: number; sz: number; lz: number } | null;
  W: number; H: number; dpr: number; time: number; dt: number;
  openAge: number;    // マップを開いてからの秒数（開く演出用）
  rots: Rot4[];       // 第Ⅶ層の、それぞれの全体の四次元の向き
}

export interface Label {
  x: number; y: number; text: string; sub?: string; a: number;
  kind: 'land' | 'block' | 'player' | 'target' | 'universe' | 'room4' | 'whole' | 'floors';
  r?: number; behind?: boolean;
  pts?: { x: number; y: number; k: number }[];   // 階の目盛り（k = 現在の階からの差）
}

const CUT = 1.8;                                  // 床から切断面まで（m）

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
  /** 現在地（view）、いまの階、カメラの行列 */
  pv: THREE.Vector3; floorIdx: number; vp: THREE.Matrix4;
  /** 断面模型を描けるか、その重み */
  hiveOk: boolean; hiveA: number;
  /** 空間の曲がり、いくつ目の全体か、第Ⅶ層の現れ方 */
  kappa: number; G: number; hyperA: number;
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

export class Map3D {
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(FOV, 1, 0.002, 400);
  private composer: EffectComposer;
  private bloom: BloomEffect;
  private tilt: TiltShiftEffect;
  private grade: GradeEffect;
  labels: Label[] = [];
  /** 第Ⅵ層の曲がり（0..1）と、第Ⅶ層の現れ方（0..1） */
  kappa = 0; hyperA = 0;
  /** いくつ目の全体を見ているか（nest.ts）。whole はその全体の見えかた（0..1） */
  G = 0; whole = 0;

  hive = new HiveLayer();
  lights = new LightsLayer();
  grid = new GridLayer();
  cosmos = new CosmosLayer();
  weave = new WeaveLayer();
  markers = new Markers();

  private res = new THREE.Vector2(1, 1);
  private baseDpr = 1; private prScale = 1; private fts: number[] = []; private prT = 0;
  private W = 1; private Hh = 1;
  private hiveT0 = -1;        // 断面模型を描けるようになった時刻
  private prevCam: { vp: THREE.Matrix4; T: { x: number; y: number; z: number }; unit: number } | null = null;

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', stencil: false, depth: false });
    this.renderer.setClearColor(0x000000, 1);
    this.scene.background = new THREE.Color(0, 0, 0);
    this.composer = new EffectComposer(this.renderer, { frameBufferType: THREE.HalfFloatType, multisampling: 0 });
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new BloomEffect({ intensity: 0.9, luminanceThreshold: 0.55, luminanceSmoothing: 0.3, mipmapBlur: true, radius: 0.72 });
    this.tilt = new TiltShiftEffect({ focusArea: 0.7, feather: 0.3, kernelSize: KernelSize.MEDIUM });
    const tone = new ToneMappingEffect({ mode: ToneMappingMode.ACES_FILMIC });
    this.composer.addPass(new EffectPass(this.camera, this.bloom, this.tilt, tone));
    this.grade = new GradeEffect();
    this.composer.addPass(new EffectPass(this.camera, this.grade));

    this.scene.add(this.hive.pass.mesh);
    for (const p of this.lights.levels) this.scene.add(p);
    for (const g of this.grid.levels) this.scene.add(g.mesh);
    this.scene.add(this.grid.box.mesh);
    this.scene.add(this.cosmos.group);
    this.scene.add(this.weave.pass.mesh);
    this.scene.add(this.weave.group);
    this.scene.add(this.markers.group);
  }

  /** 断面模型のシェーダーが組み上がったか */
  hiveReady = false;
  /** 大きなシェーダーを、地図を開く前に裏で組み立てておく */
  warm() {
    this.hive.pass.prepare(this.renderer);
    this.weave.pass.prepare(this.renderer);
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
    this.drawHive(s, f);
    this.drawLights(s, f);
    this.drawGrid(s, f);
    this.drawCosmos(s, f);
    this.drawWeave(s, f);
    this.drawHere(s, f);
    this.drawTarget(s, f);
    // 仕上げ
    const { cellPx, hiveA, kappa, hyperA } = f;
    this.bloom.intensity = lerp(lerp(0.5, 1.2, 1 - hiveA), 0.85, hyperA);
    this.tilt.blendMode.opacity.value = smooth(14, 60, cellPx) * 0.4;
    this.grade.set(lerp(0.0005, 0.0045, Math.max(kappa * (1 - hyperA * 0.78), 0)), 0.022, 0.62, s.time % 10);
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

    const cellPx = Math.pow(10, LOG_P - s.Z);
    const finite = unit < 1e300;

    // 層の重み
    if (s.openAge < 0.1) this.hiveT0 = -1;
    const hiveOk = this.hiveReady = this.hive.pass.prepare(this.renderer);
    if (hiveOk && this.hiveT0 < 0) this.hiveT0 = s.time;
    // 模型が組み上がるまでは、光の格子で代わりをする
    const hiveA = hiveOk ? smooth(3, 10, cellPx) * smooth(0, 0.3, s.time - this.hiveT0) : 0;
    const kappa = smooth(1.9, 3.62, xl);            // 画面の幅 10^80 m あたりから 10^4000 m で完全に
    const G = wholeAt(xl);
    const hyperA = smooth(0.18, 0.6, G);
    const shrink0 = Math.pow(10, -SHRINK * Math.min(1, G));
    this.kappa = kappa; this.hyperA = hyperA; this.G = G;
    this.whole = G > 0.5 ? wholeness(G, nearestWhole(G)) : 0;
    const beyondT = smooth(26.5, 30, lw);
    this.paintSky(smooth(4.5, 8, lw), beyondT, kappa, hyperA);

    return {
      W, Hh, pr: this.renderer.getPixelRatio(), minWH: Math.min(W, Hh), unit, inv, logUnit, unitPx: Math.pow(10, pxPerUnitLog), pxAng: 2 * TAN / this.res.y,
      lw, xl, cellPx, finite, off: s.Zr - s.Z, logUnitR: s.Zr + pxPerUnitLog,
      pv: finite ? new THREE.Vector3((pl.x - T.x) * inv, (pl.y - T.y) * inv, (pl.z - T.z) * inv) : new THREE.Vector3(),
      floorIdx: Math.floor((pl.y + 0.2) / H),
      vp: new THREE.Matrix4().multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse),
      hiveOk, hiveA, kappa, G, hyperA, flatA: (1 - smooth(0.3, 0.72, G)) * Math.pow(shrink0, 0.65), ballR: BALL_R * shrink0, beyondT,
    };
  }

  /** 背景。引くにつれて、館内の暗がりから宇宙の色へ */
  private paintSky(cosmicT: number, beyondT: number, kappa: number, hyperA: number) {
    const warm = new THREE.Color(0.0045, 0.0038, 0.003), space = new THREE.Color(0.0016, 0.0022, 0.0045);
    const abyss = new THREE.Color(0.0035, 0.0016, 0.0058), whole = new THREE.Color(0.0022, 0.0016, 0.0011);
    const c = warm.clone().lerp(space, cosmicT).lerp(new THREE.Color(0.001, 0.001, 0.0016), beyondT).lerp(abyss, kappa * (1 - hyperA)).lerp(whole, hyperA);
    (this.scene.background as THREE.Color).copy(c);
  }

  /** Ⅰ・Ⅱ 断面模型 */
  private drawHive(s: FrameState, f: Frame) {
    const { W, Hh, pr, unit, inv, pxAng, lw, cellPx, finite, floorIdx, vp, hiveOk, hiveA } = f;
    const T = s.T, pl = s.player;
    if (hiveOk && hiveA > 0.004 && finite) {
      const u = this.hive.mat.uniforms;
      const br = Math.round(T.x / P), bq = Math.round(T.z / D);
      u.uInvProj.value.copy(this.camera.projectionMatrixInverse);
      u.uCamWorld.value.copy(this.camera.matrixWorld);
      u.uCamPos.value.copy(this.camera.position);
      u.uUnit.value = unit;
      u.uOrigin.value.set(T.x - br * P, T.y - floorIdx * H, T.z - bq * D);
      const pc = this.prevCam ?? { vp, T, unit };
      u.uPrevVP.value.copy(pc.vp)
        .multiply(new THREE.Matrix4().makeScale(1 / pc.unit, 1 / pc.unit, 1 / pc.unit))
        .multiply(new THREE.Matrix4().makeTranslation(br * P - pc.T.x, floorIdx * H - pc.T.y, bq * D - pc.T.z));
      u.uCut.value = CUT;
      // 塊の大きさ（3^k 室）の倍数で割り切れる周期で巻き戻す
      u.uSeed.value.set(mod(br, 6561), mod(floorIdx, 997), mod(bq, 6561));
      u.uPlayer.value.set(pl.x - br * P, pl.y - floorIdx * H, pl.z - bq * D);
      u.uPlayerRoom.value.set(pl.r - br, pl.q - bq);
      u.uGaze.value = pl.yaw;
      // 実体を見せる範囲。見ている所を中心に、開いた瞬間に現在の室から広がる
      const age = s.time - this.hiveT0;
      const grow = 1 - Math.pow(1 - Math.min(1, Math.max(0, (age - 0.55) / 1.7)), 3);
      const o = u.uOrigin.value;
      u.uPatch.value.set(o.x, o.z, lerp(A + 0.02, PATCH, grow));
      u.uGrow.value = age < 0.55 ? 0 : 1 - grow;
      u.uSolid.value = smooth(2.2, 5.5, cellPx) * smooth(0.15, 0.6, age);
      // 針金の見通し。引くほど深く、低く構えるほど上の階も見える
      const low = 1 - smooth(0.35, 1.0, s.pitch);
      const near = smooth(50, 190, cellPx);
      u.uWire.value.set(Math.min(75, Math.max(13, unit * 0.30)), lerp(1, Math.max(2.2, Math.min(14, unit * lerp(0.05, 0.16, low))), near), Math.min(260, Math.max(26, unit * 1.05)), lerp(0.85, 0.5, smooth(2.0, 2.9, lw)));
      u.uLinePx.value = 1.15 * pr;
      u.uLampA.value = smooth(9, 24, cellPx);
      u.uTen.value = mod(floorIdx, 10);
      u.uDrawR.value = age > 5 ? 1e5 : 4 + Math.pow(Math.max(0, age), 2.2) * unit * 0.55;
      u.uPxAng.value = pxAng;
      u.uTime.value = s.time % 1000;
      u.uScan.value = smooth(-1.6, 0.4, s.Z);
      u.uSteps.value = this.prScale < 0.8 ? 120 : 200;
      u.uCells.value = this.prScale < 0.8 ? 44 : 64;
      u.uHiQ.value = this.prScale < 0.75 ? 0 : 1;
      this.hive.pass.render(this.renderer, this.res.x, this.res.y, hiveA);
      this.prevCam = { vp, T: { ...T }, unit };
      // 階の目盛り: 実体の、画面でいちばん右の角を通る縦の線
      const fa = band(cellPx, 90, 170, 900, 1500) * smooth(1.2, 2.4, age) * (1 - smooth(1.15, 1.35, s.pitch));
      if (fa > 0.01) {
        const R = u.uPatch.value.z / Math.cos(Math.PI / 6), base = floorIdx * H - T.y;
        let best = { x: -1e9, a: 0 };
        for (let i = 0; i < 6; i++) {
          const a = ((i + 0.5) * Math.PI) / 3, q = this.project(Math.cos(a) * R * inv, base * inv, Math.sin(a) * R * inv, W, Hh);
          if (!q.behind && q.x > best.x) best = { x: q.x, a };
        }
        const pts: NonNullable<Label['pts']> = [];
        for (let k = 4; k >= -16; k--) {
          const q = this.project(Math.cos(best.a) * R * inv, (base + k * H) * inv, Math.sin(best.a) * R * inv, W, Hh);
          if (!q.behind) pts.push({ x: q.x, y: q.y, k });
        }
        this.labels.push({ x: best.x, y: 0, kind: 'floors', a: fa, text: '', pts });
      }
    } else { this.hive.pass.skip(); this.prevCam = null; }
  }

  /** 光の格子 */
  private drawLights(s: FrameState, f: Frame) {
    const { pr, inv, logUnit, cellPx, floorIdx, hiveA, kappa, flatA, ballR, beyondT, logUnitR, off } = f;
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
      // 断面模型が見えている縮尺では、室ごとの光は控えめに
      if (kt < 0.5) a *= 1 - 0.92 * hiveA; else a *= 1 - 0.85 * smooth(14, 60, cellPx);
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
    const { W, Hh, pr, minWH, cellPx, kappa, flatA, ballR, beyondT, logUnitR, off } = f;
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
      a *= 1 - smooth(40, 110, cellPx);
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
      const a = band(focus.px, 70, 160, minWH * 0.45, minWH * 0.75) * flatA * (1 - smooth(40, 110, cellPx));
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

  /** Ⅶ 全体 */
  private drawWeave(s: FrameState, f: Frame) {
    const { W, Hh, pr, unitPx, pxAng, xl, vp, G, hyperA, ballR } = f;
    // いま見えている全体が一粒の光に縮み、その粒をつなぐ、もっと大きな全体が現れる（nest.ts・weave.ts）
    const ok7 = xl > 2.4 && this.weave.pass.prepare(this.renderer);
    if (ok7 && G > 0.002) {
      const o = Math.min(WHOLES, Math.floor(G) + 1), end = smooth(WHOLES - 0.1, WHOLES, G);
      const make = (n: number): Whole => {
        const d = G - n, q = n < 1 ? { L: [0, 0, 0, 1] as Quat, R: [0, 0, 0, 1] as Quat } : s.rots[n - 1].eased(d > 0 ? 1 : wholeness(G, n));
        return { id: n, M: mat4d(q.L, q.R, new THREE.Matrix4()), ctr: new THREE.Vector3(), scale: S0 * Math.pow(10, -SHRINK * d), chi: CHI, soft: 0.5, far: 2.2, gain: 1, ctrBead: 1 };
      };
      const out = make(o), inn = make(o - 1);
      // 粒と糸が画面いっぱいに重なる途中は、まぶしくなりすぎないように光を絞る
      out.gain = smooth(0.02, 0.3, G - (o - 1)) * (1 - 0.34 * band(Math.log10(out.scale / S0), 0.06, 0.3, 0.9, 1.5));
      out.ctrBead = smooth(0.62, 0.9, G - (o - 1));
      if (o === WHOLES) { out.chi = lerp(CHI, 3.02, end); out.soft = lerp(0.5, 0.35, end); out.scale *= lerp(1, 1.12, end); }
      // 一粒の位置（外側の全体を回すと、粒も一緒に動く）
      const e = out.M.elements, w0 = 1 + e[15], c0 = 1 / Math.max(1e-3, w0);
      inn.ctr.set(e[12] * c0, e[13] * c0, e[14] * c0).multiplyScalar(out.scale);
      inn.scale *= 2 * c0;
      inn.gain = o === 1 ? 0 : 1 - smooth(0.74, 0.95, G - (o - 1));
      this.weave.render(this.renderer, this.camera, vp, [out, inn], { w: this.res.x, h: this.res.y, unitPx, dpr: pr, pxAng: pxAng, time: s.time % 1000, fast: this.prScale < 0.8 });

      // 注記: 縮んでいく「さっきまでの全体」と、全体の中のあなたの室
      const d = G - (o - 1), ip = this.project(inn.ctr.x, inn.ctr.y, inn.ctr.z, W, Hh);
      const rad = (o === 1 ? ballR : Math.tan(CHI / 2) * inn.scale) * unitPx / Math.max(0.05, this.camera.position.distanceTo(inn.ctr));
      this.labels.push({ x: ip.x, y: ip.y, kind: 'whole', r: rad, behind: ip.behind, a: band(d, 0.10, 0.2, 0.62, 0.8),
        text: t(o === 1 ? 'map.whole1' : o === 2 ? 'map.whole2' : 'map.whole3'), sub: t(o === 1 ? 'map.becoming1' : 'map.becoming2') });
      const n = nearestWhole(G), me = n === o ? out : inn, mw = this.whole * hyperA;
      if (mw > 0.01) {
        const m = me.M.elements, k = 1 / Math.max(1e-3, 1 + m[15]), chi = Math.acos(Math.min(1, Math.max(-1, m[15])));
        const pp = this.project(m[12] * k * me.scale + me.ctr.x, m[13] * k * me.scale + me.ctr.y, m[14] * k * me.scale + me.ctr.z, W, Hh);
        this.labels.push({ x: pp.x, y: pp.y, kind: 'room4', a: mw * smooth(0, 0.2, me.chi - chi), text: t('map.yourRoom'), behind: pp.behind });
      }
    } else this.weave.skip();
  }

  /** 現在地 */
  private drawHere(s: FrameState, f: Frame) {
    const { W, Hh, inv, unitPx, cellPx, finite, pv, kappa, hyperA } = f;
    const pl = s.player;
    const ok = finite && kappa < 0.99;
    this.markers.update(pv, cellPx, unitPx, inv, pl.yaw, s.time, ok, 1 - hyperA);
    const p = this.project(pv.x, pv.y, pv.z, W, Hh);
    this.labels.push({ x: p.x, y: p.y, kind: 'player', a: 1 - smooth(0.0, 0.6, kappa), text: cellPx > 3 ? '' : t('map.youAreHere') });
  }

  /** 見つけた本 */
  private drawTarget(s: FrameState, f: Frame) {
    const { W, Hh, logUnit, pv, hyperA } = f;
    const mk = this.markers;
    mk.tBeacon.visible = mk.tMark.visible = false;
    if (s.target) {
      const tg = s.target;
      const fin = (l: number, sg: number) => (sg === 0 || !Number.isFinite(l) ? -Infinity : l);
      const lx = fin(tg.lx, tg.sx), ly = fin(tg.ly, tg.sy), lz = fin(tg.lz, tg.sz);
      const lm = Math.max(lx, ly, lz);
      let tv: THREE.Vector3, far = false;
      if (!Number.isFinite(lm)) tv = pv.clone();
      else {
        const dir = new THREE.Vector3(tg.sx * Math.pow(10, lx - lm), tg.sy * Math.pow(10, ly - lm), tg.sz * Math.pow(10, lz - lm));
        const dl = lm - logUnit;
        far = dl > 2.5;
        tv = pv.clone().add(dir.multiplyScalar(Math.pow(10, Math.min(2.5, dl))));
      }
      if (!far && hyperA < 0.5) {
        mk.tBeacon.visible = mk.tMark.visible = true;
        mk.tBeacon.position.copy(tv); mk.tBeacon.scale.set(1, 0.32, 1);
        mk.tMark.position.copy(tv); mk.tMark.scale.setScalar(0.035 * (1 + 0.15 * Math.sin(s.time * 4)));
      }
      const p = this.project(tv.x, tv.y, tv.z, W, Hh);
      this.labels.push({ x: p.x, y: p.y, kind: 'target', a: far || hyperA > 0.5 ? 0 : 1, text: t('map.found'), behind: p.behind });
    }
  }
}
