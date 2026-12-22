import { A, BED_DOOR, CEIL, HALL_HW, PASS, SHELF_WALLS } from '../layout';
import { RGB, Slot, coin, few, hsv, hue, int, lightColor, oneOf, real, turn } from './core';
import { TAU, lerp } from '../../util/math';
import { CellState, DOOR, RoomSound, addGlow } from './state';
import { FLOOR_IN, FLOOR_OUT, Placer, hexMax } from './placer';

// 床と建物の異変: 水と積もるもの（FLOOR）・床に描かれたもの（MARKS）・扉（DOORS）・階段（STAIRS）・壁の色（WALLS）・音（SOUND）


// ── 水と積もるもの ──
/** 床に積もるもの: 名前と、もとの色 */
const COVERS: [string, RGB][] = [
  ['砂', [0.42, 0.33, 0.2]], ['雪', [0.66, 0.68, 0.72]], ['灰', [0.2, 0.195, 0.19]], ['煤', [0.03, 0.028, 0.026]],
  ['苔', [0.05, 0.1, 0.03]], ['塩', [0.6, 0.58, 0.55]], ['錆', [0.22, 0.08, 0.03]], ['花粉', [0.45, 0.36, 0.05]],
];

export const FLOOR = new Slot<CellState>('floor', '床', (c) => 1.2 + c.air.damp)
  .add('flood', '薄く水の張った室', (c) => 1.4 + 2 * c.air.damp, { ripple: real(0.3, 6, 4), h: hue(), s: real(0, 0.5, 3) }, (s, k) => { s.floor.damp = 1.2; s.floor.ripple = k.ripple; s.floor.water = hsv(k.h, k.s, 1.1); })
  .add('ghost', '水の中だけに灯る灯り', 1.3, { v: real(0.7, 1.4), h: hue(), s: real(0.1, 0.7, 4), low: real(0.05, 0.12) }, (s, k) => {
    // 頭上の灯りは消えているのに、水面には映っている
    s.floor.damp = 1.2; s.floor.ghost = k.v; s.floor.water = lightColor(k.h, k.s); s.floor.ripple = 0.5;
    s.lamps.forEach((l) => { l.light = k.low; l.look = k.low * 0.7; });
  })
  .add('puddles', '水たまり', (c) => 1 + 1.5 * c.air.damp, { d: real(0.45, 0.95), scale: real(0.5, 3, 5), h: hue(), s: real(0, 0.6, 3) }, (s, k) => { s.floor.damp = k.d; s.floor.scale = k.scale; s.floor.water = hsv(k.h, k.s, 1.1); })
  .add('black', '黒い水の室', 1, { ripple: real(0, 2, 3), full: coin(0.7) }, (s, k) => { s.floor.damp = k.full ? 1.2 : 0.8; s.floor.water = [0.35, 0.35, 0.4]; s.floor.ripple = k.ripple; })
  .add('cover', '床に積もったもの', 2.4, { what: int(0, COVERS.length - 1), f: real(0.3, 1.1, 6), v: real(0.7, 1.2, 3), scale: real(0.5, 2.6, 4), mounds: few(0, 4) }, (s, k, c, rnd) => {
    const rgb = COVERS[k.what][1].map((v) => v * k.v) as RGB;
    s.floor.cover = k.f; s.floor.coverRgb = rgb; s.floor.coverScale = k.scale;
    // 歩く道に掛からない、上下 2 つの角に吹き溜まる
    if (k.mounds) s.props.push((p) => {
      for (let i = 0; i < k.mounds; i++) { const r = 0.3 + rnd() * 0.45, m = i % 2 ? -1 : 1; p.put('mound', (i > 1 ? 0.5 : 0) * (rnd() - 0.5), -0.01, m * (3.5 - (i > 1 ? 0.3 : 0)), { s: [r, 0.1 + rnd() * 0.35, r], yaw: rnd() * 6, color: rgb }); }
    });
  })
  .add('colored', '色のついた床', 1, { h: hue(), s: real(0.2, 0.8, 4), v: real(0.05, 0.4, 4) }, (s, k) => { s.floor.cover = 1.4; s.floor.coverRgb = hsv(k.h, k.s, k.v); });

