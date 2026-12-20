import { normalize, search, libraryReady, SearchResult, LogInfo } from '../book/library';
import { shortCoord, PAGE_CHARS } from '../book/text';
import { P, D, H, ALPHABET } from '../world/layout';
import { lengthText, durationText, sci, WALK_SPEED } from '../map/scale';
import type { FindRef } from '../state/persist';

// 「この文章が書かれた本はどこにあるか」を計算で探す画面。

const css = /* css */ `
#search { position: fixed; inset: 0; z-index: 8; display: none; align-items: center; justify-content: center;
  background: rgba(4,3,2,.62); backdrop-filter: blur(7px) brightness(.5); -webkit-backdrop-filter: blur(7px) brightness(.5);
  color: #d9cfbf; font-family: inherit; }
#search.open { display: flex; animation: rd-in .5s ease; }
#search .box { width: min(760px, 92vw); max-height: 92vh; overflow-y: auto; display: flex; flex-direction: column; gap: 14px; padding: 8px; }
#search h2 { margin: 0; font-weight: 400; font-size: 18px; letter-spacing: .6em; text-align: center; color: #e6dccb; }
#search .lead { font-size: 12px; line-height: 2; letter-spacing: .12em; color: #a99d89; text-align: center; }
#search textarea { width: 100%; box-sizing: border-box; height: 110px; resize: vertical; background: rgba(0,0,0,.45);
  border: 1px solid rgba(217,207,191,.3); color: #e6dccb; font: 14px/1.6 "Courier New", ui-monospace, monospace; padding: 10px 12px; }
#search textarea:focus { outline: none; border-color: rgba(217,207,191,.7); }
#search .norm { font: 12px/1.6 "Courier New", monospace; color: #8c8272; min-height: 1.6em; word-break: break-all; }
#search .notes { font-size: 11px; letter-spacing: .1em; color: #8c7a5c; }
#search .row { display: flex; gap: 18px; align-items: center; flex-wrap: wrap; font-size: 12px; letter-spacing: .12em; color: #b9ad98; }
#search input[type=radio] { accent-color: #b9ad98; }
#search button { background: none; border: 1px solid rgba(217,207,191,.35); color: #d9cfbf; font: 12px inherit; font-family: inherit;
  letter-spacing: .2em; padding: 7px 14px; cursor: pointer; }
#search button:hover:not(:disabled) { border-color: rgba(217,207,191,.85); }
#search button:disabled { opacity: .35; cursor: default; }
#search button.primary { border-color: rgba(217,207,191,.7); padding: 8px 26px; }
#search .status { font-size: 12px; letter-spacing: .15em; color: #b9ad98; min-height: 1.2em; }
#search .result { display: none; border-top: 1px solid rgba(217,207,191,.2); padding-top: 14px; gap: 10px; flex-direction: column; }
#search .result.show { display: flex; }
#search dl { margin: 0; display: grid; grid-template-columns: auto 1fr; gap: 6px 18px; font-size: 12px; letter-spacing: .1em; }
#search dt { color: #8c8272; text-align: right; }
#search dd { margin: 0; color: #e0d6c4; font-family: "Courier New", monospace; letter-spacing: .02em; word-break: break-all; }
#search dd.ja { font-family: inherit; letter-spacing: .1em; }
#search .verify { font-size: 11px; letter-spacing: .1em; color: #8c8272; }
#search .hint { font-size: 11px; letter-spacing: .2em; color: #6f6656; text-align: center; }
`;

export interface Found { ref: FindRef; res: SearchResult; len: number; page: number }

export class SearchUI {
  el: HTMLElement;
  private ta: HTMLTextAreaElement;
  private normEl: HTMLElement;
  private notesEl: HTMLElement;
  private statusEl: HTMLElement;
  private resultEl: HTMLElement;
  private goBtn: HTMLButtonElement;
  private busy = false;
  found: Found | null = null;
  from = { q: 0, r: 0, z: 0 };
  onOpenBook?: (f: Found) => void;
  onShowMap?: (f: Found) => void;
  onShare?: (f: Found) => Promise<boolean>;
  onClose?: () => void;

