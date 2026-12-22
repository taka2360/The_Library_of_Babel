import { A, D, H, HALL_HW, P, PASS, SHAFT_A, SHELF_DEPTH, SHELF_WALLS, SIDE_ROOM, STAIR_R, STAIR_X } from '../world/layout';
import { fit } from './compass';
import { TAU } from '../util/math';
import { floorText } from '../world/names';

// 足元の平面図。館内と同じ寸法で描き、向いているほうを上にして回す。通った室には灯りが残る。
// 右の縁は階の目盛り。螺旋階段を上り下りすると、段に合わせて動く。

export interface PlanView { /** 室の番号と、その中の位置（m） */ q: number; r: number; x: number; y: number; zz: number; /** 基準の階 */ z: number; yaw: number; stair: boolean }

const VIEW = 11.5; // 図の半径に収まる広さ（m）
const HEX = A / Math.cos(Math.PI / 6);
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

export class FloorPlan {
  private geo = build();
  private seen = new Set<string>();
  private last = '';
  constructor(private cv: HTMLCanvasElement) {}

  visit(q: number, r: number, z: number) { this.seen.add(`${q},${r},${z}`); this.last = ''; }

  draw(s: PlanView) {
    const key = `${s.q},${s.r},${s.z},${s.x.toFixed(2)},${s.y.toFixed(2)},${s.zz.toFixed(2)},${s.yaw.toFixed(3)},${this.cv.clientWidth}`;
    if (key === this.last) return;
    const f = fit(this.cv);
    if (!f) return;
    this.last = key;
    const { c, w, h, u } = f, R = h / 2 - 4 * u, cx = R + 6 * u, cy = h / 2, k = R / VIEW, floor = s.z + Math.round(s.y / H);
    c.clearRect(0, 0, w, h);
    const rim = new Path2D();
    for (let i = 0; i < 6; i++) { const t = ((i * 60 + 30) * Math.PI) / 180; rim.lineTo(cx + Math.cos(t) * R, cy + Math.sin(t) * R); }
    rim.closePath();
    c.save(); c.clip(rim);
    const g = c.createRadialGradient(cx, cy, 0, cx, cy, R);
    g.addColorStop(0, 'rgba(24,17,9,.78)'); g.addColorStop(1, 'rgba(6,4,2,.72)');
    c.fillStyle = g; c.fillRect(0, 0, w, h);
    c.translate(cx, cy); c.rotate(s.yaw); c.scale(k, k); c.translate(-s.x, -s.zz);
    // 視線の届く先を、ほのかに照らす
    c.save(); c.translate(s.x, s.zz); c.rotate(-s.yaw);
    const v = c.createRadialGradient(0, 0, 0, 0, 0, 7);
    v.addColorStop(0, 'rgba(255,222,160,.4)'); v.addColorStop(1, 'rgba(255,222,160,0)');
    c.fillStyle = v; c.beginPath(); c.moveTo(0, 0); c.arc(0, 0, 7, -Math.PI / 2 - 0.62, -Math.PI / 2 + 0.62); c.closePath(); c.fill();
    c.restore();
    for (let dq = -2; dq <= 2; dq++) for (let dr = -2; dr <= 2; dr++) {
      c.save(); c.translate(dr * P, dq * D);
      if (this.seen.has(`${s.q + dq},${s.r + dr},${floor}`)) { c.fillStyle = 'rgba(214,164,86,.2)'; c.fill(this.geo.room); }
      c.fillStyle = 'rgba(0,0,0,.6)'; c.fill(this.geo.hole);
      c.fillStyle = 'rgba(201,160,99,.42)'; c.fill(this.geo.shelf);
      c.strokeStyle = 'rgba(214,180,122,.55)'; c.lineWidth = 0.7 * u / k; c.stroke(this.geo.fine); c.stroke(this.geo.hole);
      c.strokeStyle = 'rgba(244,213,156,.92)'; c.lineWidth = 1.5 * u / k; c.stroke(this.geo.wall);
      c.restore();
    }
    c.restore();
    // 自分
    c.fillStyle = '#fff4dd'; c.strokeStyle = 'rgba(0,0,0,.8)'; c.lineWidth = 2 * u; c.lineJoin = 'round';
    c.beginPath(); c.moveTo(cx, cy - 9 * u); c.lineTo(cx + 6 * u, cy + 6.5 * u); c.lineTo(cx, cy + 3 * u); c.lineTo(cx - 6 * u, cy + 6.5 * u); c.closePath(); c.stroke(); c.fill();
    // 枠と、枠の上を回る北の印
    c.strokeStyle = 'rgba(214,180,122,.8)'; c.lineWidth = 1.2 * u; c.stroke(rim);
    c.save(); c.translate(cx, cy); c.scale(0.955, 0.955); c.translate(-cx, -cy); c.strokeStyle = 'rgba(214,180,122,.3)'; c.lineWidth = u; c.stroke(rim); c.restore();
    const a = s.yaw - Math.PI / 2, m = ((a - Math.PI / 6) % (Math.PI / 3) + Math.PI / 3) % (Math.PI / 3), e = (R * Math.cos(Math.PI / 6)) / Math.cos(m - Math.PI / 6) - 13 * u;
    c.font = `700 ${13 * u}px "Palatino Linotype", Palatino, "Times New Roman", serif`; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.shadowColor = '#000'; c.shadowBlur = 5 * u; c.fillStyle = '#f4d59c';
    c.fillText('N', cx + Math.cos(a) * e, cy + Math.sin(a) * e);

    // 階の目盛り
    const x = cx + R + 16 * u, step = 34 * u, now = s.z + s.y / H, top = 14 * u, bot = h - 14 * u;
    c.fillStyle = 'rgba(214,180,122,.6)'; c.fillRect(x, top, Math.max(1, u), bot - top);
    c.textAlign = 'left';
    for (let i = Math.floor(now) - 4; i <= Math.ceil(now) + 4; i++) for (let j = 0; j < 4; j++) {
      const y = cy - (i + j / 4 - now) * step;
      if (y < top || y > bot) continue;
      const near = Math.max(0, 1 - Math.abs(y - cy) / (h * 0.52));
      c.fillStyle = `rgba(244,213,156,${j ? 0.45 * near : near})`;
      c.fillRect(x, y, (j ? 4 : 10) * u, Math.max(1, u));
      if (!j && i !== floor) { c.font = `${11 * u}px "Palatino Linotype", Palatino, serif`; c.fillText(floorText(i), x + 15 * u, y); }
    }
    const fy = cy - (floor - now) * step, label = floorText(floor);
    c.font = `700 ${(label.length > 3 ? 12 : 19) * u}px "Palatino Linotype", Palatino, serif`; c.fillStyle = '#fff1d6'; c.fillText(label, x + 15 * u, fy);
    c.fillStyle = '#fff1d6'; c.beginPath(); c.moveTo(x - 2 * u, cy); c.lineTo(x - 9 * u, cy - 5 * u); c.lineTo(x - 9 * u, cy + 5 * u); c.closePath(); c.fill();
    c.shadowBlur = 0;
  }
}
