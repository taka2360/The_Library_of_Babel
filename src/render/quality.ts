import * as THREE from 'three';
import type { Quality } from './post';

// 画質の自動判定。
// 1) GPU 名からおおよその初期値を決める
// 2) 歩き始めてから数秒ずつ平均フレーム時間を測り、遅ければ 1 段ずつ下げる（最大 2 段）

export function gpuName(renderer: THREE.WebGLRenderer): string {
  const gl = renderer.getContext();
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  return String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
}

export function initialQuality(name: string): Quality {
  const n = name.toLowerCase();
  if (/swiftshader|llvmpipe|software|basic render/.test(n)) return 'low';
  if (/rtx\s*(30[6-9]0|40[6-9]0|50\d0)|rx\s*(6[7-9]|7[7-9])\d\d|apple m[2-9] (pro|max|ultra)/.test(n)) return 'high';
  if (/rtx|gtx\s*16|rx\s*[5-7]\d\d\d|radeon pro|apple m\d|arc a7/.test(n)) return 'medium';
  if (/intel|uhd|iris|mali|adreno|powervr/.test(n)) return 'low';
  return 'medium';
}

const ORDER: Quality[] = ['low', 'medium', 'high', 'ultra'];

export class AutoQuality {
  enabled = true;
  private acc = 0;
  private n = 0;
  private warm = 2.5; // 開始直後とシーン切り替え直後は測らない
  private downs = 0;

  constructor(private apply: (q: Quality) => void, public current: Quality) {}

  reset() { this.acc = 0; this.n = 0; this.warm = 2.5; }

  /** 歩いているあいだだけ呼ぶ */
  sample(dt: number) {
    if (!this.enabled || this.downs >= 2) return;
    if (this.warm > 0) { this.warm -= dt; return; }
    this.acc += dt; this.n++;
    if (this.acc < 4) return;
    const fps = this.n / this.acc;
    this.acc = 0; this.n = 0;
    const i = ORDER.indexOf(this.current);
    if (fps < 45 && i > 0) {
      this.current = ORDER[i - 1];
      this.downs++;
      this.apply(this.current);
      this.warm = 2;
      console.info(`[babel] 画質を自動で下げました: ${this.current}（${fps.toFixed(0)} fps）`);
    }
  }
}
