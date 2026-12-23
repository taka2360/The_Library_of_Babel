import {
  A, P, D, H, CEIL, HALL_HW, SHAFT_A, RAIL_H, STAIR_X, STAIR_Z, STAIR_R, STAIR_ENTRY,
  PASS, PASS_DOOR, SHELF_DEPTH, SHELF_INNER_W, SHELF_BASE, SHELF_PITCH, BOOKS_PER_SHELF, lampPositions,
} from '../../world/layout';

// 第Ⅰ・Ⅱ層（core）のシェーダー。
//
// どの面も「平らな板」で、その上の線と灯りを式で描く。光線を何歩も進めることはしないので、どの縮尺でも軽い。
// 線の太さは画面の画素でそろえ、込みあって読めなくなる縮尺では、平均の明るさへ溶かす。

const f = (x: number) => x.toFixed(5);
const L = lampPositions();

/** 切り出した塔の、すべての面と線に共通の値と道具。座標は、基準の室の床の中心からの m */
export const coreCommon = /* glsl */ `
#define A_ ${f(A)}
#define P_ ${f(P)}
#define D_ ${f(D)}
#define H_ ${f(H)}
#define CEIL_ ${f(CEIL)}
#define HHW ${f(HALL_HW)}
#define SHAFT ${f(SHAFT_A)}
#define RAILH ${f(RAIL_H)}
#define STR ${f(STAIR_R)}
#define PXC ${f((PASS.x0 + PASS.x1) / 2)}
#define PXH ${f((PASS.x1 - PASS.x0) / 2)}
#define PZH ${f((D - 2 * HALL_HW - 0.3) / 2)}
#define PDC ${f((PASS_DOOR.x0 + PASS_DOOR.x1) / 2)}
#define PDHW ${f((PASS_DOOR.x1 - PASS_DOOR.x0) / 2)}
#define SHD ${f(SHELF_DEPTH)}
#define SHIW ${f(SHELF_INNER_W / 2)}
#define SHBASE ${f(SHELF_BASE)}
#define SHPITCH ${f(SHELF_PITCH)}
#define BOOKW ${f(SHELF_INNER_W / BOOKS_PER_SHELF)}
#define STENTRY ${f(STAIR_ENTRY)}
#define TAU 6.2831853
const vec2 PD = vec2(P_, D_), STAIR = vec2(${f(STAIR_X)}, ${f(STAIR_Z)});
const vec3 LAMP0 = vec3(${L[0].map(f).join(', ')}), LAMP1 = vec3(${L[1].map(f).join(', ')});
const vec3 LAMPC = vec3(1.0, 0.56, 0.24), GOLD = vec3(1.0, 0.66, 0.33), STEEL = vec3(0.44, 0.60, 0.86), DEEP = vec3(0.10, 0.30, 0.88);

uniform float uCut;        // 床から切断面まで（m）
uniform vec3 uBlock;       // 基準の室の番号（r, 階, q。10^4 で巻き戻す）
uniform vec2 uCtr;         // 塔の中心
uniform vec3 uCam;         // カメラ
uniform float uUnit;       // 1 view unit の m
uniform float uCell;       // 1 室の、画面上の幅（画素）
uniform float uLine;       // 線の太さ（画素）
uniform float uTime; uniform float uFade;
uniform float uDraw;       // 開く演出: 線が届いた距離（m）
uniform vec2 uHere;        // 現在いる室（基準からの室数 r, q）
uniform vec3 uYou; uniform float uGaze;
uniform float uY; uniform float uR; uniform float uRi;   // この段の床の高さ、外と内の半径（中心から辺まで）

float h21(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float sdHex(vec2 p, float ap) { p = abs(p); return max(p.x, dot(p, vec2(0.5, 0.8660254))) - ap; }
float sdBox2(vec2 p, vec2 b) { vec2 d = abs(p) - b; return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0); }
/** 線。d は線までの距離、px は 1 画素の大きさ */
float ln(float d, float px, float w) { return clamp(w * 0.5 + 0.5 - abs(d) / px, 0.0, 1.0); }

vec2 cell2(vec2 p) { return vec2(p.x - floor(p.x / P_) * P_, p.y - floor(p.y / D_ + 0.5) * D_); }
vec2 roomId(vec2 p) { return floor(p / PD + 0.5); }
/** 近い方の室の中心から */
vec2 toRoom(vec2 l) { return vec2(l.x > P_ * 0.5 ? l.x - P_ : l.x, l.y); }

/** 平面図。室・ホール・横通路の内側が負 */
float planVoid(vec2 l) {
  float room = min(sdHex(l, A_), sdHex(l - vec2(P_, 0.0), A_));
  float hall = sdBox2(l - vec2(P_ * 0.5, 0.0), vec2(P_ * 0.5 - A_ + 0.3, HHW)), az = abs(l.y);
  float pass = sdBox2(vec2(l.x - PXC, az - D_ * 0.5), vec2(PXH, PZH));
  float door = sdBox2(vec2(l.x - PDC, az - HHW - 0.075), vec2(PDHW, 0.3));
  return min(min(room, hall), min(pass, door));
}
/** 書棚（壁ぎわの箱）の内側が負 */
float planShelf(vec2 q, out float u) {
  q = abs(q);
  u = dot(q, vec2(-0.8660254, 0.5));
  return sdBox2(vec2(u, A_ - SHD * 0.5 - dot(q, vec2(0.5, 0.8660254))), vec2(SHIW + 0.035, SHD * 0.5));
}
/** その室の二つの灯りから届く明るさ */
float lampE(vec3 q) { vec3 a = q - LAMP0, b = q - LAMP1; return 1.0 / (dot(a, a) + 0.45) + 1.0 / (dot(b, b) + 0.45); }
/** 室ごとの灯りの強さ */
float roomLit(vec2 id, float k) { float h = h21(id + uBlock.xz + (k + uBlock.y) * 17.3); return 0.55 + 0.75 * h * h; }

/** 深さ（0 = 現在の階, 1 = はるか下） */
float deepOf(float y) { return 1.0 - exp(-max(-y - 0.6, 0.0) / (uUnit * 0.15 + 3.0)); }
/** その深さの線の色。金から、鋼の色を経て、沈むほど青く */
vec3 tone(float k) { return mix(mix(GOLD, STEEL, smoothstep(0.0, 0.42, k)), DEEP, smoothstep(0.35, 0.95, k)) * mix(1.0, 0.50, k); }
/** 遠くほど闇へ沈む。開いた瞬間は、現在地から線が引かれていく */
float veil(vec2 p, out float front) {
  float r = length(p - uCtr), w = 2.5 + uDraw * 0.08;
  front = step(uDraw, 9e4) * exp(-pow((length(p - uYou.xz) - uDraw + w) / w, 2.0));
  // 上の段の下へもぐったところは、すぐに暗がりへ
  float under = uRi > 0.0 ? smoothstep(-1.5, 0.0, sdHex(p - uCtr, uRi)) : 1.0;
  return uFade * under * (1.0 - smoothstep(uUnit * 0.50, uUnit * 1.12, r)) * smoothstep(uDraw, uDraw - w, length(p - uYou.xz));
}

/** 10・100・1000 室ごとの区切り。px は 1 画素の m（x, z） */
float decades(vec2 p, vec2 px) {
  float s = 0.0, k = 10.0;
  for (int n = 0; n < 4; n++) {
    vec2 per = PD * k, g = (p + uBlock.xz * PD) / per, a = abs(fract(g + 0.5) - 0.5) * per / px;
    float size = per.y / max(px.x, px.y);
    s += clamp(uLine * 0.5 + 0.5 - min(a.x, a.y), 0.0, 1.0) * smoothstep(14.0, 90.0, size) * (1.0 - 0.75 * smoothstep(500.0, 1500.0, size));
    k *= 10.0;
  }
  return min(s, 1.6);
}

/** 10・100・1000 室ごとの一画を、一粒の灯りとして。粒の間隔が画面で詰まりすぎない桁だけを重ねる */
float sparks(vec2 p, vec2 px, float fk) {
  float s = 0.0, k = 1.0;
  for (int n = 0; n < 5; n++) {
    vec2 per = PD * k, g = p / per + mod(uBlock.xz, 1000.0) / k, id = floor(g);
    float size = per.y / max(px.x, px.y), w = smoothstep(4.0, 9.0, size) * (1.0 - smoothstep(34.0, 80.0, size));
    if (w > 0.0) {
      float h = h21(id + fk * 7.3 + k), j = h21(id.yx + 31.7 + fk + k);
      vec2 d = (g - id - 0.5 - (vec2(h, j) - 0.5) * 0.55) * per / px;
      s += w * exp(-dot(d, d) * 0.75) * (0.10 + 1.5 * h * h * h * h);
    }
    k *= 10.0;
  }
  return s;
}

/** 引いた床は、一枚の頁に見える。回廊が一本ずつ文字の行になり、灯りのともる室のつらなりが語に、ともらない室が字間になる。
 *  （室をそのまま小さく描くと、同じ穴がびっしり並んで気味が悪い。閉じた形は一つも描かない） */
float script(vec2 p, vec2 px, float fk) {
  vec2 id = floor(p / PD + 0.5), g = p - id * PD, at = id + uBlock.xz; float seed = (fk + uBlock.y) * 7.31;
  // 語の切れ目は行ごとにずれる。語の長さは 2〜9 室
  float slot = at.x + floor(h21(vec2(at.y, seed)) * 40.0), word = floor(slot / 9.0), n = slot - word * 9.0;
  float cutA = 2.0 + floor(h21(vec2(word, at.y + seed)) * 5.0), part = step(cutA + 0.5, n), h = h21(vec2(word * 2.0 + part, at.y * 1.7 + seed + 3.0));
  float from = part * (cutA + 1.0), to = part > 0.5 ? 8.0 : cutA, x = n + g.x / P_ + 0.5;                       // この語は from から to の手前まで
  float ink = clamp(min(x - from, to - x) * P_ / px.x + 0.5, 0.0, 1.0) * step(0.10, h);
  // 字の背丈。ところどころ上下へ伸びる。寄れば、一室が六字に分かれる
  float near = smoothstep(26.0, 60.0, P_ / px.x), lx = x * 6.0, li = floor(lx), lg = abs(lx - li - 0.5);
  float c = h21(at * vec2(1.0, 1.37) + seed), cl = h21(vec2(li + word * 71.0, at.y + seed));
  vec2 tall = mix(vec2(step(0.74, c), step(c, 0.12)), vec2(step(0.72, cl), step(cl, 0.10)), near);
  float up = 1.05 + 1.0 * tall.x, dn = 1.05 + 1.0 * tall.y;
  ink *= mix(1.0, clamp((0.33 + 0.10 * cl - lg) * P_ / 6.0 / px.x + 0.5, 0.0, 1.0) * (0.55 + 0.6 * cl), near);
  float bar = clamp((up + g.y) / px.y + 0.5, 0.0, 1.0) * clamp((dn - g.y) / px.y + 0.5, 0.0, 1.0);
  return ink * bar * (0.16 + 0.30 * h + 1.1 * pow(h, 9.0));
}

/** 書棚の正面。u 横、y 床からの高さ。x = 線、y = 本の背の淡い明るさ */
vec2 shelfFront(float u, float y, float pu, float py, float seed) {
  float sy = (y - SHBASE) / SHPITCH, lv = floor(sy), fr = sy - lv, on = step(0.0, sy) * step(abs(u), SHIW);
  float bx = (u + SHIW) / BOOKW, h = h21(vec2(floor(bx) + lv * 37.0, seed));
  float top = step(fr * SHPITCH, 0.335) * on, near = smoothstep(2.6, 7.0, BOOKW / pu);
  float line = ln(min(fr, 1.0 - fr) * SHPITCH, py, uLine) * 0.75 * step(abs(u), SHIW) * step(-0.03, sy) * smoothstep(3.0, 9.0, SHPITCH / py);
  line = max(line, ln((fract(bx + 0.5) - 0.5) * BOOKW, pu, uLine) * top * 0.42 * near);
  line = max(line, ln(fr * SHPITCH - 0.335, py, uLine) * on * 0.3 * near);
  // まれに、箔押しの背が光る
  float gilt = step(0.93, h) * smoothstep(0.03, 0.0, abs(fr * SHPITCH - 0.24)) * near;
  return vec2(line + gilt * top, top * mix(0.62, 0.25 + 0.95 * h * h, smoothstep(1.0, 2.5, BOOKW / pu)));
}

/** 床の上の光と線。hole は縦穴（換気孔・階段）までの距離（内側が負） */
vec3 floorShade(vec2 p, vec2 l, float d, vec2 px, float fp, float y, out float hole) {
  vec2 q = toRoom(l), id = roomId(p);
  float hx = sdHex(q, 0.0), st = length(l - STAIR), k = deepOf(y), fk = floor(y / H_ + 0.5);
  hole = min(hx - SHAFT, st - STR);
  float e = lampE(vec3(q.x, 0.0, q.y)), room = smoothstep(0.1, -0.1, hx - A_), lit = roomLit(id, fk);
  float glow = e * mix(0.10 + 0.42 * exp(-max(hx - A_, 0.0) * 0.9), 1.0, room) * lit;
  glow *= 1.0 - 0.6 * exp(min(d, 0.0) * 3.2);                                   // 壁ぎわの陰
  // 石の割り: 換気孔を囲む六角の輪と、放射の目地。ホールは横に長い板
  float an = atan(q.y, q.x), da = an - floor(an / 1.0471976 + 0.5) * 1.0471976, c = (hx - 1.435) / 0.433;
  float ring = floor(clamp(c, 0.0, 4.0)), n = 2.0 + floor(ring * 0.75), hw = hx * 0.5773503;
  float u = (length(q) * sin(da) / hw * 0.5 + 0.5) * n + (ring == 1.0 ? 0.5 : 0.0);
  float j = max(ln((fract(c + 0.5) - 0.5) * 0.433, fp, uLine) * step(-0.2, c), ln((fract(u + 0.5) - 0.5) * 2.0 * hw / n, fp, uLine) * step(0.0, c));
  float zz = (l.y + 1.8) / 0.6, xx = p.x + 0.5 * mod(floor(zz), 2.0);
  float jh = max(ln((fract(zz + 0.5) - 0.5) * 0.6, px.y, uLine), ln(fract(xx + 0.5) - 0.5, px.x, uLine));
  float joints = mix(jh, j, room) * smoothstep(0.075, 0.025, fp);
  vec3 T = tone(k), warm = LAMPC * mix(1.0, 0.30, k);
  vec3 col = warm * glow * 0.30 + T * joints * (0.045 + 0.55 * glow);
  // 縦穴のふち
  float hp = max(fp, 1e-5);
  col += T * (ln(hole, hp, uLine * 1.25) * 0.85 + ln(hx - SHAFT - 0.14, hp, uLine) * 0.35 * smoothstep(0.08, 0.03, fp)) * smoothstep(1.4, 0.45, fp);
  // 現在地: 手にした灯りと、向いている方へ伸びる光
  vec2 g = p - uYou.xz, gd = vec2(-sin(uGaze), -cos(uGaze)); float r = length(g), cs = dot(g, gd) / max(r, 1e-3), me = step(abs(y), 0.5) * smoothstep(20.0, 60.0, uCell);
  col += vec3(1.0, 0.66, 0.34) * me * (0.30 * exp(-r * r * 1.1) + 0.42 * smoothstep(0.84, 0.93, cs) * exp(-r * 0.75) * smoothstep(0.1, 0.5, r));
  return col;
}
`;

