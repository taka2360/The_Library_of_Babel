import type { Ambience } from '../audio/ambience';
import type { Hit } from '../book/picking';
import type { Reader } from '../book/reader';
import type { MapView } from '../map/MapView';
import type { Player } from '../player/controls';
import { copyText, findUrl, roomUrl, type BookRef, type FindRef } from '../state/persist';
import type { Hud } from '../ui/hud';
import type { Found, SearchUI } from '../ui/search';
import type { TitleUI } from '../ui/title';
import { far, trueRoom, way } from '../world/far';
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
  /** 見つけた本の印を、立体図につけたか（その本の室にいるあいだは、隔たりがないので印は出ない） */
  private aimed = false;
  private searchFromTitle = false;

  constructor(private o: BookDeskParts) {
    const { reader, search, map, title, audio, session } = o;
    reader.onTurn = () => audio.page();
    reader.onShare = () => {
      const b = reader.book!;
      if (this.find) return copyText(findUrl({ ...this.find, page: reader.page }));
      const url = roomUrl(b, b.far, { wall: b.wall, shelf: b.shelf, vol: b.vol, page: reader.page });
      return url ? copyText(url) : Promise.resolve(false);
    };
    reader.onClose = () => { audio.thump(0.7); this.find = null; this.back(); };
    search.onOpenBook = (f) => this.openFound(f);
    search.onShowMap = (f) => {
      this.aim(f); this.centre();
      this.returnToSearch = true;
      search.hide();
      session.setMode('map');
      map.open();
      map.focusTarget();
    };
    search.onShare = (f) => copyText(findUrl({ ...f.ref, page: f.book.page }));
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
    const f = far(), v = f?.via, book = { q: player.q + h.dq, r: player.r + h.dr, z: player.z, far: f, wall: h.wall, shelf: h.shelf, vol: h.vol };
    // 探していた本なら、文章のある頁を開く
    if (v?.kind === 'find' && book.q === f!.at.q && book.r === f!.at.r && book.z === f!.at.z && h.wall === v.wall && h.shelf === v.shelf && h.vol === v.vol) {
      this.find = v.ref;
      reader.open(book, v.page, { start: v.start, len: v.len });
    } else reader.open(book);
    audio.thump(0.5);
    setTimeout(() => audio.page(), 160);
    hud.book(null);
  }

  openSearch() {
    const { search, title, session } = this.o;
    this.searchFromTitle = title.visible;
    search.from = this.here();
    title.show(false);
    session.setMode('search');
    search.open();
  }

  openMap() {
    const { map, title, audio, session } = this.o;
    this.reaim(); this.centre();
    title.show(false); session.setMode('map'); map.open(); audio.page();
  }

  /** 共有された本を開く（いる室は、その本の室） */
  openShared(b: BookRef) {
    const { player, reader, title, audio, session } = this.o;
    title.show(false);
    session.setMode('reading');
    reader.open({ q: player.q, r: player.r, z: player.z, far: far(), wall: b.wall, shelf: b.shelf, vol: b.vol }, b.page);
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
    const { reader, search, audio, session } = this.o, { wall, shelf, vol, page } = f.book;
    this.find = f.ref;
    this.returnToSearch = true;
    search.hide();
    session.setMode('reading');
    reader.open({ ...f.room, far: f.far, wall, shelf, vol }, page, f.mark);
    audio.thump(0.5);
  }

  /** 見つけた本の方角と遠さを、立体図と方位の帯に伝える */
  private aim(f: Found) {
    this.aimed = true;
    const w = way(this.here(), f.res.addr);
    this.o.map.target = Number.isFinite(w.ld) ? w : null;
  }
  /** 図書館の中心から見た現在地を、立体図に伝える */
  private centre() { const w = way({ q: '0', r: '0', z: '0' }, this.here()); this.o.map.origin = Number.isFinite(w.ld) ? w : null; }
  /** 別の室へ移ったあと、目印を向け直す */
  reaim() { const { search } = this.o; if (this.aimed && search.found) this.aim(search.found); }
  private here() { const { q, r, floor } = this.o.player; return trueRoom({ q, r, z: floor }, far()); }
}
