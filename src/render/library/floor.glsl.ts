import { A, P } from '../../world/layout';
import { f } from './defs.glsl';

// 床: 敷石の割りと、水・積もるもの（PART 1）。敷石の割りは、立体図の map/layers/hiveShade.glsl.ts にも同じものがある。

export const floor = /* glsl */ `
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
`;
