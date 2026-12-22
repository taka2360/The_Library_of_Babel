import * as THREE from 'three';
import {
  A, P, D, H, CEIL, HALL_HW, SHAFT_A, RAIL_H, SHELF_DEPTH, BOOK_H, PASS_DOOR, STAIR_X, STAIR_Z, STAIR_R, ALPHABET, lampPositions,
} from '../world/layout';
import { FLAG, LAMP_GLSL, type LampField } from '../world/lamps';
import { M, PART_OF, PROP_COLS } from '../world/geo';
import { PATTERN, PUSH } from '../world/anomaly/books';
import { DOOR } from '../world/anomaly/state';
import { PLATE_NR, PLATE_NZ, Signposts } from './plate';
import { LAYERS, createToolingTexture, type MaterialMaps } from './textures';
import { GI_GLSL } from './gi';
import { LampShadows, SHADOW_GLSL } from './shadow';
import { MIRROR_GLSL, type FloorMirror } from './mirror';
import { PROP_SHADOW_GLSL, type PropShadows } from './propShadow';

export const MAX_SCATTER = 24;

const f = (x: number) => x.toFixed(5);

const common = /* glsl */ `
#define A_ ${f(A)}
#define P_ ${f(P)}
#define D_ ${f(D)}
#define H_ ${f(H)}
#define CEIL_ ${f(CEIL)}
#define HHW ${f(HALL_HW)}
#define SHAFT ${f(SHAFT_A)}
#define PD0 ${f(PASS_DOOR.x0)}
#define PD1 ${f(PASS_DOOR.x1)}
#define PDH ${f(PASS_DOOR.h)}
#define STX ${f(STAIR_X)}
#define STZ ${f(STAIR_Z)}
#define STR ${f(STAIR_R)}
${LAYERS.map((l, i) => `#define L_${l.id} ${i}.0\n#define S_${l.id} vec2(${f(l.w)}, ${f(l.h)})`).join('\n')}
`;

// 本の番号・材質・部屋の乱数・セルの位置は面の中で一定の値なので flat で渡す。
// 補間すると画素ごとにごくわずかな誤差が乗り、それをハッシュに通すと増幅されて、
// 一部の本の背が画素ごとに別の色になる縦縞（z-fighting のように見える）になっていた。
//
// 建物も小物も同じシェーダーで描く。小物だけは、置く位置・向き・大きさ・色・動きを表（uProps）から読む（aState.w = 表の番号）。
// 頂点属性にすると、使わない建物の頂点まで毎回読むことになり、目に見えて遅くなる
const vert = /* glsl */ `
${common}
${LAMP_GLSL}
attribute float aMat;
attribute vec3 aBook;
attribute vec4 aAO;           // 隅の暗さと、いちばん開けている向き（bake.ts。焼いていない形では全部 1）
attribute vec4 aCell;        // 室の位置（基準の室から）と乱数
attribute vec4 aState;       // 室の表の列、扉と階段の様子（ビットの和）、室の印（lamps.ts の FLAG）、小物の表の番号（建物は 0）
attribute float aVar;
uniform highp sampler2D uProps; // 小物 1 つにつき 4 つ: 位置 / 向き（四元数）/ 大きさと色 / 浮き沈み・回る速さ・揺れ・動きのずれ
varying vec3 vLocal;
varying vec3 vWorld;
varying vec3 vTex;           // 模様の座標（小物が動いても、模様は流れない）
varying vec3 vN;
varying vec2 vUv;
flat varying vec3 vBook;
flat varying float vMat;
varying vec4 vAO;
flat varying float vSeed;
flat varying vec3 vCellOff;
flat varying ivec3 vCI;      // 基準の室からのずれ（室, 階, 回廊）
flat varying int vRow;       // 表の列
flat varying int vFlags;     // 室の印
// 深度の前処理パスと本描画で gl_Position をビット単位で一致させる（深度テストを LEQUAL で通すため）
invariant gl_Position;

#if defined(PART) && PART == 4
// 背の題。本を開いたときの題（text.ts の spineTitle）と同じ乱数の種を、同じ手順で求める
uniform ivec3 uBase;
flat varying uint vTitle;
uint fnv(uint h, int c) { return (h ^ uint(c)) * 16777619u; }
uint fnvInt(uint h, int n) {
  if (n < 0) { h = fnv(h, 45); n = -n; }
  int d = 1;
  for (int i = 0; i < 9; i++) { if (n / d < 10) break; d *= 10; }
  for (int i = 0; i < 10; i++) { h = fnv(h, 48 + (n / d) % 10); if (d == 1) break; d /= 10; }
  return fnv(h, 124);
}
uint titleSeed(ivec3 room, int id) {
  uint h = fnvInt(fnvInt(fnvInt(2166136261u, room.z), room.x), room.y);
  h = fnvInt(fnvInt(fnvInt(h, id / 160), (id % 160) / 32), id % 32);
  return fnv(fnv(fnv(fnv(fnv(h, 115), 112), 105), 110), 101);
}
#endif

vec3 turnBy(vec4 r, vec3 v) { return v + 2.0 * cross(r.xyz, cross(r.xyz, v) + r.w * v); }
float hash1(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }

// 棚の本の出入り（anomaly/books.ts の PUSH）。1 = いちばん手前まで
float bookPush(int row, int wall, float id, float seed) {
  vec4 a = cellRow(row, 8);
  int m = int(a.x + 0.5);
  if (m == 0) return 0.0;
  vec4 b = cellRow(row, 7);
  float n = mod(id, 160.0), shelf = floor(n / 32.0), vol = mod(n, 32.0);
  float x = (vol + 0.5) / 32.0 * 1.5 - 0.75, y = 0.3 + shelf * 0.48, w = float(wall), ph = 0.0, k = 0.0;
  if (m == ${PUSH.ONE}) k = abs(id - a.z) < 0.5 ? 1.0 : 0.0;
  else if (m == ${PUSH.SOME}) { ph = hash1(vec2(id * 1.7, seed * 91.0)); k = hash1(vec2(id, seed * 311.0)) < a.z ? 0.35 + 0.65 * ph : 0.0; }
  else if (m == ${PUSH.WAVE}) { ph = 0.0; float s = sin((x + w * 1.5) * a.z * 2.2 + y * a.w * 3.0 - uTime * b.z * 1.4); return a.y * (0.5 + 0.5 * s); }
  else if (m == ${PUSH.ROW}) k = abs(shelf - a.z) < 0.5 && (a.w > 3.5 || abs(w - a.w) < 0.5) ? 1.0 : 0.0;
  else if (m == ${PUSH.EVERY}) { ph = w * 0.25 + shelf * 0.1; k = mod(vol + shelf, a.z) < 0.5 ? 1.0 : 0.0; }
  else if (m == ${PUSH.DIAGONAL}) { ph = shelf * 0.12; k = mod(vol + shelf * a.w, a.z) < 0.5 ? 1.0 : 0.0; }
  else if (m == ${PUSH.DISC}) k = smoothstep(b.w, b.w * 0.7, length(vec2(x - a.z, y - a.w)));
  else k = abs(vol - a.z) < 0.5 ? 1.0 : 0.0;
  if (b.z > 0.0) k *= 0.5 + 0.5 * sin(uTime * b.z * 1.6 + ph * 6.2831853);
  return a.y * k;
}

void main() {
  vRow = int(aState.x + 0.5);
  vFlags = int(aState.z + 0.5);
  vCellOff = aCell.xyz;
  vCI = ivec3(floor(aCell.xyz / vec3(P_, H_, D_) + 0.5));
  vec3 q = position, nn = normal;
  vBook = aBook;
  vMat = aMat;
  vTex = position;
  if (aState.w > 0.5) {
    // 小物
    int mat = int(aMat + 0.5), pi = int(aState.w + 0.5);
    ivec2 pt = ivec2((pi % ${PROP_COLS / 4}) * 4, pi / ${PROP_COLS / 4});
    vec4 aOfs = texelFetch(uProps, pt, 0), aRot = texelFetch(uProps, pt + ivec2(1, 0), 0), aDim = texelFetch(uProps, pt + ivec2(2, 0), 0), aAnim = texelFetch(uProps, pt + ivec2(3, 0), 0);
    q *= aDim.xyz; nn = normalize(nn / aDim.xyz);
    vTex = q + aOfs.xyz * 1.7;
    vec4 r = aRot;
    vec3 o = aOfs.xyz;
    if (aAnim.w > 0.0) {
      float ph = aAnim.w * 6.2831853;
      if (mat == ${M.FLAME}) {
        // 炎は先へいくほど揺れ、伸び縮みする
        q.xz += aAnim.z * 2.4 * q.y * vec2(sin(uTime * 2.9 + ph * 3.0), cos(uTime * 2.3 + ph * 2.0));
        q.y *= 1.0 + 1.2 * aAnim.z * sin(uTime * 4.1 + ph * 5.0);
      } else {
        float a = 0.5 * (aAnim.y * uTime + aAnim.z * 4.0 * sin(uTime * 0.7 + ph)), sa = sin(a), ca = cos(a);
        r = vec4(ca * r.x + sa * r.z, ca * r.y + sa * r.w, ca * r.z - sa * r.x, ca * r.w - sa * r.y);
      }
      o.y += aAnim.x * sin(uTime * 0.8 + ph);
    }
    q = o + turnBy(r, q); nn = turnBy(r, nn);
    // 色: 1 以上なら 6 ビットずつ詰めた色、1 未満なら濃淡（本では、どの色の革か）
    if (aDim.w >= 1.0) { float c = aDim.w - 1.0; vec3 u = floor(mod(vec3(c, c / 64.0, c / 4096.0), 64.0)) / 63.0; vBook = u * u * 4.0; }
    else if (mat == ${M.BOOK}) vBook.x = aDim.w;
    else if (mat == ${M.MATTE} || mat == ${M.GLOSS} || mat >= ${M.CLOTH}) vBook *= 0.72 + 0.56 * aDim.w;
    vMat += 32.0;
  } else if (aVar > 0.5) {
    // 建物の部品: 室の様子によって消えたり、動いたりする（geo.ts の PART_OF）
    int tag = int(aVar + 0.5), part = tag / 16, k = tag - part * 16, bits = int(aState.y + 0.5);
    bool show = true;
    if (part == ${PART_OF.SHELF_BOOK}) {
      if ((vFlags & ${FLAG.PUSH}) != 0) {
      float a = bookPush(vRow, k, floor(aBook.x * 640.0 + 0.5), aCell.w);
      q += a * vec3(k == 0 || k == 3 ? -0.5 : 0.5, 0.0, k < 2 ? -0.8660254 : 0.8660254);
      }
    } else if (part == ${PART_OF.STEP}) show = ((bits >> (4 + k)) & 1) == 0;
    else {
      int b = part == ${PART_OF.BED_LEAF} || part == ${PART_OF.BED_ROOM} ? ${DOOR.BED_OPEN} : part == ${PART_OF.WC_LEAF} || part == ${PART_OF.WC_ROOM} ? ${DOOR.WC_OPEN} : part == ${PART_OF.BED_LIGHT} ? ${DOOR.BED_LIGHT} : ${DOOR.WC_LIGHT};
      show = ((bits & b) != 0) == (part > ${PART_OF.WC_LEAF});
    }
    if (!show) { gl_Position = vec4(0.0, 0.0, -2.0, 1.0); return; }
  }
  vec3 w = q + aCell.xyz;
  vLocal = q;
  vWorld = w;
  vN = nn;
  vUv = uv;
  vAO = aAO;
  vSeed = aCell.w;
#if defined(PART) && PART == 4
  vTitle = aBook.z >= 1.0 && aBook.z < 2.0 ? titleSeed(uBase + vCI, aState.w > 0.5 ? int(aState.w) % 640 : int(aBook.x * 640.0 + 0.5)) : 0u;
#endif
  gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
}
`;

// 材質の組（PART）。水と鏡の計算は、使わない面でもシェーダーにあるだけで全体を 2 割ほど遅くするので、
// 必要な面だけに持たせる。面の振り分けは streaming.ts の splitParts
// 同じ理由で、異変のない室（ほとんどの室）は、模様・塗り・積もるもの・ランプでない光を省いた版（PLAIN）で描く。
//   0: 木・漆喰・石・布など  1: 床（水の反射と、積もるもの）  2: 鏡・銘板・扉の下の光・炎  3: 金属（まわりの映り込み）  4: 本
export const PARTS = 5;
export const partOf = (mat: number) => mat === M.FLOOR ? 1 : mat === M.MIRROR || mat === M.PLATE || mat === M.GLOW || mat === M.FLAME ? 2 : mat === M.BRASS || mat === M.METAL ? 3 : mat === M.BOOK || mat === M.BOOKWALL ? 4 : 0;

const frag = /* glsl */ `
${common}
${LAMP_GLSL}
${SHADOW_GLSL}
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

