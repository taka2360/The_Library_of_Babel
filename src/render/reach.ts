import * as THREE from 'three';
import { D, H, P } from '../world/layout';

// 灯りの届く所の表。1 室ぶんの空間を細かな升目に分け、「どのランプの光が、少しでも届きうるか」と
// 「どのランプの光が、まるごと届くか」を、灯りの影の絵（shadow.ts）から起動時に一度だけ求めておく。
// 塗るときは、届きうるランプだけを調べればよい。隣の室や上下の階のランプは、ほとんどの所へは届かないので、
// 影を調べる手間の大半が省ける。判定は必ず安全側（少しでも届きうるなら残す）に倒すので、画は変わらない。

/** 照らしうるランプ: この室からのずれ（室, 階, 回廊）と、どちらのランプか。並びの番号が、表のビットの位置 */
const AROUND = [[0, 0, 0], [1, 0, 0], [-1, 0, 0], [0, -1, 0], [0, 1, 0], [0, -2, 0], [0, 2, 0], [0, 0, 1], [1, 0, 1]];
const LAMPS = AROUND.length * 2;
/** ランプでない光（lamps.ts の行 2-5）。表には持たず、室の印（FLAG）で決める。2 = 閲覧室の光、3 = ホールの光 */
const GLOWS = [[0, 0, 0, 2], [0, 0, 0, 3], [-1, 0, 0, 3], [1, 0, 0, 2], [0, 0, -1, 3], [0, 0, 1, 3]];
const SOURCES = [...AROUND.flatMap(([r, z, q]) => [[r, z, q, 0], [r, z, q, 1]]), ...GLOWS];
const bits = (pick: (s: number[]) => boolean) => `${SOURCES.reduce((m, s, i) => (pick(s) ? m | (1 << i) : m), 0) >>> 0}u`;
const lamp = (s: number[]) => s[3] < 2, is = (s: number[], ...list: string[]) => list.includes(s.join());

/** 升目の範囲（1 室ぶんの形が、すべて収まる箱）と大きさ */
const ORG = [-4.4, -0.5, -4.5], SPAN = [P + 1.0, H + 1.1, D + 3.1];
/** 室から光の届く距離の限り（light.glsl.ts の far） */
const FAR_LIT = 16;

export const REACH_GLSL = /* glsl */ `
uniform highp usampler3D uReach;
uniform vec4 uReachN; // 升目の数, 1 / 升の大きさ
const int SOURCES = ${SOURCES.length};
const ivec4 SRC[SOURCES] = ivec4[SOURCES](${SOURCES.map((s) => `ivec4(${s.join(', ')})`).join(', ')});
// 場所ごとの、照らしうるランプ: 閲覧室・ホール・横通路
const uint IN_ROOM = ${bits((s) => lamp(s) && s[2] === 0)}, IN_HALL = ${bits((s) => lamp(s) && s[0] >= 0 && s[1] === 0 && s[2] === 0)}, IN_PASS = ${bits((s) => lamp(s) && s[0] >= 0 && s[1] === 0)};
// 同じく、ランプでない光
const uint GLOW_ROOM = ${bits((s) => is(s, '0,0,0,2', '0,0,0,3', '-1,0,0,3'))}, GLOW_HALL = ${bits((s) => is(s, '0,0,0,2', '1,0,0,2', '0,0,0,3', '0,0,-1,3'))}, GLOW_PASS = ${bits((s) => is(s, '0,0,0,3', '0,0,1,3'))};
// いちばん下のビットの番号（GLSL ES 3.00 には findLSB がない）。1 ビットだけの数は、浮動小数の指数がそのまま番号になる
int lowest(uint m) { return int(floatBitsToUint(float(m & (~m + 1u))) >> 23u) - 127; }
// 室の中の位置 p に: x = 光の届きうるランプ、y = 何にも遮られずに届くランプ
uvec2 lampReach(vec3 p) {
  ivec3 g = ivec3(floor((p - vec3(${ORG.map((x) => x.toFixed(4)).join(', ')})) * uReachN.w)), n = ivec3(uReachN.xyz);
  if (any(lessThan(g, ivec3(0))) || any(greaterThanEqual(g, n))) return uvec2(${bits(lamp)}, 0u);
  return texelFetch(uReach, g, 0).rg;
}
`;

