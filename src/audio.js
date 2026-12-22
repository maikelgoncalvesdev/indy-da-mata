const RIVAL_VOICES = 3;
const VOLUME = 0.6;

/**
 * Som todo sintetizado (sem arquivos): motor com troca de marchas, os três
 * rivais mais próximos com panorama e efeito Doppler, pneu cantando, grama,
 * vento, turbo e a torcida da arquibancada.
 */
export class EngineAudio {
  constructor(muted = false) {
    this.ctx = null;
    this.muted = muted;
  }

  start() {
    if (this.ctx) { this.ctx.resume?.(); return; }
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    this.ctx = ctx;

    // o compressor segura a soma de motor, rivais e torcida sem estourar
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : VOLUME;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16;
    comp.ratio.value = 5;
    this.master.connect(comp).connect(ctx.destination);

    // tudo que é contínuo passa por aqui, para calar no menu e na pausa
    this.world = ctx.createGain();
    this.world.gain.value = 0;
    this.world.connect(this.master);

    // ruído branco compartilhado por todas as camadas não tonais
    const len = ctx.sampleRate * 2;
    this.noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = this.noiseBuf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;

    this.engine = this.makeEngine([['sawtooth', 1, 0.42], ['square', 0.5, 0.30], ['sawtooth', 1.007, 0.24], ['triangle', 2, 0.16]]);
    this.engine.out.connect(this.world);

    this.rivals = [];
    for (let i = 0; i < RIVAL_VOICES; i++) {
      const v = this.makeEngine([['sawtooth', 1, 0.5], ['square', 0.5, 0.3]]);
      const pan = ctx.createStereoPanner?.();
      if (pan) { v.out.connect(pan).connect(this.world); v.pan = pan; } else v.out.connect(this.world);
      this.rivals.push(v);
    }

    this.squeal = this.makeNoise('bandpass', 1050, 5);
    this.dirt = this.makeNoise('lowpass', 420, 0.6);
    this.wind = this.makeNoise('bandpass', 520, 0.4);
    this.boost = this.makeNoise('bandpass', 1900, 1.6);
    this.crowd = this.makeNoise('bandpass', 720, 0.8);
  }

  makeEngine(parts) {
    const ctx = this.ctx;
    const out = ctx.createGain();
    out.gain.value = 0;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 900;
    filter.Q.value = 1.2;
    filter.connect(out);
    const osc = parts.map(([type, mult, gain]) => {
      const o = ctx.createOscillator();
      o.type = type;
      const g = ctx.createGain();
      g.gain.value = gain;
      o.connect(g).connect(filter);
      o.start();
      return { o, mult };
    });
    return { out, filter, osc };
  }

  makeNoise(type, freq, q) {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    const g = ctx.createGain();
    g.gain.value = 0;
    src.connect(f).connect(g).connect(this.world);
    src.start(0, Math.random()); // cada camada num ponto do ruído, para não somarem em fase
    return { gain: g.gain, freq: f.frequency };
  }

  toggleMute() {
    this.muted = !this.muted;
    if (this.master) this.master.gain.setTargetAtTime(this.muted ? 0 : VOLUME, this.ctx.currentTime, 0.02);
    return this.muted;
  }

  /** Menu, pódio e pausa: baixa tudo que é contínuo. */
  idle() {
    if (this.ctx) this.world.gain.setTargetAtTime(0, this.ctx.currentTime, 0.08);
  }

  /**
   * s: { rpm, throttle, speed (0..1), slip, offTrack, boosting, crowd (0..1),
   *      rivals: [{ dist, pan (-1..1), closing (m/s), rpm }] do mais perto ao mais longe }
   */
  update(s) {
    if (!this.ctx || this.muted) return;
    const t = this.ctx.currentTime;
    const to = (p, v, k = 0.06) => p.setTargetAtTime(v, t, k);
    to(this.world.gain, 1, 0.1);

    const tone = (e, rpm, pitch) => {
      const f = (58 + 175 * rpm) * pitch;
      for (const { o, mult } of e.osc) to(o.frequency, f * mult, 0.035);
    };
    tone(this.engine, s.rpm, 1);
    to(this.engine.filter.frequency, 500 + (s.throttle ? 2700 : 900) * s.rpm);
    to(this.engine.out.gain, 0.055 + (s.throttle ? 0.10 : 0.035) * (0.4 + 0.6 * s.rpm));

    this.rivals.forEach((v, i) => {
      const r = s.rivals[i];
      if (!r) { to(v.out.gain, 0, 0.15); return; }
      const near = 1 / (1 + (r.dist / 9) ** 2);
      tone(v, r.rpm, 0.94 + i * 0.05 + Math.max(-0.2, Math.min(0.2, r.closing / 340 * 2.5)));
      to(v.filter.frequency, 500 + 2200 * near);
      to(v.out.gain, 0.15 * near);
      if (v.pan) to(v.pan.pan, r.pan * 0.85);
    });

    to(this.squeal.gain, s.offTrack ? 0 : 0.16 * s.slip * Math.min(1, s.speed * 2));
    to(this.squeal.freq, 900 + 400 * s.slip);
    to(this.dirt.gain, s.offTrack ? 0.55 * Math.min(1, s.speed * 2.5) : 0);
    to(this.wind.gain, 0.13 * s.speed * s.speed);
    to(this.wind.freq, 380 + 700 * s.speed);
    to(this.boost.gain, s.boosting ? 0.13 : 0);
    to(this.crowd.gain, 0.10 * s.crowd, 0.3);
  }

  /** Estouro de ruído com queda exponencial — base da batida e da torcida. */
  burst({ type = 'lowpass', freq = 900, gain = 0.5, attack = 0.005, dur = 0.35 }) {
    if (!this.ctx || this.muted) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(gain, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0008, t + attack + dur);
    src.connect(f).connect(g).connect(this.master);
    src.start(t, Math.random());
    src.stop(t + attack + dur + 0.05);
  }

  crash(intensity = 1) {
    if (intensity < 0.1) return;
    this.burst({ freq: 500 + 900 * intensity, gain: 0.6 * intensity, dur: 0.2 + 0.3 * intensity });
  }

  cheer() { this.burst({ type: 'bandpass', freq: 900, gain: 0.5, attack: 0.5, dur: 3.2 }); }

  beep(freq = 440, dur = 0.15) {
    if (!this.ctx || this.muted) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = 'square';
    o.frequency.value = freq;
    g.gain.setValueAtTime(0.13, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g).connect(this.master);
    o.start();
    o.stop(t + dur + 0.02);
  }
}
