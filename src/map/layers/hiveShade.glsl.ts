// 第Ⅰ・Ⅱ層（hive）の光と材質、切断面の塗り、光線を進める本体。形は hive.glsl.ts。

export const hiveLighting = /* glsl */ `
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
float crossX(vec3 p, vec3 d, float c) { float t = (c - p.x) / d.x; return (t > 0.003 && t < 1.0) ? apX(p + d * t) : 1.0; }
float crossZ(vec3 p, vec3 d, float c) { float t = (c - p.z) / d.z; return (t > 0.003 && t < 1.0) ? apZ(p + d * t) : 1.0; }
float crossY(vec3 p, vec3 d, float c) { float t = (c - p.y) / d.y; return (t > 0.0 && t < 1.0) ? apY(p + d * t) : 1.0; }
float visibility(vec3 p, vec3 l) {
  vec3 d = l - p; float v = 1.0;
  v *= crossY(p, d, CEIL_ + 0.2); v *= crossY(p, d, -0.2);
  if (v <= 0.002) return 0.0;
  v *= crossX(p, d, -A_); v *= crossX(p, d, A_); v *= crossX(p, d, P_ - A_); v *= crossX(p, d, -P_ + A_);
  v *= crossX(p, d, P_ + A_); v *= crossX(p, d, -P_ - A_);
  v *= crossZ(p, d, HHW); v *= crossZ(p, d, -HHW); v *= crossZ(p, d, D_ - HHW); v *= crossZ(p, d, -D_ + HHW);
  return v;
}

const vec3 LAMPC = vec3(1.0, 0.60, 0.27);
const vec3 KEYD = vec3(-0.48, 0.80, 0.36);
const vec3 KEYC = vec3(0.40, 0.58, 0.95);
const vec3 GOLD = vec3(1.0, 0.66, 0.29);

// 室ごとの灯りの強さ（ところどころ、消えた室がある）
float roomLit(vec3 room) {
  float h = h31(vec3(room.xz + uSeed.xz, room.y + uSeed.y) + 0.5);
  vec2 dr = abs(room.xz - uPlayerRoom);
  if (dr.x + dr.y < 0.5 && abs(room.y) < 0.5) return 1.35;
  return h < 0.10 ? 0.06 : 0.55 + 0.9 * fract(h * 7.7);
}
vec3 roomOf(vec3 p) { return vec3(floor(p.x / P_ + 0.5), floor(p.y / H_), floor(p.z / D_ + 0.5)); }

// 点光源 1 つ: 拡散と艶
void lampAdd(vec3 pl, vec3 n, vec3 V, vec3 lp, float power, inout float dif, inout float sp, float gloss) {
  vec3 Lv = lp - pl; float d2 = dot(Lv, Lv), d = sqrt(d2);
  if (d > 14.0) return;
  vec3 Ld = Lv / d;
  float ndl = dot(n, Ld);
  if (ndl <= 0.0) return;
  float v = visibility(pl, lp);
  if (v <= 0.002) return;
  float att = power / (d2 + 0.30) * smoothstep(14.0, 8.0, d) * v;
  if (att * ndl < 0.003) return;
  dif += att * ndl;
  vec3 hv = normalize(Ld + V);
  sp += att * ndl * pow(max(dot(n, hv), 0.0), gloss) * (gloss + 8.0) / 25.0;
}

// 光線が着いた点のまわりを調べて、材質・法線・遮蔽・3 つの光への影を求める。
// map() はとても大きく、書かれた回数だけ展開されてコンパイルが何十秒もかかるようになる。
// そこで役割の違う問い合わせを 1 本のループに並べ、map() を呼ぶ場所を 1 か所にしている。
vec3 gN; float gAO; vec2 gSh; float gKv;
void probe(vec3 p, vec3 fn, bool cut, bool sh, float e) {
  gN = fn; gAO = 1.0; gSh = vec2(1.0); gKv = 0.0;
  vec3 rc = roomOf(p) * vec3(P_, H_, D_), acc = vec3(0.0), ro = vec3(0.0), rd = vec3(0.0);
  float jit = h21(gl_FragCoord.xy + uFrame * 7.13), o = 0.0, w = 1.0, s = 0.0, L_ = 0.0, r = 1.0;
  int ph = 0, j = 0;                 // 0 材質 1 法線 2 遮蔽 3・4 この室の 2 灯 5 冷たい光
  bool setup = false;
  for (int i = 0; i < 52; i++) {
    if (setup) {                     // 次の光線を用意する
      setup = false; j = 0; r = 1.0; s = 0.05 + 0.1 * jit;
      for (int g = 0; g < 3; g++) {
        if (ph < 3 || ph > 4) break;
        vec3 lv = (ph == 3 ? LAMP0 : LAMP1) + rc - p;
        L_ = length(lv); rd = lv / L_; ro = p + gN * 0.012;
        if (sh && dot(rd, gN) > 0.0 && L_ < 7.0) break;
        ph++;
      }
      if (ph == 5) {
        if (dot(gN, KEYD) <= 0.0) break;
        rd = KEYD; ro = p + gN * 0.02; L_ = (uCut - ro.y) / KEYD.y; s = 0.04;
        if (cut || L_ <= 0.01) { gKv = 1.0; break; }
      }
    }
    vec3 k = 2.0 * vec3(float(((j + 3) >> 1) & 1), float((j >> 1) & 1), float(j & 1)) - 1.0;
    float h = 0.03 + 0.13 * float(j) * (0.6 + 0.3 * float(j));
    float d = map(ph == 0 ? p : ph == 1 ? p + k * e : ph == 2 ? p + gN * h : ro + rd * s, ph == 0);
    if (ph == 0) { if (cut) { ph = 5; setup = true; } else ph = 1; }
    else if (ph == 1) { acc += k * d; if (++j == 4) { gN = normalize(acc); ph = 2; j = 0; } }
    else if (ph == 2) {
      o += max(h - d, 0.0) * w; w *= 0.7;
      if (++j == 4) { gAO = clamp(1.0 - 1.5 * o, 0.0, 1.0); ph = 3; setup = true; }
    } else if (ph < 5) {
      r = min(r, 9.0 * d / s); s += clamp(d, 0.04, 0.5);
      // 灯りそのものと、その背後の壁は数えない
      if (r < 0.02 || s > L_ - 0.55 || ++j > 14) {
        // 壁に沿って掠める光線は、たどり着く前に歩数が尽きる。届いた割合だけ明るくする（縞にならないように）
        r *= smoothstep(0.45, 1.0, s / max(L_ - 0.55, 1e-3));
        if (ph == 3) gSh.x = clamp(r, 0.0, 1.0); else gSh.y = clamp(r, 0.0, 1.0); ph++; setup = true; }
    } else {
      if (d < 0.004) break;
      s += max(d, 0.05);
      if (s > L_) { gKv = 1.0; break; }
    }
  }
}
`;

