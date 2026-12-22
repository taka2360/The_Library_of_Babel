import type { PerspectiveCamera } from 'three';

/** 題の画面のあいだ、視線がゆっくり漂い、マウスにもわずかについてくる。館内に入ると元の向きへ戻る */
export class Sway {
  private x = 0; private y = 0; private tx = 0; private ty = 0; private k = 0;
  private calm = matchMedia('(prefers-reduced-motion: reduce)');

  constructor() {
    addEventListener('pointermove', (e) => { this.tx = e.clientX / innerWidth - 0.5; this.ty = e.clientY / innerHeight - 0.5; });
  }

  apply(camera: PerspectiveCamera, titled: boolean, dt: number, t: number) {
    const on = titled && !this.calm.matches;
    this.k += ((on ? 1 : 0) - this.k) * (1 - Math.exp(-dt * (on ? 0.9 : 5)));
    if (this.k < 1e-4) return;
    const f = 1 - Math.exp(-dt * 1.8);
    this.x += (this.tx - this.x) * f; this.y += (this.ty - this.y) * f;
    camera.rotation.y += this.k * (Math.sin(t * 0.09) * 0.05 - this.x * 0.07);
    camera.rotation.x += this.k * (Math.sin(t * 0.13 + 1) * 0.016 - this.y * 0.04);
  }
}
