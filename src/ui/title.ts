import type { Settings, QualitySetting } from '../state/persist';
import { Emblem } from './emblem';

// 題の画面。読み込み中・入る前・一時停止中のどれも、この一枚が受け持つ。
// 左に項目、右に題（設定や操作を開いているあいだは、その盤）。

type Pane = 'settings' | 'keys';

export interface TitleActions { enter(): void; search(): void; map(): void; warp(): void; share(): void; home(): void; tick(): void }

const QUALITY: [QualitySetting, string][] = [['auto', '自動'], ['low', '低'], ['medium', '中'], ['high', '高'], ['ultra', '最高']];

const slider = (k: string, label: string, min: number, max: number, step: number) =>
  `<div class="opt"><span id="o-${k}">${label}</span><div><input type="range" data-k="${k}" aria-labelledby="o-${k}" min="${min}" max="${max}" step="${step}"><span class="val" data-v="${k}"></span></div></div>`;
const check = (k: string, label: string, text: string) =>
  `<div class="opt"><span>${label}</span><div><label><input type="checkbox" data-k="${k}">${text}</label></div></div>`;
const keys = (k: string[], text: string) => `<div><dt>${k.map((x) => (x.length > 1 && !/^[A-Z]/.test(x) ? x : `<kbd>${x}</kbd>`)).join('')}</dt><dd>${text}</dd></div>`;

const SETTINGS = `
  <h2>設定</h2>
  <h3>映像</h3>
  <div class="opt"><span id="o-q">画質</span><div class="seg" role="radiogroup" aria-labelledby="o-q">${QUALITY.map(([v, t]) => `<label><input type="radio" name="quality" data-k="quality" value="${v}">${t}</label>`).join('')}</div></div>
  ${slider('fov', '視野角', 55, 100, 1)}
  <div class="opt"><span>映画的な効果</span><div>
    <label><input type="checkbox" data-k="grain">粒子</label><label><input type="checkbox" data-k="vignette">周辺減光</label><label><input type="checkbox" data-k="chroma">色収差</label></div></div>
  ${check('flicker', '灯りの揺らぎ', '弱った灯りが揺れ、ときどき翳りが回廊を渡る')}
  <div class="opt"><span id="o-h">館内の表示</span><div class="seg" role="radiogroup" aria-labelledby="o-h">${[['full', 'すべて'], ['light', '控えめ'], ['off', 'なし']].map(([v, t]) => `<label><input type="radio" name="hud" data-k="hud" value="${v}">${t}</label>`).join('')}</div></div>
  <h3>操作と音</h3>
  ${slider('sensitivity', '視点の感度', 0.3, 2.5, 0.05)}
  ${check('headBob', '頭の揺れ', '歩くと視点が揺れる（酔いやすい方はオフに）')}
  ${slider('volume', '音量', 0, 1, 0.01)}`;

const FINGERS = `<div class="by-touch">
  <h2>操作</h2>
  <h3>歩く</h3>
  <dl>${keys(['画面の左側'], '触れて倒すと歩く。大きく倒すと早歩き')}
  ${keys(['画面の右側'], 'なぞって見回す')}
  ${keys(['跳ぶ'], '換気孔の手すり際では、乗り越えて飛び降りる。落ちているあいだは、近くの階につかまる')}
  ${keys(['歩き続ける'], '回廊に沿って自動で歩く。視線は自由に動かせる')}</dl>
  <h3>読む</h3>
  <dl>${keys(['本を叩く'], '手に取る')}
  ${keys(['頁をはらう'], '頁をめくる')}
  ${keys(['頁を叩く'], '拡大する・もとに戻す')}</dl></div>`;

const KEYS = `${FINGERS}<div class="by-keys">
  <h2>操作</h2>
  <h3>歩く</h3>
  <dl>${keys(['W', 'A', 'S', 'D'], '移動。階段は入口から螺旋に沿って歩く')}
  ${keys(['Shift'], '早歩き')}
  ${keys(['Space'], '跳ぶ。換気孔の手すり際では、乗り越えて飛び降りる。落ちているあいだは、近くの階につかまる')}
  ${keys(['R'], '歩き続ける。視線は自由に動かせる')}
  ${keys(['マウス'], '視点')}</dl>
  <h3>読む・探す</h3>
  <dl>${keys(['E', 'クリック'], '見つめている本を手に取る')}
  ${keys(['F'], '文章から本を探す')}
  ${keys(['M'], '立体図を開く')}
  ${keys(['G'], '別の室へ。座標を指すか、くじを引く')}</dl>
  <h3>そのほか</h3>
  <dl>${keys(['Esc'], '一時停止')}
  ${keys(['1', '2', '3', '4'].map((x) => `K${x}`), '画質を切り替える')}
  ${keys(['H'], '館内の表示を切り替える（すべて・控えめ・なし）')}
  ${keys(['F3'], '計測を表示する')}</dl></div>`.replace(/<kbd>K(\d)/g, '<kbd>$1');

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

  constructor(s: Settings, onChange: () => void, private act: TitleActions) {
    this.menu.className = 'menu';
    this.menu.setAttribute('aria-label', '題の画面');
    const items: [string, string][] = [['enter', '図書館に入る'], ['search', '本を探す'], ['map', '立体図'], ['warp', '別の室へ'], ['settings', '設定'], ['keys', '操作'], ['share', 'この場所の URL をコピー'], ['home', 'はじめの六角形へ戻る']];
    this.menu.innerHTML = `<p class="state"></p>` + items.map(([a, t], i) =>
      `<button data-a="${a}" style="--i:${i + 1}"${a === 'enter' ? ' class="lead"' : ''}${a === 'settings' || a === 'keys' ? ` aria-expanded="false" aria-controls="pane-${a}"` : ''}>${t}</button>`).join('');
    this.foot.className = 'foot';
    this.foot.innerHTML = '<span class="place"></span><span class="walked"></span><span class="status" role="status"></span>';
    this.el.append(this.menu, this.foot);
    for (const [k, html] of [['settings', SETTINGS], ['keys', KEYS]] as const) {
      const p = document.createElement('section');
      p.className = 'pane'; p.id = `pane-${k}`; p.hidden = true; p.innerHTML = `${html}<button class="btn done">閉じる</button>`;
      p.querySelector('.done')!.addEventListener('click', () => { this.open(null); this.menu.querySelector<HTMLElement>(`[data-a=${k}]`)!.focus({ preventScroll: true }); });
      p.setAttribute('aria-label', k === 'settings' ? '設定' : '操作');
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
  setEntered() { this.menu.querySelector('.lead')!.textContent = '図書館へ戻る'; this.setState(''); }

  /** 項目の上の一文（前回の場所から、共有された本、など） */
  setState(t: string) { this.menu.querySelector('.state')!.textContent = t; }
  setPlace(t: string) { this.foot.querySelector('.place')!.textContent = t; }
  setWalked(t: string) { this.foot.querySelector('.walked')!.textContent = t; }
  status(t: string) {
    const el = this.foot.querySelector('.status')!;
    el.textContent = t;
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => (el.textContent = ''), 3500);
  }
}
