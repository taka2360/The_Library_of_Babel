import { RAIL_H, BOOK_H } from '../../world/layout';
import { FLAG } from '../../world/lamps';
import { M } from '../../world/geo';
import { PLATE_NR, PLATE_NZ } from '../plate';
import { f } from './defs.glsl';

// 材質: 面の色・粗さ・凹凸・映り込みの強さ（Surf）を決める。

/** ホールの道標（PART 2）と、材質の入れもの */
export const surf = /* glsl */ `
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
struct Surf { vec3 albedo; vec3 f0; float rough; vec3 n; float emissive; float wet; vec3 glow; float env; };`;

/** どの材質を、どう塗るか。book・floor の道具を使う */
export const surface = /* glsl */ `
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
`;