/** 切断面と床。どちらも六角の輪で、同じ頂点シェーダーを使う */
export const plateVert = /* glsl */ `
attribute vec3 aHex;       // xy 角の向き（中心から辺までを 1 とする）, z 0 = 内側 1 = 外側
uniform float uLift; uniform float uInset;
varying vec3 vP;
${coreCommon}
void main() {
  vP = vec3(uCtr + aHex.xy * mix(max(uRi - uInset, 0.0), uR, aHex.z), uY + uLift).xzy;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(vP, 1.0);
}`;

export const floorFrag = /* glsl */ `
varying vec3 vP;
${coreCommon}
void main() {
  vec2 p = vP.xz, dx = dFdx(p), dy = dFdy(p), px = vec2(length(vec2(dx.x, dy.x)), length(vec2(dx.y, dy.y)));
  float fp = max(px.x, px.y), front, v = veil(p, front), hole;
  vec2 l = cell2(p);
  vec3 col = floorShade(p, l, planVoid(l), px, fp, vP.y, hole);
  float a = clamp(hole / fp + 0.5, 0.0, 1.0);
  gl_FragColor = vec4((col + GOLD * front * 0.10) * a * v, a * uFade);
}`;

export const cutFrag = /* glsl */ `
uniform float uFlat;       // 1 = 引いた縮尺。床は一枚の頁になる（script）
varying vec3 vP;
${coreCommon}
void main() {
  vec2 p = vP.xz, dx = dFdx(p), dy = dFdy(p), px = vec2(length(vec2(dx.x, dy.x)), length(vec2(dx.y, dy.y)));
  float fp = max(px.x, px.y), lo = min(px.x, px.y), front, v = veil(p, front);
  vec2 l = cell2(p), q = toRoom(l), id = roomId(p);
  float y = vP.y - uCut, k = deepOf(y), fk = floor(y / H_ + 0.5), su, d = planVoid(l), s = planShelf(q, su);
  float pd = clamp(length(vec2(dFdx(d), dFdy(d))), lo * 0.8, fp), ps = clamp(length(vec2(dFdx(s), dFdy(s))), lo * 0.8, fp);
  float solid = clamp(d / pd + 0.5, 0.0, 1.0), shelf = clamp(0.5 - s / ps, 0.0, 1.0) * (1.0 - solid);
  vec3 T = tone(k);
  float near = smoothstep(9.0, 26.0, P_ / fp);                                    // 一室ずつを描き分けられるか
  // 壁の中身: 黒曜石のような面に、細かな斜線
  float hp = length(vec2(dFdx(p.x + p.y), dFdy(p.x + p.y))), hatch = ln((fract((p.x + p.y) / 0.34) - 0.5) * 0.34, hp, uLine) * smoothstep(0.10, 0.045, hp) * smoothstep(0.06, 0.2, d);
  vec3 col = (vec3(0.0055, 0.0052, 0.0072) + T * hatch * 0.050) * solid;
  // 書棚の小口: 一冊ずつの厚み
  float bx = (su + SHIW) / BOOKW, bp = length(vec2(dFdx(su), dFdy(su)));
  float book = ln((fract(bx) - 0.5) * BOOKW, max(bp, lo * 0.5), uLine) * smoothstep(0.022, 0.009, fp) * step(abs(su), SHIW);
  col += (LAMPC * 0.035 * mix(1.0, 0.3, k) + T * book * 0.22) * shelf;
  // 切り口の線。壁は太く、書棚は細く
  float lit = roomLit(id, fk), hx = sdHex(q, 0.0);
  float edge = ln(d, pd, uLine * 1.45), se = ln(s, ps, uLine) * (1.0 - solid);
  float wall = max(edge, 0.45 * ln(d - 0.10, pd, uLine) * smoothstep(0.05, 0.02, fp));
  col += T * (wall * (0.62 + 0.55 * lit * exp(-max(hx - A_, 0.0) * 1.2)) + se * 0.42) * mix(0.34, 1.0, near);
  // 現在いる室
  float me = 1.0 - smoothstep(0.0, 0.3, abs(y)), dh = sdHex(p - uHere * PD, A_);
  col += vec3(1.0, 0.70, 0.36) * me * (ln(dh, pd, uLine * 2.2) * 1.5 + ln(dh - 0.22 - 0.05 * sin(uTime * 2.0), pd, uLine) * 0.8 * smoothstep(0.12, 0.05, fp) + exp(-max(dh, 0.0) * 1.5) * step(0.0, dh) * 0.05);
  float a = max(max(solid, shelf), max(edge, se));
  if (uFlat > 0.0) {
    vec3 one = vec3(0.0060, 0.0054, 0.0066) + LAMPC * mix(1.0, 0.3, k) * 0.006 + mix(T, vec3(1.0, 0.86, 0.66), 0.30 * (1.0 - k)) * script(p, px, fk) * 0.62;
    // 室が画素より小さくなると、平均の明るさへ。区画ごとの灯りだけが、街の夜景のように残る
    float far = 1.0 - smoothstep(4.0, 10.0, P_ / fp);
    vec3 avg = LAMPC * mix(1.0, 0.30, k) * 0.016 + T * 0.012;
    one = mix(avg, one, smoothstep(3.0, 11.0, P_ / fp));
    one += T * decades(p, px) * 0.42 + mix(LAMPC, vec3(1.0, 0.86, 0.66), 0.45) * mix(1.0, 0.42, k) * sparks(p, px, fk) * far * 0.95;
    col = mix(col, one, uFlat); a = max(a, uFlat);
  }
  // 段の縁
  float ho = sdHex(p - uCtr, uR), po = clamp(length(vec2(dFdx(ho), dFdy(ho))), lo * 0.8, fp);
  float rim = ln(ho + po * uLine, po, uLine * 1.7);
  col += T * rim * 1.5; a = max(a, rim);
  if (a < 0.003) discard;
  col += (GOLD * front * 0.9) * (0.15 + edge);
  gl_FragColor = vec4(col * v, a * uFade);
}`;

