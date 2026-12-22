import { ENGINE_LAYERS, SOUNDS } from './synth.js';
import { Music } from './music.js';

const RIVAL_VOICES = 3;
const LOOPS = ['squeal', 'dirt', 'scrape', 'wind', 'rumble', 'jet', 'murmur', 'cheer', 'applause', 'hall',
  ...ENGINE_LAYERS.flatMap((f) => [`motor${f}`, `freio${f}`])];
const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));

/** Suaviza um parâmetro, sem repetir o pedido quando nada mudou. */
function to(param, value, k = 0.06, t) {
  if (Math.abs((param.goal ?? NaN) - value) < 1e-4) return;
  param.goal = value;
  param.setTargetAtTime(value, t, k);
}

/**
 * Motor tocado como num sampler: gravações em quatro rotações, com e sem pé no
 * acelerador. A cada instante soam as duas vizinhas da rotação atual.
 */
class EngineVoice {
  constructor(audio, layers, coast) {
    const { ctx } = audio;
    this.filter = ctx.createBiquadFilter();
    this.filter.type = 'lowpass';
    this.filter.frequency.value = 2500;
    this.cut = ctx.createGain();   // corte de ignição na troca de marcha
    this.out = ctx.createGain();
    this.out.gain.value = 0;
    this.filter.connect(this.cut).connect(this.out);
    this.layers = layers.map((freq) => ({
      freq,
      on: audio.loop(`motor${freq}`, this.filter),
      off: coast ? audio.loop(`freio${freq}`, this.filter) : null,
    }));
  }

  /** `load` 0..1: quanto do som é de aceleração. */
  tune(freq, load, t) {
    const L = this.layers;
    let i = 0;
    while (i < L.length - 2 && freq > L[i + 1].freq) i++;
    const x = clamp(Math.log(freq / L[i].freq) / Math.log(L[i + 1].freq / L[i].freq)) * Math.PI / 2;
    L.forEach((l, j) => {
      const w = j === i ? Math.cos(x) : j === i + 1 ? Math.sin(x) : 0;
      for (const [s, g] of [[l.on, l.off ? Math.sin(load * Math.PI / 2) : 1], [l.off, Math.cos(load * Math.PI / 2)]]) {
        if (!s) continue;
        to(s.gain, w * g, 0.03, t);
        to(s.rate, freq / l.freq, 0.03, t);
      }
    });
  }
}

/**
 * Todo o som do jogo. Nada vem de arquivo: synth.js calcula as ondas (num
 * worker) e aqui elas são tocadas, misturadas e postas no espaço.
 *
 *   mundo (motor, pista) ─┬─ efeitos ─┬─ geral ─ limitador ─ saída
 *   arquibancada, avisos ─┤           │
 *   eco ──────────────────┘   música ─┘
 */
export class GameAudio {
  constructor({ muted = false, volume = {} } = {}) {
    this.ctx = null;
    this.muted = muted;
    this.volume = { music: 6, fx: 8, ...volume }; // 0 a 10
    this.raw = new Map();
    this.buffers = new Map();
    this.wanted = null;
  }

  /** Começa a calcular os sons em segundo plano; `first` são os mais urgentes. */
  prepare(first = []) {
    const urgent = (n) => (first.includes(n) ? 0 : /^(bicho|marimba|tamborim|spray|sweep|surdo)/.test(n) ? 1 : /^(metais|horn|sino)/.test(n) ? 4 : LOOPS.includes(n) ? 3 : 2);
    const queue = [...SOUNDS].sort((a, b) => urgent(a) - urgent(b));
    const got = (name, channels) => { this.raw.set(name, channels); this.wire(); };
    const slowly = async () => { // sem worker: um som por vez, entre os quadros
      const { render } = await import('./synth.js');
      for (const name of queue) if (!this.raw.has(name)) { got(name, render(name)); await new Promise((r) => setTimeout(r, 30)); }
    };
    try {
      const worker = new Worker(new URL('./synth-worker.js', import.meta.url), { type: 'module' });
      worker.onmessage = ({ data }) => { got(data.name, data.channels); if (this.raw.size === queue.length) worker.terminate(); };
      worker.onerror = () => { worker.terminate(); slowly(); };
      worker.postMessage(queue);
    } catch { slowly(); }
  }

