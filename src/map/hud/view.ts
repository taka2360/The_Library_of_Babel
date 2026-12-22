import type { Chapters } from '../chapters';
import type { Map3D } from '../Map3D';
import type { MapPlayer, MapTarget } from '../MapView';
import type { Rot4 } from '../rot4';
import type { Zoom } from '../zoom';
import { clamp } from '../../util/math';

// 注記を描く部品（この階層の各ファイル）へ渡す、そのフレームの様子。部品のほうからは書き換えない。

export const easeOut = (t: number) => 1 - Math.pow(1 - clamp(t), 3);

export class HudView {
  constructor(
    readonly c: CanvasRenderingContext2D, readonly zoom: Zoom, readonly chapters: Chapters, readonly m3: Map3D, readonly rot4: Rot4,
    readonly player: MapPlayer, readonly target: MapTarget | null,
    /** マップの時計と、開いてからの秒数 */
    readonly time: number, readonly openAge: number,
  ) {}

  get W() { return this.zoom.W; }
  get H() { return this.zoom.H; }
  get narrow() { return this.W < 700; }
  get short() { return isShort(this.zoom); }
  /** 層の題を出しはじめてからと、最大の縮尺に着いてからの秒数（着いていなければ負） */
  get actAge() { return this.time - this.chapters.actT; }
  get atMax() { return this.chapters.maxT >= 0; }
  get maxAge() { return this.time - this.chapters.maxT; }
  /** 開く演出: 要素ごとに少しずつ遅れて現れる */
  intro(delay: number) { return easeOut((this.openAge - delay) / 0.7); }
}

/** 横に持ったスマホのような、背の低い画面。注記を減らして重なりを避ける */
export const isShort = (z: { W: number; H: number }) => z.H < 480 && z.W >= 500;
/** 下中央の縮尺バーの、中心と幅 */
export const barBox = (z: { W: number; H: number }) => {
  const short = isShort(z);
  return { x: z.W / 2 - (short ? 44 : 0), w: short ? 130 : Math.max(200, Math.min(320, z.W - 520)) };
};