// ── 開口部の可視判定（全室同一構造なので、壁はすべて既知の平面上にある）──
float apX(vec3 q) { // 室とホールの境界 x = kP ± A。開口はホールの幅と天井の高さ
  float zz = q.z - D_ * floor(q.z / D_ + 0.5);
  float yy = q.y - H_ * floor(q.y / H_);
  return smoothstep(HHW, HHW - 0.12, abs(zz)) * smoothstep(CEIL_ - 0.02, CEIL_ - 0.2, yy);
}
float apZ(vec3 q) { // ホールの側壁 z = ±HHW。小扉だけが開いている（ホール以外の場所では判定しない）
  float xx = q.x - P_ * floor(q.x / P_);
  if (xx < A_ || xx > P_ - A_) return 1.0;
  float c = 0.5 * (PD0 + PD1), hw = 0.5 * (PD1 - PD0);
  float yy = q.y - H_ * floor(q.y / H_);
  return smoothstep(hw, hw - 0.08, abs(xx - c)) * smoothstep(PDH, PDH - 0.15, yy);
}
float apY(vec3 q) { // スラブ。換気孔と階段の吹き抜けだけが開いている
  vec2 r = vec2(q.x - P_ * floor(q.x / P_ + 0.5), q.z - D_ * floor(q.z / D_ + 0.5));
  float m = max(abs(r.x), max(abs(dot(r, vec2(0.5, 0.8660254))), abs(dot(r, vec2(0.5, -0.8660254)))));
  float shaft = smoothstep(SHAFT, SHAFT - 0.15, m);
  vec2 s = vec2(q.x - P_ * floor(q.x / P_) - STX, r.y - STZ);
  float stair = smoothstep(STR, STR - 0.2, length(s)) * 0.5;
  return max(shaft, stair);
}
// 面そのものが判定平面の上にあるとき（ホールの側壁など）は、その平面を「横切る」とみなさない。
// 補間誤差で t がわずかに正負へ揺れ、壁に横縞の影が出ていた。
float crossX(vec3 p, vec3 d, float c) { float t = (c - p.x) / d.x; return (t > 0.0 && t < 1.0 && abs(c - p.x) > 0.004) ? apX(p + d * t) : 1.0; }
float crossZ(vec3 p, vec3 d, float c) { float t = (c - p.z) / d.z; return (t > 0.0 && t < 1.0 && abs(c - p.z) > 0.004) ? apZ(p + d * t) : 1.0; }
float crossY(vec3 p, vec3 d, float c) { float t = (c - p.y) / d.y; return (t > 0.0 && t < 1.0 && abs(c - p.y) > 0.004) ? apY(p + d * t) : 1.0; }

float visibility(vec3 p, vec3 l) {
  vec3 d = l - p;
  float v = 1.0;
  // 塞がれやすい順に調べ、見えないと分かったら打ち切る（結果は全部掛け合わせたときと同じ）。
  // 上下の階のランプはほとんどスラブで遮られるので、スラブから。
  v *= crossY(p, d, CEIL_ + 0.2); v *= crossY(p, d, -0.2);
  v *= crossY(p, d, CEIL_ + 0.2 + H_); v *= crossY(p, d, -0.2 - H_);
  if (v <= 0.001) return 0.0;
  v *= crossX(p, d, -A_);      v *= crossX(p, d, A_);
  v *= crossX(p, d, -P_ - A_); v *= crossX(p, d, -P_ + A_);
  v *= crossX(p, d, P_ - A_);  v *= crossX(p, d, P_ + A_);
  if (v <= 0.001) return 0.0;
  v *= crossZ(p, d, HHW); v *= crossZ(p, d, -HHW);
  v *= crossZ(p, d, D_ - HHW); v *= crossZ(p, d, -D_ + HHW);
  return v;
}

#if PART == 2
// ── ホールの道標 ── x = 刻んだ字の濃さ、y = 浮き彫りの高さ。描いてあるのは近くのホールだけ（plate.ts の rebase と一致させる）
vec2 signpost(vec2 uv) {
  if (vCI.z != 0 || vCI.x < -2 || vCI.x > 1 || abs(vCI.y) > 1 || (vCI.y != 0 && (vCI.x < -1 || vCI.x > 0))) return vec2(0.0);
  ivec3 id = uBase + vCI;
  int k = ((id.x % ${PLATE_NR}) + ${PLATE_NR}) % ${PLATE_NR} + ${PLATE_NR} * (((id.y % ${PLATE_NZ}) + ${PLATE_NZ}) % ${PLATE_NZ});
  return textureLod(uPlates, vec3(uv, float(k)), log2(max(max(gFwUv.x * 1024.0, gFwUv.y * 512.0) * 0.62, 1.0))).rg;
}
#endif

// f0 = 正面から見たときの反射の色、rough = 粗さ、env = まわりの映り込みの強さ
struct Surf { vec3 albedo; vec3 f0; float rough; vec3 n; float emissive; float wet; vec3 glow; float env; };
#if PART == 4

vec3 leather(float hsh) { // どれも時を経た革。色の違いは、褪せ方の違いほどしかない
  float k = floor(hsh * 11.0);
  vec3 c = vec3(0.122, 0.074, 0.046);               // 仔牛の茶
  if (k < 1.0) c = vec3(0.118, 0.050, 0.035);       // 褪せた牛血色
  else if (k < 2.0) c = vec3(0.176, 0.118, 0.068);  // 黄土
  else if (k < 3.0) c = vec3(0.092, 0.080, 0.051);  // 枯れたオリーブ
  else if (k < 4.0) c = vec3(0.058, 0.061, 0.047);  // 黒ずんだ緑
  else if (k < 5.0) c = vec3(0.075, 0.070, 0.067);  // 灰
  else if (k < 6.0) c = vec3(0.046, 0.038, 0.032);  // 黒
  else if (k < 7.0) c = vec3(0.290, 0.240, 0.168);  // 羊皮紙
  else if (k < 8.0) c = vec3(0.148, 0.090, 0.054);  // 明るい茶
  return c;
}

// ── 背表紙の仕立て ── 題の字は text.ts の spineTitle と同じ（mulberry32 の k 番目の値）
flat varying uint vTitle;
uniform sampler2D uTool; // 字と箔押しの飾り（textures.ts）
float titleRnd(int k) {
  uint a = vTitle + uint(k + 1) * 0x6d2b79f5u, t = (a ^ (a >> 15u)) * (1u | a);
  t = (t + ((t ^ (t >> 7u)) * (61u | t))) ^ t;
  return min(float((t ^ (t >> 14u)) >> 8u) / 16777216.0, 0.99999);
}
// 升 k の中の位置 c（-0.5..0.5）の濃さ。m = 升 1 つの大きさ(m)
float tool(int k, vec2 c, float m) {
  if (abs(c.x) > 0.49 || abs(c.y) > 0.49) return 0.0;
  vec2 uv = (vec2(float(k % 8), 3.0 - float(k / 8)) + c + 0.5) / vec2(8.0, 4.0);
  return textureLod(uTool, uv, max(0.0, log2(gFw / m * 128.0 * 1.1))).r;
}
// 幅 w の線（距離 d）。画素より細くなったら薄める
float line(float d, float w) { float px = gFw; return smoothstep(0.5 * w + 0.7 * px, max(0.5 * w - 0.7 * px, 0.0), abs(d)) * w / max(w, px); }

