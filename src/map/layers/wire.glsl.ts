// 第Ⅰ・Ⅱ層（hive）の針金: 現在の階のまわりと、上下に果てしなく重なる階を、細い線と灯りだけで描く。
//
// 線は幾何ではなく、式で求める。光線が通り抜ける室ごとに、六角柱の側面・換気孔・ホールの壁・階段の円筒との交点を求め、
// その面の上に引かれた線までの距離を、画面上の画素に直して塗る。どの縮尺でも線は同じ細さで、階がどれだけ重なっても手間は変わらない
// （光線は、一枚の壁の面を一度しか通らない）。
// 線が込みあう縮尺では、10 階ごとの線だけが残り、あとは平均の明るさへ溶けていく。

export const wireGlsl = /* glsl */ `
uniform vec4 uWire;        // 見通せる距離（m）: x 下, y 上, z 水平。w 全体の強さ
uniform float uLinePx;     // 線の太さ（画素）
uniform float uLampA;      // 灯りの強さ
uniform float uTen;        // 現在の階の、10 階の区切りからのずれ
uniform float uDrawR;      // 開く演出: 線が届いた距離（m）

vec3 wAcc; float wBest, wBestT, wEnd, wFloorT, wFloorK;

float ln(float d, float ppm) { return clamp(uLinePx * 0.5 + 0.5 - abs(d) * ppm, 0.0, 1.0); }
bool inPatch(vec2 p) { return sdHex(p - uPatch.xy, uPatch.z) < 0.0; }

// その点の線の色と強さ。現在の階は金、深いほど青く沈み、上の階はごく淡い
vec3 wTone(vec3 p, float t) {
  float dn = max(-p.y - 0.4, 0.0), up = max(p.y - 2.7, 0.0);
  bool pa = inPatch(p.xz);
  if (pa && p.y > -0.42 && p.y < uCut + 0.02) return vec3(0.0);     // 実体のあるところ
  vec2 h = (p.xz - uOrigin.xz) / uWire.z;
  float f = exp(-dn / uWire.x - up / uWire.y - dot(h, h));
  f *= smoothstep(0.10, 0.45, t / uUnit);                           // 目の前の線は消す
  f *= pa && p.y > 0.0 ? 0.07 : 1.0;
  float here = smoothstep(0.7, 0.0, dn) * smoothstep(0.7, 0.0, up);
  f *= mix(up > 0.0 ? 0.16 : 0.62, 1.0, here);
  if (t > wFloorT) f *= wFloorK;                                     // 現在の階の床越しに見るもの
  vec3 c = mix(vec3(0.30, 0.56, 0.90), vec3(0.10, 0.25, 0.62), 1.0 - exp(-dn / (uWire.x * 0.8)));
  c = mix(up > 0.0 ? vec3(0.55, 0.68, 0.90) : c, vec3(1.0, 0.66, 0.32), here);
  // 開いた瞬間、線は現在地から外へ、上下へと引かれていく
  float r = length(p.xz - uPlayer.xz) + abs(p.y) * 1.3, w = 2.0 + uDrawR * 0.06;
  f *= smoothstep(uDrawR, uDrawR - w, r);
  c += vec3(1.0, 0.75, 0.45) * 3.0 * exp(-pow((r - uDrawR + w) / w, 2.0)) * step(uDrawR, 2000.0);
  // 下の階へ、ゆっくり降りていく光の面
  float ys = -fract(uTime / 9.0) * uWire.x * 3.2;
  c *= 1.0 + 2.2 * exp(-pow((p.y - ys) / (uWire.x * 0.10), 2.0)) * step(p.y, -0.3);
  return c * f;
}
void wAdd(vec3 c, float i, float t) { vec3 v = c * i; wAcc += v; float l = v.x + v.y + v.z; if (l > wBest) { wBest = l; wBestT = t; } }

// 六角柱の側面との交点（入る点と出る点）
bool hexHit(vec2 o, vec2 d, float ap, out vec2 ts, out vec2 n0, out vec2 n1) {
  const vec2 N[3] = vec2[3](vec2(1.0, 0.0), vec2(0.5, 0.8660254), vec2(0.5, -0.8660254));
  ts = vec2(-1e9, 1e9); n0 = n1 = N[0];
  for (int k = 0; k < 3; k++) {
    float a = dot(o, N[k]), b = dot(d, N[k]); b = abs(b) < 1e-6 ? 1e-6 : b;
    float tc = -a / b, th = ap / abs(b);
    if (tc - th > ts.x) { ts.x = tc - th; n0 = -sign(b) * N[k]; }
    if (tc + th < ts.y) { ts.y = tc + th; n1 = sign(b) * N[k]; }
  }
  return ts.x < ts.y;
}
// 縦に並ぶ水平線の、込みあう縮尺での間引き。10 階ごとの線と現在の階は残す
float floorKeep(float k, float ppmY, float mpp) {
  float ten = step(abs(mod(k + uTen + 0.5, 10.0) - 0.5), 0.1);
  return k == 0.0 ? 0.03 + 0.97 * smoothstep(9.0, 70.0, P_ / mpp) : mix(ten * smoothstep(20.0, 100.0, P_ / mpp), 1.0, smoothstep(16.0, 56.0, H_ * ppmY));
}

// 室の壁を一枚
void wWall(vec3 p, vec2 q, vec2 n, vec3 rd, float t, float lit) {
  vec3 c = wTone(p, t);
  if (c.x + c.y + c.z < 0.004) return;
  float mpp = t * uPxAng, rn = dot(rd.xz, n); vec2 U = vec2(-n.y, n.x);
  float ppY = 1.0 / (mpp * sqrt(1.0 + pow(rd.y / rn, 2.0))), ppU = 1.0 / (mpp * sqrt(1.0 + pow(dot(rd.xz, U) / rn, 2.0)));
  float u = dot(q, U), au = abs(u), k = floor(p.y / H_), y = p.y - k * H_, kr = floor(p.y / H_ + 0.5);
  bool open = abs(n.x) > 0.9;
  float wall = step(y, CEIL_), S2 = A_ * 0.57735027;
  bool here = k == 0.0;
  float up = here ? smoothstep(3.0, 40.0, S2 * ppU) : smoothstep(12.0, 70.0, S2 * ppU);
  float i = ln(au - S2, ppU) * wall * up;                      // 角の柱
  i = max(i, ln(min(y, H_ - y), ppY) * (open ? 0.4 : 1.0) * floorKeep(kr, ppY, mpp));       // 床の縁
  i = max(i, ln(y - CEIL_, ppY) * 0.45 * smoothstep(20.0, 60.0, H_ * ppY));            // 天井の縁
  float fine = smoothstep(3.5, 10.0, SHPITCH * ppY), film = 0.05;
  if (open) i = max(i, ln(au - HHW, ppU) * wall * 0.7 * up);
  else if (au < SHIW + 0.12) {
    float sy = (y - SHBASE) / SHPITCH, lv = floor(sy), fr = sy - lv;
    float in_ = step(0.0, sy) * step(sy, SHLV);
    if (fine > 0.0) {
      float sh = ln(min(fr, 1.0 - fr) * SHPITCH, ppY) * step(-0.02, sy) * step(sy, SHLV + 0.02);
      sh = max(sh, ln(au - SHIW - 0.05, ppU) * in_);
      i = max(i, sh * 0.55 * fine);
    }
    // 棚に並ぶ本は、背の高さの違いだけを淡く
    float b = floor((u + SHIW) / BOOKW), hb = h31(vec3(b, lv + k * 5.0, q.x * 0.0 + n.x * 3.0 + n.y * 7.0));
    float bk = step(fr * SHPITCH, 0.27 + 0.13 * hb) * step(au, SHIW) * in_;
    float bf = smoothstep(1.2, 3.0, BOOKW * ppU);
    film = 0.05 + 0.32 * mix(0.55, bk * (0.25 + 1.1 * fract(hb * 9.7)), bf) * in_;
    if (bf > 0.0) i = max(i, ln(fract((u + SHIW) / BOOKW + 0.5) - 0.5, ppU * BOOKW) * bk * 0.22 * bf);
  }
  wAdd(c, i, t);
  // 灯りの照り返しが、見えない壁の上にうっすらと浮かぶ
  if (H_ * ppY < 5.0) return;
  vec3 a = vec3(q.x, y, q.y) - LAMP0, b2 = vec3(q.x, y, q.y) - LAMP1;
  float e = 1.0 / (dot(a, a) + 0.35) + 1.0 / (dot(b2, b2) + 0.35);
  wAdd(LAMPC * dot(c, vec3(0.45)), film * e * wall * lit * 0.5 * smoothstep(here ? 4.0 : 16.0, 60.0, H_ * ppY), t);
}
void wShaft(vec3 p, vec2 q, vec2 n, vec3 rd, float t) {
  vec3 c = wTone(p, t);
  if (c.x + c.y + c.z < 0.004) return;
  float mpp = t * uPxAng, rn = dot(rd.xz, n); vec2 U = vec2(-n.y, n.x);
  float ppY = 1.0 / (mpp * sqrt(1.0 + pow(rd.y / rn, 2.0))), ppU = 1.0 / (mpp * sqrt(1.0 + pow(dot(rd.xz, U) / rn, 2.0)));
  float y = p.y - floor(p.y / H_) * H_, S2 = (SHAFT + 0.05) * 0.57735027;
  float i = ln(abs(dot(q, U)) - S2, ppU) * 0.75 * smoothstep(3.0, 24.0, S2 * ppU);
  i = max(i, ln(min(y, H_ - y), ppY) * floorKeep(floor(p.y / H_ + 0.5), ppY, mpp));
  float d = smoothstep(8.0, 24.0, RAILH * ppY);
  i = max(i, max(ln(y - RAILH, ppY) * 0.8, ln(y - CEIL_, ppY) * 0.4) * d);
  // 手すり子
  float bs = 0.15, bl = smoothstep(3.0, 7.0, bs * ppU);
  if (bl > 0.0 && y < RAILH) i = max(i, ln((fract(dot(q, U) / bs + 0.5) - 0.5) * bs, ppU) * 0.3 * bl);
  wAdd(c, i, t);
}

void wires(vec3 ro, vec3 rd, float tEnd) {
  wAcc = vec3(0.0); wBest = 0.0; wBestT = 0.0; wEnd = tEnd; wFloorT = 1e9; wFloorK = 1.0;
  float t = 0.0, yT = uWire.y * 4.0 + 2.7, yB = -uWire.x * 3.8;
  float iy = 1.0 / (abs(rd.y) < 1e-5 ? -1e-5 : rd.y);
  if (rd.y < 0.0) { t = max(0.0, (yT - ro.y) * iy); wEnd = min(wEnd, (yB - ro.y) * iy); }
  else { if (ro.y > yT) return; wEnd = min(wEnd, (yT - ro.y) * iy); }
  // 水平に見通せる円
  vec2 o = ro.xz - uOrigin.xz; float R = uWire.z * 2.2, a2 = dot(rd.xz, rd.xz), b = dot(o, rd.xz), q2 = b * b - a2 * (dot(o, o) - R * R);
  if (q2 < 0.0) return;
  q2 = sqrt(q2); t = max(t, (-b - q2) / a2); wEnd = min(wEnd, (-b + q2) / a2);

  // 現在の階の床: 実体の外では、灯りの落ちた一枚の青図になる
  float tF = -ro.y * iy;
  if (tF > 0.0 && tF < wEnd) {
    vec3 p = ro + rd * tF, l = cellLocal(vec3(p.x, 0.5, p.z));
    if (!inPatch(p.xz)) {
      vec3 c = wTone(vec3(p.x, 0.0, p.z), tF);
      float mpp = tF * uPxAng / max(-rd.y, 0.15);
      vec2 q = l.xz - vec2(l.x > P_ * 0.5 ? P_ : 0.0, 0.0);
      float hx = sdHex(q, 0.0), rm = smoothstep(mpp, -mpp, hx - A_), hole = smoothstep(mpp, -mpp, min(hx - SHAFT, length(l.xz - vec2(STX, STZ)) - STR));
      float open = smoothstep(mpp, -mpp, voidSDF(l));
      vec3 e0 = vec3(q.x, 0.0, q.y) - LAMP0, e1 = vec3(q.x, 0.0, q.y) - LAMP1;
      float e = (1.0 / (dot(e0, e0) + 0.4) + 1.0 / (dot(e1, e1) + 0.4)) * rm + 0.05;
      e = mix(e, 0.16, smoothstep(1.0, 3.0, mpp));
      float ring = 0.0, w = max(mpp, 0.02);
      ring = smoothstep(w * 1.4, w * 0.4, abs(hx - 2.76)) + smoothstep(w * 1.4, w * 0.4, abs(hx - 3.16));
      float tile = mod(floor(p.x / 0.62) + floor(p.z / 0.62), 2.0);
      e *= mix(0.8, 0.55 + 0.6 * tile, smoothstep(0.25, 0.08, mpp));
      wAdd(LAMPC * dot(c, vec3(0.42)), (e * 0.30 * roomLit(roomOf(p)) + ring * 0.10 * smoothstep(0.35, 0.1, mpp)) * open * (1.0 - hole) * mix(1.0, 0.22, smoothstep(0.08, 0.6, mpp)), tF);
      wFloorK = mix(mix(0.42, 0.20, smoothstep(0.03, 0.25, tF * uPxAng)), 1.0, hole); wFloorT = tF;
    }
  }

  // 光線が通る室を順にたどる（室と、その東の階段までが 1 つの升目に収まるように区切る）
  const float X0 = 4.4;
  vec2 st = ro.xz + rd.xz * t, cell = vec2(floor((st.x + X0) / P_), floor(st.y / D_ + 0.5)), sg = sign(rd.xz), iv = 1.0 / rd.xz;
  for (int i = 0; i < 72; i++) {
    if (float(i) > uCells) break;
    vec2 c = cell * PD, lo = c + vec2(-X0, -D_ * 0.5);
    vec2 tn = (lo + max(sg, 0.0) * PD - ro.xz) * iv;
    float t1 = min(tn.x, tn.y);
    vec2 oc = ro.xz - c, ts, n0, n1;
    vec3 mid = ro + rd * mix(t, min(t1, wEnd), 0.5);
    float lit = roomLit(vec3(cell.x, floor(mid.y / H_), cell.y));
    bool det = P_ > 40.0 * uPxAng * t;      // 細部を描き分けられる大きさか
    if (hexHit(oc, rd.xz, A_, ts, n0, n1)) {
      if (ts.x > t - 1e-3 && ts.x < wEnd) wWall(ro + rd * ts.x, oc + rd.xz * ts.x, n0, rd, ts.x, lit);
      if (ts.y > t && ts.y < wEnd) wWall(ro + rd * ts.y, oc + rd.xz * ts.y, n1, rd, ts.y, lit);
      if (det && hexHit(oc, rd.xz, SHAFT + 0.05, ts, n0, n1)) {
        if (ts.x > t && ts.x < wEnd) wShaft(ro + rd * ts.x, oc + rd.xz * ts.x, n0, rd, ts.x);
        if (ts.y > t && ts.y < wEnd) wShaft(ro + rd * ts.y, oc + rd.xz * ts.y, n1, rd, ts.y);
      }
    }
    // ホールの壁
    for (int s = -1; s <= 1; s += 2) {
      float th = (c.y + float(s) * HHW - ro.z) * iv.y;
      if (th < t || th > min(t1, wEnd)) continue;
      vec3 p = ro + rd * th; float x = p.x - floor(p.x / P_) * P_;
      if (x < A_ || x > P_ - A_) continue;
      vec3 cl = wTone(p, th); if (cl.x + cl.y + cl.z < 0.004) continue;
      float mpp = th * uPxAng, ppY = 1.0 / (mpp * sqrt(1.0 + pow(rd.y / rd.z, 2.0))), ppU = 1.0 / (mpp * sqrt(1.0 + pow(rd.x / rd.z, 2.0)));
      float y = p.y - floor(p.y / H_) * H_, dx = abs(x - PDC), d = smoothstep(4.0, 12.0, PDHW * ppU);
      float ii = ln(min(y, H_ - y), ppY) * floorKeep(floor(p.y / H_ + 0.5), ppY, mpp);
      ii = max(ii, ln(y - CEIL_, ppY) * 0.45 * smoothstep(20.0, 60.0, H_ * ppY));
      ii = max(ii, max(ln(dx - PDHW, ppU) * step(y, PDH), ln(y - PDH, ppY) * step(dx, PDHW)) * 0.6 * d);
      wAdd(cl, ii, th);
    }
    // 螺旋階段
    if (det) {
      vec2 os = oc - vec2(STX, STZ); float r = STR - 0.04, bb = dot(os, rd.xz), dd = bb * bb - a2 * (dot(os, os) - r * r);
      if (dd > 0.0) {
        dd = sqrt(dd);
        for (int s = -1; s <= 1; s += 2) {
          float tt = (-bb + float(s) * dd) / a2; if (tt < t || tt > wEnd) continue;
          vec3 p = ro + rd * tt; vec3 cl = wTone(p, tt); if (cl.x + cl.y + cl.z < 0.004) continue;
          vec2 n = (os + rd.xz * tt) / r, T = vec2(-n.y, n.x);
          float mpp = tt * uPxAng, rn = dot(rd.xz, n), sl = H_ / (TAU * r), rt = dot(rd.xz, T);
          float ang = mod(atan(n.y, n.x) - STENTRY, TAU), e = p.y - ang / TAU * H_;
          float pp = 1.0 / (mpp * sqrt(1.0 + sl * sl + pow((rd.y - sl * rt) / rn, 2.0))), ppU = 1.0 / (mpp * sqrt(1.0 + pow(rt / rn, 2.0)));
          float e0 = mod(e + H_ * 0.5, H_) - H_ * 0.5, e1 = mod(e - 0.95 + H_ * 0.5, H_) - H_ * 0.5, lod = smoothstep(14.0, 70.0, H_ * pp);
          float ii = max(ln(e0, pp), ln(e1, pp) * 0.8) * lod;
          float sa = TAU / STSTEPS, bl = smoothstep(2.5, 6.0, sa * r * ppU);
          if (bl > 0.0) ii = max(ii, ln((fract(ang / sa) - 0.5) * sa * r, ppU) * step(mod(e, H_), 0.95) * 0.35 * bl);
          wAdd(cl, ii, tt);
        }
      }
      float tc = -bb / a2;                                     // 心柱
      if (tc > t && tc < wEnd) { vec3 p = ro + rd * tc; wAdd(wTone(p, tc), ln(length(os + rd.xz * tc), 1.0 / (tc * uPxAng)) * 0.5 * smoothstep(0.12, 0.02, tc * uPxAng), tc); }
    }
    // 灯り
    if (uLampA > 0.0) for (int s = 0; s < 2; s++) {
      vec3 L = s == 0 ? LAMP0 : LAMP1; vec2 ol = oc - L.xz;
      float tc = -dot(ol, rd.xz) / a2, k = floor((ro.y + rd.y * tc - L.y) / H_ + 0.5);
      vec3 lp = vec3(c.x + L.x, L.y + k * H_, c.y + L.z), v = lp - ro; float tl = dot(v, rd);
      if (tl <= 0.0 || tl > wEnd) continue;
      vec3 cl = wTone(lp, tl); float m = cl.x + cl.y + cl.z; if (m < 0.004) continue;
      float mpp = tl * uPxAng, px = length(v - rd * tl) / mpp, r0 = max(uLinePx * 0.95, 0.075 / mpp);
      float sp = H_ * sqrt(a2) / mpp, ten = step(abs(mod(k + uTen + 0.5, 10.0) - 0.5), 0.1);
      float cp = P_ / mpp, keep = k == 0.0 ? 0.05 + 0.95 * smoothstep(10.0, 90.0, cp) : mix(ten * smoothstep(4.0, 60.0, cp) * 0.8, 1.0, smoothstep(24.0, 80.0, sp));
      float g = exp(-px * px / (r0 * r0) * 0.8) * 2.4 + 0.16 * exp(-px / (r0 * 2.6));
      wAdd(vec3(1.0, 0.56, 0.22), g * (0.25 + 0.75 * m) * roomLit(vec3(cell.x, k, cell.y)) * keep * uLampA, tl);
    }
    t = t1;
    if (t > wEnd) break;
    if (tn.x < tn.y) cell.x += sg.x; else cell.y += sg.y;
  }
  wAcc *= uWire.w;
}
`;
