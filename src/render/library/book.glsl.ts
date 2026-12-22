import { PATTERN } from '../../world/anomaly/books';

// 本: 革の色、背表紙の仕立て、棚に浮かぶ模様（PART 4）。

export const book = /* glsl */ `
#if PART == 4

vec3 leather(float hsh) { // どれも時を経た革。色の違いは、褪せ方の違いほどしかない
  float k = floor(hsh * 11.0);
  vec3 c = vec3(0.122, 0.074, 0.046);               // 仔牛の茶
  if (k < 1.0) c = vec3(0.118, 0.050, 0.035);       // 褪せた牛血色
  else if (k < 2.0) c = vec3(0.176, 0.118, 0.068);  // 黄土
  else if (k < 3.0) c = vec3(0.092, 0.080, 0.051);  // 枯れたオリーブ
  else if (k < 4.0) c = vec3(0.058, 0.061, 0.047);  // 黒ずんだ緑
  else if (k < 5.0) c = vec3(0.075, 0.070, 0.067);  // 灰
  else if (k < 6.0) c = vec3(0.046, 0.038, 0.032);  // 黒
  else if (k < 7.0) c = vec3(0.290, 0.240, 0.168);  // 羊皮紙
  else if (k < 8.0) c = vec3(0.148, 0.090, 0.054);  // 明るい茶
  return c;
}

// ── 背表紙の仕立て ── 題の字は text.ts の spineTitle と同じ（mulberry32 の k 番目の値）
flat varying uint vTitle;
uniform sampler2D uTool; // 字と箔押しの飾り（textures.ts）
float titleRnd(int k) {
  uint a = vTitle + uint(k + 1) * 0x6d2b79f5u, t = (a ^ (a >> 15u)) * (1u | a);
  t = (t + ((t ^ (t >> 7u)) * (61u | t))) ^ t;
  return min(float((t ^ (t >> 14u)) >> 8u) / 16777216.0, 0.99999);
}
// 升 k の中の位置 c（-0.5..0.5）の濃さ。m = 升 1 つの大きさ(m)
float tool(int k, vec2 c, float m) {
  if (abs(c.x) > 0.49 || abs(c.y) > 0.49) return 0.0;
  vec2 uv = (vec2(float(k % 8), 3.0 - float(k / 8)) + c + 0.5) / vec2(8.0, 4.0);
  return textureLod(uTool, uv, max(0.0, log2(gFw / m * 128.0 * 1.1))).r;
}
// 幅 w の線（距離 d）。画素より細くなったら薄める
float line(float d, float w) { float px = gFw; return smoothstep(0.5 * w + 0.7 * px, max(0.5 * w - 0.7 * px, 0.0), abs(d)) * w / max(w, px); }

struct Spine { float gilt; float label; float ink; float rise; float slope; float blind; };
// q = 背の左下からの位置(m)、sz = 背の幅と高さ、st = 仕立て（0..4）
Spine spineOf(vec2 q, vec2 sz, int st, float h1, float h2) {
  Spine r = Spine(0.0, 0.0, 0.0, 0.0, 0.0, 0.0);
  float x = q.x - 0.5 * sz.x, n = 4.0 + floor(h1 * 3.0); // 綴じ帯の数
  float lo = 0.085 * sz.y, len = 0.83 * sz.y, ch = len / (n - 1.0), t = (q.y - lo) / ch;
  float k = clamp(floor(t + 0.5), 0.0, n - 1.0), dy = (t - k) * ch;
  bool raised = st < 3;
  if (raised) {
    float a = clamp(dy / 0.0044, -1.0, 1.0);
    r.rise = 0.5 + 0.5 * cos(a * 3.14159);
    r.slope = -0.62 * sin(a * 3.14159);
    r.gilt = st == 2 ? 0.0 : max(line(abs(dy) - 0.0062, 0.0008), st == 0 ? line(abs(dy) - 0.0080, 0.0004) : 0.0);
    r.blind = line(abs(dy) - 0.0062, 0.0012);
    if (st == 0) r.gilt = max(r.gilt, r.rise * smoothstep(0.35, 0.5, abs(fract((x + dy) * 400.0) - 0.5) * 2.0) * smoothstep(0.0016, 0.0006, gFw) * 0.7);
  } else r.gilt = max(line(abs(dy) - 0.0016, 0.0009), st == 3 ? line(dy, 0.0006) : 0.0) * (k == 0.0 || k == n - 1.0 || k == n - 2.0 ? 1.0 : 0.0);
  r.gilt = max(r.gilt, line(min(q.y - 0.0045, sz.y - 0.0045 - q.y), 0.0012) * (st == 2 ? 0.0 : 1.0));
  float c = floor(t), yc = (t - c - 0.5) * ch;
  if (t < 0.0 || t >= n - 1.0) return r;
  if (c == n - 2.0) { // 題の札
    float hy = ch * 0.5 - (raised ? 0.0098 : 0.005), hx = sz.x * 0.44;
    float in_ = smoothstep(gFw, -gFw, max(abs(x) - hx, abs(yc) - hy));
    if (st != 3 && st != 4) { r.label = in_; r.gilt = max(r.gilt, max(line(max(abs(x) - hx, abs(yc) - hy) + 0.0014, 0.0007), 0.0)); }
    int len_ = 3 + int(titleRnd(0) * 12.0);
    float pw = 0.0066, cols = max(3.0, floor((hx * 2.0 - 0.004) / pw)); pw = min((hx * 2.0 - 0.004) / min(cols, float(len_)), 0.0092);
    float rows = ceil(float(len_) / cols), ph = min(pw * 1.28, (hy * 2.0 - 0.005) / rows);
    float ry = (rows * 0.5 * ph - yc) / ph, row = floor(ry);
    if (row >= 0.0 && row < rows) {
      float m = min(cols, float(len_) - row * cols), cx = x / pw + m * 0.5, col = floor(cx);
      if (col >= 0.0 && col < m) r.ink = tool(int(titleRnd(1 + int(row * cols + col)) * 22.0), vec2(fract(cx) - 0.5, 0.5 - fract(ry)) * vec2(1.0, ph / pw / 1.12), pw);
    }
  } else if (st < 2) { // 区画ごとの箔押し
    float m = min(sz.x * 0.62, ch - (raised ? 0.022 : 0.012));
    r.gilt = max(r.gilt, tool(24 + int(h2 * 8.0), vec2(x, yc) / m, m) * (st == 0 ? 1.0 : 0.9));
    if (st == 0) {
      vec2 cr = vec2(sz.x * 0.40, ch * 0.5 - 0.0115) - abs(vec2(x, yc)); // 四隅の小花
      r.gilt = max(r.gilt, tool(25, (cr - 0.0035) / 0.0085, 0.0085));
    }
  } else if (st == 2) r.blind = max(r.blind, tool(24 + int(h2 * 8.0), vec2(x, yc) / (sz.x * 0.6), sz.x * 0.6) * 0.8);
  return r;
}
#ifndef PLAIN
// 棚に浮かぶ模様（anomaly/books.ts の PATTERN）。0 = 下地のまま、1 = 模様の色。w = 壁、b = 巻、x, y = 棚の上の位置(m)
float spinePattern(vec4 a, float p2, float w, float shelf, float b, float x, float y) {
  int m = int(a.y + 0.5);
  float p0 = a.z, p1 = a.w, id = w * 160.0 + shelf * 32.0 + b, yy = y - 1.3;
  if (m == ${PATTERN.ONE}) return abs(id - p0) < 0.5 ? 1.0 : 0.0;
  if (m == ${PATTERN.SOME}) return h21(vec2(id * 1.91, vSeed * 577.0)) < p0 ? 1.0 : 0.0;
  if (m == ${PATTERN.STRIPE}) return step(fract((b + 0.5) / p0), p1);
  if (m == ${PATTERN.ROWS}) return mod(shelf + p0, p1) < 0.5 ? 1.0 : 0.0;
  if (m == ${PATTERN.ACROSS}) { float t = clamp(x / 1.5 + 0.5, 0.0, 1.0); return pow(p0 > 0.5 ? 1.0 - t : t, p1); }
  if (m == ${PATTERN.DOWN}) { float t = clamp((y - 0.2) / 2.2, 0.0, 1.0); return pow(p0 > 0.5 ? t : 1.0 - t, p1); }
  if (m == ${PATTERN.CHECK}) return mod(floor(b / p0) + shelf, 2.0) < 0.5 ? 1.0 : 0.0;
  if (m == ${PATTERN.DIAGONAL}) return mod(b + shelf * p1, p0) < p0 * 0.42 ? 1.0 : 0.0;
  if (m == ${PATTERN.DISC}) return step(length(vec2(x - p0, y - p1)), p2);
  if (m == ${PATTERN.RING}) return step(abs(length(vec2(x - p0, yy)) - p1), p2 * 0.5);
  if (m == ${PATTERN.WALL}) return abs(w - p0) < 0.5 || (p1 > 0.5 && abs(mod(p0 + 2.0, 4.0) - w) < 0.5) ? 1.0 : 0.0;
  if (m == ${PATTERN.PATCHES}) { vec3 q = vec3(x + w * 7.3, y * 1.2, vSeed * 51.0) * p1 * 1.6; return smoothstep(0.0, 0.05, vnoise(q) * 0.7 + vnoise(q * 2.7) * 0.3 - mix(0.72, 0.3, p0)); }
  if (m == ${PATTERN.HEXAGON}) { float d = max(abs(x), abs(x) * 0.5 + abs(yy) * 0.8660254); return p1 < 0.09 ? step(d, p0) : step(abs(d - p0), p1 * 0.5); }
  if (m == ${PATTERN.WAVE}) return step(abs(yy - p0 * sin((x + w * 1.5) * p1)), p2);
  if (m == ${PATTERN.COLUMN}) return b >= p0 - 0.5 && b < p0 + p1 - 0.5 ? 1.0 : 0.0;
  return min(abs(x), abs(yy)) < p0 ? 1.0 : 0.0; // CROSS
}
// 棚の本の背の色。返り値の w = 模様の濃さ
vec4 spineColor(float hsh, float w, float shelf, float b, float x, float y, out vec3 emit, out float titled) {
  vec4 a = cellRow(vRow, 4), e = cellRow(vRow, 5);
  float j = 0.86 + 0.28 * fract(hsh * 37.0);
  vec3 c = a.x > 0.5 ? e.rgb * j : leather(hsh);
  emit = vec3(0.0); titled = 0.0;
  float dyed = a.x > 0.5 ? 1.0 : 0.0;
  if (a.y < 0.5) return vec4(c, dyed);
  float m = spinePattern(a, e.w, w, shelf, b, x, y);
  vec4 k = cellRow(vRow, 6);
  if (int(a.y + 0.5) == ${PATTERN.SOME} && a.w > 0.5) { titled = 1.0; emit = k.rgb * k.a * m; return vec4(c, dyed); } // 題だけが光る
  emit = k.rgb * k.a * m;
  return vec4(mix(c, k.rgb * j, m), max(dyed, m));
}
#endif
#endif
`;
