// 手続き生成の音響。外部の音源ファイルは使わない。
//  ・低いドローンと空気のざわめき（いつも鳴っている）
//    低音の高さは区域ごとにゆっくり変わり、長く立ち止まると引いていく
//  ・ランプの唸り（近い 4 灯。強さは見えている明るさと一致する）
//  ・足音（石の床 / 階段 / 水）、本を開く・頁をめくる音、水滴
//  ・どこかの階の足音、頁をめくる音、扉の音（presence.ts）と、遠い音楽（music.ts）
//  ・室の異変としての音（時計・鐘・硝子・棚の裏を叩く音…。anomaly/ground.ts の SOUND）
// 出どころのある音は、図書館の中の位置（spatial.ts の Spot）に置く。

import type { LampField } from '../world/lamps';
import { cellState, type Air } from '../world/anomaly';
import type { RoomSound } from '../world/anomaly/state';
import { Emitter, placeListener, type Listener, type Spot } from './spatial';
import { Presence, dripSpot } from './presence';
import { FarMusic } from './music';

export interface World {
  lamps: LampField;
  air: Air;
  /** 歩いているか */ moving: boolean;
  /** 立ち止まっている秒数 */ still: number;
}

const HUM_VOICES = 4;
interface HumVoice { em: Emitter; g: GainNode; key: string }

export class Ambience {
  readonly presence = new Presence(this);
  music: FarMusic | null = null;
  private listener: Listener = { q: 0, r: 0, z: 0, x: 0, y: 1.6, w: 0, yaw: 0, pitch: 0 };
  private hums: HumVoice[] = [];
  private oscs: { o: OscillatorNode; f: number }[] = [];
  private airGain!: GainNode;
  private slow = 0;
  private nextDrip = 3;
  private roomTime = 0;
  /** 響き・唸り・ざわめきの大きさ（区域や室の空気で変わる） */ private echo = 1;
  ctx: AudioContext | null = null;
  private master!: GainNode;
  private dry!: GainNode;
  private wet!: ConvolverNode;
  private wetGain!: GainNode;
  private droneGain!: GainNode;
  private airFilter!: BiquadFilterNode;
  private noiseBuf!: AudioBuffer;
  volume = 0.7;

  start() {
    if (this.ctx) { this.ctx.resume(); return; }
    const ctx = new AudioContext();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = 0;
    this.master.gain.setTargetAtTime(this.volume, ctx.currentTime, 2.5);
    this.master.connect(ctx.destination);
    // 残響（指数減衰するノイズのインパルス応答。広い石の空間）
    this.wet = ctx.createConvolver();
    this.wet.buffer = this.impulse(4.2, 2.6);
    this.wetGain = ctx.createGain(); this.wetGain.gain.value = 0.55;
    this.wet.connect(this.wetGain).connect(this.master);
    this.dry = ctx.createGain(); this.dry.gain.value = 1;
    this.dry.connect(this.master);
    this.dry.connect(this.wet);
    // ノイズ素材
    const len = ctx.sampleRate * 3;
    this.noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = this.noiseBuf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    this.drone();
    this.lampHum();
    this.music = new FarMusic(ctx, this.dry, this.wet, this.noiseBuf);
  }