  constructor() {
    const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);
    this.el = document.createElement('div');
    this.el.id = 'search';
    this.el.innerHTML = `
      <div class="box">
        <h2>書架を探す</h2>
        <div class="lead">25 の記号で書けるあらゆる文章は、この図書館のどこかの本に、すでに書かれている。<br>
          打ち込んだ文章が載っている本の場所を、計算で割り出します。</div>
        <textarea maxlength="3200" spellcheck="false" placeholder="the library is unlimited and cyclical."></textarea>
        <div class="norm"></div>
        <div class="notes"></div>
        <div class="row">
          <label><input type="radio" name="sm" value="contains" checked> その文章を含む本（前後はでたらめな文字）</label>
          <label><input type="radio" name="sm" value="only"> その文章だけが書かれた本（残りは空白）</label>
        </div>
        <div class="row"><button class="primary" data-a="go">探す</button><span class="status"></span></div>
        <div class="result">
          <dl></dl>
          <div class="verify"></div>
          <div class="row">
            <button data-a="open">その本を開く</button>
            <button data-a="map">マップで見る</button>
            <button data-a="another">同じ文章を含む、別の本</button>
            <button data-a="share">URL をコピー</button>
          </div>
        </div>
        <div class="row" style="justify-content:center"><button data-a="close">閉じる（Esc）</button></div>
        <div class="hint">使える記号: ${ALPHABET.slice(0, 22)}　空白　,　.　（j q x z は近い字に置き換えます）</div>
      </div>`;
    document.body.appendChild(this.el);
    this.ta = this.el.querySelector('textarea')!;
    this.normEl = this.el.querySelector('.norm')!;
    this.notesEl = this.el.querySelector('.notes')!;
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
      else if (a === 'map' && this.found) this.onShowMap?.(this.found);
      else if (a === 'share' && this.found) this.onShare?.(this.found).then((ok) => this.status(ok ? 'URL をコピーしました（受け取った人の画面でも、同じ本が計算されます）' : 'コピーできませんでした'));
    }));
    this.preview();
  }

  get isOpen() { return this.el.classList.contains('open'); }

  open() {
    this.el.classList.add('open');
    setTimeout(() => this.ta.focus(), 50);
  }
  close() {
    if (!this.isOpen) return;
    this.el.classList.remove('open');
    this.onClose?.();
  }

  private get mode(): 'contains' | 'only' {
    return (this.el.querySelector('input[name=sm]:checked') as HTMLInputElement).value as 'contains' | 'only';
  }

  private preview() {
    const { text, notes } = normalize(this.ta.value);
    this.normEl.textContent = text ? `図書館の記号では: ${text.length > 240 ? text.slice(0, 240) + '…' : text}` : '';
    this.notesEl.textContent = notes.join('　/　');
    this.goBtn.disabled = this.busy || text.trim().length === 0;
  }

  private status(t: string) { this.statusEl.textContent = t; }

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
    this.status('計算しています…　約 609 万ビットの数を、何度か掛け合わせています');
    try {
      await libraryReady;
      const res = await search(text, mode, seed, this.from);
      const pg = page ?? Math.floor(res.pos / PAGE_CHARS) + 1;
      this.found = { ref: { text, mode, seed }, res, len: text.length, page: pg };
      this.show(this.found);
      this.status(seed > 0 ? `${seed + 1} 冊目の本` : '');
      return this.found;
    } catch (e) {
      this.status('計算に失敗しました: ' + String(e));
      return null;
    } finally {
      this.busy = false; this.preview();
    }
  }

  private show(f: Found) {
    const { res } = f;
    const a = res.addr;
    const local = a.local;
    const wall = Math.floor(local / 160), shelf = Math.floor((local % 160) / 32), vol = local % 32;
    const dist = logHypot([
      axisLog(res.info.dr, P), axisLog(res.info.dq, D), axisLog(res.info.dz, H),
    ]);
    const floors = res.info.dz;
    const floorText = floors.sign === 0 ? '同じ階' : `ここから ${sci(floors.log)} 階${floors.sign > 0 ? '上' : '下'}`;
    const dl = this.resultEl.querySelector('dl')!;
    const row = (k: string, v: string, ja = false) => `<dt>${k}</dt><dd${ja ? ' class="ja"' : ''}>${v}</dd>`;
    dl.innerHTML =
      row('回廊', shortCoord(a.q)) + row('室', shortCoord(a.r)) + row('階', `${shortCoord(a.z)}　<span style="font-family:inherit">${floorText}</span>`) +
      row('本', `第 ${wall + 1} 壁　第 ${shelf + 1} 段　第 ${vol + 1} 巻　·　第 ${f.page} 頁${f.ref.mode === 'contains' ? `、${(res.pos % PAGE_CHARS) + 1} 字目から` : ''}`, true) +
      row('ここから', `${lengthText(dist)}`, true) +
      row('歩いて', durationText(dist - Math.log10(WALK_SPEED)), true);
    this.resultEl.querySelector('.verify')!.textContent =
      `検算: 求めた場所から本文を計算し直し、文章が${res.verified ? '一字残らず一致する' : '一致しない'}ことを確かめました（${(res.ms / 1000).toFixed(1)} 秒）。` +
      `座標の桁数が大きすぎるため、歩いてそこへ行くことはできません。`;
    this.resultEl.classList.add('show');
  }
}

/** 軸ごとの距離 log10(m)。0 なら -∞ */
export function axisLog(l: LogInfo, pitch: number) { return l.sign === 0 ? -Infinity : l.log + Math.log10(pitch); }
export function logHypot(ls: number[]) {
  const m = Math.max(...ls);
  if (!Number.isFinite(m)) return 0;
  let s = 0;
  for (const l of ls) if (Number.isFinite(l)) s += Math.pow(10, 2 * (l - m));
  return m + 0.5 * Math.log10(s);
}
