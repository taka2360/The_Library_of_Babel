import * as THREE from 'three';
import {
  A, P, D, H, CEIL, HALL_HW, SHAFT_A, RAIL_H, SHELF_DEPTH, PASS_DOOR, STAIR_X, STAIR_Z, STAIR_R, ALPHABET, lampPositions,
} from '../world/layout';
import { FLAG, LAMP_GLSL, type LampField } from '../world/lamps';
import { M, PART_OF, PROP_COLS } from '../world/geo';
import { PATTERN, PUSH } from '../world/anomaly/books';
import { DOOR } from '../world/anomaly/state';
import { createGlyphTexture } from './plate';
import { LAYERS, createToolingTexture, type MaterialMaps } from './textures';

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
attribute vec4 aAO;           // 隅の暗さと、室の 2 つのランプの見え具合（bake.ts）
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
varying vec3 vAO;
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
  vAO = aAO.xyz;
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
uniform vec3 uLamp[2];
uniform float uExposure;
uniform ivec3 uBase;          // 基準の室の番号（室, 階, 回廊）
uniform sampler2D uGlyphs;
uniform float uLampPower;
uniform float uLampEmissive;
uniform vec3 uFogColor;
uniform float uFogDensity;
uniform float uDesat;
uniform vec3 uScatterPos[${MAX_SCATTER}];
uniform vec3 uScatterCol[${MAX_SCATTER}]; // 色 × 明るさ
uniform int uScatterCount;
uniform float uScatter;
uniform float uAmbient;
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
varying vec3 vAO;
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
// ── 銘板 ── 3 行に「回廊・室・階」の番号を刻む。字は uGlyphs（0-9 − 回 廊 室 階、横 16 升）
float glyph(int k, vec2 q) {
  if (q.x < 0.0 || q.x > 1.0 || q.y < 0.0 || q.y > 1.0) return 0.0;
  vec2 uv = vec2((float(k) + 0.06 + 0.88 * q.x) / 16.0, q.y);
  return textureLod(uGlyphs, uv, max(0.0, log2(max(gFwUv.x * 12.0 * 64.0 * 0.6, 1.0)))).r;
}
const int POW10[10] = int[10](1, 10, 100, 1000, 10000, 100000, 1000000, 10000000, 100000000, 1000000000);
float plateText(vec2 uv) {
  int row = int(floor((1.0 - uv.y) * 3.0));
  ivec3 id = uBase + vCI;
  int n = row == 0 ? id.z : row == 1 ? id.x : id.y;
  bool neg = n < 0;
  int m = neg ? -n : n;
  int cnt = 1;
  for (int k = 1; k < 10; k++) cnt += m >= POW10[k] ? 1 : 0;
  int len = cnt + (neg ? 1 : 0);
  float cols = max(9.0, float(len) + 3.6);
  float x = uv.x * cols - 0.35;
  float cellH = 1.0 / 3.0, y = fract(uv.y * 3.0);
  // 升の縦横をそろえる（字は正方形の升に描いてある）
  float ch = cols / 9.0;
  vec2 q = vec2(fract(x), (y - 0.5) * 1.12 * ch + 0.5);
  int c = int(floor(x));
  if (x < 0.0) return 0.0;
  if (c < 2) {
    if (row == 0) return glyph(11 + c, q);
    return c == 0 ? glyph(row == 1 ? 13 : 14, q) : 0.0;
  }
  c -= 3;
  if (c < 0 || c >= len) return 0.0;
  if (neg) { if (c == 0) return glyph(10, q); c--; }
  return glyph((m / POW10[cnt - 1 - c]) % 10, q);
}
#endif

// f0 = 正面から見たときの反射の色、rough = 粗さ、env = まわりの映り込みの強さ
struct Surf { vec3 albedo; vec3 f0; float rough; vec3 n; float emissive; float wet; vec3 glow; float env; };
#if PART == 4

