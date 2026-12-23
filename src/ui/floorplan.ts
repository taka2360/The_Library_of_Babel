import { A, D, H, HALL_HW, lampPositions, P, PASS, SHAFT_A, SHELF_DEPTH, SHELF_WALLS, SIDE_ROOM, STAIR_R, STAIR_X } from '../world/layout';
import { TAU, clamp } from '../util/math';
import { hash01 } from '../util/random';
import type { Mark } from './compass';
import { BRASS, GOLD, hexagon, IVORY, jewel, Surface, TYPE } from './engrave';

// 足元の盤。六角の窓に、館内と同じ寸法の平面図を、向いているほうを上にして描く。
// 通った室は明るく残り、歩いた跡には点が並ぶ。窓のまわりの環は方位で、目印の玉がその方角に載る。

export interface PlanView { /** 室の番号と、その中の位置（m） */ q: number; r: number; x: number; y: number; zz: number; /** 基準の階 */ z: number; yaw: number; stair: boolean }

/** 窓の頂点までの広さ（m） */
const VIEW = 11.5;
const HEX = A / Math.cos(Math.PI / 6);
/** 方位の環の幅 */
const RING = 20;
/** 足跡の間隔（m）と、残す数 */
const STRIDE = 0.62, STEPS = 150;
const corner = (i: number, r: number): [number, number] => [Math.cos(((i * 60 + 30) * Math.PI) / 180) * r, Math.sin(((i * 60 + 30) * Math.PI) / 180) * r];

/** 一室と、その東のホール・横通路（室の中心が原点） */
function build() {
  const wall = new Path2D(), shelf = new Path2D(), fine = new Path2D(), room = new Path2D(), hole = new Path2D();
  for (let i = 0; i < 6; i++) { const [x, y] = corner(i, HEX); if (i) room.lineTo(x, y); else room.moveTo(x, y); }
  room.closePath();
  const seg = (p: Path2D, a: [number, number], b: [number, number]) => { p.moveTo(...a); p.lineTo(...b); };
  // 棚のある四つの壁と、ホールへ開く二つの口
  for (let i = 0; i < 6; i++) {
    const a = corner(i + 5, HEX), b = corner(i, HEX);
    if (i % 3) { seg(wall, a, b); continue; }
    const x = i ? -A : A;
    seg(wall, [x, -HEX / 2], [x, -HALL_HW]); seg(wall, [x, HALL_HW], [x, HEX / 2]);
  }
  for (const phi of SHELF_WALLS) {
    const c = Math.cos(phi), s = Math.sin(phi), at = (d: number, t: number): [number, number] => [c * d - s * t, s * d + c * t];
    const q = [at(A, -1.5), at(A - SHELF_DEPTH, -1.5), at(A - SHELF_DEPTH, 1.5), at(A, 1.5)];
    q.forEach((p, i) => (i ? shelf.lineTo(...p) : shelf.moveTo(...p))); shelf.closePath();
  }
  for (const k of [1, 0.82]) { for (let i = 0; i < 6; i++) { const [x, y] = corner(i, (SHAFT_A / Math.cos(Math.PI / 6)) * k); if (i) hole.lineTo(x, y); else hole.moveTo(x, y); } hole.closePath(); }
  // ホールの両壁（横通路の口をあけて）、寝室とトイレ、横通路
  const E = P - A;
  seg(wall, [A, HALL_HW], [PASS.x0, HALL_HW]); seg(wall, [PASS.x1, HALL_HW], [E, HALL_HW]);
  seg(wall, [A, -HALL_HW], [PASS.x0, -HALL_HW]); seg(wall, [PASS.x1, -HALL_HW], [E, -HALL_HW]);
  seg(wall, [PASS.x0, HALL_HW], [PASS.x0, D - HALL_HW]); seg(wall, [PASS.x1, HALL_HW], [PASS.x1, D - HALL_HW]);
  for (const s of [-1, 1]) fine.rect(SIDE_ROOM.x0, s > 0 ? HALL_HW : -HALL_HW - SIDE_ROOM.depth, SIDE_ROOM.x1 - SIDE_ROOM.x0, SIDE_ROOM.depth);
  // 螺旋階段
  fine.moveTo(STAIR_X + STAIR_R, 0); fine.arc(STAIR_X, 0, STAIR_R, 0, TAU);
  for (let i = 0; i < 16; i++) { const t = (i * TAU) / 16; seg(fine, [STAIR_X + Math.cos(t) * 0.14, Math.sin(t) * 0.14], [STAIR_X + Math.cos(t) * STAIR_R, Math.sin(t) * STAIR_R]); }
  return { wall, shelf, fine, room, hole };
}

