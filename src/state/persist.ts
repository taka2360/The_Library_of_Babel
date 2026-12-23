import type { LangSetting } from '../i18n';
import { locate, parseAxis, trueRoom, type Far, type Room, type TrueRoom } from '../world/far';

// 位置と設定の保存、共有 URL。

export type QualitySetting = 'auto' | 'low' | 'medium' | 'high' | 'ultra';

export interface Settings {
  lang: LangSetting;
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
  lang: 'auto', headBob: true, fov: 70, sensitivity: 1, volume: 0.7, hud: 'full', quality: 'auto', grain: false, vignette: false, chroma: false,
  flicker: !matchMedia('(prefers-reduced-motion: reduce)').matches,
};

/** 室の中での位置と向き */
export interface Pose { x: number; zz: number; yaw: number; pitch: number }
export interface Place extends Room, Pose {}
/** 室に入ってすぐの、いつもの立ち位置 */
export const DOOR: Pose = { x: -1.2, zz: 1.0, yaw: -0.35, pitch: 0.05 };
export interface BookRef { wall: number; shelf: number; vol: number; page: number }

const KS = 'babel.settings.v1', KP = 'babel.place.v1', KW = 'babel.walked.v1', KF = 'babel.far.v1';

export function loadSettings(): Settings {
  try { return { ...DEFAULT_SETTINGS, ...JSON.parse(localStorage.getItem(KS) || '{}') }; } catch { return { ...DEFAULT_SETTINGS }; }
}
export function saveSettings(s: Settings) { try { localStorage.setItem(KS, JSON.stringify(s)); } catch { /* 保存できない環境 */ } }

/** 前回の場所。遠い一帯の原点が残っていなければ、どこの室か分からないので、ないものとする */
export function loadPlace(): { place: Place; far: Far | null } | null {
  try {
    const p = JSON.parse(localStorage.getItem(KP) || 'null');
    if (!p || !Number.isFinite(p.q)) return null;
    const { far: id, ...place } = p, far = id ? loadFar(id) : null;
    return id && !far ? null : { place, far };
  } catch { return null; }
}
export function savePlace(p: Place, f: Far | null) { try { localStorage.setItem(KP, JSON.stringify(f ? { ...p, far: f.id } : p)); } catch { /* */ } }
export function clearPlace() { try { localStorage.removeItem(KP); } catch { /* */ } }

/** これまでに歩いた距離（m）と、通った室の数 */
export interface Walked { m: number; rooms: number }
export function loadWalked(): Walked {
  try { const w = JSON.parse(localStorage.getItem(KW) || 'null'); if (w && Number.isFinite(w.m) && Number.isFinite(w.rooms)) return w; } catch { /* */ }
  return { m: 0, rooms: 0 };
}
export function saveWalked(w: Walked) { try { localStorage.setItem(KW, JSON.stringify(w)); } catch { /* */ } }

// ── 遠い一帯 ──
// 原点は 61 万桁ほどあるので、歩いているあいだの保存（savePlace）には含めず、移ったときに一度だけ書く。
// 10 進の 4 桁を 1 文字に詰める。
const pack = (s: string) => {
  const neg = s[0] === '-', m = neg ? s.slice(1) : s, d = m.padStart(Math.ceil(m.length / 4) * 4, '0');
  let o = neg ? '-' : '';
  for (let i = 0; i < d.length; i += 4) o += String.fromCharCode(0x100 + Number(d.slice(i, i + 4)));
  return o;
};
const unpack = (s: string) => {
  const neg = s[0] === '-', d: string[] = [];
  for (let i = neg ? 1 : 0; i < s.length; i++) d.push(String(s.charCodeAt(i) - 0x100).padStart(4, '0'));
  return (neg ? '-' : '') + (d.join('').replace(/^0+(?=\d)/, ''));
};
export function saveFar(f: Far | null) {
  try {
    if (f) localStorage.setItem(KF, JSON.stringify({ ...f, q: pack(f.q), r: pack(f.r), z: pack(f.z) }));
    else localStorage.removeItem(KF);
  } catch { try { localStorage.removeItem(KF); } catch { /* */ } }
}
function loadFar(id: number): Far | null {
  try {
    const f = JSON.parse(localStorage.getItem(KF) || 'null');
    return f && f.id === id ? { ...f, q: unpack(f.q), r: unpack(f.r), z: unpack(f.z) } : null;
  } catch { return null; }
}

