import { BookId, spineTitle, shortCoord, localIndex, PAGE_CHARS, BOOK_PAGES } from './text';
import { LINE_CHARS, PAGE_LINES } from '../world/layout';
import { bookText } from './library';

// 本を手に取って読む画面。本文はワーカーが書架の位置から計算する（逆にたどれる写像。babel.worker.ts）。

const css = /* css */ `
#reader { position: fixed; inset: 0; z-index: 8; display: none; align-items: center; justify-content: center;
  background: rgba(4,3,2,.55); backdrop-filter: blur(7px) brightness(.55); -webkit-backdrop-filter: blur(7px) brightness(.55); }
#reader.open { display: flex; animation: rd-in .5s ease; }
@keyframes rd-in { from { opacity: 0; transform: scale(.985); } to { opacity: 1; transform: none; } }
#reader .book { display: flex; flex-direction: column; align-items: center; gap: 1.2vh; }
#reader .meta { font-size: 12px; letter-spacing: .3em; color: #b9ad98; text-align: center; line-height: 1.9; }
#reader .meta .title { font-size: 15px; letter-spacing: .5em; color: #ddd2bf; font-style: italic; }
#reader .page { position: relative; padding: 3.2vh 3.4vw 3.6vh; color: #2a2118;
  background: radial-gradient(ellipse at 45% 40%, #d9ccb1 0%, #cdbd9c 60%, #b5a27e 100%);
  box-shadow: 0 2vh 6vh rgba(0,0,0,.7), inset 0 0 6vh rgba(90,60,20,.35); border-radius: 2px; }
#reader pre { margin: 0; font: min(1.5vh, 1.12vw)/1.32 "Courier New", "Courier", ui-monospace, monospace; letter-spacing: .02em;
  white-space: pre; text-shadow: 0 0 .5px rgba(40,25,10,.4); }
#reader .folio { position: absolute; left: 0; right: 0; bottom: 1.2vh; text-align: center; font: 11px "Courier New", monospace; color: #5b4a35; }
#reader .nav { display: flex; gap: 14px; align-items: center; font-size: 12px; letter-spacing: .2em; color: #b9ad98; }
#reader button { background: none; border: 1px solid rgba(217,207,191,.35); color: #d9cfbf; font: inherit; letter-spacing: .2em;
  padding: 6px 14px; cursor: pointer; }
#reader button:hover { border-color: rgba(217,207,191,.8); }
#reader input { width: 4.5em; background: rgba(0,0,0,.35); border: 1px solid rgba(217,207,191,.35); color: #d9cfbf; font: inherit; text-align: center; padding: 5px; }
#reader mark { background: rgba(120,40,10,.22); color: #1a0d05; box-shadow: 0 0 0 1px rgba(120,40,10,.35); }
#reader .loading { opacity: .5; }
#reader .hint { font-size: 11px; letter-spacing: .2em; color: #8c8272; }
`;

export class Reader {
  el: HTMLElement;
  private pre: HTMLElement;
  private folio: HTMLElement;
  private meta: HTMLElement;
  private input: HTMLInputElement;
  book: BookId | null = null;
  page = 1;
  onClose?: () => void;
  onTurn?: () => void;
  onShare?: () => Promise<boolean>;
  /** 検索で見つけた箇所（本の中の通し文字位置） */
  highlight: { start: number; len: number } | null = null;
  private text: string | null = null;
  private token = 0;