/** 灯り一つぶんの、にじんだ光 */
function glow(): HTMLCanvasElement {
  const o = document.createElement('canvas'), c = o.getContext('2d')!;
  o.width = o.height = 64;
  const g = c.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,240,208,1)'); g.addColorStop(0.12, 'rgba(255,214,146,.8)'); g.addColorStop(0.4, 'rgba(244,176,92,.24)'); g.addColorStop(1, 'rgba(244,176,92,0)');
  c.fillStyle = g; c.fillRect(0, 0, 64, 64);
  return o;
}

interface Step { q: number; r: number; z: number; x: number; y: number }

export class FloorPlan {
  private geo = build();
  private light = glow();
  private lamps = lampPositions().map(([x, , z]) => [x, z]);
  private seen = new Set<string>();
  private steps: Step[] = [];
  private face: Surface;
  private plate: HTMLCanvasElement | null = null;
  private rev = -1;
  private last = '';
  constructor(cv: HTMLCanvasElement) { this.face = new Surface(cv); }

  visit(q: number, r: number, z: number) { this.seen.add(`${q},${r},${z}`); this.last = ''; }

  /** 足跡を残す。歩かずに離れた所へ移ったら、はじめから */
  private tread(s: PlanView, z: number) {
    const l = this.steps.at(-1), d = l ? Math.hypot((s.r - l.r) * P + s.x - l.x, (s.q - l.q) * D + s.zz - l.y) : Infinity;
    if (l && l.z === z && d < STRIDE) return;
    if (d > 4 || (l && Math.abs(l.z - z) > 1)) this.steps.length = 0;
    this.steps.push({ q: s.q, r: s.r, z, x: s.x, y: s.zz });
    if (this.steps.length > STEPS) this.steps.shift();
  }

  draw(s: PlanView, marks: Mark[]) {
    const { face } = this, floor = s.z + Math.round(s.y / H);
    this.tread(s, floor);
    const key = `${s.q},${s.r},${floor},${s.x.toFixed(2)},${s.zz.toFixed(2)},${s.yaw.toFixed(3)},${face.rev}|${marks.map((m) => m.at.toFixed(2)).join()}`;
    if (key === this.last || !face.begin()) return;
    this.last = key;
    const { c, w, h, u } = face, cx = w / 2, cy = h / 2, R = Math.min(w, h) / 2 - 7 * u, Rw = R - RING * u, k = Rw / VIEW;
    if (this.rev !== face.rev) { this.rev = face.rev; this.plate = face.still((o) => this.engrave(o, cx, cy, R, Rw, u)); }
    face.paste(this.plate!);

    c.save(); c.beginPath(); hexagon(c, cx, cy, Rw); c.clip();
    c.translate(cx, cy); c.rotate(s.yaw); c.scale(k, k); c.translate(-s.x, -s.zz);
    // 視線の届く先を、ほのかに照らす
    c.save(); c.translate(s.x, s.zz); c.rotate(-s.yaw);
    const v = c.createRadialGradient(0, 0, 0, 0, 0, 8.5);
    v.addColorStop(0, 'rgba(255,226,170,.5)'); v.addColorStop(0.5, 'rgba(255,214,150,.17)'); v.addColorStop(1, 'rgba(255,214,150,0)');
    c.fillStyle = v; c.beginPath(); c.moveTo(0, 0); c.arc(0, 0, 8.5, -Math.PI / 2 - 0.6, -Math.PI / 2 + 0.6); c.closePath(); c.fill();
    c.restore();
    this.rooms(s, floor, u / k);
    this.trail(s, floor, 1.25 * u / k);
    c.restore();

    // 窓の縁を沈めて、奥行きを出す
    const g = c.createRadialGradient(cx, cy, Rw * 0.5, cx, cy, Rw);
    g.addColorStop(0, 'rgba(6,4,2,0)'); g.addColorStop(1, 'rgba(6,4,2,.74)');
    c.beginPath(); hexagon(c, cx, cy, Rw); c.fillStyle = g; c.fill();
    c.strokeStyle = GOLD(0.95); c.lineWidth = 1.5 * u; c.stroke();
    c.beginPath(); hexagon(c, cx, cy, Rw - 4 * u); c.strokeStyle = BRASS(0.35); c.lineWidth = 0.7 * u; c.stroke();
    for (let i = 0; i < 6; i++) { const [x, y] = corner(i, Rw); c.beginPath(); hexagon(c, cx + x, cy + y, 4.2 * u); c.fillStyle = '#0d0905'; c.fill(); c.strokeStyle = GOLD(1); c.lineWidth = 1.1 * u; c.stroke(); }

    this.ring(s.yaw, marks, cx, cy, R, u);
    this.self(cx, cy, u);
  }