// ── 描かれたもの ──
const CHALK: RGB[] = [[0.5, 0.49, 0.45], [0.42, 0.1, 0.07], [0.02, 0.019, 0.018], [0.42, 0.33, 0.1], [0.12, 0.2, 0.36]];
const ink = { tone: int(0, CHALK.length - 1), w: real(0.012, 0.045, 3) };
const onFloor = (x: number, z: number) => { const m = hexMax(x, z); return m > FLOOR_IN + 0.02 && m < FLOOR_OUT + 0.02; };
/** 床の上だけに線を引く（換気孔や棚に掛かる所は飛ばす） */
function stroke(p: Placer, x0: number, z0: number, x1: number, z1: number, w: number, c: RGB, y = 0) {
  const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, z1 - z0) / 0.16));
  const X = (i: number) => lerp(x0, x1, i / n), Z = (i: number) => lerp(z0, z1, i / n);
  let from = -1;
  for (let i = 0; i <= n; i++) {
    const good = i < n && onFloor(X(i), Z(i)) && onFloor(X(i + 1), Z(i + 1));
    if (good && from < 0) from = i;
    if (!good && from >= 0) { p.line(X(from), Z(from), X(i), Z(i), w, c, y); from = -1; }
  }
}
function circle(p: Placer, r: number, w: number, c: RGB, a0 = 0, a1 = TAU, y = 0) {
  const n = Math.max(6, Math.ceil(((a1 - a0) * r) / 0.17));
  for (let i = 0; i < n; i++) { const a = lerp(a0, a1, i / n), b = lerp(a0, a1, (i + 1) / n); stroke(p, Math.cos(a) * r, Math.sin(a) * r, Math.cos(b) * r, Math.sin(b) * r, w, c, y); }
}

