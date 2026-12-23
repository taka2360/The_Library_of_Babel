import { BookId, spineTitle, localIndex, PAGE_CHARS, BOOK_PAGES } from './text';
import { t, translate, tx } from '../i18n';
import { ALPHABET, LINE_CHARS, PAGE_LINES } from '../world/layout';
import { bookText } from './library';
import { trueRoom } from '../world/far';
import { preparePaper, preparePaperIdly } from '../ui/paper';
import { bookplate, bookRoom, bookSpot } from '../ui/bookplate';

// 本を手に取って読む画面。本文はワーカーが書架の位置から計算する（逆にたどれる写像。babel.worker.ts）。
// 広い窓では見開き（左が偶数頁、右が奇数頁）、縦長の窓では一頁ずつ。見返しはマーブル紙で、蔵書票を貼る（ui/bookplate.ts）。

const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const wide = matchMedia('(min-aspect-ratio: 4/3)');
const FLIP_MS = 720;
const PAGE = '<pre></pre><div class="folio"></div><div class="plate"></div>';

/** まだ計算の済んでいない頁を埋める、でたらめな文字 */
function noise(lines: number) {
  let s = '';
  for (let i = 0; i < lines; i++) {
    for (let k = 0; k < LINE_CHARS; k++) s += ALPHABET[Math.floor(Math.random() * ALPHABET.length)];
    if (i < lines - 1) s += '\n';
  }
  return s;
}

export class Reader {
  el: HTMLElement;
  private left: HTMLElement;
  private right: HTMLElement;
  private leaf: HTMLElement;
  private meta: HTMLElement;
  private input: HTMLInputElement;
  private scrub: HTMLInputElement;
  book: BookId | null = null;
  page = 1;
  onClose?: () => void;
  onTurn?: () => void;
  onShare?: () => Promise<boolean>;
  /** 検索で見つけた箇所（本の中の通し文字位置） */
  highlight: { start: number; len: number } | null = null;
  private text: string | null = null;
  private token = 0;
  private turn: { anim: Animation; at: number } | null = null;
  private settle = 0;

