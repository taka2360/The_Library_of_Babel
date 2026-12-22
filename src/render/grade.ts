import * as THREE from 'three';
import { Effect } from 'postprocessing';

// 現像。明るい所は色が抜けて白へ溶け、影にはわずかに冷たさが残る、映画のフィルムのような階調にする（AgX を土台に、締まりと彩りを足したもの）。

/** 画面全体の明るさ。すべての画質に効く。小さくするほど暗い（1.35 = ホラーの手前） */
export const BRIGHTNESS = 1.5;

const frag = /* glsl */ `
uniform float uGain, uPunch, uChroma; uniform vec3 uCool, uWarm;
void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
  const mat3 IN = mat3(0.6274, 0.0691, 0.0164, 0.3293, 0.9195, 0.0880, 0.0433, 0.0113, 0.8956), OUT = mat3(1.6605, -0.1246, -0.0182, -0.5876, 1.1329, -0.1006, -0.0728, -0.0083, 1.1187);
  const mat3 INSET = mat3(0.856627153315983, 0.137318972929847, 0.11189821299995, 0.0951212405381588, 0.761241990602591, 0.0767994186031903, 0.0482516061458583, 0.101439036467562, 0.811302368396859);
  const mat3 OUTSET = mat3(1.1271005818144368, -0.1413297634984383, -0.14132976349843826, -0.11060664309660323, 1.157823702216272, -0.11060664309660294, -0.016493938717834573, -0.016493938717834257, 1.2519364065950405);
  vec3 c = max(inputColor.rgb, 0.0) * uGain;
  // 影は冷たく、光は温かく（どちらも、ごくわずかに）
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c *= mix(uCool, uWarm, smoothstep(0.0, 0.35, l / (l + 0.18)));
  c = INSET * (IN * c);
  c = clamp((log2(max(c, 1e-10)) + 12.47393) / 16.500009, 0.0, 1.0);
  vec3 a = c * c, b = a * a;
  c = 15.5 * b * a - 40.14 * b * c + 31.96 * b - 6.868 * a * c + 0.4298 * a + 0.1191 * c - 0.00232;
  c = pow(max(c, 0.0), vec3(uPunch));
  float g = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = max(g + (c - g) * uChroma, 0.0);
  c = OUT * pow(max(OUTSET * c, 0.0), vec3(2.2));
  outputColor = vec4(clamp(c, 0.0, 1.0), inputColor.a);
}
`;

export class GradeEffect extends Effect {
  constructor() {
    super('GradeEffect', frag, {
      uniforms: new Map<string, THREE.Uniform>([
        ['uGain', new THREE.Uniform(BRIGHTNESS)], ['uPunch', new THREE.Uniform(1.46)], ['uChroma', new THREE.Uniform(1.16)],
        ['uCool', new THREE.Uniform(new THREE.Vector3(0.88, 1.0, 1.20))], ['uWarm', new THREE.Uniform(new THREE.Vector3(1.01, 1.0, 1.02))],
      ]),
    });
  }
}
