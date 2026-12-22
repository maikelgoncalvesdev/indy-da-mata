import * as THREE from 'three';
import { TRACK, PERIMETER, buildTrackMeshes, sample, project, pitBounds, signedMeters } from './track.js';
import { Car, CAR_SPEC, updateDraft, collideCars } from './car.js';
import { WheelField } from './kart.js';
import { AIDriver, DIFFICULTIES } from './ai.js';
import { Input } from './input.js';
import { buildScenery, SUN_DIR } from './scenery.js';
import { HUD, formatTime } from './hud.js';
import { GameAudio } from './audio.js';
import { Effects } from './effects.js';
import { renderPortraits } from './portraits.js';
import { createPostFX } from './postfx.js';
import { createStage } from './stage.js';

const LAP_OPTIONS = [3, 5, 10];
let LAPS = LAP_OPTIONS[0];
let difficulty = DIFFICULTIES[1];

/* ---- preferências e recordes ---- */
const store = {
  get(key, fallback = null) {
    try { return JSON.parse(localStorage.getItem('indy.' + key)) ?? fallback; } catch { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem('indy.' + key, JSON.stringify(value)); } catch { /* modo anônimo */ }
  },
};

/* ------------------------------------------------------------------ */
/* Renderer / cena                                                     */
/* ------------------------------------------------------------------ */
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
document.getElementById('app').appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.4, 3500);

const ANISO = renderer.capabilities.getMaxAnisotropy();
const scenery = buildScenery(scene, ANISO);

// o próprio céu ilumina os materiais: sem isto, tudo que é metálico (a pintura
// dos karts, os cromados, o vidro da torre) reflete preto
const pmrem = new THREE.PMREMGenerator(renderer);
const envMap = pmrem.fromEquirectangular(scenery.sky).texture;
scene.environment = envMap;
pmrem.dispose();

scene.add(buildTrackMeshes(ANISO));

/* ---- luz de fim de tarde: quente, com sombras longas ---- */
// A hemisférica é o que enche as sombras: com ela fraca, tudo que não pega sol
// direto vira silhueta. As intensidades finais são definidas em applyQuality(),
// que compensa quando o céu não está iluminando.
const hemi = new THREE.HemisphereLight(0xa9c6e8, 0x7d6647, 0.55);
scene.add(hemi);

const sun = new THREE.DirectionalLight(0xffd8a8, 2.9);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
const SH = 62; // o foco fica 35 m à frente do kart: cobre ~95 m de pista
sun.shadow.camera.left = -SH;
sun.shadow.camera.right = SH;
sun.shadow.camera.top = SH;
sun.shadow.camera.bottom = -SH;
sun.shadow.camera.near = 90;
sun.shadow.camera.far = 430;
sun.shadow.bias = -0.00015;
scene.add(sun, sun.target);

/**
 * O sol acompanha o jogador: sombras nítidas sem um shadow map gigante. O
 * centro anda de texel em texel, senão as bordas das sombras fervilham.
 */
const _light = new THREE.Matrix4().lookAt(SUN_DIR, new THREE.Vector3(), new THREE.Vector3(0, 1, 0));
const _lightInv = _light.clone().invert();
const _focus = new THREE.Vector3();
function updateSun(x, z) {
  const texel = (SH * 2) / sun.shadow.mapSize.x;
  _focus.set(x, 0, z).applyMatrix4(_lightInv);
  _focus.x = Math.round(_focus.x / texel) * texel;
  _focus.y = Math.round(_focus.y / texel) * texel;
  _focus.applyMatrix4(_light);
  sun.target.position.copy(_focus);
  sun.position.copy(_focus).addScaledVector(SUN_DIR, 260);
  sun.target.updateMatrixWorld();
}

/* ------------------------------------------------------------------ */
/* Pilotos                                                             */
/* ------------------------------------------------------------------ */
// Cada piloto é um animal da fauna brasileira; `kind` define a anatomia e a
// cauda, `shape` uma variação dela e `color` a pelagem. `paint` e `suit` são as
// cores da equipe: carenagem e luvas numa, macacão e faixas na outra.
const ANIMALS = [
  { num: 10, name: 'Onça',       color: 0xd9962f, kind: 'felino',    paint: 0xf2b705, suit: 0x15181d },
  { num: 7, name: 'Jaguatirica', color: 0xc98a45, kind: 'felino',    paint: 0xe2571e, suit: 0xfff3dc, shape: 'jaguatirica' },
  { num: 23, name: 'Macaco',     color: 0x8a5a30, kind: 'macaco',    paint: 0xd62839, suit: 0xffd23f },
  { num: 4, name: 'Quati',       color: 0x8a5c3a, kind: 'quati',     paint: 0x7b3fa0, suit: 0xf0e6d2 },
  { num: 88, name: 'Tucano',     color: 0x17171f, kind: 'tucano',    paint: 0x1b1d24, suit: 0xff8a00 },
  { num: 12, name: 'Arara',      color: 0x1f6fe0, kind: 'arara',     paint: 0x1565d8, suit: 0xffd23f },
  { num: 3, name: 'Capivara',    color: 0x96623a, kind: 'capivara',  paint: 0x1fa37a, suit: 0xf4efe2 },
  { num: 14, name: 'Tatu',       color: 0xa99578, kind: 'tatu',      paint: 0x8d99a6, suit: 0xd62839 },
  { num: 27, name: 'Jacaré',     color: 0x4a8c3f, kind: 'reptil',    paint: 0x5fb233, suit: 0x12351f },
  { num: 20, name: 'Lobo-guará', color: 0xc8592a, kind: 'canideo',   paint: 0x8c1c13, suit: 0xf4efe2 },
  { num: 55, name: 'Tamanduá',   color: 0x6a666c, kind: 'tamandua',  paint: 0xf4f4f4, suit: 0x1565d8 },
  { num: 99, name: 'Preguiça',   color: 0x9c8a68, kind: 'preguica',  paint: 0xf48fb1, suit: 0x5a3d2b },
];

