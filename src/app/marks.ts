import type { MapTarget } from '../map/MapView';
import type { Player } from '../player/controls';
import type { Mark } from '../ui/compass';
import { D, P } from '../world/layout';

/** 方位の帯の目印: はじめの六角形と、探した本 */
export function marks(player: Player, target: MapTarget | null): Mark[] {
  const out: Mark[] = [], x = player.r * P + player.pos.x, z = player.q * D + player.pos.z, d = Math.hypot(x, z);
  if (d > 14) out.push({ at: Math.atan2(-x, z), text: `The First Hexagon　${d < 1000 ? `${Math.round(d / 10) * 10} m` : `${(d / 1000).toFixed(1)} km`}`, kind: 'home' });
  const t = target;
  if (t && (t.sx || t.sz)) {
    const m = Math.max(t.lx, t.lz), e = t.sx ? t.sx * 10 ** (t.lx - m) : 0, s = t.sz ? t.sz * 10 ** (t.lz - m) : 0;
    out.push({ at: Math.atan2(e, -s), text: '探した本', kind: 'book' });
  }
  return out;
}
