import { SAMPLED, SUSTAINED, noteRate } from './synth.js';

/**
 * Trilha tocada ao vivo por um sequenciador de semicolcheias: baião no menu,
 * batucada na última volta e samba no pódio. Cada cena devolve, compasso a
 * compasso, a lista de toques [passo, instrumento, força, nota?, duração?].
 */

const AHEAD = 0.25;   // segundos agendados adiante: cobre um quadro lento
const TICK = 60;      // ms entre uma olhada e outra
const SWING = 0.1;    // atraso das semicolcheias fracas: o balanço

/** "x..o" → toques: letra maiúscula é acento. `map` liga letra a instrumento. */
function groove(line, map, gain = 1) {
  const out = [];
  [...line].forEach((c, i) => {
    const inst = map[c.toLowerCase()];
    if (inst) out.push([i, inst, gain * (c === c.toLowerCase() ? 0.6 : 1)]);
  });
  return out;
}
const tune = (inst, gain, notes, shift = 0) => notes.map(([at, midi, len]) => [at, inst, gain, midi + shift, len]);

/* ---- menu: baião em ré mixolídio, três voltas de 16 compassos ---- */

// acorde: baixo, quinta do baixo e as três notas do violão
const CH = {
  D: [38, 45, [57, 62, 66]], C: [36, 43, [55, 60, 64]], G: [43, 38, [55, 59, 67]], Em: [40, 47, [55, 59, 64]], A7: [45, 40, [55, 61, 64]],
  E7: [40, 47, [56, 62, 64]], Am: [45, 40, [57, 60, 64]], D7: [38, 45, [57, 60, 66]], Emin: [40, 47, [59, 64, 67]], Cmaj: [36, 43, [60, 64, 67]],
};
const MENU_CHORDS = ['D', 'D', 'C', 'G', 'D', 'D', 'C', 'D', 'G', 'G', 'D', 'D', 'Em', 'A7', 'D', 'D'];
const MENU_TUNE = [
  [[0, 78, 2], [2, 79, 1], [3, 81, 3], [6, 81, 1], [7, 79, 1], [8, 78, 2], [10, 79, 1], [11, 76, 3], [14, 74, 2]],
  [[0, 78, 3], [3, 74, 3], [6, 74, 3], [10, 69, 1], [11, 71, 1], [12, 74, 2], [14, 76, 2]],
  [[0, 79, 2], [2, 81, 1], [3, 79, 3], [6, 76, 2], [8, 76, 2], [10, 79, 1], [11, 76, 3], [14, 72, 2]],
  [[0, 74, 3], [3, 71, 3], [6, 67, 3], [10, 71, 1], [11, 74, 1], [12, 79, 2], [14, 81, 2]],
  [[0, 78, 2], [2, 79, 1], [3, 81, 3], [6, 81, 1], [7, 83, 1], [8, 84, 2], [10, 83, 1], [11, 81, 4]],
  [[0, 84, 3], [3, 81, 3], [6, 78, 2], [8, 81, 2], [10, 79, 1], [11, 78, 3], [14, 76, 2]],
  [[0, 76, 2], [2, 79, 1], [3, 76, 3], [6, 72, 2], [8, 74, 2], [10, 76, 1], [11, 72, 3], [14, 71, 2]],
  [[0, 74, 6], [8, 69, 1], [9, 71, 1], [10, 74, 2], [12, 76, 2], [14, 78, 2]],
  [[0, 83, 6], [6, 81, 2], [8, 79, 4], [12, 81, 2], [14, 83, 2]],
  [[0, 86, 6], [6, 83, 2], [8, 79, 7]],
  [[0, 81, 6], [6, 79, 2], [8, 78, 4], [12, 79, 2], [14, 81, 2]],
  [[0, 78, 6], [6, 74, 2], [8, 69, 7]],
  [[0, 79, 3], [3, 79, 3], [6, 78, 2], [8, 76, 4], [12, 78, 2], [14, 79, 2]],
  [[0, 81, 3], [3, 79, 3], [6, 76, 2], [8, 73, 6]],
  [[0, 74, 3], [3, 78, 3], [6, 81, 2], [8, 86, 7]],
  [[10, 69, 1], [11, 71, 1], [12, 74, 2], [14, 76, 2]],
];

