import { normalize, search, libraryReady, SearchResult } from '../book/library';
import { shortCoord, PAGE_CHARS } from '../book/text';
import { onLangChange, t, translate, tx } from '../i18n';
import { locate, way, type Far, type Room, type TrueRoom } from '../world/far';
import { ALPHABET } from '../world/layout';
import { fullName, roomName } from '../world/names';
import { lengthText, durationText, floorsText, sci, WALK_SPEED, LOG_BOOKS } from '../map/scale';
import { Emblem } from './emblem';
import { roomPlan, shelfElevation } from './plan';
import { supHtml } from './text';
import type { BookRef, FindRef } from '../state/persist';

// 「この文章が書かれた本はどこにあるか」を計算で探す画面。

/** book = 棚の中の位置と頁、room・far = 本のある室（world/far.ts）、mark = 本の中で文章のある所 */
export interface Found { ref: FindRef; res: SearchResult; book: BookRef; room: Room; far: Far | null; mark: { start: number; len: number } }

export class SearchUI {
  el: HTMLElement;
  private ta: HTMLTextAreaElement;
  private normEl: HTMLElement;
  private waitEl: HTMLElement;
  private emblem: Emblem;
  private statusEl: HTMLElement;
  private resultEl: HTMLElement;
  private goBtn: HTMLButtonElement;
  private busy = false;
  found: Found | null = null;
  /** いまいる室 */
  from: TrueRoom = { q: '0', r: '0', z: '0' };
  onWarp?: (f: Found) => void;
  onOpenBook?: (f: Found) => void;
  onShowMap?: (f: Found) => void;
  onShare?: (f: Found) => Promise<boolean>;
  onClose?: () => void;