struct Spine { float gilt; float label; float ink; float rise; float slope; float blind; };
// q = 背の左下からの位置(m)、sz = 背の幅と高さ、st = 仕立て（0..4）
Spine spineOf(vec2 q, vec2 sz, int st, float h1, float h2) {
  Spine r = Spine(0.0, 0.0, 0.0, 0.0, 0.0, 0.0);
  float x = q.x - 0.5 * sz.x, n = 4.0 + floor(h1 * 3.0); // 綴じ帯の数
  float lo = 0.085 * sz.y, len = 0.83 * sz.y, ch = len / (n - 1.0), t = (q.y - lo) / ch;
  float k = clamp(floor(t + 0.5), 0.0, n - 1.0), dy = (t - k) * ch;
  bool raised = st < 3;
  if (raised) {
    float a = clamp(dy / 0.0044, -1.0, 1.0);
    r.rise = 0.5 + 0.5 * cos(a * 3.14159);
    r.slope = -0.62 * sin(a * 3.14159);
    r.gilt = st == 2 ? 0.0 : max(line(abs(dy) - 0.0062, 0.0008), st == 0 ? line(abs(dy) - 0.0080, 0.0004) : 0.0);
    r.blind = line(abs(dy) - 0.0062, 0.0012);
    if (st == 0) r.gilt = max(r.gilt, r.rise * smoothstep(0.35, 0.5, abs(fract((x + dy) * 400.0) - 0.5) * 2.0) * smoothstep(0.0016, 0.0006, gFw) * 0.7);
  } else r.gilt = max(line(abs(dy) - 0.0016, 0.0009), st == 3 ? line(dy, 0.0006) : 0.0) * (k == 0.0 || k == n - 1.0 || k == n - 2.0 ? 1.0 : 0.0);
  r.gilt = max(r.gilt, line(min(q.y - 0.0045, sz.y - 0.0045 - q.y), 0.0012) * (st == 2 ? 0.0 : 1.0));
  float c = floor(t), yc = (t - c - 0.5) * ch;
  if (t < 0.0 || t >= n - 1.0) return r;
  if (c == n - 2.0) { // 題の札
    float hy = ch * 0.5 - (raised ? 0.0098 : 0.005), hx = sz.x * 0.44;
    float in_ = smoothstep(gFw, -gFw, max(abs(x) - hx, abs(yc) - hy));
    if (st != 3 && st != 4) { r.label = in_; r.gilt = max(r.gilt, max(line(max(abs(x) - hx, abs(yc) - hy) + 0.0014, 0.0007), 0.0)); }
    int len_ = 3 + int(titleRnd(0) * 12.0);
    float pw = 0.0066, cols = max(3.0, floor((hx * 2.0 - 0.004) / pw)); pw = min((hx * 2.0 - 0.004) / min(cols, float(len_)), 0.0092);
    float rows = ceil(float(len_) / cols), ph = min(pw * 1.28, (hy * 2.0 - 0.005) / rows);
    float ry = (rows * 0.5 * ph - yc) / ph, row = floor(ry);
    if (row >= 0.0 && row < rows) {
      float m = min(cols, float(len_) - row * cols), cx = x / pw + m * 0.5, col = floor(cx);
      if (col >= 0.0 && col < m) r.ink = tool(int(titleRnd(1 + int(row * cols + col)) * 22.0), vec2(fract(cx) - 0.5, 0.5 - fract(ry)) * vec2(1.0, ph / pw / 1.12), pw);
    }
  } else if (st < 2) { // 区画ごとの箔押し
    float m = min(sz.x * 0.62, ch - (raised ? 0.022 : 0.012));
    r.gilt = max(r.gilt, tool(24 + int(h2 * 8.0), vec2(x, yc) / m, m) * (st == 0 ? 1.0 : 0.9));
    if (st == 0) {
      vec2 cr = vec2(sz.x * 0.40, ch * 0.5 - 0.0115) - abs(vec2(x, yc)); // 四隅の小花
      r.gilt = max(r.gilt, tool(25, (cr - 0.0035) / 0.0085, 0.0085));
    }
  } else if (st == 2) r.blind = max(r.blind, tool(24 + int(h2 * 8.0), vec2(x, yc) / (sz.x * 0.6), sz.x * 0.6) * 0.8);
  return r;
}
#ifndef PLAIN
// 棚に浮かぶ模様（anomaly/books.ts の PATTERN）。0 = 下地のまま、1 = 模様の色。w = 壁、b = 巻、x, y = 棚の上の位置(m)
float spinePattern(vec4 a, float p2, float w, float shelf, float b, float x, float y) {
  int m = int(a.y + 0.5);
  float p0 = a.z, p1 = a.w, id = w * 160.0 + shelf * 32.0 + b, yy = y - 1.3;
  if (m == ${PATTERN.ONE}) return abs(id - p0) < 0.5 ? 1.0 : 0.0;
  if (m == ${PATTERN.SOME}) return h21(vec2(id * 1.91, vSeed * 577.0)) < p0 ? 1.0 : 0.0;
  if (m == ${PATTERN.STRIPE}) return step(fract((b + 0.5) / p0), p1);
  if (m == ${PATTERN.ROWS}) return mod(shelf + p0, p1) < 0.5 ? 1.0 : 0.0;
  if (m == ${PATTERN.ACROSS}) { float t = clamp(x / 1.5 + 0.5, 0.0, 1.0); return pow(p0 > 0.5 ? 1.0 - t : t, p1); }
  if (m == ${PATTERN.DOWN}) { float t = clamp((y - 0.2) / 2.2, 0.0, 1.0); return pow(p0 > 0.5 ? t : 1.0 - t, p1); }
  if (m == ${PATTERN.CHECK}) return mod(floor(b / p0) + shelf, 2.0) < 0.5 ? 1.0 : 0.0;
  if (m == ${PATTERN.DIAGONAL}) return mod(b + shelf * p1, p0) < p0 * 0.42 ? 1.0 : 0.0;
  if (m == ${PATTERN.DISC}) return step(length(vec2(x - p0, y - p1)), p2);
  if (m == ${PATTERN.RING}) return step(abs(length(vec2(x - p0, yy)) - p1), p2 * 0.5);
  if (m == ${PATTERN.WALL}) return abs(w - p0) < 0.5 || (p1 > 0.5 && abs(mod(p0 + 2.0, 4.0) - w) < 0.5) ? 1.0 : 0.0;
  if (m == ${PATTERN.PATCHES}) { vec3 q = vec3(x + w * 7.3, y * 1.2, vSeed * 51.0) * p1 * 1.6; return smoothstep(0.0, 0.05, vnoise(q) * 0.7 + vnoise(q * 2.7) * 0.3 - mix(0.72, 0.3, p0)); }
  if (m == ${PATTERN.HEXAGON}) { float d = max(abs(x), abs(x) * 0.5 + abs(yy) * 0.8660254); return p1 < 0.09 ? step(d, p0) : step(abs(d - p0), p1 * 0.5); }
  if (m == ${PATTERN.WAVE}) return step(abs(yy - p0 * sin((x + w * 1.5) * p1)), p2);
  if (m == ${PATTERN.COLUMN}) return b >= p0 - 0.5 && b < p0 + p1 - 0.5 ? 1.0 : 0.0;
  return min(abs(x), abs(yy)) < p0 ? 1.0 : 0.0; // CROSS
}
// 棚の本の背の色。返り値の w = 模様の濃さ
vec4 spineColor(float hsh, float w, float shelf, float b, float x, float y, out vec3 emit, out float titled) {
  vec4 a = cellRow(vRow, 4), e = cellRow(vRow, 5);
  float j = 0.86 + 0.28 * fract(hsh * 37.0);
  vec3 c = a.x > 0.5 ? e.rgb * j : leather(hsh);
  emit = vec3(0.0); titled = 0.0;
  float dyed = a.x > 0.5 ? 1.0 : 0.0;
  if (a.y < 0.5) return vec4(c, dyed);
  float m = spinePattern(a, e.w, w, shelf, b, x, y);
  vec4 k = cellRow(vRow, 6);
  if (int(a.y + 0.5) == ${PATTERN.SOME} && a.w > 0.5) { titled = 1.0; emit = k.rgb * k.a * m; return vec4(c, dyed); } // 題だけが光る
  emit = k.rgb * k.a * m;
  return vec4(mix(c, k.rgb * j, m), max(dyed, m));
}
#endif
#endif

#if PART == 1
// 床の敷石。どの室も同じ一種類の石を、換気孔を囲む六角の輪に敷く。id = 石の番号、e = 目地までの距離
struct Slab { vec2 id; float e; };
Slab slabs(vec2 q) {
  Slab t = Slab(vec2(0.0), 9.0);
  if (q.x < A_ && abs(q.y) < 4.4) {
    // 閲覧室: 五重の輪。輪ごとに目地をずらし、六角の角で留めに継ぐ
    vec3 k = abs(vec3(q.x, 0.5 * q.x + 0.8660254 * q.y, 0.5 * q.x - 0.8660254 * q.y));
    float hx = max(k.x, max(k.y, k.z)), an = atan(q.y, q.x), sec = floor(an / 1.0471976 + 0.5), da = an - sec * 1.0471976;
    float c = (hx - 1.435) / 0.433, ring = clamp(floor(c), 0.0, 4.0), m = c - ring;
    float half_ = hx * 0.5773503, n = 2.0 + floor(ring * 0.75), u = (length(q) * sin(da) / half_ * 0.5 + 0.5) * n + (ring == 1.0 ? 0.5 : 0.0), f = fract(u);
    t.id = vec2(sec * 7.0 + ring, floor(u) + ring * 11.0);
    t.e = min(min(m, 1.0 - m) * 0.433, min(min(f, 1.0 - f) * 2.0 * half_ / n, (0.5235988 - abs(da)) * length(q)));
  } else if (abs(q.y) < HHW || q.x < A_ + 2.0) {
    // ホール: 吹き抜けを囲む輪と、その外の布敷き
    vec2 c = q - vec2(STX, STZ); float rs = length(c);
    if (rs < 1.32) { float a = atan(c.y, c.x) * 2.2281692, f = fract(a); t.id = vec2(77.0, floor(a)); t.e = min(1.32 - rs, min(f, 1.0 - f) * rs * 0.4487990); }
    else {
      float z = (q.y + HHW) / 0.6, r = floor(z), m = z - r, x = (q.x - A_) / 1.0 + 0.5 * mod(r, 2.0), f = fract(x);
      t.id = vec2(floor(x) + 101.0, r); t.e = min(rs - 1.32, min(min(m, 1.0 - m) * 0.6, min(f, 1.0 - f)));
    }
    t.e = min(t.e, min(q.x - A_, ${f(P - A)} - q.x));
  } else {
    // 横通路: 大きな石を一列
    float z = (q.y - HHW) / 0.6625, m = fract(z);
    t.id = vec2(floor(z), 200.0); t.e = min(m, 1.0 - m) * 0.6625;
  }
  return t;
}
// 床の水。0 = 乾いた石、1 = 水の膜。室の境い目では必ず乾かして、隣の室と継ぎ目が出ないようにする
// 返り値: x = 水、y = 積もるもの
vec2 wetness(vec3 p, vec4 g, vec4 cov) {
  if (g.x <= 0.02 && g.w <= 0.02) return vec2(0.0);
  float border = smoothstep(0.0, 1.1, min(p.x + 3.6, 7.6 - p.x)) * (p.z > HHW && p.x > A_ + 2.0 ? smoothstep(0.0, 1.0, min(p.z - HHW, D_ - HHW - p.z)) : 1.0);
  vec2 r = vec2(0.0);
  if (g.x > 0.02) {
    vec2 q = p.xz * g.y;
    float n = vnoise(vec3(q.x * 0.55, 3.7, q.y * 0.55)) * 0.7 + vnoise(vec3(q.x * 1.7, 9.1, q.y * 1.7)) * 0.3;
    float cover = (g.x >= 1.0 ? 1.0 : g.x * 0.68) * border; // 1 以上は一面の水、それ未満は水たまり
    r.x = smoothstep(1.0 - cover, 1.0 - cover + 0.07, n);
  }
#ifndef PLAIN
  if (g.w > 0.02) {
    vec2 q = p.xz * cov.w + 17.0;
    // 隅や縁石のきわほど厚く積もる
    float edge = smoothstep(1.0, 0.0, abs(max(abs(p.x), max(abs(dot(p.xz, vec2(0.5, 0.8660254))), abs(dot(p.xz, vec2(0.5, -0.8660254))))) - (p.x > A_ ? 9.0 : 3.1))) * 0.16;
    float n = vnoise(vec3(q.x * 0.9, 5.3, q.y * 0.9)) * 0.6 + vnoise(vec3(q.x * 3.1, 2.1, q.y * 3.1)) * 0.28 + vnoise(vec3(q.x * 11.0, 7.7, q.y * 11.0)) * 0.12 + edge;
    float f = min(g.w, 1.4) * border;
    r.y = smoothstep(1.0 - f, 1.0 - f + 0.28, n);
  }
#endif
  return r;
}
#endif