vec3 leather(float hsh) {
  float k = floor(hsh * 9.0);
  vec3 c = vec3(0.24, 0.14, 0.08);
  if (k < 1.0) c = vec3(0.30, 0.075, 0.05);       // 牛血色
  else if (k < 2.0) c = vec3(0.40, 0.27, 0.11);  // 黄土
  else if (k < 3.0) c = vec3(0.19, 0.20, 0.10);  // オリーブ
  else if (k < 4.0) c = vec3(0.07, 0.15, 0.10);  // 瓶の緑
  else if (k < 5.0) c = vec3(0.11, 0.12, 0.17);  // 灰青
  else if (k < 6.0) c = vec3(0.055, 0.048, 0.042); // 黒
  else if (k < 7.0) c = vec3(0.52, 0.46, 0.35);  // 羊皮紙
  else if (k < 8.0) c = vec3(0.27, 0.16, 0.085); // 茶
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
    s.albedo = vec3(0.47, 0.43, 0.37) * gT.rgb * 0.97;
    if (mat == 7) s.albedo *= 0.74;
    // 湿った区域では、壁の裾と天井に染みが浮く
    float st = smoothstep(0.50, 0.68, gT.a * 0.75 + 0.12 + 0.2 * (fbm(p * 1.3, gFw * 1.3) - 0.5) + (mat == 7 ? 0.0 : 0.16 * smoothstep(1.6, 0.0, p.y)));
    s.albedo *= mix(vec3(1.0), vec3(0.60, 0.57, 0.50), st * min(cellRow(vRow, 1).x, 1.0) * 0.8);
    s.n = bump(n, 1.5, gUx, gUy); s.rough = gB.a; s.env = 0.3;
  } else if (mat == 1 || mat == 8) { // 木: 木目は v の向き。古い蝋引きの艶
    look(L_WOOD, S_WOOD, vUv, gUx, gUy);
    vec3 base = mat == 1 ? vec3(0.225, 0.128, 0.066) : vec3(0.112, 0.066, 0.040);
    s.albedo = base * gT.rgb * (0.72 + 0.56 * vnoise(vec3(vUv * 0.45, 3.5)));
    // 手や靴の触れる低いところと角は、艶が落ちて白っぽく擦れる
    float worn = prop ? 0.0 : smoothstep(0.55, 0.0, p.y) * smoothstep(0.45, 0.75, gT.a);
    s.albedo = mix(s.albedo, s.albedo * 1.25 + 0.012, worn * 0.6);
    s.n = bump(n, 1.6, gUx, gUy); s.rough = clamp(gB.a * (mat == 1 ? 0.92 : 1.0) + worn * 0.2, 0.2, 1.0); s.f0 = vec3(0.045);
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
    s.albedo = vec3(0.33, 0.30, 0.255) * gT.rgb;
    s.n = bump(n, 1.1, gUx, gUy); s.rough = gB.a; s.env = 0.5;
  }
#ifndef PLAIN
  // 塗られた室: 漆喰・木・石の色だけを変え、木目や染みの濃淡は残す
  if ((vFlags & ${FLAG.LOOK}) != 0 && !prop && mat != 2 && mat != 3 && mat != 4 && mat != 9 && mat < 13) {
    vec4 pt = cellRow(vRow, 0);
    if (pt.a > 0.0) {
      float ref = mat == 1 ? 0.125 : mat == 8 ? 0.062 : mat == 7 ? 0.30 : mat == 0 ? 0.42 : 0.30;
      s.albedo = mix(s.albedo, pt.rgb * clamp(0.35 + 0.65 * dot(s.albedo, vec3(0.2126, 0.7152, 0.0722)) / ref, 0.4, 1.5) * (mat == 8 ? 0.8 : 1.0), pt.a);
    }
  }