const vert = 'void main() { gl_Position = vec4(position.xy, 1.0, 1.0); }';
/** 影の絵を、1 面 uTile 画素に縮め、いちばん近い所といちばん遠い所にまとめる（なめらかに読むぶん、まわりの 1 画素も含める） */
const shrink = /* glsl */ `
precision highp float; precision highp int;
uniform highp sampler2D uBlock; uniform int uTile, uSize;
layout(location = 0) out vec4 oC;
void main() {
  int k = uSize / uTile; ivec2 at = ivec2(gl_FragCoord.xy), lo = at / uTile * uSize, hi = lo + uSize - 1;
  float a = 1e3, b = 0.0;
  for (int y = -1; y <= k; y++) for (int x = -1; x <= k; x++) {
    float d = texelFetch(uBlock, clamp(at * k + ivec2(x, y), lo, hi), 0).r;
    a = min(a, d); b = max(b, d);
  }
  oC = vec4(a, b, 0.0, 1.0);
}
`;
/** 升 1 つを、まるごと灯りから見て、影の絵のどの範囲に、どの距離で写るかを調べる */
const judge = (pad: number, cols: number) => /* glsl */ `
precision highp float; precision highp int;
uniform highp sampler2D uFine, uCoarse; uniform vec3 uLamp[2]; uniform int uLayer; uniform float uStep, uTexel;
layout(location = 0) out uvec4 oC;
const ivec3 AT[${AROUND.length}] = ivec3[${AROUND.length}](${AROUND.map((a) => `ivec3(${a.join(', ')})`).join(', ')});
// 面 f の、視野の lo から hi までに写るものの、いちばん近い所といちばん遠い所。t = 1 面の画素数
vec2 span(highp sampler2D map, int t, int f, vec2 lo, vec2 hi) {
  ivec2 tile = ivec2(f % ${cols}, f / ${cols}) * t;
  ivec2 p0 = clamp(ivec2(floor((lo * ${(0.5 / pad).toFixed(8)} + 0.5) * float(t))), 0, t - 1), p1 = clamp(ivec2(floor((hi * ${(0.5 / pad).toFixed(8)} + 0.5) * float(t))), 0, t - 1);
  vec2 r = vec2(1e3, 0.0);
  for (int y = p0.y; y <= p1.y; y++) for (int x = p0.x; x <= p1.x; x++) { vec2 v = texelFetch(map, tile + ivec2(x, y), 0).rg; r = vec2(min(r.x, v.x), max(r.y, v.y)); }
  return r;
}
void main() {
  vec3 mid = vec3(${ORG.map((x) => x.toFixed(4)).join(', ')}) + (vec3(gl_FragCoord.xy, float(uLayer) + 0.5)) * uStep;
  float h = 0.5 * uStep + 0.004; // 升の境い目の誤差ぶん、わずかに大きく見る
  uint some = 0u, full = 0u;
  for (int s = 0; s < ${LAMPS}; s++) {
    vec3 d = mid - uLamp[s & 1] - vec3(AT[s >> 1]) * vec3(${P.toFixed(4)}, ${H.toFixed(4)}, ${D.toFixed(4)});
    if (length(max(abs(d) - h, 0.0)) > ${FAR_LIT.toFixed(1)}) continue;
    // 自室の灯りは半影を広くぼかす。面の傾きによる奥行きの補正（shadow.ts の PLANE）のぶんも見込む
    bool own = s < 2; float thin = max(0.014, uTexel * 1.1) + uTexel * 2.0, lean = own ? 0.70 : 0.85;
    bool any_ = false, all_ = true;
    for (int f = 0; f < 6; f++) {
      float g = (f & 1) == 0 ? 1.0 : -1.0; vec3 v; // 面の向き v.z と、面の上の座標 v.xy（shadow.ts の lampShadow と同じ取り方）
      if (f < 2) v = vec3(g * d.z, d.y, g * d.x); else if (f < 4) v = vec3(g * d.x, d.z, g * d.y); else v = vec3(-g * d.x, d.y, g * d.z);
      float m1 = v.z + h; vec2 least = max(abs(v.xy) - h, 0.0); float m0 = max(v.z - h, max(least.x, least.y));
      if (m1 < 0.0 || m1 < m0) continue; // この面には写らない
      if (m0 < 0.3) { any_ = true; all_ = false; break; } // 灯りのすぐそば
      vec2 a = v.xy - h, b = v.xy + h;
      vec2 lo = clamp(min(a / m0, a / m1), -1.0, 1.0), hi = clamp(max(b / m0, b / m1), -1.0, 1.0);
      int face = f + (s & 1) * 6; vec2 r = span(uFine, FINE, face, lo - thin, hi + thin);
      if (r.x < m1 * 1.002) all_ = false; // 霧は、どの灯りの影も細くぼかす
      if (own) r = span(uCoarse, COARSE, face, lo - 0.17 - uTexel, hi + 0.17 + uTexel);
      if (r.y > m0 * lean - (0.02 + m0 * uTexel * 1.2)) any_ = true;
    }
    if (any_) { some |= 1u << uint(s); if (all_) full |= 1u << uint(s); }
  }
  oC = uvec4(some, full, 0u, 1u);
}
`;

