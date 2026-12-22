import type { Player } from '../player/controls';
import type { AutoQuality } from '../render/quality';
import type { Hud } from '../ui/hud';
import type { TitleUI } from '../ui/title';
import type { TouchControls } from '../ui/touch';

// いま何をしているか（歩く・読む・立体図・探す・別の室へ）と、館内へ戻る／止まるの切り替え。
//
// 本や立体図を閉じた直後は、ブラウザがマウスの固定を断ることがある（Esc で閉じたときなど）。
// そのあいだも題の画面には戻さず、そのまま歩けるようにして、次のクリックかキーで固定し直す（resuming）。

export type Mode = 'walk' | 'reading' | 'map' | 'search' | 'warp';

export class Session {
  mode: Mode = 'walk';
  /** 固定し直すのを待っている */
  resuming = false;
  /** 指で歩いている（マウスの固定はいらない） */
  byTouch = false;
  /** 最後に館内へ戻った時刻 */
  resumedAt = -1;
  /** 一時停止の画面に、いまの場所や歩いた距離を出し直す */
  onPause?: () => void;
  private lockedAt = -1e9;
  private greeted = false;

  constructor(private canvas: HTMLCanvasElement, private player: Player, private title: TitleUI, private hud: Hud, private touch: TouchControls, private auto: AutoQuality) {
    addEventListener('blur', () => { if (this.resuming) this.pause(); });
    // 閉じるのに押した Esc を離したら、もう一度試す
    addEventListener('keyup', (e) => { if (this.resuming && e.code === 'Escape') player.lock(); });
    touch.onSwitch = (on) => this.swap(on);
    hud.touch(touch.on);
    document.addEventListener('pointerlockchange', () => this.lockChanged());
  }

  /** 館内を動ける状態か */
  get walking() { return this.player.locked || (this.mode === 'walk' && (this.resuming || this.byTouch)); }

  setMode(m: Mode) {
    this.mode = m;
    this.resuming = this.byTouch = this.player.free = false;
    this.canvas.classList.remove('free');
    this.hud.show(m === 'walk');
    if (m !== 'walk') { this.player.release(); this.touch.release(); this.player.auto.stop(); if (document.pointerLockElement) document.exitPointerLock(); }
    this.auto.reset();
  }

  resume() {
    this.setMode('walk');
    this.title.show(false);
    this.resumedAt = performance.now();
    if (this.touch.on) { this.byTouch = true; this.welcome(); return; }
    if (document.pointerLockElement === this.canvas) return;
    this.wait();
    this.player.lock();
  }
  private wait() {
    this.resuming = this.player.free = true;
    this.canvas.classList.add('free');
    this.title.show(false);
    this.welcome();
  }
  pause() {
    this.resuming = this.byTouch = this.player.free = false;
    this.canvas.classList.remove('free');
    this.player.release(); this.touch.release();
    this.hud.quiet(); this.onPause?.();
    this.title.show(true);
  }
  private welcome() { this.title.setEntered(); if (!this.greeted) { this.greeted = true; this.hud.greet(); } }

  /** マウスと指を持ち替えた */
  private swap(on: boolean) {
    this.hud.touch(on);
    if (this.mode !== 'walk' || !this.walking) return;
    if (on) { this.resuming = this.player.free = false; this.byTouch = true; this.canvas.classList.remove('free'); if (document.pointerLockElement) document.exitPointerLock(); }
    else { this.byTouch = false; this.wait(); }
  }

  private lockChanged() {
    const locked = document.pointerLockElement === this.canvas, walk = this.mode === 'walk';
    if (locked) { this.resuming = this.player.free = false; this.lockedAt = performance.now(); this.canvas.classList.remove('free'); }
    else if (walk && this.byTouch) return;
    // 閉じるのに使った Esc で、固定がすぐ外れることがある。止めたのではないので、題は出さない
    else if (walk && (this.resuming || performance.now() - this.lockedAt < 1200) && document.hasFocus()) { this.wait(); return; }
    // 本やマップを開いているあいだは、タイトルを出さない
    this.title.show(!locked && walk);
    if (!locked) { this.hud.quiet(); this.onPause?.(); }
    else this.welcome();
  }
}