// Cores de kart que o jogador pode escolher: as das doze equipes.
const PAINTS = [
  { paint: 0xf2b705, name: 'amarelo' }, { paint: 0xe2571e, name: 'laranja' }, { paint: 0xd62839, name: 'vermelho' },
  { paint: 0x8c1c13, name: 'vinho' }, { paint: 0xf48fb1, name: 'rosa' }, { paint: 0x7b3fa0, name: 'roxo' },
  { paint: 0x1565d8, name: 'azul' }, { paint: 0x1fa37a, name: 'verde' }, { paint: 0x5fb233, name: 'verde-limão' },
  { paint: 0xf4f4f4, name: 'branco' }, { paint: 0x8d99a6, name: 'cinza' }, { paint: 0x1b1d24, name: 'preto' },
];

/** O mesmo piloto com o kart de outra cor. */
function repaint(animal, paint) {
  if (paint === animal.paint) return animal;
  const rgb = (c) => [c >> 16, (c >> 8) & 255, c & 255];
  const [r, g, b] = rgb(paint), [sr, sg, sb] = rgb(animal.suit);
  // faixas parecidas demais com a carenagem sumiriam: viram grafite ou creme
  const clash = Math.hypot(r - sr, g - sg, b - sb) < 110;
  const suit = !clash ? animal.suit : r * 0.3 + g * 0.6 + b * 0.1 > 140 ? 0x15181d : 0xfff3dc;
  return { ...animal, paint, suit, teamPaint: animal.paint };
}

function shuffled(arr) {
  const pool = [...arr];
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool;
}

// Grid de largada, da pole para trás. A habilidade de cada CPU sai da
// dificuldade e da posição no grid (ver DIFFICULTIES em ai.js).
// Sorteia os animais: o último da lista sorteada é você.
const CPU_COUNT = 9;
const roster = shuffled(ANIMALS).slice(0, CPU_COUNT + 1);
const GRID = roster.map((a, i) => ({
  name: a.name,
  color: a.paint,
  animal: a,
  player: i === CPU_COUNT,
}));

const cars = [];
const drivers = [];
for (const d of GRID) {
  const car = new Car({ color: d.color, name: d.name, animal: d.animal, isPlayer: !!d.player });
  scene.add(car.mesh);
  cars.push(car);
  if (!d.player) drivers.push(new AIDriver(car, drivers.length, CPU_COUNT));
}
const wheels = new WheelField(scene, cars);
const player = cars.find((c) => c.isPlayer);
// depois da bandeirada o seu kart segue sozinho na volta de desaceleração
const autopilot = new AIDriver(player);

/** Largada em fila dupla: coluna de dentro na frente, como no oval de verdade. */
function gridSlot(i) {
  const row = Math.floor(i / 2), col = i % 2;
  const back = 12 + row * 12 + col * 5; // metros atrás da linha de largada
  return { u: -back / PERIMETER, lateral: col === 0 ? 5.5 : -5.5 };
}

/** Marcação branca (caixa) no asfalto para cada posição de largada. */
function gridBoxTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  g.strokeStyle = '#f2f2f2';
  g.lineWidth = 5;
  g.strokeRect(5, 5, 54, 54);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function gridBoxMesh(u, lateral, texture) {
  const boxLen = 5, boxWidth = 3.6;
  const du = (boxLen / 2) / PERIMETER;
  const a = sample(u - du, lateral - boxWidth / 2, {});
  const b = sample(u - du, lateral + boxWidth / 2, {});
  const c = sample(u + du, lateral - boxWidth / 2, {});
  const d = sample(u + du, lateral + boxWidth / 2, {});
  const pos = [a.x, 0.025, a.z, b.x, 0.025, b.z, c.x, 0.025, c.z, d.x, 0.025, d.z];
  const uv = [0, 0, 0, 1, 1, 0, 1, 1];
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex([0, 1, 2, 2, 1, 3]);
  geo.computeVertexNormals();
  return new THREE.Mesh(geo, new THREE.MeshStandardMaterial({
    map: texture, transparent: true, roughness: 0.9, side: THREE.DoubleSide,
  }));
}

function buildGridMarks() {
  const g = new THREE.Group();
  const tex = gridBoxTexture();
  for (let i = 0; i < GRID.length; i++) {
    const slot = gridSlot(i);
    g.add(gridBoxMesh(slot.u, slot.lateral, tex));
  }
  return g;
}
scene.add(buildGridMarks());

/* ------------------------------------------------------------------ */
/* Sistemas                                                            */
/* ------------------------------------------------------------------ */
const hud = new HUD();
const audio = new GameAudio({ muted: store.get('muted', false), volume: store.get('volume', {}) });
const input = new Input();
const effects = new Effects(scene, cars);
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

hud.setPortraits(renderPortraits(ANIMALS));

// cartaz do menu e do pódio, encaixado no espaço que o CSS deixar livre
const stage = createStage(renderer, envMap);
stage.attach(document.getElementById('stage-spot'));
const fitStage = () => { if (state === 'menu' || state === 'podium') stage.layout(...hud.stageArea()); };

/* ---- qualidade gráfica ----
 * Os dois passes caros são o bloom (reprocessa a tela inteira várias vezes) e
 * o céu como fonte de luz (`scene.environment` custa samples por pixel em todo
 * material). Sombras ficam ligadas nos três níveis: a luz rasante do fim de
 * tarde é metade do visual e sai barato perto dos outros dois.
 * Dentro de cada nível a resolução se ajusta sozinha à folga da placa.
 */
const QUALITY = ['alto', 'médio', 'rápido'];
let quality = store.get('quality', 1);
if (!QUALITY[quality]) quality = 1;
let autoQuality = store.get('quality') == null; // o jogador ainda não escolheu
let postfx = null;
let resScale = 1;

