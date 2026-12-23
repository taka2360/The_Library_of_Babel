import { onLangChange, translate, tx, type TextKey } from '../i18n';
import { bearing, roomName } from '../world/names';
import { hexPath, sigilSvg } from '../world/sigil';
import { locate, parseAddress, parseAxis, type AxisKey, type Far, type Room, type TrueRoom } from '../world/far';
import { Emblem } from './emblem';

// 別の室へ移る画面。座標を打ち込むと、行き先の室の紋章と名が先に見える。くじを引くと、すぐに移る。

export interface Destination { room: Room; far: Far | null; full: TrueRoom }
export type Draw = 'near' | 'any' | 'back' | 'home';

const AXES: [AxisKey, TextKey, TextKey][] = [['r', 'warp.eastWest', 'warp.eastWestSign'], ['q', 'warp.southNorth', 'warp.southNorthSign'], ['z', 'warp.upDown', 'warp.upDownSign']];

export class WarpUI {
  el = document.createElement('div');
  private inputs = {} as Record<AxisKey, HTMLInputElement>;
  private errs = {} as Record<AxisKey, HTMLElement>;
  private goBtn: HTMLButtonElement;
  private emblem: Emblem;
  private dest: Destination | null = null;
  private busy = false;
  onGo?: (d: Destination) => void;
  onDraw?: (d: Draw) => void;
  onClose?: () => void;

  constructor() {
    this.el.id = 'warp';
    this.el.setAttribute('role', 'dialog');
    this.el.setAttribute('data-i18n-label', 'warp.title');
    this.el.innerHTML = `
      <div class="box">
        <div class="ask">
          <h2 ${tx('warp.title')}></h2>
          <p class="lead" ${tx('warp.lead')}></p>
          <form>
            ${AXES.map(([k, name, sign]) => `<div class="axis"><label for="w-${k}"><span ${tx(name)}></span><small ${tx(sign)}></small></label>
              <input id="w-${k}" data-k="${k}" type="text" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="0" aria-describedby="w-${k}-e"><p class="err" id="w-${k}-e"></p></div>`).join('')}
            <p class="note" ${tx('warp.note')}></p>
            <div class="row"><button type="submit" class="btn primary" ${tx('warp.go')}></button><button type="button" class="btn" data-a="close"><span ${tx('common.close')}></span><span class="key" ${tx('common.escKey')}></span></button></div>
          </form>
        </div>
        <div class="answer">
          <div class="seal"><canvas aria-hidden="true"></canvas><div class="dest" aria-live="polite"></div></div>
          <h3 ${tx('warp.elsewhere')}></h3>
          <div class="draws">
            <button data-d="near"><span ${tx('warp.near')}></span><small ${tx('warp.nearNote')}></small></button>
            <button data-d="any"><span ${tx('warp.any')}></span><small ${tx('warp.anyNote')}></small></button>
            <button data-d="back"><span ${tx('warp.back')}></span><small></small></button>
            <button data-d="home"><span ${tx('warp.home')}></span><small ${tx('warp.homeNote')}></small></button>
          </div>
          <p class="status" role="status"></p>
        </div>
      </div>`;
    translate(this.el);
    document.body.append(this.el);
    this.goBtn = this.el.querySelector('.primary')!;
    this.emblem = new Emblem(this.el.querySelector('canvas')!);
    this.emblem.progress = 1;
    for (const [k] of AXES) {
      const i = this.inputs[k] = this.el.querySelector(`#w-${k}`)!;
      this.errs[k] = this.el.querySelector(`#w-${k}-e`)!;
      i.addEventListener('input', () => this.preview());
      i.addEventListener('paste', (e) => {
        const a = parseAddress(e.clipboardData?.getData('text') ?? '');
        if (!a) return;
        e.preventDefault();
        for (const [k] of AXES) this.inputs[k].value = a[k] ?? '';
        this.preview();
      });
    }
    this.el.querySelector('form')!.addEventListener('submit', (e) => { e.preventDefault(); if (this.dest && !this.busy) this.onGo?.(this.dest); });
    this.el.querySelector('[data-a=close]')!.addEventListener('click', () => this.close());
    this.draws.forEach((b) => b.addEventListener('click', () => { if (!this.busy) this.onDraw?.(b.dataset.d as Draw); }));
    this.el.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.code === 'Escape') this.close(); });
    this.el.addEventListener('mousedown', (e) => e.stopPropagation());
    this.preview();
    onLangChange(() => this.preview()); // 欄の下の、読めないわけを書き直す
  }
  private get draws() { return this.el.querySelectorAll<HTMLButtonElement>('[data-d]'); }
  get isOpen() { return this.el.classList.contains('open'); }

  /** back = さっきいた室の名（なければ、戻る釦を出さない） */
  open(back: string | null) {
    const b = this.el.querySelector<HTMLElement>('[data-d=back]')!;
    b.hidden = !back; b.querySelector('small')!.textContent = back;
    this.el.classList.add('open');
    this.status('');
    this.emblem.run(!this.dest);
    if (!document.documentElement.classList.contains('touch')) setTimeout(() => { this.inputs.r.focus(); this.inputs.r.select(); }, 50);
  }
  hide() { this.el.classList.remove('open'); this.emblem.run(false); this.wait(null); }
  close() { if (this.isOpen) { this.hide(); this.onClose?.(); } }

  status(t: string) { this.el.querySelector('.status')!.textContent = t; }
  /** 計算しているあいだ、ほかの行き先を選べないようにする */
  wait(t: string | null) {
    this.busy = t !== null;
    if (t !== null) this.status(t);
    this.draws.forEach((b) => { b.disabled = this.busy; });
    this.goBtn.disabled = this.busy || !this.dest;
  }

  /** 打ち込まれた座標を読み、行き先の紋章と名を見せる */
  private preview() {
    const full = {} as TrueRoom, short = {} as TrueRoom;
    let ok = AXES.some(([k]) => this.inputs[k].value.trim());
    for (const [k] of AXES) {
      const a = parseAxis(this.inputs[k].value, k), bad = 'error' in a;
      this.errs[k].textContent = bad ? a.error : '';
      this.inputs[k].setAttribute('aria-invalid', String(bad));
      if (bad) ok = false; else { full[k] = a.value; short[k] = a.short; }
    }
    this.dest = ok ? { full, ...locate(full, { kind: 'coord', ...short }) } : null;
    this.wait(null); this.status('');
    this.el.classList.toggle('has', ok);
    if (this.isOpen) this.emblem.run(!ok);
    const out = this.el.querySelector('.dest')!;
    if (!this.dest) { out.innerHTML = ''; return; }
    const { room: { q, r, z }, far } = this.dest;
    const n = roomName(q, r, z);
    out.innerHTML = `<svg viewBox="-1.06 -1.06 2.12 2.12" aria-hidden="true"><path class="rim" d="${hexPath(1)}"/>${sigilSvg(q, r, z)}</svg>
      <p class="en">${n.en}</p><p class="at">${n.at}</p><p class="mark">${bearing(q, r, z, far) || 'O'}</p>`;
  }
}