export const hiveSurfaces = /* glsl */ `
// 革装丁の色（歩く画面と同じ系統）
vec3 leather(float h) {
  float k = floor(h * 8.0);
  if (k < 1.0) return vec3(0.33, 0.065, 0.045);
  if (k < 2.0) return vec3(0.42, 0.26, 0.09);
  if (k < 3.0) return vec3(0.17, 0.19, 0.08);
  if (k < 4.0) return vec3(0.05, 0.16, 0.10);
  if (k < 5.0) return vec3(0.08, 0.11, 0.20);
  if (k < 6.0) return vec3(0.055, 0.045, 0.04);
  if (k < 7.0) return vec3(0.55, 0.47, 0.34);
  return vec3(0.28, 0.15, 0.075);
}

struct Surf { vec3 alb; float spec; float gloss; vec3 tint; };

// fp: その深さでの 1 画素の大きさ（m）。画素より細かい模様は平均へ溶かす
Surf surface(vec3 p, vec3 n, float mat, float id, vec3 uv, float fp) {
  Surf s; s.alb = vec3(0.2); s.spec = 0.05; s.gloss = 20.0; s.tint = vec3(1.0);
  vec3 l = cellLocal(p);
  vec2 q = l.xz - vec2(l.x > P_ * 0.5 ? P_ : 0.0, 0.0);
  float hx = sdHex(q, 0.0);
  float fine = 1.0 - smoothstep(0.01, 0.05, fp);
  if (mat < 0.5) {
    if (n.y > 0.6) { // 床: 磨いた石の市松と、真鍮の象嵌
      vec2 t = p.xz / 0.62; vec2 c = floor(t), fr = fract(t);
      float gw = 0.02 + fp / 0.62;
      float grout = smoothstep(0.0, gw, fr.x) * smoothstep(1.0, 1.0 - gw, fr.x) * smoothstep(0.0, gw, fr.y) * smoothstep(1.0, 1.0 - gw, fr.y);
      float tv = h21(c + 0.37);
      vec3 a = mix(vec3(0.115, 0.098, 0.083), vec3(0.205, 0.178, 0.145), mod(c.x + c.y, 2.0)) * (0.72 + 0.55 * tv);
      float vein = smoothstep(0.08, 0.0, abs(vnoise(p.xz * 2.3 + tv * 31.0) - 0.5)) * 0.35;
      a = mix(a, a * 1.7 + 0.03, vein * fine);
      a *= mix(0.45, 1.0, grout);
      if (hx < A_) { // 室の縁取り: 濃い赤の石の帯と、真鍮の線
        a = mix(a, vec3(0.085, 0.022, 0.018), smoothstep(0.02, 0.0, abs(hx - 2.96) - 0.17));
        float w = max(0.018, fp * 0.7);
        float br = max(smoothstep(w + fp, w - fp * 0.2, abs(hx - 2.76)), smoothstep(w + fp, w - fp * 0.2, abs(hx - 3.16)));
        br = max(br, smoothstep(w + fp, w - fp * 0.2, abs(hx - 1.62))) * min(1.0, 0.03 / w);
        a = mix(a, vec3(0.62, 0.42, 0.16), br); s.tint = mix(vec3(1.0), vec3(1.0, 0.75, 0.4), br);
      }
      s.alb = a; s.spec = 0.55 * grout; s.gloss = 90.0;
      return s;
    }
    if (n.y < -0.6) { // 格天井
      float rib = min(abs(fract(q.x / 0.9 + 0.5) - 0.5), abs(fract(q.y / 0.9 + 0.5) - 0.5)) * 0.9;
      s.alb = mix(vec3(0.17, 0.12, 0.08), vec3(0.10, 0.075, 0.055), smoothstep(0.05, 0.08, rib)); return s;
    }
    if (l.y > CEIL_ - 0.02 || hx < SHAFT + 0.2) { // スラブの小口: 石に真鍮の帯
      float bnd = smoothstep(0.03 + fp, 0.02, abs(l.y - 2.8)) * min(1.0, 0.05 / (fp + 0.02));
      s.alb = mix(vec3(0.26, 0.235, 0.20) * (0.8 + 0.35 * vnoise(p.xz * 5.0 + p.y * 7.0)), vec3(0.60, 0.40, 0.15), bnd);
      s.spec = 0.15 + 0.5 * bnd; s.gloss = 40.0; return s;
    }
    if (abs(hx - A_) < 0.05) { // 室の壁: 木の羽目板（框と鏡板）
      vec2 tang = abs(q.x) > abs(q.y) * 1.8 ? vec2(0.0, 1.0) : vec2(0.8660254, -0.5 * sign(q.x * q.y));
      float u = dot(q, tang);
      vec2 pn = vec2(abs(fract(u / 0.72) - 0.5) * 0.72, abs(mod(l.y - 0.1, 0.84) - 0.42));
      float fr = max(pn.x - 0.27, pn.y - 0.34);
      float g = vnoise(vec2(u * 22.0, l.y * 1.6)) * 0.6 + vnoise(vec2(u * 60.0, l.y * 3.0)) * 0.4;
      s.alb = vec3(0.24, 0.125, 0.062) * (0.62 + 0.6 * mix(0.5, g, fine)) * mix(1.0, 0.62, smoothstep(0.035, 0.0, abs(fr)));
      s.spec = 0.28; s.gloss = 34.0; s.tint = vec3(1.0, 0.85, 0.65); return s;
    }
    // ホールと横通路の壁: 腰壁と漆喰
    float dado = smoothstep(0.98 + fp, 0.98 - fp, l.y);
    s.alb = mix(vec3(0.46, 0.40, 0.32) * (0.75 + 0.35 * vnoise(p.xz * 3.0 + p.y * 2.0)), vec3(0.19, 0.10, 0.052), dado);
    s.alb = mix(s.alb, vec3(0.5, 0.34, 0.14), smoothstep(0.03 + fp, 0.015, abs(l.y - 0.99)) * 0.8);
    s.spec = 0.05 + 0.2 * dado; s.gloss = 24.0;
    return s;
  }
  if (mat < 1.5) { // 木
    float g = vnoise(vec2(p.x * 24.0 + p.z * 24.0, p.y * 2.0));
    s.alb = vec3(0.23, 0.118, 0.058) * (0.7 + 0.5 * mix(0.5, g, fine));
    s.spec = 0.30; s.gloss = 40.0; s.tint = vec3(1.0, 0.85, 0.62);
    if (uv.z > 8.0) { // 付柱: 金の輪
      float r = max(smoothstep(0.02 + fp, 0.01, abs(l.y - 0.24)), smoothstep(0.02 + fp, 0.01, abs(l.y - 2.27)));
      s.alb = mix(s.alb, vec3(0.62, 0.42, 0.16), r); s.spec += 0.4 * r;
    }
    return s;
  }
  if (mat < 2.5) { // 本
    float hb = fract(sin(id * 12.9898) * 43758.5453), hc = fract(hb * 7.31), hd = fract(hb * 3.7);
    vec3 c = leather(hb) * (0.75 + 0.65 * hc);
    if (n.y > 0.7) { s.alb = mix(c, vec3(0.62, 0.53, 0.38), smoothstep(0.08, 0.14, min(uv.x, 1.0 - uv.x))); return s; }
    // 背: 金の帯と、題の札
    float y = uv.y, fy = fp / 0.33;
    float nb = 2.0 + floor(hc * 3.0);
    float b = abs(fract((y - 0.10) / 0.8 * nb + 0.5) - 0.5) / nb * 0.8;
    float gilt = smoothstep(0.016 + fy, 0.008, b) * 0.028 / (0.028 + fy) * step(0.06, y) * step(y, 0.95);
    float lab = step(0.62, y) * step(y, 0.76) * step(0.45, hd);
    c = mix(c, hd > 0.72 ? vec3(0.03, 0.02, 0.02) : vec3(0.32, 0.04, 0.03), lab * 0.85);
    float gl = step(0.5, h21(floor(vec2(uv.x * 6.0, y * 70.0)) + id)) * step(0.65, y) * step(y, 0.73) * step(0.25, uv.x) * step(uv.x, 0.75) * step(0.45, hd);
    gilt = max(gilt, gl * (1.0 - smoothstep(0.004, 0.012, fp)));
    c = mix(c, vec3(0.80, 0.55, 0.20), gilt * 0.9);
    c *= 0.55 + 0.45 * sqrt(max(1.0 - pow(abs(uv.x * 2.0 - 1.0), 2.5), 0.0));   // 背の丸み
    s.alb = c; s.spec = mix(0.22, 0.9, gilt); s.gloss = mix(26.0, 60.0, gilt); s.tint = mix(vec3(1.0), vec3(1.0, 0.78, 0.42), gilt);
    return s;
  }
  if (mat < 3.5) { s.alb = vec3(0.46, 0.30, 0.11); s.spec = 1.3; s.gloss = 46.0; s.tint = vec3(1.0, 0.76, 0.40); return s; }
  if (mat < 5.5) { s.alb = vec3(0.34, 0.31, 0.265) * (0.8 + 0.3 * vnoise(p.xz * 6.0)); s.spec = 0.25; s.gloss = 40.0; return s; }
  s.alb = vec3(0.045, 0.028, 0.03); s.spec = 0.12; s.gloss = 14.0;
  return s;
}

// 室の中の面（材質と影は probe() で求めてある）
vec3 shade(vec3 p, vec3 rd, vec3 n, float t) {
  float mat = gMat, id = gId; vec3 uv = gUV;
  float fp = t * uPxAng;
  if (mat > 6.5) return vec3(1.0, 0.72, 0.38) * 9.0;
  vec3 room = roomOf(p);
  float lit = roomLit(room);
  if (mat > 3.5 && mat < 4.5) return LAMPC * LAMPC * 11.0 * lit;
  Surf s = surface(p, n, mat, id, uv, fp);
  vec3 rc = room * vec3(P_, H_, D_), pl = p - rc, V = -rd;
  bool side = abs(pl.x) > 1.2, hole = sdHex(pl.xz, SHAFT + 0.9) < 0.0;
  float dif = 0.0, sp = 0.0;
  float sx = pl.x > 0.0 ? 1.0 : -1.0, l2 = side ? roomLit(room + vec3(sx, 0.0, 0.0)) : 0.0;
  // この室の 2 灯、隣の室の 2 灯、換気孔越しに見える下の階と上の階の 2 灯ずつ
  for (int k = 0; k < 8; k++) {
    int g = k >> 1;
    if ((g == 1 && !side) || (g > 1 && !hole)) continue;
    vec3 o = g == 1 ? vec3(sx * P_, 0.0, 0.0) : vec3(0.0, g == 2 ? -H_ : g == 3 ? H_ : 0.0, 0.0);
    lampAdd(pl, n, V, ((k & 1) == 0 ? LAMP0 : LAMP1) + o, k == 0 ? 5.2 * lit * gSh.x : k == 1 ? 5.2 * lit * gSh.y : g == 1 ? 5.2 * l2 : 4.0, dif, sp, s.gloss);
  }
  float ao = gAO;
  // 灯りの照り返し（向きを問わない）
  float bounce = lit * mix(0.10, 0.24, step(sdHex(pl.xz, A_), 0.02)) * (1.0 - 0.35 * n.y);
  vec3 col = s.alb * LAMPC * (dif * mix(0.55, 1.0, ao) + bounce * ao * ao);
  col += s.spec * sp * s.tint * LAMPC * mix(0.4, 1.0, ao) * 0.55;
  // 冷たい光
  float ndk = dot(n, KEYD), kv = gKv;
  float skyO = smoothstep(4.5, 0.0, uCut - p.y);
  col += s.alb * KEYC * (max(ndk, 0.0) * kv * 1.15 + (0.05 + 0.13 * skyO * max(n.y, 0.0)) * ao);
  col += s.spec * s.tint * KEYC * kv * pow(max(dot(n, normalize(KEYD + V)), 0.0), s.gloss) * 1.6;
  vec3 pp = p - vec3(uPlayer.x, 0.0, uPlayer.z);
  if (mat > 5.5) { // 人影: 縁取りの光
    float rim = pow(1.0 - max(dot(n, V), 0.0), 2.5);
    col += vec3(1.0, 0.62, 0.28) * rim * 0.55 + vec3(0.02, 0.012, 0.006);
  } else if (dot(pp, pp) < 90.0 && p.y > -0.3 && p.y < 2.6) { // 手にした灯りと、視線の光
    vec2 gd = vec2(-sin(uGaze), -cos(uGaze));
    vec3 Lv = vec3(gd.x * 0.4, 0.98, gd.y * 0.4) - pp; float d2 = dot(Lv, Lv);
    col += s.alb * vec3(1.0, 0.68, 0.36) * 1.5 / (d2 + 0.2) * max(dot(n, Lv / sqrt(d2)), 0.0) * smoothstep(5.0, 2.0, sqrt(d2));
    float r = length(pp.xz), c = dot(pp.xz, gd) / max(r, 1e-3);
    if (n.y > 0.6) col += vec3(1.0, 0.62, 0.26) * smoothstep(0.80, 0.90, c) * smoothstep(3.0, 0.6, r) * smoothstep(0.25, 0.6, r) * 0.16;
  }
  return col;
}

// ───────── 切断面 ─────────
vec3 cutFace(vec3 p, vec3 rd, vec3 fn, float d, float t) {
  float mat = gMat, id = gId;
  float fp = t * uPxAng / max(abs(dot(rd, fn)), 0.2);
  vec2 q = fn.y > 0.5 ? p.xz : vec2(dot(p.xz, vec2(-fn.z, fn.x)), p.y);
  float depth = -d;
  vec3 cl = cellLocal(p);
  // スラブの中を通る切断面では、上下の床や天井ではなく、縦穴までの距離で縁を取る
  if (mat < 0.5 && fn.y > 0.5 && cl.y > CEIL_ - 0.12) depth = min(min(sdHex(cl.xz, SHAFT), sdHex(cl.xz - vec2(P_, 0.0), SHAFT)), length(cl.xz - vec2(STX, STZ)) - STR);
  vec3 V = -rd;
  float ndk = max(dot(fn, KEYD), 0.0), kv = gKv;
  float lw = max(0.022, fp * 0.8);
  float edge = smoothstep(lw + fp, lw - fp * 0.3, depth) * min(1.0, 0.04 / lw);
  if (mat < 0.5) {
    // 黒曜石のような岩。磨かれた面に、図面のハッチ
    float n1 = vnoise(q * 0.8 + 7.0), n2 = vnoise(q * 3.1 + 3.0);
    vec3 alb = vec3(0.030, 0.029, 0.034) * (0.6 + 0.8 * n1) + 0.006 * n2;
    float hl = abs(fract((q.x + q.y) / 0.32) - 0.5) * 0.32 * 0.7071;
    float hatch = smoothstep(0.004 + fp, 0.0, hl) * min(1.0, 0.012 / (0.004 + fp)) * smoothstep(0.02, 0.12, depth) * 0.75;
    // 切り口に沿った、二本目の細い金線
    float l2 = smoothstep(0.008 + fp, 0.0, abs(depth - 0.09)) * min(1.0, 0.014 / (0.008 + fp));
    vec3 col = alb * vec3(0.62, 0.70, 0.90) * (ndk * kv * 1.15 + 0.10);
    float fres = 0.06 + 0.5 * pow(1.0 - max(dot(fn, V), 0.0), 4.0);
    col += KEYC * kv * pow(max(dot(fn, normalize(KEYD + V)), 0.0), 36.0 + 60.0 * n2) * 0.8 * (0.5 + n1);
    col += KEYC * fres * 0.035 * (0.5 + n1);
    // 図面の升目（1 m と 5 m）
    vec2 g1 = abs(fract(q) - 0.5), g5 = abs(fract(q / 5.0) - 0.5) * 5.0;
    float gw = 0.006 + fp * 0.7;
    float grid = max(smoothstep(gw, 0.0, 0.5 - max(g1.x, g1.y)) * 0.35, smoothstep(gw * 1.3, 0.0, 2.5 - max(g5.x, g5.y))) * min(1.0, 0.014 / gw) * smoothstep(0.1, 0.2, depth);
    return col + GOLD * (hatch * 0.042 + grid * 0.10 + l2 * 0.18 + edge * 0.95);
  }
  float light = 0.35 + ndk * kv;
  if (mat < 1.5) return vec3(0.20, 0.10, 0.045) * light + GOLD * edge * 0.35;      // 木口
  if (mat < 2.5) { // 本の切り口: 革の表紙に挟まれた紙
    float hb = fract(sin(id * 12.9898) * 43758.5453);
    float cv = mix(smoothstep(0.0045 + fp * 0.3, 0.0025, depth), 0.45, smoothstep(0.01, 0.04, fp));
    return mix(vec3(0.78, 0.66, 0.45) * (0.8 + 0.25 * fract(hb * 5.3)), leather(hb) * 1.3, cv) * light * 1.15;
  }
  if (mat < 3.5) return vec3(0.9, 0.58, 0.22) * (0.35 + light);
  if (mat < 4.5) return LAMPC * LAMPC * 11.0;
  return vec3(0.16, 0.145, 0.125) * light + GOLD * edge * 0.3;
}
`;