/** 段の側面: 図書館の断面。下の階の室が、灯りのともる窓のように並ぶ */
export const sideVert = /* glsl */ `
attribute vec3 aHex; attribute vec2 aN;   // z 0 = 上端 1 = 下端
uniform float uYb;
varying vec3 vP; varying vec2 vN;
${coreCommon}
void main() {
  vP = vec3(uCtr + aHex.xy * uR, mix(uY + uCut, uYb, aHex.z)).xzy; vN = aN;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(vP, 1.0);
}`;
export const sideFrag = /* glsl */ `
varying vec3 vP; varying vec2 vN;
uniform float uYb;
${coreCommon}
/** 断面の窓から見える、室の中。床か壁の、先に当たった方を描く */
vec3 inside(vec3 p, vec3 rd, vec2 q, float y, float fk, vec2 id, float fp, vec3 T, float k) {
  float t = rd.y < 0.0 ? -y / rd.y : (CEIL_ - y) / rd.y, u = 0.0; bool fl = true, room = sdHex(q, A_) < 0.02;
  vec2 n = vec2(0.0);
  if (room) {
    for (int i = 0; i < 3; i++) {
      vec2 m = i == 0 ? vec2(1.0, 0.0) : i == 1 ? vec2(0.5, 0.8660254) : vec2(0.5, -0.8660254);
      float b = dot(rd.xz, m); m *= sign(b); b = max(abs(b), 1e-4);
      float w = (A_ - dot(q, m)) / b;
      if (w < t) { t = w; n = m; fl = false; }
    }
  } else {
    float w = (HHW - q.y * sign(rd.z)) / max(abs(rd.z), 1e-4);
    if (abs(q.y) < HHW && w < t) { t = w; n = vec2(0.0, sign(rd.z)); fl = false; }
  }
  vec3 h = vec3(q.x, y, q.y) + rd * t; float e = lampE(h) * roomLit(id, fk) * (room ? 1.0 : 0.30);
  float px = fp * (1.0 + t / max(length(p - uCam), 1e-3));
  vec3 c = LAMPC * mix(1.0, 0.34, k) * e * (fl ? 0.55 : 0.32);
  float line;
  if (fl) {
    float hx = sdHex(h.xz, 0.0);
    line = ln(hx - SHAFT, px * 1.5, uLine) + 0.35 * ln((fract((hx - 1.435) / 0.433 + 0.5) - 0.5) * 0.433, px * 1.5, uLine) * smoothstep(0.05, 0.02, px);
    if (hx < SHAFT) c *= 0.12;
  } else {
    u = dot(h.xz, vec2(-n.y, n.x));
    float up = max(ln(h.y, px, uLine), ln(abs(u) - A_ * 0.57735, px, uLine));
    if (room && abs(n.x) < 0.9) { vec2 s = shelfFront(u, h.y, px, px, id.x + fk); c = c * 0.45 + LAMPC * mix(1.0, 0.34, k) * e * s.y * 0.75; up = max(up, s.x * 0.7); }
    else if (room && abs(u) < HHW) c *= 0.25;
    line = up;
  }
  return c + T * line * (0.16 + 0.80 * e);
}
void main() {
  vec3 p = vP; vec2 tn = vec2(-vN.y, vN.x);
  float u = dot(p.xz, tn), pu = length(vec2(dFdx(u), dFdy(u))), py = length(vec2(dFdx(p.y), dFdy(p.y))), fp = max(pu, py), front, v = veil(p.xz, front);
  float fk = floor(p.y / H_), y = p.y - fk * H_;
  vec2 l = cell2(p.xz), q = toRoom(l), id = roomId(p.xz);
  float dp = planVoid(l), db = y <= CEIL_ ? max(-y, y - CEIL_) : min(y - CEIL_, H_ - y), hx = sdHex(q, 0.0);
  float ds = min(hx - SHAFT, length(l - STAIR) - STR), d = min(max(dp, db), ds);
  float pd = clamp(length(vec2(dFdx(d), dFdy(d))), min(pu, py) * 0.7, fp), solid = clamp(d / pd + 0.5, 0.0, 1.0);
  float k = deepOf(p.y); vec3 T = tone(k), warm = LAMPC * mix(1.0, 0.34, k);
  float big = smoothstep(9.0, 24.0, H_ / py);
  // 石の中
  vec3 col = vec3(0.0050, 0.0048, 0.0070);
  float hs = u + p.y, hp = length(vec2(dFdx(hs), dFdy(hs)));
  col += T * ln((fract(hs / 0.34) - 0.5) * 0.34, hp, uLine) * smoothstep(0.10, 0.045, hp) * smoothstep(0.05, 0.15, d) * 0.045;
  bool top = p.y > uY;                                   // いちばん上の階は、切り口から中がそのまま見える
  float lit = roomLit(id, fk), inRoom = smoothstep(0.1, -0.1, hx - A_);
  vec3 win = warm * mix(0.018, 0.17 * lit * lit, inRoom) * (0.6 + 0.4 * smoothstep(0.0, 1.8, y));
  if (!top && solid < 1.0) {
    vec3 in_ = win;
    if (big > 0.0 && ds > 0.0) in_ = mix(win, inside(p, normalize(p - uCam), q, y, fk, id, fp, T, k), big);
    if (ds < 0.0) in_ = DEEP * 0.012;
    col = mix(in_, col, solid);
  }
  float edge = ln(d, pd, uLine * 1.2);
  col = mix(warm * 0.034 * (0.7 + 0.6 * h21(floor(vec2(u / 112.0, p.y / 30.0)))) + T * 0.010, col + T * edge * mix(0.30, 0.85, big), smoothstep(2.2, 7.0, H_ / py));
  // 10 階・100 階ごとの線
  float s = 0.0, w = 10.0;
  for (int n = 0; n < 3; n++) { float per = H_ * w, z = p.y + uBlock.y * H_, a = (fract(z / per + 0.5) - 0.5) * per; s += ln(a, py, uLine) * smoothstep(10.0, 60.0, per / py) * (1.0 - 0.8 * smoothstep(400.0, 900.0, per / py)); w *= 10.0; }
  col += T * s * 0.30 * (1.0 - big);
  // 上の段の影
  col *= 0.40 + 0.60 * smoothstep(uYb, uYb + 0.045 * uUnit, p.y);
  float a = top ? max(solid, edge) : 1.0;
  if (a < 0.003) discard;
  gl_FragColor = vec4(col * v * a, a * uFade);
}`;

