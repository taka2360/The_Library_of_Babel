import * as THREE from 'three';
import { smooth } from '../../util/math';
import { GlowLines } from './lines';

// 第Ⅶ層: 果てのない竪穴と、そこを流れ落ちる光。
//
// 竪穴は六角の段が続くすり鉢で、壁はどこも書棚。1 桁引くたびに同じ形がくり返す（半径の対数に周期を持つ）ので、
// 何万桁引いても尽きない。穴の底の一粒が、ここまで見てきたすべて。
// 速く引くと、段も棚も見分けがつかなくなり、光の筋だけが残る（回る輪が止まって見えないように、線は速さに応じて溶かす）。
// 筋（streaks）は竪穴の手前の空間を流れる粒で、宇宙の外へ出たあとの、すべての層で使う。

const N = 5;                 // 1 桁あたりの段の数
const LO = -2.6, STEPS = 16; // いちばん内側の段（log10 view unit）と、段の数
export const SLOPE = 0.85;          // すり鉢の傾き
const SPAN = 3.1;            // 粒の散らばる範囲（桁）

const wellVert = /* glsl */ `
attribute vec4 aHex;   // xy 角の向き（辺までが 1）, z 段の番号, w 0 = 内のふち 1 = 外のふち
attribute vec3 aFace;  // x 0 = 踏み面 1 = 棚, y 辺の番号, z 辺に沿う位置（-1..1）
uniform float uPh; uniform float uBlur;
varying vec3 vF; varying vec2 vS; varying vec4 vP;
void main() {
  float k = aHex.z, ra = pow(10.0, ${LO.toFixed(2)} + (k - uPh) / ${N}.0), rb = ra * ${Math.pow(10, 1 / N).toFixed(6)};
  // 速くなると段が溶けて、なめらかな漏斗になる
  float melt = 1.0 - exp(-uBlur * uBlur * 1.6);
  float r = aFace.x > 0.5 ? rb : mix(ra, rb, aHex.w), y = mix(ra, rb, aFace.x > 0.5 ? max(aHex.w, melt) : aHex.w * melt) * ${SLOPE};
  vF = vec3(aFace.x, aFace.z, aHex.w); vS = vec2(k, aFace.y); vP = vec4(aHex.xy * r, ra, rb);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(aHex.x * r, y, aHex.y * r, 1.0);
}`;

