import { A, CEIL, H, HALL_HW, SHELF_DEPTH, SHELF_WALLS, STAIR_ENTRY, STAIR_STEPS, STAIR_X, STAIR_Z } from '../layout';
import { hexPoint } from '../geo';
import { laneZ } from '../../player/autowalk';
import { FLOOR_IN, FLOOR_OUT, Placer, RAIL_TOP, railPoint } from './placer';

// 並べ方。「何を」置くかとは切り離してあるので、並べ方を 1 つ足すと、すべての小物で使えるようになる。
// 返すのは候補の地点だけ。置けない地点（道の上、棚の中、ほかの物と重なる所）は Placer が捨てる。

export interface Spot3 { x: number; y: number; z: number; /** 正面の向き */ yaw: number; pitch?: number; roll?: number; /** 並びの中の番号（0 から） */ i: number }
/** n = 数、a, b, c = 0..1 の調整値（意味は並べ方ごとに違う） */
export interface LayoutArgs { n: number; a: number; b: number; c: number; foot: number; rnd: () => number }
export interface Layout {
  id: string; name: string;
  /** どこに並べるか: floor = 床、rail = 手すりや段の上、air = 宙 */ on: 'floor' | 'rail' | 'air';
  area: 'room' | 'hall';
  min: number; max: number;
  make(o: LayoutArgs): Spot3[];
}

const TAU = Math.PI * 2;
const toward = (dx: number, dz: number) => Math.atan2(dx, dz);
/** 換気孔を向く角度 */
const inward = (x: number, z: number) => toward(-x, -z);
const range = (n: number) => Array.from({ length: Math.max(0, Math.round(n)) }, (_, i) => i);
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
/** 棚の前の点: wall = 0..3、u = 壁に沿う位置(-1..1)、d = 棚からの距離 */
function byShelf(wall: number, u: number, d: number): [number, number, number] {
  const phi = SHELF_WALLS[wall], l = A - SHELF_DEPTH - d;
  return [Math.cos(phi) * l - Math.sin(phi) * u * 1.3, Math.sin(phi) * l + Math.cos(phi) * u * 1.3, toward(-Math.cos(phi), -Math.sin(phi))];
}

