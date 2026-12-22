import type { Player } from '../player/controls';

// 指での操作。
//   画面の左半分　触れた所に現れる輪を倒して歩く。輪の外まで倒すと早歩き
//   画面の右半分　なぞって見回す
//   本を軽く叩く　その本を手に取る
//   釦　　　　　　跳ぶ（手すり際では飛び降りる、落ちているあいだはつかまる）・読む・歩き続ける・探す・立体図・一時停止
// マウスで触れたら引っこみ、指で触れたらまた現れる（両方ある機械のため）。

export type TouchAct = 'jump' | 'read' | 'auto' | 'search' | 'map' | 'pause';

/** 輪の半径（px）。これの RUN 倍より外で早歩き */
const RADIUS = 52, RUN = 1.4, DEAD = 0.14;
/** なぞった 1 px あたりの角度 */
const LOOK = 0.0052;
/** これより短く、動かさずに離したら「叩いた」 */
const TAP_MS = 280, TAP_PX = 10;

const icon = (d: string) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
const ICONS = {
  jump: icon('M5 18.5h14M12 15V5M7.5 9.5L12 5l4.5 4.5'),
  vault: icon('M4 9h5v10M20 9h-5M12 4v14M8.8 14.8L12 18l3.2-3.2'),
  grab: icon('M3 7h18M7 7v12M17 7v12M12 18v-6M9.5 14.2L12 11.7l2.5 2.5'),
  read: icon('M12 6.5C10 5 7 4.6 3.5 5v13c3.5-.4 6.5 0 8.5 1.5M12 6.5C14 5 17 4.6 20.5 5v13c-3.5-.4-6.5 0-8.5 1.5M12 6.5v13'),
  auto: icon('M4 12h13M12.5 7l5 5-5 5M20.5 6v12'),
  search: icon('M10.5 4.5a6 6 0 100 12 6 6 0 000-12zM15 15l5 5'),
  map: icon('M12 3l7.8 4.5v9L12 21l-7.8-4.5v-9zM12 8.5l3 1.75v3.5L12 15.5l-3-1.75v-3.5z'),
  pause: icon('M8.5 6v12M15.5 6v12'),
};
const LABEL: Record<TouchAct, string> = { jump: '跳ぶ', read: '読む', auto: '歩き続ける', search: '本を探す', map: '立体図', pause: '一時停止' };
const JUMP = { jump: '跳ぶ', vault: '飛び降りる', grab: 'つかまる' } as const;

interface Finger { id: number; x0: number; y0: number; x: number; y: number; t: number; moved: boolean }

export class TouchControls {
  /** 指で操作しているか */
  on = false;
  private el = document.createElement('div');
  private ring: HTMLElement;
  private knob: HTMLElement;
  private btn = {} as Record<TouchAct, HTMLButtonElement>;
  private walk: Finger | null = null;
  private eye: Finger | null = null;
  private jump: keyof typeof JUMP | null = null;
  onAct?: (a: TouchAct) => void;
  /** 画面を軽く叩いた（CSS px） */
  onTap?: (x: number, y: number) => void;
  onSwitch?: (on: boolean) => void;

  /** active = いま館内を歩いているか */
  constructor(private canvas: HTMLElement, private player: Player, private active: () => boolean) {
    this.el.id = 'touch';
    const b = (a: TouchAct, text = false) => `<button data-a="${a}" aria-label="${LABEL[a]}">${ICONS[a]}${text ? `<span>${LABEL[a]}</span>` : ''}</button>`;
    this.el.innerHTML = `<div class="ring"><i></i></div><div class="top">${b('search')}${b('map')}${b('pause')}</div><div class="hand">${b('read', true)}${b('auto')}${b('jump', true)}</div>`;
    document.body.append(this.el);
    this.ring = this.el.querySelector('.ring')!; this.knob = this.el.querySelector('i')!;
    this.el.querySelectorAll('button').forEach((e) => {
      const a = e.dataset.a as TouchAct;
      this.btn[a] = e;
      // 跳ぶ・つかまるは間が大事なので、触れた瞬間に。ほかは離したとき
      if (a === 'jump') {
        e.addEventListener('pointerdown', () => this.onAct?.(a));
        e.addEventListener('click', (ev) => { if (ev.detail === 0) this.onAct?.(a); }); // 読み上げ機能やキーボードから
      } else e.addEventListener('click', () => this.onAct?.(a));
    });
    this.set(matchMedia('(pointer: coarse)').matches);
    addEventListener('pointerdown', (e) => { if (e.pointerType !== 'pen') this.set(e.pointerType === 'touch'); }, true);
    canvas.addEventListener('pointerdown', (e) => this.down(e));
    canvas.addEventListener('pointermove', (e) => this.move(e));
    canvas.addEventListener('pointerup', (e) => this.up(e, true));
    canvas.addEventListener('pointercancel', (e) => this.up(e, false));
    canvas.addEventListener('contextmenu', (e) => { if (this.on) e.preventDefault(); });
  }