// p = 室の中の位置、tp = 模様の座標
Surf surface(int mat, bool prop, vec3 p, vec3 tp, vec3 n, vec3 V) {
  Surf s;
  s.albedo = vec3(0.0); s.f0 = vec3(0.04); s.rough = 0.7; s.n = n; s.emissive = 0.0; s.wet = 0.0; s.glow = vec3(0.0); s.env = 1.0;
#if PART == 0
  if (mat == 0 || mat == 7) { // 漆喰・天井
    look(L_PLASTER, S_PLASTER, vUv, gUx, gUy);
    s.albedo = vec3(0.330, 0.298, 0.250) * gT.rgb; s.env = 0.4;
    if (mat == 7 && !prop) { // 絶え間なく灯る実の上には、煤が溜まる
      vec2 a = p.xz - uLamp[0].xz, b = p.xz - uLamp[1].xz;
      float soot = exp(-dot(a, a) * 3.6) + exp(-dot(b, b) * 3.6);
      s.albedo *= vec3(0.86) * mix(vec3(1.0), vec3(0.40, 0.36, 0.31), clamp(soot * (0.62 + 0.5 * gT.a), 0.0, 1.0));
    }
    // 湿った区域では、壁の裾と天井に染みが浮く
    float st = smoothstep(0.50, 0.68, gT.a * 0.75 + 0.12 + 0.2 * (fbm(p * 1.3, gFw * 1.3) - 0.5) + (mat == 7 ? 0.0 : 0.16 * smoothstep(1.6, 0.0, p.y)));
    s.albedo *= mix(vec3(1.0), vec3(0.60, 0.57, 0.50), st * min(cellRow(vRow, 1).x, 1.0) * 0.8);
    s.n = bump(n, 1.3, gUx, gUy); s.rough = gB.a;
  } else if (mat == 1 || mat == 8) { // 木: 木目は v の向き。古い蝋引きの艶
    look(L_WOOD, S_WOOD, vUv, gUx, gUy);
    vec3 base = mat == 1 ? vec3(0.104, 0.062, 0.038) : vec3(0.066, 0.042, 0.029);
    s.albedo = base * gT.rgb * (0.72 + 0.56 * vnoise(vec3(vUv * 0.45, 3.5)));
    // 手や靴の触れる低いところと角は、艶が落ちて白っぽく擦れる
    float worn = prop ? 0.0 : smoothstep(0.55, 0.0, p.y) * smoothstep(0.45, 0.75, gT.a);
    s.albedo = mix(s.albedo, s.albedo * 1.25 + 0.012, worn * 0.6);
    s.n = bump(n, 1.3, gUx, gUy); s.rough = clamp(gB.a + worn * 0.16, 0.16, 1.0); s.f0 = vec3(0.045);
  } else if (mat == 4) { // ランプ
    s.emissive = 1.0;
#ifndef PLAIN
  } else if (mat == 13) { // つやのない面。色は形のほうが持つ
    look(L_STONE, S_STONE * 3.0, vUv, gUx, gUy);
    s.albedo = vBook * (0.82 + 0.36 * fbm(vec3(vUv * 26.0, 4.0), gFw * 26.0)); s.n = bump(n, 0.25, gUx, gUy); s.rough = 0.85; s.env = 0.3;
  } else if (mat == 14) { // つやのある面（釉薬・漆・ガラス）
    look(L_HIDE, S_HIDE * 3.0, vUv, gUx, gUy);
    s.albedo = vBook * mix(1.0, gT.a * 1.6 + 0.2, 0.22); s.rough = 0.16 + 0.14 * gB.a; s.f0 = vec3(0.05); s.env = 1.4;
  } else if (mat == ${M.CLOTH}) {
    look(L_CLOTH, S_CLOTH, vUv, gUx, gUy);
    s.albedo = vBook * gT.rgb * 1.15; s.n = bump(n, 0.55, gUx, gUy); s.rough = 0.95; s.f0 = vec3(0.03);
    s.albedo *= 1.0 + 0.9 * pow(1.0 - max(dot(n, V), 0.0), 3.0); // 毛羽の縁の明るさ
  } else if (mat == ${M.WAX}) { // 蝋: 上のほうほど、炎の光が中まで沁みる
    s.albedo = vBook * (0.92 + 0.16 * vnoise(tp * 60.0)); s.rough = 0.42; s.f0 = vec3(0.045);
    s.glow = vBook * vec3(1.0, 0.50, 0.20) * 0.05 * smoothstep(0.86, 1.0, vUv.y);
  } else if (mat == ${M.HIDE}) {
    look(L_HIDE, S_HIDE, vUv, gUx, gUy);
    s.albedo = vBook * gT.rgb; s.n = bump(n, 0.9, gUx, gUy); s.rough = gB.a * 0.85; s.f0 = vec3(0.045);
#endif
  } else { // 石
    vec2 u = vUv;
    look(L_STONE, S_STONE, u, gUx, gUy);
    s.albedo = vec3(0.255, 0.230, 0.193) * gT.rgb;
    s.n = bump(n, 1.1, gUx, gUy); s.rough = gB.a; s.env = 0.5;
  }
#ifndef PLAIN
  // 塗られた室: 漆喰・木・石の色だけを変え、木目や染みの濃淡は残す
  if ((vFlags & ${FLAG.LOOK}) != 0 && !prop && mat != 2 && mat != 3 && mat != 4 && mat != 9 && mat < 13) {
    vec4 pt = cellRow(vRow, 0);
    if (pt.a > 0.0) {
      float ref = mat == 1 ? 0.072 : mat == 8 ? 0.040 : mat == 7 ? 0.25 : mat == 0 ? 0.30 : 0.23;
      s.albedo = mix(s.albedo, pt.rgb * clamp(0.35 + 0.65 * dot(s.albedo, vec3(0.2126, 0.7152, 0.0722)) / ref, 0.4, 1.5) * (mat == 8 ? 0.8 : 1.0), pt.a);
    }
  }
#endif
#elif PART == 1
  { // 床石
    vec4 g = cellRow(vRow, 1), cov = cellRow(vRow, 2);
    vec2 q = p.xz, qx = gPx.xz, qy = gPy.xz;
    Slab t = slabs(q);
    // 石ごとに、柄の向きと位置を変える
    float h1 = h21(t.id + vSeed * 31.0), h2 = h21(t.id * 1.7 + vSeed * 57.0 + 5.0), ta = floor(h1 * 6.0) * 1.0472, tc = cos(ta), ts = sin(ta);
    mat2 tm = mat2(tc, ts, -ts, tc);
    vec2 u = tm * q, ux = tm * qx, uy = tm * qy;
    look(L_MARBLE, S_MARBLE, u + vec2(h1, h2) * 13.0, ux, uy);
    vec3 c = vec3(0.138, 0.121, 0.101) * gT.rgb * (0.80 + 0.36 * h2) * mix(vec3(1.0), vec3(1.05, 0.99, 0.91), h1);
    c = mix(c, vec3(0.205, 0.180, 0.148), gT.a * 0.34);
    float far = smoothstep(0.010, 0.05, gFw), px = max(gFw, 1e-4);
    c = mix(c, vec3(0.138, 0.121, 0.101), 0.75 * smoothstep(0.05, 0.16, gFw)); // 遠くでは、石の境い目を溶かす
    float joint = clamp((0.0014 - t.e) / px + 0.5, 0.0, 1.0) * min(1.0, 0.0028 / px) * (1.0 - far);
    s.albedo = c * (1.0 - 0.7 * joint);
    s.n = bump(n, 1.0, ux, uy);
    if (uDetail > 0.5) s.n = normalize(s.n + vec3(h1 - 0.5, 0.0, h2 - 0.5) * 0.007); // 石ごとのごくわずかな傾き。映り込みが石の境でずれる
    // 歩く道筋は磨かれ、縁と隅は曇る
    float hx = max(abs(q.x), max(abs(0.5 * q.x + 0.8660254 * q.y), abs(0.5 * q.x - 0.8660254 * q.y)));
    s.rough = clamp(gB.a + 0.10 * smoothstep(0.35, 1.0, abs(hx - 2.25)) * step(q.x, A_) + 0.4 * joint, 0.08, 1.0);
    s.f0 = vec3(0.048);
    vec2 wc = n.y > 0.5 ? wetness(p, g, cov) : vec2(0.0);
    s.albedo = mix(s.albedo, cov.rgb * (0.8 + 0.4 * fbm(p * 19.0, gFw * 19.0)), wc.y);
    s.rough = mix(s.rough, 0.95, wc.y); s.n = normalize(mix(s.n, n, 0.6 * wc.y));
    s.wet = wc.x;
    s.albedo *= mix(1.0, 0.42, smoothstep(0.0, 0.5, s.wet));
    s.n = normalize(mix(s.n, n, s.wet)); s.env = 1.0 - s.wet; s.f0 *= 1.0 - s.wet;
  }
#elif PART == 3
  { // 金属。くぼみほど緑青や煤が残り、手の触れるところは磨かれている
    look(L_METAL, S_METAL, vUv, gUx, gUy);
    float pat = gT.a, held = 0.0;
#ifndef PLAIN
    if (mat == ${M.METAL}) { s.f0 = vBook * gT.rgb; s.albedo = vBook * 0.10 * pat; s.rough = clamp(gB.a + 0.08, 0.1, 1.0); pat *= 0.35; }
    else
#endif
    {
      held = prop ? 0.35 : p.x < A_ ? smoothstep(${f(RAIL_H - 0.035)}, ${f(RAIL_H)}, p.y) * smoothstep(${f(RAIL_H + 0.035)}, ${f(RAIL_H + 0.02)}, p.y) : 0.0;
      pat = clamp(pat * (0.72 - 0.66 * held) + 0.22 * (1.0 - vAO.x), 0.0, 1.0);
      s.f0 = mix(mix(vec3(0.40, 0.285, 0.155), vec3(0.62, 0.44, 0.23), held) * gT.rgb, vec3(0.095, 0.074, 0.050), pat * 0.85); // 古びた青銅
      s.albedo = mix(vec3(0.0), vec3(0.050, 0.050, 0.034), pat);
      s.rough = clamp(mix(gB.a, 0.23, 0.92 * held), 0.17, 1.0); // 手で磨かれた所は、むらなく滑らか
    }
    s.n = bump(n, 0.6 - 0.48 * held, gUx, gUy);
    s.rough = max(s.rough, 0.75 * smoothstep(0.0015, 0.010, gFw)); // 遠くの細い桟が、きらきら明滅しないように
  }
#elif PART == 4
  if (mat == 2) { // 本
    float id = floor(vBook.x * 640.0 + 0.5);
    float hb = h21(vec2(id * 1.37 + 0.11, vSeed * 917.0 + 3.0));
    float hb2 = h21(vec2(id * 3.11, vSeed * 211.0 + 9.0)), hb3 = h21(vec2(id * 5.3 + 1.0, vSeed * 431.0 + 2.0)), hb4 = h21(vec2(id * 7.7 + 4.0, vSeed * 97.0 + 6.0));
#ifndef PLAIN
    if (prop) { hb = fract(vBook.x * 7.13 + 0.03); hb2 = fract(vBook.x * 31.7); hb3 = fract(vBook.x * 57.3); hb4 = fract(vBook.x * 91.1); }
#endif
    vec3 emit = vec3(0.0); float titled = 0.0, dyed = 0.0, gild = 1.0;
    vec3 c;
    int kind = int(vBook.z + 0.001);
    float aspect = max(fract(vBook.z + 0.0005) * 0.5, 0.08);
#ifdef PLAIN
    c = leather(hb);
#else
    if (prop || (vFlags & ${FLAG.LOOK}) == 0) c = leather(prop ? vBook.x : hb);
    else {
      float w = floor(id / 160.0), nn = id - w * 160.0, shelf = floor(nn / 32.0), b = nn - shelf * 32.0;
      vec4 sc = spineColor(hb, w, shelf, b, (b + 0.5) / 32.0 * 1.5 - 0.75, 0.3 + shelf * 0.48, emit, titled);
      vec4 rv = cellRow(vRow, 7);
      c = sc.rgb; dyed = sc.a; gild = rv.y;
      // 背を向けて差してある本は、小口が見える
      if (rv.x > 0.0 && kind == 1 && h21(vec2(id * 2.3, vSeed * 733.0)) < rv.x) kind = 5;
    }
#endif
    float wear = vBook.y, light = dot(c, vec3(0.333));
    c *= 0.78 + 0.44 * hb2;
    c = mix(c, vec3(dot(c, vec3(0.333))), (0.16 + wear * 0.26) * (1.0 - 0.75 * dyed));
    s.rough = 0.55;
    if (kind == 1) { // 背表紙
      vec2 sz = vec2(aspect, 1.0) * ${f(BOOK_H)}, q = vUv * sz, ux = gUx * sz, uy = gUy * sz;
      bool vellum = light > 0.2 && dyed < 0.5;
      int st = vellum ? 4 : hb3 < 0.92 ? 2 : 1; // どれも同じ仕立て: 五つの帯と、空押しの飾りと、題の札。まれに、帯に箔の残るもの
      if (st == 3) look(L_CLOTH, S_CLOTH, q, ux, uy); else look(L_HIDE, S_HIDE, q + vec2(hb, hb2) * 3.0, ux, uy);
      vec4 tone = gT, tex = gB;
      Spine sp = spineOf(q, sz, st, 0.5, hb4);
      // 擦り切れ: 継ぎ目・天地・帯の頂が、下地の色まで擦れる
      float ex = min(vUv.x, 1.0 - vUv.x), ey = min(q.y, sz.y - q.y);
      float rub = clamp(smoothstep(0.10, 0.0, ex) * 0.7 + smoothstep(0.011, 0.0, ey) + sp.rise * 0.55, 0.0, 1.0) * smoothstep(0.35, 0.75, tone.a + wear * 0.45 - 0.08);
      float flake = smoothstep(0.20, 0.42, tone.a + 0.35 * (1.0 - wear)); // 箔の剥げ
      vec3 lab = hb4 < 0.3 ? vec3(0.070, 0.022, 0.016) : vec3(0.026, 0.021, 0.018);
      lab = mix(lab, c * 0.55, dyed);
      c *= tone.rgb;
      if (st != 3) c = mix(c, c * 1.9 + vec3(0.045, 0.034, 0.022), rub * 0.75);
      float on = min(gild, 1.0), over = min(0.35 + gild, 1.0);
      c = mix(c, lab * tone.rgb, sp.label * on);
      c *= 1.0 - 0.45 * sp.blind * (st == 2 ? 1.0 : 0.35);
      float ink = sp.ink * on;
      float gilt = max(sp.gilt * over, st == 4 ? 0.0 : ink) * flake * (1.0 - 0.7 * rub);
      if (st == 4) c = mix(c, vec3(0.055, 0.032, 0.02), max(ink, sp.gilt * 0.6) * 0.85);
      vec3 gold = mix(vec3(0.86, 0.58, 0.22), vec3(0.55, 0.36, 0.15), wear * 0.7);
      s.f0 = mix(vec3(0.045), gold, st == 4 ? 0.0 : gilt);
      s.rough = mix(st == 3 ? 0.9 : clamp(tex.a + 0.05 * wear, 0.25, 0.9), 0.30 + 0.12 * wear, gilt);
      c = mix(c, gold * 0.24, st == 4 ? 0.0 : gilt);
      s.glow = emit * (titled > 0.5 ? ink * 1.8 + sp.label * 0.06 : 0.55 + 0.45 * vUv.y);
      gB = tex; s.n = bump(n, st == 3 ? 0.4 : 0.8, ux, uy);
      if (uDetail > 0.5) s.n = tilt(s.n, vec2(0.0, sp.slope * smoothstep(0.004, 0.0012, gFw)), ux, uy);
    } else if (kind == 4) { // 開いた頁: 紙と、判読できない細かな文字の列
      vec2 q = vUv;
      look(L_PLASTER, S_PLASTER * 0.12, q, gUx, gUy);
      float in_ = step(0.018, q.x) * step(q.x, 0.172) * step(0.022, q.y) * step(q.y, 0.248);
      vec2 g = vec2(q.x * 420.0, q.y * 175.0), gc = floor(g), gf = fract(g);
      // 1 文字ずつ、縦画と横画の寄せ集め。語の切れ目と、段落の終わり
      float word = step(0.17, h21(vec2(gc.x, gc.y * 3.0) + id)), para = step(gc.x / 72.0, 0.75 + h21(vec2(gc.y, 9.0) + id) * 1.4);
      vec2 r2 = vec2(h21(gc + id + 0.5), h21(gc.yx + id + 7.5));
      float gl = max(smoothstep(0.17, 0.08, abs(gf.x - 0.25 - 0.45 * r2.x)), smoothstep(0.13, 0.06, abs(gf.y - 0.32 - 0.28 * r2.y)) * step(abs(gf.x - 0.5), 0.36)) * step(0.22, gf.y) * step(gf.y, 0.78);
      float blur = smoothstep(0.35, 0.9, max(gFwUv.y * 175.0, gFwUv.x * 420.0));
      float inkAmt = mix(gl, 0.24, blur) * mix(word, 0.83, blur) * para * in_;
      c = vec3(0.56, 0.49, 0.365) * mix(vec3(1.0), gT.rgb, 0.55);
      c *= mix(vec3(1.0), vec3(0.74, 0.62, 0.46), smoothstep(0.020, 0.0, min(min(q.x, 0.19 - q.x), min(q.y, 0.27 - q.y)) - 0.006 * gT.a)); // 縁の灼け
      c = mix(c, vec3(0.050, 0.036, 0.026), inkAmt * 0.82);
      s.rough = 0.88; s.env = 0.3; s.n = bump(n, 0.12, gUx, gUy);
    } else if (kind == 2 || kind == 5) { // 天地と小口＝紙の束
      vec2 q = kind == 5 ? vUv * vec2(aspect, 1.0) * ${f(BOOK_H)} : (prop ? tp.yz : vUv);
      float along = q.x, k = 1.0 - smoothstep(0.0006, 0.0022, gFw);
      // 折丁（おりちょう）ごとの束と、1 枚ごとの線
      float sheet = vnoise(vec3(along * 2600.0, q.y * 6.0, id)), quire = vnoise(vec3(along * 420.0, q.y * 2.0, id + 5.0));
      c = mix(vec3(0.44, 0.375, 0.27), c, hb4 < 0.25 ? 0.45 : 0.10);
      c *= mix(1.0, 0.55 + 0.75 * sheet, k * 0.8) * (0.76 + 0.42 * quire);
      if (hb4 > 0.86) { s.f0 = vec3(0.60, 0.41, 0.17) * (0.7 + 0.4 * quire); c *= 0.5; s.rough = 0.42; } // 天金
      else s.rough = 0.9;
      if (kind == 5) c *= smoothstep(0.0, 0.10, vUv.x) * smoothstep(1.0, 0.90, vUv.x) * 0.75 + 0.25;
      s.env = 0.3;
    } else { // 表紙
      float k = prop ? 0.22 : 1.0;
      look(L_HIDE, S_HIDE, vUv * k + vec2(hb2, hb) * 3.0, gUx * k, gUy * k);
      float worn = smoothstep(0.45, 0.8, gT.a + wear * 0.25);
      c = mix(c * gT.rgb, c * gT.rgb * 1.6 + 0.02, worn * 0.4);
      s.rough = clamp(gB.a, 0.25, 0.95); s.n = bump(n, 0.8, gUx * k, gUy * k); s.f0 = vec3(0.045);
#ifndef PLAIN
      if (prop && vBook.z >= 3.0) { // 平（ひら）の箔押し: 二重の枠と、中央の飾り。大きさは 1 = 本の幅・奥行き
        vec2 e2 = min(vUv, 1.0 - vUv) * vec2(0.2, 0.28), c2 = (vUv - 0.5) * vec2(0.2, 0.28);
        float d = min(e2.x, e2.y), g = max(max(line(d - 0.012, 0.0011), line(d - 0.0155, 0.0005)), tool(24 + int(hb4 * 8.0), c2 / 0.075, 0.075));
        g = max(g, tool(25, (e2 - 0.027) / 0.017, 0.017)) * step(hb3, 0.75) * smoothstep(0.25, 0.45, gT.a + 0.2) * step(0.0, d) * step(0.004, fract(vBook.z + 0.0005));
        c = mix(c, vec3(0.20, 0.13, 0.05), g); s.f0 = mix(s.f0, vec3(0.80, 0.54, 0.21), g); s.rough = mix(s.rough, 0.34, g);
      }
#endif
    }
    s.albedo = c;
  } else { // 遠景の本の壁
    float u = vUv.x, y = vUv.y;
    float sh = floor((y - 0.1) / 0.48);
    float yi = (y - 0.1) - sh * 0.48;
    float bx = u / 0.045 + h11(sh + vBook.x * 7.0) * 3.0;
    float id = floor(bx), fx = fract(bx);
    float hb = h21(vec2(id, sh * 13.0 + vBook.x * 5.0 + vSeed * 40.0));
    float hgt = ${f(BOOK_H)};
#ifdef PLAIN
    vec3 emit = vec3(0.0), c = leather(hb) * (0.8 + 0.4 * h11(id + 7.0)); float titled = 0.0;
#else
    vec3 emit; float titled;
    vec4 sc = spineColor(hb, vBook.x, clamp(sh, 0.0, 4.0), clamp(floor(u / 1.5 * 32.0), 0.0, 31.0), u - 0.75, 0.3 + sh * 0.48, emit, titled);
    vec3 c = sc.rgb * (0.8 + 0.4 * h11(id + 7.0));
    vec4 rv = cellRow(vRow, 7);
    if (rv.x > 0.0 && h21(vec2(id * 2.3, vSeed * 733.0 + sh)) < rv.x) c = vec3(0.40, 0.35, 0.27);
#endif
    float fyb = gFwUv.y, fxb = gFwUv.x / 0.045; // 画素幅（UV / 本の幅）
    float gap = smoothstep(hgt + fyb * 0.5, hgt - 0.01 - fyb * 0.5, yi);
    float sw = 0.08 + fxb;
    float seam = smoothstep(0.0, sw, fx) * smoothstep(1.0, 1.0 - sw, fx);
    float thin = smoothstep(0.3, 0.7, fxb);
    seam = mix(seam, 0.8, thin); // 本 1 冊が画素より細ければ平均値
    // 綴じ帯と札
    float bt = fract(yi / hgt * 5.0 + 0.4), bands = smoothstep(0.06 + fyb * 12.0, 0.02, abs(bt - 0.5)) * (1.0 - smoothstep(0.003, 0.012, fyb));
    c = mix(c, c * 1.5 + 0.006, bands * 0.6);
    c *= mix(0.08, 1.0, gap) * mix(0.4, 1.0, seam);
    if (yi < 0.025) c = vec3(0.17, 0.1, 0.06);
    s.albedo = c; s.rough = 0.6; s.env = 0.4 * gap;
    if (uDetail > 0.5) s.n = tilt(n, vec2(-(fx - 0.5) * 1.1 * gap * (1.0 - thin), 0.0), gUx, gUy); // 丸い背
    s.glow = emit * (titled > 0.5 ? 0.12 : 0.6) * gap * seam;
  }
#else
  if (mat == 11) { // 銘板
    vec2 sg = signpost(vUv), e = max(gFwUv, vec2(1.0 / 1024.0, 1.0 / 512.0));
    vec2 sx = signpost(vUv + vec2(e.x, 0.0)), sy = signpost(vUv + vec2(0.0, e.y));
    float t = sg.x, hgt = sg.y - sg.x * 0.7;
    s.wet = -t; // 本描画で使うために字の濃さを渡す（水とは重ならない）
    s.albedo = mix(vec3(0.10, 0.075, 0.04), vec3(0.018, 0.013, 0.008), t);
    look(L_METAL, S_METAL, vUv * vec2(0.92, 0.46), gUx * vec2(0.92, 0.46), gUy * vec2(0.92, 0.46));
    s.f0 = mix(vec3(0.60, 0.42, 0.20) * gT.rgb, vec3(0.03), t); s.rough = mix(gB.a, 0.8, t); s.n = bump(n, 0.6, gUx * vec2(0.92, 0.46), gUy * vec2(0.92, 0.46));
    s.rough = mix(s.rough, 0.22, sg.y);
    s.n = normalize(s.n + vec3(hgt - (sx.y - sx.x * 0.7), hgt - (sy.y - sy.x * 0.7), 0.0) * 0.8); // 刻みと浮き彫りの縁（板は +Z を向く）
  } else if (mat == 12) { // 扉の下の隙間の光
    s.albedo = vec3(0.0); s.emissive = 1.0;
  } else if (mat == 15) { // 炎
    s.albedo = vec3(0.0); s.emissive = 1.0;
  } else { // 鏡
    s.albedo = vec3(0.012);
    s.f0 = vec3(0.0); s.env = 0.0;
  }
#endif
  return s;
}

