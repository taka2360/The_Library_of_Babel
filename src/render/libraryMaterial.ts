import * as THREE from 'three';
import { ALPHABET, lampPositions } from '../world/layout';
import type { LampField } from '../world/lamps';
import { M } from '../world/geo';
import type { Signposts } from './plate';
import { createToolingTexture, type MaterialMaps } from './textures';
import type { LampShadows } from './shadow';
import type { FloorMirror } from './mirror';
import type { PropShadows } from './propShadow';
import { book } from './library/book.glsl';
import { common } from './library/common.glsl';
import { floor } from './library/floor.glsl';
import { light } from './library/light.glsl';
import { main } from './library/main.glsl';
import { reflect } from './library/reflect.glsl';
import { surf, surface } from './library/surface.glsl';
import { vert } from './library/vert.glsl';
import { visibility } from './library/visibility.glsl';

// 館内の材質。シェーダーは library/ の断片を、下の順につないで作る。

export const MAX_SCATTER = 24;

// 材質の組（PART）。水と鏡の計算は、使わない面でもシェーダーにあるだけで全体を 2 割ほど遅くするので、
// 必要な面だけに持たせる。面の振り分けは streaming.ts の splitParts
// 同じ理由で、異変のない室（ほとんどの室）は、模様・塗り・積もるもの・ランプでない光を省いた版（PLAIN）で描く。
//   0: 木・漆喰・石・布など  1: 床（水の反射と、積もるもの）  2: 鏡・銘板・扉の下の光・炎  3: 金属（まわりの映り込み）  4: 本
export const PARTS = 5;
export const partOf = (mat: number) => mat === M.FLOOR ? 1 : mat === M.MIRROR || mat === M.PLATE || mat === M.GLOW || mat === M.FLAME ? 2 : mat === M.BRASS || mat === M.METAL ? 3 : mat === M.BOOK || mat === M.BOOKWALL ? 4 : 0;

const frag = `${common}${visibility}${surf}${book}${floor}${surface}${light}${reflect}${main}`;

/** 値ノイズの格子点の乱数（64³、周期的に繰り返す） */
export function createNoiseTexture() {
  const N = 64;
  const data = new Uint8Array(N * N * N);
  let x = 0x9e3779b9;
  for (let i = 0; i < data.length; i++) {
    // xorshift32
    x ^= x << 13; x ^= x >>> 17; x ^= x << 5;
    data[i] = (x >>> 0) & 255;
  }
  const t = new THREE.Data3DTexture(data, N, N, N);
  t.format = THREE.RedFormat;
  t.type = THREE.UnsignedByteType;
  t.minFilter = THREE.LinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping;
  t.unpackAlignment = 1;
  t.generateMipmaps = false;
  t.needsUpdate = true;
  return t;
}

/**
 * 深度だけを書く前処理パス用。頂点シェーダーは本描画と同じもの（invariant）。
 * 先に全体の深度を埋めておくと、重いフラグメントシェーダーは見えている面の画素で 1 回ずつしか走らない。
 */
export function createDepthPrepassMaterial(shared: Record<string, THREE.IUniform>) {
  // 頂点を動かす値（時刻と室の表）は、本描画と同じものを渡す
  const { uTime, uIdx, uLights, uCells, uProps } = shared;
  return new THREE.ShaderMaterial({
    vertexShader: vert,
    fragmentShader: /* glsl */ `void main() { gl_FragColor = vec4(0.0); }`,
    side: THREE.FrontSide,
    colorWrite: false,
    uniforms: { uTime, uIdx, uLights, uCells, uProps },
  });
}

/** 霧と散乱の基準値。区域の空気（霞）に応じて main がここから増減させる */
export const FOG = { density: 0.017, scatter: 0.004, desat: 0.35, color: [0.006, 0.0048, 0.0036] as const };

/** 材質: 前半 = 組（PART）ごと、後半 = 同じ組の、異変のない室用（PLAIN）。uniform は共有なので、どれかひとつを変えればよい */
export function createLibraryMaterials(field: LampField, props: THREE.Texture, noise: THREE.Data3DTexture, maps: MaterialMaps, signposts: Signposts, shadows: LampShadows, floorMirror: FloorMirror, propShadows: PropShadows) {
  const lamps = lampPositions().map((p) => new THREE.Vector3(...p));
  const vecs = () => Array.from({ length: MAX_SCATTER }, () => new THREE.Vector3());
  const uniforms = {
    ...shadows.uniforms,
    ...floorMirror.uniforms,
    ...propShadows.uniforms,
    uGI: { value: null as THREE.Data3DTexture | null },
    uGIPower: { value: 1 },
    uGIGain: { value: 0.95 },
    uNoise: { value: noise },
    uLamp: { value: lamps },
    uIdx: { value: field.index },
    uLights: { value: field.lights },
    uCells: { value: field.cells },
    uProps: { value: props },
    uExposure: { value: 1 },
    uBase: { value: new THREE.Vector3() },
    uPlates: { value: signposts.texture },
    uBump: { value: maps.bump },
    uTone: { value: maps.tone },
    uTool: { value: createToolingTexture(ALPHABET.slice(0, 22)) },
    uDetail: { value: 1 },
    uLampPower: { value: 1.25 },
    uLampEmissive: { value: 2.2 },
    uFogColor: { value: new THREE.Color(...FOG.color) },
    uFogDensity: { value: FOG.density },
    uDesat: { value: FOG.desat },
    uScatterPos: { value: vecs() },
    uScatterCol: { value: vecs() },
    uScatterCount: { value: 0 },
    uScatter: { value: FOG.scatter },
    uTint: { value: new THREE.Vector3(1, 1, 1) },
    uHalo: { value: 1.25 },
    uAmbient: { value: 0.009 },
    uTime: { value: 0 },
    uHoverOff: { value: new THREE.Vector3() },
    uHoverId: { value: -1 },
  };
  const make = (part: number, plain = false) => new THREE.ShaderMaterial({
    vertexShader: vert,
    fragmentShader: frag,
    defines: plain ? { PART: part, PLAIN: 1 } : { PART: part },
    // 片面だけ描く。全室が閉じた形なので裏面は見えない（裏面と表面が同じ平面で重なる z-fighting もなくなる）
    side: THREE.FrontSide,
    // 前処理パスで書いた深度と等しい画素だけを塗る
    depthWrite: false,
    depthFunc: THREE.LessEqualDepth,
    uniforms,
  });
  const mirror = make(2); // 鏡や銘板は画素が少ないので、分けない
  const all = (plain: boolean) => Array.from({ length: PARTS }, (_, i) => (i === 2 ? mirror : make(i, plain)));
  return [...all(false), ...all(true)];
}
