import * as THREE from 'three';
import { Pass } from 'postprocessing';
import { A, D, H, HALL_HW, P, SHAFT_A } from '../world/layout';
import { LAMP_GLSL } from '../world/lamps';
import { MAX_SCATTER } from './libraryMaterial';
import { GI_GLSL } from './gi';
import { REACH_GLSL } from './reach';
import { SHADOW_GLSL } from './shadow';

// 空気。視線に沿って少しずつ進みながら、その場に届いているランプの光（影つき）と、部屋を満たす跳ね返った光を集める。
// 手すりや戸口が光を切り分けて、空気の中に影の帯ができる。半分の解像度で描き、奥行きを見ながら引き伸ばす。
// 画質「低」では、影を見ずに、点光源のまわりの散乱を式で求める（LITE）。

const f = (x: number) => x.toFixed(4);
const vert = 'out vec2 vUv; void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 1.0, 1.0); }';
const view = /* glsl */ `
precision highp float; precision highp int;
in vec2 vUv;
layout(location = 0) out vec4 oC;
uniform highp sampler2D tDepth;
uniform vec2 uNF; uniform mat3 uCam; uniform vec3 uEye; uniform vec2 uTan;
float eyeZ(float d) { return uNF.x * uNF.y / (uNF.y - d * (uNF.y - uNF.x)); }
`;

