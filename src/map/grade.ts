import * as THREE from 'three';
import { Effect, EffectAttribute } from 'postprocessing';

// マップの仕上げ: 放射状の色収差・周辺減光・フィルムの粒子・黒の持ち上げ。
// 色収差は第Ⅵ・Ⅶ層（幾何学が崩れていくところ）で強くなる。

const frag = /* glsl */ `
uniform float uChroma; uniform float uGrain; uniform float uVig; uniform float uSeed; uniform vec3 uLift;
float hash(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
  vec2 c = uv - 0.5;
  c.x *= aspect;
  float r2 = dot(c, c);
  vec2 off = (uv - 0.5) * uChroma * (0.3 + r2 * 2.5);
  vec3 col = vec3(texture2D(inputBuffer, uv - off).r, inputColor.g, texture2D(inputBuffer, uv + off).b);
  float v = smoothstep(1.05, 0.2, sqrt(r2));
  col *= mix(1.0, v, uVig);
  col = col + uLift * (1.0 - col);
  float g = hash(uv * resolution + uSeed * 173.0) - 0.5;
  // 線形の値にそのまま足すと、暗い部分だけがひどくざらつく。見た目の明るさに直してから足す
  vec3 pc = pow(max(col, 0.0), vec3(1.0 / 2.2));
  pc += g * uGrain * (0.5 + 0.5 * (1.0 - dot(pc, vec3(0.3333))));
  outputColor = vec4(pow(max(pc, 0.0), vec3(2.2)), inputColor.a);
}`;

export class GradeEffect extends Effect {
  constructor() {
    super('GradeEffect', frag, {
      attributes: EffectAttribute.CONVOLUTION,
      uniforms: new Map<string, THREE.Uniform>([
        ['uChroma', new THREE.Uniform(0.0015)], ['uGrain', new THREE.Uniform(0.035)], ['uVig', new THREE.Uniform(0.55)],
        ['uSeed', new THREE.Uniform(0)], ['uLift', new THREE.Uniform(new THREE.Vector3(0.004, 0.0035, 0.003))],
      ]),
    });
  }
  set(chroma: number, grain: number, vig: number, seed: number) {
    this.uniforms.get('uChroma')!.value = chroma;
    this.uniforms.get('uGrain')!.value = grain;
    this.uniforms.get('uVig')!.value = vig;
    this.uniforms.get('uSeed')!.value = seed;
  }
}
