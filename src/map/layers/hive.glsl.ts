import {
  A, P, D, H, CEIL, HALL_HW, SHAFT_A, RAIL_H, STAIR_X, STAIR_Z, STAIR_R, STAIR_POST, STAIR_STEPS, STAIR_ENTRY,
  PASS, PASS_DOOR, SHELF_DEPTH, SHELF_INNER_W, SHELF_LEVELS, SHELF_BASE, SHELF_PITCH, BOOKS_PER_SHELF, lampPositions,
} from '../../world/layout';

// 第Ⅰ・Ⅱ層（hive）の形: 1 セル分の閲覧室・ホール・階段・書棚の符号付き距離関数（SDF）。

const f = (x: number) => x.toFixed(5);
const L = lampPositions();

export const hiveDefs = /* glsl */ `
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
const vec2 PD = vec2(P_, D_);
`;

export const hiveUniforms = /* glsl */ `
uniform mat4 uInvProj; uniform mat4 uCamWorld; uniform vec3 uCamPos;
uniform mat4 uPrevVP;      // 局所 m → 前のフレームのクリップ座標
uniform vec2 uJit; uniform vec2 uRes; uniform float uFrame;
uniform float uUnit;       // 1 view unit の m
uniform vec3 uOrigin;      // 注視点の、基準の室からの位置（m）
uniform float uCut;        // 切断面の、床からの高さ（m）
uniform vec3 uSeed;        // 基準の室の番号（部屋ごとの違いのハッシュ用）
uniform vec3 uPlayer;      // 現在地（基準から m）
uniform vec2 uPlayerRoom;  // 現在いる室（基準からの室数 r, q）
uniform float uGaze;       // 現在地で向いている方位（rad）
uniform vec3 uPatch;       // 実体を見せる六角形の範囲: 中心 x, z と、中心から辺まで（m）
uniform float uTime; uniform float uPxAng; uniform float uScan; uniform float uSteps; uniform float uCells; uniform float uHiQ;
`;

