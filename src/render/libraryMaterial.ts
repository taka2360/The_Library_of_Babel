import * as THREE from 'three';
import {
  A, P, D, H, CEIL, HALL_HW, SHAFT_A, SHELF_DEPTH, BED_DOOR, PASS_DOOR, STAIR_X, STAIR_Z, STAIR_R, lampPositions,
} from '../world/layout';
import { LAMP_GLSL } from '../world/lamps';
import { M } from '../world/geo';
import { createGlyphTexture } from './plate';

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
`;

// 本の番号・材質・部屋の乱数・セルの位置は面の中で一定の値なので flat で渡す。
// 補間すると画素ごとにごくわずかな誤差が乗り、それをハッシュに通すと増幅されて、
// 一部の本の背が画素ごとに別の色になる縦縞（z-fighting のように見える）になっていた。
const vert = /* glsl */ `
${common}
attribute float aMat;
attribute vec3 aBook;
attribute float aAO;
attribute vec4 aCell;
attribute vec4 aState;
attribute vec2 aClim;
attribute float aVar;
varying vec3 vLocal;
varying vec3 vWorld;
varying vec3 vN;
varying vec2 vUv;
flat varying vec3 vBook;
flat varying float vMat;
varying float vAO;
flat varying float vSeed;
flat varying vec3 vCellOff;
flat varying ivec3 vCI;      // 基準の室からのずれ（室, 階, 回廊）
flat varying vec3 vClim;     // 湿り, 背表紙の色, 扉の様子
// 深度の前処理パスと本描画で gl_Position をビット単位で一致させる（深度テストを LEQUAL で通すため）
invariant gl_Position;
void main() {
  vLocal = position;
  vCellOff = aCell.xyz;
  vCI = ivec3(floor(aCell.xyz / vec3(P_, H_, D_) + 0.5));
  vClim = vec3(aClim, aState.z);
  // 部屋ごとの小さな違い: 室の状態が選ばなかった部品は画面外へ。印は 組×16 + 選択肢（geo.ts の variant）
  if (aVar > 0.5) {
    int tag = int(aVar + 0.5), grp = tag / 16, want = tag - grp * 16;
    int have = int((grp == 1 ? aState.x : grp == 2 ? aState.y : grp == 3 ? aState.z : aState.w) + 0.5);
    // 閉じた扉は、半開きのときだけ消える（下から光が漏れているときは閉じている）
    bool show = grp == 3 && want == 0 ? have != 1 : have == want;
    if (!show) { gl_Position = vec4(0.0, 0.0, -2.0, 1.0); return; }
  }
  vec3 w = position + aCell.xyz;
  vWorld = w;
  vN = normal;
  vUv = uv;
  vBook = aBook;
  vMat = aMat;
  vAO = aAO;
  vSeed = aCell.w;
  gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
}
`;

// 材質の組（PART）。水と鏡の計算は、使わない面でもシェーダーにあるだけで全体を 2 割ほど遅くするので、
// 必要な面だけに持たせる。面の振り分けは streaming.ts の splitParts
//   0: 下の 2 つ以外のすべて  1: 床（水の反射）  2: 鏡・銘板・扉の下の光
export const partOf = (mat: number) => mat === M.FLOOR ? 1 : mat === M.MIRROR || mat === M.PLATE || mat === M.GLOW ? 2 : 0;

const frag = /* glsl */ `
${common}
${LAMP_GLSL}
uniform vec3 uLamp[2];
uniform vec3 uScatterTint;
uniform float uExposure;
uniform ivec3 uBase;          // 基準の室の番号（室, 階, 回廊）
uniform sampler2D uGlyphs;
uniform float uLampPower;
uniform float uLampEmissive;
uniform vec3 uFogColor;
uniform float uFogDensity;
uniform float uDesat;
uniform vec4 uScatterPos[${MAX_SCATTER}]; // w = 明るさ
uniform int uScatterCount;
uniform float uScatter;
uniform float uAmbient;
uniform vec3 uHoverOff;
uniform float uHoverId;
flat varying vec3 vCellOff;
flat varying ivec3 vCI;
flat varying vec3 vClim;
varying vec3 vLocal;
varying vec3 vWorld;
varying vec3 vN;
varying vec2 vUv;
flat varying vec3 vBook;
flat varying float vMat;
varying float vAO;
flat varying float vSeed;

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