  /** Liga o som. O navegador só deixa depois de um gesto da pessoa. */
  start(context) {
    if (this.ctx) { if (!document.hidden) this.ctx.resume?.(); return; }
    const Ctx = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!context && !Ctx) return;
    const ctx = this.ctx = context ?? new Ctx();
    const gain = (value, ...into) => { const g = ctx.createGain(); g.gain.value = value; for (const n of into) g.connect(n); return g; };

    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -9;
    limiter.knee.value = 8;
    limiter.ratio.value = 12;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.18;
    limiter.connect(ctx.destination);

    this.master = gain(this.muted ? 0 : 1, limiter);
    this.fx = gain(0, this.master);
    this.music = gain(0, this.master);
    this.duck = gain(1, this.music);     // a música abre espaço para as vozes
    this.echo = gain(0);                 // envio para o eco das arquibancadas
    this.world = gain(0, this.fx, this.echo);
    this.stands = gain(1, this.fx);
    this.applyVolume();

    this.band = new Music(ctx, this.duck, (name) => this.buffer(name));
    if (!context) document.addEventListener('visibilitychange', () => (document.hidden ? ctx.suspend() : ctx.resume()));
    this.wire();
    this.scene(this.wanted);
  }

  buffer(name) {
    if (!this.buffers.has(name) && this.raw.has(name)) {
      const ch = this.raw.get(name);
      const b = this.ctx.createBuffer(ch.length, ch[0].length, 44100);
      ch.forEach((data, i) => b.copyToChannel(data, i));
      this.buffers.set(name, b);
    }
    return this.buffers.get(name);
  }

  loop(name, out) {
    const src = this.ctx.createBufferSource(), g = this.ctx.createGain();
    src.buffer = this.buffer(name);
    src.loop = true;
    g.gain.value = 0;
    src.connect(g).connect(out);
    src.start(0, Math.random() * src.buffer.duration);
    return { gain: g.gain, rate: src.playbackRate };
  }

  /** Monta tudo que é contínuo, quando houver contexto e os sons estiverem prontos. */
  wire() {
    if (!this.ctx || this.wired || !LOOPS.every((n) => this.raw.has(n))) return;
    this.wired = true;
    const { ctx, world } = this;
    this.engine = new EngineVoice(this, ENGINE_LAYERS, true);
    this.engine.out.connect(world);

    this.rivals = Array.from({ length: RIVAL_VOICES }, () => {
      const v = new EngineVoice(this, [160, 370], false);
      v.pan = ctx.createStereoPanner?.();
      if (v.pan) v.out.connect(v.pan).connect(world); else v.out.connect(world);
      v.car = null;
      v.free = 0;
      return v;
    });

    for (const n of ['squeal', 'dirt', 'scrape', 'wind', 'rumble', 'jet']) this[n] = this.loop(n, world);
    this.murmur = this.loop('murmur', world);
    this.cheering = this.loop('cheer', this.stands);
    this.clapping = this.loop('applause', this.stands);
    this.whine = ctx.createOscillator();  // assobio da turbina
    this.whine.frequency.value = 1800;
    this.whineGain = ctx.createGain();
    this.whineGain.gain.value = 0;
    this.whine.connect(this.whineGain).connect(world);
    this.whine.start();

    const hall = ctx.createConvolver();
    hall.normalize = false;
    // o convolver exige a taxa exata da placa de som, que pode ser 48 kHz
    const dry = this.raw.get('hall'), step = 44100 / ctx.sampleRate, n = Math.floor(dry[0].length / step);
    hall.buffer = ctx.createBuffer(2, n, ctx.sampleRate);
    dry.forEach((x, ch) => {
      const y = hall.buffer.getChannelData(ch);
      for (let i = 0; i < n; i++) {
        const at = i * step, k = Math.floor(at);
        y[i] = (x[k] + ((x[k + 1] ?? 0) - x[k]) * (at - k)) * Math.sqrt(step);
      }
    });
    this.echo.connect(hall).connect(this.fx);
  }

  /* ---------------- volumes ---------------- */

  applyVolume() {
    const t = this.ctx.currentTime;
    this.fx.gain.setTargetAtTime((this.volume.fx / 10) ** 1.7, t, 0.03);
    this.music.gain.setTargetAtTime((this.volume.music / 10) ** 1.7, t, 0.03);
  }

  setVolume(kind, value) {
    this.volume[kind] = value;
    if (this.ctx) this.applyVolume();
  }

  toggleMute() {
    this.muted = !this.muted;
    if (this.master) this.master.gain.setTargetAtTime(this.muted ? 0 : 1, this.ctx.currentTime, 0.02);
    return this.muted;
  }

  /* ---------------- contínuos ---------------- */

  /** Trilha da vez: 'menu', 'last', 'podium' ou null. */
  scene(name) {
    this.wanted = name;
    this.band?.scene(name);
  }

  /** Menu, pódio e pausa: cala a pista. Na pausa a arquibancada também espera. */
  idle(paused = false) {
    if (!this.ctx) return;
    to(this.world.gain, 0, 0.06, this.ctx.currentTime);
    to(this.stands.gain, paused ? 0 : 1, 0.06, this.ctx.currentTime);
  }

  /**
   * s: { rpm, gear, throttle, speed (0..1), slip, offTrack, scrape (0..1), boosting,
   *      draft (0..1), crowd (0..1), rivals: [{ car, dist, pan, closing (m/s), rpm }]
   *      do mais perto ao mais longe }
   */
  update(s) {
    if (!this.wired) return;
    const t = this.ctx.currentTime;
    const set = (p, v, k) => to(p, v, k, t);
    set(this.world.gain, 1, 0.1);
    set(this.stands.gain, 1, 0.1);

    this.updateEngine(s, t);
    this.updateRivals(s.rivals, t);

    const v = s.speed;
    set(this.squeal.gain, s.offTrack ? 0 : 0.34 * s.slip ** 1.3 * Math.min(1, v * 2));
    set(this.squeal.rate, 0.82 + 0.3 * s.slip);
    set(this.dirt.gain, s.offTrack ? 0.75 * Math.min(1, v * 2.5) : 0);
    set(this.dirt.rate, 0.7 + 0.6 * v);
    set(this.scrape.gain, 0.6 * s.scrape * Math.min(1, v * 2), 0.03);
    set(this.scrape.rate, 0.75 + 0.5 * v);
    // no vácuo o vento some da frente e sobra o ar sujo, grave
    set(this.wind.gain, 0.17 * v * v * (1 - 0.65 * s.draft));
    set(this.wind.rate, 0.7 + 0.7 * v);
    set(this.rumble.gain, 0.6 * s.draft * v, 0.12);
    set(this.murmur.gain, 0.16 * s.crowd, 0.3);
    set(this.echo.gain, 0.06 + 0.3 * s.crowd, 0.3);
  }

  updateEngine(s, t) {
    const e = this.engine, set = (p, v, k) => to(p, v, k, t);
    this.load ??= 0;
    this.load += ((s.throttle ? 1 : 0) - this.load) * 0.25;
    e.tune(62 + 325 * s.rpm, this.load, t);
    set(e.filter.frequency, 900 + (s.throttle ? 7500 : 2600) * s.rpm);
    set(e.out.gain, 0.30 + (s.throttle ? 0.30 : 0.06) * s.rpm);

    // troca de marcha: corta por um instante e estala
    if (s.gear !== this.gear) {
      if (this.gear && s.throttle && t - (this.shiftAt ?? -1) > 0.3 && s.gear > this.gear) {
        this.shiftAt = t;
        const g = e.cut.gain;
        g.cancelScheduledValues(t);
        g.setValueAtTime(1, t);
        g.linearRampToValueAtTime(0.12, t + 0.012);
        g.setValueAtTime(0.12, t + 0.05);
        g.linearRampToValueAtTime(1, t + 0.085);
        this.pop(t + 0.03, 0.4);
      }
      this.gear = s.gear;
    }
    // tirou o pé em giro alto: a mistura que sobrou queima no escapamento
    if (this.wasOn && !s.throttle && s.rpm > 0.55) {
      for (let at = 0.1, n = 3 + Math.random() * 5; n > 0; n--, at += 0.05 + Math.random() * 0.13) this.pop(t + at, 0.16 + 0.24 * Math.random());
    }
    this.wasOn = s.throttle;

    set(this.jet.gain, s.boosting ? 0.22 : 0, 0.05);
    set(this.whineGain.gain, s.boosting ? 0.035 : 0, 0.08);
    set(this.whine.frequency, s.boosting ? 3500 : 1700, s.boosting ? 0.45 : 0.15);
    if (this.boosting && !s.boosting) this.play('blowoff', { gain: 0.4, out: this.world });
    this.boosting = s.boosting;
  }

  /** Cada voz segue o mesmo carro enquanto ele estiver entre os mais próximos. */
  updateRivals(near, t) {
    const set = (p, v, k) => to(p, v, k, t);
    const top = near.slice(0, RIVAL_VOICES);
    for (const v of this.rivals) if (v.car && !top.some((r) => r.car === v.car)) {
      v.car = null;
      v.free = t + 0.25; // só muda de dono depois de calar
      set(v.out.gain, 0, 0.05);
    }
    for (const r of top) {
      let v = this.rivals.find((o) => o.car === r.car);
      if (!v) {
        v = this.rivals.find((o) => !o.car && t >= o.free);
        if (!v) continue;
        v.car = r.car;
      }
      const close = 1 / (1 + (r.dist / 9) ** 2);
      r.car.voice ??= 0.9 + 0.2 * Math.random(); // cada motor tem o seu tom
      v.tune((62 + 325 * r.rpm) * r.car.voice * (1 + clamp(r.closing / 136, -0.2, 0.2)), 1, t);
      set(v.filter.frequency, 600 + 5200 * close);
      set(v.out.gain, 0.42 * close);
      if (v.pan) set(v.pan.pan, r.pan * 0.85);
    }
  }

  /* ---------------- avulsos ---------------- */

  play(name, { gain = 1, rate = 1, pan = 0, at = 0, out = this.fx } = {}) {
    if (!this.ctx || this.muted) return null;
    const { ctx } = this, buffer = this.buffer(name);
    if (!buffer) return null;
    const src = ctx.createBufferSource(), g = ctx.createGain();
    src.buffer = buffer;
    src.playbackRate.value = rate;
    g.gain.value = gain;
    src.connect(g);
    const p = pan && ctx.createStereoPanner?.();
    if (p) { p.pan.value = clamp(pan, -1, 1); g.connect(p).connect(out); } else g.connect(out);
    src.start(ctx.currentTime + at);
    return { src, gain: g.gain };
  }

  pop(when, gain) {
    this.play(`pop${1 + Math.floor(Math.random() * 3)}`, { gain, rate: 0.8 + 0.5 * Math.random(), at: Math.max(0, when - this.ctx.currentTime), out: this.world });
  }

  /** `kart` = lataria contra lataria; senão, muro. */
  crash(force, { kart = false, pan = 0 } = {}) {
    if (!this.ctx || force < 0.1) return;
    const t = this.ctx.currentTime;
    // encostado, o contato se repete a cada quadro: só um tranco maior soa de novo
    if (t - (this.crashAt ?? -1) < 0.18 && force < this.crashForce * 1.4) return;
    this.crashAt = t;
    this.crashForce = force;
    this.play(kart ? 'crashKart' : 'crashWall', { gain: 0.25 + 0.75 * clamp(force), rate: 1.25 - 0.4 * clamp(force) + 0.1 * Math.random(), pan, out: this.world });
    if (force > 0.45) this.react(0.4, 0.5);
  }

  /** A arquibancada se levanta: `amount` 0..1 por `seconds`. */
  react(amount, seconds) {
    if (!this.wired) return;
    const t = this.ctx.currentTime;
    if (t < this.reactEnd && amount < this.reactAmount) return;
    this.reactEnd = t + seconds;
    this.reactAmount = amount;
    for (const [s, k] of [[this.cheering, 0.42], [this.clapping, 0.3]]) {
      s.gain.cancelScheduledValues(t);
      s.gain.setTargetAtTime(k * amount, t, 0.16);
      s.gain.setTargetAtTime(0, t + seconds, 0.7);
    }
    if (amount > 0.6) for (let i = 0, at = 0.2; i < 4 * amount; i++, at += 0.35 + 0.6 * Math.random()) {
      if (at < seconds) this.play('horn', { gain: 0.10, rate: 0.85 + 0.3 * Math.random(), pan: Math.random() * 1.6 - 0.8, at, out: this.stands });
    }
  }

  /** Silencia a comemoração (voltou ao menu ou recomeçou). */
  hush() {
    if (!this.wired) return;
    const t = this.ctx.currentTime;
    this.reactEnd = 0;
    for (const s of [this.cheering, this.clapping]) { s.gain.cancelScheduledValues(t); s.gain.setTargetAtTime(0, t, 0.1); }
  }

  /** A voz do bicho; uma por vez, e a música abaixa para ela. */
  voice(name, at = 0) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.speaking?.gain.setTargetAtTime(0, t, 0.02);
    this.speaking = this.play(`bicho:${name}`, { gain: 0.8, at });
    if (!this.speaking) return;
    const g = this.duck.gain;
    g.cancelScheduledValues(t);
    g.setTargetAtTime(0.4, t + at, 0.04);
    g.setTargetAtTime(1, t + at + 0.9, 0.25);
  }

  /** Avisos curtos da corrida e da interface. */
  cue(name) {
    const mallet = (notes, gap, gain = 0.4) => notes.forEach((m, i) => this.play('marimba74', { gain, rate: 2 ** ((m - 74) / 12), at: i * gap }));
    switch (name) {
      case 'tick': this.play('tamborim', { gain: 0.3 }); break;
      case 'paint': this.play('spray', { gain: 0.4 }); mallet([81], 0, 0.25); break;
      case 'paper': this.play('paper', { gain: 0.35 }); break;
      case 'start': this.play('sweep', { gain: 0.45 }); this.play('surdo', { gain: 0.7 }); break;
      case 'light': this.play('agogoBaixo', { gain: 0.5 }); this.play('surdoAlto', { gain: 0.5 }); break;
      case 'go': this.play('apitao', { gain: 0.32 }); this.play('surdo', { gain: 0.9 }); [0, 0.11, 0.22].forEach((at) => this.play('agogoAlto', { gain: 0.5, at })); this.react(0.8, 2); break;
      case 'perfect': mallet([74, 78, 81, 86], 0.07); break;
      case 'up': mallet([76, 83], 0.09); this.react(0.45, 0.9); break;
      case 'down': mallet([74, 67], 0.11, 0.3); break;
      case 'bestLap': mallet([74, 78, 81], 0.08); break;
      case 'record': mallet([74, 78, 81, 86, 90], 0.07); this.play('agogoAlto', { gain: 0.35, at: 0.35 }); this.react(0.6, 1.4); break;
      case 'lastLap': [0, 0.3, 0.6].forEach((at) => this.play('sino', { gain: 0.55, at })); this.react(0.8, 2.2); break;
      case 'finish': this.play('apitao', { gain: 0.3 }); this.play('apitao', { gain: 0.3, at: 0.85 }); this.react(1, 3.4); break;
      case 'wrong': this.play('apito', { gain: 0.35 }); this.play('apito', { gain: 0.35, at: 0.24 }); break;
    }
  }
}
