import * as THREE from 'three';
import { EffectComposer, RenderPass, EffectPass, BloomEffect, ToneMappingEffect, ToneMappingMode, TiltShiftEffect, KernelSize } from 'postprocessing';
import { P, D, H } from '../world/layout';
import { LOG_LIB_X, LOG_LIB_Y, LOG_LIB_Z, LOG_SIDE, UNIVERSE_LOG, sci } from './scale';
import { HiveLayer } from './layers/hive';
import { LightsLayer } from './layers/lights';
import { GridLayer } from './layers/grid';
import { CosmosLayer } from './layers/cosmos';
import { HyperLayer } from './layers/hyper';
import { Markers } from './layers/markers';
import { warpJs } from './layers/warp';
import { GradeEffect } from './grade';

// 立体マップの描画。層（layers/）を縮尺に応じて重ね、つなぐ。
// 図書館の大きさは 10^611,366 m に達するので、座標は「カメラまでの距離 = 1」の単位（view unit）に毎フレーム換算し、
// CPU 側の倍精度で現在地との差をとってから GPU に渡す。
//
//  Ⅰ 閲覧室 / Ⅱ 回廊   … hive（レイマーチングの断面模型）
//  Ⅱ〜Ⅴ              … lights（光の格子）と grid（区画の格子）
//  Ⅲ・Ⅳ               … cosmos（知っている宇宙のホログラム）
//  Ⅵ 数の深淵          … grid と lights が warp() で球の中へ曲がっていく
//  Ⅶ 全体              … hyper（双曲空間の立方体ハニカム）

export const FOV = 38;
const TAN = Math.tan((FOV / 2) * Math.PI / 180);
const LOG_P = Math.log10(P);
export const BALL_R = 0.265;

export interface FrameState {
  Z: number;          // log10(1px あたりの m)（真の値）
  Zr: number;         // 格子の描画に使う値（真の値から整数ぶんずれてよい）
  yaw: number; pitch: number;
  T: { x: number; y: number; z: number };   // 注視点（m）
  player: { x: number; y: number; z: number; yaw: number; r: number; q: number; floor: number };
  target: { sx: number; lx: number; sy: number; ly: number; sz: number; lz: number } | null;
  W: number; H: number; dpr: number; time: number; dt: number;
  openAge: number;    // マップを開いてからの秒数（開く演出用）
}

export interface Label {
  x: number; y: number; text: string; sub?: string; a: number;
  kind: 'land' | 'block' | 'player' | 'target' | 'universe';
  r?: number; behind?: boolean;
}

const smooth = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const band = (x: number, a0: number, a1: number, b0: number, b1: number) => smooth(a0, a1, x) * (1 - smooth(b0, b1, x));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

export class Map3D {
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(FOV, 1, 0.002, 400);
  private composer: EffectComposer;
  private bloom: BloomEffect;
  private tilt: TiltShiftEffect;
  private grade: GradeEffect;
  labels: Label[] = [];
  logUnit = 0;
  /** 第Ⅵ層の曲がり（0..1）と、第Ⅶ層の現れ方（0..1） */
  kappa = 0; hyperA = 0;

  hive = new HiveLayer();
  lights = new LightsLayer();
  grid = new GridLayer();
  cosmos = new CosmosLayer();
  hyper = new HyperLayer();
  markers = new Markers();

  private res = new THREE.Vector2(1, 1);
  private baseDpr = 1; private prScale = 1; private ftEma = 1 / 60; private prT = 0;
  private W = 1; private Hh = 1;
  private lastZr: number | null = null;
  private flowV = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', stencil: false, depth: false });
    this.renderer.setClearColor(0x000000, 1);
    this.scene.background = new THREE.Color(0, 0, 0);
    this.composer = new EffectComposer(this.renderer, { frameBufferType: THREE.HalfFloatType, multisampling: 0 });
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new BloomEffect({ intensity: 0.9, luminanceThreshold: 0.55, luminanceSmoothing: 0.3, mipmapBlur: true, radius: 0.72 });
    this.tilt = new TiltShiftEffect({ focusArea: 0.62, feather: 0.3, kernelSize: KernelSize.MEDIUM });
    const tone = new ToneMappingEffect({ mode: ToneMappingMode.ACES_FILMIC });
    this.composer.addPass(new EffectPass(this.camera, this.bloom, this.tilt, tone));
    this.grade = new GradeEffect();
    this.composer.addPass(new EffectPass(this.camera, this.grade));