// 照らしうる光源の一覧: この室からのずれ（室, 階, 回廊）と、どの光か（0, 1 = ランプ、2 = 閲覧室の光、3 = ホールの光）
// 0-16 閲覧室、17-24 ホール、25-34 横通路
const ivec4 SRC[35] = ivec4[35](
  ivec4(0, 0, 0, 0), ivec4(0, 0, 0, 1), ivec4(1, 0, 0, 0), ivec4(1, 0, 0, 1), ivec4(-1, 0, 0, 0), ivec4(-1, 0, 0, 1), ivec4(0, -1, 0, 0), ivec4(0, -1, 0, 1),
  ivec4(0, 1, 0, 0), ivec4(0, 1, 0, 1), ivec4(0, -2, 0, 0), ivec4(0, -2, 0, 1), ivec4(0, 2, 0, 0), ivec4(0, 2, 0, 1),
  ivec4(0, 0, 0, 2), ivec4(0, 0, 0, 3), ivec4(-1, 0, 0, 3),
  ivec4(0, 0, 0, 0), ivec4(0, 0, 0, 1), ivec4(1, 0, 0, 0), ivec4(1, 0, 0, 1), ivec4(0, 0, 0, 2), ivec4(1, 0, 0, 2), ivec4(0, 0, 0, 3), ivec4(0, 0, -1, 3),
  ivec4(0, 0, 0, 0), ivec4(0, 0, 0, 1), ivec4(1, 0, 0, 0), ivec4(1, 0, 0, 1), ivec4(0, 0, 1, 0), ivec4(0, 0, 1, 1), ivec4(1, 0, 1, 0), ivec4(1, 0, 1, 1), ivec4(0, 0, 0, 3), ivec4(0, 0, 1, 3));