function menuBar(n) {
  const pass = Math.floor(n / 16) % 3, bar = n % 16, second = bar >= 8;
  const [root, fifth, chord] = CH[MENU_CHORDS[bar]];
  const quiet = n < 4; // a música chega aos poucos: violão e triângulo primeiro
  const out = [
    ...groove('ttTtttTtttTtttTt', { t: 'triangulo' }, 0.13),
    ...groove('..o...o...o...o.', { o: 'trianguloAberto' }, 0.10),
  ];
  // violão: baixo no polegar, acorde respondendo nos contratempos
  for (const at of [2, 5, 7, 10, 13, 15]) chord.forEach((m, i) => out.push([at + i * 0.09, 'violao', at % 8 === 5 ? 0.24 : 0.17, m]));
  for (const [at, m] of [[0, root + 12], [8, fifth + 12]]) out.push([at, 'violao', 0.3, m]);
  if (quiet) return out;

  for (const [at, m, g] of [[0, root, 1], [3, root, 0.7], [6, fifth, 0.8], [8, root, 0.95], [11, root, 0.7], [14, fifth, 0.8]]) out.push([at, 'baixo', 0.42 * g, m]);
  out.push(...groove('S..s....S..s....', { s: 'surdo' }, 0.42), ...groove('....b.b.....b.bb', { b: 'bacalhau' }, 0.12));
  if (second || pass === 2) out.push(...groove('a.a.bb.a.a.bb.a.', { a: 'agogoAlto', b: 'agogoBaixo' }, 0.07));
  if (bar % 8 === 7) out.push(...groove('........p.pppPpP', { p: 'tamborim' }, 0.14));

  const notes = MENU_TUNE[bar];
  if (pass === 0) out.push(...tune('marimba', 0.36, notes));
  if (pass === 1) out.push(...tune('pifano', 0.17, notes), ...(second ? tune('marimba', 0.15, notes, -12) : []));
  if (pass === 2) out.push(...tune('sanfona', 0.15, notes, -12), ...(second ? tune('pifano', 0.10, notes) : []));
  if (second && pass !== 2) chord.forEach((m) => out.push([0, 'sanfona', 0.045, m, 15]));
  return out;
}

/* ---- última volta: só batucada, baixo e metais curtos em mi menor ---- */

function lastBar(n) {
  const [root, , chord] = CH[['Emin', 'Emin', 'Cmaj', 'D'][n % 4]];
  const out = [
    ...groove('gGgggGgggGgggGgg', { g: 'ganza' }, 0.16),
    ...groove('....S.......S...', { s: 'surdo' }, 0.6), ...groove('S.......S.....s.', { s: 'surdoAlto' }, 0.45),
    ...groove('p.p.pp.p.p.p.pp.', { p: 'tamborim' }, 0.28),
    ...groove('PjjpPjjpPjjpPjjp', { p: 'pandeiro', j: 'platinela' }, 0.2),
  ];
  for (const at of [0, 2, 3, 6, 8, 10, 11, 14]) out.push([at, 'baixo', at % 8 ? 0.36 : 0.5, root + (at === 6 || at === 14 ? 12 : 0)]);
  if (n % 2) out.push(...groove('a.a.b.b.a.aab.b.', { a: 'agogoAlto', b: 'agogoBaixo' }, 0.12));
  if (n >= 2 && n % 4 > 1) for (const at of n % 4 === 3 ? [0, 3, 6, 10, 12, 14] : [0, 6]) chord.forEach((m) => out.push([at, 'metais', 0.08, m, 1.4]));
  return out;
}

/* ---- pódio: samba em sol maior ---- */

const WIN_CHORDS = [['G'], ['E7'], ['Am'], ['D7'], ['G'], ['E7'], ['Am', 'D7'], ['G']];
const WIN_TUNE = [
  [[0, 74, 2], [3, 74, 1], [4, 76, 2], [6, 74, 3], [10, 71, 2], [12, 74, 3]],
  [[0, 76, 2], [3, 76, 1], [4, 74, 2], [6, 71, 3], [10, 68, 2], [12, 71, 3]],
  [[0, 72, 2], [3, 72, 1], [4, 74, 2], [6, 72, 3], [10, 69, 2], [12, 72, 3]],
  [[0, 74, 2], [3, 72, 1], [4, 69, 2], [6, 66, 3], [10, 69, 2], [12, 72, 3]],
  [[0, 79, 2], [3, 79, 1], [4, 78, 2], [6, 76, 3], [10, 74, 2], [12, 71, 3]],
  [[0, 76, 3], [4, 80, 2], [6, 83, 3], [10, 80, 2], [12, 76, 3]],
  [[0, 81, 2], [3, 79, 1], [4, 76, 2], [6, 72, 2], [8, 78, 2], [10, 76, 1], [11, 74, 1], [12, 72, 2], [14, 69, 2]],
  [[0, 71, 2], [3, 74, 1], [4, 79, 6]],
];