    this.scene.add(this.hive.mesh);
    for (const p of this.lights.levels) this.scene.add(p);
    for (const g of this.grid.levels) this.scene.add(g.mesh);
    this.scene.add(this.grid.box.mesh);
    this.scene.add(this.cosmos.group);
    this.scene.add(this.hyper.group);
    this.scene.add(this.markers.group);
    this.hive.mesh.renderOrder = -100;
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
  /** フレーム時間を見て、描画解像度を自動で上下させる */
  private adapt(dt: number, time: number) {
    if (dt <= 0 || dt > 0.25) return;
    this.ftEma += (dt - this.ftEma) * 0.08;
    if (time - this.prT < 1.2) return;
    if (this.ftEma > 1 / 42 && this.prScale > 0.5) { this.prScale = Math.max(0.5, this.prScale * 0.85); this.prT = time; this.applySize(); }
    else if (this.ftEma < 1 / 57 && this.prScale < 1) { this.prScale = Math.min(1, this.prScale * 1.08); this.prT = time; this.applySize(); }
  }

  /** view 座標 → 画面（CSS px） */
  private tmp = new THREE.Vector3();
  project(x: number, y: number, z: number, W: number, Hh: number) {
    const v = this.tmp.set(x, y, z).project(this.camera);
    return { x: (v.x * 0.5 + 0.5) * W, y: (-v.y * 0.5 + 0.5) * Hh, behind: v.z > 1 };
  }