function applyResolution() {
  const cap = [2, 1.5, 1][quality];
  const pr = Math.min(window.devicePixelRatio, cap) * resScale;
  renderer.setPixelRatio(pr);
  postfx?.setPixelRatio(pr);
  effects.setViewport(window.innerHeight, pr);
}

function applyQuality() {
  const q = QUALITY[quality];
  const useEnv = q !== 'rápido';

  sun.shadow.mapSize.setScalar(q === 'alto' ? 2048 : 1024);
  // folga proporcional ao texel: maior que isso e as peças finas do kart
  // deixam de projetar sombra
  sun.shadow.normalBias = q === 'alto' ? 0.05 : 0.09;
  sun.shadow.map?.dispose();
  sun.shadow.map = null; // força a recriação no tamanho novo

  scene.environment = useEnv ? envMap : null;
  // sem o céu iluminando, a luz ambiente cobre o buraco que ele deixa
  hemi.intensity = useEnv ? 0.55 : 1.35;
  sun.intensity = useEnv ? 2.9 : 3.1;

  applyResolution();
  scene.traverse((o) => { if (o.isMesh && o.material) o.material.needsUpdate = true; });
}
applyQuality();

createPostFX(renderer, scene, camera).then((fx) => { postfx = fx; applyResolution(); });
const useBloom = () => postfx && QUALITY[quality] === 'alto';

/**
 * Se o quadro médio passa de ~20 ms em duas janelas seguidas de corrida, desce
 * um nível (se o jogador não escolheu um) e, no último, a resolução. Só desce:
 * subir de volta faria a imagem oscilar no meio da prova. Quadros isolados
 * muito longos ficam de fora — são compilação de shader, não falta de placa.
 */
const perf = { t: 0, n: 0, bad: 0 };
function watchPerformance(rawDt) {
  if (state !== 'racing' || raceTime < 2) { perf.t = perf.n = perf.bad = 0; return; }
  if (rawDt > 0.12) return;
  perf.t += rawDt;
  perf.n++;
  if (perf.t < 1.5) return;
  const avg = perf.t / perf.n;
  perf.t = perf.n = 0;
  perf.bad = avg > 0.0205 ? perf.bad + 1 : 0;
  if (perf.bad < 2) return;
  perf.bad = 0;
  if (autoQuality && quality < QUALITY.length - 1) {
    quality++;
    applyQuality();
  } else if (resScale > 0.62) {
    resScale = Math.max(0.6, resScale * 0.85);
    applyResolution();
  }
}

/* ------------------------------------------------------------------ */
/* Estado da prova                                                     */
/* ------------------------------------------------------------------ */
const CAM_MODES = [
  { name: 'perseguição', dist: 8.6, height: 3.7, look: 11, cockpit: false },
  { name: 'cabine', dist: 0, height: 0, look: 30, cockpit: true },
  { name: 'afastada', dist: 17, height: 8, look: 12, cockpit: false },
];
let camMode = store.get('camera', 0) % CAM_MODES.length || 0;

// 'menu', 'podium' e 'paused' congelam a simulação; 'countdown', 'racing' e
// 'finish' rodam física.
let state = 'menu';
let pausedFrom = null;
let raceTime = 0;
let countdown = 3.5;
let lightsOn = -1;
let greenUntil = 0;
let finishTimer = 0;

const camPos = new THREE.Vector3();
const camTarget = new THREE.Vector3();
let camHeading = 0;
let camBank = 0;
let shake = 0;

// acompanhamento de eventos para os avisos do HUD
let shownPos = null;      // última posição anunciada
let heldPos = null;       // posição atual e há quanto tempo ela se mantém
let heldFor = 0;
let lastLapCount = 0;
let finalLapAnnounced = false;
let gapRef = null;
let gapPrev = 0;
let gapTrend = 0;
let wrongWay = 0;
let wrongBeep = 0;   // espera até o próximo apito de contramão
let scraping = 0;    // 0..1, lataria encostada no muro
let helpTimer = 0;
let throttleHeld = 0;     // para a largada perfeita

// tempo do jogador em cada ponto da volta, para o delta contra a melhor
const TRACE = 256;
let trace = new Float32Array(TRACE).fill(NaN);
let bestTrace = null;

function placeGrid() {
  cars.forEach((c, i) => {
    const g = gridSlot(i);
    c.reset(g.u, g.lateral);
  });
  drivers.forEach((d) => d.reset());
  autopilot.reset();
  effects.reset();
  shake = 0;
  camHeading = player.heading;
  camBank = 0;
}

/* ---- escolhas do jogador ---- */
const byName = (name) => ANIMALS.find((a) => a.name === name);

/** Piloto na cor de kart que o jogador deixou guardada para ele. */
function dressed(animal) {
  const paint = store.get('cores', {})[animal.name];
  return PAINTS.some((p) => p.paint === paint) ? repaint(animal, paint) : animal;
}

function wear(animal) {
  if (state === 'menu') {
    stage.setPilot(animal);
    hud.setPilot(animal);
  }
  player.setAppearance(animal);
}

function pickPilot(animal) {
  if (animal.name === player.animal.name) return;
  const mine = byName(player.animal.name); // o rival herda o piloto, não a sua pintura
  const rival = cars.find((c) => !c.isPlayer && c.animal.name === animal.name);
  wear(dressed(animal));
  rival?.setAppearance(mine); // troca com quem já estava usando esse animal
  store.set('piloto', animal.name);
  audio.voice(animal.name);
}

function pickPaint(paint) {
  if (paint === player.animal.paint) return;
  const animal = byName(player.animal.name);
  store.set('cores', { ...store.get('cores', {}), [animal.name]: paint });
  wear(repaint(animal, paint));
  audio.cue('paint');
}

