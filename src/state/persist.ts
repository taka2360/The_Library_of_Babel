// 位置と設定の保存、共有 URL。

export type QualitySetting = 'auto' | 'low' | 'medium' | 'high' | 'ultra';

export interface Settings {
  headBob: boolean;
  fov: number;
  sensitivity: number;
  volume: number;
  quality: QualitySetting;
  grain: boolean;
  vignette: boolean;
  chroma: boolean;
  /** ランプの揺らぎと、回廊を渡る翳り */
  flicker: boolean;
  /** 館内の表示の多さ */
  hud: 'full' | 'light' | 'off';
}
export const DEFAULT_SETTINGS: Settings = {
  headBob: true, fov: 70, sensitivity: 1, volume: 0.7, hud: 'full', quality: 'auto', grain: false, vignette: false, chroma: false,
  flicker: !matchMedia('(prefers-reduced-motion: reduce)').matches,
};

export interface Place { q: number; r: number; z: number; x: number; zz: number; yaw: number; pitch: number }
export interface BookRef { wall: number; shelf: number; vol: number; page: number }

const KS = 'babel.settings.v1', KP = 'babel.place.v1', KW = 'babel.walked.v1';

export function loadSettings(): Settings {
  try { return { ...DEFAULT_SETTINGS, ...JSON.parse(localStorage.getItem(KS) || '{}') }; } catch { return { ...DEFAULT_SETTINGS }; }
}
export function saveSettings(s: Settings) { try { localStorage.setItem(KS, JSON.stringify(s)); } catch { /* 保存できない環境 */ } }

export function loadPlace(): Place | null {
  try { const p = JSON.parse(localStorage.getItem(KP) || 'null'); return p && Number.isFinite(p.q) ? p : null; } catch { return null; }
}
export function savePlace(p: Place) { try { localStorage.setItem(KP, JSON.stringify(p)); } catch { /* */ } }
export function clearPlace() { try { localStorage.removeItem(KP); } catch { /* */ } }

/** これまでに歩いた距離（m）と、通った室の数 */
export interface Walked { m: number; rooms: number }
export function loadWalked(): Walked {
  try { const w = JSON.parse(localStorage.getItem(KW) || 'null'); if (w && Number.isFinite(w.m) && Number.isFinite(w.rooms)) return w; } catch { /* */ }
  return { m: 0, rooms: 0 };
}
export function saveWalked(w: Walked) { try { localStorage.setItem(KW, JSON.stringify(w)); } catch { /* */ } }

const int = (v: string | null) => (v !== null && /^-?\d+$/.test(v) ? parseInt(v, 10) : null);
const num = (v: string | null) => (v !== null && Number.isFinite(parseFloat(v)) ? parseFloat(v) : null);
const clampI = (v: number) => Math.max(-2_000_000_000, Math.min(2_000_000_000, v));

/** URL の ?q=&r=&z=（＋ x, y, a = 位置と向き、w, s, v, p = 本と頁） */
export function readUrl(): { place: Place | null; book: BookRef | null } {
  const u = new URLSearchParams(location.search);
  const q = int(u.get('q')), r = int(u.get('r')), z = int(u.get('z'));
  if (q === null || r === null || z === null) return { place: null, book: null };
  const place: Place = {
    q: clampI(q), r: clampI(r), z: clampI(z),
    x: num(u.get('x')) ?? -1.2, zz: num(u.get('y')) ?? 1.0, yaw: num(u.get('a')) ?? -0.35, pitch: 0,
  };
  const w = int(u.get('w')), s = int(u.get('s')), v = int(u.get('v'));
  let book: BookRef | null = null;
  if (w !== null && s !== null && v !== null && w >= 1 && w <= 4 && s >= 1 && s <= 5 && v >= 1 && v <= 32) {
    book = { wall: w - 1, shelf: s - 1, vol: v - 1, page: Math.max(1, Math.min(410, int(u.get('p')) ?? 1)) };
  }
  return { place, book };
}

export function placeUrl(p: Place): string {
  const u = new URL(location.href);
  u.search = `?q=${p.q}&r=${p.r}&z=${p.z}&x=${p.x.toFixed(2)}&y=${p.zz.toFixed(2)}&a=${p.yaw.toFixed(2)}`;
  u.hash = '';
  return u.toString();
}
export function bookUrl(q: number, r: number, z: number, b: BookRef): string {
  const u = new URL(location.href);
  u.search = `?q=${q}&r=${r}&z=${z}&w=${b.wall + 1}&s=${b.shelf + 1}&v=${b.vol + 1}&p=${b.page}`;
  u.hash = '';
  return u.toString();
}

export async function copyText(t: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(t); return true; } catch {
    try {
      const ta = document.createElement('textarea'); ta.value = t; document.body.appendChild(ta); ta.select();
      const ok = document.execCommand('copy'); ta.remove(); return ok;
    } catch { return false; }
  }
}

// ── 検索の共有 ──
// 見つかった本の座標は数十万桁あり URL に入らない。けれど検索は決定論的なので、
// 「探した文章・探し方・何冊目か」を渡せば、受け取った側で同じ本にたどり着ける。
export interface FindRef { text: string; mode: 'contains' | 'only'; seed: number; page?: number }

export function readFind(): FindRef | null {
  const u = new URLSearchParams(location.search);
  const text = u.get('find');
  if (!text) return null;
  return {
    text: text.slice(0, 3200),
    mode: u.get('m') === 'only' ? 'only' : 'contains',
    seed: Math.max(0, int(u.get('n')) ?? 0),
    page: int(u.get('p')) ?? undefined,
  };
}
export function findUrl(f: FindRef): string {
  const u = new URL(location.href);
  const sp = new URLSearchParams({ find: f.text, m: f.mode, n: String(f.seed) });
  if (f.page) sp.set('p', String(f.page));
  u.search = '?' + sp.toString();
  u.hash = '';
  return u.toString();
}
