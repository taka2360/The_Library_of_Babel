import * as THREE from 'three';
import {
  A, P, D, H, CEIL, HALL_HW, SHAFT_A, RAIL_H, STAIR_X, STAIR_Z, STAIR_R, STAIR_POST, STAIR_STEPS, STAIR_ENTRY,
  PASS, PASS_DOOR, SHELF_DEPTH, SHELF_INNER_W, SHELF_LEVELS, SHELF_BASE, SHELF_PITCH, BOOKS_PER_SHELF, lampPositions,
} from '../../world/layout';

// 第Ⅰ・Ⅱ層: 図書館を水平に切断した、無限に続く断面模型。
// 全室が同一の構造なので、1 セル分の符号付き距離関数（SDF）を周期的に繰り返せば、どこまでも続く図書館になる。
// 切断面より上は取り除き、下へは換気孔越しに何十階も見通す。座標はすべて「基準の室（現在の階の、注視点に最も近い室）の床の中心」からの m。

const f = (x: number) => x.toFixed(5);
const L = lampPositions();

const defs = /* glsl */ `
#define A_ ${f(A)}
#define P_ ${f(P)}
#define D_ ${f(D)}
#define H_ ${f(H)}
#define CEIL_ ${f(CEIL)}
#define HHW ${f(HALL_HW)}
#define SHAFT ${f(SHAFT_A)}
#define RAILH ${f(RAIL_H)}
#define STX ${f(STAIR_X)}
#define STZ ${f(STAIR_Z)}
#define STR ${f(STAIR_R)}
#define STPOST ${f(STAIR_POST)}
#define STSTEPS ${f(STAIR_STEPS)}
#define STENTRY ${f(STAIR_ENTRY)}
#define PXC ${f((PASS.x0 + PASS.x1) / 2)}
#define PXH ${f((PASS.x1 - PASS.x0) / 2)}
#define PZH ${f((D - 2 * HALL_HW - 0.3) / 2)}
#define PASSH ${f(PASS.h)}
#define PDC ${f((PASS_DOOR.x0 + PASS_DOOR.x1) / 2)}
#define PDHW ${f((PASS_DOOR.x1 - PASS_DOOR.x0) / 2)}
#define PDH ${f(PASS_DOOR.h)}
#define PD0 ${f(PASS_DOOR.x0)}
#define PD1 ${f(PASS_DOOR.x1)}
#define SHD ${f(SHELF_DEPTH)}
#define SHIW ${f(SHELF_INNER_W / 2)}
#define SHLV ${f(SHELF_LEVELS)}
#define SHBASE ${f(SHELF_BASE)}
#define SHPITCH ${f(SHELF_PITCH)}
#define BOOKW ${f(SHELF_INNER_W / BOOKS_PER_SHELF)}
#define NBOOK ${f(BOOKS_PER_SHELF)}
#define LAMP0 vec3(${f(L[0][0])}, ${f(L[0][1])}, ${f(L[0][2])})
#define LAMP1 vec3(${f(L[1][0])}, ${f(L[1][1])}, ${f(L[1][2])})
#define PI 3.14159265
#define TAU 6.2831853
`;

const vert = /* glsl */ `
varying vec2 vNdc;
void main() { vNdc = position.xy; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

const frag = /* glsl */ `
precision highp float;
${defs}
uniform mat4 uInvProj; uniform mat4 uCamWorld; uniform vec3 uCamPos;
uniform float uUnit;       // 1 view unit の m
uniform vec3 uOrigin;      // 注視点の、基準の室からの位置（m）
uniform float uCut;        // 切断面の高さ（基準の床から m）
uniform vec3 uSeed;        // 基準の室の番号（部屋ごとの違いのハッシュ用）
uniform vec3 uPlayer;      // 現在地（基準から m）
uniform vec2 uPlayerRoom;  // 現在いる室（基準からの室数 r, q）
uniform float uTime; uniform float uFade; uniform float uPxAng; uniform float uScan; uniform float uReveal;
uniform float uSteps;
varying vec2 vNdc;

