// 第Ⅶ層の「四次元の回転」。S³ の点（単位四元数）に、左から四元数 L を掛ける。
//
// 三次元の回転とは二つの点で違う。
//  ・動かない点がない。軸のまわりに回るのと同時に、全体が軸に沿って流れ、無限遠をくぐって反対側から湧き出してくる。
//  ・360° 回しても元に戻らない。L は −1 になり、すべてのものが自分のちょうど反対側へ移る。720° で、ようやく戻る。

export type Quat = [number, number, number, number];   // x, y, z, w

export const qmul = (a: Quat, b: Quat): Quat => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
];
const norm = (q: Quat): Quat => { const n = Math.hypot(...q) || 1; return [q[0] / n, q[1] / n, q[2] / n, q[3] / n]; };
/** 回転ベクトル（rad）から */
const fromVec = (x: number, y: number, z: number): Quat => {
  const a = Math.hypot(x, y, z);
  if (a < 1e-9) return [0, 0, 0, 1];
  const s = Math.sin(a / 2) / a;
  return [x * s, y * s, z * s, Math.cos(a / 2)];
};

export class Rot4 {
  L: Quat = [0, 0, 0, 1];
  private v = [0, 0, 0];          // 角速度（rad/s）
  private rise = 0;
  /** 二周目にいるか。角度の表示（0〜720°）に使う */
  private second = false;
  /** 一周・二周を越えた回数と、最後に越えた時刻 */
  crossed: { half: boolean; t: number } | null = null;
  touched = false;

  reset() { this.L = [0, 0, 0, 1]; this.v = [0, 0, 0]; this.second = false; this.crossed = null; this.touched = false; this.rise = 0; }

  /** 画面上のドラッグ（px）を、カメラの右・上の軸まわりの四次元の回転にする */
  drag(dx: number, dy: number, right: number[], up: number[], dt: number) {
    const k = 0.0052, w = [0, 1, 2].map((i) => (up[i] * dx + right[i] * dy) * k);
    this.apply(w);
    const f = 1 / Math.max(dt, 1 / 120);
    for (let i = 0; i < 3; i++) this.v[i] += (w[i] * f - this.v[i]) * 0.35;
    const m = Math.hypot(this.v[0], this.v[1], this.v[2]);
    if (m > 1.8) for (let i = 0; i < 3; i++) this.v[i] *= 1.8 / m;   // 投げても、70° ほどで止まる
    this.touched = true;
  }
  hold() { this.v = [0, 0, 0]; }
  private apply(w: number[]) { this.L = norm(qmul(fromVec(w[0], w[1], w[2]), this.L)); }

  /** idle: 触られていない強さ（0..1）。放っておくと、ゆっくり回りつづける */
  update(dt: number, dragging: boolean, idle: number, time: number, up: number[], right: number[]) {
    if (!dragging) {
      this.apply(this.v.map((x) => x * dt));
      const k = Math.exp(-dt * 1.45);
      for (let i = 0; i < 3; i++) this.v[i] *= k;
      const a = 0.13 * idle * dt, c = Math.cos(time * 0.07), s = Math.sin(time * 0.07);
      if (idle > 0) this.apply([0, 1, 2].map((i) => (up[i] * c + right[i] * s) * a));
    }
    // 右から掛ける回転は、糸に沿った流れになる。どの粒も、ゆっくり昇りつづけて元の所へ戻る
    this.rise = (this.rise + dt * 0.02) % (Math.PI * 2);
    const w = this.L[3];
    if (!this.second && w < -0.985) { this.second = true; this.crossed = { half: true, t: time }; }
    else if (this.second && w > 0.985) { this.second = false; this.crossed = { half: false, t: time }; }
  }

  /** 二周ぶんの角度（0〜720°） */
  get degrees() {
    const a = (2 * Math.acos(Math.min(1, Math.max(-1, this.L[3]))) * 180) / Math.PI;
    return this.second ? 720 - a : a;
  }
  /** 効かせる強さ w（0 = 元の向き, 1 = いまの向き）での L と R */
  eased(w: number): { L: Quat; R: Quat } {
    const s = Math.hypot(this.L[0], this.L[1], this.L[2]), a = Math.atan2(s, this.L[3]) * w, k = s > 1e-9 ? Math.sin(a) / s : 0;
    const r = (this.rise > Math.PI ? this.rise - Math.PI * 2 : this.rise) * w;
    return { L: [this.L[0] * k, this.L[1] * k, this.L[2] * k, Math.cos(a)], R: [0, Math.sin(r), 0, Math.cos(r)] };
  }
}
