import * as THREE from 'three';
import {
  EffectComposer, RenderPass, EffectPass, BloomEffect, ToneMappingEffect, ToneMappingMode,
  SMAAEffect, VignetteEffect, NoiseEffect, ChromaticAberrationEffect, BlendFunction,
} from 'postprocessing';
import { N8AOPostPass } from 'n8ao';

export type Quality = 'low' | 'medium' | 'high' | 'ultra';

export interface FxToggles { grain: boolean; vignette: boolean; chroma: boolean }

export class Post {
  composer: EffectComposer;
  private ao: any;
  private bloom: BloomEffect;
  private fxPass: EffectPass;
  private aaPass: EffectPass;
  private extraPass: EffectPass | null = null;
  quality: Quality = 'medium';
  fx: FxToggles = { grain: false, vignette: false, chroma: false };

  constructor(private renderer: THREE.WebGLRenderer, private scene: THREE.Scene, private camera: THREE.PerspectiveCamera) {
    this.composer = new EffectComposer(renderer, { frameBufferType: THREE.HalfFloatType });
    this.composer.addPass(new RenderPass(scene, camera));
    this.ao = new N8AOPostPass(scene, camera, innerWidth, innerHeight);
    Object.assign(this.ao.configuration, {
      aoRadius: 0.6, distanceFalloff: 0.6, intensity: 2.2, gammaCorrection: false,
      aoSamples: 12, denoiseSamples: 6, denoiseRadius: 8, halfRes: true, color: new THREE.Color(0, 0, 0),
    });
    this.composer.addPass(this.ao);
    this.bloom = new BloomEffect({ intensity: 0.55, luminanceThreshold: 0.9, luminanceSmoothing: 0.25, mipmapBlur: true, radius: 0.7 });
    const tone = new ToneMappingEffect({ mode: ToneMappingMode.ACES_FILMIC });
    this.fxPass = new EffectPass(camera, this.bloom, tone);
    this.composer.addPass(this.fxPass);
    this.aaPass = new EffectPass(camera, new SMAAEffect());
    this.composer.addPass(this.aaPass);
    this.setQuality('medium');
  }

  setFx(fx: Partial<FxToggles>) {
    Object.assign(this.fx, fx);
    if (this.extraPass) { this.composer.removePass(this.extraPass); this.extraPass.dispose(); this.extraPass = null; }
    const effects = [];
    if (this.fx.chroma) effects.push(new ChromaticAberrationEffect({ offset: new THREE.Vector2(0.0008, 0.0006), radialModulation: true, modulationOffset: 0.3 }));
    if (this.fx.vignette) effects.push(new VignetteEffect({ darkness: 0.55, offset: 0.3 }));
    if (this.fx.grain) { const n = new NoiseEffect({ blendFunction: BlendFunction.OVERLAY }); n.blendMode.opacity.value = 0.18; effects.push(n); }
    if (effects.length) {
      this.extraPass = new EffectPass(this.camera, ...effects);
      this.composer.addPass(this.extraPass);
    }
  }

  setQuality(q: Quality) {
    this.quality = q;
    const dpr = Math.min(devicePixelRatio, 2);
    const pr = q === 'low' ? 0.7 : q === 'medium' ? Math.min(dpr, 1) : q === 'high' ? Math.min(dpr, 1.5) : dpr;
    this.renderer.setPixelRatio(pr);
    this.ao.enabled = q === 'high' || q === 'ultra';
    this.ao.configuration.halfRes = q !== 'ultra';
    this.ao.configuration.aoSamples = q === 'ultra' ? 16 : 10;
    this.resize();
  }

  resize() {
    this.renderer.setSize(innerWidth, innerHeight, false);
    this.composer.setSize(innerWidth, innerHeight, false);
  }

  render(dt: number) { this.composer.render(dt); }
}
