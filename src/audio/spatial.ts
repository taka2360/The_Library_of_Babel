import { P, D, H } from '../world/layout';

// 音を図書館の中の場所に置くための共通部分。
// 位置は「室の番号＋室の中の座標」で持ち、聞き手の基準の室が変わってもずれないようにする。

export interface Spot { q: number; r: number; z: number; x: number; y: number; w: number } // x, y, w = 室の中の X, Y, Z
export interface Listener {
  q: number; r: number; z: number;
  /** 耳の位置（基準の室からの座標）と向き */
  x: number; y: number; w: number; yaw: number; pitch: number;
}

export const spotAt = (l: Listener, x: number, y: number, w: number): Spot => {
  // 基準の室からの座標 → 室の番号＋室の中の座標
  const r = Math.round(x / P), q = Math.round(w / D), z = Math.floor(y / H);
  return { q: l.q + q, r: l.r + r, z: l.z + z, x: x - r * P, y: y - z * H, w: w - q * D };
};
/** 聞き手の基準の室からの座標 */
export const relative = (l: Listener, s: Spot): [number, number, number] =>
  [(s.r - l.r) * P + s.x, (s.z - l.z) * H + s.y, (s.q - l.q) * D + s.w];
export const distanceTo = (l: Listener, s: Spot) => {
  const [x, y, w] = relative(l, s);
  return Math.hypot(x - l.x, y - l.y, w - l.w);
};

/** 壁や床の向こうの音ほど、こもって小さくなる */
export function muffle(l: Listener, s: Spot): { cutoff: number; gain: number } {
  const [, y, w] = relative(l, s);
  const floors = Math.abs(Math.floor(y / H) - Math.floor((l.y - 1) / H));
  const halls = Math.abs(w - l.w) > 5 ? 1 : 0; // 隣の回廊
  const d = distanceTo(l, s);
  return { cutoff: Math.max(280, 4200 / (1 + d * 0.12) / (1 + floors * 1.4 + halls * 1.6)), gain: 1 / (1 + floors * 0.55 + halls * 0.6) };
}

const set = (p: AudioParam | undefined, v: number, t: number, tau: number) => { if (p) { if (tau > 0) p.setTargetAtTime(v, t, tau); else p.setValueAtTime(v, t); } };

export function placeListener(ctx: AudioContext, l: Listener) {
  const a = ctx.listener, t = ctx.currentTime, cp = Math.cos(l.pitch);
  const f = [-Math.sin(l.yaw) * cp, Math.sin(l.pitch), -Math.cos(l.yaw) * cp];
  if (a.positionX) {
    set(a.positionX, l.x, t, 0); set(a.positionY, l.y, t, 0); set(a.positionZ, l.w, t, 0);
    set(a.forwardX, f[0], t, 0); set(a.forwardY, f[1], t, 0); set(a.forwardZ, f[2], t, 0);
    set(a.upX, 0, t, 0); set(a.upY, 1, t, 0); set(a.upZ, 0, t, 0);
  } else { (a as any).setPosition(l.x, l.y, l.w); (a as any).setOrientation(f[0], f[1], f[2], 0, 1, 0); }
}

/** 位置のある出口。in へつないだ音が、その場所から（直接音と残響に分かれて）聞こえる */
export class Emitter {
  readonly in: GainNode;
  private lp: BiquadFilterNode;
  private pan: PannerNode;
  private send: GainNode;
  private room: GainNode;

  constructor(private ctx: AudioContext, dry: AudioNode, wet: AudioNode, private wetAmount = 0.5, ref = 1.6, rolloff = 1.1) {
    this.in = ctx.createGain();
    this.lp = ctx.createBiquadFilter(); this.lp.type = 'lowpass'; this.lp.Q.value = 0.2;
    this.room = ctx.createGain();
    this.pan = ctx.createPanner();
    this.pan.panningModel = 'HRTF'; this.pan.distanceModel = 'inverse';
    this.pan.refDistance = ref; this.pan.rolloffFactor = rolloff; this.pan.maxDistance = 200;
    this.send = ctx.createGain(); this.send.gain.value = 0;
    this.in.connect(this.lp).connect(this.room);
    this.room.connect(this.pan).connect(dry);
    this.room.connect(this.send).connect(wet);
  }
  place(l: Listener, s: Spot, smooth = 0) {
    const [x, y, w] = relative(l, s), t = this.ctx.currentTime, m = muffle(l, s), d = distanceTo(l, s);
    set(this.pan.positionX, x, t, 0); set(this.pan.positionY, y, t, 0); set(this.pan.positionZ, w, t, 0);
    set(this.lp.frequency, m.cutoff, t, smooth); set(this.room.gain, m.gain, t, smooth);
    // 残響は距離であまり減らない（石の広い空間）
    set(this.send.gain, this.wetAmount / (1 + d * 0.07), t, smooth);
  }
  disconnect() { this.in.disconnect(); this.pan.disconnect(); this.send.disconnect(); this.room.disconnect(); }
}
