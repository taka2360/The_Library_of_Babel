import { spineTitle, BookId } from '../book/text';
import { onLangChange, t, translate, tx, type TextKey } from '../i18n';
import { TAU } from '../util/math';
import { far } from '../world/far';
import { ALPHABET } from '../world/layout';
import { bearing, regionName, roomName } from '../world/names';
import { hexPath } from '../world/sigil';
import { Compass, wrap, type Mark } from './compass';
import { FloorPlan, type PlanView } from './floorplan';
import { roomPlan, shelfRow } from './plan';
import { callNumber, seal } from './seal';
import { StairGauge } from './stairgauge';

// 館内を歩いているあいだの表示。真鍮の計器として、ひと揃いに彫る。
//   上　　方位の弧（はじめの六角形と、探した本のある方角）
//   左下　いまいる室の印章・名・請求記号
//   右下　足元の盤、螺旋階段の形をした階の計器、歩いた室と道のり
//   中央　六角の照準と、見つめた本の札。区域が変わったときの題
// 「控えめ」では、方位の弧と、変わったときの室の名だけ。「なし」では、本の札だけにする。

export type HudLevel = 'full' | 'light' | 'off';

export interface HudState extends PlanView {
  /** 足元の階（階段の途中では四捨五入） */ floor: number;
  /** 視線の上下 */ pitch: number;
  /** 探した本や、はじめの六角形の方角 */ marks: Mark[];
  /** 落ちていて、階を次々に通り過ぎているか */ passing: boolean;
  /** この散策で通った室の数と、歩いた距離（m） */ rooms: number; metres: number;
}

const $ = (id: string) => document.getElementById(id) as HTMLElement;
const KEYS: [string, TextKey][] = [['E', 'hud.read'], ['F', 'hud.find'], ['M', 'hud.map'], ['G', 'hud.warp'], ['Space', 'hud.jump'], ['R', 'hud.walkOn'], ['H', 'hud.display']];
const FINGERS: [TextKey, TextKey][] = [['hud.fingerLeft', 'hud.fingerLeftText'], ['hud.fingerRight', 'hud.fingerRightText'], ['hud.fingerBook', 'hud.fingerBookText']];
const still = matchMedia('(prefers-reduced-motion: reduce)');

const at = (r: number, deg: number) => `${(Math.cos((deg * TAU) / 360) * r).toFixed(2)} ${(Math.sin((deg * TAU) / 360) * r).toFixed(2)}`;
const around = (from: number, draw: (deg: number) => string) => Array.from({ length: 6 }, (_, i) => draw(from + i * 60)).join('');
/** 照準: 本を見つめると、六つの爪が開いて六角の枠が閉じる */
const CROSS = `<g class="claws"><path d="${around(30, (d) => `M${at(22, d)}L${at(29, d)}`)}"/></g><path class="hex" pathLength="100" d="${hexPath(20)}"/><path class="in" d="${around(0, (d) => `M${at(14.6, d - 14)}L${at(14.6, d + 14)}`)}"/><circle r="1.5"/>`;
/** 四隅の鉤。六角形の角度で隅を落とした二重の罫と、目盛り */
const CORNER = (() => {
  let ticks = '';
  for (let i = 0; i < 12; i++) ticks += `M${34 + i * 9} .5v${i % 4 ? 3.5 : 7}`;
  for (let i = 0; i < 6; i++) ticks += `M.5 ${36 + i * 9}h${i % 4 ? 3.5 : 7}`;
  return `<svg viewBox="0 0 150 96"><path d="M.5 96V22L13 .5H150"/><path class="thin" d="M9.5 74V26L18 9.5H112${ticks}"/><path class="gem" d="${hexPath(4.5)}" transform="translate(9 14)"/></svg>`;
})();
/** 見回したとき、計器が遅れてついてくる深さ（視線の遅れ 1 rad あたりの rem）と、その上限 */
const DRAG: [id: string, depth: number][] = [['compass', 2.4], ['loc', 3.4], ['chart', 3.4], ['frame', 1.4]];
const DRAG_MAX = 0.3;
/** 本の題の字が定まるまでの秒数と、定まる前の字を替える間隔 */
const SETTLE = 0.36, SHUFFLE = 0.05;