  constructor() {
    const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);
    this.el = document.createElement('div');
    this.el.id = 'reader';
    this.el.innerHTML = `
      <div class="book">
        <div class="meta"></div>
        <div class="page"><pre></pre><div class="folio"></div></div>
        <div class="nav">
          <button data-a="first">«</button><button data-a="prev">‹ 前の頁</button>
          <span><input type="number" min="1" max="${BOOK_PAGES}"> / ${BOOK_PAGES}</span>
          <button data-a="next">次の頁 ›</button><button data-a="last">»</button>
          <button data-a="close">本を戻す</button>
        </div>
        <div class="nav"><button data-a="share">この頁の URL をコピー</button><span class="status"></span></div>
        <div class="hint">← → 頁をめくる · E / Esc 本を戻す</div>
      </div>`;
    document.body.appendChild(this.el);
    this.pre = this.el.querySelector('pre')!;
    this.folio = this.el.querySelector('.folio')!;
    this.meta = this.el.querySelector('.meta')!;
    this.input = this.el.querySelector('input')!;
    this.el.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => {
      const a = (b as HTMLElement).dataset.a;
      if (a === 'close') this.close();
      else if (a === 'share') this.onShare?.().then((ok) => this.flash(ok ? 'コピーしました' : 'コピーできませんでした'));
      else if (a === 'first') this.go(1);
      else if (a === 'last') this.go(BOOK_PAGES);
      else if (a === 'prev') this.go(this.page - 1);
      else if (a === 'next') this.go(this.page + 1);
    }));
    this.input.addEventListener('change', () => this.go(parseInt(this.input.value, 10) || 1));
    this.input.addEventListener('keydown', (e) => e.stopPropagation());
    addEventListener('keydown', (e) => {
      if (!this.isOpen) return;
      if (e.code === 'ArrowRight' || e.code === 'KeyD') this.go(this.page + 1);
      else if (e.code === 'ArrowLeft' || e.code === 'KeyA') this.go(this.page - 1);
      else if (e.code === 'Home') this.go(1);
      else if (e.code === 'End') this.go(BOOK_PAGES);
      else if (e.code === 'Escape' || e.code === 'KeyE') this.close();
    });
  }

  private flash(t: string) {
    const el = this.el.querySelector('.status') as HTMLElement;
    el.textContent = t;
    setTimeout(() => { el.textContent = ''; }, 2500);
  }

  get isOpen() { return this.book !== null; }

  open(b: BookId, page = 1, highlight: { start: number; len: number } | null = null) {
    this.book = b;
    this.highlight = highlight;
    this.text = null;
    this.el.classList.add('open');
    this.meta.innerHTML =
      `<div class="title">${spineTitle(b)}</div>` +
      `回廊 ${shortCoord(b.q)}　室 ${shortCoord(b.r)}　階 ${shortCoord(b.z)}　·　第 ${b.wall + 1} 壁　第 ${b.shelf + 1} 段　第 ${b.vol + 1} 巻`;
    this.page = Math.max(1, Math.min(BOOK_PAGES, Math.round(page)));
    this.input.value = String(this.page);
    this.folio.textContent = String(this.page);
    this.pre.textContent = '\n'.repeat(PAGE_LINES / 2 - 1) + ' '.repeat(LINE_CHARS / 2 - 4) + '……';
    this.pre.classList.add('loading');
    const tk = ++this.token;
    bookText({ q: String(b.q), r: String(b.r), z: String(b.z), local: localIndex(b) }).then((t) => {
      if (tk !== this.token || !this.book) return;
      this.text = t;
      this.pre.classList.remove('loading');
      this.go(this.page, true);
    });
  }

  go(p: number, silent = false) {
    if (!this.book) return;
    p = Math.max(1, Math.min(BOOK_PAGES, Math.round(p)));
    if (p === this.page && !silent) return;
    this.page = p;
    this.folio.textContent = String(p);
    if (this.text) this.pre.innerHTML = this.render(p);
    this.input.value = String(p);
    if (!silent) this.onTurn?.();
  }

  /** 1 頁 = 40 行 × 80 字。見つけた箇所には印をつける（文字は 25 記号だけなので HTML の特殊文字は出てこない） */
  private render(p: number) {
    const t = this.text!;
    const s0 = (p - 1) * PAGE_CHARS;
    const h = this.highlight;
    const lines: string[] = [];
    for (let l = 0; l < PAGE_LINES; l++) {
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
    this.el.classList.remove('open');
    this.pre.textContent = '';
    this.onClose?.();
  }
}
