import { clamp, lerp, smooth } from '../util/math';
import { LOG_LIB_X, UNIVERSE_LOG } from './scale';

// 立体マップの縮尺。「log10(1px あたりのメートル) = Z」をさらに対数にした U = log10(Z + 4) で持つ。
// ホイールは目標値 targetU を動かし、U はそこへ指数的に滑らかに近づく。

const ZMIN = Math.log10(0.006);
/** ホイール 1 目盛りぶんの動き */
const NOTCH = 0.036;
/** 全体の手前で、1 目盛りごとに残りの桁が何倍になるか。それを使うのは、残りがこの桁数を切ってから */
const STEP = 2.8, NEAR = 30;

export class Zoom {
  /** 画面の大きさ（CSS px） */
  W = 0; H = 0;
  U = 0;
  targetU = 0;
  /** ゆっくり引いていく（寄っていく）先 */
  goalU: number | null = null;
  /** 自動でゆっくり後退しているか */
  retreat = false;
  onRetreat?: (on: boolean) => void;
  /** 描画用の縮尺のずれ（格子は自己相似なので、整数ぶんずれても見た目は同じ） */
  off = 0;
  /** 縮尺の変わる速さ（桁/秒）、そのうち像に見せている速さ、見せきれない度合い（0..1） */
  vel = 0; shown = 0; warp = 0;
  private lastZ: number | null = null;

  /** はじめの縮尺。塔の頂上の段と、その下に広がる段が画面に収まる */
  get homeU() { return this.uForZ(Math.log10(Math.max(34 / Math.max(300, this.H), 46 / Math.max(300, this.W)))); }
  get Umin() { return Math.log10(ZMIN + 4); }
  /** いちばん引いたところ。図書館の全体が、余白を残して収まる */
  get Zmax() { return LOG_LIB_X - Math.log10(Math.max(190, this.W < 700 ? this.W * 0.62 : Math.min(this.W * 0.9, this.H * 1.6) * 0.46)); }
  get Umax() { return Math.log10(this.Zmax + 4); }
  get Z() { return Math.pow(10, Math.min(this.U, this.Umax)) - 4; }
  /** 全体が収まるまでの、残りの桁数 */
  get left() { return Math.max(0, this.Zmax - this.Z); }
  /** 画面の幅（log10 m） */
  get logW() { return this.Z + Math.log10(this.W); }
  clampU(u: number) { return Math.min(this.Umax, Math.max(this.Umin, u)); }
  uForZ(z: number) { return Math.log10(Math.max(ZMIN, z) + 4); }
  /** 画面の幅 logW になる U */
  uForW(logW: number) { return this.uForZ(logW - Math.log10(this.W)); }

  setRetreat(on: boolean) {
    if (this.retreat === on) return;
    this.retreat = on;
    this.goalU = null;
    this.onRetreat?.(on);
  }
  /** 人の手で動かす */
  by(du: number) {
    this.setRetreat(false); this.goalU = null;
    const u = this.clampU(this.targetU + du * this.gain(this.targetU));
    // 全体のすぐ手前では 1 目盛りが何万桁にもなるので、残りの桁数のほうを何倍かずつ変える
    const left = this.Zmax - this.zOf(this.targetU), k = Math.pow(STEP, -du / NOTCH), next = Math.max(0, (left + 0.11) * k - 0.11);
    this.targetU = left < NEAR || (du < 0 && next < NEAR) ? this.clampU(Math.max(this.uForZ(this.Zmax - next), du < 0 ? u : 0)) : u;
  }
  /** 縮尺 z が見えるところまで、ゆっくり動かす */
  goTo(z: number) { this.goalU = Math.min(this.Umax, Math.max(this.Umin, this.uForZ(z))); }
  /** 描くのを休んだあと。次のフレームを、速い移動と取り違えないように */
  rest() { this.lastZ = null; }

  private zOf(u: number) { return Math.pow(10, Math.min(u, this.Umax)) - 4; }
  /** 観測可能な宇宙を越えたら、ズームを速くする（そこから先は 60 万桁ある） */
  private gain(u: number, top = 6) {
    const t = clamp((u - Math.log10(UNIVERSE_LOG + 4) + 0.02) / 0.3);
    return 1 + (top - 1) * t * t * (3 - 2 * t);
  }

  update(dt: number) {
    if (this.goalU !== null) {
      const d = this.goalU - this.targetU;
      this.targetU = this.clampU(this.targetU + Math.sign(d) * Math.min(Math.abs(d), Math.max(0.006, Math.abs(d) * 0.9) * dt));
      if (Math.abs(this.goalU - this.targetU) < 1e-5) { this.targetU = this.goalU; this.goalU = null; }
    }
    if (this.retreat) {
      // 宇宙の外では、章を読めるくらいの速さに抑える
      this.targetU = this.clampU(this.targetU + dt * 0.08 * this.gain(this.targetU, 3.2));
      if (this.targetU >= this.Umax - 1e-9) this.setRetreat(false);
    }
    this.targetU = this.clampU(this.targetU);
    // 目標へ指数的に近づく（ホイールの段差をならす）。空間が曲がって全体が見えてくる最後の数桁は、見届けられる速さで
    const near = this.targetU > this.U ? 1 - smooth(0.6, 2.4, Math.log10(1 + this.left)) : 0;
    this.U += (this.targetU - this.U) * (1 - Math.exp(-dt * lerp(5.5, 1.15, near)));
    // U の 1e-7 は、いちばん奥では 0.1 桁を超える。像が跳ばない細かさで止める
    if (Math.abs(this.targetU - this.U) < 1e-10) this.U = this.targetU;

    // 真の縮尺の変化と、格子に見せる変化（速すぎる分は整数ぶんの「ずれ」に逃がす）
    const Z = this.Z;
    const dZ = this.lastZ === null ? 0 : Z - this.lastZ;
    this.lastZ = Z;
    // 速さは頭打ちにせず、対数で増やす。毎秒 10 万桁でも、毎秒千桁より速く見えるように
    const h = Math.max(dt, 1e-4), r = Math.abs(dZ) / h, cap = Z < UNIVERSE_LOG + 4 ? 14 : 3;
    const seen = r <= cap ? r : cap + 1.9 * Math.log10(r / cap);
    const shown = Math.sign(dZ) * seen * h;
    this.off += shown - dZ;
    this.off += (Math.round(this.off) - this.off) * (1 - Math.exp(-dt * 1.6));
    if (Math.abs(this.off) > 1e12) this.off = Math.round(this.off) % 1e6;
    const ease = 1 - Math.exp(-dt * 9);
    this.vel += (dZ / h - this.vel) * (Math.abs(dZ / h) > Math.abs(this.vel) ? 1 : ease);
    this.shown += (Math.sign(dZ) * seen - this.shown) * ease;
    const w = Math.min(1, Math.log10(1 + (r - Math.min(r, cap)) / 3) / 4.3);
    this.warp += (w - this.warp) * (1 - Math.exp(-dt * (w > this.warp ? 6 : 2.5)));
  }
}
