import { MILESTONES, Milestone, actAt } from './acts';
import type { Zoom } from './zoom';

// 層の移り変わりと、節目（閲覧室の数が人口・原子・グーゴル…）を越えたことを見張る。時刻はマップの時計（秒）。

export class Chapters {
  /** いまの層と、その題を出しはじめた時刻 */
  act = 0; actT = -99;
  /** 最後に越えた節目と、その時刻 */
  toast: { m: Milestone; t: number } | null = null;
  readonly passed = new Set<Milestone>();
  /** 最大の縮尺に着いた時刻（着いていなければ -1） */
  maxT = -1;
  onChange?: (act: number) => void;
  private pending = 0; private pendT = 0;
  private lastLogW: number | null = null;

  /** 開いたら、いまいる層の題を出す */
  open(zoom: Zoom, time: number) {
    this.lastLogW = null;
    this.act = this.pending = actAt(zoom.logW);
    this.actT = time + 0.9;
  }

  update(zoom: Zoom, time: number) {
    const logW = zoom.logW;
    const a = actAt(logW);
    if (a !== this.pending) { this.pending = a; this.pendT = time; }
    if (this.pending !== this.act && time - this.pendT > 0.3) {
      this.act = this.pending; this.actT = time;
      this.onChange?.(this.act);
    }
    const prev = this.lastLogW;
    this.lastLogW = logW;
    if (prev !== null && logW > prev) {
      let hit: Milestone | null = null;
      for (const m of MILESTONES) if (prev < m.at && logW >= m.at) hit = m;
      if (hit) this.toast = { m: hit, t: time };
    }
    for (const m of MILESTONES) if (logW >= m.at) this.passed.add(m);
    const atMax = zoom.U >= zoom.Umax - 2e-4;
    if (atMax && this.maxT < 0) this.maxT = time;
    if (!atMax) this.maxT = -1;
  }
}