/** 室の壁 */
export const wallVert = /* glsl */ `
attribute vec4 aWall;      // x u（壁沿い）, y 種類（0 壁 1 書棚の正面）, zw = 室の中心からの位置
attribute vec4 iCell;      // 室の x, z、番号 r, q
varying vec3 vP; varying vec2 vW; varying vec4 vC;
${coreCommon}
void main() {
  vP = vec3(position.x + iCell.x, uY + position.y * uCut, position.z + iCell.y); vW = aWall.xy; vC = vec4(aWall.zw, iCell.zw);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(vP, 1.0);
}`;
export const wallFrag = /* glsl */ `
varying vec3 vP; varying vec2 vW; varying vec4 vC;
${coreCommon}
void main() {
  if (sdHex(vP.xz - uCtr, uR) > 0.0) discard;
  float y = vP.y - uY, pu = length(vec2(dFdx(vW.x), dFdy(vW.x))), py = length(vec2(dFdx(y), dFdy(y))), front, v = veil(vP.xz, front);
  float k = deepOf(vP.y), fk = floor(uY / H_ + 0.5), hx = sdHex(vC.xy, 0.0); vec3 T = tone(k), warm = LAMPC * mix(1.0, 0.30, k);
  vec2 id = floor(vC.zw + 0.5);
  float e = lampE(vec3(vC.x, y, vC.y)) * roomLit(id, fk) * mix(0.35 * exp(-max(hx - A_, 0.0) * 0.8), 1.0, step(hx, A_ + 0.05));
  vec3 col = warm * e * 0.10 + vec3(0.0025, 0.0022, 0.0026);
  if (vW.y > 0.5) { vec2 s = shelfFront(vW.x, y, pu, py, mod(id.x, 97.0) * 7.0 + mod(id.y, 89.0) * 3.0 + sign(vC.x) + 2.0 * sign(vC.y)); col += warm * e * s.y * 0.30 + T * s.x * (0.10 + 0.75 * e); }
  else { // 羽目板の框
    float b = max(ln(y - 0.98, py, uLine), ln(y - 0.16, py, uLine)) * smoothstep(0.08, 0.03, py);
    col += T * b * (0.05 + 0.45 * e);
  }
  gl_FragColor = vec4((col + GOLD * front * 0.12) * v, uFade);
}`;

