import * as THREE from 'three';
import { P, D, H, SHAFT_A } from './layout';
import { papersFall } from './climate';

// 換気孔を降り続ける紙。どこか上の階から落ちてきて、下の階の闇へ消えていく。

const COUNT = 84, SPAN = 32;

export class FallingPapers {
  readonly mesh: THREE.InstancedMesh;
  private uni = {
    uTime: { value: 0 }, uCenter: { value: new THREE.Vector3() }, uTint: { value: new THREE.Color(1, 0.74, 0.46) },
    uLevel: { value: 1 }, uExposure: { value: 1 }, uFog: { value: 0.036 },
  };

  constructor() {
    const g = new THREE.PlaneGeometry(0.19, 0.27, 3, 4);
    const seeds = new Float32Array(COUNT * 4);
    for (let i = 0; i < seeds.length; i++) seeds[i] = Math.random();
    g.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 4));
    const mat = new THREE.ShaderMaterial({
      side: THREE.DoubleSide,
      uniforms: this.uni,
      vertexShader: /* glsl */ `
        attribute vec4 aSeed;
        uniform float uTime; uniform vec3 uCenter;
        varying vec3 vP; varying vec3 vN; varying vec2 vUv; varying float vFade;
        mat3 rx(float a) { float c = cos(a), s = sin(a); return mat3(1.0, 0.0, 0.0, 0.0, c, s, 0.0, -s, c); }
        mat3 ry(float a) { float c = cos(a), s = sin(a); return mat3(c, 0.0, -s, 0.0, 1.0, 0.0, s, 0.0, c); }
        mat3 rz(float a) { float c = cos(a), s = sin(a); return mat3(c, s, 0.0, -s, c, 0.0, 0.0, 0.0, 1.0); }
        void main() {
          float t = uTime * (0.55 + 0.35 * aSeed.y);
          float fall = mod(aSeed.x * ${SPAN.toFixed(1)} - t, ${SPAN.toFixed(1)});
          float sway = t * (1.1 + aSeed.z) + aSeed.w * 40.0;
          // 左右に揺れながら、揺れに合わせて傾く
          vec3 p = position;
          p.z += 0.03 * sin(uv.y * 3.1 + sway) * (uv.y - 0.5);
          mat3 m = ry(aSeed.w * 6.283 + t * 0.35) * rx(1.5708 + 0.55 * sin(sway)) * rz(0.4 * cos(sway * 0.7));
          float a = aSeed.z * 6.283 + t * 0.12, r = ${(SHAFT_A * 0.62).toFixed(3)} * sqrt(aSeed.w);
          vec3 w = uCenter + vec3(cos(a) * r + 0.16 * sin(sway), fall - ${(SPAN / 2).toFixed(1)} + 0.05 * cos(sway * 2.0), sin(a) * r + 0.16 * cos(sway * 0.8)) + m * p;
          vP = w - vec3(uCenter.x, 0.0, uCenter.z); vN = m * vec3(0.0, 0.0, 1.0); vUv = uv;
          vFade = smoothstep(0.0, 4.0, fall) * smoothstep(${SPAN.toFixed(1)}, ${(SPAN - 4).toFixed(1)}, fall);
          gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uTint; uniform float uLevel, uExposure, uFog;
        varying vec3 vP; varying vec3 vN; varying vec2 vUv; varying float vFade;
        void main() {
          // 各階のランプは換気孔から見て斜め上。階の中ほどで明るく、スラブの陰で暗い
          float y = mod(vP.y, ${H.toFixed(2)});
          float lit = smoothstep(0.0, 0.7, y) * smoothstep(2.9, 2.2, y);
          float ink = step(0.35, fract(vUv.y * 40.0)) * step(0.1, vUv.x) * step(vUv.x, 0.9) * step(0.08, vUv.y) * step(vUv.y, 0.92);
          vec3 c = vec3(0.50, 0.44, 0.33) * (1.0 - 0.18 * ink);
          vec3 n = normalize(vN);
          c *= uTint * uLevel * (0.02 + lit * (0.10 + 0.13 * abs(n.x * 0.35 + n.z * 0.9)));
          c *= exp(-abs(vP.y - cameraPosition.y) * uFog * 1.6) * vFade;
          gl_FragColor = vec4(c * uExposure, 1.0);
        }`,
    });
    this.mesh = new THREE.InstancedMesh(g, mat, COUNT);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
  }

  /** 基準の室が変わったとき: いちばん近い「紙の降る換気孔」を探す */
  rebase(q: number, r: number, z: number) {
    let best = 99;
    this.mesh.visible = false;
    for (let dr = -3; dr <= 3; dr++) for (let dq = -1; dq <= 1; dq++) {
      const d = Math.abs(dr) + Math.abs(dq) * 2;
      if (d >= best || !papersFall(q + dq, r + dr, z)) continue;
      best = d;
      this.mesh.visible = true;
      this.uni.uCenter.value.set(dr * P, 0, dq * D);
    }
  }
  update(time: number, tint: THREE.Color, level: number, exposure: number, fog: number) {
    this.uni.uTime.value = time;
    this.uni.uTint.value.copy(tint);
    this.uni.uLevel.value = level; this.uni.uExposure.value = exposure; this.uni.uFog.value = fog;
  }
  /** いちばん近い紙の換気孔までの水平距離（なければ Infinity） */
  distance(x: number, z: number) { return this.mesh.visible ? Math.hypot(this.uni.uCenter.value.x - x, this.uni.uCenter.value.z - z) : Infinity; }
}
