import type { Ambience } from '../audio/ambience';
import { t } from '../i18n';
import type { Player } from '../player/controls';
import type { Hud } from '../ui/hud';
import { cellState } from '../world/anomaly';

type Listener = Parameters<Ambience['presence']['onOwnStep']>[0];

/** 足音と、跳ぶ・落ちる・つかまる音。手すり際での案内も、その動きを見て出す */
export class Footing {
  /** 最後の足音の時刻 */
  lastStep = -9;
  /** 手すり際での案内を出した回数、手すり際にいるか、落ちはじめてからの秒数 */
  private hints = 0; private atRail = false; private fallen = 0;

  constructor(private player: Player, audio: Ambience, private hud: Hud, ear: () => Listener, now: () => number) {
    const floor = () => cellState(player.q, player.r, player.z).floor;
    player.onStep = (s, foot) => {
      const f = floor(), damp = player.onStair ? 0 : f.damp;
      audio.step(s * 0.8, { stair: player.onStair, pan: foot * 0.13, wet: damp >= 1 ? 1 : damp * 0.5, soft: player.onStair ? 0 : f.cover });
      this.lastStep = now();
      audio.presence.onOwnStep(ear(), s);
    };
    player.leap.onEvent = (e, v) => {
      const f = floor(), on = { stair: player.onStair, wet: player.onStair ? 0 : Math.min(1, f.damp), soft: player.onStair ? 0 : f.cover };
      if (e === 'jump') audio.step(0.5, on);
      else if (e === 'land') { audio.step(0.5 + 0.5 * v, on); if (v > 0.6) audio.thump(0.4); }
      else if (e === 'vault' || e === 'grab') { audio.step(v, { stair: true }); audio.thump(0.35 * v); }
      if (e === 'fall') this.fallen = 0;
      if (e === 'grab' || e === 'fall') hud.quiet();
      if (e === 'grab') this.hints = 3; // もう知っている
    };
  }

  /** 手すり際と、落ちているあいだの案内 */
  guide(dt: number, touch: boolean) {
    const { player, hud } = this, a = player.leap.action(player), key = touch ? '' : 'Space';
    if (a === 'vault' && !this.atRail && player.leap.lift === 0 && this.hints < 3) { this.hints++; hud.notice(t('notice.vault'), 3.2, key); }
    else if (a === 'jump' && this.atRail && !player.auto.active) hud.quiet();
    this.atRail = a === 'vault';
    if (a !== 'grab') return;
    const before = this.fallen;
    this.fallen += dt;
    if (before < 1.2 && this.fallen >= 1.2) hud.notice(t('notice.grab'), 1e5, key);
  }
}
