/**
 * Todos os sons do jogo, calculados amostra por amostra: nenhum arquivo de
 * áudio. Aqui só há matemática (roda até no Node); quem toca é audio.js e
 * music.js. Cada receita vira um ou dois canais de Float32Array, feita na
 * primeira vez em que alguém pede e guardada depois.
 */
export const SR = 44100;
const TAU = Math.PI * 2;

/* ------------------------------------------------------------------ */
/* Ferramentas                                                         */
/* ------------------------------------------------------------------ */

/** Sorteio com semente: o mesmo som sai igual em toda partida. */
function dice(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** Filtro de estado variável; devolve passa-baixa, banda e alta de uma vez. */
class Filter {
  constructor(freq, q = 0.7) { this.a = this.b = 0; this.lp = this.bp = this.hp = 0; this.set(freq, q); }
  set(freq, q = this.q) {
    this.q = q;
    const g = Math.tan(Math.PI * Math.min(freq, SR * 0.45) / SR), k = 1 / q;
    this.k = k;
    this.a1 = 1 / (1 + g * (g + k));
    this.a2 = g * this.a1;
    this.a3 = g * this.a2;
  }
  run(x) {
    const v3 = x - this.b;
    const v1 = this.a1 * this.a + this.a2 * v3;
    const v2 = this.b + this.a2 * this.a + this.a3 * v3;
    this.a = 2 * v1 - this.a;
    this.b = 2 * v2 - this.b;
    this.lp = v2;
    this.bp = v1 * this.k; // ganho 1 no centro da banda
    this.hp = x - this.k * v1 - v2;
    return this;
  }
}

/** Curva suave que passa por valores sorteados `rate` vezes por segundo. */
function wander(rnd, rate) {
  let a = rnd(), b = rnd(), x = 0;
  return () => {
    x += rate / SR;
    if (x >= 1) { x -= 1; a = b; b = rnd(); }
    const s = x * x * (3 - 2 * x);
    return a + (b - a) * s;
  };
}

/** Interpola uma lista de [instante, valor], com instantes em ordem. */
function curve(points, t) {
  let i = 0;
  while (i < points.length - 2 && t > points[i + 1][0]) i++;
  const [t0, v0] = points[i], [t1, v1] = points[i + 1] ?? points[i];
  const x = t1 === t0 ? 0 : Math.max(0, Math.min(1, (t - t0) / (t1 - t0)));
  return v0 + (v1 - v0) * x;
}

function make(seconds, fn) {
  const out = new Float32Array(Math.round(seconds * SR));
  for (let i = 0; i < out.length; i++) out[i] = fn(i / SR, i);
  return out;
}

/** Trecho que emenda em si mesmo: a sobra do fim se funde ao começo. */
function seamless(seconds, fn, fade = 0.12, tonal = false) {
  const n = Math.round(seconds * SR), f = Math.round(fade * SR);
  const x = make(seconds + fade, fn);
  for (let i = 0; i < f; i++) {
    // ruído soma em energia; nota afinada, em amplitude
    const w = i / f, a = tonal ? w : Math.sin(w * Math.PI / 2), b = tonal ? 1 - w : Math.cos(w * Math.PI / 2);
    x[i] = x[i] * a + x[n + i] * b;
  }
  return x.slice(0, n);
}

function peak(x, to = 0.9) {
  let m = 0;
  for (const v of x) m = Math.max(m, Math.abs(v));
  if (m > 0) for (let i = 0; i < x.length; i++) x[i] *= to / m;
  return x;
}

/** Iguala o volume médio, dobrando de leve os picos que passariam de 1. */
function level(x, rms = 0.2) {
  let sum = 0;
  for (const v of x) sum += v * v;
  const k = rms / Math.sqrt(sum / x.length || 1);
  for (let i = 0; i < x.length; i++) x[i] = Math.tanh(x[i] * k);
  return x;
}

/** Fim sem estalo para sons que não emendam. */
function tail(x, seconds = 0.02) {
  const n = Math.min(x.length, Math.round(seconds * SR));
  for (let i = 0; i < n; i++) x[x.length - 1 - i] *= i / n;
  return x;
}

/* ------------------------------------------------------------------ */
/* Motor                                                               */
/* ------------------------------------------------------------------ */

/** Frequências de ignição em que o motor é "gravado"; audio.js mistura as vizinhas. */
export const ENGINE_LAYERS = [95, 160, 250, 370];

/**
 * Seis cilindros, cada um com sua força e seu atraso: é a diferença entre
 * eles que dá o ronco grave por baixo da nota. Os pulsos do escapamento passam
 * pelas ressonâncias do cano. `load` = pé no acelerador.
 */
function engineLoop(freq, load) {
  const rnd = dice(freq * 7 + (load ? 1 : 2));
  const FORCE = [1, 0.78, 0.94, 0.7, 1.05, 0.86], LATE = [0, 0.05, -0.03, 0.06, -0.02, 0.03];
  const cycles = Math.round(0.95 * freq / 6);
  const n = Math.round(cycles * 6 / freq * SR), period = n / (cycles * 6);
  const raw = new Float32Array(n);
  const loose = load ? 0.1 : 0.4; // sem carga a queima falha e o ronco fica irregular
  const width = period * (load ? 0.24 : 0.42);

  for (let c = 0; c < cycles; c++) for (let k = 0; k < 6; k++) {
    const amp = FORCE[k] * (1 - loose * rnd()) * (load ? 1 : 0.8);
    const at = (c * 6 + k + LATE[k] + (rnd() - 0.5) * loose * 0.12) * period;
    const len = Math.ceil(width * 2), grit = load ? 0.5 : 0.22;
    for (let i = 0; i < len; i++) {
      const x = i / width;
      // sopro de pressão seguido do refluxo, com chiado de gás no pico
      const v = Math.sin(Math.PI * x) * Math.exp(-1.8 * x) + (rnd() * 2 - 1) * grit * Math.exp(-4 * x) * Math.min(1, x * 8);
      raw[(Math.round(at) + i + n) % n] += v * amp;
    }
  }

  const pipe = [[170, 1.1, load ? 0.35 : 0.6], [430, 2.2, 0.9], [980, 2.6, load ? 1.2 : 0.7], [2300, 2, load ? 1.1 : 0.25], [4200, 1.5, load ? 0.45 : 0.05]]
    .map(([f, q, g]) => [new Filter(f, q), g]);
  const dc = new Filter(45, 0.7);
  const out = new Float32Array(n);
  // duas voltas: na segunda os filtros já estão em regime e o fim casa com o começo
  for (let pass = 0; pass < 2; pass++) for (let i = 0; i < n; i++) {
    let v = raw[i] * 0.35;
    for (const [f, g] of pipe) v += f.run(raw[i]).bp * g;
    out[i] = dc.run(Math.tanh(v * (load ? 1.7 : 0.9))).hp;
  }
  return level(out, 0.22);
}

/** Estalo de escapamento: na troca de marcha e ao tirar o pé. */
function pop(seed) {
  const rnd = dice(seed), body = new Filter(260 + 90 * rnd(), 1.4), crack = new Filter(1300 + 700 * rnd(), 1);
  return peak(tail(make(0.13, (t) => {
    const n = rnd() * 2 - 1;
    return Math.tanh(3 * (body.run(n).bp * Math.exp(-t * 38) * 1.6 + crack.run(n).bp * Math.exp(-t * 85)));
  })));
}

/* ------------------------------------------------------------------ */
/* Pista: pneu, terra, vento, muro e batidas                            */
/* ------------------------------------------------------------------ */

const noiseLoop = (seconds, seed, freq, q, kind = 'bp') => {
  const rnd = dice(seed), f = new Filter(freq, q);
  return level(seamless(seconds, () => f.run(rnd() * 2 - 1)[kind]));
};

/** Borracha cantando: duas notas agudas que tremem, mais o atrito por baixo. */
function squeal() {
  const rnd = dice(41), drift = wander(rnd, 9), shake = wander(rnd, 34), force = wander(rnd, 13), hiss = new Filter(1500, 1.2), body = new Filter(1250, 1.1);
  let a = 0, b = 0;
  return level(seamless(2.2, () => {
    const f = 940 * (1 + 0.10 * (drift() - 0.5) + 0.05 * (shake() - 0.5));
    a += f / SR; b += f * 1.34 / SR;
    const reed = (p) => Math.sin(TAU * p) + 0.5 * Math.sin(TAU * p * 2) + 0.28 * Math.sin(TAU * p * 3);
    const g = 0.45 + 0.55 * force();
    return body.run((reed(a) + 0.6 * reed(b)) * g).bp + hiss.run(rnd() * 2 - 1).bp * 0.9;
  }));
}

/** Grama e brita: ronco grave com pedrinhas batendo no assoalho. */
function dirt() {
  const rnd = dice(43), low = new Filter(210, 0.8), lump = wander(rnd, 17), stone = new Filter(2300, 2.5);
  let hit = 0;
  return level(seamless(2.4, () => {
    if (rnd() < 60 / SR) hit = 0.5 + rnd();
    hit *= 0.996;
    return low.run(rnd() * 2 - 1).lp * (0.5 + 1.4 * lump()) * 3 + stone.run((rnd() * 2 - 1) * hit).bp * 1.1;
  }));
}

/** Lataria raspando no muro. */
function scrape() {
  const rnd = dice(47), ring = [[1180, 14, 1], [1930, 18, 0.8], [3120, 20, 0.6], [4650, 16, 0.4]].map(([f, q, g]) => [new Filter(f, q), g]);
  const rough = wander(rnd, 55), low = new Filter(300, 0.9);
  return level(seamless(1.6, () => {
    const n = (rnd() * 2 - 1) * (0.2 + rough() ** 2 * 1.6);
    let v = low.run(n).lp * 1.4;
    for (const [f, g] of ring) v += f.run(n).bp * g * 1.6;
    return v;
  }));
}

/** Batida: pancada grave, amassado e — só entre karts — lataria tinindo. */
function crash(metal, seed) {
  const rnd = dice(seed), crunch = new Filter(metal ? 1500 : 760, 0.7);
  const bars = [310, 523, 847, 1290, 1980, 2870].map((f) => [f * (0.94 + 0.12 * rnd()), 5 + 9 * rnd(), 0.3 + 0.7 * rnd()]);
  let ph = 0, chunk = 1;
  return peak(tail(make(metal ? 0.75 : 0.6, (t) => {
    ph += (52 + 110 * Math.exp(-t * 26)) / SR;
    if (rnd() < 90 / SR) chunk = 0.3 + rnd(); // pedaços cedendo um a um
    let v = Math.sin(TAU * ph) * Math.exp(-t * 11) * 1.3;
    v += crunch.run((rnd() * 2 - 1) * chunk).lp * Math.exp(-t * (metal ? 15 : 10)) * 6;
    if (metal) for (const [f, d, g] of bars) v += Math.sin(TAU * f * t) * Math.exp(-t * d) * g * 0.34;
    return Math.tanh(v * 1.2);
  }), 0.05));
}

/** Alívio do turbo ao soltar: sopro que desce e engasga. */
function blowoff() {
  const rnd = dice(53), f = new Filter(3000, 1.3);
  return peak(tail(make(0.42, (t) => {
    f.set(900 + 2600 * Math.exp(-t * 7));
    return f.run(rnd() * 2 - 1).bp * Math.min(1, t * 120) * Math.exp(-t * 7) * (0.62 + 0.38 * Math.sin(TAU * 27 * t));
  })), 0.8);
}

/** Folha de papel cruzando a tela. */
function paper(seed, seconds) {
  const rnd = dice(seed), f = new Filter(1800, 0.7), crisp = wander(rnd, 70);
  return peak(tail(make(seconds, (t) => {
    const x = t / seconds;
    f.set(900 + 3600 * Math.sin(Math.PI * x));
    return f.run(rnd() * 2 - 1).bp * Math.sin(Math.PI * Math.sqrt(x)) ** 1.6 * (0.45 + 0.8 * crisp());
  })), 0.7);
}

function spray() {
  const rnd = dice(61), f = new Filter(5200, 0.8);
  return peak(tail(make(0.3, (t) => f.run(rnd() * 2 - 1).bp * Math.min(1, t * 60) * Math.exp(-Math.max(0, t - 0.12) * 22)), 0.03), 0.7);
}

/* ------------------------------------------------------------------ */
/* Arquibancada                                                        */
/* ------------------------------------------------------------------ */

/** Burburinho: muita gente falando ao mesmo tempo, sem nenhuma palavra. */
function murmur(seed) {
  const rnd = dice(seed);
  const bands = [[330, 1.6, 1], [560, 2, 1], [880, 2, 0.8], [1350, 2.2, 0.5], [2300, 2, 0.22]]
    .map(([f, q, g]) => ({ f: new Filter(f, q), g, talk: wander(rnd, 3.5 + 3 * rnd()) }));
  return level(seamless(4, () => {
    const n = rnd() * 2 - 1;
    let v = 0;
    for (const b of bands) v += b.f.run(n).bp * b.g * (0.25 + b.talk());
    return v;
  }, 0.4), 0.18);
}

/** Vibração: dezenas de gargantas em "êêê", cada uma no seu tom, e assobios. */
function cheer(seed) {
  const rnd = dice(seed);
  const people = Array.from({ length: 18 }, () => ({ p: rnd(), f: 165 * 2 ** (rnd() * 1.5), bend: wander(rnd, 2 + 3 * rnd()), g: 0.4 + 0.6 * rnd() }));
  const mouth = [[560, 5, 1], [1750, 6, 0.75], [2600, 6, 0.4]].map(([f, q, g]) => [new Filter(f, q), g]);
  const air = new Filter(1300, 0.7), swell = wander(rnd, 5);
  let whistle = 0, wp = 0, wf = 0;
  return level(seamless(3, () => {
    let v = 0;
    for (const o of people) {
      o.p += o.f * (0.94 + 0.12 * o.bend()) / SR;
      if (o.p > 1) o.p -= 1;
      v += (o.p * 2 - 1) * o.g;
    }
    let s = 0;
    for (const [f, g] of mouth) s += f.run(v * 0.1).bp * g;
    if (rnd() < 1.6 / SR) { whistle = 1; wf = 1900 + 900 * rnd(); }
    whistle *= 0.99992;
    wf += 0.012;
    wp += wf / SR;
    return s + air.run(rnd() * 2 - 1).bp * (0.35 + 0.5 * swell()) + Math.sin(TAU * wp) * whistle * 0.05;
  }, 0.4), 0.2);
}

function applause(seed) {
  const rnd = dice(seed), n = SR * 3, out = new Float32Array(n);
  for (let c = 0; c < 330; c++) {
    const at = Math.floor(rnd() * n), f = new Filter(800 + 1300 * rnd(), 1.6), g = 0.3 + 0.7 * rnd();
    for (let i = 0; i < 900; i++) out[(at + i) % n] += f.run((rnd() * 2 - 1) * Math.exp(-i / 150)).bp * g;
  }
  return level(out, 0.16);
}

/** Corneta de torcida: palheta estridente em duas notas próximas. */
function horn() {
  const f = new Filter(1500, 0.8);
  let a = 0, b = 0;
  return peak(tail(make(0.85, (t) => {
    const bend = 1 - 0.05 * Math.exp(-t * 30) - 0.04 * Math.max(0, t - 0.7) / 0.15;
    a += 415 * bend / SR; b += 494 * bend / SR;
    const saw = (p) => (p % 1) * 2 - 1;
    return f.run(Math.tanh(2 * (saw(a) + saw(b)))).lp * Math.min(1, t * 60) * Math.min(1, (0.85 - t) * 14);
  })), 0.7);
}

/** Eco das arquibancadas, usado como resposta ao impulso. */
function hall(seed) {
  const rnd = dice(seed), f = new Filter(5000, 0.6);
  const x = make(1.5, (t) => {
    if ((t * 200 | 0) !== ((t - 1 / SR) * 200 | 0)) f.set(700 + 4500 * Math.exp(-t * 4));
    return f.run(rnd() * 2 - 1).lp * Math.exp(-t * 4.6) * Math.min(1, t * 90);
  });
  for (let i = 0; i < 7; i++) x[Math.round((0.017 + 0.021 * i + 0.012 * rnd()) * SR)] += (rnd() < 0.5 ? -1 : 1) * 0.8 * 0.75 ** i;
  let e = 0;
  for (const v of x) e += v * v;
  for (let i = 0; i < x.length; i++) x[i] /= Math.sqrt(e); // energia 1: o volume fica por conta do envio
  return tail(x, 0.1);
}

/* ------------------------------------------------------------------ */
/* Percussão                                                           */
/* ------------------------------------------------------------------ */

const drum = (seconds, { f, drop, decay, slap = 0, tone = 0.35, seed = 1 }) => {
  const rnd = dice(seed), skin = new Filter(1900, 0.9);
  let p = 0;
  return peak(tail(make(seconds, (t) => {
    p += (f + drop * Math.exp(-t * 34)) / SR;
    const body = Math.sin(TAU * p) + tone * Math.sin(TAU * p * 2) * Math.exp(-t * 9);
    return Math.tanh(1.5 * body * Math.exp(-t * decay)) + skin.run(rnd() * 2 - 1).bp * Math.exp(-t * 120) * slap;
  }), 0.04));
};

/** Metal pequeno: soma de parciais que não são múltiplos exatos. */
const bell = (seconds, f, partials, decay) => peak(tail(make(seconds, (t) => partials
  .reduce((v, [m, g], i) => v + Math.sin(TAU * f * m * t) * g * Math.exp(-t * decay * (1 + i * 0.6)), 0) * Math.min(1, t * 900))), 0.8);

const shaken = (seconds, seed, freq, rise, decay) => {
  const rnd = dice(seed), f = new Filter(freq, 0.9);
  return peak(tail(make(seconds, (t) => f.run(rnd() * 2 - 1).hp * Math.min(1, t / rise) * Math.exp(-Math.max(0, t - rise) * decay)), 0.01), 0.7);
};

/** Platinela do pandeiro, com ou sem a pele. */
const jingle = (seconds, seed, decay, skin) => {
  const rnd = dice(seed), f = new Filter(6800, 2.2);
  let p = 0;
  return peak(tail(make(seconds, (t) => {
    p += (skin * (1 + 0.5 * Math.exp(-t * 50))) / SR;
    return f.run(rnd() * 2 - 1).bp * Math.exp(-t * decay) * (1 + 0.4 * Math.sin(TAU * 61 * t)) + (skin ? Math.sin(TAU * p) * Math.exp(-t * 24) * 0.8 : 0);
  })), 0.8);
};

/** Apito de samba: bolinha tremendo dentro de um tom muito agudo. */
const whistle = (seconds) => {
  const rnd = dice(71), breath = new Filter(2500, 2);
  let a = 0;
  return peak(tail(make(seconds, (t) => {
    const roll = 0.5 + 0.5 * Math.sin(TAU * 41 * t);
    a += (2280 + 170 * roll) / SR;
    const env = Math.min(1, t * 70) * Math.min(1, (seconds - t) * 40);
    return (Math.sin(TAU * a) * (0.45 + 0.55 * roll) + 0.25 * Math.sin(TAU * a * 2) + breath.run(rnd() * 2 - 1).bp * 0.4) * env;
  })), 0.75);
};

/* ------------------------------------------------------------------ */
/* Instrumentos afinados (cada um "gravado" em poucas notas)             */
/* ------------------------------------------------------------------ */

export const hz = (midi) => 440 * 2 ** ((midi - 69) / 12);

/** Corda de náilon dedilhada (Karplus–Strong). */
function pluck(midi) {
  const rnd = dice(midi), soft = new Filter(2600, 0.6), wood = new Filter(210, 1.4);
  const len = SR / hz(midi) - 0.5, n = Math.floor(len), frac = len - n;
  const string = make(n / SR, () => soft.run(rnd() * 2 - 1).lp);
  const ring = new Float32Array(n + 2);
  ring.set(string.subarray(0, n));
  let w = n, prev = 0;
  const size = ring.length, damp = 0.9965 - 0.00002 * hz(midi);
  return peak(tail(make(1.5, (t, i) => {
    if (i < n) return string[i] ?? 0;
    const a = ring[(w - n + size) % size], b = ring[(w - n - 1 + size) % size];
    const s = a * (1 - frac) + b * frac;
    const v = (s + prev) * 0.5 * damp;
    prev = s;
    ring[w % size] = v;
    w = (w + 1) % size;
    return v + wood.run(v).bp * 0.5;
  }), 0.2));
}

const marimba = (midi) => {
  const f = hz(midi);
  return peak(tail(make(0.9, (t) => (Math.sin(TAU * f * t) * Math.exp(-t * 6.5) + 0.32 * Math.sin(TAU * f * 3.93 * t) * Math.exp(-t * 20)
    + 0.12 * Math.sin(TAU * f * 9.2 * t) * Math.exp(-t * 60)) * Math.min(1, t * 700)), 0.05));
};

const bass = (midi) => {
  const f = hz(midi);
  return peak(tail(make(1.1, (t) => {
    let v = 0;
    for (let h = 1; h <= 6; h++) v += Math.sin(TAU * f * h * t) / h ** 1.1 * Math.exp(-t * (2.2 + h * 1.7));
    return Math.tanh(v * 1.3) * Math.min(1, t * 260);
  }), 0.08));
};

/**
 * Nota sustentada de um segundo que emenda sozinha: as frequências são
 * arredondadas para hertz inteiros, e audio.js corrige a afinação ao tocar.
 */
function sustained(midi, harmonics, { beat = 0, air = 0, vibrato = 0 } = {}) {
  const f = Math.round(hz(midi)), rnd = dice(midi), breath = new Filter(f * 2, 1.5);
  return level(seamless(1, (t) => {
    let v = 0;
    const wob = vibrato * Math.sin(TAU * 5 * t);
    harmonics.forEach((g, i) => {
      const h = i + 1;
      v += g * Math.sin(TAU * (f - beat) * h * t + wob * h);
      if (beat) v += g * Math.sin(TAU * (f + beat) * h * t + i); // duas palhetas quase iguais
    });
    return v + (air ? breath.run(rnd() * 2 - 1).bp * air : 0);
  }, 0.05, true), 0.24);
}
const reeds = Array.from({ length: 12 }, (_, i) => (i % 2 ? 0.8 : 1) / (i + 1) ** 0.95);
const brass = Array.from({ length: 14 }, (_, i) => 1 / (i + 1) ** 0.75);

/** Instrumento → notas gravadas; as outras saem da mais próxima. */
export const SAMPLED = { violao: [45, 52, 59, 66], marimba: [62, 74, 86], baixo: [33, 40], sanfona: [55, 64, 73], pifano: [74, 81], metais: [60, 69, 78] };
export const SUSTAINED = new Set(['sanfona', 'pifano', 'metais']);

/* ------------------------------------------------------------------ */
/* Bichos: garganta (serra áspera) ou assobio passando por uma boca       */
/* ------------------------------------------------------------------ */

/**
 * Um grito. `pitch`, `loud` e as bocas `f1`/`f2` são curvas [instante, valor];
 * `rough` = [profundidade, tremores por segundo]; `air` é o sopro misturado.
 */
function throat(seconds, { pitch, loud, f1, f2, q = 5, rough = [0, 1], air = 0.1, pure = 0, seed = 1, drive = 1.6 }) {
  const rnd = dice(seed), a = new Filter(500, q), b = new Filter(1500, q), jitter = wander(rnd, 60);
  let p = 0, r = 0;
  return tail(make(seconds, (t, i) => {
    const f = curve(pitch, t) * (1 + 0.03 * (jitter() - 0.5));
    p += f / SR;
    r += rough[1] * (0.8 + 0.4 * jitter()) / SR;
    if (i % 16 === 0) { a.set(curve(f1, t)); b.set(curve(f2, t)); }
    const x = p % 1;
    const reed = pure ? Math.sin(TAU * p) * pure + (1 - pure) * (x * 2 - 1) : (x * 2 - 1);
    const src = reed * (1 - air) + (rnd() * 2 - 1) * air;
    const shake = 1 - rough[0] * (0.5 + 0.5 * Math.sin(TAU * r));
    return Math.tanh((a.run(src).bp * 1.3 + b.run(src).bp * 0.8 + src * 0.12) * shake * drive) * curve(loud, t);
  }), 0.03);
}

/** Cola gritos na linha do tempo: [[instante, som, volume]…]. */
function phrase(seconds, parts) {
  const out = new Float32Array(Math.round(seconds * SR));
  for (const [at, x, g = 1] of parts) {
    const o = Math.round(at * SR);
    for (let i = 0; i < x.length && o + i < out.length; i++) out[o + i] += x[i] * g;
  }
  return level(tail(out), 0.2);
}

const swell = (len, up = 0.08) => [[0, 0], [up, 1], [len * 0.6, 0.8], [len, 0]];

export const VOICES = {
  // esturro: rosnados curtos como serra em madeira
  'Onça': () => phrase(1.15, [0, 0.36, 0.7].map((at, i) => [at, throat(0.42, {
    pitch: [[0, 92], [0.12, 118], [0.42, 70]], loud: swell(0.42, 0.06), f1: [[0, 420], [0.15, 760], [0.42, 380]], f2: [[0, 1100], [0.42, 900]],
    q: 2.6, rough: [0.7, 27], air: 0.34, seed: 11 + i, drive: 3,
  }), [0.8, 1, 0.7][i]])),
  // miado que termina reclamando
  'Jaguatirica': () => phrase(0.8, [[0, throat(0.78, {
    pitch: [[0, 430], [0.22, 760], [0.45, 640], [0.78, 330]], loud: swell(0.78, 0.1), f1: [[0, 380], [0.3, 980], [0.78, 420]], f2: [[0, 2500], [0.3, 1700], [0.78, 900]],
    q: 5, rough: [0.25, 34], air: 0.12, pure: 0.35, seed: 12,
  })]]),
  // uh-uh-ah-ah
  'Macaco': () => phrase(1.02, [[0, 330, 380], [0.2, 370, 400], [0.42, 560, 900], [0.6, 640, 980], [0.78, 720, 1050]].map(([at, f, m], i) => [at, throat(0.17, {
    pitch: [[0, f * 0.8], [0.06, f * 1.15], [0.17, f * 0.75]], loud: swell(0.17, 0.03), f1: [[0, m], [0.17, m * 0.85]], f2: [[0, m * 2.1], [0.17, m * 1.7]],
    q: 4, rough: [0.2, 45], air: 0.16, pure: 0.3, seed: 20 + i,
  })])),
  // guinchos rápidos do bando
  'Quati': () => phrase(0.72, [0, 0.13, 0.24, 0.42, 0.53].map((at, i) => [at, throat(0.11, {
    pitch: [[0, 1500 + 160 * i], [0.05, 2350 + 120 * i], [0.11, 1700]], loud: swell(0.11, 0.02), f1: [[0, 1900], [0.11, 2200]], f2: [[0, 3600], [0.11, 3200]],
    q: 3, rough: [0.3, 70], air: 0.12, pure: 0.6, seed: 30 + i,
  }), 0.7 + 0.1 * (i % 3)])),
  // coaxar seco e repetido
  'Tucano': () => phrase(0.95, [0, 0.33, 0.62].map((at, i) => [at, throat(0.27, {
    pitch: [[0, 390], [0.08, 520], [0.27, 440]], loud: swell(0.27, 0.03), f1: [[0, 900], [0.27, 1100]], f2: [[0, 2200], [0.27, 1900]],
    q: 4, rough: [0.92, 24], air: 0.14, seed: 40 + i,
  })])),
  // grito rasgado, dois tempos
  'Arara': () => phrase(1.05, [[0, 0.4, 1], [0.46, 0.56, 0.9]].map(([at, len, g], i) => [at, throat(len, {
    pitch: [[0, 620], [0.06, 930], [len, 560]], loud: swell(len, 0.03), f1: [[0, 1300], [len, 1000]], f2: [[0, 2700], [len, 2300]],
    q: 2.2, rough: [0.6, 68], air: 0.3, seed: 50 + i, drive: 3,
  }), g])),
  // assobiozinhos educados
  'Capivara': () => phrase(0.92, [0, 0.22, 0.5].map((at, i) => [at, throat(i === 2 ? 0.36 : 0.16, {
    pitch: [[0, 1050], [0.1, 1560 + 130 * i], [0.36, 1900]], loud: swell(i === 2 ? 0.36 : 0.16, 0.03), f1: [[0, 1300], [0.3, 1700]], f2: [[0, 2600], [0.3, 3000]],
    q: 2, rough: [0.15, 24], air: 0.06, pure: 0.92, seed: 60 + i,
  })])),
  // fungadas e um resmungo
  'Tatu': () => phrase(0.92, [
    ...[0, 0.13, 0.26].map((at, i) => [at, throat(0.1, { pitch: [[0, 140], [0.1, 180]], loud: swell(0.1, 0.02), f1: [[0, 1100], [0.1, 1700]], f2: [[0, 2900], [0.1, 3400]], q: 2, air: 0.92, seed: 70 + i }), 0.8]),
    [0.44, throat(0.42, { pitch: [[0, 150], [0.1, 190], [0.42, 118]], loud: swell(0.42, 0.05), f1: [[0, 420], [0.42, 330]], f2: [[0, 1000], [0.42, 800]], q: 3, rough: [0.55, 31], air: 0.2, seed: 74, drive: 2.5 })],
  ]),
  // ronco grave e o estalo da mandíbula
  'Jacaré': () => phrase(1.2, [
    [0, throat(0.95, { pitch: [[0, 62], [0.3, 78], [0.95, 55]], loud: swell(0.95, 0.15), f1: [[0, 260], [0.4, 420], [0.95, 240]], f2: [[0, 820], [0.95, 640]], q: 2.4, rough: [0.75, 17], air: 0.22, seed: 80, drive: 4 })],
    [1.0, pop(83), 1], [1.03, pop(84), 0.7],
  ]),
  // latido-uivo rouco
  'Lobo-guará': () => phrase(1.15, [[0, 0.24, 0.8], [0.34, 0.8, 1]].map(([at, len, g], i) => [at, throat(len, {
    pitch: [[0, 210], [len * 0.25, 345], [len, 225]], loud: swell(len, 0.05), f1: [[0, 420], [len * 0.35, 860], [len, 430]], f2: [[0, 900], [len * 0.35, 1350], [len, 800]],
    q: 4, rough: [0.35, 38], air: 0.2, seed: 90 + i, drive: 2.4,
  }), g])),
  // a língua: vai e volta depressa
  'Tamanduá': () => phrase(0.86, [[0, 0.4, 1], [0.46, 0.34, 0.85]].map(([at, len, g], i) => [at, throat(len, {
    pitch: [[0, 260], [len * 0.7, 720], [len, 330]], loud: swell(len, 0.04), f1: [[0, 500], [len * 0.7, 1700], [len, 700]], f2: [[0, 1500], [len * 0.7, 3200], [len, 1800]],
    q: 5, rough: [0.95, 21], air: 0.4, pure: 0.6, seed: 100 + i,
  }), g])),
  // bocejo
  'Preguiça': () => phrase(1.5, [[0, throat(1.48, {
    pitch: [[0, 360], [0.45, 620], [0.8, 560], [1.48, 210]], loud: [[0, 0], [0.3, 0.9], [0.8, 1], [1.48, 0]], f1: [[0, 420], [0.5, 1000], [1.48, 400]], f2: [[0, 1200], [0.5, 1700], [1.48, 800]],
    q: 4.5, rough: [0.12, 6], air: 0.18, pure: 0.55, seed: 110,
  })]]),
};

/* ------------------------------------------------------------------ */
/* Catálogo                                                            */
/* ------------------------------------------------------------------ */

const RECIPES = {
  pop1: () => [pop(3)], pop2: () => [pop(5)], pop3: () => [pop(9)],
  squeal: () => [squeal()], dirt: () => [dirt()], scrape: () => [scrape()],
  wind: () => [noiseLoop(2.5, 31, 520, 0.4)], rumble: () => [noiseLoop(2.2, 33, 150, 0.8, 'lp')], jet: () => [noiseLoop(1.8, 35, 1900, 1.4)],
  crashWall: () => [crash(false, 13)], crashKart: () => [crash(true, 17)],
  blowoff: () => [blowoff()], paper: () => [paper(57, 0.42)], sweep: () => [paper(59, 0.75)], spray: () => [spray()],
  murmur: () => [murmur(81), murmur(82)], cheer: () => [cheer(85), cheer(86)], applause: () => [applause(87), applause(88)],
  horn: () => [horn()], hall: () => [hall(91), hall(92)],

  surdo: () => [drum(0.75, { f: 64, drop: 60, decay: 5.5, slap: 1.6, tone: 0.8 })],
  surdoAlto: () => [drum(0.5, { f: 92, drop: 60, decay: 8, slap: 1.4, tone: 0.7, seed: 2 })],
  bacalhau: () => [drum(0.16, { f: 330, drop: 160, decay: 42, slap: 1.6, seed: 3 })],
  tamborim: () => [drum(0.12, { f: 640, drop: 190, decay: 46, slap: 1.1, tone: 0.6, seed: 4 })],
  pandeiro: () => [jingle(0.3, 5, 17, 185)], platinela: () => [jingle(0.12, 6, 42, 0)],
  ganza: () => [shaken(0.1, 7, 5200, 0.03, 60)],
  trianguloAberto: () => [bell(0.6, 4080, [[1, 1], [1.31, 0.7], [1.93, 0.5], [2.4, 0.3]], 7)],
  triangulo: () => [bell(0.09, 4080, [[1, 1], [1.31, 0.7], [1.93, 0.5], [2.4, 0.3]], 48)],
  agogoAlto: () => [bell(0.45, 932, [[1, 1], [2.43, 0.5], [3.87, 0.35], [5.2, 0.2]], 13)],
  agogoBaixo: () => [bell(0.5, 698, [[1, 1], [2.43, 0.5], [3.87, 0.35], [5.2, 0.2]], 11)],
  sino: () => [bell(1.6, 1175, [[1, 1], [2.01, 0.55], [2.76, 0.5], [4.1, 0.3], [5.4, 0.2]], 2.6)],
  apito: () => [whistle(0.2)], apitao: () => [whistle(0.75)],
};
ENGINE_LAYERS.forEach((f) => {
  RECIPES[`motor${f}`] = () => [engineLoop(f, true)];
  RECIPES[`freio${f}`] = () => [engineLoop(f, false)];
});
const BUILD = {
  violao: pluck, marimba, baixo: bass,
  sanfona: (m) => sustained(m, reeds, { beat: 2 }),
  pifano: (m) => sustained(m, [1, 0.32, 0.14, 0.05], { air: 0.35, vibrato: 0.35 }),
  metais: (m) => sustained(m, brass, { beat: 1, vibrato: 0.12 }),
};
for (const [name, notes] of Object.entries(SAMPLED)) for (const m of notes) RECIPES[`${name}${m}`] = () => [BUILD[name](m)];
for (const [name, fn] of Object.entries(VOICES)) RECIPES[`bicho:${name}`] = () => [fn()];

export const SOUNDS = Object.keys(RECIPES);
const made = new Map();

/** Canais de um som do catálogo; o cálculo acontece uma vez só. */
export function render(name) {
  if (!made.has(name)) made.set(name, RECIPES[name]());
  return made.get(name);
}

/** Quanto acelerar a gravação `base` de um instrumento para soar `midi`. */
export function noteRate(name, base, midi) {
  const f = hz(base);
  return hz(midi) / (SUSTAINED.has(name) ? Math.round(f) : f);
}