  setVolume(v: number) {
    this.volume = v;
    if (this.ctx) this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.2);
  }
  suspend() { this.ctx?.suspend(); }
  resume() { this.ctx?.resume(); }

  private impulse(sec: number, decay: number) {
    const ctx = this.ctx!;
    const n = Math.floor(ctx.sampleRate * sec);
    const b = ctx.createBuffer(2, n, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = b.getChannelData(c);
      for (let i = 0; i < n; i++) {
        const t = i / n;
        // 初期反射を少し強めに
        const er = i < ctx.sampleRate * 0.08 && Math.random() < 0.004 ? 2.5 : 1;
        d[i] = (Math.random() * 2 - 1) * Math.pow(1 - t, decay) * er;
      }
    }
    return b;
  }

  private noise(): AudioBufferSourceNode {
    const s = this.ctx!.createBufferSource();
    s.buffer = this.noiseBuf;
    s.loop = true;
    return s;
  }

  private drone() {
    const ctx = this.ctx!;
    this.droneGain = ctx.createGain();
    this.droneGain.gain.value = 0.11;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 420; lp.Q.value = 0.3;
    lp.connect(this.droneGain);
    this.droneGain.connect(this.master);
    this.droneGain.connect(this.wet);
    // ゆっくり揺れる 5 度・8 度の和音（調性を感じさせないよう、わずかにずらす）
    const freqs = [41.2, 61.7, 82.4, 123.5, 164.3];
    freqs.forEach((f, i) => {
      const o = ctx.createOscillator();
      o.type = i < 2 ? 'sine' : 'triangle';
      o.frequency.value = f;
      o.detune.value = (Math.random() - 0.5) * 9;
      const g = ctx.createGain(); g.gain.value = [0.5, 0.35, 0.22, 0.08, 0.04][i];
      const lfo = ctx.createOscillator(); lfo.frequency.value = 0.02 + Math.random() * 0.05;
      const lg = ctx.createGain(); lg.gain.value = g.gain.value * 0.6;
      lfo.connect(lg).connect(g.gain);
      o.connect(g).connect(lp);
      o.start(); lfo.start();
      this.oscs.push({ o, f });
    });
    // 空気のざわめき（茶色いノイズ風）
    const n = this.noise();
    this.airFilter = ctx.createBiquadFilter(); this.airFilter.type = 'lowpass'; this.airFilter.frequency.value = 260;
    const ag = this.airGain = ctx.createGain(); ag.gain.value = 0.16;
    const lfo = ctx.createOscillator(); lfo.frequency.value = 0.07;
    const lg = ctx.createGain(); lg.gain.value = 0.06;
    lfo.connect(lg).connect(ag.gain);
    n.connect(this.airFilter).connect(ag).connect(this.master);
    n.start(); lfo.start();
  }

  /** ランプの唸り: 共通の音源を 4 つの出口に分け、近いランプの位置に置く */
  private lampHum() {
    const ctx = this.ctx!;
    const src = ctx.createGain();
    for (const [f, g] of [[100, 0.5], [200, 0.34], [300, 0.2], [402, 0.12], [598, 0.07], [1203, 0.02]]) {
      const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.value = f; o.detune.value = Math.random() * 6 - 3;
      const og = ctx.createGain(); og.gain.value = g;
      o.connect(og).connect(src); o.start();
    }
    // 芯のちりちりした音
    const n = this.noise(), bp = ctx.createBiquadFilter(), ng = ctx.createGain();
    bp.type = 'bandpass'; bp.frequency.value = 3100; bp.Q.value = 1.4; ng.gain.value = 0.16;
    n.connect(bp).connect(ng).connect(src); n.start();
    for (let i = 0; i < HUM_VOICES; i++) {
      const g = ctx.createGain(); g.gain.value = 0;
      const em = new Emitter(ctx, this.dry, this.wet, 0.1, 0.8, 1.5);
      src.connect(g).connect(em.in);
      this.hums.push({ em, g, key: '' });
    }
  }
  private updateHum(w: World) {
    const l = this.listener, t = this.ctx!.currentTime;
    const cand: { key: string; spot: Spot; d: number; lv: number }[] = [];
    for (let dr = -1; dr <= 1; dr++) for (const i of [0, 1] as const) {
      const p = w.lamps.local[i];
      const spot = { q: l.q, r: l.r + dr, z: l.z, x: p.x, y: p.y, w: p.z };
      cand.push({ key: `${spot.q},${spot.r},${spot.z},${i}`, spot, d: Math.hypot(dr * 11.2 + p.x - l.x, p.y - l.y, p.z - l.w), lv: w.lamps.level(dr, 0, 0, i) });
    }
    cand.sort((a, b) => a.d - b.d);
    const near = cand.slice(0, HUM_VOICES);
    for (const v of this.hums) if (v.key && !near.some((c) => c.key === v.key)) { v.key = ''; v.g.gain.setTargetAtTime(0, t, 0.15); }
    for (const c of near) {
      let v = this.hums.find((x) => x.key === c.key);
      const fresh = !v;
      if (!v) { v = this.hums.find((x) => !x.key); if (!v) continue; v.key = c.key; }
      v.em.place(l, c.spot, fresh ? 0 : 0.1);
      v.g.gain.setTargetAtTime(0.05 * Math.min(w.air.hum, 2.4) * Math.pow(Math.min(c.lv, 1.2), 0.75), t, fresh ? 0.5 : 0.12);
    }
  }

  private rush: { g: GainNode; f: BiquadFilterNode } | null = null;
  /** 換気孔を落ちるときの風切り音（0..1） */
  setRush(k: number) {
    if (!this.ready || (!this.rush && k <= 0)) return;
    const ctx = this.ctx!, t = ctx.currentTime;
    if (!this.rush) {
      const n = this.noise(), f = ctx.createBiquadFilter(), g = ctx.createGain();
      f.type = 'bandpass'; f.Q.value = 0.5; f.frequency.value = 200; g.gain.value = 0;
      n.connect(f).connect(g); g.connect(this.master); n.start();
      this.rush = { g, f };
    }
    this.rush.g.gain.setTargetAtTime(0.3 * k * k, t, k > 0 ? 0.12 : 0.25);
    this.rush.f.frequency.setTargetAtTime(200 + 480 * k, t, 0.2);
  }

  /** 狭い場所（ホール・横通路）では空気をこもらせる */
  setEnclosure(k: number) {
    if (!this.ctx) return;
    this.airFilter.frequency.setTargetAtTime(260 - k * 120, this.ctx.currentTime, 0.6);
    this.wetGain.gain.setTargetAtTime((0.55 - k * 0.25) * Math.min(this.echo, 1.9), this.ctx.currentTime, 0.6);
  }

  /** 音の行き先。at があれば図書館の中のその場所、なければ手もと */
  private outlet(at: Spot | undefined, pan: number, life: number): AudioNode {
    const ctx = this.ctx!;
    if (at) {
      const e = new Emitter(ctx, this.dry, this.wet, 0.7);
      e.place(this.listener, at);
      setTimeout(() => e.disconnect(), life * 1000 + 200);
      return e.in;
    }
    const p = ctx.createStereoPanner(); p.pan.value = pan;
    p.connect(this.dry);
    setTimeout(() => p.disconnect(), life * 1000 + 200);
    return p;
  }
  private get ready() { return !!this.ctx && this.ctx.state === 'running'; }

  /** 足音。stair = 階段（金属の芯柱が少し響く）、wet = 床の水、soft = 床に積もったもの */
  step(strength: number, o: { stair?: boolean; pan?: number; wet?: number; soft?: number; at?: Spot } = {}) {
    if (!this.ready) return;
    const ctx = this.ctx!, stair = !!o.stair, wet = o.wet ?? 0, soft = Math.min(o.soft ?? 0, 1);
    const t = ctx.currentTime + 0.005, amp = strength;
    const out = this.outlet(o.at, o.pan ?? 0, 0.7);
    // 靴底の擦れ
    const n = this.noise();
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass';
    bp.frequency.value = (stair ? 1300 : 750) * (0.85 + Math.random() * 0.3) * (1 + soft * 1.6); bp.Q.value = 1.1 - soft * 0.6;
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0, t);
    ng.gain.linearRampToValueAtTime(0.22 * amp * (1 - soft * 0.55), t + 0.006 + soft * 0.03);
    ng.gain.exponentialRampToValueAtTime(0.0008, t + 0.11 + soft * 0.12);
    n.connect(bp).connect(ng).connect(out);
    n.start(t, Math.random() * 2); n.stop(t + 0.28);
    // かかとの低い響き
    const h = ctx.createOscillator(); h.type = 'sine';
    h.frequency.setValueAtTime(stair ? 140 : 95, t);
    h.frequency.exponentialRampToValueAtTime(45, t + 0.09);
    const og = ctx.createGain();
    og.gain.setValueAtTime(0.32 * amp * (1 - wet * 0.5) * (1 - soft * 0.75), t);
    og.gain.exponentialRampToValueAtTime(0.0008, t + 0.12);
    h.connect(og).connect(out);
    h.start(t); h.stop(t + 0.14);
    if (stair) {
      const r = ctx.createOscillator(); r.type = 'sine'; r.frequency.value = 410 + Math.random() * 30;
      const rg = ctx.createGain(); rg.gain.setValueAtTime(0.02 * amp, t); rg.gain.exponentialRampToValueAtTime(0.0005, t + 0.5);
      r.connect(rg).connect(out); r.start(t); r.stop(t + 0.55);
    }
    if (wet > 0.05) {
      // 薄い水を踏む音
      const s = this.noise(), sb = ctx.createBiquadFilter(), sg = ctx.createGain();
      sb.type = 'bandpass'; sb.Q.value = 0.7;
      sb.frequency.setValueAtTime(2600, t); sb.frequency.exponentialRampToValueAtTime(1100, t + 0.2);
      sg.gain.setValueAtTime(0, t); sg.gain.linearRampToValueAtTime(0.1 * amp * wet, t + 0.025); sg.gain.exponentialRampToValueAtTime(0.0006, t + 0.26);
      s.connect(sb).connect(sg).connect(out); s.start(t, Math.random() * 2); s.stop(t + 0.3);
    }
  }

  /** 頁をめくる音（紙のこすれ）。distance > 0 なら残響だけの遠い音 */
  page(distance = 0, pan = 0, at?: Spot) {
    if (!this.ready) return;
    const ctx = this.ctx!, t = ctx.currentTime + 0.01;
    const amp = distance > 0 ? 0.18 / (1 + distance) : 1;
    const n = this.noise();
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 0.8;
    bp.frequency.setValueAtTime(1800, t);
    bp.frequency.exponentialRampToValueAtTime(5200, t + 0.12);
    bp.frequency.exponentialRampToValueAtTime(2400, t + 0.3);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.13 * amp, t + 0.05);
    g.gain.linearRampToValueAtTime(0.05 * amp, t + 0.16);
    g.gain.exponentialRampToValueAtTime(0.0006, t + 0.38);
    n.connect(bp).connect(g).connect(distance > 0 ? this.wet : this.outlet(at, pan, 0.5));
    n.start(t, Math.random() * 2); n.stop(t + 0.42);
  }
  /** 画面の項目に触れたときの、真鍮の小さな音 */
  tick() {
    if (!this.ready) return;
    const ctx = this.ctx!, t = ctx.currentTime + 0.005, out = this.outlet(undefined, 0, 0.3);
    for (const [f, v] of [[2350, 0.016], [5170, 0.007]]) {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.frequency.value = f;
      g.gain.setValueAtTime(v, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.07);
      o.connect(g).connect(out); o.start(t); o.stop(t + 0.08);
    }
  }
  /** どこかの室で、誰かが頁をめくっている */
  pages(at: Spot, n: number) {
    for (let i = 0; i < n; i++) setTimeout(() => this.page(0, 0, at), i * (700 + Math.random() * 900));
  }

  /** 本を開く・閉じる・落ちる */
  thump(amount = 1, at?: Spot) {
    if (!this.ready) return;
    const ctx = this.ctx!, t = ctx.currentTime + 0.01;
    const o = ctx.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(120, t); o.frequency.exponentialRampToValueAtTime(48, t + 0.15);
    const g = ctx.createGain(); g.gain.setValueAtTime(0.3 * amount, t); g.gain.exponentialRampToValueAtTime(0.0005, t + 0.25);
    const n = this.noise();
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1400;
    const ng = ctx.createGain(); ng.gain.setValueAtTime(0.12 * amount, t); ng.gain.exponentialRampToValueAtTime(0.0005, t + 0.09);
    const out = this.outlet(at, 0, 0.4);
    o.connect(g).connect(out); n.connect(lp).connect(ng).connect(out);
    o.start(t); o.stop(t + 0.3); n.start(t, Math.random()); n.stop(t + 0.12);
  }

  /** どこかで木の扉が閉まる: 掛け金の小さな音と、低い響き */
  door(at: Spot) {
    if (!this.ready) return;
    this.thump(1.2, at);
    const ctx = this.ctx!, t = ctx.currentTime + 0.05, out = this.outlet(at, 0, 0.6);
    for (const [dt, f] of [[0, 1900], [0.09, 1500]]) {
      const n = this.noise(), bp = ctx.createBiquadFilter(), g = ctx.createGain();
      bp.type = 'bandpass'; bp.frequency.value = f; bp.Q.value = 6;
      g.gain.setValueAtTime(0.16, t + dt); g.gain.exponentialRampToValueAtTime(0.0005, t + dt + 0.05);
      n.connect(bp).connect(g).connect(out); n.start(t + dt, Math.random()); n.stop(t + dt + 0.07);
    }
  }

  /** 水滴 */
  private drip(at: Spot, pitch = 1) {
    const ctx = this.ctx!, t = ctx.currentTime + 0.01, f = (820 + Math.random() * 700) * pitch;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.frequency.setValueAtTime(f, t); o.frequency.exponentialRampToValueAtTime(f * 1.75, t + 0.045);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.16, t + 0.004); g.gain.exponentialRampToValueAtTime(0.0005, t + 0.12);
    o.connect(g).connect(this.outlet(at, 0, 0.3)); o.start(t); o.stop(t + 0.14);
  }

  /** 余韻のある、鐘や硝子の音。partials = [倍率, 強さ] */
  private ring(at: Spot, f: number, len: number, v: number, partials: [number, number][]) {
    const ctx = this.ctx!, t = ctx.currentTime + 0.01, out = this.outlet(at, 0, len + 0.2);
    for (const [m, a] of partials) {
      const o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.value = f * m; o.detune.value = Math.random() * 8 - 4;
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v * a, t + 0.006); g.gain.exponentialRampToValueAtTime(0.0004, t + len / Math.sqrt(m));
      o.connect(g).connect(out); o.start(t); o.stop(t + len);
    }
  }
  /** 短い打音（時計・叩く音） */
  private tap(at: Spot, f: number, q: number, v: number, len: number) {
    const ctx = this.ctx!, t = ctx.currentTime + 0.01, n = this.noise(), bp = ctx.createBiquadFilter(), g = ctx.createGain();
    bp.type = 'bandpass'; bp.frequency.value = f; bp.Q.value = q;
    g.gain.setValueAtTime(v, t); g.gain.exponentialRampToValueAtTime(0.0005, t + len);
    n.connect(bp).connect(g).connect(this.outlet(at, 0, len + 0.1)); n.start(t, Math.random() * 2); n.stop(t + len + 0.02);
  }
  /** 風の寝息 */
  private sigh(at: Spot, pitch: number, len: number) {
    const ctx = this.ctx!, t = ctx.currentTime + 0.01, n = this.noise(), bp = ctx.createBiquadFilter(), g = ctx.createGain();
    bp.type = 'bandpass'; bp.Q.value = 0.9; bp.frequency.setValueAtTime(240 * pitch, t); bp.frequency.linearRampToValueAtTime(430 * pitch, t + len * 0.45); bp.frequency.linearRampToValueAtTime(200 * pitch, t + len);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.16, t + len * 0.4); g.gain.linearRampToValueAtTime(0, t + len);
    n.connect(bp).connect(g).connect(this.outlet(at, 0, len + 0.1)); n.start(t, Math.random() * 2); n.stop(t + len + 0.05);
  }
  /** 室の異変としての音。同じ室と、その両隣から聞こえる */
  private roomSound(l: Listener, dt: number) {
    const from = this.roomTime; this.roomTime += dt;
    for (let dr = -1; dr <= 1; dr++) {
      const s = cellState(l.q, l.r + dr, l.z).sound;
      if (!s) continue;
      // 時刻から拍を数える（室に入り直しても、拍は続いている）
      const n = Math.floor(this.roomTime / s.every);
      if (Math.floor(from / s.every) !== n) this.play(s, { q: l.q, r: l.r + dr, z: l.z, x: s.x, y: s.y, w: s.z }, n);
    }
  }
  play(s: RoomSound, at: Spot, n = 0) {
    if (!this.ready) return;
    const p = s.pitch;
    if (s.kind === 'tick') this.tap(at, (n % 2 ? 1900 : 2500) * p, 7, 1.5, 0.04);
    else if (s.kind === 'drip') this.drip(at, p);
    else if (s.kind === 'pages') this.page(0, 0, at);
    else if (s.kind === 'bell') this.ring(at, 330 * p, 5, 0.5, [[1, 1], [2.0, 0.5], [2.76, 0.4], [5.4, 0.14]]);
    else if (s.kind === 'glass') this.ring(at, 1250 * p * [1, 1.122, 1.335, 1.498][n % 4], 2.2, 0.09, [[1, 1], [2.7, 0.3], [5.1, 0.1]]);
    else if (s.kind === 'knock') { const k = 2 + (n % 3); for (let i = 0; i < k; i++) setTimeout(() => { if (this.ready) { this.tap(at, 210 * p, 2.2, 1.6, 0.09); this.tap(at, 900 * p, 3, 0.25, 0.03); } }, i * 340); }
    else if (s.kind === 'breath') this.sigh(at, p, Math.min(s.every * 0.7, 4.5));
    else this.step(0.5, { at });
  }

  /** 歩いているあいだ、毎フレーム呼ぶ */
  update(l: Listener, dt: number, w: World) {
    this.listener = l;
    if (!this.ready) return;
    const ctx = this.ctx!, t = ctx.currentTime;
    placeListener(ctx, l);
    this.presence.update(l, dt, w.moving);
    this.music?.update(l, dt);
    this.roomSound(l, dt);
    this.nextDrip -= dt;
    if (this.nextDrip <= 0) {
      const dr = Math.floor(Math.random() * 3) - 1, damp = Math.min(1, cellState(l.q, l.r + dr, l.z).floor.damp);
      if (damp > 0.3) this.drip(dripSpot(l.q, l.r + dr, l.z, Math.floor(Math.random() * 6)));
      this.nextDrip = (0.7 + Math.random() * 3.6) / Math.max(0.35, damp);
    }
    this.slow -= dt;
    if (this.slow > 0) return;
    this.slow = 0.1;
    this.updateHum(w);
    this.echo = w.air.echo;
    // 区域ごとの低音。長く立ち止まると引いて、唸りと空気だけが残る
    const rest = Math.max(0, Math.min(1, (w.still - 16) / 10)), wave = w.lamps.waveHere;
    const k = Math.pow(2, ((w.air.tone - 0.5) * 8) / 12);
    for (const { o, f } of this.oscs) o.frequency.setTargetAtTime(f * k, t, 5);
    this.droneGain.gain.setTargetAtTime(0.11 * (1 + 0.3 * Math.max(0, 1 - w.air.light)) * (1 - 0.8 * rest) * (1 - 0.5 * wave), t, 2.5);
    this.airGain.gain.setTargetAtTime(0.16 * w.air.wind * (1 + 0.25 * Math.max(0, w.air.haze) + 0.35 * rest + 0.9 * wave), t, 1.5);
  }
}