const wellFrag = /* glsl */ `
uniform float uBase; uniform float uBlur; uniform float uA; uniform float uHole; uniform float uEnd; uniform float uLine; uniform float uHot;   // 筋の明るさ
varying vec3 vF; varying vec2 vS; varying vec4 vP;
const vec3 LAMP = vec3(1.0, 0.56, 0.24), GOLD = vec3(1.0, 0.66, 0.33), STEEL = vec3(0.44, 0.60, 0.86), DEEP = vec3(0.10, 0.30, 0.88);
float h21(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float ln(float d, float px, float w) { return clamp(w * 0.5 + 0.5 - abs(d) / max(px, 1e-9), 0.0, 1.0); }
float rep(float x, float n) { return (fract(x * n + 0.5) - 0.5) / n; }
/** 半径方向にだけ引き伸ばした斑。速いほど長い筋になる。筋ごとに、金・鋼・青の色を帯びる */
vec3 smear(float w, float s, float n, float len) {
  float c = w * n, i = floor(c), h = h21(vec2(i, n)), x = s / len + h * 91.0, j = floor(x), f = x - j; f = f * f * (3.0 - 2.0 * f);
  float v = mix(h21(vec2(i, j)), h21(vec2(i, j + 1.0)), f), e = abs(fract(c) - 0.5) * 2.0;
  float hue = h21(vec2(i, n + 5.0));
  vec3 c3 = hue < 0.55 ? mix(LAMP, GOLD, hue * 1.8) : hue < 0.85 ? STEEL : DEEP * 1.3;
  return c3 * pow(v, 5.0) * smoothstep(1.0, 0.1, e);
}
void main() {
  float k = vS.x + uBase, side = floor(vS.y + 0.5), an = side * 1.0471976;
  // 台形の面でも線がまっすぐ通るように、座標は位置から求める
  vec2 nr = vec2(cos(an), sin(an)); float vR = dot(vP.xy, nr), t = dot(vP.xy, vec2(-nr.y, nr.x)) / vR * 1.7320508;
  float v = vF.x > 0.5 ? vF.z : clamp((vR - vP.z) / (vP.w - vP.z), 0.0, 1.0), lr = log(vR) / 2.302585;
  // 一辺を 1 とした座標と、その 1 画素
  float u = t * 0.5 + 0.5, pu = fwidth(u), pv = fwidth(v), w = side + u;
  float still = exp(-uBlur * uBlur * 1.6);
  float deep = smoothstep(-1.9, 0.15, lr);
  vec3 T = mix(mix(GOLD, STEEL, smoothstep(0.15, 0.62, deep)), DEEP, smoothstep(0.55, 1.0, deep)) * mix(1.0, 0.55, deep);
  vec3 warm = LAMP * mix(1.0, 0.42, deep);
  vec3 col = vec3(0.0);
  float seed = h21(vec2(k, side));
  // 灯り: 一辺に四つ、棚の足もとに
  float du = rep(u, 4.0) * 1.155, bx4 = u * 4.0, bay = floor(bx4), lit = 0.45 + 0.9 * mix(h21(vec2(k * 3.0 + bay, side + 7.0)), h21(vec2(k * 3.0 + bay + 1.0, side + 7.0)), smoothstep(0.0, 1.0, bx4 - bay));
  if (vF.x > 0.5) {
    // 棚: 一辺に 8 架、5 段、本は 1 架 32 冊。灯りは棚の中ほどの高さに
    float dv = (v - 0.42) * 0.40, d2 = du * du + dv * dv, e = 0.030 / (d2 + 0.022) + 0.10;
    float bx = u * 256.0, row = floor(v * 5.0), h = h21(vec2(floor(bx) + row * 31.0, k + side * 13.0));
    float near = smoothstep(2.0, 5.0, 1.0 / (256.0 * pu)), rows = smoothstep(2.5, 8.0, 0.2 / pv), bays = smoothstep(3.0, 12.0, 0.125 / pu);
    float fr = fract(v * 5.0), top = step(0.10, fr) * step(fr, 0.80);
    float book = mix(0.55, 0.22 + 1.05 * h * h, near) * mix(0.75, top, rows);
    float l = ln(rep(v, 5.0), pv, uLine) * 0.55 * rows;
    l = max(l, ln(rep(u, 8.0), pu, uLine) * 0.7 * bays);
    l = max(l, ln(rep(u, 256.0), pu, uLine) * 0.32 * near * top);
    col = warm * e * lit * book * 0.62 + T * l * (0.12 + 0.62 * e * lit) * still;
    col += vec3(1.0, 0.86, 0.66) * exp(-d2 * 9000.0) * 2.2 * lit * still * bays;
    col += T * (ln(1.0 - v, pv, uLine * 1.5) * 1.05 + ln(v, pv, uLine) * 0.35) * mix(0.18, 1.0, still);
  } else {
    // 踏み面: 棚の足もとから灯りがこぼれ、室の区切りが並ぶ
    float dv = (1.0 - v) * 0.5, d2 = du * du + dv * dv, e = 0.030 / (d2 + 0.034);
    float g8 = smoothstep(4.0, 16.0, 0.125 / pu), g64 = smoothstep(5.0, 18.0, 1.0 / (64.0 * pu));
    float l = max(ln(rep(u, 8.0), pu, uLine) * 0.42 * g8, ln(rep(v, 4.0), pv, uLine) * 0.30 * smoothstep(4.0, 14.0, 0.25 / pv));
    l = max(l, max(ln(rep(u, 64.0), pu, uLine), ln(rep(v, 32.0), pv, uLine)) * 0.16 * g64);
    col = warm * e * lit * 0.20 * (0.35 + 0.65 * v) + T * l * (0.20 + 0.62 * e * lit) * still;
    col += T * ln(v, pv, uLine * 1.5) * 1.05 * mix(0.18, 1.0, still);
  }
  // 六つの稜線
  col += T * ln(1.0 - abs(t), pu * 2.0, uLine) * 0.55;
  // 速さに溶けた壁: 半径方向の筋だけが残る
  float s = k + v * (vF.x > 0.5 ? 1.0 : 0.0), len = 1.5 + uBlur * 3.0;
  vec3 m = smear(w, s, 18.0, len) * 0.55 + smear(w, s, 53.0, len * 1.3) * 0.9 + smear(w, s, 149.0, len * 0.8) * 0.9 * smoothstep(1.5, 5.0, 1.0 / (149.0 * pu));
  // 底に近いところは筋が集まって白く飛ぶので、暗く残す
  col = mix(col, (T * 0.012 + m * (0.55 + 0.75 * uHot)) * smoothstep(-2.2, -0.75, lr), 1.0 - still);
  // 底の一粒が、まわりの段を照らす
  col += GOLD * 0.5 * mix(0.35, 1.0, still) * exp(-(lr + 2.35) * 2.6) * smoothstep(-2.75, -2.2, lr) * (vF.x > 0.5 ? 0.35 : 0.12);
  float a = uA * smoothstep(uHole, uHole * 1.25 + 1e-4, vR) * smoothstep(${(LO + 0.02).toFixed(2)}, ${(LO + 0.5).toFixed(2)}, lr) * smoothstep(uEnd, uEnd * 0.80, vR);
  col *= mix(1.0, 0.30, smoothstep(-0.55, 0.25, lr));
  gl_FragColor = vec4(col * a, a);
}`;