function podiumBar(n) {
  const bar = n % 8, pass = Math.floor(n / 8) % 3, names = WIN_CHORDS[bar];
  const at = (step) => CH[names[Math.min(names.length - 1, Math.floor(step / 8))]];
  const out = [
    ...groove('gggGgggGgggGgggG', { g: 'ganza' }, 0.14),
    ...groove('S.......S.....s.', { s: 'surdoAlto' }, 0.42), ...groove('....S.......S...', { s: 'surdo' }, 0.6),
    ...groove('p.p.pp.p.p.p.pp.', { p: 'tamborim' }, 0.2), ...groove('PjjpPjjpPjjpPjjp', { p: 'pandeiro', j: 'platinela' }, 0.16),
    ...groove(bar % 2 ? 'a.aab.b.a.a.bb..' : 'a.a.bb.a.aab.b..', { a: 'agogoAlto', b: 'agogoBaixo' }, 0.09),
  ];
  for (const s of [0, 3, 4, 8, 11, 12]) { const [root, fifth] = at(s); out.push([s, 'baixo', 0.44, s % 8 === 4 ? fifth : root]); }
  // violão no telecoteco
  for (const s of [0, 3, 6, 9, 11, 14]) at(s)[2].forEach((m, i) => out.push([s + i * 0.07, 'violao', 0.2, m]));
  if (pass === 2) out.push(...tune('marimba', 0.32, WIN_TUNE[bar]), ...tune('pifano', 0.11, WIN_TUNE[bar]));
  else out.push(...tune('metais', 0.15, WIN_TUNE[bar]), ...(pass ? tune('metais', 0.08, WIN_TUNE[bar], -12) : []));
  if (bar === 7) out.push(...groove('.........pPp.pPP', { p: 'tamborim' }, 0.26), [12, 'apito', 0.12], [14, 'apito', 0.12]);
  return out;
}

export const SCENES = {
  menu: { bpm: 92, gain: 0.9, bar: menuBar },
  last: { bpm: 138, gain: 0.62, bar: lastBar },
  podium: { bpm: 126, gain: 0.9, bar: podiumBar },
};

export class Music {
  /** `buffer(nome)` devolve o AudioBuffer, ou nada se ainda não ficou pronto. */
  constructor(ctx, out, buffer) {
    this.ctx = ctx;
    this.out = out;
    this.buffer = buffer;
    this.run = null;
    this.timer = null;
  }

  /** Troca de cena com uma passagem curta; null silencia. */
  scene(name) {
    if ((this.run?.name ?? null) === name) return;
    const { ctx } = this;
    if (this.run) {
      const { gain } = this.run;
      gain.gain.setTargetAtTime(0, ctx.currentTime, 0.12);
      setTimeout(() => gain.disconnect(), 1200);
      this.run = null;
    }
    clearInterval(this.timer);
    if (!name) return;
    const gain = ctx.createGain();
    gain.gain.value = SCENES[name].gain;
    gain.connect(this.out);
    this.run = { name, gain, step: 0, next: ctx.currentTime + 0.12, events: null };
    this.timer = setInterval(() => this.pump(), TICK);
    this.pump();
  }

  /** Agenda o que cai dentro da janela adiante. */
  pump() {
    const r = this.run;
    if (!r) return;
    const s = SCENES[r.name], len = 60 / s.bpm / 4, now = this.ctx.currentTime;
    // o navegador segurou o relógio (aba escondida): retoma sem despejar o atraso
    if (r.next < now - 0.05) { const skip = Math.ceil((now - r.next) / len); r.step += skip; r.next += skip * len; r.events = null; }
    while (r.next < now + AHEAD) {
      const step = r.step % 16;
      if (step === 0 || !r.events) r.events = s.bar(Math.floor(r.step / 16));
      for (const [at, inst, gain, midi, dur] of r.events) {
        if (Math.floor(at) !== step) continue;
        const late = (step % 2 ? SWING : 0) + (at - step);
        this.hit(inst, r.next + late * len, gain * (0.92 + 0.16 * Math.random()), midi, dur && dur * len, r.gain);
      }
      r.step++;
      r.next += len;
    }
  }

  hit(inst, at, gain, midi, dur, out) {
    const { ctx } = this;
    let name = inst, rate = 1;
    if (midi != null) {
      const base = SAMPLED[inst].reduce((a, b) => (Math.abs(b - midi) < Math.abs(a - midi) ? b : a));
      name += base;
      rate = noteRate(inst, base, midi);
    }
    const buffer = this.buffer(name);
    if (!buffer) return;
    const src = ctx.createBufferSource(), g = ctx.createGain();
    src.buffer = buffer;
    src.playbackRate.value = rate;
    src.connect(g).connect(out);
    if (SUSTAINED.has(inst)) {
      const end = at + dur * 0.92;
      src.loop = true;
      g.gain.setValueAtTime(0, at);
      g.gain.linearRampToValueAtTime(gain, at + 0.018);
      g.gain.setTargetAtTime(gain * 0.72, at + 0.03, 0.12);
      g.gain.setTargetAtTime(0, end, 0.03);
      src.start(at);
      src.stop(end + 0.2);
    } else {
      g.gain.value = gain;
      src.start(at);
    }
  }
}