export const MARKS = new Slot<CellState>('marks', '床に描かれたもの', () => 1.2)
  .add('circles', '同心円', 1.2, { ...ink, n: int(1, 5), r: real(1.75, 2.4, 4), gap: real(0.12, 0.35, 3), cut: real(0, 1.6, 4), a: turn(8) }, (s, k) => {
    s.props.push((p) => { for (let i = 0; i < k.n; i++) circle(p, k.r + i * k.gap, k.w, CHALK[k.tone], k.a + i * 0.7, k.a + i * 0.7 + TAU - k.cut, i * 0.0005); });
  })
  .add('star', '星形と多角形', 1.3, { ...ink, n: int(3, 12), skip: int(1, 4), r: real(2.3, 3.1, 4), a: turn(8) }, (s, k) => {
    s.props.push((p) => { for (let i = 0; i < k.n; i++) { const a = k.a + (i / k.n) * TAU, b = k.a + ((i + k.skip) / k.n) * TAU; stroke(p, Math.cos(a) * k.r, Math.sin(a) * k.r, Math.cos(b) * k.r, Math.sin(b) * k.r, k.w, CHALK[k.tone], (i % 3) * 0.0005); } });
  })
  .add('spiral', '渦巻き', 1.1, { ...ink, turns: real(1, 4, 6), dir: coin(), a: turn(8) }, (s, k) => {
    s.props.push((p) => {
      const n = Math.ceil(k.turns * 60), pt = (i: number) => { const f = i / n, t = k.a + (k.dir ? 1 : -1) * f * k.turns * TAU, r = lerp(1.62, 3.1, f); return [Math.cos(t) * r, Math.sin(t) * r]; };
      for (let i = 0; i < n; i++) { const [a, b] = pt(i), [c, d] = pt(i + 1); stroke(p, a, b, c, d, k.w, CHALK[k.tone]); }
    });
  })
  .add('hexes', '六角形の図', 1.4, { ...ink, r: real(0.22, 0.5, 4), rings: int(1, 7), a: turn(6), d: real(2.2, 2.7, 3) }, (s, k, c, rnd) => {
    // 図書館の平面図のように、六角形がいくつも連なっている
    s.props.push((p) => {
      const cx = Math.cos(k.a) * k.d, cz = Math.sin(k.a) * k.d;
      for (let j = 0; j < k.rings; j++) {
        const t = (j * Math.PI) / 3 + k.a, x = j ? cx + Math.cos(t) * k.r * 1.732 : cx, z = j ? cz + Math.sin(t) * k.r * 1.732 : cz;
        for (let i = 0; i < 6; i++) { const a = Math.PI / 6 + (i * Math.PI) / 3 + k.a, b = a + Math.PI / 3; if (rnd() < 0.94) stroke(p, x + Math.cos(a) * k.r, z + Math.sin(a) * k.r, x + Math.cos(b) * k.r, z + Math.sin(b) * k.r, k.w * 0.6, CHALK[k.tone], j * 0.0004); }
      }
    });
  })
  .add('tally', '数えた跡', 1.4, { ...ink, n: int(6, 70), a: turn(), d: real(2.2, 2.8, 3) }, (s, k, c, rnd) => {
    s.props.push((p) => {
      const ux = -Math.sin(k.a), uz = Math.cos(k.a), vx = Math.cos(k.a), vz = Math.sin(k.a), W = 25;
      for (let i = 0; i < k.n; i++) {
        const row = Math.floor(i / W), g = Math.floor((i % W) / 5), j = i % 5, u = g * 0.3 + (j < 4 ? j * 0.05 : 0.075) - 0.65, d = k.d - row * 0.2;
        const x = vx * d + ux * u, z = vz * d + uz * u, l = 0.065 + rnd() * 0.02;
        if (j < 4) stroke(p, x - vx * l, z - vz * l, x + vx * l, z + vz * l, k.w * 0.55, CHALK[k.tone]);
        else stroke(p, x - ux * 0.12 - vx * l * 0.6, z - uz * 0.12 - vz * l * 0.6, x + ux * 0.12 + vx * l * 0.6, z + uz * 0.12 + vz * l * 0.6, k.w * 0.55, CHALK[k.tone], 0.0006);
      }
    });
  })
  .add('rays', '換気孔から伸びる線', 1.1, { ...ink, n: int(3, 36), a: turn(6), len: real(0.4, 1.7, 4), curve: real(0, 0.6, 3) }, (s, k) => {
    s.props.push((p) => { for (let i = 0; i < k.n; i++) {
      const t = k.a + (i / k.n) * TAU, m = 1.5 / Math.max(...[0, 1, 2, 3, 4, 5].map((j) => Math.cos(t - (j * Math.PI) / 3)));
      stroke(p, Math.cos(t) * m, Math.sin(t) * m, Math.cos(t + k.curve) * (m + k.len), Math.sin(t + k.curve) * (m + k.len), k.w, CHALK[k.tone]);
    } });
  })
  .add('arrows', '矢印', 1.2, { ...ink, n: int(1, 7), to: oneOf(0, 1, 2), a: turn(8) }, (s, k) => {
    // 換気孔を指すもの、背を向けるもの、ぐるりと回るもの
    s.props.push((p) => { for (let i = 0; i < k.n; i++) {
      const t = k.a + (i / k.n) * TAU, x = Math.cos(t) * 2.35, z = Math.sin(t) * 2.35, d = k.to === 0 ? t + Math.PI : k.to === 1 ? t : t + Math.PI / 2;
      const ux = Math.cos(d) * 0.22, uz = Math.sin(d) * 0.22;
      stroke(p, x - ux, z - uz, x + ux, z + uz, k.w, CHALK[k.tone]);
      for (const e of [2.5, -2.5]) stroke(p, x + ux, z + uz, x + ux + Math.cos(d + e) * 0.13, z + uz + Math.sin(d + e) * 0.13, k.w, CHALK[k.tone], 0.0006);
    } });
  })
  .add('prints', '足跡', 1.8, { kind: oneOf(0, 0, 1, 2), side: coin(), dir: coin(), end: oneOf(0, 1, 2), n: int(9, 15), foot: coin() }, (s, k) => {
    // 濡れた跡・白い粉の跡・煤の跡。換気孔の縁で終わるもの、棚の前で終わるもの、通り抜けるもの
    const rgb = ([[0.045, 0.042, 0.038], [0.42, 0.4, 0.36], [0.018, 0.017, 0.016]] as RGB[])[k.kind], m = k.side ? 1 : -1;
    const path = (f: number): [number, number] => k.end === 0 ? [lerp(-3.4, -1.62, f), m * lerp(1.34, 0.25, f)]
      : k.end === 1 ? [lerp(-3.4, 0.9, f), m * lerp(1.34, 2.85, Math.sqrt(f))]
      : [lerp(-3.4, 3.4, f), m * (1.45 + 0.75 * Math.cos((lerp(-1, 1, f) * Math.PI) / 2) ** 2)];
    s.props.push((p) => {
      const n = k.end === 2 ? k.n : Math.ceil(k.n * 0.6);
      for (let i = 0; i < n; i++) {
        const [x, z] = path(i / n), [x2, z2] = path((i + 0.5) / n), a = Math.atan2(x2 - x, z2 - z), o = (i % 2 ? 1 : -1) * 0.085;
        p.floor('print', x + Math.cos(a) * o, z - Math.sin(a) * o, { yaw: a + (k.dir ? 0 : Math.PI), color: rgb });
      }
    });
  })
  .add('dots', '点の輪', 1, { ...ink, n: int(6, 60), r: real(1.75, 3, 5), size: real(0.03, 0.12, 3), wav: real(0, 0.3, 3), k: int(2, 9) }, (s, k) => {
    s.props.push((p) => { for (let i = 0; i < k.n; i++) { const t = (i / k.n) * TAU, r = k.r + k.wav * Math.sin(t * k.k); if (onFloor(Math.cos(t) * r, Math.sin(t) * r)) p.floor('dot', Math.cos(t) * r, Math.sin(t) * r, { s: [k.size, 1, k.size], color: CHALK[k.tone] }); } });
  });

