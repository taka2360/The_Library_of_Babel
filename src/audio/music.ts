import { hash01, mulberry32 } from '../world/layout';
import { climate } from '../world/climate';
import { Emitter, Listener, Spot, distanceTo } from './spatial';

// 遠い音楽。一部の区域で、どこか別の階から、古い蓄音機のような緩い三拍子がかすかに聞こえる。
// 鳴っている場所と旋律は座標から決まる。近づくと、止む。

/** この広さ（室・回廊・階）ごとに、鳴りうる場所が 1 つある */
const BR = 9, BQ = 5, BZ = 5;
const HEAR = 46, SILENT = 9;
/** 近づいて止んだ場所が、また鳴りはじめるまでの秒数 */
const HUSH = 240;
/** 近づいて止んだあと、どこからも聞こえない秒数 */
const QUIET = 50;
const BPM = 76;

/** 根音（長調の度数）と和音 */
const PROGRESSIONS = [
  [[0, 'M'], [9, 'm'], [2, 'm'], [7, '7']], [[0, 'M'], [4, 'm'], [5, 'M'], [5, 'm']],
  [[9, 'm'], [2, 'm'], [7, '7'], [0, 'M']], [[0, 'M'], [5, 'm'], [0, 'M'], [7, '7']],
] as [number, string][][];
const CHORD: Record<string, number[]> = { M: [0, 4, 7, 11], m: [0, 3, 7, 10], '7': [0, 4, 7, 10] };
const SCALE = [0, 2, 4, 7, 9, 12, 14, 16, 19];

export class FarMusic {
  private em: Emitter | null = null;
  private bus: GainNode;
  private out: GainNode;
  private wow: GainNode;
  private site: Spot | null = null;
  private key = '';
  private rnd = Math.random;
  private bar = 0;
  private nextBar = 0;
  private prog = PROGRESSIONS[0];
  private root = 60;
  private deg = 4;
  private scan = 0;
  private hushed = new Map<string, number>();
  private quietUntil = 0;

  constructor(private ctx: AudioContext, private dry: AudioNode, private wet: AudioNode, noise: AudioBuffer) {
    // 針の音と狭い帯域、ゆっくりした回転むら
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 950; bp.Q.value = 0.55;
    const sat = ctx.createWaveShaper(); sat.curve = Float32Array.from({ length: 257 }, (_, i) => Math.tanh(((i - 128) / 128) * 1.8));
    this.bus = ctx.createGain(); this.bus.gain.value = 1;
    this.out = ctx.createGain(); this.out.gain.value = 0;
    this.bus.connect(sat).connect(bp).connect(this.out);
    this.wow = ctx.createGain(); this.wow.gain.value = 13; // cent
    for (const [f, g] of [[0.55, 1], [0.13, 1.4]]) {
      const o = ctx.createOscillator(); o.frequency.value = f;
      const og = ctx.createGain(); og.gain.value = g;
      o.connect(og).connect(this.wow); o.start();
    }
    const cr = ctx.createBuffer(1, ctx.sampleRate * 4, ctx.sampleRate), d = cr.getChannelData(0), n = noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = n[i % n.length] * 0.012;
    for (let k = 0; k < 46; k++) { const i = Math.floor(Math.random() * (d.length - 40)), a = 0.1 + Math.random() * 0.35; for (let j = 0; j < 30; j++) d[i + j] += a * (Math.random() * 2 - 1) * Math.exp(-j / 6); }
    const cs = ctx.createBufferSource(); cs.buffer = cr; cs.loop = true;
    const cg = ctx.createGain(); cg.gain.value = 0.22;
    cs.connect(cg).connect(this.bus); cs.start();
  }
  /** いま鳴っている場所までの距離（鳴っていなければ null） */
  get status() { return this.site ? { ...this.site, key: this.key } : null; }

  update(l: Listener, dt: number) {
    const now = this.ctx.currentTime;
    if (this.site && distanceTo(l, this.site) < SILENT) {
      // 近づくと止む。しばらくは、ほかのどこからも聞こえない
      this.hushed.set(this.key, now + HUSH);
      this.quietUntil = now + QUIET;
      this.stop();
      return;
    }
    this.scan -= dt;
    if (this.scan <= 0) { this.scan = 1; this.choose(l, now); }
    if (!this.site || !this.em) return;
    const d = distanceTo(l, this.site);
    this.em.place(l, this.site, 0.3);
    const g = Math.min(1, (d - SILENT) / 7) * Math.min(1, Math.max(0, (HEAR - d) / 14));
    this.out.gain.setTargetAtTime(g * 0.5, now, 0.9);
    if (now > this.nextBar - 0.35) { this.playBar(this.nextBar); this.nextBar += (60 / BPM) * 3; this.bar++; }
  }

