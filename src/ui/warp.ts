import { bearing, hexPath, roomName, sigil } from '../world/names';
import { locate, parseAddress, parseAxis, type AxisKey, type Far, type Room, type TrueRoom } from '../world/far';
import { Emblem } from './emblem';

// 別の室へ移る画面。座標を打ち込むと、行き先の室の紋章と名が先に見える。くじを引くと、すぐに移る。

export interface Destination { room: Room; far: Far | null; full: TrueRoom }
export type Draw = 'near' | 'any' | 'back' | 'home';

const AXES: [AxisKey, string, string][] = [['r', '東西', '東が正、西が負'], ['q', '南北', '南が正、北が負'], ['z', '上下', '上が正、下が負']];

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
    this.el.setAttribute('aria-label', '別の室へ');
    this.el.innerHTML = `
      <div class="box">
        <div class="ask">
          <h2>別の室へ</h2>
          <p class="lead">座標は、はじめの六角形から数えた室の数。空けた欄は 0 とみなします。</p>
          <form>
            ${AXES.map(([k, t, sub]) => `<div class="axis"><label for="w-${k}">${t}<small>${sub}</small></label>
              <input id="w-${k}" data-k="${k}" type="text" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="0" aria-describedby="w-${k}-e"><p class="err" id="w-${k}-e"></p></div>`).join('')}
            <p class="note">道標のとおり「E·XII」とも、「-12」「10^100」とも書けます。「E·XII  N·III  A·IV」と貼り付けると、三つの欄に分かれます。</p>
            <div class="row"><button type="submit" class="btn primary">この室へ行く</button><button type="button" class="btn" data-a="close">閉じる<span class="key">（Esc）</span></button></div>
          </form>
        </div>
        <div class="answer">
          <div class="seal"><canvas aria-hidden="true"></canvas><div class="dest" aria-live="polite"></div></div>
          <h3>座標を決めずに</h3>
          <div class="draws">
            <button data-d="near">近くのどこか<small>はじめの六角形から 500 室以内</small></button>
            <button data-d="any">図書館のどこか<small>およそ 61 万桁の座標から、くじで一つ</small></button>
            <button data-d="back">さっきいた室<small></small></button>
            <button data-d="home">はじめの六角形<small>すべての座標の中心</small></button>
          </div>
          <p class="status" role="status"></p>
        </div>
      </div>`;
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
    out.innerHTML = `<svg viewBox="-1.06 -1.06 2.12 2.12" aria-hidden="true"><path class="rim" d="${hexPath(1)}"/><path class="rim2" d="${hexPath(0.91)}"/><path class="cut" d="${sigil(q, r, z)}"/></svg>
      <p class="en">${n.en}</p><p class="at">${n.at}</p><p class="mark">${bearing(q, r, z, far) || 'O'}</p>`;
  }
}
