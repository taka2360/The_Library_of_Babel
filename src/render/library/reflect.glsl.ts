import { SHELF_DEPTH } from '../../world/layout';
import { f } from './defs.glsl';

// 映り込み: 部屋のぼんやりした像、ホールの鏡、水面。

export const reflect = /* glsl */ `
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
`;
