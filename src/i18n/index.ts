import { en } from './en';
import { ja, type Messages } from './ja';

// 画面の言葉。原本は ja.ts で、ほかの言語は同じ型に合わせる（訳し忘れは型の誤りになる）。
// DOM の文字は data-i18n 属性に鍵を書いておけば、言語を切り替えたときに差し替わる。
// キャンバスに描く字は、描くたびに t() を引く。作り置きしている画面は onLangChange で描き直す。
// 室の名・区域の名・道標・蔵書票は、館の意匠として英語とラテン語のままにする（names.ts・plate.ts・bookplate.ts）。

export type Lang = 'ja' | 'en';
/** auto = ブラウザの言語に合わせる */
export type LangSetting = 'auto' | Lang;
export type Key = keyof Messages;
/** 引数のいらない鍵（data-i18n に書けるもの） */
export type TextKey = { [K in Key]: Messages[K] extends string ? K : never }[Key];
type Args<K extends Key> = Messages[K] extends (...a: infer A) => string ? A : [];

const DICTS: Record<Lang, Messages> = { ja, en };

/** ブラウザの言語の並びで、先に現れた方。どちらもなければ英語 */
function preferred(): Lang {
  for (const l of typeof navigator === 'undefined' ? [] : (navigator.languages ?? [navigator.language])) {
    const two = l.slice(0, 2).toLowerCase();
    if (two === 'ja' || two === 'en') return two;
  }
  return 'en';
}

let current: Lang = preferred();
const listeners: (() => void)[] = [];

export const lang = () => current;

export function t<K extends Key>(key: K, ...args: Args<K>): string {
  const m = DICTS[current][key] as string | ((...a: unknown[]) => string);
  return typeof m === 'string' ? m : m(...args);
}

/** テンプレートに書く属性 */
export const tx = (key: TextKey) => `data-i18n="${key}"`;

const BINDINGS: [string, (e: Element, text: string) => void][] = [
  ['data-i18n', (e, text) => { e.textContent = text; }],
  ['data-i18n-label', (e, text) => e.setAttribute('aria-label', text)],
  ['data-i18n-title', (e, text) => e.setAttribute('title', text)],
];

/** root とその中の data-i18n を、いまの言語にする */
export function translate(root: Element) {
  for (const [attr, set] of BINDINGS) {
    const apply = (e: Element) => set(e, t(e.getAttribute(attr) as TextKey));
    if (root.hasAttribute(attr)) apply(root);
    root.querySelectorAll(`[${attr}]`).forEach(apply);
  }
}

export function setLang(setting: LangSetting) {
  current = setting === 'ja' || setting === 'en' ? setting : preferred();
  const html = document.documentElement;
  html.lang = current;
  html.classList.add('i18n'); // それまでは data-i18n の字を隠している（index.html の原文が一瞬見えないように）
  document.title = t('app.title');
  translate(html);
  listeners.forEach((f) => f());
}

/** setLang のたびに呼ばれる */
export const onLangChange = (f: () => void) => { listeners.push(f); };