  render(s: FrameState) {
    const { W, H: Hh } = s;
    this.adapt(s.dt, s.time);
    const pxPerUnitLog = Math.log10(Hh / (2 * TAN));
    const logUnit = s.Z + pxPerUnitLog;
    this.logUnit = logUnit;
    const unit = Math.pow(10, logUnit);            // m / view unit（巨大な縮尺では Infinity になりうるが、その帯では使わない）
    const inv = 1 / unit;
    const unitPx = Math.pow(10, pxPerUnitLog);
    const lw = s.Z + Math.log10(W);                // 画面の幅（log10 m）
    const xl = Math.log10(Math.max(lw, 1));        // 指数の桁（第Ⅴ層より先の進み具合）
    const minWH = Math.min(W, Hh);
    const labels: Label[] = [];
    this.labels = labels;
    const pr = this.renderer.getPixelRatio();

    // カメラ
    const cp = Math.cos(s.pitch);
    this.camera.position.set(Math.sin(s.yaw) * cp, Math.sin(s.pitch), Math.cos(s.yaw) * cp);
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(0, 0, 0);
    this.camera.updateMatrixWorld();

    const cellPx = Math.pow(10, LOG_P - s.Z);
    const T = s.T, pl = s.player;
    const finite = unit < 1e300;
    const pv = finite ? new THREE.Vector3((pl.x - T.x) * inv, (pl.y - T.y) * inv, (pl.z - T.z) * inv) : new THREE.Vector3();
    const floorIdx = Math.floor((pl.y + 0.2) / H);
    const cutM = floorIdx * H + 1.8 - T.y;          // 切断面の高さ（T からの m）

    // 層の重み
    const hiveA = smooth(0.9, 3.5, cellPx);
    const kappa = smooth(1.9, 3.62, xl);            // 空間の曲がり: 画面の幅 10^80 m あたりから 10^4000 m で完全に
    const hyperA = smooth(3.3, 4.25, xl);
    const flatA = 1 - smooth(3.6, 4.35, xl);
    this.kappa = kappa; this.hyperA = hyperA;
    const cosmicT = smooth(4.5, 8, lw);              // 背景を宇宙の色へ
    const beyondT = smooth(26.5, 30, lw);

    // 背景
    {
      const warm = new THREE.Color(0.0045, 0.0038, 0.003), space = new THREE.Color(0.0016, 0.0022, 0.0045);
      const abyss = new THREE.Color(0.0035, 0.0016, 0.0058), whole = new THREE.Color(0.0022, 0.0016, 0.0011);
      const c = warm.clone().lerp(space, cosmicT).lerp(new THREE.Color(0.001, 0.001, 0.0016), beyondT).lerp(abyss, kappa * (1 - hyperA)).lerp(whole, hyperA);
      (this.scene.background as THREE.Color).copy(c);
    }

    // ── Ⅰ・Ⅱ 断面模型 ──
    {
      const u = this.hive.mat.uniforms;
      this.hive.mesh.visible = hiveA > 0.004 && finite;
      if (this.hive.mesh.visible) {
        const br = Math.round(T.x / P), bq = Math.round(T.z / D);
        u.uInvProj.value.copy(this.camera.projectionMatrixInverse);
        u.uCamWorld.value.copy(this.camera.matrixWorld);
        u.uCamPos.value.copy(this.camera.position);
        u.uUnit.value = unit;
        u.uOrigin.value.set(T.x - br * P, T.y - floorIdx * H, T.z - bq * D);
        // 開いた瞬間、切断面が上から降りてくる
        const rv = 1 - smooth(0, 1.4, s.openAge);
        u.uCut.value = 1.8 + rv * rv * 9;
        u.uReveal.value = rv;
        u.uSeed.value.set(((br % 997) + 997) % 997, ((floorIdx % 997) + 997) % 997, ((bq % 997) + 997) % 997);
        u.uPlayer.value.set(pl.x - br * P, pl.y - floorIdx * H, pl.z - bq * D);
        u.uPlayerRoom.value.set(pl.r - br, pl.q - bq);
        u.uPxAng.value = 2 * TAN / Hh;
        u.uTime.value = s.time;
        u.uFade.value = hiveA;
        u.uScan.value = smooth(-1.6, 0.4, s.Z);
        u.uSteps.value = this.prScale < 0.8 ? 90 : 150;
      }
    }

    // ── 光の格子 ──
    // 描画用の縮尺 Zr で「1 区画の間隔が 5px 以上」になる最も細かい桁から 4 段
    const off = s.Zr - s.Z;
    const logUnitR = s.Zr + pxPerUnitLog;
    const fracOf = (v: number, pitch: number, ki: number) => {
      if (ki > 14) return [0, 0];
      const t = v / (pitch * Math.pow(10, ki));
      const b = Math.round(t);
      return [t - b, b];
    };
    const tint = new THREE.Vector3(1, 1, 1).lerp(new THREE.Vector3(1.05, 0.98, 0.92), beyondT).lerp(new THREE.Vector3(0.95, 0.85, 1.25), kappa);
    {
      const kr0 = Math.ceil(s.Zr - LOG_P + Math.log10(5));
      for (let l = 0; l < 4; l++) {
        const kr = kr0 + l;
        const pts = this.lights.levels[l];
        const u = (pts.material as THREE.ShaderMaterial).uniforms;
        const kt = kr - off;
        const spacingPx = Math.pow(10, kr + LOG_P - s.Zr);
        let a = smooth(4, 16, spacingPx) * smooth(-0.6, -0.05, kt);
        // 断面模型が見えている縮尺では、室ごとの光は控えめに
        if (kt < 0.5) a *= 1 - 0.92 * hiveA;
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
        u.uK.value = kappa; u.uR.value = BALL_R;
        u.uTint.value.copy(tint);
        u.uTime.value = s.time;
        const libH = (x: number) => Math.min(1e6, Math.pow(10, Math.min(8, x - logUnit)) / 2);
        u.uBox.value.set(libH(LOG_LIB_X), libH(LOG_LIB_Y), libH(LOG_LIB_Z));
      }
    }

    // ── 区画の格子 ──
    {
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
        a *= 1 - smooth(0.15, 0.7, hiveA);
        g.mesh.visible = a > 0.004;
        if (!g.mesh.visible) continue;
        const sc = Math.pow(10, kr - logUnitR);
        const u = g.mat.uniforms;
        u.uStep.value.set(P * sc, H * sc, D * sc);
        const ki = Math.round(kt);
        const [fx] = fracOf(T.x, P, ki), [fy] = fracOf(T.y - 1.5, H, ki), [fz] = fracOf(T.z, D, ki);
        u.uFrac.value.set(fx, fy, fz);
        u.uAlpha.value = a;
        u.uK.value = kappa; u.uR.value = BALL_R;
        u.uFadeR.value = lerp(Math.min(5, Math.max(1.3, minWH * 0.8 / sPx)), 5.0, kappa);
        u.uColor.value.setRGB(1.0, 0.74, 0.45).lerp(new THREE.Color(1.0, 0.92, 0.8), beyondT).lerp(new THREE.Color(0.86, 0.78, 1.0), kappa);
        g.set(this.res, pr);
        if (ki >= 1 && sPx > 70 && sPx < minWH * 0.75) focus = { kt, step: u.uStep.value.clone(), center: new THREE.Vector3(-fx, -fy, -fz).multiply(u.uStep.value), px: sPx };
      }
      // いま現在地を含む区画の箱と、その注記
      const bx = this.grid.box;
      bx.mesh.visible = false;
      if (focus && flatA > 0.01) {
        const a = band(focus.px, 70, 160, minWH * 0.45, minWH * 0.75) * flatA * (1 - smooth(0.15, 0.7, hiveA));
        if (a > 0.01) {
          bx.mesh.visible = true;
          const u = bx.mat.uniforms;
          u.uStep.value.copy(focus.step); u.uCenter.value.copy(focus.center);
          u.uK.value = kappa; u.uR.value = BALL_R; u.uAlpha.value = a * 0.6;
          bx.set(this.res, pr);
          const k = Math.round(focus.kt);
          const c = focus.center, st = focus.step;
          const wp = warpJs(c.x - st.x / 2, c.y + st.y / 2, c.z + st.z / 2, kappa, BALL_R);
          const corner = this.project(wp[0], wp[1], wp[2], W, Hh);
          const near = 1 - Math.abs(focus.kt - k) * 5;
          if (!corner.behind && near > 0) {
            labels.push({ x: corner.x, y: corner.y, kind: 'block', a: a * near,
              text: `${k < 6 ? Math.pow(10, k).toLocaleString('en-US') : '10' + supNum(k)} 室 四方`,
              sub: `閲覧室 ${sci(3 * k, 0).replace('1 × ', '')}　·　本 ${sci(3 * k + Math.log10(640), 1)} 冊` });
          }
        }
      }
    }