/** 縦穴の内側。階が、果てしなく下へ重なる */
export const tubeVert = /* glsl */ `
attribute vec2 aTube;      // x 辺に沿った位置（階段では角度）, y 0 = 換気孔 1 = 階段
attribute vec4 iCell;
varying vec3 vP; varying vec2 vW; varying vec4 vC;
${coreCommon}
void main() {
  vP = vec3(position.x + iCell.x, uY + position.y * 60.0, position.z + iCell.y); vW = aTube; vC = iCell;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(vP, 1.0);
}`;
export const tubeFrag = /* glsl */ `
varying vec3 vP; varying vec2 vW; varying vec4 vC;
${coreCommon}
void main() {
  if (sdHex(vP.xz - uCtr, uR) > 0.3) discard;
  float py = length(vec2(dFdx(vP.y), dFdy(vP.y))), pu = length(vec2(dFdx(vW.x), dFdy(vW.x))), front, v = veil(vP.xz, front);
  float fk = floor(vP.y / H_), y = vP.y - fk * H_, dn = uY - vP.y, k = max(deepOf(uY), 1.0 - exp(-dn / 9.0)), f = exp(-dn / 13.0);
  vec3 T = tone(k), warm = LAMPC * mix(1.0, 0.3, k); float lod = smoothstep(3.0, 10.0, H_ / py);
  vec3 col = vec3(0.0);
  if (vW.y < 0.5) {
    float open = step(y, CEIL_), e = ln(min(y, H_ - y), py, uLine) + 0.6 * ln(y - CEIL_, py, uLine) + 0.55 * ln(y - RAILH, py, uLine);
    e = max(e * mix(0.4, 1.0, lod), ln(abs(vW.x) - SHAFT * 0.57735, pu, uLine * 1.2) * 0.8);
    float bal = ln((fract(vW.x / 0.15 + 0.5) - 0.5) * 0.15, pu, uLine) * step(y, RAILH) * smoothstep(3.0, 7.0, 0.15 / pu) * 0.25;
    col = warm * open * 0.050 * roomLit(floor(vC.zw + 0.5), fk) * smoothstep(-0.4, 2.2, y) + T * (e * 0.75 + bal);
  } else {
    float a = vW.x / TAU * H_, h = mod(vP.y - a + H_ * 0.5, H_) - H_ * 0.5, g = mod(vP.y - a - 0.95 + H_ * 0.5, H_) - H_ * 0.5, px = length(vec2(py, pu * H_ / TAU));
    col = T * (ln(h, px, uLine * 1.2) * 0.7 + ln(g, px, uLine) * 0.45) * lod + warm * 0.012;
  }
  gl_FragColor = vec4(col * f * v, uFade);
}`;

