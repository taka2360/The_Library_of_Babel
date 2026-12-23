import { LAMP_GLSL } from '../../world/lamps';
import { GI_GLSL } from '../gi';
import { SHADOW_GLSL } from '../shadow';
import { REACH_GLSL } from '../reach';
import { MIRROR_GLSL } from '../mirror';
import { PROP_SHADOW_GLSL } from '../propShadow';
import { defs } from './defs.glsl';

// 面の塗りの前置き: 受け取る値と、ノイズ・質感の絵の読み取り・凹凸。

export const common = /* glsl */ `
${defs}
${LAMP_GLSL}
${SHADOW_GLSL}
${REACH_GLSL}
${GI_GLSL}
${PROP_SHADOW_GLSL}
#if PART == 1
${MIRROR_GLSL}
#else
uniform vec4 uMirrorQ;
#endif
uniform vec3 uLamp[2];
uniform float uExposure;
uniform ivec3 uBase;          // 基準の室の番号（室, 階, 回廊）
uniform mediump sampler2DArray uPlates;
uniform float uLampPower;
uniform float uLampEmissive;
uniform int uScatterCount;
uniform float uAmbient;
uniform float uGIGain; // 跳ね返った光の強さ
uniform vec3 uHoverOff;
uniform float uHoverId;
flat varying vec3 vCellOff;
flat varying ivec3 vCI;
flat varying int vRow;
flat varying int vFlags;
varying vec3 vLocal;
varying vec3 vWorld;
varying vec3 vTex;
varying vec3 vN;
varying vec2 vUv;
flat varying vec3 vBook;
flat varying float vMat;
varying vec4 vAO;
flat varying float vSeed;
uniform mediump sampler2DArray uBump; // 質感の絵（textures.ts）: 傾き・高さ・粗さ
uniform mediump sampler2DArray uTone; // 色むら
uniform float uDetail;                // 0 = 低画質（細かな凹凸と手すりの影を省く）

float h11(float p) { p = fract(p * .1031); p *= p + 33.33; p *= p + p; return fract(p); }
float h21(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float h31(vec3 p3) { p3 = fract(p3 * .1031); p3 += dot(p3, p3.zyx + 31.32); return fract((p3.x + p3.y) * p3.z); }
uniform highp sampler3D uNoise;
// 値ノイズ: 格子点の乱数を 3D テクスチャに焼いておき、ハードウェアの線形補間で 1 回の読み出しにする。
// 補間の重みを smoothstep にするため、セル内の位置を歪めてから読む（ハッシュ 8 回 + 7 回の mix と同じ形）。
float vnoise(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return texture(uNoise, (i + f + 0.5) * ${(1 / 64).toFixed(8)}).r;
}
// 1 画素あたりの大きさ（m）と UV の変化量。main の先頭（一様な制御フロー）で求めておく
float gFw;
vec2 gFwUv;
// 位置と UV の、画面の横・縦 1 画素あたりの変化
vec3 gPx, gPy;
vec2 gUx, gUy;
// 質感の絵の読み取り。uv は m 単位、ux, uy = その 1 画素あたりの変化
vec4 gB, gT;
void look(float layer, vec2 size, vec2 uv, vec2 ux, vec2 uy) {
  gB = textureGrad(uBump, vec3(uv / size, layer), ux / size, uy / size);
  gT = textureGrad(uTone, vec3(uv / size, layer), ux / size, uy / size);
  gT.rgb *= 2.0;
}
// 高さの傾き s（uv の向き、m/m）で法線を傾ける
vec3 tilt(vec3 n, vec2 s, vec2 ux, vec2 uy) {
  vec3 a = cross(gPy, n), b = cross(n, gPx);
  float det = dot(gPx, a);
  if (abs(det) < 1e-14) return n;
  vec3 g = (a * dot(s, ux) + b * dot(s, uy)) / det;
  return normalize(n - g * min(1.0, 1.1 / max(length(g), 1e-4)));
}
vec3 bump(vec3 n, float k, vec2 ux, vec2 uy) { return uDetail > 0.5 ? tilt(n, (gB.xy - 0.5) * 2.0 * k, ux, uy) : n; }
// fbm: fw = p の 1 画素あたりの変化量。画素より細かいオクターブは平均値（0.5）へ溶かし、計算も打ち切る。
// 遠くの漆喰や木目がちらつかなくなり、遠景ほど安くなる。
float fbm(vec3 p, float fw) {
  float a = 0.5, s = 0.0;
  for (int i = 0; i < 4; i++) {
    float k = 1.0 - smoothstep(0.35, 0.8, fw);
    if (k <= 0.0) { s += a; break; } // 残りのオクターブの平均の和: 0.5 * (a + a/2 + a/4 …) ≒ a
    s += a * mix(0.5, vnoise(p), k);
    p *= 2.03; fw *= 2.03; a *= 0.5;
  }
  return s;
}
`;