// ── 扉 ──
const bedX = (BED_DOOR.x0 + BED_DOOR.x1) / 2;
export const DOORS = new Slot<CellState>('doors', '扉', () => 1.3)
  .add('ajar', '半開きの扉', 1.6, { ang: real(0.12, 1.5, 7), wc: coin(0.3), inside: oneOf('', '', 'chair', 'cot', 'trunk', 'frame', 'desk', 'cage'), lit: coin(0.4), h: hue(), s: real(0.2, 0.8, 3), v: real(0.1, 0.5, 3) }, (s, k) => {
    const side = k.wc ? -1 : 1;
    s.doors |= k.wc ? DOOR.WC_OPEN : DOOR.BED_OPEN;
    if (k.lit) addGlow(s, 1, { x: bedX, y: 0.9, z: side * (HALL_HW + 0.35), rgb: lightColor(k.h, k.s).map((v) => v * k.v) as RGB, soft: 0.12, leak: true });
    s.props.push((p) => {
      p.put('leaf', BED_DOOR.x0 + 0.01, 0, side * (HALL_HW + 0.09), { yaw: -side * k.ang });
      if (k.inside) p.put(k.inside, bedX, 0, side * (HALL_HW + 0.95), { yaw: side > 0 ? Math.PI : 0 });
    });
  })
  .add('light', '扉の下から漏れる光', 1.6, { both: coin(0.25), wc: coin(0.35), h: hue(), s: real(0.1, 0.85, 4), v: real(0.35, 1.2, 4), low: real(0.4, 0.9, 3), move: oneOf(0, 0, 1, 2) }, (s, k) => {
    // ホールの灯りを少し落として、足もとの光が分かるようにする
    const side = k.wc ? -1 : 1, rgb = lightColor(k.h, k.s);
    s.doors |= k.both ? DOOR.BED_LIGHT | DOOR.WC_LIGHT : k.wc ? DOOR.WC_LIGHT : DOOR.BED_LIGHT;
    s.lamps.forEach((l) => { l.light *= k.low; l.look *= k.low; });
    addGlow(s, 1, {
      x: bedX, y: 0.05, z: side * (HALL_HW - 0.02), rgb: rgb.map((v) => v * k.v * 0.13) as RGB, soft: 0.05, leak: true,
      // 扉の向こうを、ときどき何かが横切る
      move: k.move === 0 ? undefined : k.move === 1 ? (e) => 0.75 + 0.25 * Math.sin(e.t * 0.9) : (e) => { const f = (e.t % 23) / 1.6; return f < 1 ? 1 - 0.85 * Math.sin(f * Math.PI) : 1; },
    });
  })
  .add('false', 'どこにも通じない扉', 1.6, { where: int(0, 5), n: few(1, 4), a: turn(), size: real(0.45, 1, 4), up: real(0, 0.9, 4), x: real(5.1, 6.0, 4) }, (s, k) => {
    s.props.push((p) => { for (let i = 0; i < k.n; i++) {
      const size = k.size * (1 - i * 0.12), t = k.a + i * 2.1, right = k.a > Math.PI;
      if (k.where === 0) p.put('door', k.x + i * 0.5 - 0.2, k.up * (2.5 - 2.08 * size) * 0.9, -HALL_HW + 0.032, { s: size });                          // ホールの壁（床から浮いていることもある）
      else if (k.where === 1) { if (i < 2) p.put('door', right === (i === 0) ? 6.9 : 4.3, CEIL - 0.002, -0.76 * size, { s: size * 0.75, pitch: Math.PI / 2 }); } // ホールの天井
      else if (k.where === 2) p.put('door', Math.cos(t) * 1.75, CEIL - 0.004, Math.sin(t) * 1.75, { yaw: Math.PI / 2 - t, pitch: Math.PI / 2, s: size * 0.7 });  // 閲覧室の天井
      else if (k.where === 3) p.put('door', Math.cos(t) * 1.75, 0.002, Math.sin(t) * 1.75, { yaw: -Math.PI / 2 - t, pitch: -Math.PI / 2, s: size * 0.62 });       // 床の上げ蓋
      else if (k.where === 4) p.put('door', PASS.x1 - 0.001, 0, 3.4 + i * 1.0, { yaw: -Math.PI / 2, s: size * 0.98 });                                             // 横通路の壁
      else if (i < 2) { const x = right === (i === 0) ? 2.45 : -2.45; p.put('door', x, 0, 0, { yaw: Math.PI / 2 + k.a * 0.1, s: size }); p.solids.push([x, 0, 0.3]); } // 開口の真ん中に、扉だけが立っている
    } });
  });