// ───────── 小道具 ─────────
float h21(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float h31(vec3 p3) { p3 = fract(p3 * .1031); p3 += dot(p3, p3.zyx + 31.32); return fract((p3.x + p3.y) * p3.z); }
float vnoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y); }
float sdHex(vec2 p, float ap) { p = abs(p); return max(p.x, dot(p, vec2(0.5, 0.8660254))) - ap; }
float sdBox2(vec2 p, vec2 b) { vec2 d = abs(p) - b; return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0); }
float sdBox3(vec3 p, vec3 b) { vec3 d = abs(p) - b; return length(max(d, 0.0)) + min(max(d.x, max(d.y, d.z)), 0.0); }
// 階の周期 [0,H) の中の、高さ [0,h] の帯までの距離（内側は負）
float band(float y, float h) { return y <= h ? max(-y, y - h) : min(y - h, H_ - y); }

// 革装丁の色（歩く画面と同じ系統）
vec3 leather(float h) {
  float k = floor(h * 8.0);
  vec3 c = vec3(0.24, 0.14, 0.08);
  if (k < 1.0) c = vec3(0.30, 0.075, 0.05);
  else if (k < 2.0) c = vec3(0.40, 0.27, 0.11);
  else if (k < 3.0) c = vec3(0.19, 0.20, 0.10);
  else if (k < 4.0) c = vec3(0.07, 0.15, 0.10);
  else if (k < 5.0) c = vec3(0.11, 0.12, 0.17);
  else if (k < 6.0) c = vec3(0.055, 0.048, 0.042);
  else if (k < 7.0) c = vec3(0.52, 0.46, 0.35);
  else if (k < 8.0) c = vec3(0.27, 0.16, 0.085);
  return c;
}

// ───────── 1 セルの形 ─────────
// 領域: x ∈ [0,P)（x=0 と x=P に室の中心）, z ∈ [-D/2, D/2), y ∈ [0,H)
// 空洞（室・ホール・横通路・小扉・換気孔・階段の吹き抜け）。内側が負
float voidSDF(vec3 l) {
  float bR = band(l.y, CEIL_);
  float room = max(min(sdHex(l.xz, A_), sdHex(l.xz - vec2(P_, 0.0), A_)), bR);
  float hall = max(sdBox2(l.xz - vec2(P_ * 0.5, 0.0), vec2(P_ * 0.5 - A_ + 0.01, HHW)), bR);
  float az = abs(l.z);
  float pass = max(sdBox2(vec2(l.x - PXC, az - D_ * 0.5), vec2(PXH, PZH)), band(l.y, PASSH));
  float door = max(sdBox2(vec2(l.x - PDC, az - (HHW + 0.075)), vec2(PDHW, 0.1)), band(l.y, PDH));
  float shaft = min(sdHex(l.xz, SHAFT), sdHex(l.xz - vec2(P_, 0.0), SHAFT));
  float well = length(l.xz - vec2(STX, STZ)) - STR;
  return min(min(min(room, hall), min(pass, door)), min(shaft, well));
}
// 切断面の高さでの、平面の空洞（輪郭線と塗り分け用）
float void2D(vec2 xz, float y) {
  float ci = floor(xz.x / P_), cz = floor(xz.y / D_ + 0.5);
  vec3 l = vec3(xz.x - ci * P_, y, xz.y - cz * D_);
  return voidSDF(l);
}

// 材質: 0 岩 1 木の棚 2 本 3 真鍮 4 ランプ 5 石（縁石・階段）
float gMat; float gId;