  private rooms(s: PlanView, floor: number, px: number) {
    const { c } = this.face, { geo } = this;
    for (let dq = -2; dq <= 2; dq++) for (let dr = -2; dr <= 2; dr++) {
      const x = dr * P, y = dq * D;
      if (Math.hypot(x + P / 2 - s.x, y - s.zz) > VIEW + P) continue; // 窓に入らない
      const seen = this.seen.has(`${s.q + dq},${s.r + dr},${floor}`);
      c.save(); c.translate(x, y);
      c.globalAlpha = seen ? 1 : 0.5;
      if (seen) { c.fillStyle = `rgba(222,164,82,${dq || dr ? 0.17 : 0.3})`; c.fill(geo.room); }
      for (const [lx, ly] of this.lamps) c.drawImage(this.light, lx - 1.3, ly - 1.3, 2.6, 2.6);
      c.fillStyle = 'rgba(4,2,1,.86)'; c.fill(geo.hole);
      c.fillStyle = BRASS(0.46); c.fill(geo.shelf);
      c.strokeStyle = BRASS(0.55); c.lineWidth = 0.7 * px; c.stroke(geo.fine); c.stroke(geo.hole);
      c.strokeStyle = GOLD(0.95); c.lineWidth = 1.5 * px; c.stroke(geo.wall);
      c.restore();
    }
  }

  private trail(s: PlanView, floor: number, r: number) {
    const { c } = this.face, n = this.steps.length;
    c.fillStyle = IVORY(1);
    this.steps.forEach((p, i) => {
      if (p.z !== floor) return;
      const x = (p.r - s.r) * P + p.x, y = (p.q - s.q) * D + p.y;
      if (Math.hypot(x - s.x, y - s.zz) > VIEW) return;
      c.globalAlpha = 0.75 * clamp((i + 1 + STEPS - n) / STEPS) ** 1.5;
      c.beginPath(); c.arc(x, y, r, 0, TAU); c.fill();
    });
    c.globalAlpha = 1;
  }

