import { t } from '../i18n';
import type { MapTarget } from '../map/MapView';
import { lengthText } from '../map/scale';
import type { Player } from '../player/controls';
import type { Mark } from '../ui/compass';
import { far, trueRoom, way, type Far, type Way } from '../world/far';
import { D, H, P } from '../world/layout';

const HERE = { q: '0', r: '0', z: '0' };
let known: { key: string; w: Way } | null = null;
/** 遠い一帯から見た、はじめの六角形の向き。一帯の中を歩いても変わらないので、一度だけ求める（近いままの軸があるときは、室ごとに） */
function homeward(f: Far, p: Player): Way {
  const at = f.q === '0' || f.r === '0' ? { q: p.q, r: p.r, z: p.z } : f.at, key = `${f.id},${at.q},${at.r},${at.z}`;
  return (known?.key === key ? known : (known = { key, w: way(trueRoom(at, f), HERE) })).w;
}

/** 北から時計回りの向き */
const heading = (w: Pick<Way, 'sx' | 'lx' | 'sz' | 'lz'>) => {
  const m = Math.max(w.lx, w.lz);
  return Math.atan2(w.sx ? w.sx * 10 ** (w.lx - m) : 0, -(w.sz ? w.sz * 10 ** (w.lz - m) : 0));
};
const metres = (d: number) => (d < 1000 ? `${Math.round(d / 10) * 10} m` : `${(d / 1000).toFixed(1)} km`);
/** 弧の字は一行で描くので、上付きの数字は使わない */
const farText = (log: number) => (log < 15 ? lengthText(log) : `10^${Math.floor(log).toLocaleString('en-US')} m`);

/** 方位の弧と足元の盤に載せる目印: はじめの六角形と、探した本 */
export function marks(player: Player, target: MapTarget | null): Mark[] {
  const out: Mark[] = [], x = player.r * P + player.pos.x, z = player.q * D + player.pos.z, d = Math.hypot(x, z), f = far();
  if (f) { const w = homeward(f, player); if (w.sx || w.sz) out.push({ at: heading(w), text: `The First Hexagon　${farText(w.ld)}`, kind: 'home' }); }
  else if (d > 14) out.push({ at: Math.atan2(-x, z), text: `The First Hexagon　${d < 1e6 ? metres(d) : lengthText(Math.log10(d))}`, kind: 'home' });
  if (f?.via.kind === 'find') {
    // 探した本のそばまで来ている
    const dx = f.at.r * P - x, dz = f.at.q * D - z, dy = f.at.z - player.floor;
    if (Math.hypot(dx, dz, dy * H) > 8) out.push({ at: Math.atan2(dx, -dz), text: t('marks.foundAt', metres(Math.hypot(dx, dz)), dy ? t(dy > 0 ? 'floors.up' : 'floors.down', String(Math.abs(dy))) : ''), kind: 'book' });
  } else if (target && (target.sx || target.sz)) out.push({ at: heading(target), text: t('marks.found'), kind: 'book' });
  return out;
}
