import { clamp } from '../util/math';
import { LOG_LIB_X, UNIVERSE_LOG } from './scale';

// 立体マップの縮尺。「log10(1px あたりのメートル) = Z」をさらに対数にした U = log10(Z + 4) で持つ。
// ホイールは目標値 targetU を動かし、U はそこへ指数的に滑らかに近づく。

const ZMIN = Math.log10(0.006);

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
  /** 縮尺の変わる速さと、速すぎて見せきれない度合い（0..1） */
  vel = 0; warp = 0;
  private lastZ: number | null = null;

  /** はじめの縮尺。切り出した実体（幅 30 m ほど）が、針金に囲まれて画面の中央に収まる */
  get homeU() { return this.uForZ(Math.log10(Math.max(34 / Math.max(300, this.H), 46 / Math.max(300, this.W)))); }
  get Umin() { return Math.log10(ZMIN + 4); }
  get Umax() { return Math.log10(LOG_LIB_X - Math.log10(Math.max(300, Math.min(this.W, this.H * 1.6) * 0.21)) + 4); }
  get Z() { return Math.pow(10, Math.min(this.U, this.Umax)) - 4; }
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
  by(du: number) { this.setRetreat(false); this.goalU = null; this.targetU = this.clampU(this.targetU + du * this.gain(this.targetU)); }
  /** 縮尺 z が見えるところまで、ゆっくり動かす */
  goTo(z: number) { this.goalU = Math.min(this.Umax, Math.max(this.Umin, this.uForZ(z))); }
  /** 描くのを休んだあと。次のフレームを、速い移動と取り違えないように */
  rest() { this.lastZ = null; }

  /** 観測可能な宇宙を越えたら、ズームを速くする（そこから先は 60 万桁ある）。入れ子の全体に入ると、一つずつ見届けられる速さに戻す */
  private gain(u: number, top = 6) {
    const uu = Math.log10(UNIVERSE_LOG + 4);
    const t = clamp((u - uu + 0.02) / 0.3), n = clamp((u - 3.4) / 0.4);
    return (1 + (top - 1) * t * t * (3 - 2 * t)) * (1 - 0.45 * n * n * (3 - 2 * n));
  }

  update(dt: number) {
    if (this.goalU !== null) {
      const d = this.goalU - this.targetU;
      this.targetU = this.clampU(this.targetU + Math.sign(d) * Math.min(Math.abs(d), Math.max(0.006, Math.abs(d) * 0.9) * dt));
      if (Math.abs(this.goalU - this.targetU) < 1e-5) this.goalU = null;
    }
    if (this.retreat) {
      // 宇宙の外では、章を読めるくらいの速さに抑える
      this.targetU = this.clampU(this.targetU + dt * 0.08 * this.gain(this.targetU, 3.2) * (1 - 0.3 * clamp((this.targetU - 3.4) / 0.4)));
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
    this.vel = dZ / Math.max(dt, 1e-4);
    const excess = Math.abs(dZ - shown) / Math.max(dt, 1e-4);
    const w = Math.min(1, Math.log10(1 + excess / 3) / 2.2);
    this.warp += (w - this.warp) * (1 - Math.exp(-dt * (w > this.warp ? 6 : 2.5)));
  }
}
