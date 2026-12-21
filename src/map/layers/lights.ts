import * as THREE from 'three';
import { warpGlsl } from './warp';

// 光の格子。閲覧室のランプは、引いていくと一つずつの光点になり、やがて 10^k 室の区画ごとの光の粒になる。
// 区画の間隔は (P, H, D)·10^k。注視点の、格子に対する端数（uFrac）を CPU の倍精度で求めて渡す。

const vert = /* glsl */ `
attribute vec3 aIdx;
uniform vec3 uStep; uniform vec3 uFrac; uniform float uN; uniform float uAlpha; uniform float uSize;
uniform vec3 uBox; uniform float uDpr; uniform float uCut; uniform float uGhost; uniform vec3 uSeed; uniform float uJitter;
uniform vec3 uTint; uniform float uTime; uniform float uYFall;
varying float vA; varying vec3 vCol;
${warpGlsl}
vec3 h3(vec3 p) { p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.xxy + p.yxx) * p.zyx); }
void main() {
  vec3 hh = h3(aIdx + uSeed);
  vec3 g = aIdx - uFrac + (hh - 0.5) * uJitter;
  vec3 p = g * uStep;
  float r = length(g) / uN;
  float a = uAlpha * smoothstep(1.0, 0.45, r);
  if (abs(p.x) > uBox.x || abs(p.y) > uBox.y || abs(p.z) > uBox.z) a = 0.0;
  if (p.y > uCut) a *= uGhost;
  // 下の階ほど暗く（真下へ伸びる光の柱が、画面を放射状の筋で埋めないように）
  a *= exp(-max(0.0, -g.y) / uYFall);
  vec3 q = aIdx + uSeed;
  float h = fract(sin(dot(q, vec3(12.9898, 78.233, 37.719))) * 43758.5453);
  float ws; p = warp(p, ws);
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  float d = max(-mv.z, 1e-4);
  float tw = 0.75 + 0.25 * sin(uTime * (0.7 + h * 2.3) + h * 50.0);
  a *= (0.45 + 0.9 * h) * smoothstep(0.08, 0.6, d) * clamp(1.2 / d, 0.15, 1.3) * tw;
  a *= mix(1.0, 0.25 + 0.75 * ws, uK);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = a < 0.004 ? 0.0 : clamp(uSize * uDpr / d * mix(1.0, 0.3 + 0.7 * ws, uK), 1.0, 9.0 * uDpr);
  vA = a;
  vCol = mix(vec3(0.95, 0.62, 0.3), vec3(1.0, 0.88, 0.7), h * h) * uTint;
}`;
const frag = /* glsl */ `
varying float vA; varying vec3 vCol;
void main() {
  vec2 c = gl_PointCoord - 0.5;
  float r2 = dot(c, c);
  float f = exp(-r2 * 22.0) + exp(-r2 * 6.0) * 0.18;
  gl_FragColor = vec4(vCol * f * vA, 1.0);
}`;

export class LightsLayer {
  levels: THREE.Points[] = [];
  readonly n = 20;

  constructor() {
    const n = this.n, idx: number[] = [];
    for (let i = -n; i <= n; i++) for (let j = -n; j <= n; j++) for (let k = -n; k <= n; k++) if (i * i + j * j + k * k <= n * n * 1.02) idx.push(i, j, k);
    const g = new THREE.BufferGeometry();
    g.setAttribute('aIdx', new THREE.Float32BufferAttribute(idx, 3));
    g.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(idx.length), 3));
    for (let l = 0; l < 4; l++) {
      const m = new THREE.ShaderMaterial({
        vertexShader: vert, fragmentShader: frag, transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending,
        uniforms: {
          uStep: { value: new THREE.Vector3(1, 1, 1) }, uFrac: { value: new THREE.Vector3() }, uN: { value: n }, uAlpha: { value: 0 },
          uSize: { value: 2 }, uBox: { value: new THREE.Vector3(1e9, 1e9, 1e9) }, uDpr: { value: 1 }, uCut: { value: 1e9 }, uGhost: { value: 1 },
          uSeed: { value: new THREE.Vector3() }, uJitter: { value: 0 }, uK: { value: 0 }, uR: { value: 0.3 },
          uTint: { value: new THREE.Vector3(1, 1, 1) }, uTime: { value: 0 }, uYFall: { value: 1e3 },
        },
      });
      const pts = new THREE.Points(g, m);
      pts.frustumCulled = false;
      this.levels.push(pts);
    }
  }
}