#endif
#elif PART == 1
  { // 床石
    vec4 g = cellRow(vRow, 1), cov = cellRow(vRow, 2);
    vec2 q = p.xz, qx = gPx.xz, qy = gPy.xz;
    // 敷石。換気孔・書棚・階段の口に沿って、暗い石の帯を回す
    float hx = max(abs(q.x), max(abs(0.5 * q.x + 0.8660254 * q.y), abs(0.5 * q.x - 0.8660254 * q.y)));
    float rs = length(q - vec2(STX, STZ));
    bool inRoom = q.x < A_ && q.y < 4.4;
    float bandD = inRoom ? min(abs(hx - 1.525) - 0.075, abs(hx - 3.03) - 0.05) : (q.y < HHW ? abs(rs - 1.05) - 0.06 : 1.0);
    vec2 t = q / 0.62, cell = floor(t), fr = abs(fract(t) - 0.5);
    vec2 ed = (0.5 - fr) * 0.62;                 // 目地までの距離（m）
    float e = min(ed.x, ed.y);
    bool band = bandD < 0.0;
    float tv = h21(cell + vSeed * 31.0), tw = h21(cell * 1.7 + vSeed * 57.0 + 5.0);
    if (band) { e = -bandD; tv = hx < 2.0 ? 0.31 : 0.67; tw = 0.4; } else e = min(e, bandD);
    // 石ごとに、柄の向きと位置を変える
    vec2 u = tw < 0.5 ? q : q.yx, ux = tw < 0.5 ? qx : qx.yx, uy = tw < 0.5 ? qy : qy.yx;
    if (tv < 0.5) { u.x = -u.x; ux.x = -ux.x; uy.x = -uy.x; }
    look(L_MARBLE, S_MARBLE, u + vec2(tv, tw) * 13.0, ux, uy);
    vec3 c = band ? vec3(0.055, 0.048, 0.043) : mix(vec3(0.13, 0.118, 0.10), vec3(0.235, 0.205, 0.17), tv);
    float far = smoothstep(0.004, 0.02, gFw);
    float grout = mix(smoothstep(0.0012, 0.0030 + gFw, e), 0.965, far);
    // 歩く道筋は磨かれ、縁と隅は曇る
    float tread = inRoom ? smoothstep(0.55, 0.15, abs(hx - 2.25)) : 0.6;
    s.albedo = c * gT.rgb * mix(0.30, 1.0, grout);
    s.n = bump(n, 1.0, ux, uy);
    if (uDetail > 0.5 && far < 1.0) {
      // 面取りした縁と、石ごとのごくわずかな傾き
      vec2 dir = band || bandD < min(ed.x, ed.y) ? vec2(0.0) : (ed.x < ed.y ? vec2(sign(fract(t.x) - 0.5), 0.0) : vec2(0.0, sign(fract(t.y) - 0.5)));
      vec2 sl = -dir * 0.55 * smoothstep(0.0075, 0.002, e) * (1.0 - far) + (vec2(tv, tw) - 0.5) * 0.012;
      s.n = normalize(s.n + vec3(-sl.x, 0.0, -sl.y));
    }
    s.rough = mix(0.9, clamp(gB.a + 0.12 - 0.13 * tread, 0.12, 1.0), grout);
    s.f0 = vec3(0.045);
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
    float pat = gT.a;
#ifndef PLAIN
    if (mat == ${M.METAL}) { s.f0 = vBook * gT.rgb; s.albedo = vBook * 0.10 * pat; s.rough = clamp(gB.a + 0.08, 0.1, 1.0); pat *= 0.35; }
    else
#endif
    {
      float held = prop ? 0.35 : max(smoothstep(0.965, 1.0, p.y) * smoothstep(1.035, 1.02, p.y), 0.0);
      pat = clamp(pat * (1.0 - 0.85 * held) + 0.18 * (1.0 - vAO.x), 0.0, 1.0);
      s.f0 = mix(vec3(0.74, 0.49, 0.22) * gT.rgb, vec3(0.16, 0.115, 0.065), pat * 0.85);
      s.albedo = mix(vec3(0.0), vec3(0.050, 0.050, 0.034), pat);
      s.rough = clamp(gB.a - 0.10 * held, 0.12, 1.0);
    }
    s.n = bump(n, 0.8, gUx, gUy);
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
      vec2 sz = vec2(aspect, 1.0) * 0.33, q = vUv * sz, ux = gUx * sz, uy = gUy * sz;
      bool vellum = light > 0.4 && dyed < 0.5;
      int st = vellum ? 4 : hb3 < 0.30 ? 0 : hb3 < 0.62 ? 1 : hb3 < 0.80 ? 2 : 3; // 総金箔・帯と花・空押し・布装・羊皮紙
      if (st == 3) look(L_CLOTH, S_CLOTH, q, ux, uy); else look(L_HIDE, S_HIDE, q + vec2(hb, hb2) * 3.0, ux, uy);
      vec4 tone = gT, tex = gB;
      Spine sp = spineOf(q, sz, st, hb2, hb4);
      // 擦り切れ: 継ぎ目・天地・帯の頂が、下地の色まで擦れる
      float ex = min(vUv.x, 1.0 - vUv.x), ey = min(q.y, sz.y - q.y);
      float rub = clamp(smoothstep(0.10, 0.0, ex) * 0.7 + smoothstep(0.011, 0.0, ey) + sp.rise * 0.55, 0.0, 1.0) * smoothstep(0.35, 0.75, tone.a + wear * 0.45 - 0.08);
      float flake = smoothstep(0.20, 0.42, tone.a + 0.35 * (1.0 - wear)); // 箔の剥げ
      vec3 lab = hb4 < 0.4 ? vec3(0.20, 0.035, 0.025) : hb4 < 0.7 ? vec3(0.028, 0.024, 0.022) : vec3(0.045, 0.075, 0.05);
      if (light < 0.075) lab = vec3(0.22, 0.045, 0.03);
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
      vec2 q = kind == 5 ? vUv * vec2(aspect, 1.0) * 0.33 : (prop ? tp.yz : vUv);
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
    float hgt = 0.27 + 0.13 * h11(id * 3.7 + sh);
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
    float bt = fract(yi / hgt * 5.0 + 0.4), bands = smoothstep(0.06 + fyb * 12.0, 0.02, abs(bt - 0.5)) * step(0.35, h11(id * 1.3 + sh)) * (1.0 - smoothstep(0.003, 0.012, fyb));
    c = mix(c, vec3(0.30, 0.21, 0.09), bands * 0.45);
    c *= mix(0.08, 1.0, gap) * mix(0.4, 1.0, seam);
    if (yi < 0.025) c = vec3(0.17, 0.1, 0.06);
    s.albedo = c; s.rough = 0.6; s.env = 0.4 * gap;
    if (uDetail > 0.5) s.n = tilt(n, vec2(-(fx - 0.5) * 1.1 * gap * (1.0 - thin), 0.0), gUx, gUy); // 丸い背
    s.glow = emit * (titled > 0.5 ? 0.12 : 0.6) * gap * seam;
  }
