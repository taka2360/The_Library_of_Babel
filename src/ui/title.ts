import { onLangChange, t, translate, tx, type TextKey } from '../i18n';
import type { Settings, QualitySetting } from '../state/persist';
import { Emblem } from './emblem';

// 題の画面。読み込み中・入る前・一時停止中のどれも、この一枚が受け持つ。
// 左に項目、右に題（設定や操作を開いているあいだは、その盤）。

type Pane = 'settings' | 'keys';

export interface TitleActions { enter(): void; search(): void; map(): void; warp(): void; share(): void; home(): void; tick(): void }

const QUALITY: QualitySetting[] = ['auto', 'low', 'medium', 'high', 'ultra'];

const span = (key: TextKey) => `<span ${tx(key)}></span>`;
const slider = (k: string, label: TextKey, min: number, max: number, step: number) =>
  `<div class="opt"><span id="o-${k}" ${tx(label)}></span><div><input type="range" data-k="${k}" aria-labelledby="o-${k}" min="${min}" max="${max}" step="${step}"><span class="val" data-v="${k}"></span></div></div>`;
const check = (k: string, label: TextKey, text: TextKey) =>
  `<div class="opt">${span(label)}<div><label><input type="checkbox" data-k="${k}">${span(text)}</label></div></div>`;
const box = (k: string, label: TextKey) => `<label><input type="checkbox" data-k="${k}">${span(label)}</label>`;
/** 一列の中から一つ選ぶ。中身は [値, 見出し] */
const seg = (k: string, id: string, label: TextKey, items: [string, string][]) =>
  `<div class="opt"><span id="${id}" ${tx(label)}></span><div class="seg" role="radiogroup" aria-labelledby="${id}">${items.map(([v, t]) => `<label><input type="radio" name="${k}" data-k="${k}" value="${v}">${t}</label>`).join('')}</div></div>`;
/** 操作の一行。k は釦の刻印、word は言葉で示すもの */
const cap = (k: string) => `<kbd>${k}</kbd>`;
const keys = (k: string, text: TextKey) => `<div><dt>${k}</dt><dd ${tx(text)}></dd></div>`;

const SETTINGS = `
  <h2 ${tx('settings.title')}></h2>
  ${seg('lang', 'o-l', 'settings.language', [['auto', span('settings.langAuto')], ['ja', '<span lang="ja">日本語</span>'], ['en', '<span lang="en">English</span>']])}
  <h3 ${tx('settings.video')}></h3>
  ${seg('quality', 'o-q', 'settings.quality', QUALITY.map((v) => [v, span(`quality.${v}`)]))}
  ${slider('fov', 'settings.fov', 55, 100, 1)}
  <div class="opt">${span('settings.effects')}<div>
    ${box('grain', 'settings.grain')}${box('vignette', 'settings.vignette')}${box('chroma', 'settings.chroma')}</div></div>
  ${check('flicker', 'settings.flicker', 'settings.flickerText')}
  ${seg('hud', 'o-h', 'settings.hud', (['full', 'light', 'off'] as const).map((v) => [v, span(`hudLevel.${v}`)]))}
  <h3 ${tx('settings.controls')}></h3>
  ${slider('sensitivity', 'settings.sensitivity', 0.3, 2.5, 0.05)}
  ${check('headBob', 'settings.headBob', 'settings.headBobText')}
  ${slider('volume', 'settings.volume', 0, 1, 0.01)}`;

const FINGERS = `<div class="by-touch">
  <h2 ${tx('keys.title')}></h2>
  <h3 ${tx('keys.walk')}></h3>
  <dl>${keys(span('keys.leftSide'), 'keys.leftSideText')}
  ${keys(span('keys.rightSide'), 'keys.rightSideText')}
  ${keys(span('keys.jump'), 'keys.jumpText')}
  ${keys(span('keys.walkOn'), 'keys.walkOnTouchText')}</dl>
  <h3 ${tx('keys.read')}></h3>
  <dl>${keys(span('keys.tapBook'), 'keys.tapBookText')}
  ${keys(span('keys.swipePage'), 'keys.swipePageText')}
  ${keys(span('keys.tapPage'), 'keys.tapPageText')}</dl></div>`;