  constructor() {
    this.el = document.createElement('div');
    this.el.id = 'reader';
    this.el.tabIndex = -1;
    this.el.setAttribute('role', 'dialog');
    this.el.setAttribute('data-i18n-label', 'reader.title');
    this.el.innerHTML = `
      <div class="meta"></div>
      <div class="desk"><div class="tome">
        <div class="cover"></div><div class="edge l"></div><div class="edge r"></div>
        <div class="page verso">${PAGE}</div><div class="page recto">${PAGE}</div>
        <div class="leaf"><div class="page front">${PAGE}</div><div class="page back">${PAGE}</div></div>
        <div class="ribbon"></div>
      </div></div>
      <div class="nav">
        <button class="btn" data-a="prev" ${tx('reader.prev')}></button>
        <input class="scrub" type="range" min="1" max="${BOOK_PAGES}" step="1" data-i18n-label="reader.pick">
        <span class="count"><input type="number" min="1" max="${BOOK_PAGES}" data-i18n-label="reader.number"> / ${BOOK_PAGES} <span ${tx('reader.pages')}></span></span>
        <button class="btn" data-a="next" ${tx('reader.next')}></button>
        <button class="btn" data-a="share" ${tx('reader.share')}></button>
        <button class="btn" data-a="close"><span ${tx('reader.close')}></span><span class="key" ${tx('reader.closeKey')}></span></button>
      </div>
      <div class="status" role="status"></div>`;
    translate(this.el);
    document.body.appendChild(this.el);
    const q = <T extends HTMLElement>(s: string) => this.el.querySelector(s) as T;
    this.left = q('.verso'); this.right = q('.recto'); this.leaf = q('.leaf');
    this.meta = q('.meta'); this.input = q('input[type=number]'); this.scrub = q('.scrub');
    this.el.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => {
      const a = b.dataset.a;
      if (a === 'close') this.close();
      else if (a === 'share') this.onShare?.().then((ok) => this.flash(t(ok ? 'reader.copied' : 'reader.copyFailed')));
      else this.step(a === 'next' ? 1 : -1);
    }));
    this.fingers(q('.tome'));
    this.input.addEventListener('change', () => this.go(parseInt(this.input.value, 10) || 1));
    this.scrub.addEventListener('input', () => this.go(Number(this.scrub.value)));
    for (const i of [this.input, this.scrub]) i.addEventListener('keydown', (e) => { if (e.code !== 'Escape') e.stopPropagation(); });
    addEventListener('keydown', (e) => {
      if (!this.isOpen) return;
      if (e.code === 'ArrowRight' || e.code === 'KeyD') this.step(1);
      else if (e.code === 'ArrowLeft' || e.code === 'KeyA') this.step(-1);
      else if (e.code === 'Home') this.go(1);
      else if (e.code === 'End') this.go(BOOK_PAGES);
      else if (e.code === 'Escape' || e.code === 'KeyE') this.close();
    });
    wide.addEventListener('change', () => { this.layout(); if (this.isOpen) { this.land(); this.spread(); } });
    this.layout();
    preparePaperIdly();
  }

  /** 指ではらうと頁をめくり、軽く叩くと字を拡大する（拡大中は、なぞって頁の中を動く） */
  private fingers(tome: HTMLElement) {
    let from: { x: number; y: number; t: number } | null = null;
    this.el.addEventListener('touchstart', (e) => {
      const p = e.touches[0];
      from = e.touches.length === 1 && tome.contains(e.target as Node) ? { x: p.clientX, y: p.clientY, t: e.timeStamp } : null;
    }, { passive: true });
    this.el.addEventListener('touchend', (e) => {
      if (!from) return;
      const p = e.changedTouches[0], dx = p.clientX - from.x, dy = p.clientY - from.y, ms = e.timeStamp - from.t;
      const zoomed = this.el.classList.contains('zoom');
      if (Math.hypot(dx, dy) < 10 && ms < 300) this.zoom(!zoomed, p.clientX, p.clientY);
      else if (!zoomed && Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy) * 1.5) this.step(dx < 0 ? 1 : -1);
      from = null;
    });
  }
  private zoom(on: boolean, x = 0, y = 0) {
    const tome = this.el.querySelector('.tome') as HTMLElement, box = tome.parentElement!, a = tome.getBoundingClientRect();
    const u = (x - a.left) / a.width, v = (y - a.top) / a.height;
    this.el.classList.toggle('zoom', on);
    if (!on) { box.scrollTo(0, 0); return; }
    // 叩いた所が、指の下に残るように
    const b = tome.getBoundingClientRect();
    box.scrollBy(b.left + b.width * u - x, b.top + b.height * v - y);
  }

  private layout() { this.el.classList.toggle('single', !wide.matches); }

  private status(text: string) { this.el.querySelector('.status')!.textContent = text; }
  private flash(text: string) {
    this.status(text);
    setTimeout(() => this.status(''), 2500);
  }

  get isOpen() { return this.book !== null; }

  open(b: BookId, page = 1, highlight: { start: number; len: number } | null = null) {
    preparePaper();
    this.land();
    this.book = b;
    this.highlight = highlight;
    this.text = null;
    this.zoom(false);
    this.status('');
    this.el.classList.add('open');
    this.el.focus({ preventScroll: true });
    const { name, mark } = bookRoom(b);
    this.meta.innerHTML = `<span class="title">${spineTitle(b)}</span><span class="room">${name}　${mark}</span><span class="room">${bookSpot(b)}</span>`;
    const plate = bookplate(b);
    this.el.querySelectorAll('.plate').forEach((p) => { p.innerHTML = plate; });
    this.page = Math.max(1, Math.min(BOOK_PAGES, Math.round(page)));
    this.spread();
    const tk = ++this.token;
    this.scramble(tk);
    bookText({ ...trueRoom(b, b.far), local: localIndex(b) }).then((body) => {
      if (tk !== this.token || !this.book) return;
      this.text = body;
      this.settle = performance.now();
      if (reduced.matches) this.spread();
    }, (e) => {
      console.error('[babel] book', e);
      if (tk !== this.token || !this.book) return;
      this.token++; // うごめく文字を止める
      this.spread();
      this.status(t('reader.textFailed'));
    });
  }

  /** 計算が済むまで、でたらめな文字がうごめく。済むと、上の行から本文に定まっていく */
  private scramble(tk: number) {
    if (reduced.matches) return;
    let last = 0;
    const tick = (now: number) => {
      if (tk !== this.token || !this.book) return;
      if (now - last > 90) {
        last = now;
        const done = this.text ? Math.floor(((now - this.settle) / 620) * PAGE_LINES) : 0;
        if (done >= PAGE_LINES) { if (!this.turn) this.spread(); return; }
        if (!this.turn) for (const el of [this.left, this.right]) {
          const p = Number(el.dataset.p);
          if (p < 1 || p > BOOK_PAGES) continue;
          const pre = el.querySelector('pre')!;
          const real = done > 0 ? this.render(p, done) + '\n' : '';
          pre.innerHTML = `${real}<span style="opacity:.34">${noise(PAGE_LINES - Math.max(0, done))}</span>`;
        }
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  /** いまの頁を含む見開きの [左, 右]。0 と 411 は見返し */
  private pair(p = this.page): [number, number] { return wide.matches ? [p - (p % 2), p - (p % 2) + 1] : [0, p]; }

  private fill(el: HTMLElement, p: number) {
    const real = p >= 1 && p <= BOOK_PAGES;
    el.dataset.p = String(p);
    el.classList.toggle('end', !real);
    el.classList.toggle('fin', p > BOOK_PAGES);
    el.querySelector('.folio')!.textContent = String(p);
    el.querySelector('pre')!.innerHTML = real && this.text ? this.render(p) : '';
  }

  /** 二つの頁・小口の厚み・番号を、いまの頁に合わせる */
  private spread() {
    const [l, r] = this.pair();
    this.fill(this.left, l); this.fill(this.right, r);
    this.gauge();
  }
  private gauge() {
    const f = (this.page - 1) / (BOOK_PAGES - 1);
    (this.el.querySelector('.edge.l') as HTMLElement).style.setProperty('--w', `${0.2 + 1.4 * f}em`);
    (this.el.querySelector('.edge.r') as HTMLElement).style.setProperty('--w', `${0.2 + 1.4 * (1 - f)}em`);
    this.input.value = this.scrub.value = String(this.page);
    this.scrub.style.setProperty('--p', `${f * 100}%`);
    const r = this.pair()[1];
    (this.el.querySelector('[data-a=prev]') as HTMLButtonElement).disabled = r <= 1;
    (this.el.querySelector('[data-a=next]') as HTMLButtonElement).disabled = r >= BOOK_PAGES;
  }

  /** めくりかけの頁を、めくり終えたことにする */
  private land() {
    if (!this.turn) return;
    const { anim } = this.turn;
    this.turn = null;
    anim.onfinish = null; anim.cancel();
    this.leaf.style.display = 'none';
    if (this.book) this.spread();
  }

  /** 一枚めくる（見開きなら二頁ぶん） */
  private step(d: 1 | -1) {
    const [l] = this.pair();
    if (!wide.matches) this.go(this.page + d);
    else if (d > 0) { if (l + 2 <= BOOK_PAGES) this.go(l + 2); }
    else this.go(l - 2);
  }

  go(p: number) {
    if (!this.book) return;
    p = Math.max(1, Math.min(BOOK_PAGES, Math.round(p)));
    if (p === this.page) { this.input.value = String(p); return; }
    const from = this.pair(), to = this.pair(p), fwd = p > this.page, now = performance.now();
    const rush = !!this.turn && now - this.turn.at < 240; // 続けざまにめくるときは、動きを省く
    this.land();
    this.page = p;
    if (from[1] === to[1]) { this.gauge(); return; }
    this.onTurn?.();
    if (rush || reduced.matches || !this.text) { this.spread(); return; }
    this.flip(from, to, fwd);
  }

  private flip(from: [number, number], to: [number, number], fwd: boolean) {
    const single = !wide.matches, dir = fwd ? 'fwd' : 'bwd';
    const front = this.leaf.querySelector('.front') as HTMLElement, back = this.leaf.querySelector('.back') as HTMLElement;
    front.className = `page front ${dir}`; back.className = `page back ${dir}`;
    this.leaf.className = `leaf ${single ? 'fwd' : dir}`;
    // 一頁ずつのときは、綴じ目が左にある。戻るときは、めくった頁が戻ってくる
    if (single) { front.className = 'page front fwd'; back.className = 'page back fwd'; }
    if (fwd) { this.fill(front, from[1]); this.fill(back, single ? 0 : to[0]); this.fill(this.right, to[1]); }
    else if (single) { this.fill(front, to[1]); this.fill(back, 0); }
    else { this.fill(front, from[0]); this.fill(back, to[1]); this.fill(this.left, to[0]); }
    this.leaf.style.display = 'block';
    const end = single || fwd ? -180 : 180;
    const deg = single && !fwd ? [end, 0] : [0, end];
    const anim = this.leaf.animate([{ transform: `rotateY(${deg[0]}deg)` }, { transform: `rotateY(${deg[1]}deg)` }], { duration: FLIP_MS, easing: 'cubic-bezier(.45,.05,.25,1)', fill: 'both' });
    for (const el of [front, back]) el.animate([{ filter: 'brightness(1)' }, { filter: 'brightness(.55)' }, { filter: 'brightness(1)' }], { duration: FLIP_MS, easing: 'ease-in-out' });
    this.turn = { anim, at: performance.now() };
    this.gauge();
    anim.onfinish = () => this.land();
  }

  /** 1 頁 = 40 行 × 80 字。見つけた箇所には印をつける（文字は 25 記号だけなので HTML の特殊文字は出てこない） */
  private render(p: number, upto = PAGE_LINES) {
    const t = this.text!;
    const s0 = (p - 1) * PAGE_CHARS;
    const h = this.highlight;
    const lines: string[] = [];
    for (let l = 0; l < upto; l++) {
      const a = s0 + l * LINE_CHARS, b = a + LINE_CHARS;
      const line = t.slice(a, b);
      if (h && h.start < b && h.start + h.len > a) {
        const i0 = Math.max(0, h.start - a), i1 = Math.min(LINE_CHARS, h.start + h.len - a);
        lines.push(line.slice(0, i0) + '<mark>' + line.slice(i0, i1) + '</mark>' + line.slice(i1));
      } else lines.push(line);
    }
    return lines.join('\n');
  }

  close() {
    if (!this.book) return;
    this.token++;
    this.text = null;
    this.book = null;
    this.land();
    this.el.classList.remove('open');
    this.onClose?.();
  }
}