struct Surf { vec3 albedo; float spec; float shin; vec3 specTint; float emissive; float wet; };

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
// 背表紙がひと色にそろった室（climate.ts の SPINE）。0 ならいつもの混ざった色
vec3 spineColor(float hsh) {
  int k = int(vClim.y + 0.5);
  float j = 0.86 + 0.28 * fract(hsh * 37.0);
  vec3 c = leather(hsh);
  if (k == 1) c = vec3(0.50, 0.45, 0.35) * j;        // 羊皮紙
  else if (k == 2) c = vec3(0.050, 0.045, 0.041) * j; // 黒
  else if (k == 3) c = vec3(0.21, 0.22, 0.20) * j;   // 灰
  else if (k == 4) c = vec3(0.42, 0.028, 0.022) * j; // 真紅
  return c;
}

// 床の水。0 = 乾いた石、1 = 水の膜。室の境い目では必ず乾かして、隣の室と継ぎ目が出ないようにする
float wetness(vec3 p) {
  float d = vClim.x;
  if (d <= 0.02) return 0.0;
  float n = vnoise(vec3(p.x * 0.55, 3.7, p.z * 0.55)) * 0.7 + vnoise(vec3(p.x * 1.7, 9.1, p.z * 1.7)) * 0.3;
  float border = smoothstep(0.0, 1.1, min(p.x + 3.6, 7.6 - p.x)) * (p.z > HHW && p.x > A_ + 2.0 ? smoothstep(0.0, 1.0, min(p.z - HHW, D_ - HHW - p.z)) : 1.0);
  float cover = (d >= 1.0 ? 1.0 : d * 0.68) * border; // 1 以上は一面の水、それ未満は水たまり
  return smoothstep(1.0 - cover, 1.0 - cover + 0.07, n);
}