const KEYS = `${FINGERS}<div class="by-keys">
  <h2 ${tx('keys.title')}></h2>
  <h3 ${tx('keys.walk')}></h3>
  <dl>${keys(['W', 'A', 'S', 'D'].map(cap).join(''), 'keys.moveText')}
  ${keys(cap('Shift'), 'keys.runText')}
  ${keys(cap('Space'), 'keys.spaceText')}
  ${keys(cap('R'), 'keys.walkOnText')}
  ${keys(span('keys.mouse'), 'keys.lookText')}</dl>
  <h3 ${tx('keys.readFind')}></h3>
  <dl>${keys(cap('E') + span('keys.click'), 'keys.takeText')}
  ${keys(cap('F'), 'keys.findText')}
  ${keys(cap('M'), 'keys.mapText')}
  ${keys(cap('G'), 'keys.warpText')}</dl>
  <h3 ${tx('keys.other')}></h3>
  <dl>${keys(cap('Esc'), 'keys.pauseText')}
  ${keys(['1', '2', '3', '4'].map(cap).join(''), 'keys.qualityText')}
  ${keys(cap('H'), 'keys.hudText')}
  ${keys(cap('F3'), 'keys.perfText')}</dl></div>`;

export class TitleUI {
  private el = document.getElementById('title') as HTMLElement;
  private emblem = new Emblem(document.getElementById('emblem') as HTMLCanvasElement);
  private pct = this.el.querySelector('.pct') as HTMLElement;
  private what = this.el.querySelector('.what') as HTMLElement;
  private menu = document.createElement('nav');
  private foot = document.createElement('div');
  private panes = {} as Record<Pane, HTMLElement>;
  private pane: Pane | null = null;
  private timer = 0;
  private ready = false;
  private entered = false;
  /** 言語を切り替えたら、書き直せるように */
  private state = () => '';
  private walked = () => '';

  constructor(s: Settings, onChange: () => void, private act: TitleActions) {
    this.menu.className = 'menu';
    this.menu.setAttribute('data-i18n-label', 'menu.aria');
    const items = ['enter', 'search', 'map', 'warp', 'settings', 'keys', 'share', 'home'] as const;
    this.menu.innerHTML = `<p class="state"></p>` + items.map((a, i) =>
      `<button data-a="${a}" ${tx(`menu.${a}`)} style="--i:${i + 1}"${a === 'enter' ? ' class="lead"' : ''}${a === 'settings' || a === 'keys' ? ` aria-expanded="false" aria-controls="pane-${a}"` : ''}></button>`).join('');
    this.foot.className = 'foot';
    this.foot.innerHTML = '<span class="place"></span><span class="walked"></span><span class="status" role="status"></span>';
    this.el.append(this.menu, this.foot);
    for (const [k, html] of [['settings', SETTINGS], ['keys', KEYS]] as const) {
      const p = document.createElement('section');
      p.className = 'pane'; p.id = `pane-${k}`; p.hidden = true; p.innerHTML = `${html}<button class="btn done" ${tx('common.close')}></button>`;
      p.querySelector('.done')!.addEventListener('click', () => { this.open(null); this.menu.querySelector<HTMLElement>(`[data-a=${k}]`)!.focus({ preventScroll: true }); });
      p.setAttribute('data-i18n-label', k === 'settings' ? 'settings.title' : 'keys.title');
      p.addEventListener('click', (e) => e.stopPropagation());
      this.el.append(p);
      this.panes[k] = p;
    }
    const buttons = [...this.menu.querySelectorAll('button')];
    for (const b of buttons) {
      b.addEventListener('click', (e) => { e.stopPropagation(); this.run(b.dataset.a!); });
      b.addEventListener('pointerenter', () => act.tick());
    }
    this.foot.addEventListener('click', (e) => e.stopPropagation());
    // 余白のクリック: 盤が開いていれば閉じ、そうでなければ館内へ
    this.el.addEventListener('click', () => { if (this.ready) { if (this.pane) this.open(null); else act.enter(); } });
    // 題の画面での矢印や決定を、館内の歩行に渡さない
    this.el.addEventListener('keydown', (e) => {
      const inMenu = this.menu.contains(e.target as Node);
      if (inMenu && (e.code === 'ArrowDown' || e.code === 'ArrowUp')) {
        e.preventDefault();
        const i = buttons.indexOf(e.target as HTMLButtonElement);
        buttons[(i + (e.code === 'ArrowDown' ? 1 : buttons.length - 1)) % buttons.length].focus();
        act.tick();
      }
      if (e.code === 'Escape' && this.pane) { const p = this.pane; this.open(null); this.menu.querySelector<HTMLElement>(`[data-a=${p}]`)!.focus(); }
      if (/^(Arrow|Space|Enter|Digit)/.test(e.code)) e.stopPropagation();
    });
    this.bind(s, onChange);
    translate(this.menu);
    Object.values(this.panes).forEach(translate);
    onLangChange(() => { this.setState(this.state); this.setWalked(this.walked); this.status(''); });
    this.emblem.progress = 0.06; // 最初の一筋は、すぐに彫りはじめる
    this.emblem.run(true);
  }

