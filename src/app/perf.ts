import { t } from '../i18n';
import type { WebGLRenderer } from 'three';
import type { Player } from '../player/controls';

/** F3 の計測 */
export class Perf {
  private el = document.getElementById('perf') as HTMLElement;
  private on = false;
  private acc = 0; private n = 0; private fps = 0;

  constructor(private renderer: WebGLRenderer, private gpu: string, private player: Player) {}

  toggle() { this.on = !this.on; this.el.style.display = this.on ? 'block' : 'none'; }

  /** 描いたあとに呼ぶ */
  update(dt: number, quality: string) {
    this.acc += dt; this.n++;
    if (this.acc > 0.5) { this.fps = this.n / this.acc; this.acc = 0; this.n = 0; }
    if (!this.on) return;
    const i = this.renderer.info.render, { fps, player } = this;
    this.el.textContent = `${fps.toFixed(0)} fps  ${(1000 / Math.max(fps, 1)).toFixed(1)} ms\ncalls ${i.calls}  tris ${(i.triangles / 1e6).toFixed(2)}M\nquality ${quality}  ${t("perf.switch")}\ngpu ${this.gpu.slice(0, 48)}\npos ${player.pos.x.toFixed(2)} ${player.pos.y.toFixed(2)} ${player.pos.z.toFixed(2)} stair=${player.onStair}`;
  }
}
