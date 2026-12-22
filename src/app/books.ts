import type { Ambience } from '../audio/ambience';
import type { Hit } from '../book/picking';
import type { Reader } from '../book/reader';
import type { MapView } from '../map/MapView';
import type { Player } from '../player/controls';
import { bookUrl, copyText, findUrl, type BookRef, type FindRef } from '../state/persist';
import type { Hud } from '../ui/hud';
import { axisLog, logHypot, type Found, type SearchUI } from '../ui/search';
import type { TitleUI } from '../ui/title';
import { D, H, P } from '../world/layout';
import type { Session } from './session';

// 本・検索・立体図を開くことと、閉じたときの戻り先。

export interface BookDeskParts { player: Player; reader: Reader; search: SearchUI; map: MapView; title: TitleUI; hud: Hud; audio: Ambience; session: Session }

export class BookDesk {
  /** 視線の先の本 */
  hover: Hit | null = null;
  /** 本やマップを閉じたときに検索画面へ戻るか */
  private returnToSearch = false;
  /** いま開いている本が検索で見つけたものなら、その検索 */
  private find: FindRef | null = null;
  private searchFromTitle = false;

  constructor(private o: BookDeskParts) {
    const { reader, search, map, title, audio, session } = o;
    reader.onTurn = () => audio.page();
    reader.onShare = () => {
      const b = reader.book!;
      if (this.find) return copyText(findUrl({ ...this.find, page: reader.page }));
      return copyText(bookUrl(Number(b.q), Number(b.r), Number(b.z), { wall: b.wall, shelf: b.shelf, vol: b.vol, page: reader.page }));
    };
    reader.onClose = () => { audio.thump(0.7); this.find = null; this.back(); };
    search.onOpenBook = (f) => this.openFound(f);
    search.onShowMap = (f) => {
      this.aim(f);
      this.returnToSearch = true;
      search.hide();
      session.setMode('map');
      map.open();
      map.focusTarget();
    };
    search.onShare = (f) => copyText(findUrl({ ...f.ref, page: f.page }));
    search.onClose = () => { if (this.searchFromTitle) { session.setMode('walk'); title.show(true); } else session.resume(); };
    // 層が変わるたび、遠くで頁をめくる音
    map.onChapter = () => audio.page(1.2, 0);
    map.onClose = () => this.back();
  }

  /** 閉じたら、検索の結果か、館内へ */
  private back() {
    const { session, search } = this.o;
    if (this.returnToSearch) { this.returnToSearch = false; session.setMode('search'); search.open(); return; }
    session.resume();
  }

  open(h: Hit) {
    const { player, reader, audio, hud, session } = this.o;
    session.setMode('reading');
    this.find = null;
    this.returnToSearch = false;
    reader.open({ q: player.q + h.dq, r: player.r + h.dr, z: player.z, wall: h.wall, shelf: h.shelf, vol: h.vol });
    audio.thump(0.5);
    setTimeout(() => audio.page(), 160);
    hud.book(null);
  }

  openSearch() {
    const { player, search, title, session } = this.o;
    this.searchFromTitle = title.visible;
    search.from = { q: player.q, r: player.r, z: player.floor };
    title.show(false);
    session.setMode('search');
    search.open();
  }

  openMap() {
    const { map, title, audio, session } = this.o;
    title.show(false); session.setMode('map'); map.open(); audio.page();
  }

  /** 共有された本を開く（いる室は、その本の室） */
  openShared(b: BookRef) {
    const { player, reader, title, audio, session } = this.o;
    title.show(false);
    session.setMode('reading');
    reader.open({ q: player.q, r: player.r, z: player.z, wall: b.wall, shelf: b.shelf, vol: b.vol }, b.page);
    audio.thump(0.5);
  }
  /** 共有された検索を計算して、本を開く */
  runShared(f: FindRef) {
    this.o.title.show(false);
    this.openSearch();
    this.o.search.runRef(f).then((found) => { if (found) this.openFound(found); });
  }

  private openFound(f: Found) {
    this.aim(f);
    const { reader, search, audio, session } = this.o, a = f.res.addr, l = a.local;
    this.find = f.ref;
    this.returnToSearch = true;
    search.hide();
    session.setMode('reading');
    reader.open({ q: a.q, r: a.r, z: a.z, wall: Math.floor(l / 160), shelf: Math.floor((l % 160) / 32), vol: l % 32 }, f.page,
      f.ref.mode === 'contains' ? { start: f.res.pos, len: f.len } : { start: 0, len: f.len });
    audio.thump(0.5);
  }

  /** 見つけた本の方角と遠さを、立体図と方位の帯に伝える */
  private aim(f: Found) {
    const i = f.res.info;
    const lx = axisLog(i.dr, P), lz = axisLog(i.dq, D), ly = axisLog(i.dz, H);
    this.o.map.target = {
      sx: i.dr.sign, lx, sz: i.dq.sign, lz, sy: i.dz.sign, ly, ld: logHypot([lx, lz, ly]),
      floorText: i.dz.sign === 0 ? '同じ階' : `${i.dz.sign > 0 ? '上' : '下'}へ 10^${i.dz.log.toFixed(i.dz.log < 10 ? 1 : 0)} 階`,
    };
  }
}