function pickLaps(n) {
  LAPS = n;
  store.set('voltas', n);
  audio.cue('tick');
  hud.setRecords(recordsText());
}

function pickDifficulty(id) {
  difficulty = DIFFICULTIES.find((d) => d.id === id) ?? DIFFICULTIES[1];
  drivers.forEach((d) => d.setDifficulty(difficulty));
  store.set('dificuldade', difficulty.id);
  audio.cue('tick');
  hud.setRecords(recordsText());
}

const savedPilot = byName(store.get('piloto'));
if (savedPilot) pickPilot(savedPilot);
if (dressed(byName(player.animal.name)).paint !== player.animal.paint) player.setAppearance(dressed(player.animal));
if (LAP_OPTIONS.includes(store.get('voltas'))) LAPS = store.get('voltas');
difficulty = DIFFICULTIES.find((d) => d.id === store.get('dificuldade')) ?? difficulty;
drivers.forEach((d) => d.setDifficulty(difficulty));

/* ---- recordes: melhor volta geral e melhor prova por tamanho e nível ---- */
const raceKey = () => `${difficulty.id}.${LAPS}`;

function recordsText() {
  const r = store.get('recordes', {});
  if (r.volta == null) return 'Nenhum recorde ainda. A pista é sua.';
  const race = r.provas?.[raceKey()];
  const lap = `Sua volta mais rápida: ${formatTime(r.volta)}.`;
  return race ? `${lap} Melhor resultado nesta prova: ${race.lugar}º, em ${formatTime(race.tempo)}.` : lap;
}

/** Grava o que foi batido nesta prova e devolve o que há para comemorar. */
function saveRecords(place) {
  const r = store.get('recordes', {});
  const news = [];
  if (player.bestLap != null && (r.volta == null || player.bestLap < r.volta)) {
    if (r.volta != null) news.push(`Volta mais rápida da sua vida: ${formatTime(player.bestLap)}.`);
    r.volta = player.bestLap;
  }
  const old = r.provas?.[raceKey()];
  if (!old || place < old.lugar || (place === old.lugar && player.finishTime < old.tempo)) {
    if (old) news.push('É o seu melhor resultado nesta prova.');
    r.provas = { ...r.provas, [raceKey()]: { lugar: place, tempo: player.finishTime } };
  }
  store.set('recordes', r);
  return news;
}

function showMenu() {
  placeGrid();
  state = 'menu';
  pausedFrom = null;
  audio.hush();
  hud.hideCenter();
  scenery.startLights(0);
  scenery.hideFlagman();
  hud.showMenu({
    pitch: 'Dez bichos, uma pista oval e nenhum juízo. Você larga em último.',
    cta: 'Largar',
  });
  hud.buildPicker(ANIMALS, pickPilot);
  hud.buildPaints(PAINTS, pickPaint);
  hud.setPilot(player.animal);
  hud.buildLapsPicker(LAP_OPTIONS, LAPS, pickLaps);
  hud.buildDifficultyPicker(DIFFICULTIES, difficulty.id, pickDifficulty);
  hud.setRecords(recordsText());
  stage.showMenu(player.animal);
  fitStage();
}

function startRace() {
  audio.start();
  audio.hush();
  audio.cue('start');
  placeGrid();
  raceTime = 0;
  countdown = 3.5;
  lightsOn = -1;
  greenUntil = 0;
  finishTimer = 0;
  accumulator = 0;
  shownPos = heldPos = null;
  heldFor = 0;
  wrongWay = wrongBeep = 0;
  scraping = 0;
  throttleHeld = 0;
  helpTimer = 9;
  trace.fill(NaN);
  bestTrace = null;
  lastLapCount = 0;
  finalLapAnnounced = false;
  gapRef = null;
  gapTrend = 0;
  state = 'countdown';
  pausedFrom = null;
  scenery.hideFlagman();
  hud.hideCenter();
  hud.showPause(false);
  hud.setNotice(null);
  hud.showHelp(true);
  hud.hideScreen();
  hud.clearToasts();
}

/** Quem vai dar a bandeirada: de preferência um bicho que não está na prova. */
function pickFlagman() {
  const racing = new Set(cars.map((c) => c.animal.name));
  const outsiders = ANIMALS.filter((a) => !racing.has(a.name));
  const pool = outsiders.length ? outsiders : ANIMALS;
  return pool[Math.floor(Math.random() * pool.length)];
}

function bestLapOverall() {
  let best = null;
  for (const c of cars) if (c.bestLap != null && (best == null || c.bestLap < best)) best = c.bestLap;
  return best;
}

function showPodium() {
  // Quem ainda está na pista termina a prova em simulação acelerada, para a
  // classificação sair com o tempo de todo mundo.
  for (let i = 0; i < 60 * 45 && cars.some((c) => !c.finished); i++) simulate(1 / 60, null, true);

  state = 'podium';
  hud.hideCenter();
  const sorted = order();
  audio.react(1, 4);
  audio.voice(sorted[0].name, 0.9);
  const lead = sorted[0].finishTime;
  const rows = sorted.map((c, i) => ({
    pos: i + 1,
    name: c.name,
    time: c.finishTime == null ? `na volta ${Math.max(1, c.lap + 1)}`
      : i === 0 ? formatTime(c.finishTime) : `+${(c.finishTime - lead).toFixed(2)}`,
    best: c.bestLap != null ? formatTime(c.bestLap) : '',
    me: c.isPlayer,
  }));
  const place = sorted.indexOf(player) + 1;
  const news = saveRecords(place);

  const gap = place > 1 ? `a ${(player.finishTime - lead).toFixed(2).replace('.', ',')} s da ponta` : '';
  const how = place === 1 ? 'E foi você quem trouxe a taça.'
    : place <= 3 ? `Você subiu ao pódio em ${place}º, ${gap}.`
      : `Você chegou em ${place}º, ${gap}.`;
  effects.reset();
  hud.showPodium({
    winner: sorted[0].animal,
    title: `Deu ${sorted[0].name}!`,
    subtitle: [how, ...news].join(' '),
    rows,
    cta: 'Correr de novo',
  });
  stage.showPodium(sorted.slice(0, 3).map((c) => c.animal));
  fitStage();
}

