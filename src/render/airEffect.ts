import * as THREE from 'three';
import { Effect, EffectAttribute } from 'postprocessing';
import type { Volume } from '../world/anomaly/state';

// 霧・煙・光の柱・暗がり（state.ts の Volume）と、画面全体の彩度。
// どれも楕円体なので、視線が通る長さは式で求まる。奥行きを読んで 1 回で重ねるので、いくつ重なっても描き直しは要らない。

export const MAX_VOLUMES = 8;

const frag = /* glsl */ `
uniform highp sampler3D uNoise;
uniform mat3 uCam;       // カメラの向き
uniform vec3 uEye;
uniform vec2 uTan;       // 画角（tan の半分）
uniform float uSat, uT, uExp;
uniform int uCount;
uniform vec4 uA[${MAX_VOLUMES}]; // 中心, 濃さ
uniform vec4 uB[${MAX_VOLUMES}]; // 1 / 半径, むら
uniform vec4 uC[${MAX_VOLUMES}]; // 色, 流れ
uniform vec2 uY[${MAX_VOLUMES}]; // 高さの範囲（床と天井の外へは出ない）
float cloud(vec3 p) { vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return textureLod(uNoise, (i + f + 0.5) / 64.0, 0.0).r; }
void mainImage(const in vec4 inputColor, const in vec2 uv, const in float depth, out vec4 outputColor) {
  vec3 col = inputColor.rgb;
  if (uCount > 0) {
    vec3 dir = uCam * vec3((uv * 2.0 - 1.0) * uTan, -1.0);
    float far = -getViewZ(depth), len = length(dir);
    for (int i = 0; i < ${MAX_VOLUMES}; i++) {
      if (i >= uCount) break;
      vec3 o = (uEye - uA[i].xyz) * uB[i].xyz, d = dir * uB[i].xyz;
      float a = dot(d, d), b = dot(o, d), c = dot(o, o) - 1.0, q = b * b - a * c;
      if (q <= 0.0) continue;
      q = sqrt(q);
      float t0 = max((-b - q) / a, 0.0), t1 = min((-b + q) / a, far);
      float dy = abs(dir.y) < 1e-4 ? 1e-4 : dir.y, ya = (uY[i].x - uEye.y) / dy, yb = (uY[i].y - uEye.y) / dy;
      t0 = max(t0, min(ya, yb)); t1 = min(t1, max(ya, yb));
      if (t1 <= t0) continue;
      // 中心で 1、縁へなめらかに 0 になる濃さ (1 - r²)² を、視線に沿って足し合わせる
      float h = (q * q) / a, s0 = t0 + b / a, s1 = t1 + b / a;
      vec2 s = vec2(s0, s1), s3 = s * s * s, w = h * h * s - 2.0 * h * a * s3 / 3.0 + a * a * s3 * s * s / 5.0;
      float sum = 1.3 * max(w.y - w.x, 0.0);
      float k = 1.0;
      if (uB[i].w > 0.01) {
        float n = 0.0, flow = uC[i].w * uT;
        for (int j = 0; j < 3; j++) {
          vec3 p = uEye + dir * mix(t0, t1, (float(j) + 0.5) / 3.0);
          n += cloud(p * vec3(0.9, 1.6, 0.9) + vec3(flow, -flow * 0.25, flow * 0.6)) * 0.65 + cloud(p * vec3(2.3, 3.6, 2.3) - vec3(flow * 1.3, 0.0, flow)) * 0.35;
        }
        k = mix(1.0, smoothstep(0.22, 0.78, n / 3.0) * 2.0, uB[i].w);
      }
      float tr = exp(-uA[i].w * sum * len * k);
      col = col * tr + uC[i].rgb * uExp * (1.0 - tr);
    }
  }
  float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
  outputColor = vec4(max(mix(vec3(l), col, uSat), 0.0), inputColor.a);
}
`;

/** 描く塊 1 つ: 位置は基準の室からの座標、lit = そこに届いている灯りの色 */
export interface Placed { v: Volume; x: number; y: number; z: number; lit: THREE.Vector3; y0: number; y1: number }

export class AirEffect extends Effect {
  constructor(noise: THREE.Data3DTexture) {
    const vec4s = () => Array.from({ length: MAX_VOLUMES }, () => new THREE.Vector4());
    super('AirEffect', frag, {
      attributes: EffectAttribute.DEPTH,
      uniforms: new Map<string, THREE.Uniform>([
        ['uNoise', new THREE.Uniform(noise)], ['uCam', new THREE.Uniform(new THREE.Matrix3())], ['uEye', new THREE.Uniform(new THREE.Vector3())], ['uTan', new THREE.Uniform(new THREE.Vector2())],
        ['uSat', new THREE.Uniform(1)], ['uT', new THREE.Uniform(0)], ['uExp', new THREE.Uniform(1)], ['uCount', new THREE.Uniform(0)],
        ['uA', new THREE.Uniform(vec4s())], ['uB', new THREE.Uniform(vec4s())], ['uC', new THREE.Uniform(vec4s())],
        ['uY', new THREE.Uniform(Array.from({ length: MAX_VOLUMES }, () => new THREE.Vector2()))],
      ]),
    });
  }

  set(camera: THREE.PerspectiveCamera, list: Placed[], o: { time: number; exposure: number; sat: number }) {
    const u = (n: string) => this.uniforms.get(n)!.value;
    u('uCam').setFromMatrix4(camera.matrixWorld);
    u('uEye').copy(camera.position);
    const t = Math.tan((camera.fov * Math.PI) / 360);
    u('uTan').set(t * camera.aspect, t);
    this.uniforms.get('uSat')!.value = o.sat; this.uniforms.get('uT')!.value = o.time; this.uniforms.get('uExp')!.value = o.exposure;
    // 数が多すぎるときは近いものを残し、奥から順に重ねる
    const e = camera.position, d = (p: Placed) => Math.max(0, Math.hypot(p.x - e.x, p.z - e.z) - Math.max(p.v.rx, p.v.rz)) + 1e-3 * Math.hypot(p.x - e.x, p.z - e.z);
    const near = list.length > MAX_VOLUMES ? [...list].sort((a, b) => d(a) - d(b)).slice(0, MAX_VOLUMES) : [...list];
    near.sort((a, b) => Math.hypot(b.x - e.x, b.y - e.y, b.z - e.z) - Math.hypot(a.x - e.x, a.y - e.y, a.z - e.z));
    near.forEach((p, i) => {
      const { v, lit } = p, g = v.emit;
      u('uA')[i].set(p.x, p.y, p.z, v.density);
      u('uB')[i].set(1 / v.rx, 1 / v.ry, 1 / v.rz, v.rough ?? 0);
      u('uC')[i].set(v.rgb[0] * lit.x + (g?.[0] ?? 0), v.rgb[1] * lit.y + (g?.[1] ?? 0), v.rgb[2] * lit.z + (g?.[2] ?? 0), v.flow ?? 0);
      u('uY')[i].set(p.y0, p.y1);
    });
    this.uniforms.get('uCount')!.value = near.length;
  }
}