  constructor() {
    this.el = document.createElement('div');
    this.el.id = 'search';
    this.el.setAttribute('role', 'dialog');
    this.el.setAttribute('data-i18n-label', 'search.title');
    this.el.innerHTML = `
      <div class="box">
        <div class="ask">
          <h2 ${tx('search.title')}></h2>
          <p class="lead" ${tx('search.lead')}></p>
          <textarea maxlength="3200" spellcheck="false" data-i18n-label="search.textAria" placeholder="the library is unlimited and cyclical."></textarea>
          <div class="types" aria-hidden="true">${[...ALPHABET].map((ch) => `<span data-ch="${ch}">${ch === ' ' ? '␣' : ch}</span>`).join('')}</div>
          <div class="norm"></div>
          <div class="modes">
            <label><input type="radio" name="sm" value="contains" checked><span><span ${tx('search.contains')}></span> <small ${tx('search.containsNote')}></small></span></label>
            <label><input type="radio" name="sm" value="only"><span><span ${tx('search.only')}></span> <small ${tx('search.onlyNote')}></small></span></label>
          </div>
          <div class="row go"><button class="btn primary" data-a="go" ${tx('search.go')}></button><button class="btn" data-a="close"><span ${tx('common.close')}></span><span class="key" ${tx('common.escKey')}></span></button></div>
        </div>
        <div class="answer">
          <div class="empty"><canvas aria-hidden="true"></canvas><p role="status"></p></div>
          <div class="result">
            <p class="name"></p>
            <dl class="coords"></dl>
            <div class="shelf" style="--i:3"></div>
            <p class="spot" style="--i:4"></p>
            <dl class="far" style="--i:5"></dl>
            <p class="verify" style="--i:6"></p>
            <div class="row" style="--i:7">
              <button class="btn primary" data-a="open" ${tx('search.open')}></button>
              <button class="btn" data-a="warp" ${tx('search.warp')}></button>
              <button class="btn" data-a="map" ${tx('search.map')}></button>
              <button class="btn" data-a="another" ${tx('search.another')}></button>
              <button class="btn" data-a="share" ${tx('search.share')}></button>
            </div>
            <div class="status" role="status" style="--i:8"></div>
          </div>
        </div>
      </div>`;
    translate(this.el);
    document.body.appendChild(this.el);
    this.ta = this.el.querySelector('textarea')!;
    this.normEl = this.el.querySelector('.norm')!;
    this.waitEl = this.el.querySelector('.empty p')!;
    this.emblem = new Emblem(this.el.querySelector('.empty canvas')!);
    this.emblem.progress = 1;
    this.statusEl = this.el.querySelector('.status')!;
    this.resultEl = this.el.querySelector('.result')!;
    this.goBtn = this.el.querySelector('[data-a=go]')!;
    this.ta.addEventListener('input', () => this.preview());
    this.el.addEventListener('keydown', (e) => {
      e.stopPropagation(); // 歩行やマップのキーに渡さない
      if (e.code === 'Escape') this.close();
      if (e.code === 'Enter' && (e.ctrlKey || e.metaKey)) this.run(0);
    });
    this.el.addEventListener('mousedown', (e) => e.stopPropagation());
    this.el.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => {
      const a = (b as HTMLElement).dataset.a;
      if (a === 'go') this.run(0);
      else if (a === 'close') this.close();
      else if (a === 'another' && this.found) this.run(this.found.ref.seed + 1, this.found.ref.text);
      else if (a === 'open' && this.found) this.onOpenBook?.(this.found);
      else if (a === 'warp' && this.found) this.onWarp?.(this.found);
      else if (a === 'map' && this.found) this.onShowMap?.(this.found);
      else if (a === 'share' && this.found) this.onShare?.(this.found).then((ok) => this.status(t(ok ? 'search.copied' : 'share.failed')));
    }));
    this.preview();
    this.idleText();
    onLangChange(() => {
      this.preview();
      if (this.busy) return;
      this.idleText();
      this.status('');
      if (this.found) this.show(this.found);
    });
  }

  get isOpen() { return this.el.classList.contains('open'); }

  open() {
    this.el.classList.add('open');
    this.emblem.run(true);
    if (this.found) this.distance(this.found); // 前に探したときとは、別の室にいるかもしれない
    // 指で操作しているときは、入力欄に触れるまで画面のキーボードを出さない
    if (!document.documentElement.classList.contains('touch')) setTimeout(() => this.ta.focus(), 50);
  }
  /** 本や立体図へ移るあいだ隠す（onClose は呼ばない） */
  hide() { this.el.classList.remove('open'); this.emblem.run(false); }
  close() {
    if (!this.isOpen) return;
    this.hide();
    this.onClose?.();
  }

  private get mode(): 'contains' | 'only' {
    return (this.el.querySelector('input[name=sm]:checked') as HTMLInputElement).value as 'contains' | 'only';
  }

  private preview() {
    const { text, notes } = normalize(this.ta.value);
    // 打ち込んだとおりに書けるなら何も言わない。置き換えたときだけ、図書館の記号での綴りと理由を見せる
    this.normEl.textContent = '';
    if (notes.length && text) {
      const q = document.createElement('q');
      q.textContent = text.length > 160 ? text.slice(0, 160) + '…' : text;
      this.normEl.append(t('search.inSymbols'), q, ...notes.map((n) => Object.assign(document.createElement('span'), { textContent: n })));
    } else this.normEl.textContent = notes.join('　');
    const used = new Set(text);
    this.el.querySelectorAll<HTMLElement>('.types span').forEach((e) => e.classList.toggle('lit', used.has(e.dataset.ch!)));
    this.goBtn.disabled = this.busy || text.trim().length === 0;
  }

  private status(text: string) { this.statusEl.textContent = text; }
  private idleText() { this.waitEl.innerHTML = supHtml(t('search.idle', sci(LOG_BOOKS, 0).replace('1 × ', ''))); }

  /** URL で渡された検索をそのまま実行する */
  async runRef(f: FindRef) {
    this.ta.value = f.text;
    (this.el.querySelector(`input[value=${f.mode}]`) as HTMLInputElement).checked = true;
    this.preview();
    return this.run(f.seed, undefined, f.page);
  }

  async run(seed: number, fixedText?: string, page?: number): Promise<Found | null> {
    if (this.busy) return null;
    const text = fixedText ?? normalize(this.ta.value).text;
    if (!text.trim()) return null;
    const mode = fixedText ? 'contains' : this.mode;
    if (fixedText) (this.el.querySelector('input[value=contains]') as HTMLInputElement).checked = true;
    this.busy = true; this.preview();
    this.status('');
    this.waitEl.innerHTML = t('search.computing');
    this.el.classList.add('busy');
    try {
      await libraryReady;
      const res = await search(text, mode, seed), l = res.addr.local, len = text.length;
      const book = { wall: Math.floor(l / 160), shelf: Math.floor((l % 160) / 32), vol: l % 32, page: page ?? Math.floor(res.pos / PAGE_CHARS) + 1 };
      const ref: FindRef = { text, mode, seed }, start = mode === 'contains' ? res.pos : 0;
      this.found = { ref, res, book, ...locate(res.addr, { kind: 'find', ref, ...book, start, len }), mark: { start, len } };
      this.show(this.found);
      this.status(seed > 0 ? t('search.nth', seed + 1) : '');
      return this.found;
    } catch (e) {
      console.error('[babel] search', e);
      this.found = null;
      this.el.classList.remove('has');
      this.waitEl.textContent = t('search.failed');
      return null;
    } finally {
      this.busy = false; this.el.classList.remove('busy'); this.preview();
    }
  }

  private show(f: Found) {
    const { res, room } = f, a = res.addr, { wall, shelf, vol, page } = f.book;
    const q = <T extends Element>(c: string) => this.resultEl.querySelector(c) as T;
    // [軸の名, 正の向き, 負の向き, 座標]
    const axes = [['search.eastWest', 'search.east', 'search.west', a.r], ['search.southNorth', 'search.south', 'search.north', a.q], ['search.upDown', 'search.up', 'search.down', a.z]] as const;
    q('.coords').innerHTML = axes.map(([name, plus, minus, v], i) => {
      const { num, digits } = shortCoord(v), k = t(v === '0' ? name : v.startsWith('-') ? minus : plus);
      return `<div style="--i:${i}"><dt>${k}</dt><dd>${num.replace(/[-−]/, '')}</dd><dd class="n">${digits ? t('common.digits', digits.toLocaleString('en-US')) : ''}</dd></div>`;
    }).join('');
    q('.shelf').innerHTML = roomPlan(wall) + shelfElevation(wall, shelf, vol);
    q('.spot').textContent = t('search.page', t('book.spot', wall + 1, shelf + 1, vol + 1), page) + (f.ref.mode === 'contains' ? t('search.fromChar', (res.pos % PAGE_CHARS) + 1) : '');
    q('.name').textContent = fullName(roomName(room.q, room.r, room.z));
    this.distance(f);
    q('.verify').textContent = t(res.verified ? 'search.verified' : 'search.mismatch', (res.ms / 1000).toFixed(1));
    this.el.classList.add('has');
  }

  /** いまいる室からの遠さ */
  private distance(f: Found) {
    const w = way(this.from, f.res.addr);
    this.resultEl.querySelector('.far')!.innerHTML = Number.isFinite(w.ld)
      ? supHtml(`<dt>${t('search.distance')}</dt><dd>${t('search.distanceValue', lengthText(w.ld), floorsText(w, true))}</dd><dt>${t('search.walking')}</dt><dd>${durationText(w.ld - Math.log10(WALK_SPEED))}</dd>`)
      : `<dt>${t('search.distance')}</dt><dd>${t('search.here')}</dd>`;
  }
}