Surf surface(int mat, vec3 p, vec3 n, vec3 V) {
  Surf s;
  s.spec = 0.04; s.shin = 12.0; s.specTint = vec3(1.0); s.emissive = 0.0; s.wet = 0.0;
  if (mat == 0 || mat == 7) { // 漆喰・天井
    float m = fbm(p * 3.1, gFw * 3.1) * 0.6 + fbm(p * 17.0, gFw * 17.0) * 0.4;
    s.albedo = vec3(0.47, 0.43, 0.37) * (0.78 + 0.35 * m);
    if (mat == 7) s.albedo *= 0.72;
    // 湿った区域では、壁の裾と天井に染みが浮く
    float st = smoothstep(0.45, 0.62, m + (mat == 7 ? 0.0 : 0.16 * smoothstep(1.6, 0.0, p.y)));
    s.albedo *= mix(vec3(1.0), vec3(0.60, 0.57, 0.50), st * min(vClim.x, 1.0) * 0.8);
    s.spec = 0.03; s.shin = 6.0;
  } else if (mat == 1 || mat == 8) { // 木
    vec3 q = p * vec3(5.0, 0.6, 5.0);
    float g = fbm(q + fbm(p * 2.0, gFw * 2.0) * 2.0, gFw * 5.0);
    float rings = 0.5 + 0.5 * sin(g * 28.0);
    vec3 base = mat == 1 ? vec3(0.20, 0.12, 0.068) : vec3(0.095, 0.058, 0.036);
    s.albedo = base * (0.75 + 0.35 * rings) * (0.85 + 0.3 * fbm(p * 9.0, gFw * 9.0));
    s.spec = mat == 1 ? 0.22 : 0.14; s.shin = 34.0; s.specTint = vec3(1.0, 0.92, 0.8);
  } else if (mat == 2) { // 本
    float id = floor(vBook.x * 640.0 + 0.5);
    float hb = h21(vec2(id * 1.37 + 0.11, vSeed * 917.0 + 3.0));
    float hb2 = h21(vec2(id * 3.11, vSeed * 211.0 + 9.0));
    vec3 c = spineColor(hb);
    float wear = vBook.y;
    c *= 0.75 + 0.45 * hb2;
    c = mix(c, vec3(dot(c, vec3(0.333))), (0.25 + wear * 0.3) * (vClim.y > 3.5 ? 0.3 : 1.0));
    int kind = int(vBook.z + 0.5);
    s.spec = 0.08; s.shin = 18.0;
    if (kind == 1) { // 背表紙
      float y = vUv.y;
      float band = 0.0;
      float nb = floor(hb2 * 3.0) + 2.0;
      // 帯の縁を 1 画素ぶんぼかし、帯が画素より細くなったら面積に応じて薄める（遠くできらきら明滅しない）
      float fy = gFwUv.y;
      float bandK = 0.016 / (0.016 + fy);
      for (int i = 0; i < 5; i++) {
        if (float(i) >= nb) break;
        float yc = 0.12 + float(i) * (0.76 / (nb - 1.0));
        band = max(band, smoothstep(0.012 + fy, 0.004 - fy, abs(y - yc)) * bandK);
      }
      // 題の札（判読できない 25 記号の痕跡）
      float lab = step(0.6, y) * step(y, 0.76) * step(0.18, vUv.x) * step(vUv.x, 0.82);
      float glyph = step(0.55, h21(floor(vec2(vUv.x * 7.0, y * 60.0)) + id)) * step(0.64, y) * step(y, 0.72) * step(0.3, vUv.x) * step(vUv.x, 0.7);
      // 記号の升が画素より小さくなったら平均の濃さ（0.45）に
      glyph = mix(glyph, 0.45 * step(0.64, y) * step(y, 0.72) * step(0.3, vUv.x) * step(vUv.x, 0.7), smoothstep(0.4, 1.0, fy * 60.0));
      vec3 gilt = vec3(0.42, 0.31, 0.13);
      c = mix(c, c * 0.55, lab * step(0.5, hb2));
      c = mix(c, gilt, max(band, glyph) * (1.0 - wear * 0.6));
      s.spec = mix(0.08, 0.5, max(band, glyph)); s.shin = mix(18.0, 50.0, band);
      s.specTint = mix(vec3(1.0), vec3(1.0, 0.8, 0.45), band);
      // 擦り切れ
      float edge = smoothstep(0.08, 0.0, min(vUv.x, 1.0 - vUv.x)) + smoothstep(0.04, 0.0, min(y, 1.0 - y));
      c = mix(c, c * 1.5 + 0.04, edge * wear * 0.6);
      c *= 0.85 + 0.3 * mix(vnoise(vec3(vUv * vec2(8.0, 40.0), id)), 0.5, smoothstep(0.4, 1.0, fy * 40.0));
    } else if (kind == 4) { // 開いた頁: 紙と、判読できない細かな文字の列
      vec2 q = vUv * vec2(1.0, 1.0);
      float margin = step(0.018, q.x) * step(q.x, 0.172) * step(0.02, q.y) * step(q.y, 0.25);
      float row = step(0.45, fract(q.y * 160.0));
      float ch = step(0.3, h21(floor(vec2(q.x * 520.0, q.y * 160.0)) + id));
      // 文字の列が画素より細かくなったら平均の濃さに（モアレ防止）
      row = mix(row, 0.55, smoothstep(0.3, 0.8, gFwUv.y * 160.0));
      ch = mix(ch, 0.7, smoothstep(0.3, 0.8, gFwUv.x * 520.0));
      c = vec3(0.50, 0.44, 0.33) * (0.9 + 0.1 * vnoise(vec3(q * 30.0, id)));
      c *= 1.0 - 0.45 * margin * row * ch;
      s.spec = 0.03;
    } else if (kind == 2) { // 天地＝紙の小口
      // 紙の重なりの縞（周期 5mm）。画素より細かくなったら消す
      float stripeK = 1.0 - smoothstep(0.003, 0.007, gFw);
      c = mix(vec3(0.42, 0.37, 0.28), c, 0.25) * (0.8 + 0.2 * stripeK * sin(p.x * 900.0 + p.z * 900.0));
    }
    s.albedo = c;
  } else if (mat == 3) { // 真鍮
    float big = fbm(p * 1.7 + vSeed * 13.0, gFw * 1.7);
    s.albedo = vec3(0.10, 0.075, 0.04) * (0.7 + 0.5 * big);
    s.spec = 0.9; s.shin = 46.0; s.specTint = vec3(0.95, 0.72, 0.38);
  } else if (mat == 4) { // ランプ
    s.albedo = vec3(0.0);
    s.emissive = 1.0;
  } else if (mat == 5) { // 床石
    vec2 t = p.xz / 0.62;
    vec2 cell = floor(t), fr = fract(t);
    float gw = 0.025 + gFw / 0.62; // 目地の幅を画素幅ぶん広げ、遠くで目地が明滅しないように
    float grout = smoothstep(0.0, gw, fr.x) * smoothstep(1.0, 1.0 - gw, fr.x) * smoothstep(0.0, gw, fr.y) * smoothstep(1.0, 1.0 - gw, fr.y);
    grout = mix(grout, 0.9, smoothstep(0.08, 0.25, gFw / 0.62)); // さらに遠くでは平均値へ
    float tv = h21(cell + vSeed * 31.0);
    vec3 c = mix(vec3(0.15, 0.14, 0.125), vec3(0.24, 0.21, 0.18), tv);
    c *= 0.8 + 0.4 * fbm(p * 6.0, gFw * 6.0);
    s.albedo = c * mix(0.35, 1.0, grout);
    s.spec = 0.35 * grout * (0.6 + 0.4 * fbm(p * 2.5, gFw * 2.5)); s.shin = 70.0;
    s.wet = n.y > 0.5 ? wetness(p) : 0.0;
    s.albedo *= mix(1.0, 0.42, smoothstep(0.0, 0.5, s.wet));
    s.spec *= 1.0 - s.wet;
#if PART == 2
  } else if (mat == 11) { // 銘板
    float t = plateText(vUv);
    s.wet = -t; // 本描画で使うために字の濃さを渡す（水とは重ならない）
    s.albedo = mix(vec3(0.10, 0.075, 0.04), vec3(0.018, 0.013, 0.008), t);
    s.spec = mix(0.5, 0.05, t); s.shin = 40.0; s.specTint = vec3(0.95, 0.72, 0.38);
  } else if (mat == 12) { // 扉の下の隙間の光
    s.albedo = vec3(0.0); s.emissive = 1.0;
  } else if (mat == 6) { // 鏡
    s.albedo = vec3(0.012);
    s.spec = 0.0; s.shin = 40.0;
#endif
  } else if (mat == 9) { // 遠景の本の壁
    float u = vUv.x, y = vUv.y;
    float sh = floor((y - 0.1) / 0.48);
    float yi = (y - 0.1) - sh * 0.48;
    float bx = u / 0.045 + h11(sh + vBook.x * 7.0) * 3.0;
    float id = floor(bx);
    float hb = h21(vec2(id, sh * 13.0 + vBook.x * 5.0 + vSeed * 40.0));
    float hgt = 0.27 + 0.13 * h11(id * 3.7 + sh);
    vec3 c = spineColor(hb) * (0.8 + 0.4 * h11(id + 7.0));
    float fyb = gFwUv.y, fxb = gFwUv.x / 0.045; // 画素幅（UV / 本の幅）
    float gap = smoothstep(hgt + fyb * 0.5, hgt - 0.01 - fyb * 0.5, yi);
    float sw = 0.08 + fxb;
    float seam = smoothstep(0.0, sw, fract(bx)) * smoothstep(1.0, 1.0 - sw, fract(bx));
    seam = mix(seam, 0.8, smoothstep(0.3, 0.7, fxb)); // 本 1 冊が画素より細ければ平均値
    c *= mix(0.08, 1.0, gap) * mix(0.4, 1.0, seam);
    if (yi < 0.025) c = vec3(0.17, 0.1, 0.06);
    s.albedo = c;
  } else { // 石
    float m = fbm(p * 2.3, gFw * 2.3) * 0.7 + fbm(p * 21.0, gFw * 21.0) * 0.3;
    s.albedo = vec3(0.34, 0.31, 0.27) * (0.7 + 0.45 * m);
    s.spec = 0.05; s.shin = 10.0;
  }
  return s;
}