const streakXform = /* glsl */ `
uniform float uPh; uniform float uLen; uniform float uEnd;
vec3 xform(vec4 p, inout float f) {
  float e = step(5.0, p.w), q = fract(p.w - 10.0 * e - uPh), rho = -2.15 + q * ${SPAN.toFixed(2)};
  f = (1.0 - e) * smoothstep(0.12, 0.5, q) * smoothstep(1.0, 0.86, q);
  float r = pow(10.0, rho + e * uLen);
  f *= smoothstep(uEnd, uEnd * 0.6, r);
  return normalize(p.xyz) * r;
}`;

const grainVert = /* glsl */ `
uniform float uSize;
void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_PointSize = uSize; }`;
const grainFrag = /* glsl */ `
uniform float uA; uniform float uTime;
void main() {
  vec2 c = (gl_PointCoord - 0.5) * 2.0; float r = length(c);
  float core = exp(-r * r * 420.0) * 5.0, halo = exp(-r * 9.0) * 0.55 + 0.05 * exp(-r * 3.2);
  float ray = exp(-abs(c.x) * 60.0) * exp(-abs(c.y) * 4.5) + exp(-abs(c.y) * 60.0) * exp(-abs(c.x) * 4.5);
  vec3 col = mix(vec3(1.0, 0.62, 0.28), vec3(1.0, 0.93, 0.8), exp(-r * 14.0)) * (core + halo + ray * 0.5) * (0.92 + 0.08 * sin(uTime * 2.1)) * smoothstep(1.0, 0.7, r);
  gl_FragColor = vec4(col * uA, 1.0);
}`;

export interface SurgeFrame {
  /** 描画用の縮尺（1 view unit の log10 m）。整数桁ずれていてよい */
  logUnitR: number;
  /** 見せる速さ（桁/秒、向きつき）と、本当の速さの度合い（0..1） */
  shown: number; warp: number;
  /** 竪穴の現れ方、縮んでいく球の半径（中は描かない）、図書館の端（view unit） */
  well: number; hole: number; end: number;
  /** 底の一粒の明るさ */
  grain: number;
  res: THREE.Vector2; dpr: number; time: number;
}

export class SurgeLayer {
  group = new THREE.Group();
  private well: THREE.Mesh; private wm: THREE.ShaderMaterial;
  private streaks: GlowLines;
  private grain: THREE.Points; private gm: THREE.ShaderMaterial;
  private calm = matchMedia('(prefers-reduced-motion: reduce)');