export class Hud {
  /** 計器を画面に留める（頭の揺れを切っている人には、揺らさない） */
  steady = false;
  private el = $('hud');
  private cross = $('cross');
  private hint = $('hint');
  private spine = this.hint.querySelector('.spine') as HTMLElement;
  private loc = $('loc');
  private note = $('notice');
  private zone = $('zone');
  private keys = $('keys');
  private compass = new Compass($('compass') as HTMLCanvasElement);
  private plan = new FloorPlan($('plan') as HTMLCanvasElement);
  private stair = new StairGauge($('stair') as HTMLCanvasElement);
  private counts: HTMLElement[];
  private loose = DRAG.map(([id, depth]) => ({ e: $(id), depth }));
  private eye = { yaw: NaN, pitch: 0, x: 0, y: 0 };
  private key = '';
  /** 揺れている本の題と、揺れはじめてからの秒数 */
  private title = ''; private age = 9; private shuffled = 0;
  private room = '';
  private region = '';
  private pendingZone = '';
  private zoneAt = new Map<string, number>();
  private noteTimer = 0; private locTimer = 0; private zoneTimer = 0; private keyTimer = 0;
  private slow = 0;
  private level: HudLevel = 'full';

  constructor() {
    $('cross').innerHTML = CROSS;
    $('frame').innerHTML = CORNER.repeat(4);
    const tally = $('tally');
    tally.innerHTML = (['hud.rooms', 'hud.distance'] as const).map((k) => `<div><span ${tx(k)}></span><b></b></div>`).join('');
    translate(tally);
    this.counts = [...tally.querySelectorAll('b')];
    this.touch(false);
    // 札の文は、本が変わったときにしか書かないので、次のコマで書き直させる
    onLangChange(() => { this.key = '?'; this.quiet(); });
  }

  /** 操作の案内を、指での操作に合わせる */
  touch(on: boolean) {
    this.keys.innerHTML = (on
      ? FINGERS.map(([k, text]) => `<span><kbd ${tx(k)}></kbd><span ${tx(text)}></span></span>`)
      : KEYS.map(([k, text]) => `<span><kbd>${k}</kbd><span ${tx(text)}></span></span>`)).join('');
    translate(this.keys);
  }

  show(on: boolean) { this.el.classList.toggle('off', !on); }

  setLevel(l: HudLevel) { this.level = l; this.el.dataset.level = l; }

  /** 館内に入ったとき: 計器が組み上がり、操作の一覧をしばらく見せる */
  greet() {
    this.el.classList.add('wake');
    this.keys.classList.add('on');
    clearTimeout(this.keyTimer);
    this.keyTimer = window.setTimeout(() => this.keys.classList.remove('on'), 14000);
  }

  /** 毎フレーム。変わっていないものは描き直さない */
  update(dt: number, s: HudState) {
    if (!s.passing) this.place(s.q, s.r, s.floor);
    if (this.age < SETTLE) this.settle(dt);
    if (this.level === 'off') return;
    this.drag(dt, s.yaw, s.pitch);
    this.compass.draw(s.yaw, s.marks);
    if (this.level !== 'full') return;
    this.plan.draw(s, s.marks);
    this.stair.draw(dt, s.z, s.y, s.stair);
    this.slow -= dt;
    if (this.slow > 0) return;
    this.slow = 0.25;
    const walked = [s.rooms.toLocaleString('en-US'), s.metres < 1000 ? `${Math.round(s.metres)} m` : `${(s.metres / 1000).toFixed(1)} km`];
    this.counts.forEach((e, i) => { if (e.textContent !== walked[i]) e.textContent = walked[i]; });
  }

  /** 見回すと、計器がわずかに遅れてついてくる */
  private drag(dt: number, yaw: number, pitch: number) {
    const { eye } = this;
    if (Number.isNaN(eye.yaw)) { eye.yaw = yaw; eye.pitch = pitch; }
    const k = 1 - Math.exp(-dt * 8), dx = wrap(yaw - eye.yaw), dy = pitch - eye.pitch;
    eye.yaw += dx * k; eye.pitch += dy * k;
    const hold = this.steady || still.matches, soft = (v: number) => (hold ? 0 : Math.round(Math.tanh(v / DRAG_MAX) * DRAG_MAX * 1000) / 1000), x = soft(dx), y = soft(dy);
    if (x === eye.x && y === eye.y) return;
    eye.x = x; eye.y = y;
    for (const { e, depth } of this.loose) e.style.translate = x || y ? `${(x * depth).toFixed(3)}rem ${(y * depth).toFixed(3)}rem` : '';
  }