  private set(on: boolean) {
    if (on === this.on) return;
    this.on = on;
    document.documentElement.classList.toggle('touch', on);
    if (!on) this.release();
    this.onSwitch?.(on);
  }

  private down(e: PointerEvent) {
    if (e.pointerType !== 'touch' || !this.active()) return;
    e.preventDefault();
    this.canvas.setPointerCapture(e.pointerId);
    const f = { id: e.pointerId, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, t: e.timeStamp, moved: false };
    if (!this.walk && e.clientX < innerWidth * 0.45) this.walk = f;
    else if (!this.eye) this.eye = f;
  }
  private move(e: PointerEvent) {
    const f = this.finger(e);
    if (!f) return;
    const dx = e.clientX - f.x, dy = e.clientY - f.y;
    f.x = e.clientX; f.y = e.clientY;
    if (!this.active()) return;
    if (!f.moved && Math.hypot(f.x - f.x0, f.y - f.y0) < TAP_PX) { if (f === this.eye) this.player.look(dx, dy, LOOK); return; }
    f.moved = true;
    if (f === this.eye) this.player.look(dx, dy, LOOK);
    else this.tilt(f);
  }
  private up(e: PointerEvent, ok: boolean) {
    const f = this.finger(e);
    if (!f) return;
    if (f === this.walk) { this.walk = null; this.rest(); } else this.eye = null;
    if (ok && !f.moved && e.timeStamp - f.t < TAP_MS && this.active()) this.onTap?.(e.clientX, e.clientY);
  }
  private finger(e: PointerEvent) { return this.walk?.id === e.pointerId ? this.walk : this.eye?.id === e.pointerId ? this.eye : null; }

  /** 輪を倒した向きと深さを、歩く向きと速さにする */
  private tilt(f: Finger) {
    const dx = f.x - f.x0, dy = f.y - f.y0, d = Math.hypot(dx, dy), m = Math.min(1, d / RADIUS), s = this.player.stick;
    const k = m < DEAD ? 0 : (m - DEAD) / (1 - DEAD) / d;
    s.x = dx * k; s.y = dy * k; s.run = d > RADIUS * RUN;
    this.ring.style.transform = `translate(${f.x0}px, ${f.y0}px)`;
    this.ring.classList.add('on'); this.ring.classList.toggle('run', s.run);
    this.knob.style.transform = `translate(${(dx / d) * m * RADIUS}px, ${(dy / d) * m * RADIUS}px)`;
  }
  private rest() {
    const s = this.player.stick;
    s.x = s.y = 0; s.run = false;
    this.ring.classList.remove('on', 'run');
  }
  release() { this.walk = this.eye = null; this.rest(); }

  /** 毎フレーム。変わったところだけ書き直す */
  update(s: { jump: keyof typeof JUMP | null; book: boolean; auto: boolean }) {
    if (!this.on) return;
    this.btn.read.classList.toggle('show', s.book);
    this.btn.read.tabIndex = s.book ? 0 : -1;
    this.btn.auto.classList.toggle('lit', s.auto);
    this.btn.auto.setAttribute('aria-pressed', String(s.auto));
    const j = this.btn.jump;
    j.classList.toggle('idle', !s.jump);
    if (!s.jump || s.jump === this.jump) return;
    this.jump = s.jump;
    j.innerHTML = `${ICONS[s.jump]}<span>${JUMP[s.jump]}</span>`;
    j.setAttribute('aria-label', JUMP[s.jump]);
    j.classList.toggle('lit', s.jump !== 'jump');
  }
}