// 本棚（壁の局所座標: u 壁沿い, v 高さ, w 壁から室内へ）
float sdShelf(vec3 l, vec2 c, float phi, float seed, bool wantMat) {
  vec2 n = vec2(cos(phi), sin(phi)), t = vec2(-sin(phi), cos(phi));
  vec2 q = l.xz - c;
  float w = A_ - dot(q, n), u = dot(q, t), v = l.y;
  vec3 s = vec3(u, v, w);
  float outer = sdBox3(s - vec3(0.0, 1.3, SHD * 0.5), vec3(SHIW + 0.035, 1.3, SHD * 0.5));
  if (outer > 0.06) return outer;
  float lv = clamp(floor((v - SHBASE) / SHPITCH), 0.0, SHLV - 1.0);
  float lv2 = clamp(lv + (fract((v - SHBASE) / SHPITCH) > 0.5 ? 1.0 : -1.0), 0.0, SHLV - 1.0);
  float cav = 1e9;
  for (int k = 0; k < 2; k++) {
    float L_ = k == 0 ? lv : lv2;
    float y0 = SHBASE + L_ * SHPITCH + 0.0125, y1 = SHBASE + (L_ + 1.0) * SHPITCH - 0.0125;
    cav = min(cav, sdBox3(s - vec3(0.0, (y0 + y1) * 0.5, 0.3), vec3(SHIW, (y1 - y0) * 0.5, 0.3)));
  }
  float frame = max(outer, -cav);
  // 本（同じ段の、隣り合う 3 冊だけを見る）
  float base = SHBASE + lv * SHPITCH;
  float bi = clamp(floor((u + SHIW) / BOOKW), 0.0, NBOOK - 1.0);
  float books = 1e9, bid = 0.0;
  for (int j = -1; j <= 1; j++) {
    float id = clamp(bi + float(j), 0.0, NBOOK - 1.0);
    float hb = h31(vec3(id, lv * 7.0 + phi * 3.0, seed));
    float hgt = 0.27 + 0.13 * hb;
    float dep = 0.2 + 0.08 * fract(hb * 13.7);
    float uc = -SHIW + (id + 0.5) * BOOKW;
    float front = SHD - 0.02 - 0.025 * fract(hb * 41.3);
    float db = sdBox3(s - vec3(uc, base + hgt * 0.5, front - dep * 0.5), vec3(BOOKW * 0.5 - 0.0015, hgt * 0.5, dep * 0.5));
    if (db < books) { books = db; bid = id + lv * 32.0 + phi * 100.0; }
  }
  if (wantMat) {
    if (books < frame) { gMat = 2.0; gId = bid + seed * 1000.0; } else { gMat = 1.0; }
  }
  return min(frame, books);
}

float sdRail(vec3 l, vec2 c) {
  vec2 q = l.xz - c;
  float e = sdHex(q, SHAFT + 0.05);
  float top = length(vec2(e, l.y - RAILH)) - 0.03;
  float low = length(vec2(e, l.y - 0.2)) - 0.014;
  float a = atan(q.y, q.x);
  float sec = TAU / 48.0;
  float ak = (floor(a / sec) + 0.5) * sec;
  float dl = mod(ak + PI / 6.0, PI / 3.0) - PI / 6.0;
  vec2 bc = vec2(cos(ak), sin(ak)) * (SHAFT + 0.05) / cos(dl);
  float bal = max(length(q - bc) - 0.012, max(0.1 - l.y, l.y - RAILH));
  return min(min(top, low), bal);
}

float sdStair(vec3 l) {
  vec2 q = l.xz - vec2(STX, STZ);
  float r = length(q);
  float post = r - STPOST;
  if (r > STR + 0.1) return min(post, r - STR);
  float dTh = TAU / STSTEPS, rise = H_ / STSTEPS;
  float ang = mod(atan(q.y, q.x) - STENTRY, TAU);
  float i = floor(ang / dTh);
  float yTop = (i + 1.0) * rise;
  float yc = yTop - 0.0275 + H_ * floor((l.y - yTop + 0.0275) / H_ + 0.5);
  float dy = abs(l.y - yc) - 0.0275;
  float dr = max(STPOST - r, r - (STR - 0.03));
  float a0 = i * dTh, a1 = a0 + dTh * 1.06;
  float da = max(a0 - ang, ang - a1) * max(r, 0.2);
  return min(post, max(max(dy, dr), da));
}

float sdLamp(vec3 p, vec3 c) {
  vec3 r = vec3(0.07, 0.095, 0.07);
  vec3 q = p - c;
  float k0 = length(q / r), k1 = length(q / (r * r));
  return k0 * (k0 - 1.0) / max(k1, 1e-5);
}