  constructor() {
    const hex: number[] = [], face: number[] = [], ix: number[] = [], RC = 2 / Math.sqrt(3);
    const at = (j: number) => { const a = Math.PI / 6 + (j * Math.PI) / 3; return [Math.cos(a) * RC, Math.sin(a) * RC]; };
    // 底から上へ。上の段はいつも手前にあるので、この順に重ねれば正しく隠れる
    for (let k = 0; k < STEPS; k++) for (const riser of [0, 1]) for (let j = 0; j < 6; j++) {
      const a = at(j - 1), b = at(j), o = hex.length / 4;
      hex.push(...a, k, 0, ...b, k, 0, ...b, k, 1, ...a, k, 1);
      face.push(riser, j, -1, riser, j, 1, riser, j, 1, riser, j, -1);
      ix.push(o, o + 1, o + 2, o, o + 2, o + 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array((hex.length / 4) * 3), 3));
    g.setAttribute('aHex', new THREE.Float32BufferAttribute(hex, 4)); g.setAttribute('aFace', new THREE.Float32BufferAttribute(face, 3)); g.setIndex(ix);
    this.wm = new THREE.ShaderMaterial({
      vertexShader: wellVert, fragmentShader: wellFrag, transparent: true, depthTest: false, depthWrite: false, side: THREE.FrontSide,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendEquation: THREE.AddEquation,
      uniforms: { uPh: { value: 0 }, uBase: { value: 0 }, uBlur: { value: 0 }, uA: { value: 0 }, uHole: { value: 0 }, uEnd: { value: 1e6 }, uLine: { value: 1 }, uHot: { value: 0 } },
    });
    this.well = new THREE.Mesh(g, this.wm); this.well.frustumCulled = false; this.well.renderOrder = -60;

    const A: number[] = [], B: number[] = [], C: number[] = [], M = 2600;
    for (let i = 0; i < M; i++) {
      const y = Math.random() * 2 - 1, a = Math.random() * Math.PI * 2, c = Math.sqrt(1 - y * y), s = Math.random(), b = 0.25 + 0.95 * Math.random() ** 3, h = Math.random();
      A.push(Math.cos(a) * c, y, Math.sin(a) * c, s); B.push(Math.cos(a) * c, y, Math.sin(a) * c, s + 10);
      if (h < 0.62) C.push(1, 0.74, 0.46, b); else if (h < 0.9) C.push(0.55, 0.72, 1, b); else C.push(1, 0.96, 0.9, b * 1.4);
    }
    this.streaks = new GlowLines(A, B, {
      xform: streakXform, uniforms: { uPh: { value: 0 }, uLen: { value: 0.1 }, uEnd: { value: 1e6 } }, width: 1.1, glow: 2.6,
    }, C);
    this.streaks.mesh.renderOrder = 5;

    const pg = new THREE.BufferGeometry(); pg.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0], 3));
    this.gm = new THREE.ShaderMaterial({ vertexShader: grainVert, fragmentShader: grainFrag, transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: { uSize: { value: 300 }, uA: { value: 0 }, uTime: { value: 0 } } });
    this.grain = new THREE.Points(pg, this.gm); this.grain.frustumCulled = false; this.grain.renderOrder = 4;
    this.group.add(this.well, this.streaks.mesh, this.grain);
  }

  update(f: SurgeFrame) {
    const calm = this.calm.matches ? 0.35 : 1, v = Math.abs(f.shown);
    const w = this.wm.uniforms, n = f.logUnitR * N, base = Math.floor(n);
    this.well.visible = f.well > 0.004;
    w.uPh.value = n - base; w.uBase.value = ((base % 997) + 997) % 997;
    w.uBlur.value = v * N * 0.045; w.uHot.value = this.calm.matches ? -0.45 : f.warp;
    w.uA.value = f.well; w.uHole.value = f.hole; w.uEnd.value = Math.min(1e6, f.end); w.uLine.value = 1.1 * f.dpr;

    const s = this.streaks.mat.uniforms, on = smooth(1.2, 4.5, v) * (0.25 + 0.75 * f.warp) * calm;
    this.streaks.mesh.visible = on > 0.01;
    // 引くときは内へ流れ、尾は外に残る。寄るときは逆
    s.uPh.value = ((f.logUnitR / SPAN) % 1 + 1) % 1; s.uLen.value = Math.sign(f.shown) * (0.02 + v * 0.05); s.uEnd.value = Math.min(1e6, f.end);
    s.uAlpha.value = on * 0.6;
    this.streaks.set(f.res, f.dpr);

    this.grain.visible = f.grain > 0.004;
    this.gm.uniforms.uA.value = f.grain; this.gm.uniforms.uTime.value = f.time; this.gm.uniforms.uSize.value = 300 * f.dpr;
  }
}
