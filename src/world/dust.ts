import * as THREE from 'three';
import { P, D, H, lampPositions } from './layout';

// 光の中を漂う埃。カメラのまわりの箱に巡回配置し、近くのランプほど明るく光る。
// 量・落ちる速さ・横へ流れる速さは、区域や室の空気（anomaly/air.ts の dust, fall, drift）で変わる。

/** もとの量と、増やせる上限（倍率） */
const BASE = 2200, MOST = 3.2;
const BOX = 9;
/** 埃の量と動きを変える。動いた距離はここで足し合わせるので、速さが変わっても飛ばない */
export function moveDust(p: THREE.Points, dt: number, o: { dust: number; fall: number; drift: number }) {
  const u = (p.material as THREE.ShaderMaterial).uniforms, m = u.uMove.value as THREE.Vector3;
  m.y = (m.y - 0.011 * o.fall * dt) % BOX;
  m.x = (m.x + 0.35 * o.drift * dt) % BOX;
  p.geometry.setDrawRange(0, Math.round(BASE * Math.min(MOST, Math.max(0, o.dust))));
}
export function createDust(count = BASE * MOST) {
  const g = new THREE.BufferGeometry();
  const pos = new Float32Array(count * 3), seed = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    pos[i * 3] = Math.random(); pos[i * 3 + 1] = Math.random(); pos[i * 3 + 2] = Math.random();
    seed[i] = Math.random();
  }
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
  const L = lampPositions().map((p) => new THREE.Vector3(...p));
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 }, uCam: { value: new THREE.Vector3() }, uBox: { value: BOX }, uMove: { value: new THREE.Vector3() },
      uLamp: { value: L }, uColor: { value: new THREE.Color(1.0, 0.76, 0.5) }, uScale: { value: 1 }, uFloor: { value: 0 },
      uLevel: { value: 1 }, // いまの室の灯りの明るさ × 目の慣れ
    },
    vertexShader: /* glsl */ `
      attribute float aSeed;
      uniform float uTime; uniform vec3 uCam, uMove; uniform float uBox; uniform vec3 uLamp[2]; uniform float uScale, uFloor;
      varying float vB;
      void main() {
        // 速さは 1 倍か 2 倍（箱の大きさで割った余りだけを渡しているので、整数倍でないとつながらない）
        vec3 drift = vec3(sin(uTime * 0.05 + aSeed * 40.0) * 0.3, 0.0, cos(uTime * 0.04 + aSeed * 17.0) * 0.3) + uMove * (1.0 + floor(aSeed * 2.0));
        vec3 p = position * uBox + drift;
        p.y -= mod(uFloor * ${H.toFixed(4)}, uBox); // 基準の階が変わっても、埃は図書館の中の同じ所にある
        p = mod(p - uCam + uBox * 0.5, uBox) - uBox * 0.5 + uCam;
        // セル局所へ（構造は周期的）
        vec3 l = vec3(mod(p.x + ${(P / 2).toFixed(4)}, ${P.toFixed(4)}) - ${(P / 2).toFixed(4)},
                      mod(p.y, ${H.toFixed(4)}),
                      mod(p.z + ${(D / 2).toFixed(4)}, ${D.toFixed(4)}) - ${(D / 2).toFixed(4)});
        float d0 = distance(l, uLamp[0]), d1 = distance(l, uLamp[1]);
        // 逆光の埃ほどよく光る（灯りへ向かって見るとき）
        vec3 eye = normalize(p - uCam);
        float b = 0.22 / (d0 * d0 + 0.10) * (0.35 + 1.3 * pow(max(dot(eye, normalize(uLamp[0] - l)), 0.0), 6.0))
                + 0.22 / (d1 * d1 + 0.10) * (0.35 + 1.3 * pow(max(dot(eye, normalize(uLamp[1] - l)), 0.0), 6.0));
        float twinkle = 0.6 + 0.4 * sin(uTime * (0.6 + aSeed) + aSeed * 90.0);
        vec4 mv = viewMatrix * vec4(p, 1.0);
        float fade = smoothstep(uBox * 0.5, uBox * 0.3, length(p - uCam));
        vB = b * twinkle * fade * smoothstep(0.25, 0.7, -mv.z);
        gl_Position = projectionMatrix * mv;
        // 目のすぐ前の粒は、焦点が外れて大きく淡い
        float px = (0.35 + 1.1 * aSeed * aSeed * aSeed) * uScale * 4.0 / -mv.z, blur = uScale * 5.0 * max(1.0 / max(-mv.z, 0.2) - 0.8, 0.0);
        gl_PointSize = max(sqrt(px * px + blur * blur), 1.5);
        vB *= min(px * px / (gl_PointSize * gl_PointSize), 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor; uniform float uLevel; varying float vB;
      void main() {
        vec2 c = gl_PointCoord - 0.5;
        float a = smoothstep(0.5, 0.0, length(c));
        gl_FragColor = vec4(uColor * a * vB * 2.2 * uLevel, 1.0);
      }`,
  });
  const pts = new THREE.Points(g, mat);
  pts.frustumCulled = false;
  return pts;
}