    // ── Ⅲ・Ⅳ 知っている宇宙 ──
    {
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
        labels.push({ x: top.x, y: top.y, kind: 'land', a, text: l.name, sub: rooms > 0.5 ? `この中に閲覧室 ${sci(rooms, 1)} 室` : undefined });
      }
      // 宇宙が点になったあとも、その位置を示しつづける
      const uPx = UNIVERSE_LOG - s.Z;
      const a = smooth(Math.log10(30), Math.log10(6), uPx) * (1 - smooth(0.2, 0.6, kappa));
      if (a > 0.01) {
        const p = this.project(pv.x, pv.y, pv.z, W, Hh);
        labels.push({ x: p.x, y: p.y, kind: 'universe', a, text: '観測可能な宇宙',
          sub: uPx > 0 ? `画面の上で ${Math.pow(10, uPx).toFixed(1)} 画素` : `画面の上で 1 画素の 10${supNum(Math.floor(uPx))}`,
          r: Math.max(0, Math.pow(10, uPx) / 2) });
      }
    }

    // ── Ⅶ 全体 ──
    {
      const dZr = this.lastZr === null ? 0 : s.Zr - this.lastZr;
      this.lastZr = s.Zr;
      const v = s.dt > 0 ? Math.max(-3, Math.min(3, dZr / s.dt)) : 0;
      this.flowV += (v - this.flowV) * Math.min(1, s.dt * 3);
      this.hyper.update({ alpha: hyperA, R: BALL_R, dt: s.dt, flowSpeed: 0.07 + this.flowV * 0.22, time: s.time, res: this.res, dpr: pr, glyph: smooth(3.8, 4.6, xl) * 0.9 + 0.1 });
    }

    // ── 現在地 ──
    {
      const ok = finite && hyperA < 0.99;
      this.markers.update(pv, cellPx, unitPx, inv, pl.yaw, s.time, ok, 1 - hyperA);
      const p = this.project(pv.x, pv.y, pv.z, W, Hh);
      labels.push({ x: p.x, y: p.y, kind: 'player', a: 1 - smooth(0.0, 0.6, kappa), text: cellPx > 3 ? '' : 'あなたはここにいる' });
    }

    // ── 見つけた本 ──
    const mk = this.markers;
    mk.tBeacon.visible = mk.tMark.visible = false;
    if (s.target) {
      const t = s.target;
      const fin = (l: number, sg: number) => (sg === 0 || !Number.isFinite(l) ? -Infinity : l);
      const lx = fin(t.lx, t.sx), ly = fin(t.ly, t.sy), lz = fin(t.lz, t.sz);
      const lm = Math.max(lx, ly, lz);
      let tv: THREE.Vector3, far = false;
      if (!Number.isFinite(lm)) tv = pv.clone();
      else {
        const dir = new THREE.Vector3(t.sx * Math.pow(10, lx - lm), t.sy * Math.pow(10, ly - lm), t.sz * Math.pow(10, lz - lm));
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
      labels.push({ x: p.x, y: p.y, kind: 'target', a: far || hyperA > 0.5 ? 0 : 1, text: '見つけた本', behind: p.behind });
    }

    // ── 仕上げ ──
    this.bloom.intensity = lerp(0.5, 1.2, 1 - hiveA) * lerp(1, 1.15, hyperA);
    this.tilt.blendMode.opacity.value = smooth(14, 60, cellPx) * 0.55;
    this.grade.set(lerp(0.0005, 0.0045, Math.max(kappa * (1 - hyperA * 0.4), 0)), 0.03, 0.62, s.time % 10);

    this.composer.render(s.dt);
  }
}

const SUP = '⁰¹²³⁴⁵⁶⁷⁸⁹';
export function supNum(n: number) { return (n < 0 ? '⁻' : '') + Math.abs(n).toLocaleString('en-US').replace(/\d/g, (d) => SUP[+d]); }