float map(vec3 p, bool wantMat) {
  float ci = floor(p.x / P_), cz = floor(p.z / D_ + 0.5), cy = floor(p.y / H_);
  vec3 l = vec3(p.x - ci * P_, p.y - cy * H_, p.z - cz * D_);
  float d = -voidSDF(l);
  if (wantMat) { gMat = 0.0; gId = 0.0; }
  // 換気孔の縁石と手すり（室 A: x=0, 室 B: x=P）
  for (int k = 0; k < 2; k++) {
    vec2 c = vec2(float(k) * P_, 0.0);
    vec2 q = l.xz - c;
    if (dot(q, q) < 3.4) {
      float curb = max(max(sdHex(q, SHAFT + 0.12), -sdHex(q, SHAFT)), max(-l.y, l.y - 0.1));
      float rail = sdRail(l, c);
      if (wantMat) { if (curb < d) gMat = 5.0; if (rail < min(d, curb)) gMat = 3.0; }
      d = min(d, min(curb, rail));
    }
  }
  // 螺旋階段
  {
    float s = sdStair(l);
    if (wantMat && s < d) gMat = 5.0;
    d = min(d, s);
  }
  // 本棚: 室 A の 60°・300°、室 B の 120°・240°
  float edgeA = sdHex(l.xz, A_), edgeB = sdHex(l.xz - vec2(P_, 0.0), A_);
  float seedA = h21(vec2(ci, cz) + uSeed.xz + cy * 17.0 + uSeed.y * 3.1);
  float seedB = h21(vec2(ci + 1.0, cz) + uSeed.xz + cy * 17.0 + uSeed.y * 3.1);
  if (abs(edgeA) < 0.7 && l.y < 2.7) {
    float sm = 9.0;
    if (l.z > 0.0) sm = sdShelf(l, vec2(0.0), PI / 3.0, seedA, false); else sm = sdShelf(l, vec2(0.0), 5.0 * PI / 3.0, seedA, false);
    if (sm < d) { if (wantMat) { if (l.z > 0.0) sdShelf(l, vec2(0.0), PI / 3.0, seedA, true); else sdShelf(l, vec2(0.0), 5.0 * PI / 3.0, seedA, true); } d = sm; }
  }
  if (abs(edgeB) < 0.7 && l.y < 2.7) {
    float sm = 9.0;
    vec2 cB = vec2(P_, 0.0);
    if (l.z > 0.0) sm = sdShelf(l, cB, 2.0 * PI / 3.0, seedB, false); else sm = sdShelf(l, cB, 4.0 * PI / 3.0, seedB, false);
    if (sm < d) { if (wantMat) { if (l.z > 0.0) sdShelf(l, cB, 2.0 * PI / 3.0, seedB, true); else sdShelf(l, cB, 4.0 * PI / 3.0, seedB, true); } d = sm; }
  }
  // ランプ（室 A の 60°、室 B の 240°）
  float la = min(sdLamp(l, LAMP0), sdLamp(l, LAMP1 + vec3(P_, 0.0, 0.0)));
  if (wantMat && la < d) gMat = 4.0;
  d = min(d, la);
  return d;
}

vec3 calcNormal(vec3 p, float e) {
  const vec2 k = vec2(1.0, -1.0);
  return normalize(k.xyy * map(p + k.xyy * e, false) + k.yyx * map(p + k.yyx * e, false) +
                   k.yxy * map(p + k.yxy * e, false) + k.xxx * map(p + k.xxx * e, false));
}
float calcAO(vec3 p, vec3 n) {
  float o = 0.0, s = 1.0;
  for (int i = 1; i <= 4; i++) {
    float h = 0.03 + 0.11 * float(i);
    o += (h - map(p + n * h, false)) * s;
    s *= 0.62;
  }
  return clamp(1.0 - 2.2 * o, 0.0, 1.0);
}

// ── 開口部の可視判定（歩く画面と同じ考え方。壁はすべて既知の平面上にある）──
float apX(vec3 q) { float zz = q.z - D_ * floor(q.z / D_ + 0.5); float yy = q.y - H_ * floor(q.y / H_);
  return smoothstep(HHW, HHW - 0.12, abs(zz)) * smoothstep(CEIL_ - 0.02, CEIL_ - 0.2, yy); }
float apZ(vec3 q) { float xx = q.x - P_ * floor(q.x / P_); if (xx < A_ || xx > P_ - A_) return 1.0;
  float c = 0.5 * (PD0 + PD1), hw = 0.5 * (PD1 - PD0); float yy = q.y - H_ * floor(q.y / H_);
  return smoothstep(hw, hw - 0.08, abs(xx - c)) * smoothstep(PDH, PDH - 0.15, yy); }