export const LAYOUTS: Layout[] = [
  // ── 閲覧室の床 ──
  { id: 'single', name: 'ひとつだけ', on: 'floor', area: 'room', min: 1, max: 1, make: ({ a, b, c }) => {
    const t = a * TAU, [x, z] = hexPoint(mix(FLOOR_IN + 0.3, FLOOR_OUT - 0.25, b), t);
    return [{ x, y: 0, z, yaw: inward(x, z) + (c < 0.4 ? 0 : c < 0.6 ? Math.PI : (c - 0.6) * 15), i: 0 }];
  } },
  { id: 'axis', name: '換気孔に向き合う', on: 'floor', area: 'room', min: 1, max: 5, make: ({ n, a, b, c }) => {
    // 開口と換気孔のあいだ、回廊の中心線の上に 1 列
    const side = a < 0.5 ? -1 : 1, gap = mix(0.32, 0.5, b), away = c > 0.75;
    return range(n).map((i) => ({ x: side * (3.1 - i * gap), y: 0, z: 0, yaw: toward(away ? side : -side, 0), i }));
  } },
  { id: 'ring', name: '換気孔を囲む輪', on: 'floor', area: 'room', min: 5, max: 30, make: ({ n, a, b, c, foot }) => range(n).map((i) => {
    const t = (i / n + a) * TAU, [x, z] = hexPoint(mix(FLOOR_IN + 0.1 + foot, FLOOR_OUT - 0.1 - foot, b), t);
    return { x, y: 0, z, yaw: inward(x, z) + (c < 0.5 ? 0 : c < 0.75 ? Math.PI : Math.PI / 2), i };
  }) },
  { id: 'arc', name: '途切れた輪', on: 'floor', area: 'room', min: 3, max: 16, make: ({ n, a, b, c, foot }) => range(n).map((i) => {
    const t = a * TAU + (i / Math.max(1, n - 1)) * mix(0.8, 4.6, c), [x, z] = hexPoint(mix(FLOOR_IN + 0.08 + foot, FLOOR_OUT - 0.1 - foot, b), t);
    return { x, y: 0, z, yaw: inward(x, z), i };
  }) },
  { id: 'double', name: '二重の輪', on: 'floor', area: 'room', min: 12, max: 36, make: ({ n, a, b, foot }) => range(n).map((i) => {
    const outer = i % 2, t = (i / n + a) * TAU, [x, z] = hexPoint(outer ? FLOOR_OUT - 0.1 - foot : FLOOR_IN + 0.1 + foot + b * 0.2, t);
    return { x, y: 0, z, yaw: inward(x, z) + (outer ? 0 : Math.PI), i };
  }) },
  { id: 'spiral', name: '渦', on: 'floor', area: 'room', min: 14, max: 44, make: ({ n, a, b, c }) => range(n).map((i) => {
    const f = i / (n - 1), t = a * TAU + f * TAU * mix(1.2, 2.6, b) * (c < 0.5 ? 1 : -1), [x, z] = hexPoint(mix(FLOOR_IN + 0.12, FLOOR_OUT - 0.12, f), t);
    return { x, y: 0, z, yaw: -t + (c < 0.5 ? 0 : Math.PI), i };
  }) },
  { id: 'scatter', name: '散らばり', on: 'floor', area: 'room', min: 3, max: 40, make: ({ n, a, b, rnd }) => {
    // b が小さいほど、a の方角に寄って散らばる
    const bias = b < 0.4;
    return range(n).map((i) => {
      const t = bias ? a * TAU + (rnd() + rnd() - 1) * 1.6 : rnd() * TAU, [x, z] = hexPoint(mix(FLOOR_IN + 0.1, FLOOR_OUT - 0.1, Math.sqrt(rnd())), t);
      return { x, y: 0, z, yaw: rnd() * TAU, i };
    });
  } },
  { id: 'cluster', name: 'ひとかたまり', on: 'floor', area: 'room', min: 2, max: 12, make: ({ n, a, b, foot, rnd }) => {
    const [cx, cz] = hexPoint(mix(FLOOR_IN + 0.35, FLOOR_OUT - 0.35, b), a * TAU);
    return range(n).map((i) => { const t = i * 2.4 + a * 9, r = foot * 1.7 * Math.sqrt(i); return { x: cx + Math.cos(t) * r, y: 0, z: cz + Math.sin(t) * r, yaw: rnd() * TAU, i }; });
  } },
  { id: 'corners', name: '六つの角', on: 'floor', area: 'room', min: 2, max: 6, make: ({ n, a, foot }) => range(n).map((i) => {
    const t = Math.PI / 6 + ((i + Math.floor(a * 6)) * Math.PI) / 3, [x, z] = hexPoint(FLOOR_OUT - foot * 0.95 - 0.04, t);
    return { x, y: 0, z, yaw: inward(x, z), i };
  }) },
  { id: 'shelfrow', name: '棚の足もとの列', on: 'floor', area: 'room', min: 3, max: 18, make: ({ n, a, b, c, foot }) => {
    const w0 = Math.floor(a * 4), two = b > 0.6; // 1 面だけ、または向かい合う 2 面
    return range(n).map((i) => {
      const w = two && i % 2 ? (w0 + 2) % 4 : w0, m = two ? Math.ceil(n / 2) : n, k = two ? i >> 1 : i;
      const [x, z, yaw] = byShelf(w, m > 1 ? (k / (m - 1)) * 2 - 1 : 0, foot + 0.03);
      return { x, y: 0, z, yaw: yaw + (c < 0.7 ? 0 : Math.PI), i };
    });
  } },
  { id: 'lane', name: '道に沿った列', on: 'floor', area: 'room', min: 6, max: 26, make: ({ n, a, b, foot }) => {
    // 歩く道の内側か外側に、道なりに。両側なら花道になる
    const both = b > 0.5, m = both ? Math.ceil(n / 2) : n;
    return range(n).map((i) => {
      const s = both ? (i % 2 ? 1 : -1) : a < 0.5 ? 1 : -1, k = both ? i >> 1 : i, x = mix(-3.3, 3.3, m > 1 ? k / (m - 1) : 0.5);
      const off = (Math.min(foot, 0.2) + 0.14) * (both ? 1 : a % 0.5 < 0.25 ? 1 : -1);
      return { x, y: 0, z: s * (laneZ(x) + off), yaw: toward(0, -s), i };
    });
  } },
  { id: 'mirror', name: '左右対称', on: 'floor', area: 'room', min: 4, max: 24, make: ({ n, a, rnd }) => {
    const out: Spot3[] = [], axis = a < 0.5;
    for (let i = 0; out.length < n; i++) {
      const [x, z] = hexPoint(mix(FLOOR_IN + 0.15, FLOOR_OUT - 0.15, Math.sqrt(rnd())), rnd() * TAU), yaw = rnd() * TAU;
      out.push({ x, y: 0, z, yaw, i: i * 2 }, axis ? { x: -x, y: 0, z, yaw: -yaw, i: i * 2 + 1 } : { x, y: 0, z: -z, yaw: Math.PI - yaw, i: i * 2 + 1 });
      if (i > 60) break;
    }
    return out;
  } },
  { id: 'grid', name: '碁盤の目', on: 'floor', area: 'room', min: 9, max: 60, make: ({ n, a, b, foot }) => {
    const step = Math.max(0.24, foot * 2 + mix(0.06, 0.3, b)), rot = a < 0.5 ? 0 : Math.PI / 6, out: Spot3[] = [];
    for (let i = -14; i <= 14; i++) for (let j = -14; j <= 14; j++) {
      const u = i * step, w = j * step, x = u * Math.cos(rot) - w * Math.sin(rot), z = u * Math.sin(rot) + w * Math.cos(rot);
      out.push({ x, y: 0, z, yaw: rot, i: out.length });
    }
    // 換気孔に近い順に n 個ぶん
    return out.filter((p) => Placer.onFloor(p.x, p.z, foot)).sort((p, q) => Math.hypot(p.x, p.z) - Math.hypot(q.x, q.z)).slice(0, n).map((p, i) => ({ ...p, i }));
  } },
  { id: 'wedge', name: '三角の並び', on: 'floor', area: 'room', min: 3, max: 15, make: ({ n, a, foot }) => {
    const side = a < 0.5 ? -1 : 1, st = foot * 2.1 + 0.05, out: Spot3[] = [];
    for (let row = 0; out.length < n; row++) for (let k = 0; k <= row && out.length < n; k++) out.push({ x: side * (1.85 + row * st * 0.87), y: 0, z: (k - row / 2) * st, yaw: toward(side, 0), i: out.length });
    return out;
  } },
  { id: 'trail', name: '点々と続く道', on: 'floor', area: 'room', min: 6, max: 22, make: ({ n, a, b, rnd }) => {
    // 開口から換気孔、または反対の開口まで
    const s = a < 0.5 ? 1 : -1, side = a % 0.5 < 0.25 ? 1 : -1, toShaft = b < 0.5;
    return range(n).map((i) => {
      const f = i / (n - 1), x = toShaft ? s * mix(3.5, 1.75, f) : s * mix(3.5, -3.5, f), z = toShaft ? side * mix(1.4, 0.2, f) : side * (laneZ(x) - 0.3) + (rnd() - 0.5) * 0.08;
      return { x: x + (rnd() - 0.5) * 0.06, y: 0, z, yaw: toward(-s, toShaft ? -side * 0.7 : 0), i };
    });
  } },
  { id: 'pair', name: '向かい合うふたつ', on: 'floor', area: 'room', min: 2, max: 2, make: ({ a, b, c, foot }) => {
    // 換気孔を挟んで、または膝を突き合わせて
    if (c < 0.5) { const [x, z] = hexPoint(mix(FLOOR_IN + foot + 0.1, FLOOR_OUT - foot, b), a * TAU); return [{ x, y: 0, z, yaw: inward(x, z), i: 0 }, { x: -x, y: 0, z: -z, yaw: inward(-x, -z), i: 1 }]; }
    const s = a < 0.5 ? -1 : 1, g = foot + mix(0.06, 0.25, b);
    return [{ x: s * (2.45 - g), y: 0, z: 0, yaw: toward(s, 0), i: 0 }, { x: s * (2.45 + g), y: 0, z: 0, yaw: toward(-s, 0), i: 1 }];
  } },
  // ── 手すりの上 ──
  { id: 'rail', name: '手すりの列', on: 'rail', area: 'room', min: 1, max: 42, make: ({ n, a, b }) => {
    const gap = Math.min(6 / n, mix(0.14, 1, b)); // 詰めて並ぶことも、ぐるりと 1 周することもある
    return range(n).map((i) => { const [x, z, yaw] = railPoint(a * 6 + i * gap); return { x, y: RAIL_TOP, z, yaw, i }; });
  } },
  { id: 'railposts', name: '手すりの角', on: 'rail', area: 'room', min: 1, max: 6, make: ({ n, a }) => range(n).map((i) => {
    const [x, z, yaw] = railPoint(Math.floor(a * 6) + i + 0.0001); return { x, y: RAIL_TOP + 0.02, z, yaw, i };
  }) },
  // ── 宙 ──
  { id: 'halo', name: '宙の輪', on: 'air', area: 'room', min: 6, max: 30, make: ({ n, a, b, c }) => range(n).map((i) => {
    const t = (i / n + a) * TAU, r = mix(0.5, 1.05, b); return { x: Math.cos(t) * r, y: mix(0.9, 2.1, c), z: Math.sin(t) * r, yaw: -t, i };
  }) },
  { id: 'helix', name: '換気孔を巡る螺旋', on: 'air', area: 'room', min: 8, max: 36, make: ({ n, a, b, c }) => range(n).map((i) => {
    // 上下の階とつながるように、1 階でちょうど整数回まわる
    const f = i / n, turns = 1 + Math.floor(b * 3), t = a * TAU + f * TAU * turns, r = mix(0.55, 1.05, c); return { x: Math.cos(t) * r, y: f * H, z: Math.sin(t) * r, yaw: -t, i };
  }) },
  { id: 'swarm', name: '宙に散らばる', on: 'air', area: 'room', min: 5, max: 34, make: ({ n, a, b, rnd }) => range(n).map((i) => {
    const wide = b > 0.45, t = rnd() * TAU, r = Math.sqrt(rnd()) * (wide ? 3 : 1.05), y = mix(wide ? 1.95 : 0.4, 2.45, rnd());
    return { x: Math.cos(t) * r, y, z: Math.sin(t) * r, yaw: rnd() * TAU, pitch: (rnd() - 0.5) * 1.6 * a, roll: (rnd() - 0.5) * 1.6 * a, i };
  }) },
  { id: 'ceiling', name: '天井に貼りつく', on: 'air', area: 'room', min: 1, max: 14, make: ({ n, a, b }) => range(n).map((i) => {
    // 床にあるはずのものが、そのまま天井にある
    const t = (i / n + a) * TAU, [x, z] = hexPoint(mix(1.75, 2.9, n === 1 ? b : 0.3 + b * 0.5), t); return { x, y: CEIL - 0.002, z, yaw: inward(x, z), roll: Math.PI, i };
  }) },
  // ── ホール ──
  { id: 'hallwall', name: 'ホールの壁ぎわ', on: 'floor', area: 'hall', min: 1, max: 9, make: ({ n, a, b, foot }) => {
    const s = a < 0.5 ? 1 : -1, x0 = mix(3.95, 5.2, b);
    return range(n).map((i) => ({ x: x0 + i * (foot * 2 + 0.06), y: 0, z: s * (HALL_HW - 0.08 - foot), yaw: toward(0, -s), i }));
  } },
  { id: 'hallcorner', name: 'ホールの隅', on: 'floor', area: 'hall', min: 1, max: 4, make: ({ n, a, foot }) => range(n).map((i) => {
    const k = (i + Math.floor(a * 4)) % 4, sx = k & 1 ? 1 : -1, sz = k & 2 ? 1 : -1; return { x: STAIR_X + sx * (1.72 - foot), y: 0, z: sz * (HALL_HW - 0.08 - foot), yaw: toward(-sx, -sz), i };
  }) },
  { id: 'hallfloor', name: 'ホールの床', on: 'floor', area: 'hall', min: 2, max: 16, make: ({ n, rnd }) => range(n).map((i) => ({ x: 3.8 + rnd() * 3.6, y: 0, z: (rnd() * 2 - 1) * 1.68, yaw: rnd() * TAU, i })) },
  { id: 'stairring', name: '階段を囲む', on: 'floor', area: 'hall', min: 4, max: 14, make: ({ n, a, foot }) => range(n).map((i) => {
    const t = STAIR_ENTRY + 0.75 + ((i + a * 0.5) / n) * (TAU - 1.5), r = 0.94 + foot; return { x: STAIR_X + Math.cos(t) * r, y: 0, z: STAIR_Z + Math.sin(t) * r, yaw: toward(Math.cos(t), Math.sin(t)), i };
  }) },
  { id: 'steps', name: '階段の段ごと', on: 'rail', area: 'hall', min: 1, max: 16, make: ({ n, a, b, c }) => {
    const every = Math.max(1, Math.min(3, Math.floor(STAIR_STEPS / n))), first = Math.floor(a * STAIR_STEPS);
    return range(n).map((i) => {
      const k = (first + i * every) % STAIR_STEPS, t = STAIR_ENTRY + (k + 0.55) * (TAU / STAIR_STEPS), r = mix(0.32, 0.72, c);
      return { x: STAIR_X + Math.cos(t) * r, y: ((k + 1) * H) / STAIR_STEPS, z: STAIR_Z + Math.sin(t) * r, yaw: -t + (b < 0.5 ? 0 : Math.PI / 2), i };
    });
  } },
  { id: 'passage', name: '横通路に続く', on: 'floor', area: 'hall', min: 3, max: 12, make: ({ n, a, foot }) => range(n).map((i) => {
    const s = a < 0.34 ? 1 : a < 0.67 ? -1 : i % 2 ? 1 : -1; return { x: 6.9 + s * (0.42 - Math.min(foot, 0.14)), y: 0, z: mix(2.3, 6.6, n > 1 ? i / (n - 1) : 0.5), yaw: toward(-s, 0), i };
  }) },
];
