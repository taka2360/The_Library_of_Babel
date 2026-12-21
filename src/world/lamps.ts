import * as THREE from 'three';
import { P, D, H, lampPositions } from './layout';
import { cellState, LAMP_MIN } from './climate';

// 周囲の室のランプの強さ・色・弱りを 3D テクスチャにまとめ、シェーダーがどの室の灯りも読めるようにする。
// 揺らぎと「翳りの波」は時刻から求める。同じ式を TypeScript 側にも置き、
// 光の散乱・目の慣れ・ランプの唸りが、見えている明るさと一致するようにする。

const NX = 32, NY = 104, NZ = 24;
const OX = 16, OY = 52, OZ = 12;
/** 1 バイトに詰めるときの上限 */
const LV_MAX = 1.3;

export const LAMP_GLSL = /* glsl */ `
uniform highp sampler3D uLampTex; // R, G = ランプ 0, 1 の強さ、B = 色、A = 弱り
uniform vec3 uWave;               // 翳りの波: 位置（基準の室からの室数）, 1/幅, 深さ
uniform float uFlicker;
uniform float uTime;
vec4 lampCell(ivec3 c) { return texelFetch(uLampTex, c + ivec3(${OX}, ${OY}, ${OZ}), 0); }
float lampLevel(vec4 t, int i, int dr) {
  float v = i == 0 ? t.r : t.g;
  float ph = (t.r * 37.0 + t.g * 91.0 + float(i) * 0.4) * 6.2831853;
  float a = t.a * uFlicker;
  if (a > 0.0) {
    // 息をするような揺れと、ときどきの深い沈み（いちばん速い成分でも毎秒 1 回未満）
    float s = 0.5 + 0.5 * sin(uTime * 0.55 + ph);
    float d = smoothstep(0.35, 0.95, sin(uTime * 1.7 + ph * 3.0) * sin(uTime * 0.41 + ph));
    v *= 1.0 - a * (0.25 * s + 0.6 * d);
  }
  if (uWave.z > 0.0) {
    float w = (float(dr) - uWave.x) * uWave.y;
    v *= 1.0 - uWave.z * exp(-w * w);
  }
  return max(v * ${LV_MAX.toFixed(2)}, ${LAMP_MIN.toFixed(4)});
}
// 0..0.8 = 琥珀 → 青白く褪せた色、1 = 真紅
vec3 lampTint(float b) {
  if (b > 0.9) return vec3(1.0, 0.36, 0.22);
  return mix(vec3(1.0, 0.74, 0.46), vec3(0.76, 0.90, 0.80), b * 1.25);
}
`;

const ss = (a: number, b: number, x: number) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

export class LampField {
  readonly tex: THREE.Data3DTexture;
  /** 翳りの波（uniform と共有）: 位置, 1/幅, 深さ */
  readonly wave = new THREE.Vector3(999, 1 / WAVE_WIDTH, 0);
  flicker = 1;
  time = 0;
  readonly local = lampPositions().map((p) => new THREE.Vector3(...p));
  private data = new Uint8Array(NX * NY * NZ * 4);
  private cells: [number, number, number][];
  private q = 0; private r = 0; private z = 0;
  private waveR = 0; private waveDir = 1; private waveOn = false;
  private nextWave = WAVE_FIRST[0] + Math.random() * (WAVE_FIRST[1] - WAVE_FIRST[0]);

  /** slots = 描く室（基準の室からのずれ）。それを照らしうる隣の室まで含めて埋める */
  constructor(slots: { dr: number; dq: number; dz: number }[]) {
    const set = new Map<string, [number, number, number]>();
    const add = (r: number, z: number, q: number) => {
      if (r < -OX || r >= NX - OX || z < -OY || z >= NY - OY || q < -OZ || q >= NZ - OZ) return;
      set.set(`${r},${z},${q}`, [r, z, q]);
    };
    for (const s of slots) {
      for (const k of [-1, 0, 1]) add(s.dr + k, s.dz, s.dq);
      for (const k of [-2, -1, 1, 2]) add(s.dr, s.dz + k, s.dq);
      add(s.dr, s.dz, s.dq + 1); add(s.dr + 1, s.dz, s.dq + 1);
    }
    this.cells = [...set.values()];
    this.tex = new THREE.Data3DTexture(this.data, NX, NY, NZ);
    this.tex.format = THREE.RGBAFormat;
    this.tex.type = THREE.UnsignedByteType;
    this.tex.minFilter = this.tex.magFilter = THREE.NearestFilter;
    this.tex.unpackAlignment = 1;
    this.tex.generateMipmaps = false;
  }