const running = () => state === 'countdown' || state === 'racing' || state === 'finish';

function pause() {
  if (!running()) return;
  pausedFrom = state;
  state = 'paused';
  input.down.clear();
  audio.cue('paper');
  hud.showPause(true);
}

function resume() {
  if (state !== 'paused') return;
  state = pausedFrom;
  pausedFrom = null;
  audio.cue('paper');
  hud.showPause(false);
  document.activeElement?.blur?.(); // senão o Espaço apertaria o botão escondido
}

input.onRestart = () => startRace();
input.onStart = () => {
  if (state === 'menu' || state === 'podium') startRace();
  else if (state === 'paused') resume();
  else pause();
};
input.onEscape = () => {
  if (state === 'paused') hud.closeSheets() || resume(); // com uma folha aberta, Esc só fecha a folha
  else pause();
};
input.onBlur = () => pause();
input.onCamera = () => {
  camMode = (camMode + 1) % CAM_MODES.length;
  store.set('camera', camMode);
  audio.cue('tick');
  hud.toast(`Câmera ${CAM_MODES[camMode].name}`, '', 1200);
};
input.onMute = () => {
  store.set('muted', audio.toggleMute());
  hud.toast(audio.muted ? 'Som desligado' : 'Som ligado', '', 1200);
};
input.onHud = () => document.body.classList.toggle('hide-hud');
input.onQuality = () => {
  quality = (quality + 1) % QUALITY.length;
  autoQuality = false;
  resScale = 1;
  store.set('quality', quality);
  applyQuality();
  hud.toast(`Gráficos no ${QUALITY[quality]}`, '', 1400);
};
// o navegador só libera o som num gesto; `start` depois disso não custa nada
for (const ev of ['click', 'keydown']) addEventListener(ev, () => audio.start(), { capture: true });
hud.buildVolumes(audio.volume, (kind, value, done) => {
  audio.setVolume(kind, value);
  store.set('volume', audio.volume);
  if (done && kind === 'fx') audio.cue('tick');
});
hud.onStart(() => startRace());
hud.onBack(() => showMenu());
hud.onPauseMenu({ resume, restart: startRace, menu: showMenu });

/* ------------------------------------------------------------------ */
/* Simulação                                                           */
/* ------------------------------------------------------------------ */
const STEP = 1 / 120;   // passo fixo: a física é a mesma a 30, 60 ou 144 quadros
let accumulator = 0;

/**
 * Um passo de física de todos os carros. `ctrl` null = kart do jogador no
 * piloto automático; `silent` pula som e efeitos (simulação acelerada).
 */
function simulate(dt, ctrl, silent = false) {
  raceTime += dt;
  for (const c of cars) c.snapshot();

  const auto = !ctrl || player.finished;
  player.update(dt, auto ? autopilot.update(dt, cars, 0, true) : ctrl, raceTime);
  for (const d of drivers) {
    const c = d.car;
    // quem já cruzou a linha segue circulando devagar (volta de desaceleração).
    // Parar no meio da pista transformava o carro em obstáculo e engavetava o pelotão.
    const gap = player.finished ? 0 : player.progress - c.progress;
    c.update(dt, d.update(dt, cars, gap, c.finished), raceTime);
  }
  updateDraft(cars, dt);
  collideCars(cars, silent ? null : onCrash);

  for (const c of cars) {
    if (!c.finished && c.lap >= LAPS) {
      c.finished = true;
      c.finishTime = c.lapStart; // instante exato da passagem, não o do quadro
    }
    if (silent) c.wallHit = 0;
  }
}

function onCrash(a, b, x, z, force) {
  if (force > 0.12) effects.impact(x, 0.55, z, force * 0.8);
  if (a.isPlayer || b.isPlayer) {
    shake = Math.max(shake, 0.12 + force * 0.6);
    const dx = x - player.x, dz = z - player.z;
    audio.crash(0.2 + force * 0.7, { kart: true, pan: (dz * player.dirX - dx * player.dirZ) / 2 });
    input.rumble(0.25 + force);
  }
}

/** Guarda o tempo da volta por trecho e devolve o delta contra a melhor. */
function lapDelta() {
  if (player.lap < 0 || player.finished) return null;
  const i = Math.min(TRACE - 1, Math.floor(player.u * TRACE));
  const t = raceTime - player.lapStart;
  if (Number.isNaN(trace[i])) trace[i] = t;
  if (!bestTrace || Number.isNaN(bestTrace[i])) return null;
  return trace[i] - bestTrace[i];
}

/* ------------------------------------------------------------------ */
/* Câmera                                                              */
/* ------------------------------------------------------------------ */
const _pose = {};
const _proj = {};
const _wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

function setFov(target, dt) {
  camera.fov += (target - camera.fov) * (dt > 0 ? 1 - Math.exp(-dt * 3.5) : 1);
  camera.updateProjectionMatrix();
}

/** Mantém a câmera de perseguição do lado de dentro dos muros. */
function keepCameraInside(p) {
  project(p.x, p.z, _proj);
  const pit = pitBounds(signedMeters(_proj.u));
  const hi = (pit ? pit[1] : TRACK.wallLat) - 0.6, lo = -TRACK.wallLat + 0.6;
  if (_proj.lateral <= hi && _proj.lateral >= lo) return;
  sample(_proj.u, Math.max(lo, Math.min(hi, _proj.lateral)), _pose);
  p.x = _pose.x; p.z = _pose.z;
}