// 粗い面の鏡面反射（GGX）。返り値は D·V。F は呼ぶ側で掛ける
float ggx(float a, float nl, float nv, float nh) {
  float a2 = a * a, k = nh * nh * (a2 - 1.0) + 1.0;
  float vis = 0.5 / max(nl * sqrt(nv * nv * (1.0 - a2) + a2) + nv * sqrt(nl * nl * (1.0 - a2) + a2), 1e-4);
  return a2 / (k * k) * vis; // π は拡散のほうの 1/π と打ち消し合う
}
float gTurn; // この画素の、影のぼかしの回し方
/** 光 1 つを足す。gn = 凹凸を含まない面の向き、own = この室のランプか */
void addLight(vec3 p, vec3 gn, vec3 n, vec3 V, ivec4 s, bool own, float rough, vec3 f0, inout vec3 diff, inout vec3 spec, inout vec3 bounce) {
  vec3 o = vec3(s.xyz) * vec3(P_, H_, D_), l, E;
  float size = 0.25, leak = 0.0, far = 16.0;
#ifdef PLAIN
  l = uLamp[s.w] + o;
#else
  int c = 0;
  if (s.w < 2) l = uLamp[s.w] + o;
  else {
    c = cellIndex(vCI + s.xyz);
    vec4 a = lightRow(c, s.w * 2 - 2);
    if (a.w <= 0.0 || a.r + a.g + a.b < 1e-4) return;
    vec4 b = lightRow(c, s.w * 2 - 1);
    E = a.rgb; size = a.w; l = b.xyz + o; leak = b.w; far = 9.0;
    if (leak > 0.5) l.x = clamp(p.x, l.x - 0.36, l.x + 0.36); // 扉の隙間の光は、横に長い
  }
#endif
  vec3 L = l - p;
  float d2 = dot(L, L), d = sqrt(d2);
  if (d > far) return;
  vec3 Ld = L / max(d, 1e-3);
  float ndl = max(dot(n, Ld), 0.0);
  float fall = uLampPower / (d2 + size) * smoothstep(far, far * 0.56, d);
#ifndef PLAIN
  if (s.w >= 2) {
    // 壁の中から漏れる光は、ホールの内側にあるものとして遮蔽を調べる（扉の奥の室では、遮るものがない）
    vec3 lv = l;
    if (leak > 0.5) lv.z = clamp(l.z, o.z - HHW + 0.02, o.z + HHW - 0.02);
    float vis = leak > 0.5 && abs(p.z) > HHW + 0.005 && p.x < A_ + 2.0 ? 1.0 : visibility(p, lv);
    if (vis <= 0.001) return;
    fall *= vis;
    bounce += E * fall;
    if (ndl <= 0.0) return;
  } else
#endif
  {
    float gdl = dot(gn, Ld);
    if (ndl <= 0.0 || gdl <= 0.0) return;
    E = lightRow(own ? vRow : cellIndex(vCI + s.xyz), s.w).rgb;
    fall *= lampShadow(-L, gn, s.w, own, gTurn) * smoothstep(0.0, 0.08, gdl);
    if (fall <= 1e-5) return;
    ivec3 lc = vCI + s.xyz;
    if (lc.y == 0 && lc.z == 0 && abs(lc.x) <= 1 && uPropOn[lc.x + 1] > 0.5) fall *= propShadow(-L, gn, s.w, lc.x + 1, gTurn);
  }
  vec3 att = E * fall;
  diff += att * ndl;
  vec3 hv = normalize(Ld + V);
  float a = min(1.0, rough * rough + 0.045 / max(d, 0.3)); // 灯りの実の大きさぶん、照りを広げる
  float vh = 1.0 - max(dot(V, hv), 0.0), vh2 = vh * vh;
  spec += att * (ndl * ggx(a, ndl, max(dot(n, V), 0.04), max(dot(n, hv), 0.0))) * (f0 + (1.0 - f0) * (vh2 * vh2 * vh));
}