  /** 視線の先の本。null なら何もない */
  book(b: BookId | null) {
    const key = b ? `${b.q}|${b.r}|${b.z}|${b.wall}|${b.shelf}|${b.vol}` : '';
    if (key === this.key) return;
    this.key = key;
    this.cross.classList.toggle('on', !!b);
    this.hint.classList.toggle('on', !!b);
    if (!b) return;
    this.title = spineTitle(b);
    this.age = still.matches ? SETTLE : 0; this.shuffled = 0;
    this.spine.textContent = this.title;
    this.hint.querySelector('.find')!.innerHTML = roomPlan(b.wall) + shelfRow(b.wall, b.shelf, b.vol);
    this.hint.querySelector('.where')!.textContent = t('book.spot', b.wall + 1, b.shelf + 1, b.vol + 1);
  }

  /** 本の題は、この館の字のでたらめな並びから、左の字から順に定まる */
  private settle(dt: number) {
    this.age += dt; this.shuffled -= dt;
    const done = this.age >= SETTLE;
    if (!done && this.shuffled > 0) return;
    this.shuffled = SHUFFLE;
    const n = this.title.length, fixed = done ? n : Math.floor((this.age / SETTLE) * n);
    this.spine.textContent = this.title.slice(0, fixed) + [...this.title.slice(fixed)].map((ch) => (ch === ' ' ? ch : ALPHABET[Math.floor(Math.random() * 22)])).join('');
  }

  private place(q: number, r: number, z: number) {
    const key = `${q},${r},${z},${far()?.id ?? ''}`;
    if (key === this.room) return;
    const from = this.room.split(',').map(Number), jumped = Math.abs(from[0] - q) + Math.abs(from[1] - r) + Math.abs(from[2] - z) > 2;
    this.room = key;
    this.plan.visit(q, r, z);
    const n = roomName(q, r, z), g = regionName(q, r, z), m = n.en.match(/^(Hexagon of|The)\s+(.*)$/);
    // 書き直すことで、印章が彫られる動きも、名の現れる動きも、はじめからになる
    this.loc.innerHTML = `${seal(q, r, z, n)}
      <div class="txt"><p class="zone">${g.en}</p><p class="of">${m ? m[1] : ''}</p><p class="en">${m ? m[2] : n.en}</p><p class="at">${n.at}</p>${callNumber(q, r, z)}</div>`;
    this.loc.classList.add('on');
    clearTimeout(this.locTimer);
    this.locTimer = window.setTimeout(() => this.loc.classList.remove('on'), 6000);

    // 区域の題。境い目を行き来しても何度も出ないように、次の室でも同じ区域なら出す
    if (g.id === this.region) { this.pendingZone = ''; return; }
    if (this.region && !jumped && this.pendingZone !== g.id) { this.pendingZone = g.id; return; }
    const first = !this.region, now = performance.now();
    this.region = g.id; this.pendingZone = '';
    if (this.level === 'off' || now - (this.zoneAt.get(g.id) ?? -1e9) < 120000) return;
    this.zoneAt.set(g.id, now);
    clearTimeout(this.zoneTimer);
    this.zoneTimer = window.setTimeout(() => {
      // 狭い画面で折り返すときは、語の切れ目で
      let i = 0;
      const words = g.en.split(' ').map((w) => `<span class="w">${[...w].map((ch) => `<span style="--i:${i++}">${ch}</span>`).join('')}</span>`).join(' ');
      this.zone.innerHTML = `<p class="big">${words}</p><p class="mark">${bearing(q, r, z) || 'The Library of Babel'}</p>`;
      this.zone.classList.remove('on'); void this.zone.offsetWidth; this.zone.classList.add('on');
    }, first ? 900 : 200);
  }

  /** 歩かずに別の室へ着いた: 同じ区域の名をさっき出していても、もう一度出す */
  arrive() { this.region = this.pendingZone = ''; this.zoneAt.clear(); }

  notice(text: string, sec = 2.6, key = '') {
    this.note.textContent = text;
    if (key) { const k = document.createElement('kbd'); k.textContent = key; this.note.prepend(k); }
    this.note.classList.add('on');
    clearTimeout(this.noteTimer);
    this.noteTimer = window.setTimeout(() => this.quiet(), sec * 1000);
  }
  quiet() { this.note.classList.remove('on'); }
}