// ── 階段 ──
export const STAIRS = new Slot<CellState>('stairs', '階段', () => 0.7)
  .add('broken', '段の欠けた階段', 1.4, { n: few(1, 5), first: int(2, 13), gap: int(1, 4) }, (s, k) => { for (let i = 0; i < k.n; i++) s.missing |= 1 << ((k.first + i * k.gap) % 16); s.missing &= ~1; })
  .add('roped', '綱の張られた階段', 1, { n: int(1, 3), y: real(0.55, 0.95, 3) }, (s, k) => { s.props.push((p) => { for (let i = 0; i < k.n; i++) p.put('rope', 4.6, k.y - i * 0.24, -0.72, { pitch: -Math.PI / 2, s: [1.1, 1.44, 1.1] }); }); });

// ── 壁の色 ──
export const WALLS = new Slot<CellState>('walls', '壁と木の色', () => 1.3)
  .add('white', '白く塗られた室', 1.4, { v: real(0.45, 0.75, 3), f: real(0.6, 0.97, 4), h: hue(0.05, 0.65, 5), s: real(0, 0.12, 2) }, (s, k) => { s.paint = hsv(k.h, k.s, k.v); s.painted = k.f; })
  .add('soot', '煤けた室', 1.3, { v: real(0.012, 0.05, 3), f: real(0.5, 0.95, 4) }, (s, k) => { s.paint = [k.v, k.v * 0.92, k.v * 0.85]; s.painted = k.f; })
  .add('dyed', 'ひと色の壁の室', 1.6, { h: hue(), s: real(0.25, 0.85, 4), v: real(0.06, 0.4, 4), f: real(0.4, 0.92, 4) }, (s, k) => { s.paint = hsv(k.h, k.s, k.v); s.painted = k.f; })
  .add('gilded', '金に塗られた室', 0.6, { f: real(0.6, 0.95, 3), v: real(0.25, 0.5, 3) }, (s, k) => { s.paint = [k.v, k.v * 0.68, k.v * 0.22]; s.painted = k.f; });

