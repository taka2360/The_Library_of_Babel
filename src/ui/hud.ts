import { spineTitle, BookId } from '../book/text';
import { onLangChange, t, translate, tx, type TextKey } from '../i18n';
import { far } from '../world/far';
import { axes, bearing, regionName, roomName } from '../world/names';
import { hexPath, sigilSvg } from '../world/sigil';
import { Compass, type Mark } from './compass';
import { FloorPlan, type PlanView } from './floorplan';

// 館内を歩いているあいだの表示。
//   上　　方位の帯（はじめの六角形と、探した本のある方角）
//   左下　いまいる室の紋章・名・方角
//   右下　足元の平面図、階の目盛り、空気の計器
//   中央　見つめた本の札、区域が変わったときの題
// 「控えめ」では、方位の帯と、変わったときの室の名だけ。「なし」では、本の札だけにする。

export type HudLevel = 'full' | 'light' | 'off';

export interface HudState extends PlanView {
  /** 足元の階（階段の途中では四捨五入） */ floor: number;
  /** 探した本や、はじめの六角形の方角 */ marks: Mark[];
  /** 灯り・霞・湿り（0..1） */ air: [number, number, number];
  /** 落ちていて、階を次々に通り過ぎているか */ passing: boolean;
  /** この散策で通った室の数と、歩いた距離（m） */ rooms: number; metres: number;
}

const $ = (id: string) => document.getElementById(id) as HTMLElement;
const GAUGES: TextKey[] = ['hud.lamps', 'hud.haze', 'hud.damp'];
const KEYS: [string, TextKey][] = [['E', 'hud.read'], ['F', 'hud.find'], ['M', 'hud.map'], ['G', 'hud.warp'], ['Space', 'hud.jump'], ['R', 'hud.walkOn'], ['H', 'hud.display']];
const FINGERS: [TextKey, TextKey][] = [['hud.fingerLeft', 'hud.fingerLeftText'], ['hud.fingerRight', 'hud.fingerRightText'], ['hud.fingerBook', 'hud.fingerBookText']];

export class Hud {
  private el = $('hud');
  private cross = $('cross');
  private hint = $('hint');
  private loc = $('loc');
  private note = $('notice');
  private zone = $('zone');
  private keys = $('keys');
  private compass = new Compass($('compass') as HTMLCanvasElement);
  private plan = new FloorPlan($('plan') as HTMLCanvasElement);
  private bars: HTMLElement[];
  private tally = $('tally');
  private key = '';
  private room = '';
  private region = '';
  private pendingZone = '';
  private zoneAt = new Map<string, number>();
  private noteTimer = 0; private locTimer = 0; private zoneTimer = 0; private keyTimer = 0;
  private slow = 0;
  private level: HudLevel = 'full';

  constructor() {
    $('gauges').innerHTML = GAUGES.map((k) => `<div><span ${tx(k)}></span><i></i></div>`).join('');
    translate($('gauges'));
    this.bars = [...$('gauges').querySelectorAll('i')];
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

  /** 館内に入ったとき: 操作の一覧をしばらく見せる */
  greet() {
    this.keys.classList.add('on');
    clearTimeout(this.keyTimer);
    this.keyTimer = window.setTimeout(() => this.keys.classList.remove('on'), 14000);
  }

  /** 毎フレーム。変わっていないものは描き直さない */
  update(dt: number, s: HudState) {
    if (!s.passing) this.place(s.q, s.r, s.floor);
    if (this.level === 'off') return;
    this.compass.draw(s.yaw, s.marks);
    if (this.level !== 'full') return;
    this.plan.draw(s);
    this.slow -= dt;
    if (this.slow > 0) return;
    this.slow = 0.25;
    s.air.forEach((v, i) => this.bars[i].style.setProperty('--v', Math.min(1, Math.max(0, v)).toFixed(2)));
    const far = s.metres < 1000 ? `${Math.round(s.metres)} m` : `${(s.metres / 1000).toFixed(1)} km`;
    const tally = t('hud.tally', s.rooms.toLocaleString('en-US'), far);
    if (this.tally.textContent !== tally) this.tally.textContent = tally;
  }

  /** 視線の先の本。null なら何もない */
  book(b: BookId | null) {
    const key = b ? `${b.q}|${b.r}|${b.z}|${b.wall}|${b.shelf}|${b.vol}` : '';
    if (key === this.key) return;
    this.key = key;
    this.cross.classList.toggle('on', !!b);
    this.hint.classList.toggle('on', !!b);
    if (!b) return;
    this.hint.querySelector('.spine')!.textContent = spineTitle(b);
    this.hint.querySelector('.where')!.textContent = t('book.spot', b.wall + 1, b.shelf + 1, b.vol + 1);
  }

  private place(q: number, r: number, z: number) {
    const key = `${q},${r},${z},${far()?.id ?? ''}`;
    if (key === this.room) return;
    const from = this.room.split(',').map(Number), jumped = Math.abs(from[0] - q) + Math.abs(from[1] - r) + Math.abs(from[2] - z) > 2;
    this.room = key;
    this.plan.visit(q, r, z);
    const n = roomName(q, r, z), g = regionName(q, r, z);
    // 請求記号（書き方は names.ts）。中心の軸は O
    const ax = axes(q, r, z), size = ax.reduce((a, x) => a + x.num.length, 0);
    const cells = ax.map((a, i) => `<div${a.sign ? '' : ' class="nil"'}><b>${a.sign ? `<i>${a.en[0]}</i>${a.num}` : 'O'}</b><span>${a.sign ? a.en : ['Meridian', 'Gallery', 'Floor'][i]}${a.digits ? ` · ${a.digits.toLocaleString('en-US')} digits` : ''}</span></div>`).join('');
    const m = n.en.match(/^(Hexagon of|The)\s+(.*)$/);
    // 書き直すことで、紋章が彫られる動きも、名の現れる動きも、はじめからになる
    this.loc.innerHTML = `<svg class="sigil" viewBox="-1.06 -1.06 2.12 2.12" aria-hidden="true"><path class="rim" pathLength="100" d="${hexPath(1)}"/><g class="cut">${sigilSvg(q, r, z)}</g></svg>
      <div class="txt"><p class="zone">${g.en}</p><p class="of">${m ? m[1] : ''}</p><p class="en">${m ? m[2] : n.en}</p><p class="at">${n.at}</p><div class="ax${size > 8 ? ' wide' : ''}${size > 22 ? ' long' : ''}">${cells}</div></div>`;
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