export const hiveShape = /* glsl */ `
// ───────── 小道具 ─────────
float h21(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float h31(vec3 p3) { p3 = fract(p3 * .1031); p3 += dot(p3, p3.zyx + 31.32); return fract((p3.x + p3.y) * p3.z); }
float vnoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y); }
float sdHex(vec2 p, float ap) { p = abs(p); return max(p.x, dot(p, vec2(0.5, 0.8660254))) - ap; }
float sdBox2(vec2 p, vec2 b) { vec2 d = abs(p) - b; return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0); }
float sdBox3(vec3 p, vec3 b) { vec3 d = abs(p) - b; return length(max(d, 0.0)) + min(max(d.x, max(d.y, d.z)), 0.0); }
float smin(float a, float b, float k) { float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0); return mix(b, a, h) - k * h * (1.0 - h); }
// 階の周期 [0,H) の中の、高さ [0,h] の帯までの距離（内側は負）
float band(float y, float h) { return y <= h ? max(-y, y - h) : min(y - h, H_ - y); }

// ───────── 1 セルの形 ─────────
// 領域: x ∈ [0,P)（x=0 と x=P に室の中心）, z ∈ [-D/2, D/2), y ∈ [0,H)
// 空洞（室・ホール・横通路・小扉・換気孔・階段の吹き抜け）。内側が負
// 空洞どうしは深く重ねておく。継ぎ目で接するだけだと、そこで壁までの距離が 0 に近づき、影の光線が何もない所で止まる
float voidSDF(vec3 l) {
  float bR = band(l.y, CEIL_);
  float room = max(min(sdHex(l.xz, A_), sdHex(l.xz - vec2(P_, 0.0), A_)), bR);
  float hall = max(sdBox2(l.xz - vec2(P_ * 0.5, 0.0), vec2(P_ * 0.5 - A_ + 1.6, HHW)), bR);
  float az = abs(l.z);
  float pass = max(sdBox2(vec2(l.x - PXC, az - D_ * 0.5), vec2(PXH, PZH)), band(l.y, PASSH));
  float door = max(sdBox2(vec2(l.x - PDC, az - (HHW + 0.075)), vec2(PDHW, 0.6)), band(l.y, PDH));
  float shaft = min(sdHex(l.xz, SHAFT), sdHex(l.xz - vec2(P_, 0.0), SHAFT));
  float well = length(l.xz - vec2(STX, STZ)) - STR;
  return min(min(min(room, hall), min(pass, door)), min(shaft, well));
}
vec3 cellLocal(vec3 p) { return vec3(p.x - floor(p.x / P_) * P_, p.y - floor(p.y / H_) * H_, p.z - floor(p.z / D_ + 0.5) * D_); }

// 材質: 0 岩 1 木 2 本 3 真鍮 4 ランプ 5 石（縁石・階段） 6 人 7 人の灯り
float gMat; float gId; vec3 gUV;

// 本棚（壁の局所座標: u 壁沿い, v 高さ, w 壁から室内へ）
float sdShelf(vec3 l, vec2 c, float phi, float seed, bool wantMat) {
  vec2 n = vec2(cos(phi), sin(phi)), t = vec2(-sin(phi), cos(phi));
  vec2 q = l.xz - c;
  float w = A_ - dot(q, n), u = dot(q, t), v = l.y;
  vec3 s = vec3(u, v, w);
  float outer = sdBox3(s - vec3(0.0, 1.3, SHD * 0.5), vec3(SHIW + 0.035, 1.3, SHD * 0.5));
  if (outer > 0.22) return outer - 0.12;
  float lv = clamp(floor((v - SHBASE) / SHPITCH), 0.0, SHLV - 1.0);
  float lv2 = clamp(lv + (fract((v - SHBASE) / SHPITCH) > 0.5 ? 1.0 : -1.0), 0.0, SHLV - 1.0);
  float cav = 1e9;
  for (int k = 0; k < 2; k++) {
    float L_ = k == 0 ? lv : lv2;
    float y0 = SHBASE + L_ * SHPITCH + 0.0125, y1 = SHBASE + (L_ + 1.0) * SHPITCH - 0.0125;
    cav = min(cav, sdBox3(s - vec3(0.0, (y0 + y1) * 0.5, 0.34), vec3(SHIW, (y1 - y0) * 0.5, 0.3)));
  }
  float frame = max(outer, -cav);
  // 側板の付柱と、天の笠木
  frame = min(frame, sdBox3(vec3(abs(u) - (SHIW + 0.05), v - 1.3, w - SHD * 0.5 - 0.02), vec3(0.045, 1.3, SHD * 0.5 + 0.02)) - 0.004);
  frame = min(frame, sdBox3(s - vec3(0.0, 2.56, SHD * 0.5 + 0.03), vec3(SHIW + 0.13, 0.035, SHD * 0.5 + 0.03)) - 0.006);
  // 本（同じ段の、隣り合う 3 冊だけを見る）
  float base = SHBASE + lv * SHPITCH + 0.0125;
  float bi = clamp(floor((u + SHIW) / BOOKW), 0.0, NBOOK - 1.0);
  float books = 1e9, bid = 0.0; vec3 bu = vec3(0.0);
  for (int j = -1; j <= 1; j++) {
    float id = clamp(bi + float(j), 0.0, NBOOK - 1.0);
    float hb = h31(vec3(id, lv * 7.0 + phi * 3.0, seed));
    float hgt = 0.27 + 0.13 * hb;
    float dep = 0.2 + 0.08 * fract(hb * 13.7);
    float uc = -SHIW + (id + 0.5) * BOOKW;
    float front = SHD - 0.02 - 0.025 * fract(hb * 41.3);
    float db = sdBox3(s - vec3(uc, base + hgt * 0.5, front - dep * 0.5), vec3(BOOKW * 0.5 - 0.0025, hgt * 0.5, dep * 0.5) - 0.003) - 0.003;
    if (db < books) { books = db; bid = id + lv * 32.0 + phi * 100.0; bu = vec3((u - uc) / BOOKW + 0.5, (v - base) / hgt, (front - w) / dep); }
  }
  if (wantMat) {
    if (books < frame) { gMat = 2.0; gId = bid + seed * 1000.0; gUV = bu; } else { gMat = 1.0; gUV = vec3(u, v, w); }
  }
  return min(frame, books);
}

float sdRail(vec3 l, vec2 c) {
  vec2 q = l.xz - c;
  float e = sdHex(q, SHAFT + 0.05);
  float top = length(vec2(e, l.y - RAILH)) - 0.032;
  float mid = length(vec2(e, l.y - RAILH + 0.11)) - 0.012;
  float low = length(vec2(e, l.y - 0.2)) - 0.014;
  float a = atan(q.y, q.x);
  float sec = TAU / 48.0;
  float ak = (floor(a / sec) + 0.5) * sec;
  float dl = mod(ak + PI / 6.0, PI / 3.0) - PI / 6.0;
  vec2 bc = vec2(cos(ak), sin(ak)) * (SHAFT + 0.05) / cos(dl);
  // 手すり子は中ほどがふくらむ
  float bal = max(length(q - bc) - 0.010 - 0.008 * smoothstep(0.22, 0.0, abs(l.y - 0.55)), max(0.1 - l.y, l.y - RAILH));
  // 角の親柱と、その頭の玉
  float ap = (floor(a / (PI / 3.0)) + 0.5) * (PI / 3.0);
  vec2 pc = vec2(cos(ap), sin(ap)) * (SHAFT + 0.05) / 0.8660254;
  float rp = length(q - pc);
  float post = max(rp - 0.034, max(0.1 - l.y, l.y - RAILH - 0.05));
  post = min(post, length(vec2(rp, l.y - RAILH - 0.095)) - 0.052);
  return min(min(min(top, mid), low), min(bal, post));
}

float sdStair(vec3 l) {
  vec2 q = l.xz - vec2(STX, STZ);
  float r = length(q);
  if (r > STR + 0.1) return r - STR;
  float dTh = TAU / STSTEPS, rise = H_ / STSTEPS;
  float ang = mod(atan(q.y, q.x) - STENTRY, TAU);
  float i0 = floor(ang / dTh), d = 1e9;
  // 自分の扇形と、両隣の踏み板（中心線からの角度 × 半径を横の距離とみなす）
  for (int j = -1; j <= 1; j++) {
    float i = i0 + float(j);
    float dy = l.y - ((i + 1.0) * rise - 0.03);
    dy -= H_ * floor(dy / H_ + 0.5);
    vec3 e = vec3(abs(ang - (i + 0.54) * dTh) * r - 0.54 * dTh * r, abs(dy) - 0.03, r - (STR - 0.05));
    d = min(d, length(max(e, 0.0)) + min(max(e.x, max(e.y, e.z)), 0.0));
  }
  // 螺旋の手すりと、踏み板ごとの手すり子
  float yh = l.y - ang / TAU * H_ - 0.95; yh -= H_ * floor(yh / H_ + 0.5);
  float rl = length(vec2(r - (STR - 0.07), yh * 0.9)) - 0.024;
  float ab = (i0 + 0.5) * dTh;
  float bx = length(vec2(r - (STR - 0.07), (ang - ab) * r)) - 0.011;
  float yb = l.y - (i0 + 1.0) * rise; yb -= H_ * floor(yb / H_ + 0.5);
  rl = min(rl, max(bx, max(-yb, yb - 0.86)));
  return min(min(d, r - STPOST), rl);
}

// 室の角の付柱（柱礎と柱頭つき）と、天井の蛇腹
float sdOrder(vec3 l, vec2 c) {
  vec2 q = l.xz - c;
  float e = -sdHex(q, A_);
  float a = atan(q.y, q.x);
  float ap = (floor(a / (PI / 3.0)) + 0.5) * (PI / 3.0);
  vec2 v = vec2(cos(ap), sin(ap)) * (A_ / 0.8660254 - 0.10);
  float r = length(q - v);
  float rr = 0.13 + 0.05 * smoothstep(0.24, 0.2, l.y) + 0.05 * smoothstep(2.28, 2.42, l.y);
  float col = max(r - rr, l.y - CEIL_);
  float cor = min(sdBox2(vec2(e, l.y - 2.555), vec2(0.13, 0.045)), sdBox2(vec2(e, l.y - 2.47), vec2(0.07, 0.05)));
  return min(col * 0.9, cor);
}

float sdLamp(vec3 p, vec3 c) {
  vec3 r = vec3(0.085, 0.11, 0.085);
  vec3 q = p - c;
  float k0 = length(q / r), k1 = length(q / (r * r));
  return k0 * (k0 - 1.0) / max(k1, 1e-5);
}

// 現在地に立つ人影。右手に灯りを差し出している
float sdFigure(vec3 p, out float lantern) {
  vec3 q = p - vec3(uPlayer.x, 0.0, uPlayer.z);
  float ca = cos(uGaze), sa = sin(uGaze);
  // 向いている方位が -z' になるように回す
  vec3 g = vec3(ca * q.x - sa * q.z, q.y, sa * q.x + ca * q.z);
  g.x += 0.012 * sin(uTime * 1.3) * g.y;
  float h = clamp(g.y / 1.38, 0.0, 1.0), an = atan(g.z, g.x);
  // 肩から裾へ落ちる長衣。裾ほど広く、縦の襞が入る
  float robe = length(g.xz * vec2(1.0, 1.3)) - mix(0.33, 0.185, smoothstep(0.0, 0.85, h)) - 0.018 * sin(an * 8.0 + g.y * 1.6) * (1.0 - h);
  robe = max(robe * 0.8, max(-g.y, g.y - 1.36));
  float sh = length((g - vec3(0.0, 1.35, 0.015)) * vec3(0.60, 1.0, 0.92)) - 0.125;
  // 頭巾: 肩へそのまま流れ落ちる円錐と、後ろへ少し尖った頭
  float cw = clamp((g.y - 1.36) / 0.26, 0.0, 1.0);
  float neck = (length((g.xz - vec2(0.0, 0.02)) * vec2(1.0, 0.95)) - mix(0.165, 0.098, cw)) * 0.85;
  neck = max(neck, max(1.30 - g.y, g.y - 1.62));
  float hood = length((g - vec3(0.0, 1.605, 0.015 + 0.10 * max(g.y - 1.62, 0.0))) * vec3(1.18, 0.80, 0.96)) - 0.116;
  vec3 a = vec3(0.13, 1.27, 0.0), b = vec3(0.22, 1.12, -0.36), pa = g - a, ba = b - a;
  float arm = length(pa - ba * clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0)) - 0.042;
  lantern = length((g - vec3(0.22, 0.95, -0.38)) * vec3(1.0, 0.78, 1.0)) - 0.058;
  float d = smin(robe, sh, 0.12); d = smin(d, neck, 0.06); d = smin(d, hood, 0.045); d = smin(d, arm, 0.05);
  // 灯りを吊る輪
  d = min(d, length(g - vec3(0.22, 1.06, -0.38)) - 0.014);
  return d * 0.8;
}

float map(vec3 p, bool wantMat) {
  float ci = floor(p.x / P_), cz = floor(p.z / D_ + 0.5), cy = floor(p.y / H_);
  vec3 l = vec3(p.x - ci * P_, p.y - cy * H_, p.z - cz * D_);
  float d = -voidSDF(l);
  if (wantMat) { gMat = 0.0; gId = 0.0; gUV = l; }
  // 近い方の室（A: x=0, B: x=P）だけを見る
  bool isB = l.x > P_ * 0.5;
  vec2 c = vec2(isB ? P_ : 0.0, 0.0);
  vec2 q = l.xz - c;
  if (dot(q, q) < 4.6) {
    float curb = max(max(sdHex(q, SHAFT + 0.14), -sdHex(q, SHAFT)), max(-l.y, l.y - 0.1));
    float rail = sdRail(l, c);
    if (wantMat) { if (curb < d) gMat = 5.0; if (rail < min(d, curb)) gMat = 3.0; }
    d = min(d, min(curb, rail));
  }
  // 螺旋階段
  float st = sdStair(l);
  if (wantMat && st < d) gMat = 5.0;
  d = min(d, st);
  // 室の壁ぎわ
  float edge = sdHex(q, A_);
  if (edge < 0.45) {
    float od = sdOrder(l, c);
    if (wantMat && od < d) { gMat = 1.0; gUV = vec3(l.x, l.y, 9.0); }
    d = min(d, od);
    float phi = isB ? (l.z > 0.0 ? 2.0 * PI / 3.0 : 4.0 * PI / 3.0) : (l.z > 0.0 ? PI / 3.0 : 5.0 * PI / 3.0);
    float seed = h21(vec2(ci + (isB ? 1.0 : 0.0), cz) + uSeed.xz + (cy + uSeed.y) * 17.3);
    float m0 = gMat, i0 = gId; vec3 u0 = gUV;
    float sm = sdShelf(l, c, phi, seed, wantMat);
    if (sm < d) d = sm; else if (wantMat) { gMat = m0; gId = i0; gUV = u0; }
  }
  // ランプ（室 A の 60°、室 B の 240°）
  float la = sdLamp(l, isB ? LAMP1 + vec3(P_, 0.0, 0.0) : LAMP0);
  if (wantMat && la < d) gMat = 4.0;
  d = min(d, la);
  // 人影
  vec2 pq = p.xz - uPlayer.xz;
  if (dot(pq, pq) < 1.0 && p.y > -0.2 && p.y < 2.2) {
    float ln; float fg = sdFigure(p, ln);
    if (wantMat) { if (fg < d) gMat = 6.0; if (ln < min(fg, d)) gMat = 7.0; }
    d = min(d, min(fg, ln));
  }
  return d;
}
`;