  /** 基準の室が変わったときに呼ぶ */
  rebase(q: number, r: number, z: number) {
    this.q = q; this.r = r; this.z = z;
    for (const [dr, dz, dq] of this.cells) {
      const s = cellState(q + dq, r + dr, z + dz);
      const i = (dr + OX + NX * (dz + OY + NY * (dq + OZ))) * 4;
      this.data[i] = Math.min(255, Math.round((s.lamp[0] / LV_MAX) * 255));
      this.data[i + 1] = Math.min(255, Math.round((s.lamp[1] / LV_MAX) * 255));
      this.data[i + 2] = Math.round(s.tint * 255);
      this.data[i + 3] = Math.round(s.flick * 255);
    }
    this.tex.needsUpdate = true;
  }

  /** シェーダーの lampLevel と同じ式 */
  level(dr: number, dq: number, dz: number, i: 0 | 1): number {
    const s = cellState(this.q + dq, this.r + dr, this.z + dz);
    const b = (x: number) => Math.min(255, Math.round((x / LV_MAX) * 255)) / 255;
    const R = b(s.lamp[0]), G = b(s.lamp[1]);
    let v = i === 0 ? R : G;
    const ph = (R * 37 + G * 91 + i * 0.4) * Math.PI * 2;
    const a = s.flick * this.flicker, t = this.time;
    if (a > 0) {
      const sl = 0.5 + 0.5 * Math.sin(t * 0.55 + ph);
      const d = ss(0.35, 0.95, Math.sin(t * 1.7 + ph * 3) * Math.sin(t * 0.41 + ph));
      v *= 1 - a * (0.25 * sl + 0.6 * d);
    }
    const w = (dr - this.wave.x) * this.wave.y;
    v *= 1 - this.wave.z * Math.exp(-w * w);
    return Math.max(v * LV_MAX, LAMP_MIN);
  }

  /** いまの室の色（散乱光・埃に使う） */
  tint(out: THREE.Color): THREE.Color {
    const b = cellState(this.q, this.r, this.z).tint;
    if (b > 0.9) return out.setRGB(1, 0.36, 0.22);
    const k = b * 1.25;
    return out.setRGB(1 + (0.76 - 1) * k, 0.74 + (0.9 - 0.74) * k, 0.46 + (0.8 - 0.46) * k);
  }

  /** 歩いているあいだだけ dt を渡す（本やマップを開いているあいだに波が過ぎてしまわないように） */
  update(time: number, dt: number) {
    this.time = time;
    if (!this.waveOn) {
      this.nextWave -= dt;
      if (this.nextWave <= 0 && this.flicker > 0) this.startWave();
    }
    if (this.waveOn) {
      this.waveR += this.waveDir * WAVE_SPEED * dt;
      const rel = this.waveR - this.r;
      this.wave.set(rel, 1 / WAVE_WIDTH, WAVE_DEPTH);
      if (rel * this.waveDir > WAVE_START) this.endWave();
    }
  }
  /** 回廊の彼方から翳りがやって来る */
  startWave(dir: 1 | -1 = Math.random() < 0.5 ? 1 : -1) {
    this.waveOn = true;
    this.waveDir = dir;
    this.waveR = this.r - dir * WAVE_START;
  }
  endWave() {
    this.waveOn = false;
    this.wave.set(999, 1 / WAVE_WIDTH, 0);
    this.nextWave = WAVE_EVERY[0] + Math.random() * (WAVE_EVERY[1] - WAVE_EVERY[0]);
  }
  /** 頭上にどれだけ翳りが来ているか（0..1） */
  get waveHere() { const w = this.wave.x * this.wave.y; return this.waveOn ? Math.exp(-w * w) : 0; }

  /** ランプの位置（基準の室からの座標） */
  position(dr: number, dq: number, dz: number, i: 0 | 1, out: THREE.Vector3) {
    return out.copy(this.local[i]).add(TMP.set(dr * P, dz * H, dq * D));
  }
}
const TMP = new THREE.Vector3();

// ── 翳りの波 ──
/** 次の波までの秒数（最初の 1 回は少し早め） */
const WAVE_EVERY = [360, 720], WAVE_FIRST = [200, 380];
/** 進む速さ（室/秒）、幅（室）、深さ、現れる遠さ（室） */
const WAVE_SPEED = 0.95, WAVE_WIDTH = 1.7, WAVE_DEPTH = 0.93, WAVE_START = 18;