float apY(vec3 q) { vec2 r = vec2(q.x - P_ * floor(q.x / P_ + 0.5), q.z - D_ * floor(q.z / D_ + 0.5));
  float m = max(abs(r.x), max(abs(dot(r, vec2(0.5, 0.8660254))), abs(dot(r, vec2(0.5, -0.8660254)))));
  float shaft = smoothstep(SHAFT, SHAFT - 0.15, m);
  vec2 s = vec2(q.x - P_ * floor(q.x / P_) - STX, r.y - STZ);
  return max(shaft, smoothstep(STR, STR - 0.2, length(s)) * 0.5); }
float crossX(vec3 p, vec3 d, float c) { float t = (c - p.x) / d.x; return (t > 0.0 && t < 1.0) ? apX(p + d * t) : 1.0; }
float crossZ(vec3 p, vec3 d, float c) { float t = (c - p.z) / d.z; return (t > 0.0 && t < 1.0) ? apZ(p + d * t) : 1.0; }
float crossY(vec3 p, vec3 d, float c) { float t = (c - p.y) / d.y; return (t > 0.0 && t < 1.0) ? apY(p + d * t) : 1.0; }
float visibility(vec3 p, vec3 l) {
  vec3 d = l - p; float v = 1.0;
  v *= crossX(p, d, -P_ - A_); v *= crossX(p, d, -P_ + A_); v *= crossX(p, d, -A_); v *= crossX(p, d, A_);
  v *= crossX(p, d, P_ - A_); v *= crossX(p, d, P_ + A_);
  v *= crossZ(p, d, HHW); v *= crossZ(p, d, -HHW); v *= crossZ(p, d, D_ - HHW); v *= crossZ(p, d, -D_ + HHW);
  v *= crossY(p, d, CEIL_ + 0.2); v *= crossY(p, d, -0.2); v *= crossY(p, d, CEIL_ + 0.2 + H_); v *= crossY(p, d, -0.2 - H_);
  return v;
}

const vec3 LAMPC = vec3(1.0, 0.66, 0.36);

float lampLight(vec3 pl, vec3 n, vec3 lp) {
  vec3 Lv = lp - pl; float d2 = dot(Lv, Lv); float d = sqrt(d2);
  if (d > 15.0) return 0.0;
  float ndl = max(dot(n, Lv / d), 0.0);
  if (ndl <= 0.0) return 0.0;
  return 4.2 / (d2 + 0.35) * smoothstep(15.0, 8.0, d) * ndl * visibility(pl, lp);
}

vec3 albedoAt(vec3 p, vec3 n, float mat, float id) {
  float ci = floor(p.x / P_), cz = floor(p.z / D_ + 0.5), cy = floor(p.y / H_);
  vec3 l = vec3(p.x - ci * P_, p.y - cy * H_, p.z - cz * D_);
  if (mat < 0.5) {
    if (n.y > 0.6) { // 床石
      vec2 t = p.xz / 0.62; vec2 c = floor(t), fr = fract(t);
      float grout = smoothstep(0.0, 0.03, fr.x) * smoothstep(1.0, 0.97, fr.x) * smoothstep(0.0, 0.03, fr.y) * smoothstep(1.0, 0.97, fr.y);
      float tv = h21(c + 0.37);
      return mix(vec3(0.15, 0.14, 0.125), vec3(0.25, 0.22, 0.19), tv) * mix(0.4, 1.0, grout) * (0.85 + 0.3 * vnoise(p.xz * 3.0));
    }
    if (n.y < -0.6) return vec3(0.09, 0.085, 0.075);
    float inRoom = min(abs(sdHex(l.xz, A_)), abs(sdHex(l.xz - vec2(P_, 0.0), A_)));
    if (l.y > CEIL_ - 0.05) return vec3(0.30, 0.28, 0.25); // スラブの小口
    if (inRoom < 0.05) { // 室の壁: 木の羽目板
      float g = vnoise(vec2(dot(p.xz, vec2(0.7, 0.7)) * 9.0, p.y * 0.8));
      return vec3(0.15, 0.09, 0.05) * (0.75 + 0.45 * g);
    }
    return vec3(0.42, 0.39, 0.34) * (0.8 + 0.3 * vnoise(p.xz * 4.0 + p.y)); // 漆喰
  }
  return vec3(0.2);
  if (mat < 1.5) return vec3(0.19, 0.115, 0.065) * (0.8 + 0.3 * vnoise(p.xz * 30.0 + p.y * 5.0));
  if (mat < 2.5) {
    float hb = fract(sin(id * 12.9898) * 43758.5453);
    vec3 c = leather(hb) * (0.75 + 0.5 * fract(hb * 7.31));
    // 背の金の帯
    float y = fract((p.y - SHBASE) / SHPITCH) * SHPITCH;
    float band = smoothstep(0.012, 0.004, abs(y - 0.08)) + smoothstep(0.012, 0.004, abs(y - 0.24));
    return mix(c, vec3(0.45, 0.33, 0.14), band * 0.6 * step(0.5, fract(hb * 3.7)));
  }
  if (mat < 3.5) return vec3(0.42, 0.31, 0.14);
  return vec3(0.33, 0.31, 0.27) * (0.85 + 0.3 * vnoise(p.xz * 6.0));
}