export const hiveMain = /* glsl */ `
// 実体を切り出した六角柱に、光線が入る所と出る所
bool patchHit(vec3 ro, vec3 rd, out float t0, out float t1, out vec3 fn) {
  vec2 ts, n0, n1;
  if (!hexHit(ro.xz - uPatch.xy, rd.xz, uPatch.z, ts, n0, n1)) return false;
  float iy = 1.0 / (abs(rd.y) < 1e-5 ? -1e-5 : rd.y), a = (uCut - ro.y) * iy, b = (-0.4 - ro.y) * iy;
  t0 = ts.x; fn = vec3(n0.x, 0.0, n0.y);
  if (min(a, b) > t0) { t0 = min(a, b); fn = vec3(0.0, rd.y < 0.0 ? 1.0 : -1.0, 0.0); }
  t1 = min(ts.y, max(a, b));
  if (t0 < 0.0) t0 = 0.0;
  return t1 > t0;
}

void main() {
  vec2 ndc = vNdc + uJit;
  vec4 v4 = uInvProj * vec4(ndc, 1.0, 1.0);
  vec3 rd = normalize((uCamWorld * vec4(normalize(v4.xyz / v4.w), 0.0)).xyz) + vec3(1e-5, 0.0, 1e-5);
  vec3 ro = uCamPos * uUnit + uOrigin;
  float tMax = 60.0 * uUnit;

  // ── 実体 ──
  float t0, t1, t = 0.0, dC = 0.0, haze = 0.0; vec3 fn = vec3(0.0, 1.0, 0.0);
  int hit = 0;               // 1 = 室の中の面, 2 = 切断面
  if (uSolid > 0.0 && patchHit(ro, rd, t0, t1, fn)) {
    t = t0;
    for (int i = 0; i < 260; i++) {
      if (float(i) > uSteps || t > t1) break;
      vec3 p = ro + rd * (t + (i == 0 ? 1e-3 : 0.0));
      float d = map(p, false);
      if (i == 0) { if (d < 0.0) { dC = d; hit = 2; break; } d = max(d, 0.002); }
      else if (d < max(0.0012, t * uPxAng * 0.55)) { hit = 1; break; }
      // 換気孔の中の、灯りで淡く光る空気
      vec2 r = p.xz - floor(p.xz / PD + 0.5) * PD;
      haze += smoothstep(SHAFT + 0.3, SHAFT - 0.5, length(r)) * min(d, 0.8);
      t += d * 0.9;
    }
  }

  vec3 col = vec3(0.0); float a = 0.0;
  if (hit > 0) {
    vec3 p = ro + rd * (t + (hit == 2 ? 1e-3 : 0.0));
    float fp = t * uPxAng;
    probe(p, fn, hit == 2, uHiQ > 0.5 && fp < 0.07, max(0.0018, fp * 0.6));
    col = hit == 1 ? shade(p, rd, gN, t) : cutFace(p, rd, fn, dC, t);

    // 室の空気: 灯りの周りの光の散乱（点光源の単一散乱の解析解）
    {
      float ts = max(t0 - 1.0, 0.0), len = t - ts, sc = 0.0;
      vec3 pm = ro + rd * max(t0, t - 1.5), room = roomOf(vec3(pm.x, 1.0, pm.z));
      vec3 o0 = ro + rd * ts - room * vec3(P_, H_, D_);
      for (int k = 0; k < 2; k++) {
        vec3 oc = o0 - (k == 0 ? LAMP0 : LAMP1);
        float b = dot(rd, oc), h = sqrt(max(dot(oc, oc) - b * b, 0.01));
        sc += atan(len * h, h * h + b * (len + b)) / h;
      }
      col += LAMPC * sc * 0.030 * roomLit(room) * smoothstep(0.0, 0.6, len);
    }
    // 現在いる室の縁取り
    float mpp = fp / max(abs(dot(rd, fn)), 0.18);
    if (hit == 2 && fn.y > 0.5) {
      float dh = sdHex(p.xz - uPlayerRoom * PD, A_), lw = max(0.05, mpp * 1.2), pulse = 0.75 + 0.25 * sin(uTime * 2.2);
      col += vec3(1.0, 0.62, 0.24) * smoothstep(lw + mpp, lw - mpp * 0.4, abs(dh - 0.09)) * 1.7 * pulse;
      col += vec3(1.0, 0.55, 0.2) * exp(-max(dh, 0.0) * 1.6) * 0.07;
    }
    // 切り出した縁の金の線。広がっている最中は強く光る
    float ed = -sdHex(p.xz - uPatch.xy, uPatch.z), lw = max(0.03, mpp * 0.9);
    if (fn.y > 0.5 || hit == 1) col += vec3(1.0, 0.62, 0.26) * exp(-ed * ed * 0.6) * uGrow * 2.5;
    if (hit == 2) col += GOLD * smoothstep(lw + mpp, lw - mpp * 0.4, fn.y > 0.5 ? ed : min(uCut - p.y, p.y + 0.4)) * 0.9;
    a = 1.0;
  }
  col += vec3(1.0, 0.56, 0.24) * haze * 0.010;
  col *= uSolid; a *= uSolid;

  // ── 針金 ──
  wires(ro, rd, hit > 0 && uSolid > 0.99 ? t : tMax);
  // 現在地から広がる走査の波
  float tp = hit > 0 ? t : wFloorT;
  if (tp < 1e8) {
    vec3 p = ro + rd * tp;
    float rp = length(p.xz - uPlayer.xz), ph = fract(uTime / 6.0);
    float R = ph * (30.0 + 420.0 * uScan), w = max(0.25, tp * uPxAng * 2.0) + R * 0.012;
    float ring = exp(-pow((rp - R) / w, 2.0)) + 0.2 * exp(-max(R - rp, 0.0) / (w * 7.0)) * step(rp, R);
    col += vec3(1.0, 0.60, 0.26) * ring * (1.0 - ph) * (1.0 - ph) * (hit == 1 ? 0.05 : 0.12) * (0.35 + 0.65 * uScan);
  }
  col += wAcc;

  oCol = vec4(col, a);
  float tm = hit > 0 ? t : wBest > 0.01 ? wBestT : min(wFloorT, tMax);
  vec4 pc = uPrevVP * vec4(ro + rd * tm, 1.0);
  oMot = vec4((pc.xy / pc.w - ndc) * 0.5, hit > 0 || wBest > 0.01 ? tm / uUnit : 1e3, 1.0);
}`;
