import { BOOKS } from '../world/cell';
import { t } from '../i18n';
import type { Player } from '../player/controls';
import { slide } from '../player/collision';
import { onFloor } from '../player/leap';
import { clearPlace, DOOR, loadPlace, loadWalked, readFind, readUrl, roomUrl, saveFar, saveWalked, savePlace, type BookRef, type FindRef, type Place, type Pose, type Trip } from '../state/persist';
import type { TitleUI } from '../ui/title';
import { far, setFar, type Far } from '../world/far';
import { A, EYE, PLAYER_R, SHELF_WALLS } from '../world/layout';
import { placeLine } from '../world/names';

// いる場所の復元と保存、歩いた距離。

const FIRST: Place = { q: 0, r: 0, z: 0, ...DOOR };
type Shelfmark = Omit<BookRef, 'page'>;

const spot = (b: Shelfmark) => BOOKS[b.wall * 160 + b.shelf * 32 + b.vol].frame.elements;
/** (x, zz) に立って、その本を見つめる向き */
function gaze(b: Shelfmark, x: number, zz: number) {
  const m = spot(b), dx = m[12] - x, dz = m[14] - zz;
  return { yaw: Math.atan2(-dx, -dz), pitch: Math.atan2(m[13] - EYE, Math.hypot(dx, dz)) };
}
/** その本の正面に立つ */
export function facing(b: Shelfmark): Pose {
  const m = spot(b), phi = SHELF_WALLS[b.wall], nx = Math.cos(phi), nz = Math.sin(phi), t = -nz * m[12] + nx * m[14];
  const x = nx * (A - 1.35) - nz * t, zz = nz * (A - 1.35) + nx * t;
  return { x, zz, ...gaze(b, x, zz) };
}

export class Whereabouts {
  /** 共有された URL で受け取った本・検索・行き先（館内に入ったら開く） */
  pendingBook: BookRef | null = null;
  pendingFind: FindRef | null = null;
  pendingTrip: Trip | null = null;
  /** 今回の訪問で、歩いて通った室の数 */
  strolled = 0;
  private walked = loadWalked();
  private counted = 0; // player.travelled のうち、足し込み済みのぶん

  /** onJump = 歩かずに場所が変わったとき（目の慣れや、時間方向の平均を捨てる） */
  constructor(private player: Player, private title: TitleUI, private onJump: () => void) {
    this.restore();
    this.showWalked();
    title.setPlace(this.line(this.current()));
  }

  current(): Place {
    const p = this.player, away = p.leap.away;
    // 換気孔を落ちている途中なら、その階の手すりの外
    const [x, zz] = away ? onFloor(p.pos.x, p.pos.z) : [p.pos.x, p.pos.z];
    return { q: p.q, r: p.r, z: away ? p.floor : p.z, x, zz, yaw: p.yaw, pitch: p.pitch };
  }
  /** f = 遠い一帯へ移るなら、その原点。前に保存したものと同じなら書き直さない */
  set(to: Place, f: Far | null = null) {
    const p = this.player;
    if (f?.id !== far()?.id) { setFar(f); saveFar(f); }
    p.q = to.q; p.r = to.r; p.z = to.z;
    p.onStair = false;
    p.pos.set(to.x, 0, to.zz);
    p.yaw = to.yaw; p.pitch = to.pitch;
    p.vel.set(0, 0);
    p.leap.reset();
    p.auto.stop();
    this.onJump();
  }
  /** 移った室の小物が分かってから: 重なっていたら脇へどく。b があれば、その本を見つめ直す */
  settle(b: Shelfmark | null) {
    const p = this.player, [x, z] = slide(p.pos.x, p.pos.z, 0, 0, PLAYER_R);
    p.pos.x = x; p.pos.z = z;
    if (b) { const g = gaze(b, x, z); p.yaw = g.yaw; p.pitch = g.pitch; }
  }
  /** いる場所の URL。座標が長すぎて書けないときは null */
  url() { return roomUrl(this.current(), far(), this.current()); }
  private line(p: Place) { return placeLine(p.q, p.r, p.z); }

  /** URL か、前回の場所から始める */
  private restore() {
    const { place, far: f, book, trip } = readUrl(), saved = loadPlace();
    this.pendingBook = book; this.pendingTrip = trip; this.pendingFind = trip ? null : readFind();
    if (place) {
      this.set(place, f);
      const at = this.line(place);
      this.title.setState(() => (book ? t('state.sharedBook', at, t('book.spot', book.wall + 1, book.shelf + 1, book.vol + 1)) : t('state.sharedPlace', at)));
      return;
    }
    if (saved) {
      // 保存してある原点は、書き直さなくてよい
      setFar(saved.far);
      this.set(saved.place, saved.far);
    }
    if (trip) this.title.setState(() => t(trip.book ? 'state.tripBook' : 'state.tripPlace'));
    else if (this.pendingFind) {
      const { text } = this.pendingFind;
      this.title.setState(() => t('state.sharedSearch', text.length > 40 ? text.slice(0, 40) + '…' : text));
    } else if (saved) this.title.setState(() => t('state.lastPlace'));
  }

  /** 館内ができたとき（本の位置は、それまで分からない）: 共有された本の前に立つ */
  built() { if (this.pendingBook) this.set({ ...this.current(), ...facing(this.pendingBook) }, far()); }

  home() {
    this.set(FIRST);
    clearPlace();
    history.replaceState(null, '', location.pathname);
    this.title.setState();
    this.title.setPlace(this.line(this.current()));
    this.title.status(t('state.wentHome'));
  }

  /** 一時停止の画面に、場所と歩いた距離を出す */
  show() {
    this.showWalked();
    this.title.setPlace(this.line({ ...this.current(), z: this.player.floor }));
  }

  /** 歩いて隣の室へ移った */
  enteredRoom() { this.walked.rooms++; this.strolled++; }
  private countWalk() {
    this.walked.m += this.player.travelled - this.counted;
    this.counted = this.player.travelled;
    saveWalked(this.walked);
  }
  private showWalked() {
    this.countWalk();
    const { m, rooms } = this.walked, d = m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(1)} km`;
    this.title.setWalked(() => (m >= 10 ? t('state.walked', d, rooms.toLocaleString('en-US')) : ''));
  }

  /** 自動の保存。ready = 館内ができているか、walking = 歩いているか */
  autosave(ready: () => boolean, walking: () => boolean) {
    const keep = () => { if (ready() && !this.player.onStair) savePlace(this.current(), far()); };
    setInterval(() => { if (ready() && walking()) { this.countWalk(); keep(); } }, 2000);
    addEventListener('beforeunload', () => { this.countWalk(); keep(); });
  }
}
