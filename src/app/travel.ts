import type { Ambience } from '../audio/ambience';
import { drawRoom, insideLibrary, newLot } from '../book/library';
import { t } from '../i18n';
import type { Player } from '../player/controls';
import { DOOR, type BookRef, type Place, type Pose, type Trip } from '../state/persist';
import type { Hud } from '../ui/hud';
import type { Found, SearchUI } from '../ui/search';
import type { TitleUI } from '../ui/title';
import type { Destination, Draw, WarpUI } from '../ui/warp';
import { far, locate, type Far, type Room } from '../world/far';
import { fullName, roomName } from '../world/names';
import type { BookDesk } from './books';
import { facing, type Whereabouts } from './place';
import type { Session } from './session';

// 歩かずに、離れた室へ移る。行き先は、座標・くじ・探した本の棚・さっきいた室・共有された場所。
// 画面を暗くして、そのあいだに室を入れ替える。

export interface TravelParts { player: Player; place: Whereabouts; desk: BookDesk; warp: WarpUI; search: SearchUI; title: TitleUI; hud: Hud; audio: Ambience; session: Session }

/** 「近くのどこか」の広さ（室） */
const NEAR = 500;
const COVER_MS = 420, DARK_MS = 260;
const sleep = (ms: number) => new Promise<void>((res) => setTimeout(res, ms));
/** 描き終わるのを待つ。裏に回った窓では描かれないので、時間でも進む */
const drawn = () => Promise.race([new Promise<void>((res) => requestAnimationFrame(() => requestAnimationFrame(() => res()))), sleep(400)]);

export class Travel {
  private veil = document.createElement('div');
  private from: { place: Place; far: Far | null } | null = null;
  private fromTitle = false;
  private moving = false;

  constructor(private o: TravelParts) {
    const { warp, search, session, title } = o;
    this.veil.id = 'veil';
    this.veil.setAttribute('role', 'status');
    document.body.append(this.veil);
    warp.onGo = (d) => this.toCoord(d);
    warp.onDraw = (d) => this.draw(d);
    warp.onClose = () => { if (this.fromTitle) { session.setMode('walk'); title.show(true); } else session.resume(); };
    search.onWarp = (f) => this.toBook(f);
  }

  open() {
    const { warp, title, session } = this.o, b = this.from;
    if (this.moving) return;
    this.fromTitle = title.visible;
    title.show(false);
    session.setMode('warp');
    warp.open(b && fullName(roomName(b.place.q, b.place.r, b.place.z)));
  }

  private async toCoord(d: Destination) {
    const { warp } = this.o;
    if (d.far) {
      warp.wait(t('warp.checking'));
      const inside = await insideLibrary(d.full).catch(() => null);
      if (!warp.isOpen) return; // 待っているあいだに閉じた
      warp.wait(null);
      if (!inside) { warp.status(t(inside === null ? 'warp.computeFailed' : 'warp.outside')); return; }
      warp.status('');
    }
    this.go(d.room, d.far);
  }

  private async draw(d: Draw) {
    const { warp } = this.o;
    if (d === 'home') this.go({ q: 0, r: 0, z: 0 }, null);
    else if (d === 'back') { if (this.from) this.go(this.from.place, this.from.far, this.from.place); }
    else if (d === 'near') { const n = () => Math.floor(Math.random() * (2 * NEAR + 1)) - NEAR; this.go({ q: n(), r: n(), z: n() }, null); }
    else {
      warp.wait(t('warp.drawing'));
      const lot = newLot(), drawn = await drawRoom(lot).catch(() => null);
      if (!warp.isOpen) return;
      warp.wait(null);
      if (!drawn) { warp.status(t('warp.computeFailed')); return; }
      const { room, far } = locate(drawn, { kind: 'lot', lot });
      this.go(room, far);
    }
  }

  private toBook(f: Found) { return this.go(f.room, f.far, facing(f.book), f.book); }

  /** 共有された行き先: 場所を計算してから移る。本の URL なら、着いてからその本を開く */
  async follow(trip: Trip) {
    const { session, title, desk, search } = this.o;
    title.show(false);
    session.setMode('warp');
    this.veil.textContent = t('travel.locating');
    this.veil.classList.add('on');
    let to: { room: Room; far: Far | null } | null;
    if ('lot' in trip.via) { const { lot } = trip.via; to = await drawRoom(lot).then((r) => locate(r, { kind: 'lot', lot }), () => null); }
    else to = await search.runRef(trip.via.find);
    if (!to) {
      this.veil.classList.remove('on'); this.veil.textContent = '';
      session.setMode('walk'); title.show(true); title.status(t('travel.failed'));
      return;
    }
    const { room, far } = to, { d, book } = trip;
    await this.go({ q: room.q + d.q, r: room.r + d.r, z: room.z + d.z }, far, book ? facing(book) : trip.pose, book);
    if (book) desk.openShared(book);
  }

  private async go(to: Room, f: Far | null, pose: Pose = DOOR, book: BookRef | null = null) {
    if (this.moving) return;
    this.moving = true;
    const { player, place, desk, warp, search, hud, audio, session } = this.o, { veil } = this;
    veil.classList.add('on');
    audio.start();
    audio.thump(0.8);
    await sleep(COVER_MS);
    this.from = { place: place.current(), far: far() };
    warp.hide(); search.hide();
    place.set({ q: to.q, r: to.r, z: to.z, x: pose.x, zz: pose.zz, yaw: pose.yaw, pitch: pose.pitch }, f);
    history.replaceState(null, '', location.pathname); // 読み込み直したとき、共有された元の場所へ戻らないように
    desk.reaim();
    hud.arrive();
    session.resume();
    await drawn(); // 新しい室の姿と、そこにある小物が決まる
    if (player.q === to.q && player.r === to.r && player.z === to.z) place.settle(book);
    await sleep(DARK_MS);
    veil.classList.remove('on'); veil.textContent = '';
    this.moving = false;
  }
}