  /** 向きに合わせて回る、方位の環 */
  private ring(yaw: number, marks: Mark[], cx: number, cy: number, R: number, u: number) {
    const { c } = this.face, mid = R - (RING / 2) * u;
    c.save(); c.translate(cx, cy); c.rotate(yaw);
    for (const [step, len, width, ink] of [[5, 3.5, 0.8, BRASS(0.6)], [15, 7, 1.2, GOLD(0.9)]] as const) {
      c.beginPath(); c.lineWidth = width * u; c.strokeStyle = ink;
      for (let d = 0; d < 360; d += step) {
        if (d % 90 === 0 || (step === 5 && d % 15 === 0)) continue;
        const a = (d * Math.PI) / 180, x = Math.sin(a), y = -Math.cos(a);
        c.moveTo(x * (R - 3.5 * u), y * (R - 3.5 * u)); c.lineTo(x * (R - (3.5 + len) * u), y * (R - (3.5 + len) * u));
      }
      c.stroke();
    }
    c.textAlign = 'center'; c.textBaseline = 'middle'; c.font = `700 ${14 * u}px ${TYPE}`;
    ['N', 'E', 'S', 'W'].forEach((t, i) => { c.save(); c.rotate((i * TAU) / 4); c.translate(0, -mid); c.fillStyle = i ? GOLD(0.95) : '#fff6e2'; c.fillText(t, 0, u); c.restore(); });
    c.restore();
    for (const m of marks) { const a = m.at + yaw; jewel(c, cx + Math.sin(a) * mid, cy - Math.cos(a) * mid, 6.5 * u, m.kind === 'book'); }
    // 正面の印
    c.fillStyle = IVORY(1); c.beginPath(); c.moveTo(cx - 5.5 * u, cy - R - 6 * u); c.lineTo(cx + 5.5 * u, cy - R - 6 * u); c.lineTo(cx, cy - R + 3.5 * u); c.closePath(); c.fill();
  }

  /** 自分 */
  private self(cx: number, cy: number, u: number) {
    const { c } = this.face;
    c.beginPath(); c.moveTo(cx, cy - 10 * u); c.lineTo(cx + 6.5 * u, cy + 6.5 * u); c.lineTo(cx, cy + 2.8 * u); c.lineTo(cx - 6.5 * u, cy + 6.5 * u); c.closePath();
    c.strokeStyle = 'rgba(0,0,0,.85)'; c.lineWidth = 2.6 * u; c.lineJoin = 'round'; c.stroke(); c.fillStyle = '#fff6e2'; c.fill();
    c.beginPath(); c.moveTo(cx, cy - 10 * u); c.lineTo(cx + 6.5 * u, cy + 6.5 * u); c.lineTo(cx, cy + 2.8 * u); c.closePath(); c.fillStyle = 'rgba(176,124,52,.75)'; c.fill();
  }

  /** 動かない部分: 盤の地、環の縁、窓と環のあいだに並ぶ本の背 */
  private engrave(c: CanvasRenderingContext2D, cx: number, cy: number, R: number, Rw: number, u: number) {
    const g = c.createRadialGradient(cx, cy, 0, cx, cy, R);
    g.addColorStop(0, 'rgba(26,18,10,.86)'); g.addColorStop(0.8, 'rgba(10,7,4,.84)'); g.addColorStop(1, 'rgba(7,5,3,.9)');
    c.fillStyle = g; c.beginPath(); c.arc(cx, cy, R, 0, TAU); c.fill();
    for (const [r, width, ink] of [[R, 1.6, GOLD(0.95)], [R - 3.5 * u, 0.7, BRASS(0.45)], [Rw + 1.5 * u, 1, BRASS(0.7)]] as const) { c.beginPath(); c.arc(cx, cy, r, 0, TAU); c.lineWidth = width * u; c.strokeStyle = ink; c.stroke(); }
    c.strokeStyle = BRASS(0.55); c.lineWidth = 1.5 * u; c.beginPath();
    const N = 30, wall = Rw * Math.cos(Math.PI / 6);
    for (let s = 0; s < 6; s++) for (let i = 0; i < N; i++) {
      const a = (s * TAU) / 6, t = ((i + 0.5) / N - 0.5) * Rw * 0.94, room = Math.sqrt(Rw * Rw - t * t) - wall - 3.5 * u, len = room * (0.55 + 0.45 * hash01(84, s, i));
      if (len < 1.5 * u) continue;
      const p = (d: number): [number, number] => [cx + Math.cos(a) * d - Math.sin(a) * t, cy + Math.sin(a) * d + Math.cos(a) * t];
      c.moveTo(...p(wall + 2.5 * u)); c.lineTo(...p(wall + 2.5 * u + len));
    }
    c.stroke();
  }
}