// 照らしうる室（この室からのずれ: 室, 階, 回廊）。0-6 閲覧室、7-8 ホール、9-12 横通路
const ivec3 LAMP_OFS[13] = ivec3[13](
  ivec3(0, 0, 0), ivec3(1, 0, 0), ivec3(-1, 0, 0), ivec3(0, -1, 0), ivec3(0, 1, 0), ivec3(0, -2, 0), ivec3(0, 2, 0),
  ivec3(0, 0, 0), ivec3(1, 0, 0),
  ivec3(0, 0, 0), ivec3(1, 0, 0), ivec3(0, 0, 1), ivec3(1, 0, 1));
// i = どちらのランプか、o = どの室のランプか（この室からのずれ: 室, 階, 回廊）
void lampContrib(vec3 p, vec3 n, vec3 V, int i, ivec3 o, bool test, inout vec3 diff, inout vec3 spec, inout vec3 bounce, float shin) {
  vec3 l = uLamp[i] + vec3(o) * vec3(P_, H_, D_);
  vec3 L = l - p;
  float d2 = dot(L, L);
  float d = sqrt(d2);
  if (d > 16.0) return;
  float vis = test ? visibility(p, l) : 1.0;
  if (vis <= 0.001) return;
  ivec3 c = vCI + o;
  vec4 t = lampCell(c);
  vec3 Ld = L / d;
  vec3 att = lampTint(t.b) * (lampLevel(t, i, c.x) * uLampPower / (d2 + 0.25) * smoothstep(16.0, 9.0, d) * vis);
  float ndl = max(dot(n, Ld), 0.0);
  diff += att * ndl;
  vec3 hv = normalize(Ld + V);
  spec += att * (ndl * pow(max(dot(n, hv), 0.0), shin) * (shin + 8.0) / 25.0);
  bounce += att;
}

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
  int cnt = uScatterCount > 0 ? 18 : 0;
  for (int k = 14; k < cnt; k++) {
    ivec3 o = LAMP_OFS[k >> 1];
    vec3 L = uLamp[k & 1] + vec3(o) * vec3(P_, H_, D_) - h;
    float d2 = dot(L, L), v = visibility(h + n * 0.02, h + L);
    vec4 lt = lampCell(vCI + o);
    c += lampTint(lt.b) * (lampLevel(lt, k & 1, vCI.x + o.x) * uLampPower * v / (d2 + 0.25) * (0.12 + 0.88 * max(dot(n, L), 0.0) / sqrt(d2)));
  }
  c = alb * (c + lampTint(lampCell(vCI).b) * uAmbient);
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
  vec3 n = normalize(vec3(w.x * 0.005, 1.0, w.y * 0.005));
  vec3 R = reflect(-V, n);
  R.y = max(R.y, 0.004);
  float cosT = max(dot(n, V), 0.0);
  // 実際の水より足もとの映り込みを強くする（狭い室では、ほとんどの水面を見下ろすことになるため）
  float fr = 0.2 + 0.8 * pow(1.0 - cosT, 3.0);
  vec3 c = vec3(0.0);
  int cnt = uScatterCount > 0 ? 6 : 0; // 定数にしない（展開させないため）
  for (int k = 0; k < cnt; k++) {
    int i = k & 1, dr = k / 2 - 1;
    vec4 t = lampCell(vCI + ivec3(dr, 0, 0));
    vec3 L = uLamp[i] + vec3(float(dr) * P_, 0.0, 0.0) - p;
    float a = dot(L, R);
    if (a <= 0.0) continue;
    float v = dr == 0 && room ? 1.0 : visibility(p, p + L);
    if (v <= 0.001) continue;
    float e2 = max(dot(L, L) - a * a, 0.0), rr = 0.085 + a * 0.012;
    c += lampTint(t.b) * (lampLevel(t, i, vCI.x + dr) * v * (2.4 * smoothstep(rr * rr * 2.2, rr * rr * 0.3, e2) + 0.0035 / (e2 + 0.03)));
  }
  if (room) {
    // 反射の先が当たる壁（書棚の面）か天井を求め、そこの明るさを近くのランプ 2 つから見積もる
    float tHit = (CEIL_ - p.y) / R.y;
    for (int k = 0; k < 6; k++) {
      float a = float(k) * 1.0471976;
      vec2 nn = vec2(cos(a), sin(a));
      float dn = dot(R.xz, nn);
      if (dn > 1e-4) tHit = min(tHit, (A_ - ${f(SHELF_DEPTH)} - dot(p.xz, nn)) / dn);
    }
    vec3 h = p + R * tHit;
    vec4 t = lampCell(vCI);
    float e = 0.0;
    for (int i = 0; i < 2; i++) { vec3 L = uLamp[i] - h; e += lampLevel(t, i, vCI.x) / (dot(L, L) + 0.45); }
    float shelf = smoothstep(0.06, 0.14, h.y) * smoothstep(2.56, 2.46, h.y);
    float lvl = (h.y - 0.1) / 0.48, up = fract(lvl);
    float row = 1.0 - 0.82 * smoothstep(0.60, 0.80, up) * smoothstep(1.0, 0.95, up); // 本の上の暗い隙間
    float along = abs(h.z) > 1.8 ? h.x : h.z; // 本 1 冊ごとの濃淡
    vec3 books = vec3(0.19, 0.145, 0.10) * (0.4 + 1.0 * vnoise(vec3(along * 13.0, floor(lvl) * 7.0, 2.0))) * row;
    vec3 alb = mix(vec3(0.15, 0.095, 0.055), books, shelf);
    // 天井。換気孔の下では上の階の暗がりが映る
    float hx = max(abs(h.x), max(abs(0.5 * h.x + 0.8660254 * h.z), abs(0.5 * h.x - 0.8660254 * h.z)));
    alb = mix(alb, vec3(0.24, 0.22, 0.19) * smoothstep(SHAFT - 0.08, SHAFT + 0.08, hx), smoothstep(CEIL_ - 0.12, CEIL_ - 0.01, h.y));
    c += lampTint(t.b) * alb * (e * 0.7 + 0.01);
  }
  return c * fr;
}
#endif

