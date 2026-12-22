// 数の表記。Unicode の上付き数字は字体によって形も高さも揃わず、桁区切りのコンマも沈むので、ふつうの数字を小さくして持ち上げる。

const SUP = '⁰¹²³⁴⁵⁶⁷⁸⁹';
const RUN = /[⁰¹²³⁴⁵⁶⁷⁸⁹⁻](?:[⁰¹²³⁴⁵⁶⁷⁸⁹]|,(?=[⁰¹²³⁴⁵⁶⁷⁸⁹]))*/g;
const plain = (s: string) => [...s].map((ch) => { const i = SUP.indexOf(ch); return i >= 0 ? String(i) : ch === '⁻' ? '−' : ch; }).join('');

/** 上付きの並びを <sup> に */
export const supHtml = (s: string) => s.replace(RUN, (m) => `<sup>${plain(m)}</sup>`);

/** 上付きの並びで分ける */
export function supRuns(s: string): { t: string; up: boolean }[] {
  const out: { t: string; up: boolean }[] = [];
  let at = 0;
  for (const m of s.matchAll(RUN)) {
    if (m.index > at) out.push({ t: s.slice(at, m.index), up: false });
    out.push({ t: plain(m[0]), up: true });
    at = m.index + m[0].length;
  }
  if (at < s.length) out.push({ t: s.slice(at), up: false });
  return out;
}