  private choose(l: Listener, now: number) {
    if (now < this.quietUntil) return;
    if (this.site && distanceTo(l, this.site) < HEAR) return; // 聞こえているあいだは、ほかの曲に移らない
    let best: Spot | null = null, bk = '', bd = HEAR;
    const br = Math.floor(l.r / BR), bq = Math.floor(l.q / BQ), bz = Math.floor(l.z / BZ);
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) {
      const R = br + i, Q = bq + j, Z = bz + k, key = `${R},${Q},${Z}`;
      if ((this.hushed.get(key) ?? 0) > now) continue;
      const s: Spot = {
        r: R * BR + Math.floor(hash01(R, Q, Z, 801) * BR), q: Q * BQ + Math.floor(hash01(R, Q, Z, 802) * BQ), z: Z * BZ + Math.floor(hash01(R, Q, Z, 803) * BZ),
        x: 5.6, y: 1.2, w: 1.4,
      };
      const d = distanceTo(l, s);
      if (d < bd && d > SILENT && climate(s.q, s.r, s.z).music > 0.45) { bd = d; best = s; bk = key; }
    }
    if (bk === this.key) return;
    if (!best) { if (this.site) this.stop(); return; }
    // 新しい場所: 旋律の種を座標から
    this.stop();
    this.site = best; this.key = bk;
    this.em = new Emitter(this.ctx, this.dry, this.wet, 1.5, 5, 0.8);
    this.out.connect(this.em.in);
    const seed = Math.floor(hash01(best.q, best.r, best.z, 810) * 4294967295);
    this.rnd = mulberry32(seed);
    this.prog = PROGRESSIONS[Math.floor(this.rnd() * PROGRESSIONS.length)];
    this.root = 55 + Math.floor(this.rnd() * 8);
    this.bar = 0; this.deg = 4;
    this.nextBar = now + 1.5;
  }

  private stop() {
    this.out.gain.setTargetAtTime(0, this.ctx.currentTime, 0.12);
    const em = this.em;
    if (em) setTimeout(() => { this.out.disconnect(em.in); em.disconnect(); }, 900);
    this.em = null; this.site = null; this.key = '';
  }

  private playBar(t: number) {
    t = Math.max(t, this.ctx.currentTime + 0.02);
    const beat = 60 / BPM, r = this.rnd;
    if (this.bar % 16 >= 14) return; // ときどき 2 小節の沈黙
    const [rt, kind] = this.prog[Math.floor(this.bar / 2) % this.prog.length];
    const ch = CHORD[kind], lag = () => r() * 0.03;
    this.note(this.root - 12 + rt, t + lag(), beat * 2.4, 0.2);
    for (const b of [1, 2]) for (const c of ch.slice(1, 3 + Math.floor(r() * 2))) this.note(this.root + ((rt + c) % 12), t + beat * b + lag(), beat * 0.8, 0.065);
    // 旋律: 五音音階の上をためらいがちに歩く
    let b = r() < 0.3 ? 1 : 0;
    while (b < 3) {
      const len = r() < 0.5 ? 1 : r() < 0.6 ? 2 : 0.5;
      if (r() < 0.82) {
        this.deg = Math.max(0, Math.min(SCALE.length - 1, this.deg + Math.round((r() - 0.5) * 3.4)));
        this.note(this.root + 12 + SCALE[this.deg], t + b * beat + lag(), Math.min(len, 3 - b) * beat * 1.5, 0.15);
      }
      b += len;
    }
  }

  private note(midi: number, t: number, len: number, v: number) {
    const f = 440 * Math.pow(2, (midi - 69) / 12), ctx = this.ctx;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(v, t + 0.012);
    g.gain.exponentialRampToValueAtTime(v * 0.35, t + 0.18 + len * 0.25);
    g.gain.exponentialRampToValueAtTime(0.0005, t + len + 0.7);
    g.connect(this.bus);
    for (const [m, a, type] of [[1, 1, 'triangle'], [2.003, 0.28, 'sine'], [3.01, 0.1, 'sine']] as [number, number, OscillatorType][]) {
      const o = ctx.createOscillator(); o.type = type; o.frequency.value = f * m;
      this.wow.connect(o.detune);
      const og = ctx.createGain(); og.gain.value = a;
      o.connect(og).connect(g); o.start(t); o.stop(t + len + 0.75);
      o.onended = () => { this.wow.disconnect(o.detune); og.disconnect(); if (m === 1) g.disconnect(); };
    }
  }
}