/** 影の絵 block（1 面 size 画素、横に cols 枚・縦に rows 枚、視野 pad）から、表を作る。step = 升の大きさ（m） */
export function bakeReach(renderer: THREE.WebGLRenderer, block: THREE.Texture, o: { size: number; cols: number; rows: number; pad: number; step: number; lamps: [number, number, number][] }, uniforms: Record<'uReach' | 'uReachN', THREE.IUniform>) {
  const FINE = 256, COARSE = 64, n = SPAN.map((s) => Math.ceil(s / o.step)), near = { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false, generateMipmaps: false } as const;
  const range = (t: number) => new THREE.WebGLRenderTarget(t * o.cols, t * o.rows, { ...near, format: THREE.RGFormat, type: THREE.HalfFloatType });
  const fine = range(FINE), coarse = range(COARSE), table = new THREE.WebGL3DRenderTarget(n[0], n[1], n[2], { ...near, format: THREE.RGIntegerFormat, type: THREE.UnsignedIntType, internalFormat: 'RG32UI' });
  const make = (fragmentShader: string, uniforms: Record<string, THREE.IUniform>) => new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: vert, fragmentShader, defines: { FINE, COARSE }, uniforms, depthTest: false, depthWrite: false, blending: THREE.NoBlending });
  const first = make(shrink, { uBlock: { value: block }, uTile: { value: 0 }, uSize: { value: o.size } });
  const second = make(judge(o.pad, o.cols), { uFine: { value: fine.texture }, uCoarse: { value: coarse.texture }, uLamp: { value: o.lamps.map((p) => new THREE.Vector3(...p)) }, uLayer: { value: 0 }, uStep: { value: o.step }, uTexel: { value: (2 * o.pad) / o.size } });
  const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
  const quad = new THREE.Mesh(geo, first), scene = new THREE.Scene(), eye = new THREE.Camera(), old = renderer.getRenderTarget(), auto = renderer.autoClear;
  quad.frustumCulled = false; scene.add(quad); renderer.autoClear = false;
  for (const [rt, t] of [[fine, FINE], [coarse, COARSE]] as const) { first.uniforms.uTile.value = t; renderer.setRenderTarget(rt); renderer.render(scene, eye); }
  quad.material = second;
  for (let z = 0; z < n[2]; z++) { second.uniforms.uLayer.value = z; renderer.setRenderTarget(table, z); renderer.render(scene, eye); }
  renderer.setRenderTarget(old); renderer.autoClear = auto;
  for (const x of [first, second, geo, fine, coarse]) x.dispose();
  uniforms.uReach.value = table.texture; uniforms.uReachN.value.set(n[0], n[1], n[2], 1 / o.step);
}
