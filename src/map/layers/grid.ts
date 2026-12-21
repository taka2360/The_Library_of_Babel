import * as THREE from 'three';
import { GlowLines, SegBuilder } from './lines';
import { warpGlsl } from './warp';

// 区画の格子。10^k 室ごとの区画の境を、発光する線で三次元の格子として描く。
// 同時に 3 段（細かい・いま・粗い）を重ね、桁が変わるたびに、粗い格子が細かい格子へと受け継がれる。
// 第Ⅵ層では、すべての線が warp() で球の中へ曲げられていく。

const N = 10;          // 一辺の区画数
const SUB = 18;        // 曲げるための分割

const gridXform = /* glsl */ `
uniform vec3 uStep; uniform vec3 uFrac; uniform float uFadeR;
${warpGlsl}
vec3 xform(vec4 g, inout float f) {
  vec3 q = g.xyz - uFrac;
  float rr = length(q) / uFadeR;
  f = 1.0 - smoothstep(0.35, 1.0, rr);
  vec3 p = q * uStep;
  float s; p = warp(p, s);
  f *= mix(1.0, 0.25 + 0.75 * s, uK);
  return p;
}`;

const boxXform = /* glsl */ `
uniform vec3 uStep; uniform vec3 uCenter;
${warpGlsl}
vec3 xform(vec4 g, inout float f) {
  vec3 p = uCenter + g.xyz * uStep;
  float s; p = warp(p, s);
  return p;
}`;

export class GridLayer {
  levels: GlowLines[] = [];
  box: GlowLines;
  readonly N = N;

  constructor() {
    const sb = new SegBuilder();
    const h = N / 2;
    // いまの階を通る水平の面をいちばん明るく、上下へ離れるほど淡く。縦の線はさらに淡く
    // （縦の線が見下ろしの透視で放射状の筋になり、画面を埋めないように）
    const sheet = (y: number) => 0.12 + 0.88 * Math.exp(-(y * y) / 2.5);
    for (let i = -h; i <= h; i++) for (let j = -h; j <= h; j++) {
      const ctr = i === 0 || j === 0 ? 1 : 0.62;
      sb.line([-h, i, j, 0], [h, i, j, 0], SUB, [1, 1, 1, ctr * sheet(i)]);
      sb.line([i, j, -h, 0], [i, j, h, 0], SUB, [1, 1, 1, ctr * sheet(j)]);
      sb.line([i, -h, j, 0], [i, h, j, 0], SUB, [1, 1, 1, (i === 0 && j === 0 ? 0.6 : 0.16)]);
    }
    for (let l = 0; l < 3; l++) {
      const gl = new GlowLines(sb.a, sb.b, {
        xform: gridXform,
        uniforms: { uStep: { value: new THREE.Vector3(1, 1, 1) }, uFrac: { value: new THREE.Vector3() }, uFadeR: { value: h }, uK: { value: 0 }, uR: { value: 0.3 } },
        width: 0.9, glow: 4, color: new THREE.Color(1.0, 0.74, 0.45),
      }, sb.c);
      this.levels.push(gl);
    }
    // いまの区画: 辺は細く、角の鉤は太く
    const bb = new SegBuilder();
    const corners = [-0.5, 0.5];
    const k = 0.16;
    for (const sx of corners) for (const sy of corners) for (const sz of corners) {
      bb.line([sx, sy, sz, 0], [sx - Math.sign(sx) * k, sy, sz, 0], 3, [1, 1, 1, 1]);
      bb.line([sx, sy, sz, 0], [sx, sy - Math.sign(sy) * k, sz, 0], 3, [1, 1, 1, 1]);
      bb.line([sx, sy, sz, 0], [sx, sy, sz - Math.sign(sz) * k, 0], 3, [1, 1, 1, 1]);
    }
    for (const a of corners) for (const b of corners) {
      bb.line([-0.5, a, b, 0], [0.5, a, b, 0], 24, [1, 1, 1, 0.3]);
      bb.line([a, -0.5, b, 0], [a, 0.5, b, 0], 24, [1, 1, 1, 0.3]);
      bb.line([a, b, -0.5, 0], [a, b, 0.5, 0], 24, [1, 1, 1, 0.3]);
    }
    this.box = new GlowLines(bb.a, bb.b, {
      xform: boxXform,
      uniforms: { uStep: { value: new THREE.Vector3(1, 1, 1) }, uCenter: { value: new THREE.Vector3() }, uK: { value: 0 }, uR: { value: 0.3 } },
      width: 1.3, glow: 5, color: new THREE.Color(1.0, 0.88, 0.7),
    }, bb.c);
  }
}