// ── 共有 URL ──
//   近くの室　　　　　?q= r= z=（座標。10^600 は 1e600 と書く）
//   くじで着いた一帯　?lot=（くじの番号） d=（着いた室からのずれ q_r_z）
//   探した本の一帯　　?find= m= n=（下記） d=
// どれにも、x y a = 室の中の位置と向き、または w s v p = 本と頁 がつく。

const int = (v: string | null) => (v !== null && /^-?\d{1,15}$/.test(v) ? parseInt(v, 10) : null);
const num = (v: string | null) => (v !== null && Number.isFinite(parseFloat(v)) ? parseFloat(v) : null);
const DIGITS = 600, EXPR = 1500; // URL に書く座標の長さの上限（三つの軸の合計）

/** 計算してからでないと場所の決まらない行き先 */
export interface Trip { via: { lot: string } | { find: FindRef }; d: Room; pose: Pose; book: BookRef | null }

export function readUrl(): { place: Place | null; far: Far | null; book: BookRef | null; trip: Trip | null } {
  const u = new URLSearchParams(location.search), none = { place: null, far: null, book: null, trip: null };
  const pose: Pose = { x: num(u.get('x')) ?? DOOR.x, zz: num(u.get('y')) ?? DOOR.zz, yaw: num(u.get('a')) ?? DOOR.yaw, pitch: 0 };
  const w = int(u.get('w')), s = int(u.get('s')), v = int(u.get('v'));
  let book: BookRef | null = null;
  if (w !== null && s !== null && v !== null && w >= 1 && w <= 4 && s >= 1 && s <= 5 && v >= 1 && v <= 32) {
    book = { wall: w - 1, shelf: s - 1, vol: v - 1, page: Math.max(1, Math.min(410, int(u.get('p')) ?? 1)) };
  }
  const m = u.get('d')?.match(/^(-?\d{1,9})_(-?\d{1,9})_(-?\d{1,9})$/), d: Room = m ? { q: +m[1], r: +m[2], z: +m[3] } : { q: 0, r: 0, z: 0 };
  const lot = u.get('lot'), find = readFind();
  if (lot && /^[0-9a-f]{24}$/.test(lot)) return { ...none, trip: { via: { lot }, d, pose, book } };
  if (find && m) return { ...none, trip: { via: { find }, d, pose, book } };
  const t = (['q', 'r', 'z'] as const).map((k) => { const s = u.get(k); return s && /^-?\d/.test(s) ? parseAxis(s, k) : null; });
  if (t.some((x) => !x || 'error' in x)) return none;
  const [q, r, z] = t as { value: string; short: string }[];
  const { room, far } = locate({ q: q.value, r: r.value, z: z.value }, { kind: 'coord', q: q.short, r: r.short, z: z.short });
  return { ...none, place: { q: room.q + d.q, r: room.r + d.r, z: room.z + d.z, ...pose }, far, book };
}

/** 室の URL。book があれば、その本の頁の URL。座標が長すぎて書けないときは null */
export function roomUrl(o: Room, f: Far | null, at: Pose | BookRef): string | null {
  const t = trueRoom(o, f), p: [string, string | number][] = [], length = (a: TrueRoom) => a.q.length + a.r.length + a.z.length;
  if (!f || length(t) <= DIGITS) p.push(['q', t.q], ['r', t.r], ['z', t.z]);
  else {
    const v = f.via;
    if (v.kind === 'lot') p.push(['lot', v.lot]);
    else if (v.kind === 'find') p.push(...findQuery(v.ref));
    else if (length(v) <= EXPR) p.push(['q', v.q], ['r', v.r], ['z', v.z]);
    else return null;
    p.push(['d', `${o.q - f.at.q}_${o.r - f.at.r}_${o.z - f.at.z}`]);
  }
  if ('wall' in at) p.push(['w', at.wall + 1], ['s', at.shelf + 1], ['v', at.vol + 1], ['p', at.page]);
  else p.push(['x', at.x.toFixed(2)], ['y', at.zz.toFixed(2)], ['a', at.yaw.toFixed(2)]);
  return withQuery(p);
}
function withQuery(p: [string, string | number][]) {
  const u = new URL(location.href);
  u.search = `?${new URLSearchParams(p.map(([k, v]) => [k, String(v)]))}`;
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
const findQuery = (f: FindRef): [string, string | number][] => [['find', f.text], ['m', f.mode], ['n', f.seed]];
export const findUrl = (f: FindRef) => withQuery([...findQuery(f), ...(f.page ? [['p', f.page] as [string, number]] : [])]);
