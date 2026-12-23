import * as THREE from 'three';
import { far } from '../world/far';
import { axes, roomName } from '../world/names';
import { FINE_W, hexPath, LINE_W, sigil } from '../world/sigil';
import { mod } from '../util/math';

// ホールの道標。左右にある二つの六角形の名・紋章・方角を、真鍮の板に刻む。
// 板はホールごとに違うので、見えうるホールのぶんだけを描き、室を移るたびに新しいものを足す。
// 赤 = 刻んで黒い漆を入れた字、緑 = 浮き彫りの縁と紋章。

/** 描いておくホール: 室の向き 4 つ × 階 3 つ（番号の余りで場所が決まるので、移っても描き直さなくてよい） */
export const PLATE_NR = 4, PLATE_NZ = 3;
const W = 1024, H = 512;
const FONT = '"Palatino Linotype", "Book Antiqua", Palatino, "Times New Roman", serif';
const INK = '#f00', RAISED = '#0f0';

export class Signposts {
  readonly texture: THREE.DataArrayTexture;
  private data = new Uint8Array(W * H * 2 * PLATE_NR * PLATE_NZ);
  private held: string[] = Array(PLATE_NR * PLATE_NZ).fill('');
  private queue: [number, number, number][] = [];
  /** 描いてある板の、一帯 */
  private area: number | undefined;
  /** 室を移った瞬間の仕事と重ならないよう、数フレーム待ってから描く */
  private rest = 0;
  private c: CanvasRenderingContext2D;

  constructor() {
    const cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    this.c = cv.getContext('2d', { willReadFrequently: true })!;
    const t = (this.texture = new THREE.DataArrayTexture(this.data, W, H, PLATE_NR * PLATE_NZ));
    t.format = THREE.RGFormat; t.type = THREE.UnsignedByteType;
    t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
    t.generateMipmaps = true; t.needsUpdate = true;
  }

  /** 基準の室が変わったとき。いまいる階を先に、上下の階は両脇のホールだけ（シェーダーの条件と一致させる） */
  rebase(q: number, r: number, z: number) {
    const want: [number, number, number][] = [];
    for (const dr of [0, -1, 1, -2]) want.push([q, r + dr, z]);
    for (const dz of [1, -1]) for (const dr of [0, -1]) want.push([q, r + dr, z + dz]);
    this.rest = 3;
    if (far()?.id !== this.area) { this.area = far()?.id; this.held.fill(''); }
    this.queue = want.filter(([a, b, c]) => this.held[this.layer(b, c)] !== `${a},${b},${c}`);
  }
  /** 1 フレームに 1 枚ずつ描く */
  update() { if (this.rest-- > 0) return; const n = this.queue.shift(); if (n) this.engrave(...n); }

  private layer(r: number, z: number) { return mod(r, PLATE_NR) + PLATE_NR * mod(z, PLATE_NZ); }

  private engrave(q: number, r: number, z: number) {
    const k = this.layer(r, z);
    this.held[k] = `${q},${r},${z}`;
    this.draw(q, r, z);
    const px = this.c.getImageData(0, 0, W, H).data, base = k * W * H * 2;
    for (let y = 0; y < H; y++) for (let x = 0, i = (H - 1 - y) * W * 4, o = base + y * W * 2; x < W; x++, i += 4, o += 2) { this.data[o] = px[i]; this.data[o + 1] = px[i + 1]; }
    this.texture.addLayerUpdate(k);
    this.texture.needsUpdate = true;
  }

  private text(t: string, x: number, y: number, size: number, o: { gap?: number; max?: number; weight?: number } = {}) {
    const c = this.c;
    let gap = o.gap ?? 0.08, s = size;
    const set = () => { c.font = `${o.weight ?? 400} ${s}px ${FONT}`; c.letterSpacing = `${s * gap}px`; };
    set();
    if (o.max) { const w = c.measureText(t).width; if (w > o.max) { s *= o.max / w; set(); } }
    c.fillText(t, x + (s * gap) / 2, y);
  }