const march = /* glsl */ `
${view}
uniform vec3 uFogColor; uniform float uFogDensity, uScatter, uExposure;
#ifdef LITE
uniform vec3 uScatterPos[${MAX_SCATTER}], uScatterCol[${MAX_SCATTER}]; uniform int uScatterCount;
void main() {
  float z = eyeZ(textureLod(tDepth, vUv, 0.0).r);
  vec3 dir = uCam * vec3((vUv * 2.0 - 1.0) * uTan, -1.0); float len = length(dir), dist = z * len; vec3 rd = dir / len, sc = vec3(0.0);
  for (int i = 0; i < ${MAX_SCATTER}; i++) {
    if (i >= uScatterCount) break;
    vec3 oc = uEye - uScatterPos[i]; float b = dot(rd, oc), h2 = max(dot(oc, oc) - b * b, 0.004), h = sqrt(h2);
    sc += uScatterCol[i] * (atan(dist * h, h2 + b * (dist + b)) / h);
  }
  float t = exp(-dist * uFogDensity);
  oC = vec4((uFogColor * (1.0 - t) + sc * uScatter * 0.42) * uExposure, t);
}
#else
${LAMP_GLSL}
#define AIR // 何段も歩き、時間でも平均するので、影は 1 段につき 1 点だけ読む（shadow.ts）
${SHADOW_GLSL}
${REACH_GLSL}
${GI_GLSL}
uniform vec3 uLamp[2]; uniform vec3 uTint; uniform int uSteps; uniform float uHalo, uAmbient, uGIGain;
uniform highp sampler3D uNoise;
float cloud(vec3 p) { vec3 i = floor(p), k = fract(p); k = k * k * (3.0 - 2.0 * k); return textureLod(uNoise, (i + k + 0.5) / 64.0, 0.0).r; }
// 位置を、室の番号と、室の中の位置に分ける（形状の座標の取り方と同じ）
ivec3 cellOf(inout vec3 p) {
  vec3 c = vec3(floor((p.x + ${f(A)}) / ${f(P)}), floor(p.y / ${f(H)}), 0.0);
  float x = p.x - c.x * ${f(P)};
  c.z = x > ${f(A + 2)} ? floor((p.z + ${f(HALL_HW + 0.15)}) / ${f(D)}) : floor(p.z / ${f(D)} + 0.5);
  p -= c * vec3(${f(P)}, ${f(H)}, ${f(D)});
  return ivec3(c);
}
void main() {
  float z = eyeZ(textureLod(tDepth, vUv, 0.0).r);
  vec3 dir = uCam * vec3((vUv * 2.0 - 1.0) * uTan, -1.0); float len = length(dir); vec3 rd = dir / len;
  float dist = z * len, far = min(dist, 30.0), j = grain(gl_FragCoord.xy), t0 = 0.0, T = 1.0; vec3 sum = vec3(0.0), S = vec3(0.0);
  // 室の灯りの色。同じ室にいるあいだは変わらないので、室が変わったときだけ表を読む（gi.ts の giGather の、上下の階を除いたもの）
  ivec4 was = ivec4(999); int row = 0; vec3 own[2], ahead, behind, dim;
  for (int i = 0; i < uSteps; i++) {
    float a = (float(i) + 1.0) / float(uSteps), t1 = far * a * sqrt(a), dt = t1 - t0;
    vec3 w = uEye + rd * (t0 + dt * j), p = w; t0 = t1;
    ivec3 c = cellOf(p); bool pass = p.x > ${f(A + 2)} && p.z > 1.95;
    if (ivec4(c, pass) != was) {
      was = ivec4(c, pass); row = cellIndex(c); own[0] = lightRow(row, 0).rgb; own[1] = lightRow(row, 1).rgb; dim = lightRow(row, 6).rgb;
      int a = cellIndex(c + ivec3(1, 0, 0)), b = cellIndex(c + (pass ? ivec3(0, 0, 1) : ivec3(-1, 0, 0)));
      ahead = 0.5 * (lightRow(a, 0).rgb + lightRow(a, 1).rgb); behind = 0.5 * (lightRow(b, 0).rgb + lightRow(b, 1).rgb);
    }
    // どのランプが届くか: 自室の 2 つと、いちばん近い隣の 2 つ（ホールなら次の室、換気孔の中なら上下の階）
    float hx = max(abs(p.x), max(abs(0.5 * p.x + 0.8660254 * p.z), abs(0.5 * p.x - 0.8660254 * p.z)));
    ivec3 nb = p.x > 2.4 ? ivec3(1, 0, 0) : p.x < -2.4 ? ivec3(-1, 0, 0) : hx < ${f(SHAFT_A + 0.3)} ? ivec3(0, p.y > 1.3 ? 1 : -1, 0) : ivec3(0);
    S = vec3(0.0);
    // 光のまったく届かない灯りは飛ばし、まるごと届く灯りは影を調べない（reach.ts）。影の縁のかかる所だけ、影の絵を読む
    int n = nb == ivec3(0) ? 2 : 4, side = nb.x > 0 ? 2 : nb.x < 0 ? 4 : nb.y < 0 ? 6 : 8; uvec2 near = lampReach(p);
    for (int k = 0; k < n; k++) {
      uint bit = 1u << uint(k < 2 ? k : side + k - 2);
      if ((near.x & bit) == 0u) continue;
      ivec3 o = k < 2 ? ivec3(0) : nb;
      vec3 d = p - uLamp[k & 1] - vec3(o) * vec3(${f(P)}, ${f(H)}, ${f(D)}); float d2 = dot(d, d);
      if (d2 > 90.0) continue;
      vec3 E; if (k < 2) E = own[k]; else E = lightRow(cellIndex(c + o), k & 1).rgb;
      float v = 1.0; if ((near.y & bit) == 0u) v = lampShadow(d, vec3(0.0), k & 1, false, j * 6.28 + float(i) * 2.4); // 三項演算子では、Direct3D が両方とも計算してしまう
      float mu = dot(d, rd) / sqrt(d2), hg = 0.80 / pow(1.2 + 0.8944 * mu, 1.5); // 前へ散りやすい（逆光の空気が明るい）
      S += E * (v * hg * 0.3125 / (d2 + 0.12));
    }
    vec3 g = giCoord(p), back = (own[0] * giTap(g, 0) + own[1] * giTap(g, 2) + ahead * giTap(g, 4) + behind * giTap(g, 6)) * uGIPower;
    S = (S * uHalo + back * uGIGain * 0.45 + dim * uAmbient * 0.6) * uTint;
    vec3 q = w * vec3(0.55, 0.8, 0.55) + vec3(uTime * 0.05, -uTime * 0.02, uTime * 0.035);
    float dens = uFogDensity * (0.45 + 1.1 * mix(cloud(q), cloud(q * 2.7 + 9.0), 0.35)), tr = exp(-dens * dt);
    sum += S * (T * (1.0 - tr)); T *= tr;
  }
  if (dist > far) { float tr = exp(-uFogDensity * (min(dist, 90.0) - far)); sum += (S * 0.6 + uFogColor) * T * (1.0 - tr); T *= tr; }
  oC = vec4(sum * uExposure, T);
}
#endif
`;