function updateCamera(dt, back = false) {
  const m = CAM_MODES[camMode];
  const c = player;
  camera.up.set(0, 1, 0);

  if (state === 'countdown') {
    // sobrevoo que termina exatamente atrás do carro, na pose da corrida
    const k = Math.max(0, countdown - 0.5) / 3;
    const e = k * k * (3 - 2 * k);
    const a = c.rh + Math.PI + e * 2.2;
    const d = m.cockpit ? 8.6 : m.dist, h = m.cockpit ? 3.7 : m.height;
    camera.position.set(c.rx + Math.cos(a) * (d + e * 5), h - e * 0.8, c.rz + Math.sin(a) * (d + e * 5));
    keepCameraInside(camera.position);
    const l = m.look * (1 - e);
    camera.lookAt(c.rx + Math.cos(c.rh) * l, 1.3, c.rz + Math.sin(c.rh) * l);
    camHeading = c.rh;
    setFov(62, 0);
    return;
  }

  const ratio = Math.max(0, c.speed) / CAR_SPEC.maxSpeed;
  const cx = Math.cos(c.rh), cz = Math.sin(c.rh);

  if (m.cockpit) {
    const s = back ? -1 : 1;
    camera.position.set(c.rx + cx * 0.35 * s, 1.95, c.rz + cz * 0.35 * s);
    camTarget.set(c.rx + cx * m.look * s, 1.35, c.rz + cz * m.look * s);
    camera.lookAt(camTarget);
  } else {
    // a câmera persegue o ângulo do carro com atraso, mas a distância é fixa:
    // suavizar a posição fazia o carro fugir da tela em alta velocidade
    const slide = Math.atan2(c.side, Math.max(8, c.speed));
    const k = 1 - Math.exp(-dt * 6.5);
    camHeading += _wrap(c.rh + slide * 0.6 - camHeading) * k;
    const a = back ? c.rh + Math.PI : camHeading;
    const dist = m.dist + ratio * 1.2 - (c.boosting ? 0.5 : 0);
    camPos.set(c.rx - Math.cos(a) * dist, m.height + ratio * 0.25, c.rz - Math.sin(a) * dist);
    keepCameraInside(camPos);
    camera.position.copy(camPos);
    const l = back ? -m.look : m.look;
    camera.lookAt(c.rx + cx * l, 1.35, c.rz + cz * l);
  }
  camBank += (c.steer * ratio * (m.cockpit ? 0.045 : 0.022) - camBank) * (1 - Math.exp(-dt * 5));
  if (!calm) camera.rotateZ(-camBank);

  const s = calm ? 0 : shake + (ratio > 0.85 ? (ratio - 0.85) * 0.12 : 0);
  if (s > 0.001) {
    camera.position.x += (Math.random() - 0.5) * s;
    camera.position.y += (Math.random() - 0.5) * s * 0.7;
    camera.position.z += (Math.random() - 0.5) * s;
  }
  setFov((m.cockpit ? 66 : 60) + 16 * ratio * ratio + (c.boosting ? 6 : 0), dt);
}

/* ------------------------------------------------------------------ */
/* HUD                                                                 */
/* ------------------------------------------------------------------ */
function order() {
  return [...cars].sort((a, b) => {
    const fa = a.finishTime ?? Infinity, fb = b.finishTime ?? Infinity;
    if (fa !== fb) return fa < fb ? -1 : 1;
    return b.progress - a.progress;
  });
}

/** Quanto um rival está colado no seu cotovelo, de cada lado (0..1). */
function sideProximity() {
  let left = 0, right = 0;
  const dirX = player.dirX, dirZ = player.dirZ;
  const rx = -dirZ, rz = dirX; // direita do carro
  for (const c of cars) {
    if (c === player) continue;
    const dx = c.x - player.x, dz = c.z - player.z;
    const fwd = dx * dirX + dz * dirZ;
    const side = dx * rx + dz * rz;
    if (Math.abs(fwd) > 5.5 || fwd > 3.2) continue; // quem está à frente já aparece na tela
    const a = Math.max(0, 1 - (Math.abs(side) - 2.0) / 3);
    if (a <= 0) continue;
    if (side > 0) right = Math.max(right, a); else left = Math.max(left, a);
  }
  return { left, right };
}

/** Distância de um carro até o jogador, em segundos ou voltas. */
function gapTo(c) {
  if (c.finishTime != null && player.finishTime != null) {
    const d = c.finishTime - player.finishTime;
    return `${d >= 0 ? '+' : '-'}${Math.abs(d).toFixed(1)}`;
  }
  const m = (player.progress - c.progress) * PERIMETER;
  if (Math.abs(m) > PERIMETER) return `${m > 0 ? '+' : '-'}${Math.floor(Math.abs(m) / PERIMETER)}v`;
  // atrás de você = positivo; o ritmo é o de quem vem atrás dos dois
  const v = Math.max(20, m > 0 ? c.speed : player.speed);
  return `${m >= 0 ? '+' : '-'}${Math.min(99, Math.abs(m) / v).toFixed(1)}`;
}

