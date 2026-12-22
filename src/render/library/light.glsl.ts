// 灯り 1 つずつの、拡散と鏡面の足し込み。

export const light = /* glsl */ `
// 照らしうる光源の一覧: この室からのずれ（室, 階, 回廊）と、どの光か（0, 1 = ランプ、2 = 閲覧室の光、3 = ホールの光）
// 0-16 閲覧室、17-24 ホール、25-34 横通路
const ivec4 SRC[35] = ivec4[35](
  ivec4(0, 0, 0, 0), ivec4(0, 0, 0, 1), ivec4(1, 0, 0, 0), ivec4(1, 0, 0, 1), ivec4(-1, 0, 0, 0), ivec4(-1, 0, 0, 1), ivec4(0, -1, 0, 0), ivec4(0, -1, 0, 1),
  ivec4(0, 1, 0, 0), ivec4(0, 1, 0, 1), ivec4(0, -2, 0, 0), ivec4(0, -2, 0, 1), ivec4(0, 2, 0, 0), ivec4(0, 2, 0, 1),
  ivec4(0, 0, 0, 2), ivec4(0, 0, 0, 3), ivec4(-1, 0, 0, 3),
  ivec4(0, 0, 0, 0), ivec4(0, 0, 0, 1), ivec4(1, 0, 0, 0), ivec4(1, 0, 0, 1), ivec4(0, 0, 0, 2), ivec4(1, 0, 0, 2), ivec4(0, 0, 0, 3), ivec4(0, 0, -1, 3),
  ivec4(0, 0, 0, 0), ivec4(0, 0, 0, 1), ivec4(1, 0, 0, 0), ivec4(1, 0, 0, 1), ivec4(0, 0, 1, 0), ivec4(0, 0, 1, 1), ivec4(1, 0, 1, 0), ivec4(1, 0, 1, 1), ivec4(0, 0, 0, 3), ivec4(0, 0, 1, 3));
// 粗い面の鏡面反射（GGX）。返り値は D·V。F は呼ぶ側で掛ける
float ggx(float a, float nl, float nv, float nh) {
  float a2 = a * a, k = nh * nh * (a2 - 1.0) + 1.0;
  float vis = 0.5 / max(nl * sqrt(nv * nv * (1.0 - a2) + a2) + nv * sqrt(nl * nl * (1.0 - a2) + a2), 1e-4);
  return a2 / (k * k) * vis; // π は拡散のほうの 1/π と打ち消し合う
}
float gTurn; // この画素の、影のぼかしの回し方
/** 光 1 つを足す。gn = 凹凸を含まない面の向き、own = この室のランプか */
void addLight(vec3 p, vec3 gn, vec3 n, vec3 V, ivec4 s, bool own, float rough, vec3 f0, inout vec3 diff, inout vec3 spec, inout vec3 bounce) {
  vec3 o = vec3(s.xyz) * vec3(P_, H_, D_), l, E;
  float size = 0.25, leak = 0.0, far = 16.0;
#ifdef PLAIN
  l = uLamp[s.w] + o;
#else
  int c = 0;
  if (s.w < 2) l = uLamp[s.w] + o;
  else {
    c = cellIndex(vCI + s.xyz);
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
  vec3 Ld = L / max(d, 1e-3);
  float ndl = max(dot(n, Ld), 0.0);
  float fall = uLampPower / (d2 + size) * smoothstep(far, far * 0.56, d);
#ifndef PLAIN
  if (s.w >= 2) {
    // 壁の中から漏れる光は、ホールの内側にあるものとして遮蔽を調べる（扉の奥の室では、遮るものがない）
    vec3 lv = l;
    if (leak > 0.5) lv.z = clamp(l.z, o.z - HHW + 0.02, o.z + HHW - 0.02);
    float vis = leak > 0.5 && abs(p.z) > HHW + 0.005 && p.x < A_ + 2.0 ? 1.0 : visibility(p, lv);
    if (vis <= 0.001) return;
    fall *= vis;
    bounce += E * fall;
    if (ndl <= 0.0) return;
  } else
#endif
  {
    float gdl = dot(gn, Ld);
    if (ndl <= 0.0 || gdl <= 0.0) return;
    E = lightRow(own ? vRow : cellIndex(vCI + s.xyz), s.w).rgb;
    fall *= lampShadow(-L, gn, s.w, own, gTurn) * smoothstep(0.0, 0.08, gdl);
    if (fall <= 1e-5) return;
    ivec3 lc = vCI + s.xyz;
    if (lc.y == 0 && lc.z == 0 && abs(lc.x) <= 1 && uPropOn[lc.x + 1] > 0.5) fall *= propShadow(-L, gn, s.w, lc.x + 1, gTurn);
  }
  vec3 att = E * fall;
  diff += att * ndl;
  vec3 hv = normalize(Ld + V);
  float a = min(1.0, rough * rough + 0.045 / max(d, 0.3)); // 灯りの実の大きさぶん、照りを広げる
  float vh = 1.0 - max(dot(V, hv), 0.0), vh2 = vh * vh;
  spec += att * (ndl * ggx(a, ndl, max(dot(n, V), 0.04), max(dot(n, hv), 0.0))) * (f0 + (1.0 - f0) * (vh2 * vh2 * vh));
}
`;