  private run(a: string) {
    if (a === 'settings' || a === 'keys') this.open(this.pane === a ? null : a);
    else this.act[a as keyof TitleActions]();
  }

  private open(p: Pane | null) {
    this.pane = p;
    for (const k of ['settings', 'keys'] as const) {
      this.panes[k].hidden = k !== p;
      this.menu.querySelector(`[data-a=${k}]`)!.setAttribute('aria-expanded', String(k === p));
    }
    this.el.classList.toggle('pane-open', !!p);
  }

  private bind(s: Settings, onChange: () => void) {
    const fmt: Record<string, (v: number) => string> = {
      fov: (v) => `${v}°`, sensitivity: (v) => v.toFixed(2), volume: (v) => `${Math.round(v * 100)}%`,
    };
    const inputs = this.panes.settings.querySelectorAll<HTMLInputElement>('[data-k]');
    this.sync = () => inputs.forEach((inp) => {
      const k = inp.dataset.k as keyof Settings;
      if (inp.type === 'checkbox') inp.checked = s[k] as boolean;
      else if (inp.type === 'radio') inp.checked = inp.value === s[k];
      else {
        inp.value = String(s[k]);
        inp.style.setProperty('--p', `${((Number(inp.value) - Number(inp.min)) / (Number(inp.max) - Number(inp.min))) * 100}%`);
        const t = fmt[k](s[k] as number);
        this.panes.settings.querySelector(`[data-v=${k}]`)!.textContent = t;
        inp.setAttribute('aria-valuetext', t);
      }
    });
    inputs.forEach((inp) => inp.addEventListener('input', () => {
      const k = inp.dataset.k as keyof Settings;
      Object.assign(s, { [k]: inp.type === 'checkbox' ? inp.checked : inp.type === 'radio' ? inp.value : parseFloat(inp.value) });
      this.sync();
      onChange();
    }));
    this.sync();
  }
  /** 設定がほかの場所（数字キーなど）で変わったとき、盤の表示を合わせる */
  sync = () => {};

  get visible() { return !this.el.classList.contains('hidden'); }

  show(on: boolean) {
    if (on === this.visible) return;
    this.el.classList.toggle('hidden', !on);
    this.el.inert = !on; // 館内で Space を押しても、隠れた項目が反応しないように
    this.emblem.run(on);
    if (on) { this.sync(); this.menu.querySelector<HTMLElement>('.lead')!.focus({ preventScroll: true }); }
    else this.open(null);
  }

  /** 読み込みの進み具合（0..1） */
  loading(text: string, f: number) {
    this.what.removeAttribute('data-i18n'); // ここからは、進み具合の字を呼ぶ側が決める
    this.what.textContent = text;
    this.pct.textContent = String(Math.round(f * 100));
    this.emblem.progress = f;
  }
  setReady() {
    this.loading('', 1);
    this.ready = true;
    this.el.classList.remove('is-loading');
    this.menu.querySelector<HTMLElement>('.lead')!.focus({ preventScroll: true });
  }
  /** いちど入ったあとは「戻る」 */
  setEntered() {
    if (!this.entered) {
      this.entered = true;
      const lead = this.menu.querySelector('.lead')!;
      lead.setAttribute('data-i18n', 'menu.back');
      lead.textContent = t('menu.back');
    }
    this.setState();
  }

  /** 項目の上の一文（前回の場所から、共有された本、など） */
  setState(text = () => '') { this.state = text; this.menu.querySelector('.state')!.textContent = text(); }
  setPlace(text: string) { this.foot.querySelector('.place')!.textContent = text; }
  setWalked(text: () => string) { this.walked = text; this.foot.querySelector('.walked')!.textContent = text(); }
  status(text: string) {
    const el = this.foot.querySelector('.status')!;
    el.textContent = text;
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => (el.textContent = ''), 3500);
  }
}
