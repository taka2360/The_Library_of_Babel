import { FLAG, LAMP_GLSL } from '../../world/lamps';
import { M, PART_OF, PROP_COLS } from '../../world/geo';
import { PUSH } from '../../world/anomaly/books';
import { DOOR } from '../../world/anomaly/state';
import { defs } from './defs.glsl';

// 本の番号・材質・部屋の乱数・セルの位置は面の中で一定の値なので flat で渡す。
// 補間すると画素ごとにごくわずかな誤差が乗り、それをハッシュに通すと増幅されて、
// 一部の本の背が画素ごとに別の色になる縦縞（z-fighting のように見える）になっていた。
//
// 建物も小物も同じシェーダーで描く。小物だけは、置く位置・向き・大きさ・色・動きを表（uProps）から読む（aState.w = 表の番号）。
// 頂点属性にすると、使わない建物の頂点まで毎回読むことになり、目に見えて遅くなる
//
// PART（材質の組）と PLAIN の意味は、libraryMaterial.ts にある

export const vert = /* glsl */ `
${defs}
${LAMP_GLSL}
attribute float aMat;
attribute vec3 aBook;
attribute vec4 aAO;           // 隅の暗さと、いちばん開けている向き（bake.ts。焼いていない形では全部 1）
attribute vec4 aCell;        // 室の位置（基準の室から）と乱数
attribute vec4 aState;       // 室の表の列、扉と階段の様子（ビットの和）、室の印（lamps.ts の FLAG）、小物の表の番号（建物は 0）
attribute float aVar;
uniform highp sampler2D uProps; // 小物 1 つにつき 4 つ: 位置 / 向き（四元数）/ 大きさと色 / 浮き沈み・回る速さ・揺れ・動きのずれ
varying vec3 vLocal;
varying vec3 vWorld;
varying vec3 vTex;           // 模様の座標（小物が動いても、模様は流れない）
varying vec3 vN;
varying vec2 vUv;
flat varying vec3 vBook;
flat varying float vMat;
varying vec4 vAO;
flat varying float vSeed;
flat varying vec3 vCellOff;
flat varying ivec3 vCI;      // 基準の室からのずれ（室, 階, 回廊）
flat varying int vRow;       // 表の列
flat varying int vFlags;     // 室の印
// 深度の前処理パスと本描画で gl_Position をビット単位で一致させる（深度テストを LEQUAL で通すため）
invariant gl_Position;

#if defined(PART) && PART == 4
// 背の題。本を開いたときの題（text.ts の spineTitle）と同じ乱数の種を、同じ手順で求める
uniform ivec3 uBase;
flat varying uint vTitle;
uint fnv(uint h, int c) { return (h ^ uint(c)) * 16777619u; }
uint fnvInt(uint h, int n) {
  if (n < 0) { h = fnv(h, 45); n = -n; }
  int d = 1;
  for (int i = 0; i < 9; i++) { if (n / d < 10) break; d *= 10; }
  for (int i = 0; i < 10; i++) { h = fnv(h, 48 + (n / d) % 10); if (d == 1) break; d /= 10; }
  return fnv(h, 124);
}
uint titleSeed(ivec3 room, int id) {
  uint h = fnvInt(fnvInt(fnvInt(2166136261u, room.z), room.x), room.y);
  h = fnvInt(fnvInt(fnvInt(h, id / 160), (id % 160) / 32), id % 32);
  return fnv(fnv(fnv(fnv(fnv(h, 115), 112), 105), 110), 101);
}
#endif

vec3 turnBy(vec4 r, vec3 v) { return v + 2.0 * cross(r.xyz, cross(r.xyz, v) + r.w * v); }
float hash1(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }

// 棚の本の出入り（anomaly/books.ts の PUSH）。1 = いちばん手前まで
float bookPush(int row, int wall, float id, float seed) {
  vec4 a = cellRow(row, 8);
  int m = int(a.x + 0.5);
  if (m == 0) return 0.0;
  vec4 b = cellRow(row, 7);
  float n = mod(id, 160.0), shelf = floor(n / 32.0), vol = mod(n, 32.0);
  float x = (vol + 0.5) / 32.0 * 1.5 - 0.75, y = 0.3 + shelf * 0.48, w = float(wall), ph = 0.0, k = 0.0;
  if (m == ${PUSH.ONE}) k = abs(id - a.z) < 0.5 ? 1.0 : 0.0;
  else if (m == ${PUSH.SOME}) { ph = hash1(vec2(id * 1.7, seed * 91.0)); k = hash1(vec2(id, seed * 311.0)) < a.z ? 0.35 + 0.65 * ph : 0.0; }
  else if (m == ${PUSH.WAVE}) { ph = 0.0; float s = sin((x + w * 1.5) * a.z * 2.2 + y * a.w * 3.0 - uTime * b.z * 1.4); return a.y * (0.5 + 0.5 * s); }
  else if (m == ${PUSH.ROW}) k = abs(shelf - a.z) < 0.5 && (a.w > 3.5 || abs(w - a.w) < 0.5) ? 1.0 : 0.0;
  else if (m == ${PUSH.EVERY}) { ph = w * 0.25 + shelf * 0.1; k = mod(vol + shelf, a.z) < 0.5 ? 1.0 : 0.0; }
  else if (m == ${PUSH.DIAGONAL}) { ph = shelf * 0.12; k = mod(vol + shelf * a.w, a.z) < 0.5 ? 1.0 : 0.0; }
  else if (m == ${PUSH.DISC}) k = smoothstep(b.w, b.w * 0.7, length(vec2(x - a.z, y - a.w)));
  else k = abs(vol - a.z) < 0.5 ? 1.0 : 0.0;
  if (b.z > 0.0) k *= 0.5 + 0.5 * sin(uTime * b.z * 1.6 + ph * 6.2831853);
  return a.y * k;
}

void main() {
  vRow = int(aState.x + 0.5);
  vFlags = int(aState.z + 0.5);
  vCellOff = aCell.xyz;
  vCI = ivec3(floor(aCell.xyz / vec3(P_, H_, D_) + 0.5));
  vec3 q = position, nn = normal;
  vBook = aBook;
  vMat = aMat;
  vTex = position;
  if (aState.w > 0.5) {
    // 小物
    int mat = int(aMat + 0.5), pi = int(aState.w + 0.5);
    ivec2 pt = ivec2((pi % ${PROP_COLS / 4}) * 4, pi / ${PROP_COLS / 4});
    vec4 aOfs = texelFetch(uProps, pt, 0), aRot = texelFetch(uProps, pt + ivec2(1, 0), 0), aDim = texelFetch(uProps, pt + ivec2(2, 0), 0), aAnim = texelFetch(uProps, pt + ivec2(3, 0), 0);
    q *= aDim.xyz; nn = normalize(nn / aDim.xyz);
    vTex = q + aOfs.xyz * 1.7;
    vec4 r = aRot;
    vec3 o = aOfs.xyz;
    if (aAnim.w > 0.0) {
      float ph = aAnim.w * 6.2831853;
      if (mat == ${M.FLAME}) {
        // 炎は先へいくほど揺れ、伸び縮みする
        q.xz += aAnim.z * 2.4 * q.y * vec2(sin(uTime * 2.9 + ph * 3.0), cos(uTime * 2.3 + ph * 2.0));
        q.y *= 1.0 + 1.2 * aAnim.z * sin(uTime * 4.1 + ph * 5.0);
      } else {
        float a = 0.5 * (aAnim.y * uTime + aAnim.z * 4.0 * sin(uTime * 0.7 + ph)), sa = sin(a), ca = cos(a);
        r = vec4(ca * r.x + sa * r.z, ca * r.y + sa * r.w, ca * r.z - sa * r.x, ca * r.w - sa * r.y);
      }
      o.y += aAnim.x * sin(uTime * 0.8 + ph);
    }
    q = o + turnBy(r, q); nn = turnBy(r, nn);
    // 色: 1 以上なら 6 ビットずつ詰めた色、1 未満なら濃淡（本では、どの色の革か）
    if (aDim.w >= 1.0) { float c = aDim.w - 1.0; vec3 u = floor(mod(vec3(c, c / 64.0, c / 4096.0), 64.0)) / 63.0; vBook = u * u * 4.0; }
    else if (mat == ${M.BOOK}) vBook.x = aDim.w;
    else if (mat == ${M.MATTE} || mat == ${M.GLOSS} || mat >= ${M.CLOTH}) vBook *= 0.72 + 0.56 * aDim.w;
    vMat += 32.0;
  } else if (aVar > 0.5) {
    // 建物の部品: 室の様子によって消えたり、動いたりする（geo.ts の PART_OF）
    int tag = int(aVar + 0.5), part = tag / 16, k = tag - part * 16, bits = int(aState.y + 0.5);
    bool show = true;
    if (part == ${PART_OF.SHELF_BOOK}) {
      if ((vFlags & ${FLAG.PUSH}) != 0) {
      float a = bookPush(vRow, k, floor(aBook.x * 640.0 + 0.5), aCell.w);
      q += a * vec3(k == 0 || k == 3 ? -0.5 : 0.5, 0.0, k < 2 ? -0.8660254 : 0.8660254);
      }
    } else if (part == ${PART_OF.STEP}) show = ((bits >> (4 + k)) & 1) == 0;
    else {
      int b = part == ${PART_OF.BED_LEAF} || part == ${PART_OF.BED_ROOM} ? ${DOOR.BED_OPEN} : part == ${PART_OF.WC_LEAF} || part == ${PART_OF.WC_ROOM} ? ${DOOR.WC_OPEN} : part == ${PART_OF.BED_LIGHT} ? ${DOOR.BED_LIGHT} : ${DOOR.WC_LIGHT};
      show = ((bits & b) != 0) == (part > ${PART_OF.WC_LEAF});
    }
    if (!show) { gl_Position = vec4(0.0, 0.0, -2.0, 1.0); return; }
  }
  vec3 w = q + aCell.xyz;
  vLocal = q;
  vWorld = w;
  vN = nn;
  vUv = uv;
  vAO = aAO;
  vSeed = aCell.w;
#if defined(PART) && PART == 4
  vTitle = aBook.z >= 1.0 && aBook.z < 2.0 ? titleSeed(uBase + vCI, aState.w > 0.5 ? int(aState.w) % 640 : int(aBook.x * 640.0 + 0.5)) : 0u;
#endif
  gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
}
`;