#if PART == 1 || PART == 3
// 室の中の p から R の向きに見える壁・書棚・天井・床の、ぼんやりした明るさ。水・床石・金属の映り込みに使う
vec3 shell(vec3 p, vec3 R, float ghost) {
  float tHit = R.y > 0.0 ? (CEIL_ - p.y) / max(R.y, 1e-4) : -p.y / min(R.y, -1e-4);
  for (int k = 0; k < 6; k++) {
    float a = float(k) * 1.0471976;
    vec2 nn = vec2(cos(a), sin(a));
    float dn = dot(R.xz, nn);
    if (dn > 1e-4) tHit = min(tHit, max((A_ - ${f(SHELF_DEPTH)} - dot(p.xz, nn)) / dn, 0.0));
  }
  vec3 h = p + R * tHit;
  vec3 e = vec3(0.0);
  for (int i = 0; i < 2; i++) { vec3 L = uLamp[i] - h; vec4 t = lightRow(vRow, i); e += t.rgb * (max(1.0, ghost * 0.5 / max(t.w, 0.05)) / (dot(L, L) + 0.45)); }
  float shelf = smoothstep(0.06, 0.14, h.y) * smoothstep(2.56, 2.46, h.y);
  float lvl = (h.y - 0.1) / 0.48, up = fract(lvl);
  float row = 1.0 - 0.82 * smoothstep(0.60, 0.80, up) * smoothstep(1.0, 0.95, up); // 本の上の暗い隙間
  float along = abs(h.z) > 1.8 ? h.x : h.z; // 本 1 冊ごとの濃淡
  vec3 books = vec3(0.115, 0.080, 0.054) * (0.4 + 1.0 * vnoise(vec3(along * 13.0, floor(lvl) * 7.0, 2.0))) * row;
  vec3 alb = mix(vec3(0.098, 0.062, 0.040), books, shelf);
  // 天井。換気孔の下では上の階の暗がりが映る
  float hx = max(abs(h.x), max(abs(0.5 * h.x + 0.8660254 * h.z), abs(0.5 * h.x - 0.8660254 * h.z)));
  alb = mix(alb, vec3(0.215, 0.193, 0.162) * mix(0.16, 1.0, smoothstep(SHAFT - 0.3, SHAFT + 0.3, hx)), smoothstep(CEIL_ - 0.12, CEIL_ - 0.01, h.y));
  alb = mix(alb, vec3(0.125, 0.110, 0.092) * mix(0.25, 1.0, smoothstep(SHAFT - 0.2, SHAFT + 0.2, hx)), smoothstep(0.06, 0.005, h.y));
  vec4 pt = cellRow(vRow, 0);
  alb = mix(alb, pt.rgb * 0.5, pt.a * (1.0 - shelf));
  return alb * (e * 0.7 + lightRow(vRow, 6).rgb * 0.01);
}
#endif

#if PART == 2
// ホールの鏡に映るもの: 向かいの壁・扉・階段の芯柱・両隣の室の明かり。見ている者だけが映らない
vec3 mirrorReflect(vec3 p, vec3 R) {
  float tz = (-HHW - p.z) / min(R.z, -1e-3);
  float ty = R.y < 0.0 ? -p.y / min(R.y, -1e-4) : (CEIL_ - p.y) / max(R.y, 1e-4);
  float tx = R.x < 0.0 ? (A_ - p.x) / min(R.x, -1e-4) : (P_ - A_ - p.x) / max(R.x, 1e-4);
  float t = min(tz, min(ty, tx));
  vec3 h = p + R * t, alb, n;
  if (tz <= t) {
    alb = h.y > 0.95 ? vec3(0.27, 0.243, 0.203) : vec3(0.098, 0.062, 0.040);
    float bed = step(3.95, h.x) * step(h.x, 4.75) * step(h.y, 2.0), pas = step(PD0, h.x) * step(h.x, PD1) * step(h.y, PDH);
    alb = mix(alb, vec3(0.055, 0.034, 0.022), bed) * (1.0 - pas * 0.97);
    alb = mix(alb, vec3(0.10, 0.075, 0.04), step(abs(h.x - 5.62), 0.18) * step(abs(h.y - 1.45), 0.11));
    n = vec3(0.0, 0.0, 1.0);
  } else if (ty <= t) {
    alb = R.y < 0.0 ? vec3(0.125, 0.110, 0.092) : vec3(0.215, 0.193, 0.162);
    alb *= smoothstep(STR - 0.03, STR + 0.03, length(h.xz - vec2(STX, STZ)));
    n = vec3(0.0, -sign(R.y), 0.0);
  } else {
    alb = vec3(0.16, 0.13, 0.10) * step(h.y, CEIL_ - 0.26); // 開口の先の室
    n = vec3(0.0, 1.0, 0.0);
  }
  vec3 c = vec3(0.0);
  int cnt = uScatterCount > 0 ? 4 : 0;
  for (int k = 0; k < cnt; k++) {
    ivec3 o = ivec3(k >> 1, 0, 0);
    vec3 L = uLamp[k & 1] + vec3(o) * vec3(P_, H_, D_) - h;
    float d2 = dot(L, L), v = lampShadow(-L, n, k & 1, false, 0.0);
    c += lightRow(cellIndex(vCI + o), k & 1).rgb * (uLampPower * v / (d2 + 0.25) * (0.12 + 0.88 * max(dot(n, L), 0.0) / sqrt(d2)));
  }
  vec4 pt = cellRow(vRow, 0);
  c = mix(alb, pt.rgb * (0.4 + alb * 1.6), pt.a) * (c + lightRow(vRow, 6).rgb * uAmbient);
  // 階段の芯柱
  vec2 q = vec2(STX, STZ) - p.xz, rd = normalize(R.xz);
  float al = dot(q, rd), off = length(q - rd * al);
  c *= mix(0.18, 1.0, smoothstep(0.10, 0.12, off) + step(t * length(R.xz), al));
  return c * vec3(0.78, 0.84, 0.76);
}
#endif

#if PART == 1
// 水面に映るもの: 近くのランプと、六角形の壁・天井のぼんやりした像
vec3 waterReflect(vec3 p, vec3 V, bool room) {
  // 水面はほとんど動かない
  vec2 w = vec2(vnoise(vec3(p.xz * 7.0, uTime * 0.5)), vnoise(vec3(p.zx * 7.0 + 7.0, uTime * 0.45))) - 0.5;
  vec4 hue = cellRow(vRow, 3);
  float ghost = cellRow(vRow, 1).z;
  vec3 n = normalize(vec3(w.x * 0.005 * hue.a, 1.0, w.y * 0.005 * hue.a));
  vec3 R = reflect(-V, n);
  R.y = max(R.y, 0.004);
  float cosT = max(dot(n, V), 0.0);
  // 実際の水より足もとの映り込みを強くする（狭い室では、ほとんどの水面を見下ろすことになるため）
  float fr = 0.2 + 0.8 * pow(1.0 - cosT, 3.0);
  vec3 c = vec3(0.0);
  int cnt = uScatterCount > 0 ? 7 : 0; // 定数にしない（展開させないため）
  for (int k = 0; k < cnt; k++) {
    int i = k & 1, dr = k == 6 ? 0 : k / 2 - 1;
    vec4 t; vec3 L; float size = 1.0;
    if (k == 6) { // 室のランプではない光（蝋燭・浮かぶ灯り）
      t = lightRow(vRow, 2);
      if (t.w <= 0.0) continue;
      L = lightRow(vRow, 3).xyz - p; size = 0.35; t.rgb *= 0.6; t.w = dot(t.rgb, vec3(0.2126, 0.7152, 0.0722));
    } else {
      t = lightRow(cellIndex(vCI + ivec3(dr, 0, 0)), i);
      L = uLamp[i] + vec3(float(dr) * P_, 0.0, 0.0) - p;
      // 灯りは消えているのに、水の中にだけ灯っている
      if (dr == 0 && ghost > t.w) t.w = ghost;
    }
    float a = dot(L, R);
    if (a <= 0.0) continue;
    float v = dr == 0 && room ? 1.0 : visibility(p, p + L);
    if (v <= 0.001) continue;
    float e2 = max(dot(L, L) - a * a, 0.0), rr = 0.085 * size + a * 0.012;
    c += hueOf(t.rgb) * (t.w * v * (2.4 * smoothstep(rr * rr * 2.2, rr * rr * 0.3, e2) + 0.0035 / (e2 + 0.03)));
  }
  if (room) c += shell(p, R, ghost);
  return c * hue.rgb * fr;
}
#endif