const blend = /* glsl */ `
${view}
uniform sampler2D tColor, tFog; uniform vec2 uLow; uniform float uDesat;
void main() {
  vec4 col = textureLod(tColor, vUv, 0.0);
  float z = eyeZ(textureLod(tDepth, vUv, 0.0).r);
  // 奥行きの近い所だけを混ぜて、輪郭から霧がにじまないようにする
  vec2 g = vUv * uLow - 0.5, b = floor(g), k = g - b; vec4 fog = vec4(0.0); float sum = 0.0;
  for (int i = 0; i < 4; i++) {
    vec2 o = vec2(i & 1, i >> 1), uv = (b + o + 0.5) / uLow;
    float dz = abs(eyeZ(textureLod(tDepth, uv, 0.0).r) - z) / z, w = (o.x > 0.5 ? k.x : 1.0 - k.x) * (o.y > 0.5 ? k.y : 1.0 - k.y) * exp(-dz * 30.0) + 1e-5;
    fog += textureLod(tFog, uv, 0.0) * w; sum += w;
  }
  fog /= sum;
  float l = dot(col.rgb, vec3(0.2126, 0.7152, 0.0722));
  oC = vec4(mix(col.rgb, vec3(l), (1.0 - fog.a) * uDesat) * fog.a + fog.rgb, 1.0);
}
`;

export type Shared = Record<string, THREE.IUniform>;
const quad = (fragmentShader: string, uniforms: Shared, defines = {}) => new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: vert, fragmentShader, uniforms, defines, depthTest: false, depthWrite: false, blending: THREE.NoBlending });

export class FogPass extends Pass {
  private low = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearFilter });
  private lite: THREE.ShaderMaterial; private full: THREE.ShaderMaterial; private mix: THREE.ShaderMaterial;
  readonly u: Shared;
  /** 影を見ない、軽い計算にするか */ simple = false;
  scale = 0.5;

  constructor(private eye: THREE.PerspectiveCamera, shared: Shared) {
    super('FogPass');
    this.needsDepthTexture = true;
    this.u = {
      ...shared,
      tDepth: { value: null }, tColor: { value: null }, tFog: { value: this.low.texture }, uLow: { value: new THREE.Vector2(1, 1) },
      uNF: { value: new THREE.Vector2(eye.near, eye.far) }, uCam: { value: new THREE.Matrix3() }, uEye: { value: new THREE.Vector3() }, uTan: { value: new THREE.Vector2() }, uSteps: { value: 16 },
    };
    this.lite = quad(march, this.u, { LITE: 1 }); this.full = quad(march, this.u); this.mix = quad(blend, this.u);
    this.fullscreenMaterial = this.full;
  }
  get materials() { return [this.lite, this.full, this.mix]; }
  override setDepthTexture(t: THREE.Texture) { this.u.tDepth.value = t; }
  override setSize(w: number, h: number) { const a = Math.max(1, Math.ceil(w * this.scale)), b = Math.max(1, Math.ceil(h * this.scale)); this.low.setSize(a, b); this.u.uLow.value.set(a, b); }
  override render(renderer: THREE.WebGLRenderer, input: THREE.WebGLRenderTarget | null, output: THREE.WebGLRenderTarget | null) {
    const c = this.eye, t = Math.tan((c.fov * Math.PI) / 360);
    this.u.uCam.value.setFromMatrix4(c.matrixWorld); this.u.uEye.value.copy(c.position); this.u.uTan.value.set(t * c.aspect, t); this.u.uNF.value.set(c.near, c.far);
    this.u.tColor.value = input!.texture;
    this.fullscreenMaterial = this.simple ? this.lite : this.full;
    renderer.setRenderTarget(this.low); renderer.render(this.scene, this.camera);
    this.fullscreenMaterial = this.mix;
    renderer.setRenderTarget(this.renderToScreen ? null : output); renderer.render(this.scene, this.camera);
  }
}