vec3 shade(vec3 p, vec3 rd, float mat, float id, float fp) {
  if (mat > 3.5 && mat < 4.5) return LAMPC * LAMPC * 7.0;
  vec3 n = calcNormal(p, max(0.0015, fp * 0.5));
  vec3 alb = albedoAt(p, n, mat, id);
  // 最も近い室とその隣（x 方向）のランプ
  float rx = floor(p.x / P_ + 0.5), rz = floor(p.z / D_ + 0.5), fy = floor(p.y / H_);
  vec3 rc = vec3(rx * P_, fy * H_, rz * D_);
  vec3 pl = p - rc;
  float sx = sign(pl.x + 1e-4) * P_;
  float diff = lampLight(pl, n, LAMP0) + lampLight(pl, n, LAMP1)
             + lampLight(pl, n, LAMP0 + vec3(sx, 0.0, 0.0)) + lampLight(pl, n, LAMP1 + vec3(sx, 0.0, 0.0))
             + 0.6 * (lampLight(pl, n, LAMP0 - vec3(0.0, H_, 0.0)) + lampLight(pl, n, LAMP1 - vec3(0.0, H_, 0.0)));
  float ao = calcAO(p, n);
  // 模型を見せるための、天頂からの弱い冷たい光（ホールや通路が岩と見分けられるように）
  vec3 key = vec3(0.55, 0.62, 0.75) * (0.10 * max(n.y, 0.0) + 0.035 * max(dot(n, normalize(vec3(-0.4, 0.8, 0.3))), 0.0));
  vec3 col = alb * (LAMPC * diff * mix(0.45, 1.0, ao) + (LAMPC * 0.05 + key) * ao * ao);
  // 真鍮と本の金に、わずかな艶
  if (mat > 2.5 && mat < 3.5) {
    vec3 lv = normalize(LAMP0 - pl);
    col += LAMPC * pow(max(dot(reflect(rd, n), lv), 0.0), 24.0) * 0.6 * ao;
  }
  return col;
}

// ───────── 断面の塗り（切断面上の点） ─────────
vec3 cutFace(vec3 p, float mat, float id) {
  if (mat < 0.5) {
    // 岩: 暗い墨色に、細い斜めのハッチ
    float hatch = smoothstep(0.7, 1.0, sin((p.x + p.z) * 20.0)) * 0.0035;
    float grain = vnoise(p.xz * 1.3) * 0.003;
    return vec3(0.0042, 0.0039, 0.0035) + vec3(hatch + grain) * vec3(1.0, 0.9, 0.75);
  }
  if (mat < 1.5) return vec3(0.05, 0.028, 0.016);
  if (mat < 2.5) {
    float hb = fract(sin(id * 12.9898) * 43758.5453);
    return leather(hb) * (0.45 + 0.3 * fract(hb * 7.31));
  }
  if (mat < 3.5) return vec3(0.4, 0.28, 0.12);
  return vec3(0.06, 0.055, 0.05);
}