function updateHud(dt) {
  const sorted = order();
  const idx = sorted.indexOf(player);
  const pos = idx + 1;

  // gap para quem está imediatamente à frente (ou para o 2º, se você lidera)
  const other = idx > 0 ? sorted[idx - 1] : sorted[1];
  const gapM = (player.progress - other.progress) * PERIMETER;
  const ref = Math.max(18, Math.abs(player.speed));
  const gapS = gapM / ref;
  const gapTxt = Math.abs(gapM) > 900
    ? (gapM > 0 ? '+1 volta' : '-1 volta')
    : `${gapM >= 0 ? '+' : '-'}${Math.abs(gapS).toFixed(Math.abs(gapS) < 1 ? 2 : 1)}s`;

  // tendência do gap: crescer é sempre bom (abre vantagem ou encosta no da frente)
  if (other !== gapRef) { gapRef = other; gapPrev = gapM; gapTrend = 0; }
  gapTrend = gapTrend * 0.92 + (gapM - gapPrev) * 0.08;
  gapPrev = gapM;
  const gapClosing = Math.abs(gapTrend) < 0.006 ? null : gapTrend > 0;

  const near = sideProximity();
  const last = player.lapTimes.length ? player.lapTimes[player.lapTimes.length - 1] : null;
  const overall = bestLapOverall();

  hud.update({
    lap: Math.max(1, Math.min(LAPS, player.lap + 1)),
    laps: LAPS,
    pos, total: cars.length,
    time: player.finishTime ?? raceTime,
    last,
    best: player.bestLap,
    lastIsPersonalBest: last != null && last === player.bestLap,
    lastIsOverallBest: last != null && overall != null && last === overall,
    gap: gapTxt,
    gapClosing,
    speedKmh: Math.abs(player.speed) * 3.6,
    speedRatio: Math.max(0, player.speed) / CAR_SPEC.maxSpeed,
    gear: player.speed < -0.5 ? 'R' : Math.abs(player.speed) < 0.5 ? 'N' : String(player.gear),
    rpm: player.rpm,
    turbo: player.turbo,
    boosting: player.boosting,
    draft: player.draft,
    delta: lapDelta(),
    cars,
    player,
    order: sorted,
    gapTo,
    nearLeft: near.left,
    nearRight: near.right,
  }, dt);

  /* ---- avisos ---- */
  if (state === 'racing') {
    // só anuncia posição que se sustenta: lado a lado ela muda a cada instante
    if (pos !== heldPos) { heldPos = pos; heldFor = 0; }
    heldFor += dt;
    if (shownPos == null) shownPos = pos;
    if (pos !== shownPos && heldFor > 0.9) {
      hud.toast(pos < shownPos ? `Subiu para ${pos}º` : `Caiu para ${pos}º`, pos < shownPos ? 'up' : 'down', 1300);
      audio.cue(pos < shownPos ? 'up' : 'down');
      shownPos = pos;
    }

    // contramão
    const t0 = sample(player.u, 0, _pose);
    const against = player.dirX * t0.dx + player.dirZ * t0.dz < -0.3 && player.speed > 2;
    wrongWay = against ? wrongWay + dt : 0;
    hud.setNotice(wrongWay > 0.8 ? 'Contramão!' : null);
    wrongBeep -= dt;
    if (wrongWay > 0.8 && wrongBeep <= 0) { wrongBeep = 1.1; audio.cue('wrong'); }

    if (helpTimer > 0) {
      helpTimer -= dt;
      if (helpTimer <= 0) hud.showHelp(false);
    }

    if (player.lapTimes.length > lastLapCount) {
      lastLapCount = player.lapTimes.length;
      const t = player.lapTimes[lastLapCount - 1];
      if (t === player.bestLap) bestTrace = trace.slice();
      trace.fill(NaN);
      if (overall != null && t === overall) {
        hud.toast(`Melhor volta da prova: ${formatTime(t)}`, 'purple', 2400);
        audio.cue('record');
      } else if (t === player.bestLap) {
        hud.toast(`Sua melhor volta: ${formatTime(t)}`, 'up', 2200);
        audio.cue('bestLap');
      }
    }

    if (!finalLapAnnounced && player.lap === LAPS - 1) {
      finalLapAnnounced = true;
      scenery.showFlagman(pickFlagman());
      hud.toast('Última volta', 'gold', 2600);
      audio.cue('lastLap');
    }
  }
}

/* ------------------------------------------------------------------ */
/* Som                                                                 */
/* ------------------------------------------------------------------ */
const _voices = [];

function updateAudio() {
  const rx = -player.dirZ, rz = player.dirX;
  _voices.length = 0;
  for (const c of cars) {
    if (c === player) continue;
    const dx = c.x - player.x, dz = c.z - player.z;
    const dist = Math.hypot(dx, dz);
    if (dist > 60) continue;
    const nx = dx / (dist || 1), nz = dz / (dist || 1);
    const vx = (player.dirX * player.speed - c.dirX * c.speed), vz = (player.dirZ * player.speed - c.dirZ * c.speed);
    _voices.push({ car: c, dist, pan: nx * rx + nz * rz, closing: vx * nx + vz * nz, rpm: c.rpm });
  }
  _voices.sort((a, b) => a.dist - b.dist);

  // a torcida cresce nas retas, onde ficam as arquibancadas grandes
  const x = Math.abs(player.x) / (TRACK.longStraight / 2);
  audio.update({
    rpm: state === 'countdown' ? 0.12 + 0.6 * Math.min(1, throttleHeld * 3) : player.rpm,
    gear: state === 'countdown' ? 0 : player.gear,
    throttle: player.throttle > 0 || (state === 'countdown' && throttleHeld > 0),
    speed: Math.min(1, Math.abs(player.speed) / CAR_SPEC.maxSpeed),
    slip: player.slip,
    offTrack: player.offTrack,
    boosting: player.boosting,
    draft: player.draft,
    scrape: scraping,
    crowd: (state === 'countdown' || state === 'finish' ? 1 : 0.6) * Math.max(0.3, 1.2 - x),
    rivals: _voices,
  });
}

/* ------------------------------------------------------------------ */
/* Loop                                                                */
/* ------------------------------------------------------------------ */
/** Trilha de cada momento; na pausa toca a do menu, para dar para acertar o volume. */
function sceneMusic() {
  if (state === 'paused') return 'menu';
  if (state === 'racing') return finalLapAnnounced ? 'last' : null;
  return state === 'menu' || state === 'podium' ? state : null;
}

