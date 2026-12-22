import type { Player } from '../player/controls';
import { onFloor } from '../player/leap';
import { clearPlace, loadPlace, loadWalked, readFind, readUrl, saveWalked, savePlace, type BookRef, type FindRef, type Place } from '../state/persist';
import type { TitleUI } from '../ui/title';
import { A, SHELF_WALLS } from '../world/layout';
import { placeLine } from '../world/names';

// いる場所の復元と保存、歩いた距離。

const FIRST: Place = { q: 0, r: 0, z: 0, x: -1.2, zz: 1.0, yaw: -0.35, pitch: 0.05 };

export class Whereabouts {
  /** 共有された URL で受け取った本と検索（館内に入ったら開く） */
  pendingBook: BookRef | null = null;
  pendingFind: FindRef | null = null;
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
  set(to: Place) {
    const p = this.player;
    p.q = to.q; p.r = to.r; p.z = to.z;
    p.onStair = false;
    p.pos.set(to.x, 0, to.zz);
    p.yaw = to.yaw; p.pitch = to.pitch;
    p.vel.set(0, 0);
    p.leap.reset();
    p.auto.stop();
    this.onJump();
  }
  private line(p: Place) { return placeLine(p.q, p.r, p.z); }

  /** URL か、前回の場所から始める */
  private restore() {
    const { place, book } = readUrl(), saved = loadPlace();
    this.pendingBook = book; this.pendingFind = readFind();
    if (place) {
      this.set(place);
      if (book) {
        // 本の棚の前に立つ
        const phi = SHELF_WALLS[book.wall];
        const nx = Math.cos(phi), nz = Math.sin(phi);
        this.player.pos.set(nx * (A - 1.35), 0, nz * (A - 1.35));
        this.player.yaw = Math.atan2(-nx, -nz);
        this.player.pitch = -0.15;
        this.title.setState(`共有された本　${this.line(place)}　第 ${book.wall + 1} 壁 第 ${book.shelf + 1} 段 第 ${book.vol + 1} 巻`);
      } else this.title.setState(`共有された場所　${this.line(place)}`);
    } else if (this.pendingFind) {
      if (saved) this.set(saved);
      const t = this.pendingFind.text;
      this.title.setState(`共有された検索　「${t.length > 40 ? t.slice(0, 40) + '…' : t}」の書かれた本`);
    } else if (saved) {
      this.set(saved);
      this.title.setState('前回の場所から');
    }
  }

  home() {
    this.set(FIRST);
    clearPlace();
    history.replaceState(null, '', location.pathname);
    this.title.setState('');
    this.title.setPlace(this.line(this.current()));
    this.title.status('はじめの六角形に戻りました');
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
    this.title.setWalked(m >= 10 ? `これまでに ${d} を歩き、${rooms.toLocaleString('en-US')} の室を通った` : '');
  }

  /** 自動の保存。ready = 館内ができているか、walking = 歩いているか */
  autosave(ready: () => boolean, walking: () => boolean) {
    const keep = () => { if (ready() && !this.player.onStair) savePlace(this.current()); };
    setInterval(() => { if (ready() && walking()) { this.countWalk(); keep(); } }, 2000);
    addEventListener('beforeunload', () => { this.countWalk(); keep(); });
  }
}
