// 手続き生成の音響。外部の音源ファイルは使わない。
//  ・低いドローンと空気のざわめき（いつも鳴っている）
//  ・足音（石の床 / 階段）、本を開く・頁をめくる音
//  ・ときどき遠くから聞こえる誰かの足音、頁をめくる音、本が落ちる音

export class Ambience {
  ctx: AudioContext | null = null;
  private master!: GainNode;
  private dry!: GainNode;
  private wet!: ConvolverNode;
  private wetGain!: GainNode;
  private droneGain!: GainNode;
  private airFilter!: BiquadFilterNode;
  private noiseBuf!: AudioBuffer;
  private nextEvent = 0;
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
    this.nextEvent = ctx.currentTime + 12 + Math.random() * 15;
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
    });
    // 空気のざわめき（茶色いノイズ風）
    const n = this.noise();
    this.airFilter = ctx.createBiquadFilter(); this.airFilter.type = 'lowpass'; this.airFilter.frequency.value = 260;
    const ag = ctx.createGain(); ag.gain.value = 0.16;
    const lfo = ctx.createOscillator(); lfo.frequency.value = 0.07;
    const lg = ctx.createGain(); lg.gain.value = 0.06;
    lfo.connect(lg).connect(ag.gain);
    n.connect(this.airFilter).connect(ag).connect(this.master);
    n.start(); lfo.start();
  }

  /** 狭い場所（ホール・横通路）では空気をこもらせる */
  setEnclosure(k: number) {
    if (!this.ctx) return;
    this.airFilter.frequency.setTargetAtTime(260 - k * 120, this.ctx.currentTime, 0.6);
    this.wetGain.gain.setTargetAtTime(0.55 - k * 0.25, this.ctx.currentTime, 0.6);
  }

  /** 足音。stair = 階段（金属の芯柱が少し響く） */
  step(strength: number, stair = false, pan = 0, distance = 0) {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const t = ctx.currentTime + 0.005;
    const amp = strength * (distance > 0 ? 0.25 / (1 + distance) : 1);
    const out = ctx.createGain();
    const p = ctx.createStereoPanner(); p.pan.value = pan;
    out.connect(p);
    if (distance > 0) {
      // 遠い音は残響だけ
      const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 900;
      p.connect(lp).connect(this.wet);
    } else p.connect(this.dry);
    // 靴底の擦れ
    const n = this.noise();
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass';
    bp.frequency.value = (stair ? 1300 : 750) * (0.85 + Math.random() * 0.3); bp.Q.value = 1.1;
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0, t);
    ng.gain.linearRampToValueAtTime(0.22 * amp, t + 0.006);
    ng.gain.exponentialRampToValueAtTime(0.0008, t + 0.11);
    n.connect(bp).connect(ng).connect(out);
    n.start(t, Math.random() * 2); n.stop(t + 0.15);
    // かかとの低い響き
    const o = ctx.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(stair ? 140 : 95, t);
    o.frequency.exponentialRampToValueAtTime(45, t + 0.09);
    const og = ctx.createGain();
    og.gain.setValueAtTime(0.32 * amp, t);
    og.gain.exponentialRampToValueAtTime(0.0008, t + 0.12);
    o.connect(og).connect(out);
    o.start(t); o.stop(t + 0.14);
    if (stair) {
      const r = ctx.createOscillator(); r.type = 'sine'; r.frequency.value = 410 + Math.random() * 30;
      const rg = ctx.createGain(); rg.gain.setValueAtTime(0.02 * amp, t); rg.gain.exponentialRampToValueAtTime(0.0005, t + 0.5);
      r.connect(rg).connect(out); r.start(t); r.stop(t + 0.55);
    }
  }

  /** 頁をめくる音（紙のこすれ） */
  page(distance = 0, pan = 0) {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const t = ctx.currentTime + 0.01;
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
    const p = ctx.createStereoPanner(); p.pan.value = pan;
    n.connect(bp).connect(g).connect(p).connect(distance > 0 ? this.wet : this.dry);
    n.start(t, Math.random() * 2); n.stop(t + 0.42);
  }

  /** 本を開く・閉じる・落ちる */
  thump(amount = 1, distance = 0, pan = 0) {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const t = ctx.currentTime + 0.01;
    const amp = amount * (distance > 0 ? 0.6 / (1 + distance * 0.5) : 1);
    const o = ctx.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(120, t); o.frequency.exponentialRampToValueAtTime(48, t + 0.15);
    const g = ctx.createGain(); g.gain.setValueAtTime(0.3 * amp, t); g.gain.exponentialRampToValueAtTime(0.0005, t + 0.25);
    const n = this.noise();
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1400;
    const ng = ctx.createGain(); ng.gain.setValueAtTime(0.12 * amp, t); ng.gain.exponentialRampToValueAtTime(0.0005, t + 0.09);
    const p = ctx.createStereoPanner(); p.pan.value = pan;
    const dest = distance > 0 ? this.wet : this.dry;
    o.connect(g).connect(p); n.connect(lp).connect(ng).connect(p); p.connect(dest);
    o.start(t); o.stop(t + 0.3); n.start(t, Math.random()); n.stop(t + 0.12);
  }

  /** 毎フレーム呼ぶ。ときどき遠くで何かが起こる */
  update() {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    if (ctx.currentTime < this.nextEvent) return;
    this.nextEvent = ctx.currentTime + 25 + Math.random() * 50;
    const pan = Math.random() * 1.6 - 0.8;
    const dist = 3 + Math.random() * 8;
    const kind = Math.random();
    if (kind < 0.55) {
      // 遠くを歩く誰か。近づいて、また遠ざかる
      const n = 6 + Math.floor(Math.random() * 10);
      const interval = 0.55 + Math.random() * 0.2;
      for (let i = 0; i < n; i++) {
        const k = i / (n - 1);
        const dd = dist * (0.7 + 0.6 * Math.abs(k - 0.5));
        setTimeout(() => this.step(0.8, Math.random() < 0.2, pan + (k - 0.5) * 0.3, dd), i * interval * 1000);
      }
    } else if (kind < 0.85) {
      const n = 1 + Math.floor(Math.random() * 3);
      for (let i = 0; i < n; i++) setTimeout(() => this.page(dist, pan), i * (700 + Math.random() * 900));
    } else {
      this.thump(0.9, dist, pan);
    }
  }
}
