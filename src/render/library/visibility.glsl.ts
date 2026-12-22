// 開口部ごしに光が届くかの判定。

export const visibility = /* glsl */ `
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
`;