#else
  if (mat == 11) { // 銘板
    float t = plateText(vUv);
    s.wet = -t; // 本描画で使うために字の濃さを渡す（水とは重ならない）
    s.albedo = mix(vec3(0.10, 0.075, 0.04), vec3(0.018, 0.013, 0.008), t);
    look(L_METAL, S_METAL, vUv * vec2(0.34, 0.2), gUx * vec2(0.34, 0.2), gUy * vec2(0.34, 0.2));
    s.f0 = mix(vec3(0.60, 0.42, 0.20) * gT.rgb, vec3(0.03), t); s.rough = mix(gB.a, 0.8, t); s.n = bump(n, 0.6, gUx * vec2(0.34, 0.2), gUy * vec2(0.34, 0.2));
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
// 換気孔の手すりが落とす影。ランプまでの線が手すりの六角の面を横切る点で、手摺子と桟に隠れる割合を求める
float railShadow(vec3 p, vec3 l) {
  const float RA = SHAFT + 0.05;
  vec3 d = l - p;
  float t0 = -1e3, t1 = 1e3; vec2 n0 = vec2(1.0, 0.0), n1 = n0;
  for (int i = 0; i < 3; i++) {
    vec2 a = i == 0 ? vec2(1.0, 0.0) : i == 1 ? vec2(0.5, 0.8660254) : vec2(0.5, -0.8660254);
    float dn = dot(d.xz, a), pn = dot(p.xz, a);
    dn = abs(dn) < 1e-5 ? 1e-5 : dn;
    float ta = (-RA - pn) / dn, tb = (RA - pn) / dn;
    if (min(ta, tb) > t0) { t0 = min(ta, tb); n0 = a; }
    if (max(ta, tb) < t1) { t1 = max(ta, tb); n1 = a; }
  }
  if (t0 >= t1) return 1.0;
  float v = 1.0;
  for (int i = 0; i < 2; i++) {
    float t = i == 0 ? t0 : t1; vec2 a = i == 0 ? n0 : n1;
    if (t < 0.002 || t > 0.98) continue;
    vec3 q = p + d * t;
    if (q.y < 0.08 || q.y > ${f(RAIL_H + 0.1)}) continue;
    float w = 0.0012 + 0.075 * t / (1.0 - t) + gFw * 0.7;     // 半影の幅
    float al = dot(q.xz, vec2(-a.y, a.x)), sp = RA * 1.1547005 / 8.0;
    float x = abs(fract(al / sp + 0.5) - 0.5) * sp, big = abs(abs(al) - 4.0 * sp);
    #define COV(x, r) (min(1.0, (r) / w) * smoothstep((r) + w, max((r) - w, 0.0), x))
    float c = max(COV(x, 0.0095), COV(big, 0.026));
    c = max(c, max(COV(abs(q.y - ${f(RAIL_H - 0.005)}), 0.025), max(COV(abs(q.y - 0.845), 0.0065), COV(abs(q.y - 0.185), 0.0085))));
    float ring = length(vec2(abs(fract(al / sp) - 0.5) * sp, q.y - 0.9085));
    c = max(c, COV(abs(ring - 0.049), 0.0055));
    v *= 1.0 - c;
  }
  return v;
}

// 粗い面の鏡面反射（GGX）。返り値は D·V。F は呼ぶ側で掛ける
float ggx(float a, float nl, float nv, float nh) {
  float a2 = a * a, k = nh * nh * (a2 - 1.0) + 1.0;
  float vis = 0.5 / max(nl * sqrt(nv * nv * (1.0 - a2) + a2) + nv * sqrt(nl * nl * (1.0 - a2) + a2), 1e-4);
  return a2 / (k * k) * vis; // π は拡散のほうの 1/π と打ち消し合う
}
/** 光 1 つを足す。own = この室のランプの、焼き付けた見え具合（ほかの光では負） */
void addLight(vec3 p, vec3 n, vec3 V, ivec4 s, float own, float rough, vec3 f0, inout vec3 diff, inout vec3 spec, inout vec3 bounce) {
  vec3 o = vec3(s.xyz) * vec3(P_, H_, D_), l, E;
  int c = cellIndex(vCI + s.xyz);
  float size = 0.25, leak = 0.0, far = 16.0;
#ifdef PLAIN
  l = uLamp[s.w] + o;
#else
  if (s.w < 2) l = uLamp[s.w] + o;
  else {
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
  float vis = 1.0;
  if (own < 0.0) {
#ifdef PLAIN
    vis = visibility(p, l);
#else
    // 壁の中から漏れる光は、ホールの内側にあるものとして遮蔽を調べる（扉の奥の室では、遮るものがない）
    vec3 lv = l;
    if (leak > 0.5) lv.z = clamp(l.z, o.z - HHW + 0.02, o.z + HHW - 0.02);
    vis = leak > 0.5 && abs(p.z) > HHW + 0.005 && p.x < A_ + 2.0 ? 1.0 : visibility(p, lv);
#endif
  }
  if (vis <= 0.001) return;
  if (s.w < 2) E = lightRow(c, s.w).rgb;
  vec3 Ld = L / max(d, 1e-3);
  vec3 att = E * (uLampPower / (d2 + size) * smoothstep(far, far * 0.56, d) * vis);
  bounce += att;
  float ndl = max(dot(n, Ld), 0.0);
  if (ndl <= 0.0) return;
  if (own >= 0.0) {
    if (own < 0.004) return;
    att *= own;
    if (uDetail > 0.5) att *= railShadow(p, l);
  }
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
  vec3 books = vec3(0.19, 0.145, 0.10) * (0.4 + 1.0 * vnoise(vec3(along * 13.0, floor(lvl) * 7.0, 2.0))) * row;
  vec3 alb = mix(vec3(0.15, 0.095, 0.055), books, shelf);
  // 天井。換気孔の下では上の階の暗がりが映る
  float hx = max(abs(h.x), max(abs(0.5 * h.x + 0.8660254 * h.z), abs(0.5 * h.x - 0.8660254 * h.z)));
  alb = mix(alb, vec3(0.24, 0.22, 0.19) * smoothstep(SHAFT - 0.08, SHAFT + 0.08, hx), smoothstep(CEIL_ - 0.12, CEIL_ - 0.01, h.y));
  alb = mix(alb, vec3(0.17, 0.15, 0.125) * smoothstep(SHAFT - 0.08, SHAFT + 0.08, hx), smoothstep(0.06, 0.005, h.y));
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
    alb = h.y > 0.95 ? vec3(0.34, 0.31, 0.26) : vec3(0.14, 0.085, 0.05);
    float bed = step(3.95, h.x) * step(h.x, 4.75) * step(h.y, 2.0), pas = step(PD0, h.x) * step(h.x, PD1) * step(h.y, PDH);
    alb = mix(alb, vec3(0.055, 0.034, 0.022), bed) * (1.0 - pas * 0.97);
    alb = mix(alb, vec3(0.10, 0.075, 0.04), step(abs(h.x - 5.62), 0.18) * step(abs(h.y - 1.45), 0.11));
    n = vec3(0.0, 0.0, 1.0);
  } else if (ty <= t) {
    alb = R.y < 0.0 ? vec3(0.18, 0.165, 0.145) : vec3(0.30, 0.27, 0.23);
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
    float d2 = dot(L, L), v = visibility(h + n * 0.02, h + L);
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
  vec3 V = normalize(cameraPosition - vWorld);
  vec3 p = vLocal;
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
    float ang = atan(n.z, n.x), rib = 0.94 + 0.06 * cos(ang * 12.0) * smoothstep(0.97, 0.6, abs(n.y)); // 果実の筋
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
    for (int k = k0; k < k1; k++) addLight(p, s.n, V, SRC[k], k == 0 ? vAO.y : k == 1 ? vAO.z : -1.0, s.rough, s.f0, dd, sp, bb);
    float ao = clamp(vAO.x, 0.0, 1.0); // 縁の画素では補間がわずかに 0 を割る
    if (inHall) ao *= mix(1.0, 0.25, smoothstep(0.2, 1.1, abs(p.z) - HHW)); // 半開きの扉の奥は、ほとんど見えない
    float aoD = mix(1.0, ao, 0.5);
    vec3 albedo = s.albedo;
    // 擬似的な間接光（周囲の明るさに比例、向きを問わない）＋ごく弱い環境光
    vec3 indirect = (bb * 0.22 + ownAmb * 1.3) * ao * sqrt(ao) * (0.86 + 0.14 * s.n.y);
    if (inHall) {
      // 両隣の室の壁や床で跳ね返り、開口から回り込んでくる光
      int nx = cellIndex(vCI + ivec3(1, 0, 0));
      vec3 q0 = vec3(p.x - A_, p.y - 1.1, p.z), q1 = vec3(P_ - A_ - p.x, q0.yz);
      indirect += ((lightRow(vRow, 0).rgb + lightRow(vRow, 1).rgb) / (dot(q0, q0) + 1.2) + (lightRow(nx, 0).rgb + lightRow(nx, 1).rgb) / (dot(q1, q1) + 1.2)) * 0.05 * ao * ao;
    }
    col = albedo * (dd * aoD + indirect) + s.glow + sp * aoD;
    // まわりの映り込み。粗い面ほど弱く、浅い角度ほど強い
    float nv5 = 1.0 - max(dot(s.n, V), 0.0); nv5 = nv5 * nv5 * nv5 * nv5 * nv5;
    vec3 Fe = (s.f0 + (max(vec3(1.0 - s.rough), s.f0) - s.f0) * nv5) * s.env * (1.0 - 0.55 * s.rough) * mix(ao, 1.0, 0.3);
#if PART == 1 || PART == 3
    vec3 Re = reflect(-V, s.n), around;
    if (!inHall && !inPassage) around = shell(p, Re, 0.0);
    else around = mix(vec3(0.20, 0.17, 0.135), vec3(0.34, 0.31, 0.26), smoothstep(-0.3, 0.7, Re.y)) * (indirect * 2.6 + bb * 0.10);
    col += around * Fe * (PART == 3 ? 1.5 : 1.0);
#else
    col += indirect * Fe * 0.9;
#endif
#if PART == 1
    if (s.wet > 0.01) col += waterReflect(p, V, !inHall && !inPassage) * s.wet;
#elif PART == 2
    // 銘板: 刻んだ字の縁だけは、近づけば暗がりでも読める
    if (mat == 11) col += vec3(0.95, 0.72, 0.38) * (0.006 + 0.03 * dot(bb, vec3(0.333))) * (1.0 + s.wet) * smoothstep(4.0, 1.0, dist);
    if (mat == 6) {
      // 古い鏡: 銀が曇り、縁ほど黒ずむ
      float haze = fbm(vec3(vUv * vec2(3.0, 6.0), 4.0), gFwUv.y * 6.0);
      vec2 eg = min(vUv, 1.0 - vUv) * vec2(0.62, 1.2);
      float worn = smoothstep(0.0, 0.09, min(eg.x, eg.y) + (haze - 0.5) * 0.08);
      col += mirrorReflect(p, reflect(-V, n)) * (0.55 + 0.45 * haze) * worn + (0.003 + 0.006 * haze) * (0.3 * hueOf(ownAmb) + bb * 0.25);
    }
#endif
  }

#if PART == 4
  if (mat == 2 && !prop && uHoverId >= 0.0 && abs(floor(vBook.x * 640.0 + 0.5) - uHoverId) < 0.5 && distance(vCellOff, uHoverOff) < 0.01) {
    col = col * 1.7 + hueOf(ownAmb) * 0.012 * (0.6 + 0.4 * sin(uTime * 3.0));
  }
#endif

  // ── 大気: ランプの周りの光の散乱（点光源の単一散乱の解析解）──
  vec3 rd = (vWorld - cameraPosition) / max(dist, 1e-4);
  vec3 scat = vec3(0.0);
  for (int i = 0; i < ${MAX_SCATTER}; i++) {
    if (i >= uScatterCount) break;
    vec3 oc = cameraPosition - uScatterPos[i];
    float b = dot(rd, oc);
    float h2 = max(dot(oc, oc) - b * b, 0.004);
    float h = sqrt(h2);
    // atan((dist+b)/h) - atan(b/h) を 1 回の 2 引数 atan で（差は 0..π なので象限も正しい）
    scat += uScatterCol[i] * (atan(dist * h, h2 + b * (dist + b)) / h);
  }
  float fogF = 1.0 - exp(-dist * uFogDensity);
  float fogE = s.emissive > 0.0 ? fogF * 0.55 : fogF;
  float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = mix(col, vec3(l), fogF * uDesat);
  col = mix(col, uFogColor, fogE);
  col += scat * uScatter;
  gl_FragColor = vec4(col * uExposure, 1.0);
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
export const FOG = { density: 0.036, scatter: 0.006, desat: 0.75, color: [0.006, 0.0048, 0.0036] as const };

/** 材質: 前半 = 組（PART）ごと、後半 = 同じ組の、異変のない室用（PLAIN）。uniform は共有なので、どれかひとつを変えればよい */
export function createLibraryMaterials(field: LampField, props: THREE.Texture, noise: THREE.Data3DTexture, maps: MaterialMaps) {
  const lamps = lampPositions().map((p) => new THREE.Vector3(...p));
  const vecs = () => Array.from({ length: MAX_SCATTER }, () => new THREE.Vector3());
  const uniforms = {
    uNoise: { value: noise },
    uLamp: { value: lamps },
    uIdx: { value: field.index },
    uLights: { value: field.lights },
    uCells: { value: field.cells },
    uProps: { value: props },
    uExposure: { value: 1 },
    uBase: { value: new THREE.Vector3() },
    uGlyphs: { value: createGlyphTexture() },
    uBump: { value: maps.bump },
    uTone: { value: maps.tone },
    uTool: { value: createToolingTexture(ALPHABET.slice(0, 22)) },
    uDetail: { value: 1 },
    uLampPower: { value: 1.25 },
    uLampEmissive: { value: 2.6 },
    uFogColor: { value: new THREE.Color(...FOG.color) },
    uFogDensity: { value: FOG.density },
    uDesat: { value: FOG.desat },
    uScatterPos: { value: vecs() },
    uScatterCol: { value: vecs() },
    uScatterCount: { value: 0 },
    uScatter: { value: FOG.scatter },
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
