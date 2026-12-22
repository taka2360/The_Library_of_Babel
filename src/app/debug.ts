import type { Player } from '../player/controls';
import { airHere, cellState, census, findCell, force, list, regionAt } from '../world/anomaly';
import type { DriftField } from '../world/drift';
import type { LibraryStreamer } from '../world/streaming';
import type { Whereabouts } from './place';

/** 開発者ツールから使う道具（window.__babel）。parts はそのまま見えるようにする */
export function exposeDebug(player: Player, place: Whereabouts, streamer: LibraryStreamer, drifts: DriftField, parts: Record<string, unknown>) {
  /** その異変のある、近くの室へ移る（__babel.goto('floor.flood') や 'theme.crimson'、'region.moon' など。skip で何番目に近い室か） */
  function goto(id: string, skip = 0) {
    const c = findCell(id, { q: player.q, r: player.r, z: player.z }, skip);
    if (c) place.set({ ...c, x: -3.4, zz: 1.2, yaw: -1.35, pitch: -0.08 });
    return c;
  }
  /** いまの室に、決まった異変だけを出す（__babel.show(['light.hue', { h: 0.6 }], ['floor.flood'])。引数なしで元に戻る） */
  function show(...what: [string, Record<string, unknown>?][]) {
    force(player.q, player.r, player.z, what.length ? what : null);
    streamer.refresh(); drifts.rebase(player.q, player.r, player.z);
    return cellState(player.q, player.r, player.z);
  }
  Object.assign(window, { __babel: { ...parts, player, streamer, drifts, goto, show, list, census, regionAt, cellState, airHere } });
}