/** 画面上で一定の太さの線。1 室ぶんの線を、室の数だけ並べる */
export const lineVert = /* glsl */ `
attribute vec3 aA; attribute vec3 aB; attribute vec3 aE;   // aE: x 端（0 = A, 1 = B）, y 側（±1）, z 明るさ
attribute vec4 iCell;
uniform vec2 uRes; uniform float uWide;
varying float vD; varying vec3 vP; varying float vI; varying vec2 vQ; varying vec2 vId;
${coreCommon}
void main() {
  vec3 o = vec3(iCell.x, uY, iCell.y), a = aA, b = aB;
  a.y = min(a.y, uCut); b.y = min(b.y, uCut);
  vec4 va = modelViewMatrix * vec4(a + o, 1.0), vb = modelViewMatrix * vec4(b + o, 1.0), ca = projectionMatrix * va, cb = projectionMatrix * vb;
  if (ca.w < 0.004 || cb.w < 0.004) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  vec2 hr = uRes * 0.5, sa = ca.xy / ca.w * hr, sb = cb.xy / cb.w * hr, d = sb - sa; float len = length(d); d = len > 1e-4 ? d / len : vec2(1.0, 0.0);
  float hw = uLine * uWide * 0.5 + 1.0; bool e = aE.x > 0.5;
  vec4 c = e ? cb : ca, m = e ? vb : va, z = projectionMatrix * vec4(m.xyz * 0.9975, 1.0);   // 面に半分埋まらないよう、わずかに手前へ
  c.xy += (vec2(-d.y, d.x) * aE.y * hw + d * (e ? 0.5 : -0.5)) / hr * c.w; c.z = z.z / z.w * c.w;
  gl_Position = c; vD = aE.y * hw; vP = (e ? b : a) + o; vI = aE.z; vQ = (e ? b : a).xz; vId = iCell.zw;
}`;
export const lineFrag = /* glsl */ `
uniform float uWide; uniform float uGain;
varying float vD; varying vec3 vP; varying float vI; varying vec2 vQ; varying vec2 vId;
${coreCommon}
void main() {
  if (sdHex(vP.xz - uCtr, uR) > 0.0) discard;
  float front, v = veil(vP.xz, front), y = vP.y - uY, k = deepOf(vP.y), fk = floor(uY / H_ + 0.5), hx = sdHex(vQ, 0.0);
  if (y > uCut + 0.01) discard;
  // 線は、灯りに近いところほど明るい
  float e = lampE(vec3(vQ.x, y, vQ.y)) * roomLit(floor(vId + 0.5), fk) * step(hx, A_ + 0.05);
  float i = clamp(uLine * uWide * 0.5 + 0.5 - abs(vD), 0.0, 1.0) * vI * uGain;
  i *= y < 0.0 ? exp(y / 5.0) : 1.0;
  vec3 c = tone(k) * (0.40 + 1.05 * e) + GOLD * front * 1.5;
  gl_FragColor = vec4(c * i * v, 0.0);
}`;

