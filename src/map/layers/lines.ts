import * as THREE from 'three';

// 画面上で一定の太さを持つ、柔らかく光る線。1 本の線分を 1 枚の四角形（インスタンス）として描く。
// 端点は vec4 の「パラメータ」で持ち、view 座標への写し方（xform）は使う側が GLSL で与える。
// これで、格子の曲がり（第Ⅵ層）や双曲空間の平行移動（第Ⅶ層）も、頂点シェーダーの中で正確に描ける。

export interface GlowLineOptions {
  /** `vec3 xform(vec4 p, inout float fade)` を定義する GLSL。fade は 0..1 の透明度 */
  xform: string;
  uniforms?: Record<string, THREE.IUniform>;
  width?: number;      // 芯の太さ（CSS px）
  glow?: number;       // にじみの広がり（CSS px）
  color?: THREE.Color;
  depthTest?: boolean;
}

const vert = (xform: string) => /* glsl */ `
attribute vec4 aA; attribute vec4 aB; attribute vec4 aCol;
uniform vec2 uRes; uniform float uWidth; uniform float uGlow; uniform float uDpr;
varying float vD; varying float vHW; varying float vGW; varying vec4 vCol; varying float vF;
${xform}
void main() {
  float fa = 1.0, fb = 1.0;
  vec3 a = xform(aA, fa), b = xform(aB, fb);
  vec4 ca = projectionMatrix * modelViewMatrix * vec4(a, 1.0);
  vec4 cb = projectionMatrix * modelViewMatrix * vec4(b, 1.0);
  const float nearW = 0.003;
  if ((ca.w < nearW && cb.w < nearW) || fa + fb < 0.002) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  if (ca.w < nearW) ca = mix(ca, cb, (nearW - ca.w) / (cb.w - ca.w));
  if (cb.w < nearW) cb = mix(cb, ca, (nearW - cb.w) / (ca.w - cb.w));
  vec2 half_ = uRes * 0.5;
  vec2 sa = ca.xy / ca.w * half_, sb = cb.xy / cb.w * half_;
  vec2 dir = sb - sa; float len = length(dir);
  dir = len > 1e-4 ? dir / len : vec2(1.0, 0.0);
  vec2 nrm = vec2(-dir.y, dir.x);
  float hw = (uWidth * 0.5 + uGlow) * uDpr;
  bool isB = position.x > 0.5;
  vec4 c = isB ? cb : ca;
  // 端を少し延ばして、つなぎ目に隙間が出ないように
  vec2 off = nrm * position.y * hw + dir * (isB ? 1.0 : -1.0) * 0.5 * uDpr;
  c.xy += off / half_ * c.w;
  gl_Position = c;
  vD = position.y * hw; vHW = uWidth * 0.5 * uDpr; vGW = max(uGlow * uDpr, 1e-3);
  vF = isB ? fb : fa;
  vCol = aCol;
}`;

const frag = /* glsl */ `
uniform vec3 uColor; uniform float uAlpha; uniform float uCore;
varying float vD; varying float vHW; varying float vGW; varying vec4 vCol; varying float vF;
void main() {
  float d = abs(vD);
  float core = 1.0 - smoothstep(vHW - 0.6, vHW + 0.9, d);
  float g = d / vGW;
  float glow = exp(-g * g * 3.0) * 0.45;
  float a = (core * uCore + glow) * vF * uAlpha * vCol.a;
  if (a < 0.002) discard;
  gl_FragColor = vec4(uColor * vCol.rgb * a, 1.0);
}`;

export class GlowLines {
  mesh: THREE.Mesh;
  mat: THREE.ShaderMaterial;
  geo: THREE.InstancedBufferGeometry;

  /** a, b: 各線分の両端（vec4）。col: 各線分の色と透明度（vec4、省略時は白） */
  constructor(a: ArrayLike<number>, b: ArrayLike<number>, opt: GlowLineOptions, col?: ArrayLike<number>) {
    const n = a.length / 4;
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([0, -1, 0, 1, -1, 0, 1, 1, 0, 0, 1, 0], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    g.setAttribute('aA', new THREE.InstancedBufferAttribute(new Float32Array(a), 4));
    g.setAttribute('aB', new THREE.InstancedBufferAttribute(new Float32Array(b), 4));
    const c = col ? new Float32Array(col) : new Float32Array(n * 4).fill(1);
    g.setAttribute('aCol', new THREE.InstancedBufferAttribute(c, 4));
    g.instanceCount = n;
    this.geo = g;
    this.mat = new THREE.ShaderMaterial({
      vertexShader: vert(opt.xform), fragmentShader: frag,
      transparent: true, depthWrite: false, depthTest: opt.depthTest ?? false, blending: THREE.AdditiveBlending,
      uniforms: {
        uRes: { value: new THREE.Vector2(1, 1) }, uDpr: { value: 1 },
        uWidth: { value: opt.width ?? 1.2 }, uGlow: { value: opt.glow ?? 5 },
        uColor: { value: (opt.color ?? new THREE.Color(1, 1, 1)).clone() }, uAlpha: { value: 1 }, uCore: { value: 1 },
        ...(opt.uniforms ?? {}),
      },
    });
    this.mesh = new THREE.Mesh(g, this.mat);
    this.mesh.frustumCulled = false;
  }

  set(res: THREE.Vector2, dpr: number) {
    this.mat.uniforms.uRes.value.copy(res);
    this.mat.uniforms.uDpr.value = dpr;
  }
}

/** 線分の配列を組み立てる小さな道具 */
export class SegBuilder {
  a: number[] = []; b: number[] = []; c: number[] = [];
  seg(ax: number, ay: number, az: number, aw: number, bx: number, by: number, bz: number, bw: number, r = 1, g = 1, bl = 1, al = 1) {
    this.a.push(ax, ay, az, aw); this.b.push(bx, by, bz, bw); this.c.push(r, g, bl, al);
  }
  /** 直線を n 分割して積む（曲げられるように） */
  line(p: number[], q: number[], n: number, col: number[] = [1, 1, 1, 1]) {
    for (let i = 0; i < n; i++) {
      const s = i / n, t = (i + 1) / n;
      this.seg(p[0] + (q[0] - p[0]) * s, p[1] + (q[1] - p[1]) * s, p[2] + (q[2] - p[2]) * s, (p[3] ?? 0) + ((q[3] ?? 0) - (p[3] ?? 0)) * s,
        p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t, (p[3] ?? 0) + ((q[3] ?? 0) - (p[3] ?? 0)) * t,
        col[0], col[1], col[2], col[3]);
    }
  }
  /** 水平な円（半径 r）を seg 分割で */
  ring(r: number, seg: number, y = 0, col: number[] = [1, 1, 1, 1], w = 0) {
    for (let j = 0; j < seg; j++) {
      const a0 = (j / seg) * Math.PI * 2, a1 = ((j + 1) / seg) * Math.PI * 2;
      this.seg(Math.cos(a0) * r, y, Math.sin(a0) * r, w, Math.cos(a1) * r, y, Math.sin(a1) * r, w, col[0], col[1], col[2], col[3]);
    }
  }
  build(opt: GlowLineOptions) { return new GlowLines(this.a, this.b, opt, this.c); }
}