function step(dt) {
  const ctrl = input.poll();
  audio.scene(sceneMusic());

  // menu e pódio: a pista nem é desenhada, só o cartaz
  if (state === 'menu' || state === 'podium') {
    audio.idle();
    stage.update(dt);
    return;
  }

  // pausado: congela tudo, inclusive a câmera
  if (state === 'paused') {
    audio.idle(true);
    return;
  }

  if (state === 'countdown') {
    countdown -= dt;
    throttleHeld = ctrl.throttle > 0 ? throttleHeld + dt : 0;
    // cinco luzes acendendo de 0,6 em 0,6 s; apagam todas na largada
    const n = countdown > 3.0 ? 0 : Math.min(5, Math.floor((3.0 - countdown) / 0.6) + 1);
    if (n !== lightsOn) {
      lightsOn = n;
      scenery.startLights(n);
      if (n > 0) audio.cue('light');
    }
    if (countdown > 0) {
      hud.showCenter(String(Math.min(3, Math.max(1, Math.ceil(countdown)))), 'Prepare-se');
    } else {
      state = 'racing';
      raceTime = 0;
      accumulator = 0;
      cars.forEach((c) => { c.lapStart = 0; });
      scenery.startLights(0, true);
      greenUntil = 1.6;
      audio.cue('go');
      hud.showCenter('Vai!', '');
      // largada perfeita: acelerar no último meio segundo, sem queimar antes
      if (throttleHeld > 0 && throttleHeld < 0.5) {
        player.speed = 9;
        player.turbo = Math.min(1, player.turbo + 0.25);
        hud.toast('Largada perfeita!', 'gold', 1600);
        audio.cue('perfect');
      }
    }
  } else {
    if (countdown > -0.7) { countdown -= dt; if (countdown <= -0.7) hud.hideCenter(); }

    if (greenUntil > 0) {
      greenUntil -= dt;
      if (greenUntil <= 0) scenery.startLights(0, false);
    }

    accumulator += dt;
    while (accumulator >= STEP) {
      simulate(STEP, ctrl);
      accumulator -= STEP;
    }

    // bandeirada: segura o pódio por um instante para o jogador ver a chegada
    if (state === 'racing' && player.finished) {
      state = 'finish';
      finishTimer = 3;
      audio.cue('finish');
      hud.setNotice(null);
      const place = order().indexOf(player) + 1;
      hud.showCenter('Bandeirada!', place === 1 ? 'Você venceu a prova' : `Você chegou em ${place}º`);
    } else if (state === 'finish') {
      finishTimer -= dt;
      if (finishTimer <= 0) { showPodium(); return; }
    }
  }

  // desenha entre os dois últimos passos de física
  const alpha = state === 'countdown' ? 1 : accumulator / STEP;
  for (const c of cars) c.render(alpha, dt);

  // efeitos ligados ao jogador
  scraping = Math.max(player.wallHit > 0 ? 0.4 + 0.6 * player.wallHit : 0, scraping * Math.exp(-dt * 9));
  for (const c of cars) {
    if (c.wallHit > 0.04) {
      if (c === player) {
        shake = Math.max(shake, c.wallHit * 0.9);
        const side = Math.sign((c.wallZ - c.z) * c.dirX - (c.wallX - c.x) * c.dirZ);
        audio.crash(c.wallHit, { pan: side * 0.6 });
        input.rumble(c.wallHit);
      }
      effects.impact(c.wallX ?? c.x, 0.6, c.wallZ ?? c.z, c.wallHit);
    }
    c.wallHit = 0;
  }
  if (player.offTrack && Math.abs(player.speed) > 5) shake = Math.max(shake, 0.1);
  shake *= Math.exp(-dt * 5);

  updateAudio();
  updateSun(player.rx + player.dirX * 35, player.rz + player.dirZ * 35);
  updateCamera(dt, ctrl.back);
  updateHud(dt);
  effects.update(dt, camera);
  scenery.update(dt, state === 'racing' ? 0.55 : 0.3);
}

let last = performance.now();
function frame(now) {
  requestAnimationFrame(frame);
  const raw = Math.max(0, (now - last) / 1000);
  last = now;
  step(Math.min(0.1, raw));
  watchPerformance(raw);
  if (state === 'menu' || state === 'podium') { warmRace(); stage.render(); } else drawRace();
}

function drawRace() {
  wheels.sync();
  if (useBloom()) postfx.render();
  else renderer.render(scene, camera);
}

/**
 * O menu não mostra a pista, então os shaders e texturas dela chegariam frios
 * à largada. Compila em segundo plano e, quando pronto, desenha um quadro da
 * corrida por baixo do cartaz.
 */
let warm = 'cold';
function warmRace() {
  if (warm === 'cold') {
    warm = 'compiling';
    placeCountdownCamera();
    renderer.compileAsync(scene, camera).then(() => { warm = 'ready'; }, () => { warm = 'done'; });
  } else if (warm === 'ready') {
    warm = 'done';
    drawRace();
  }
}

/** Põe luz e câmera na pose em que a contagem começa. */
function placeCountdownCamera() {
  for (const c of cars) c.render(1);
  updateSun(player.rx + player.dirX * 35, player.rz + player.dirZ * 35);
  camera.position.set(player.rx - player.dirX * 9, 4, player.rz - player.dirZ * 9);
  camera.lookAt(player.rx, 1.3, player.rz);
}

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  postfx?.setSize(window.innerWidth, window.innerHeight);
  applyResolution();
  fitStage();
});

// os degraus do pódio são pintados em canvas, que só enxerga fonte já carregada
await Promise.all(['400 40px Caprasimo', '700 20px "Barlow Semi Condensed"', '500 20px "Barlow Semi Condensed"']
  .map((f) => document.fonts.load(f))).catch(() => {});
showMenu();
requestAnimationFrame((now) => {
  last = now;
  frame(now);
  window.__indyReady = true;
  audio.prepare([`bicho:${player.name}`]); // depois da carga, para não disputar com ela
  const boot = document.getElementById('boot');
  boot?.classList.add('done');
  setTimeout(() => boot?.remove(), 500);
});