void main() {
  gFw = length(fwidth(vLocal)) * 0.7;
  gFwUv = fwidth(vUv);
#if PART == 1
  const int mat = 5;
  const bool prop = false;
#else
  int mat = int(vMat + 0.5);
#ifdef PLAIN
  const bool prop = false;
#else
  bool prop = mat >= 32;
  if (prop) mat -= 32;
#endif
#endif
  gPx = dFdx(vWorld); gPy = dFdy(vWorld); gUx = dFdx(vUv); gUy = dFdy(vUv);
  vec3 n = normalize(vN);
  vec3 V = normalize(cameraPosition - vWorld), gn = n;
  vec3 p = vLocal;
  gTurn = grain(gl_FragCoord.xy) * 6.2831853;
  Surf s = surface(mat, prop, p, vTex, n, V);

  vec3 col;
  float dist = length(cameraPosition - vWorld);
  vec3 ownAmb = lightRow(vRow, 6).rgb * uAmbient; // 影の中の、ごく弱い光
#if PART == 2
  if (mat == 12) { // 扉の下の光: ホールの光と同じ色
    vec4 g = lightRow(vRow, 4);
    col = g.rgb * 4.4 + hueOf(g.rgb) * 0.05;
  } else if (mat == 15) { // 炎・浮かぶ灯り: 縁がわずかに暗い
    col = vBook * uLampEmissive * (0.35 + 0.65 * pow(max(dot(n, V), 0.0), 0.8)) * 0.9;
  } else
#endif
  if (s.emissive > 0.0) {
    // ランプの果実: 乳白の硝子。芯がいちばん明るく、縁は厚みで琥珀色に沈む。弱った灯りは芯だけが残る
    vec4 own = lightRow(vRow, p.z > 0.0 ? 0 : 1);
    float lv = own.w, nv = max(dot(n, V), 0.0);
    vec3 ownTint = hueOf(own.rgb);
    float rim = pow(nv, mix(2.6, 0.6, smoothstep(0.05, 0.6, lv)));
    float ang = atan(n.z, n.x), rib = 0.98 + 0.02 * cos(ang * 10.0) * smoothstep(0.97, 0.6, abs(n.y)); // 果実の筋
    float cloud = 0.88 + 0.24 * fbm(p * 34.0, gFw * 34.0);
    vec3 skin = mix(ownTint * ownTint * ownTint, ownTint * ownTint, smoothstep(0.0, 0.75, nv));
    col = skin * uLampEmissive * (0.42 * smoothstep(0.0, 0.5, lv) + 0.98 * rim) * cloud * rib * pow(lv, 0.8);
  } else {
    // 横通路は x が大きい側だけ（同じ奥行きにある寝室の中は、ホールと同じ扱い）
    bool inPassage = p.z > HHW + 0.005 && p.x > A_ + 2.0;
    bool inHall = !inPassage && p.x > A_ - 0.01;
    vec3 dd = vec3(0.0), sp = vec3(0.0), bb = vec3(0.0);
    // 照らしうるランプを 1 つのループで回す。1 灯ずつ書き並べると遮蔽判定が灯の数だけ展開され、
    // Direct3D でのコンパイルが何十秒もかかる
#ifdef PLAIN
    int k0 = inPassage ? 25 : inHall ? 17 : 0, k1 = inPassage ? 33 : inHall ? 21 : 14;
#else
    int k0 = inPassage ? 25 : inHall ? 17 : 0;
    int k1 = inPassage ? ((vFlags & ${FLAG.PASS_GLOW}) != 0 ? 35 : 33) : inHall ? ((vFlags & ${FLAG.HALL_GLOW}) != 0 ? 25 : 21) : ((vFlags & ${FLAG.ROOM_GLOW}) != 0 ? 17 : 14);
#endif
    bool close = dist < 13.0;
    for (int k = k0; k < k1; k++) addLight(p, gn, s.n, V, SRC[k], close && SRC[k].w < 2 && (SRC[k].x | SRC[k].y | SRC[k].z) == 0, s.rough, s.f0, dd, sp, bb);
    float ao = clamp(vAO.x, 0.0, 1.0); // 縁の画素では補間がわずかに 0 を割る
    if (inHall) ao *= mix(1.0, 0.25, smoothstep(0.2, 1.1, abs(p.z) - HHW)); // 半開きの扉の奥は、ほとんど見えない
    vec3 bent = vAO.yzw * 2.0 - 1.0; // いちばん開けている向き。跳ね返った光は、そちらから届く
    bent = dot(bent, bent) > 2.0 ? gn : normalize(bent + gn * 0.02);
    vec3 albedo = s.albedo;
    giGather(vCI, vRow, p + gn * 0.09 + bent * 0.07, true);
    { float lift = inPassage ? 10.0 : inHall ? 8.5 : 1.0; giL0 *= lift; giL1 *= lift; } // ホールと通路の奥まで、光がにじむ
    vec3 indirect = (giDiffuse(normalize(mix(s.n, bent + (s.n - gn), 0.7 * (1.0 - ao)))) * 0.8 * uGIGain + giL0 * (0.32 * uGIGain) + bb * 0.16 + ownAmb * 1.3) * ao;
    sp = sp * (9.0 / (9.0 + max(sp.r, max(sp.g, sp.b)))); // 金具の一点だけが、目を射るほど光らないように
    col = albedo * (dd + indirect) + s.glow + sp;
    float nvs = max(dot(s.n, V), 0.0), so = clamp(pow(nvs + ao, exp2(-16.0 * s.rough - 1.0)) - 1.0 + ao, 0.0, 1.0); // 隅では映り込みも届かない
    // まわりの映り込み。粗い面ほど弱く、浅い角度ほど強い
    float nv5 = 1.0 - max(dot(s.n, V), 0.0); nv5 = nv5 * nv5 * nv5 * nv5 * nv5;
    vec3 Fe = (s.f0 + (max(vec3(1.0 - s.rough), s.f0) - s.f0) * nv5) * s.env * (1.0 - 0.35 * s.rough) * so;
#if PART == 1 || PART == 3
    vec3 Re = reflect(-V, s.n), around;
    if (!inHall && !inPassage) around = shell(p, Re, 0.0);
    else around = giRadiance(Re) * uGIGain;
#if PART == 1
    if (n.y > 0.5 && mirrored(vWorld.y)) {
      vec3 seen = mirrorLook(vWorld, s.n - n, mix(s.rough, 0.04, s.wet), dist, gTurn) / uExposure;
      around = seen;
      if (s.wet > 0.01) { // 水: 浅い角度ほど、鏡のように
        float fw = 0.10 + 0.90 * pow(1.0 - max(dot(n, V), 0.0), 3.5);
        col = mix(col, col * (1.0 - fw) + seen * cellRow(vRow, 3).rgb * fw, s.wet);
      }
    }
#endif
    col += around * Fe * (PART == 3 ? 1.5 : 1.0);
#else
    col += (giRadiance(reflect(-V, s.n)) * uGIGain + (bb * 0.1 + ownAmb) * ao) * Fe;
#endif
#if PART == 1
    if (s.wet > 0.01 && !mirrored(vWorld.y)) col += waterReflect(p, V, !inHall && !inPassage) * s.wet;
#elif PART == 2
    // 銘板: 刻んだ字の縁だけは、近づけば暗がりでも読める
    if (mat == 11) col += vec3(0.95, 0.72, 0.38) * (0.045 + 0.3 * dot(giL0 + bb * 0.2, vec3(0.333))) * (1.0 + s.wet) * smoothstep(7.0, 1.5, dist);
    if (mat == 6) {
      // 古い鏡: 銀が曇り、縁ほど黒ずむ
      float haze = fbm(vec3(vUv * vec2(3.0, 6.0), 4.0), gFwUv.y * 6.0);
      vec2 eg = min(vUv, 1.0 - vUv) * vec2(0.62, 1.2);
      float worn = smoothstep(0.0, 0.09, min(eg.x, eg.y) + (haze - 0.5) * 0.08);
      col += mirrorReflect(p, reflect(-V, n)) * (0.55 + 0.45 * haze) * worn + (0.003 + 0.006 * haze) * (0.3 * hueOf(ownAmb) + giL0 * 2.0);
    }
#endif
  }

#if PART == 4
  if (mat == 2 && !prop && uHoverId >= 0.0 && abs(floor(vBook.x * 640.0 + 0.5) - uHoverId) < 0.5 && distance(vCellOff, uHoverOff) < 0.01) {
    col = col * 2.4 + hueOf(ownAmb) * 0.05 * (0.6 + 0.4 * sin(uTime * 3.0));
  }
#endif

  gl_FragColor = vec4(col * uExposure, uMirrorQ.w > 0.5 ? max(vWorld.y - uMirrorQ.x, 0.0) : 1.0);
}
`;

/** 値ノイズの格子点の乱数（64³、周期的に繰り返す） */
export function createNoiseTexture() {
  const N = 64;
  const data = new Uint8Array(N * N * N);
  let x = 0x9e3779b9;
  for (let i = 0; i < data.length; i++) {
    // xorshift32
    x ^= x << 13; x ^= x >>> 17; x ^= x << 5;
    data[i] = (x >>> 0) & 255;
  }
  const t = new THREE.Data3DTexture(data, N, N, N);
  t.format = THREE.RedFormat;
  t.type = THREE.UnsignedByteType;
  t.minFilter = THREE.LinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping;
  t.unpackAlignment = 1;
  t.generateMipmaps = false;
  t.needsUpdate = true;
  return t;
}

/**
 * 深度だけを書く前処理パス用。頂点シェーダーは本描画と同じもの（invariant）。
 * 先に全体の深度を埋めておくと、重いフラグメントシェーダーは見えている面の画素で 1 回ずつしか走らない。
 */
export function createDepthPrepassMaterial(shared: Record<string, THREE.IUniform>) {
  // 頂点を動かす値（時刻と室の表）は、本描画と同じものを渡す
  const { uTime, uIdx, uLights, uCells, uProps } = shared;
  return new THREE.ShaderMaterial({
    vertexShader: vert,
    fragmentShader: /* glsl */ `void main() { gl_FragColor = vec4(0.0); }`,
    side: THREE.FrontSide,
    colorWrite: false,
    uniforms: { uTime, uIdx, uLights, uCells, uProps },
  });
}

/** 霧と散乱の基準値。区域の空気（霞）に応じて main がここから増減させる */
export const FOG = { density: 0.017, scatter: 0.004, desat: 0.35, color: [0.006, 0.0048, 0.0036] as const };

/** 材質: 前半 = 組（PART）ごと、後半 = 同じ組の、異変のない室用（PLAIN）。uniform は共有なので、どれかひとつを変えればよい */
export function createLibraryMaterials(field: LampField, props: THREE.Texture, noise: THREE.Data3DTexture, maps: MaterialMaps, signposts: Signposts, shadows: LampShadows, floorMirror: FloorMirror, propShadows: PropShadows) {
  const lamps = lampPositions().map((p) => new THREE.Vector3(...p));
  const vecs = () => Array.from({ length: MAX_SCATTER }, () => new THREE.Vector3());
  const uniforms = {
    ...shadows.uniforms,
    ...floorMirror.uniforms,
    ...propShadows.uniforms,
    uGI: { value: null as THREE.Data3DTexture | null },
    uGIPower: { value: 1 },
    uGIGain: { value: 0.95 },
    uNoise: { value: noise },
    uLamp: { value: lamps },
    uIdx: { value: field.index },
    uLights: { value: field.lights },
    uCells: { value: field.cells },
    uProps: { value: props },
    uExposure: { value: 1 },
    uBase: { value: new THREE.Vector3() },
    uPlates: { value: signposts.texture },
    uBump: { value: maps.bump },
    uTone: { value: maps.tone },
    uTool: { value: createToolingTexture(ALPHABET.slice(0, 22)) },
    uDetail: { value: 1 },
    uLampPower: { value: 1.25 },
    uLampEmissive: { value: 2.2 },
    uFogColor: { value: new THREE.Color(...FOG.color) },
    uFogDensity: { value: FOG.density },
    uDesat: { value: FOG.desat },
    uScatterPos: { value: vecs() },
    uScatterCol: { value: vecs() },
    uScatterCount: { value: 0 },
    uScatter: { value: FOG.scatter },
    uTint: { value: new THREE.Vector3(1, 1, 1) },
    uHalo: { value: 1.25 },
    uAmbient: { value: 0.009 },
    uTime: { value: 0 },
    uHoverOff: { value: new THREE.Vector3() },
    uHoverId: { value: -1 },
  };
  const make = (part: number, plain = false) => new THREE.ShaderMaterial({
    vertexShader: vert,
    fragmentShader: frag,
    defines: plain ? { PART: part, PLAIN: 1 } : { PART: part },
    // 片面だけ描く。全室が閉じた形なので裏面は見えない（裏面と表面が同じ平面で重なる z-fighting もなくなる）
    side: THREE.FrontSide,
    // 前処理パスで書いた深度と等しい画素だけを塗る
    depthWrite: false,
    depthFunc: THREE.LessEqualDepth,
    uniforms,
  });
  const mirror = make(2); // 鏡や銘板は画素が少ないので、分けない
  const all = (plain: boolean) => Array.from({ length: PARTS }, (_, i) => (i === 2 ? mirror : make(i, plain)));
  return [...all(false), ...all(true)];
}