  private draw(q: number, r: number, z: number) {
    const c = this.c;
    c.globalCompositeOperation = 'source-over';
    c.fillStyle = '#000'; c.fillRect(0, 0, W, H);
    c.globalCompositeOperation = 'lighter';
    c.textAlign = 'center'; c.textBaseline = 'alphabetic'; c.lineJoin = 'miter';
    // 縁: 隅を落とした二重の枠と、隅の六角
    const frame = (d: number, cut: number, w: number, col: string) => {
      c.beginPath();
      const p = [[d + cut, d], [W - d - cut, d], [W - d, d + cut], [W - d, H - d - cut], [W - d - cut, H - d], [d + cut, H - d], [d, H - d - cut], [d, d + cut]];
      p.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
      c.closePath(); c.strokeStyle = col; c.lineWidth = w; c.stroke();
    };
    frame(16, 34, 9, RAISED); frame(31, 34, 2.5, INK);
    const mark = (path: string, x: number, y: number, s: number, w: number, col: string) => {
      c.save(); c.translate(x, y); c.scale(s, s); c.lineWidth = w / s; c.strokeStyle = col; c.lineCap = 'round'; c.stroke(new Path2D(path)); c.restore();
    };
    for (const x of [30, W - 30]) for (const y of [30, H - 30]) mark(hexPath(1), x, y, 9, 4, RAISED);

    // 上の銘
    c.fillStyle = INK;
    this.text('THE LIBRARY OF BABEL', W / 2, 76, 27, { gap: 0.34 });
    const rule = (x0: number, x1: number, y: number, w = 2) => { c.fillStyle = INK; c.fillRect(x0, y, x1 - x0, w); };
    rule(70, 246, 66); rule(W - 246, W - 70, 66);

    // 左右の六角形
    [0, 1].forEach((i) => {
      const cx = i ? 750 : 274, dir = i ? 1 : -1, a = axes(q, r + i, z)[0], n = roomName(q, r + i, z);
      mark(hexPath(1), cx, 168, 77, 6, RAISED);
      const s = sigil(q, r + i, z), size = 75;
      mark(s.line, cx, 168, size, size * LINE_W * 1.1, INK); mark(s.fine, cx, 168, size, size * FINE_W * 1.1, INK);
      c.save(); c.translate(cx, 168); c.scale(size, size); c.fillStyle = INK; c.fill(new Path2D(s.fill), 'evenodd'); c.restore();
      // 指し示す矢
      c.strokeStyle = INK; c.lineWidth = 5; c.lineCap = 'butt';
      const tip = cx + dir * 190, tail = cx + dir * 88;
      c.beginPath(); c.moveTo(tail, 168); c.lineTo(tip - dir * 4, 168); c.moveTo(tip - dir * 26, 146); c.lineTo(tip, 168); c.lineTo(tip - dir * 26, 190); c.stroke();
      c.lineWidth = 2; c.beginPath(); c.moveTo(tail, 158); c.lineTo(tail + dir * 44, 158); c.moveTo(tail, 178); c.lineTo(tail + dir * 44, 178); c.stroke();
      c.fillStyle = INK;
      const en = n.en.toUpperCase(), m = en.match(/^(HEXAGON OF|THE)\s+(.*)$/);
      this.text(m ? m[1] : 'THE', cx, 268, 21, { gap: 0.3 });
      this.text(m ? m[2] : en, cx, 309, 41, { gap: 0.05, max: 408, weight: 700 });
      this.text(n.at, cx, 344, 29, { gap: 0.06, max: 400 });
      this.text(a.sign ? `${a.num} ${a.en.toUpperCase()}` : 'MERIDIAN', cx, 383, 30, { gap: 0.2, max: 400 });
    });
    // あいだの螺旋階段
    c.strokeStyle = INK; c.lineWidth = 2;
    c.beginPath(); c.moveTo(512, 112); c.lineTo(512, 214); c.moveTo(512, 296); c.lineTo(512, 384); c.stroke();
    c.lineWidth = 3; c.beginPath(); c.arc(512, 255, 32, 0, Math.PI * 2); c.stroke();
    c.lineWidth = 1.8; c.beginPath();
    for (let i = 0; i < 16; i++) { const t = (i * Math.PI) / 8; c.moveTo(512 + Math.cos(t) * 7, 255 + Math.sin(t) * 7); c.lineTo(512 + Math.cos(t) * 32, 255 + Math.sin(t) * 32); }
    c.stroke();

    // 下の帯: 回廊と階。漆の帯に、地金で字を抜く
    const [, g, f] = axes(q, r, z);
    c.fillStyle = INK; c.fillRect(56, 404, W - 112, 58);
    c.globalCompositeOperation = 'source-over'; c.fillStyle = '#000';
    this.text(g.sign ? `GALLERY ${g.num} ${g.en.toUpperCase()}` : 'THE FIRST GALLERY', 274, 444, 31, { gap: 0.14, max: 410, weight: 700 });
    this.text(f.sign ? `FLOOR ${f.num} ${f.en.toUpperCase()}` : 'THE FIRST FLOOR', 750, 444, 31, { gap: 0.14, max: 410, weight: 700 });
    mark(hexPath(1), 512, 433, 12, 3, '#000');
  }
}