/** 灯り */
export const lampVert = /* glsl */ `
attribute vec4 iCell;
uniform float uUnitPx; uniform float uDpr;
varying vec3 vC;
${coreCommon}
void main() {
  vec3 p = vec3(position.x + iCell.x, uY + min(position.y, uCut + 0.12), position.z + iCell.y);
  vec4 mv = modelViewMatrix * vec4(p, 1.0); float front, v = veil(p.xz, front), k = deepOf(uY);
  float r = 0.085 / uUnit * uUnitPx / max(-mv.z, 1e-3);                                                 // 球の半径（画素）
  bool in_ = sdHex(p.xz - uCtr, uR) < 0.0 && sdHex(p.xz - uCtr, uRi) > 0.0;
  gl_Position = in_ ? projectionMatrix * mv : vec4(2.0, 2.0, 2.0, 1.0);
  gl_PointSize = clamp(r * 9.0, 7.0 * uDpr, 150.0);
  vC = LAMPC * mix(1.0, 0.36, k) * roomLit(iCell.zw, floor(uY / H_ + 0.5)) * v * mix(0.55, 1.0, smoothstep(0.6, 3.0, r));
}`;
export const lampFrag = /* glsl */ `
varying vec3 vC;
void main() {
  vec2 e = (gl_PointCoord - 0.5) * 9.0; float r = length(e);
  float a = smoothstep(1.35, 0.75, r) * 3.6 + exp(-r * 1.15) * 0.62 * smoothstep(4.5, 2.5, r);
  gl_FragColor = vec4(vC * a, 0.0);
}`;