// ── 音 ──
const sound = (s: CellState, kind: RoomSound['kind'], every: number, pitch: number, a: number, r = 2.6, y = 1.2) => { s.sound = { kind, every, pitch, x: Math.cos(a) * r, y, z: Math.sin(a) * r }; };
export const SOUND = new Slot<CellState>('sound', '室の音', () => 1)
  .add('tick', '時を刻む音', 1.4, { every: real(0.7, 1.8, 6), pitch: real(0.6, 1.6, 4), a: turn(6), clock: coin(0.6) }, (s, k) => {
    sound(s, 'tick', k.every, k.pitch, k.a, 2.7, 0.3);
    if (k.clock) s.props.push((p) => { p.floor('clock', Math.cos(k.a) * 2.7, Math.sin(k.a) * 2.7, { yaw: -k.a - Math.PI / 2 }); });
  })
  .add('drip', '滴る音', 1.2, { every: real(0.8, 4, 6), pitch: real(0.6, 1.5, 4), a: turn(6) }, (s, k) => { sound(s, 'drip', k.every, k.pitch, k.a, 2.2, 0.05); s.floor.damp = Math.max(s.floor.damp, 0.5); })
  .add('pages', '頁をめくり続ける音', 1.3, { every: real(1.6, 6, 5), pitch: real(0.8, 1.2, 2), a: turn(6) }, (s, k) => sound(s, 'pages', k.every, k.pitch, k.a))
  .add('bell', '遠い鐘', 1, { every: real(6, 18, 5), pitch: real(0.5, 1.6, 6), up: coin() }, (s, k) => sound(s, 'bell', k.every, k.pitch, 0, 0, k.up ? 9 : -9))
  .add('glass', '硝子の鳴る音', 1, { every: real(2.5, 9, 5), pitch: real(0.6, 1.8, 6), a: turn(6) }, (s, k) => sound(s, 'glass', k.every, k.pitch, k.a, 2.9, 2))
  .add('knock', '棚の裏を叩く音', 0.9, { every: real(5, 16, 5), pitch: real(0.7, 1.4, 4), wall: int(0, 3) }, (s, k) => sound(s, 'knock', k.every, k.pitch, SHELF_WALLS[k.wall], A + 0.2, 1.3))
  .add('breath', '風の寝息', 1, { every: real(4, 8, 4), pitch: real(0.6, 1.5, 4) }, (s, k) => sound(s, 'breath', k.every, k.pitch, 0, 0, -1.5));