void main() {
  gFw = length(fwidth(vLocal)) * 0.7;
  gFwUv = fwidth(vUv);
#if PART == 1
  const int mat = 5;
#else
  int mat = int(vMat + 0.5);
#endif
  vec3 n = normalize(vN);
  vec3 V = normalize(cameraPosition - vWorld);
  vec3 p = vLocal;
  Surf s = surface(mat, p, n, V);

  vec3 col;
  float dist = length(cameraPosition - vWorld);
  vec4 own = lampCell(vCI);
  vec3 ownTint = lampTint(own.b);
  if (mat == 12) {
    col = vec3(1.0, 0.76, 0.46) * 0.55;
  } else if (s.emissive > 0.0) {
    // ランプの果実: 縁が少し暗く、中心が明るい。弱った灯りは芯だけが残る
    float lv = lampLevel(own, p.z > 0.0 ? 0 : 1, vCI.x);
    float rim = pow(max(dot(n, V), 0.0), mix(2.6, 0.6, smoothstep(0.05, 0.6, lv)));
    float vein = 0.85 + 0.15 * fbm(p * 40.0, gFw * 40.0);
    col = ownTint * ownTint * uLampEmissive * (0.5 * smoothstep(0.0, 0.5, lv) + 0.9 * rim) * vein * pow(lv, 0.8);
  } else {
    // 横通路は x が大きい側だけ（同じ奥行きにある寝室の中は、ホールと同じ扱い）
    bool inPassage = p.z > HHW + 0.005 && p.x > A_ + 2.0;
    bool inHall = !inPassage && p.x > A_ - 0.01;
    vec3 dd = vec3(0.0), sp = vec3(0.0), bb = vec3(0.0);
    // 照らしうるランプを 1 つのループで回す。1 灯ずつ書き並べると遮蔽判定が灯の数だけ展開され、
    // Direct3D でのコンパイルが何十秒もかかる
    int k0 = inPassage ? 9 : inHall ? 7 : 0;
    int k1 = inPassage ? 13 : inHall ? 9 : 7;
    for (int k = k0 * 2; k < k1 * 2; k++) lampContrib(p, n, V, k & 1, LAMP_OFS[k >> 1], k > 1, dd, sp, bb, s.shin);
    // 寝室の扉の下から漏れる光が、床と階段の裾を照らす
    if (inHall && vClim.z > 1.5 && p.z < HHW + 0.06) {
      vec3 g = vec3(max(abs(p.x - ${f((BED_DOOR.x0 + BED_DOOR.x1) / 2)}) - 0.36, 0.0), p.y, HHW + 0.05 - p.z);
      float d2 = dot(g, g);
      float e = 0.075 / (d2 + 0.045) * exp(-d2 * 0.55) * (0.25 + 0.75 * max(dot(n, vec3(0.0, 0.25, 0.97)), 0.0));
      dd += vec3(1.0, 0.78, 0.5) * e;
      bb += vec3(1.0, 0.78, 0.5) * e * 0.3;
    }
    float ao = vAO;
    if (inHall) ao *= mix(1.0, 0.25, smoothstep(0.2, 1.1, p.z - HHW)); // 半開きの扉の奥は、ほとんど見えない
    float aoD = mix(1.0, ao, 0.65);
    vec3 albedo = s.albedo;
    // 擬似的な間接光（周囲の明るさに比例、向きを問わない）＋ごく弱い環境光
    vec3 indirect = (bb * 0.1 + ownTint * uAmbient) * ao * ao;
    if (inHall) {
      // 両隣の室の壁や床で跳ね返り、開口から回り込んでくる光
      vec4 nx = lampCell(vCI + ivec3(1, 0, 0));
      vec3 q0 = vec3(p.x - A_, p.y - 1.1, p.z), q1 = vec3(P_ - A_ - p.x, q0.yz);
      indirect += (ownTint * (lampLevel(own, 0, vCI.x) + lampLevel(own, 1, vCI.x)) / (dot(q0, q0) + 1.2)
        + lampTint(nx.b) * (lampLevel(nx, 0, vCI.x + 1) + lampLevel(nx, 1, vCI.x + 1)) / (dot(q1, q1) + 1.2)) * 0.011 * ao * ao;
    }
    col = albedo * (dd * aoD + indirect);
    col += sp * s.spec * s.specTint * aoD;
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
      col += mirrorReflect(p, reflect(-V, n)) * (0.55 + 0.45 * haze) * worn + (0.003 + 0.006 * haze) * (0.3 * ownTint + bb * 0.25);
    }
#endif
  }

  if (mat == 2 && uHoverId >= 0.0 && abs(floor(vBook.x * 640.0 + 0.5) - uHoverId) < 0.5 && distance(vCellOff, uHoverOff) < 0.01) {
    col = col * 1.7 + ownTint * 0.012 * (0.6 + 0.4 * sin(uTime * 3.0));
  }

  // ── 大気: ランプの周りの光の散乱（点光源の単一散乱の解析解）──
  vec3 rd = (vWorld - cameraPosition) / max(dist, 1e-4);
  float scat = 0.0;
  for (int i = 0; i < ${MAX_SCATTER}; i++) {
    if (i >= uScatterCount) break;
    vec3 oc = cameraPosition - uScatterPos[i].xyz;
    float b = dot(rd, oc);
    float h2 = max(dot(oc, oc) - b * b, 0.004);
    float h = sqrt(h2);
    // atan((dist+b)/h) - atan(b/h) を 1 回の 2 引数 atan で（差は 0..π なので象限も正しい）
    scat += uScatterPos[i].w * atan(dist * h, h2 + b * (dist + b)) / h;
  }
  float fogF = 1.0 - exp(-dist * uFogDensity);
  float fogE = s.emissive > 0.0 ? fogF * 0.55 : fogF;
  float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = mix(col, vec3(l), fogF * uDesat);
  col = mix(col, uFogColor, fogE);
  col += uScatterTint * scat * uScatter;
  gl_FragColor = vec4(col * uExposure, 1.0);
}
`;

/** 値ノイズの格子点の乱数（64³、周期的に繰り返す） */
function createNoiseTexture() {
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
export function createDepthPrepassMaterial() {
  return new THREE.ShaderMaterial({
    vertexShader: vert,
    fragmentShader: /* glsl */ `void main() { gl_FragColor = vec4(0.0); }`,
    side: THREE.FrontSide,
    colorWrite: false,
  });
}

/** 霧と散乱の基準値。区域の空気（霞）に応じて main がここから増減させる */
export const FOG = { density: 0.036, scatter: 0.006, desat: 0.75 };

/** 組（PART）ごとの 3 つの材質。uniform は共有なので、どれかひとつを変えればよい */
export function createLibraryMaterials(lampTex: THREE.Data3DTexture, wave: THREE.Vector3) {
  const lamps = lampPositions().map((p) => new THREE.Vector3(...p));
  const scatter = Array.from({ length: MAX_SCATTER }, () => new THREE.Vector4());
  const uniforms = {
    uNoise: { value: createNoiseTexture() },
    uLamp: { value: lamps },
    uLampTex: { value: lampTex },
    uWave: { value: wave },
    uFlicker: { value: 1 },
    uExposure: { value: 1 },
    uScatterTint: { value: new THREE.Color(1.0, 0.74, 0.46) },
    uBase: { value: new THREE.Vector3() },
    uGlyphs: { value: createGlyphTexture() },
    uLampPower: { value: 1.25 },
    uLampEmissive: { value: 2.6 },
    uFogColor: { value: new THREE.Color(0.006, 0.0048, 0.0036) },
    uFogDensity: { value: FOG.density },
    uDesat: { value: FOG.desat },
    uScatterPos: { value: scatter },
    uScatterCount: { value: 0 },
    uScatter: { value: FOG.scatter },
    uAmbient: { value: 0.009 },
    uTime: { value: 0 },
    uHoverOff: { value: new THREE.Vector3() },
    uHoverId: { value: -1 },
  };
  const make = (part: number) => new THREE.ShaderMaterial({
    vertexShader: vert,
    fragmentShader: frag,
    defines: { PART: part },
    // 片面だけ描く。全室が閉じた形なので裏面は見えない（裏面と表面が同じ平面で重なる z-fighting もなくなる）
    side: THREE.FrontSide,
    // 前処理パスで書いた深度と等しい画素だけを塗る
    depthWrite: false,
    depthFunc: THREE.LessEqualDepth,
    uniforms,
  });
  return [make(0), make(1), make(2)];
}