void main() {
  vec4 v4 = uInvProj * vec4(vNdc, 1.0, 1.0);
  vec3 dv = normalize(v4.xyz / v4.w);
  vec3 rd = normalize((uCamWorld * vec4(dv, 0.0)).xyz);
  vec3 ro = uCamPos * uUnit + uOrigin;
  float pxAng = uPxAng;
  vec3 bg = vec3(0.004, 0.0035, 0.003);
  vec3 col = bg;
  if (rd.y > -0.002) { gl_FragColor = vec4(col * uFade, 1.0); return; }

  float cut = uCut;
  float t0 = (cut - ro.y) / rd.y;
  vec3 p0 = ro + rd * t0;
  float fp = t0 * pxAng;                         // その深さでの 1 画素の大きさ（m）
  float fpl = fp / max(-rd.y, 0.12);             // 水平面上での 1 画素
  float detail = 1.0 - smoothstep(0.6, 2.4, fpl); // 室の中を描き込む意味があるか

  // 切断面上の点: 固体の内側か（輪郭は画素幅で滑らかに）
  float dCut = map(p0, true);
  float cMat = gMat, cId = gId;
  float cover = smoothstep(fpl * 0.75, -fpl * 0.75, dCut);

  vec3 interior = vec3(0.0);
  float haze = 0.0;
  if (cover < 0.999) {
    if (detail > 0.01) {
      // 空洞の中を下へ
      float t = t0 + max(0.002, fpl * 0.5);
      float hit = -1.0;
      float tMax = t0 + min(140.0, 90.0 / max(-rd.y, 0.25));
      for (int i = 0; i < 200; i++) {
        if (float(i) >= uSteps) break;
        vec3 p = ro + rd * t;
        float d = map(p, false);
        float eps = max(0.0012, t * pxAng * 0.6);
        if (d < eps) { hit = t; break; }
        // 換気孔の中の、ランプの光で淡く光る空気
        float ci = floor(p.x / P_), cz = floor(p.z / D_ + 0.5);
        vec2 lxz = vec2(p.x - ci * P_, p.z - cz * D_);
        float inShaft = step(min(sdHex(lxz, SHAFT), sdHex(lxz - vec2(P_, 0.0), SHAFT)), 0.0);
        float depth = cut - p.y;
        haze += inShaft * min(d, 1.5) * exp(-depth / 45.0) * 0.012;
        t += d * 0.85;
        if (t > tMax) break;
      }
      if (hit > 0.0) {
        vec3 p = ro + rd * hit;
        map(p, true);
        float hm = gMat, hid = gId;
        vec3 c = shade(p, rd, hm, hid, hit * pxAng);
        float depth = max(0.0, cut - p.y);
        float fogK = exp(-depth / (hm > 3.5 && hm < 4.5 ? 70.0 : 16.0));
        // 深いほど、暗く冷たく
        vec3 abyss = vec3(0.006, 0.0055, 0.006);
        c = mix(abyss, c, fogK);
        // 遠景の霞
        c = mix(c, vec3(0.02, 0.016, 0.012), 1.0 - exp(-(hit - t0) * 0.004));
        interior = c;
      } else {
        interior = vec3(0.008, 0.006, 0.004);
      }
      interior += LAMPC * haze;
    }
    // 画素より細かい室の中は、平均の明るさへ
    vec3 avg = vec3(0.075, 0.055, 0.035);
    interior = mix(avg, interior, detail);
  }

  vec3 poche = cutFace(p0, cMat, cId);
  col = mix(interior, poche, cover);

  // 輪郭線（画素幅一定）: 岩と空洞の境は琥珀色、棚・本の切り口は細く
  float lw = 1.1;
  float edgeA = 1.0 - smoothstep(lw * 0.5 * fpl, (lw * 0.5 + 1.0) * fpl, abs(dCut));
  float rock = step(cMat, 0.5);
  vec3 lineC = mix(vec3(0.85, 0.72, 0.5), vec3(1.0, 0.72, 0.38), rock);
  float cellPx = P_ / fpl;                          // 室の間隔（画素）
  col += lineC * edgeA * (0.35 + 0.4 * rock) * (0.3 + 0.7 * smoothstep(5.0, 0.4, fpl)) * mix(0.35, 1.0, smoothstep(20.0, 120.0, cellPx)) * smoothstep(7.0, 22.0, cellPx);
  // 室が数画素になったら、断面全体を面積の平均へ（模様のちらつきを消す）
  col = mix(col, vec3(0.03, 0.022, 0.014), smoothstep(26.0, 9.0, cellPx));

  // 現在いる室: 金色の輪郭と、床の淡い光
  {
    vec2 rc = vec2(uPlayerRoom.x * P_, uPlayerRoom.y * D_);
    float dh = sdHex(p0.xz - rc, A_ + 0.05);
    float ring = 1.0 - smoothstep(fpl * 1.0, fpl * 2.4, abs(dh));
    float inside = smoothstep(fpl, -fpl, dh);
    float pulse = 0.75 + 0.25 * sin(uTime * 2.2);
    col += vec3(1.0, 0.68, 0.3) * ring * 1.4 * pulse * smoothstep(3.0, 9.0, cellPx);
    col += vec3(1.0, 0.62, 0.25) * inside * (1.0 - cover) * 0.035 * pulse;
  }

  // 走査の波（現在地から広がる輪）
  {
    float rp = length(p0.xz - uPlayer.xz);
    float period = 5.0;
    float ph = fract(uTime / period);
    float R = ph * (40.0 + 360.0 * uScan);
    float w = max(0.6, fpl * 2.0) + R * 0.02;
    float ring = exp(-pow((rp - R) / w, 2.0)) * (1.0 - ph) * (1.0 - ph);
    col += vec3(1.0, 0.66, 0.32) * ring * (0.25 + 0.6 * cover) * 0.9;
  }

  // 切断面の上に浮かぶ、この階のランプ（壁の腕は切り取られている）
  {
    float tl = (LAMP0.y - ro.y) / rd.y;
    if (tl > 0.0 && tl < t0) {
      vec3 pl = ro + rd * tl;
      float fl = tl * pxAng;
      for (int k = 0; k < 2; k++) {
        vec3 lc = k == 0 ? LAMP0 : LAMP1;
        vec2 g = vec2(floor((pl.x - lc.x) / P_ + 0.5), floor((pl.z - lc.z) / D_ + 0.5));
        vec3 c = lc + vec3(g.x * P_, 0.0, g.y * D_);
        // 光線と中心の最短距離
        vec3 oc = c - ro;
        float tb = dot(oc, rd);
        float dist = length(oc - rd * tb);
        // 引いていくと、ランプは画素ほどの光点の絨毯になり、さらに引くと一様な明るさへ溶ける
        float sg = max(0.07, fl * 0.85);
        float A = min(1.0, 14.0 * pow(0.07 / sg, 2.0));
        float gs = exp(-dist * dist / (2.0 * sg * sg));
        float mean = A * 6.2832 * sg * sg / (P_ * D_);
        float lit = mix(A * gs, mean, smoothstep(1.4, 3.0, sg));
        float s2 = 0.5 + fl * fl * 2.0;
        float halo = exp(-dist * dist / s2) * 0.22 * (0.5 / s2);
        col = mix(col, LAMPC * LAMPC * 6.0, min(1.0, A * gs) * (1.0 - smoothstep(0.3, 1.4, sg)) * 0.95);
        col += LAMPC * LAMPC * 4.0 * lit * smoothstep(0.1, 0.6, sg);
        col += LAMPC * halo;
      }
    }
  }

  // 開いた瞬間、切断面が上から降りてくる光の帯
  col += vec3(1.0, 0.75, 0.45) * uReveal * smoothstep(0.0, 1.0, 1.0 - abs(dCut) * 0.4) * 0.0;

  gl_FragColor = vec4(col * uFade, 1.0);
}`;

export class HiveLayer {
  mesh: THREE.Mesh;
  mat: THREE.ShaderMaterial;

  constructor() {
    this.mat = new THREE.ShaderMaterial({
      vertexShader: vert, fragmentShader: frag, depthTest: false, depthWrite: false,
      uniforms: {
        uInvProj: { value: new THREE.Matrix4() }, uCamWorld: { value: new THREE.Matrix4() }, uCamPos: { value: new THREE.Vector3() },
        uUnit: { value: 1 }, uOrigin: { value: new THREE.Vector3() }, uCut: { value: 1.8 }, uSeed: { value: new THREE.Vector3() },
        uPlayer: { value: new THREE.Vector3() }, uPlayerRoom: { value: new THREE.Vector2() },
        uTime: { value: 0 }, uFade: { value: 1 }, uPxAng: { value: 0.001 }, uScan: { value: 0 }, uReveal: { value: 0 }, uSteps: { value: 140 },
      },
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    this.mesh = new THREE.Mesh(g, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -100;
  }
}
