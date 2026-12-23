import * as THREE from 'three';
import {
  EffectComposer, RenderPass, EffectPass, BloomEffect,
  SMAAEffect, VignetteEffect, NoiseEffect, ChromaticAberrationEffect, BlendFunction,
} from 'postprocessing';
import { N8AOPostPass } from 'n8ao';
import { AirEffect } from './airEffect';
import { FogPass, type Shared } from './fog';
import { BRIGHTNESS, GradeEffect } from './grade';
import { TaaPass } from './taa';
import type { FloorMirror } from './mirror';
import type { PropShadows } from './propShadow';

export type Quality = 'low' | 'medium' | 'high' | 'ultra';

export interface FxToggles { grain: boolean; vignette: boolean; chroma: boolean }

const SMALL = matchMedia('(pointer: coarse)').matches;

export class Post {
  composer: EffectComposer;
  private ao: any;
  private bloom: BloomEffect;
  /** 霧・煙・光の柱と、画面全体の彩度 */ readonly air: AirEffect;
  private fxPass: EffectPass;
  private aaPass: EffectPass;
  private extraPass: EffectPass | null = null;
  /** 空気に散る光と霧 */ readonly fog: FogPass;
  /** 時間方向の平均 */ readonly taa: TaaPass;
  readonly grade = new GradeEffect();
  quality: Quality = 'medium';
  fx: FxToggles = { grain: false, vignette: false, chroma: false };

  constructor(private renderer: THREE.WebGLRenderer, private scene: THREE.Scene, private camera: THREE.PerspectiveCamera, noise: THREE.Data3DTexture, private shared: Shared, readonly mirror: FloorMirror, private propShadows: PropShadows) {
    renderer.info.autoReset = false; // 1 フレームの全部のパスを足した数を見る（F3）
    this.air = new AirEffect(noise);
    this.composer = new EffectComposer(renderer, { frameBufferType: THREE.HalfFloatType });
    this.composer.addPass(new RenderPass(scene, camera));
    this.ao = new N8AOPostPass(scene, camera, innerWidth, innerHeight);
    Object.assign(this.ao.configuration, {
      aoRadius: 0.45, distanceFalloff: 0.5, intensity: 1.9, gammaCorrection: false,
      aoSamples: 12, denoiseSamples: 6, denoiseRadius: 8, halfRes: true, color: new THREE.Color(0, 0, 0),
    });
    this.composer.addPass(this.ao);
    this.fog = new FogPass(camera, shared);
    this.composer.addPass(this.fog);
    this.taa = new TaaPass(camera);
    this.composer.addPass(this.taa);
    this.bloom = new BloomEffect({ intensity: 0.5, luminanceThreshold: 0.55, luminanceSmoothing: 0.5, mipmapBlur: true, radius: 0.78, levels: 8 });
    this.fxPass = new EffectPass(camera, this.air, this.bloom, this.grade);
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
    this.updateScreenPass();
  }

  setQuality(q: Quality) {
    this.quality = q;
    const dpr = Math.min(devicePixelRatio, 2);
    // 小さく細かい画面（スマホ）では、画素の数で決める
    const fit = (px: number) => Math.min(dpr, Math.sqrt(px / (innerWidth * innerHeight)));
    const pr = SMALL ? fit({ low: 5e5, medium: 8e5, high: 1.4e6, ultra: 2.4e6 }[q])
      : q === 'low' ? 0.7 : q === 'medium' ? Math.min(dpr, 1) : q === 'high' ? Math.min(dpr, 1.5) : dpr;
    this.renderer.setPixelRatio(pr);
    // 深度の前処理パスで重い陰影計算が 1 画素 1 回になったので、浮いた分で中画質にも AO を入れる
    this.ao.enabled = q !== 'low';
    this.ao.configuration.halfRes = q !== 'ultra';
    this.ao.configuration.aoSamples = q === 'ultra' ? 16 : q === 'high' ? 10 : 8;
    // 中画質以上は、時間方向の平均で縁も影もなめらかにする。低画質は、1 枚の絵の中だけで縁をならす
    this.taa.enabled = q !== 'low';
    this.aaPass.enabled = q === 'low';
    this.fog.simple = q === 'low';
    this.grade.uniforms.get('uGain')!.value = BRIGHTNESS * (q === 'low' ? 0.94 : 1); // 低画質は隅の陰を足さないぶん、明るく出る
    this.propShadows.resize({ low: 0, medium: 256, high: 448, ultra: 640 }[q]);
    this.mirror.scale = q === 'ultra' ? 1 : q === 'high' ? 0.75 : 0;
    this.mirror.uniforms.uMirrorQ.value.z = q === 'ultra' ? 12 : 8;
    this.fog.u.uSteps.value = q === 'medium' ? 12 : q === 'high' ? 18 : 26;
    // 影: 本数（自室の灯り・よその灯り）と、半影の幅を求めるために遮るものを探す本数
    const k = this.fog.u.uShadowQ.value as THREE.Vector4;
    k.y = { low: 1, medium: 6, high: 12, ultra: 20 }[q]; k.z = { low: 1, medium: 2, high: 4, ultra: 6 }[q]; k.w = { low: 0, medium: 8, high: 16, ultra: 24 }[q];
    this.updateScreenPass();
    this.resize();
  }

  /** 有効な最後のパスだけが画面へ描く（途中のパスを無効にしても画面が黒くならないように） */
  private updateScreenPass() {
    const passes = this.composer.passes;
    let last = -1;
    passes.forEach((p, i) => { if (p.enabled) last = i; });
    passes.forEach((p, i) => {
      p.renderToScreen = i === last;
      // 暗い場面の階調の縞を、画面へ描く最後のパスのごく弱いノイズで散らす
      if (p instanceof EffectPass && p.dithering !== (i === last)) p.dithering = i === last;
    });
  }

  resize() {
    this.renderer.setSize(innerWidth, innerHeight, false);
    this.composer.setSize(innerWidth, innerHeight, false);
  }

  render(dt: number) {
    this.renderer.info.reset();
    const t = this.taa;
    if (!t.enabled) { this.fog.u.uGrain.value = 0; this.reflect(); this.composer.render(dt); return; }
    t.begin();
    this.fog.u.uGrain.value = t.frame % 64;
    this.reflect();
    this.composer.render(dt);
    t.end();
  }

  /** 床に映るものを描く。ぼけて映るので、影の本数と細かな凹凸は省く */
  private reflect() {
    if (!this.mirror.on) return;
    const s = this.composer.inputBuffer, u = this.shared, q = u.uShadowQ.value as THREE.Vector4, y = q.y, z = q.z, w = q.w, d = u.uDetail.value;
    q.y = 3; q.z = 1; q.w = 0; u.uDetail.value = 0;
    this.mirror.render(this.renderer, this.scene, this.camera, s.width, s.height);
    q.y = y; q.z = z; q.w = w; u.uDetail.value = d;
  }

  /** 描き始める前に、シェーダーを用意する。描く先（浮動小数の画面外）を合わせないと、別のシェーダーとして作り直しになる */
  async warmUp(objects: THREE.Object3D[]) {
    const hold = new THREE.Scene(), t = this.renderer.getRenderTarget();
    hold.add(...objects);
    this.renderer.setRenderTarget(this.composer.inputBuffer);
    const done = this.renderer.compileAsync(hold, this.camera);
    this.renderer.setRenderTarget(t);
    // 裏の画面では進みが遅いことがあるので、待つのは長くても 20 秒まで
    await Promise.race([done, new Promise((r) => setTimeout(r, 20000))]);
  }
}
