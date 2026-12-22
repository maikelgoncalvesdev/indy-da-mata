import * as THREE from 'three';
import { buildCarMesh, WheelField } from './kart.js';
import { buildMarshal } from './animals.js';
import { disposeTree } from './meshutil.js';
import { CREAM, POSTERS } from './poster.js';

/* ------------------------------------------------------------------ */
/* Cenário do menu e do pódio: um cartaz de papel recortado.            */
/*                                                                      */
/* São três camadas desenhadas uma sobre a outra. Fundo e frente são     */
/* planos (câmera ortográfica, altura −1..1) e usam cor chapada, sem luz */
/* nem tone mapping, para a tinta sair exatamente como na paleta. No    */
/* meio, kart ou pódio em 3D de verdade, com sol e sombra.              */
/* ------------------------------------------------------------------ */

const mix = (a, b, t) => new THREE.Color(a).lerp(new THREE.Color(b), t);

/* ---- recortes ------------------------------------------------------ */

/** As duas metades de uma folha, dobradas na nervura: uma no claro, outra na sombra. */
function halves(edge) {
  const shape = new THREE.Shape([[0, 0], ...edge, [0, 1]].map(([x, y]) => new THREE.Vector2(x, y)));
  const right = new THREE.ShapeGeometry(shape);
  return [right, right.clone().scale(-1, 1, 1)];
}

/** Contorno de folha com rasgos: `cuts` diz onde, `inner` até que fundo. */
function torn(edgeAt, cuts, inner, sag) {
  const pts = [];
  let next = 0;
  for (let t = 0.02; t < 0.985; t += 0.02) {
    const c = cuts[next];
    if (c != null && t > c) {
      const [x, y] = edgeAt(c);
      pts.push(edgeAt(c - 0.016), [x * inner, y - sag], edgeAt(c + 0.016));
      next++;
    } else pts.push(edgeAt(t));
  }
  return pts;
}

const monstera = () => halves(torn(
  (t) => [0.5 * Math.sin(Math.PI * t ** 0.62) ** 0.85, t - 0.2 * Math.sin(Math.PI * Math.min(1, t / 0.44))],
  [0.33, 0.47, 0.61, 0.75], 0.28, 0.1));

const banana = () => halves(torn(
  (t) => [0.17 * Math.sin(Math.PI * t ** 0.85) ** 0.7, t], [0.19, 0.38, 0.45, 0.66, 0.81], 0.3, 0.05));

const lance = () => halves(torn((t) => [0.13 * Math.sin(Math.PI * t ** 0.7), t], [], 0, 0));

function flat(points, index) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  g.setIndex(index);
  return g;
}

/** Folha de coqueiro: folíolos em losango dos dois lados de uma haste curva. */
function palm() {
  const spine = (s) => [0.22 * s * s, s - 0.12 * s ** 3];
  const sides = [[], []], idx = [[], []];
  const quad = (k, a, b, c, d) => {
    const n = sides[k].length / 3;
    for (const p of [a, b, c, d]) sides[k].push(p[0], p[1], 0);
    idx[k].push(n, n + 1, n + 2, n, n + 2, n + 3);
  };
  for (let i = 0; i < 17; i++) {
    const s = 0.12 + (0.88 * i) / 17, [x, y] = spine(s), lean = Math.atan2(0.44 * s, 1 - 0.36 * s * s);
    const L = 0.4 * Math.sin(Math.PI * (0.2 + 0.74 * s)) + 0.05;
    [1, -1].forEach((dir, k) => {
      const a = lean + dir * (1.2 - 0.62 * s), dx = Math.sin(a), dy = Math.cos(a), w = 0.022;
      quad(k, [x, y], [x + dx * L * 0.4 + dy * w, y + dy * L * 0.4 - dx * w], [x + dx * L, y + dy * L - 0.05 * L],
        [x + dx * L * 0.4 - dy * w, y + dy * L * 0.4 + dx * w]);
    });
  }
  for (let i = 0; i < 12; i++) {
    const [x0, y0] = spine(i / 12), [x1, y1] = spine((i + 1) / 12), w = 0.011 * (1 - i / 13);
    quad(0, [x0 - w, y0], [x0 + w, y0], [x1 + w, y1], [x1 - w, y1]);
  }
  return sides.map((p, k) => flat(p, idx[k]));
}

/** Helicônia: brácteas em zigue-zague, a cor quente no meio do verde. */
function heliconia() {
  const parts = [[], []];
  for (let i = 0; i < 7; i++) {
    const d = i % 2 ? -1 : 1, y = 0.42 + i * 0.078, k = 0.66 - i * 0.055;
    const s = new THREE.Shape();
    s.moveTo(0, y - 0.03);
    s.quadraticCurveTo(d * 0.13 * k, y - 0.06, d * 0.3 * k, y + 0.2 * k);
    s.quadraticCurveTo(d * 0.12 * k, y + 0.08 * k, 0, y + 0.052);
    parts[0].push(new THREE.ShapeGeometry(s, 8));
  }
  const stem = new THREE.PlaneGeometry(0.022, 1).translate(0, 0.5, 0);
  const pos = [], idx = [];
  for (const g of parts[0]) {
    const n = pos.length / 3;
    pos.push(...g.attributes.position.array);
    idx.push(...Array.from(g.index.array, (v) => v + n));
  }
  return [stem, flat(pos, idx)];
}

/** Serra: cristas arredondadas, largas o bastante para qualquer tela. */
function ridge(peaks, base) {
  const s = new THREE.Shape();
  s.moveTo(-5, -3);
  for (let x = -5; x <= 5.001; x += 0.05) {
    let y = base;
    for (const [px, h, w] of peaks) y = Math.max(y, base + h * Math.exp(-(((x - px) / w) ** 2)));
    s.lineTo(x, y);
  }
  s.lineTo(5, -3);
  return new THREE.ShapeGeometry(s);
}

/** Coroa quadriculada: a bandeirada em volta do sol e do palco. */
function checkerRing(r0, r1, n, odd) {
  const P = [], I = [];
  const rm = (r0 + r1) / 2;
  for (const [row, [a, b]] of [[r0, rm], [rm, r1]].entries()) {
    for (let i = 0; i < n; i++) {
      if ((i + row) % 2 !== odd) continue;
      const t0 = (i / n) * Math.PI * 2, t1 = ((i + 1) / n) * Math.PI * 2, tm = (t0 + t1) / 2, k = P.length / 3;
      for (const t of [t0, tm, t1]) P.push(Math.cos(t) * a, Math.sin(t) * a, 0, Math.cos(t) * b, Math.sin(t) * b, 0);
      I.push(k, k + 1, k + 3, k, k + 3, k + 2, k + 2, k + 3, k + 5, k + 2, k + 5, k + 4);
    }
  }
  return flat(P, I);
}

/** Grão de papel, para a cor chapada não parecer de tela. */
function grainTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d'), d = g.createImageData(256, 256);
  for (let i = 0; i < d.data.length; i += 4) {
    const v = Math.random();
    d.data[i] = d.data[i + 1] = d.data[i + 2] = v > 0.5 ? 255 : 0;
    d.data[i + 3] = Math.abs(v - 0.5) * 20;
  }
  g.putImageData(d, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

/** Frente do degrau: colocação grande e nome do bicho embaixo. */
function stepLabel(place, name, w, h, paper, ink) {
  const c = document.createElement('canvas');
  const k = 200;
  c.width = Math.round(w * k); c.height = Math.round(h * k);
  const g = c.getContext('2d');
  g.fillStyle = paper; g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = ink;
  g.textAlign = 'center'; g.textBaseline = 'middle';
  const big = Math.min(c.height * 0.62, 190);
  g.font = `400 ${big}px Caprasimo, Georgia, serif`;
  g.fillText(String(place), c.width / 2, c.height * 0.4);
  g.font = '700 38px "Barlow Semi Condensed", system-ui, sans-serif';
  g.fillText(name, c.width / 2, c.height * 0.4 + big * 0.62);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

function trophy() {
  const gold = new THREE.MeshStandardMaterial({ color: 0xffc62e, metalness: 0.85, roughness: 0.24 });
  const g = new THREE.Group();
  const cup = new THREE.Mesh(new THREE.LatheGeometry([
    [0, 0], [0.15, 0], [0.15, 0.05], [0.05, 0.08], [0.035, 0.2], [0.08, 0.25], [0.19, 0.38], [0.225, 0.62], [0.205, 0.62], [0.16, 0.4], [0, 0.3],
  ].map(([x, y]) => new THREE.Vector2(x, y)), 28), gold);
  g.add(cup);
  for (const s of [1, -1]) {
    const ear = new THREE.Mesh(new THREE.TorusGeometry(0.1, 0.022, 8, 18, Math.PI * 1.15), gold);
    ear.position.set(s * 0.2, 0.47, 0);
    ear.rotation.z = s > 0 ? -Math.PI * 0.55 : Math.PI * 0.4;
    g.add(ear);
  }
  g.traverse((o) => { o.castShadow = true; });
  return g;
}

/* ---- composição ----------------------------------------------------- */

// Folhagem. `at` diz de onde nasce: 'sun' fica atrás do palco (unidades do raio
// do sol); os cantos usam a altura da tela. Ângulo 0 aponta para cima e cresce
// para a direita. A ordem é a de pintura.
const BACK_PLANTS = [
  ['palm', 'leaf', -0.6, -0.35, 1.4, -50], ['palm', 'leaf', 0.5, -0.35, 1.2, 34],
  ['palm', 'leaf', -0.35, -0.3, 1.5, -24], ['palm', 'leaf', 0.32, -0.3, 1.4, 12],
  ['banana', 'dark', -0.85, -0.55, 1.25, -34], ['banana', 'dark', 0.74, -0.55, 1.2, 20],
  ['monstera', 'leaf', -1.0, -0.62, 0.74, -68], ['monstera', 'leaf', 0.92, -0.62, 0.66, 58],
  ['lance', 'dark', -0.8, -0.65, 0.85, -80], ['lance', 'dark', 0.8, -0.65, 0.72, 78],
  ['heliconia', 'bloom', -1.0, -0.62, 1.0, -16], ['heliconia', 'bloom', -1.16, -0.62, 0.78, -34],
  ['heliconia', 'bloom', 0.94, -0.62, 0.86, 10],
];
const FRONT_PLANTS = [
  ['banana', 'near', 'tr', 0.1, 0.16, 0.95, 208], ['palm', 'near', 'tr', -0.14, 0.1, 0.72, 236],
  ['monstera', 'near', 'tr', 0.08, 0.06, 0.5, 226],
  ['banana', 'near', 'bl', -0.1, -0.12, 0.62, 14], ['monstera', 'near', 'bl', 0.02, -0.1, 0.4, 42],
  ['banana', 'near', 'br', 0.1, -0.12, 0.7, -18], ['monstera', 'near', 'br', -0.04, -0.12, 0.44, -48],
  ['lance', 'near', 'br', -0.3, -0.1, 0.34, -62], ['lance', 'near', 'bl', 0.26, -0.1, 0.32, 60],
];

const KART_SIZE = { w: 4.9, h: 3.75, y: 1.1 };     // o que precisa caber no quadro
const PODIUM_SIZE = { w: 6.6, h: 5.7, y: 2.45 };
const STEPS = [[0, 1.5], [-1.95, 1.02], [1.95, 0.72]]; // x e altura de cada degrau

export function createStage(renderer, env) {
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const back = new THREE.Scene(), solid = new THREE.Scene(), front = new THREE.Scene();
  const ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, -10, 10);
  const camera = new THREE.PerspectiveCamera(24, 1, 1, 80);

  /* ---- tintas: cada papel do cartaz é um material que muda de cor ---- */
  const ROLES = ['sun', 'ring', 'far', 'far2', 'leafA', 'leafB', 'darkA', 'darkB', 'nearA', 'nearB', 'bloomA', 'bloomB', 'ground', 'cream', 'floor', 'edge'];
  const ink = {}, target = {}, field = new THREE.Color(), fieldTo = new THREE.Color();
  for (const r of ROLES) {
    ink[r] = new THREE.MeshBasicMaterial({ toneMapped: false, side: THREE.DoubleSide, depthTest: false, depthWrite: false });
    target[r] = new THREE.Color();
  }
  for (const r of ['floor', 'edge', 'cream']) ink[r].depthTest = ink[r].depthWrite = true;

  function setInks(p, now = false) {
    fieldTo.set(p.field);
    const T = {
      sun: mix(p.sun, p.sun, 0), ring: mix(p.sun, p.field, 0.45), far: mix(p.far, p.field, 0.35), far2: mix(p.far, p.near, 0.12),
      leafA: mix(p.near, p.far, 0.55), leafB: mix(p.near, p.far, 0.3), darkA: mix(p.near, p.far, 0.22), darkB: mix(p.near, p.far, 0.06),
      nearA: mix(p.near, p.far, 0.16), nearB: mix(p.near, p.near, 0), bloomA: mix(p.near, p.far, 0.3), bloomB: mix(p.pop, p.pop, 0),
      ground: mix(p.near, p.near, 0), cream: mix(CREAM, CREAM, 0), floor: mix(p.near, p.far, 0.34), edge: mix(p.near, 0x000000, 0.25),
    };
    for (const r of ROLES) target[r].copy(T[r]);
    if (now || calm) { for (const r of ROLES) ink[r].color.copy(target[r]); field.copy(fieldTo); }
  }

  /* ---- fundo e frente ---- */
  let order = 0;
  const paste = (scene, geo, role, parent = scene) => {
    const m = new THREE.Mesh(geo, ink[role]);
    m.renderOrder = order++;
    m.frustumCulled = false;
    parent.add(m);
    return m;
  };
  const sunGroup = new THREE.Group();
  back.add(sunGroup);
  paste(back, new THREE.CircleGeometry(1, 96), 'sun', sunGroup);
  const sunRing = paste(back, checkerRing(1.06, 1.17, 72, 0), 'sun', sunGroup);
  const hills = [
    paste(back, ridge([[-1.6, 0.3, 0.42], [-0.9, 0.2, 0.5], [0.95, 0.24, 0.35], [1.35, 0.38, 0.2], [2.3, 0.26, 0.6], [-2.6, 0.34, 0.5]], 0), 'far'),
    paste(back, ridge([[-2.1, 0.2, 0.6], [-0.4, 0.1, 0.7], [1.8, 0.2, 0.5], [0.7, 0.08, 0.5], [3, 0.2, 0.4]], -0.06), 'far2'),
  ];

  const CUTS = { palm: palm(), monstera: monstera(), banana: banana(), lance: lance(), heliconia: heliconia() };
  const plants = [];
  const plant = (scene, kind, tone, at, x, y, size, deg) => {
    const g = new THREE.Group();
    scene.add(g);
    CUTS[kind].forEach((geo, i) => paste(scene, geo, tone + 'AB'[i], g));
    plants.push({ g, at, x, y, size, rot: -deg * Math.PI / 180, phase: plants.length * 1.7, delay: 0.05 * plants.length });
  };
  for (const [kind, tone, ...r] of BACK_PLANTS) plant(back, kind, tone, 'sun', ...r);

  const groundShape = new THREE.Shape();
  groundShape.moveTo(-5, -3);
  for (let x = -5; x <= 5.001; x += 0.05) groundShape.lineTo(x, 0.018 * Math.sin(x * 2.1 + 0.6) + 0.01 * Math.sin(x * 5.3));
  groundShape.lineTo(5, -3);
  for (const [kind, tone, ...r] of FRONT_PLANTS) plant(front, kind, tone, ...r);
  const ground = paste(front, new THREE.ShapeGeometry(groundShape), 'ground');
  const grain = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.MeshBasicMaterial({
    map: grainTexture(), transparent: true, depthTest: false, depthWrite: false, toneMapped: false,
  }));
  grain.renderOrder = order++;
  front.add(grain);

  /* ---- palco 3D ---- */
  solid.environment = env;
  solid.environmentIntensity = 0.75;
  const key = new THREE.DirectionalLight(0xfff0d6, 2.7);
  key.position.set(-5, 9, 7);
  key.castShadow = true;
  key.shadow.mapSize.setScalar(2048);
  Object.assign(key.shadow.camera, { left: -4.6, right: 4.6, top: 5.4, bottom: -3.6, near: 2, far: 24 });
  key.shadow.normalBias = 0.02;
  key.shadow.radius = 3;
  const rim = new THREE.DirectionalLight(0xffffff, 1.3);
  rim.position.set(5, 4, -6);
  solid.add(key, rim, new THREE.HemisphereLight(0xffffff, 0x8a7a60, 1.0));

  const table = new THREE.Group();
  solid.add(table);
  const disc = (geo, role, y) => {
    const m = new THREE.Mesh(geo, ink[role]);
    m.position.y = y;
    table.add(m);
    return m;
  };
  disc(new THREE.CylinderGeometry(3, 2.92, 0.22, 80), 'edge', -0.115);
  disc(new THREE.CircleGeometry(3, 80).rotateX(-Math.PI / 2), 'floor', 0);
  disc(checkerRing(2.66, 2.92, 56, 0).rotateX(-Math.PI / 2), 'cream', 0.006);
  const shade = new THREE.Mesh(new THREE.CircleGeometry(3, 64).rotateX(-Math.PI / 2), new THREE.ShadowMaterial({ opacity: 0.42 }));
  shade.position.y = 0.012;
  shade.receiveShadow = true;
  solid.add(shade);

  const kartGroup = new THREE.Group(), podium = new THREE.Group();
  solid.add(kartGroup, podium);
  const karts = new Map();
  const shown = { mesh: null, wheels: [] };
  let wheels = null;

  /* ---- confete ---- */
  const N = 150;
  const confetti = new THREE.InstancedMesh(
    new THREE.PlaneGeometry(0.13, 0.085),
    new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, toneMapped: false }), N);
  confetti.frustumCulled = false;
  confetti.visible = false;
  solid.add(confetti);
  const flakes = Array.from({ length: N }, () => ({
    x: (Math.random() - 0.5) * 11, y: Math.random() * 9 - 1, z: (Math.random() - 0.5) * 5, v: 0.55 + Math.random() * 0.7, a: Math.random() * 6.3, w: 1.5 + Math.random() * 3,
  }));

  /* ---- estado ---- */
  let mode = 'menu', time = 0, spin = -0.65, kick = 0, since = 0, dragging = null;
  let size = KART_SIZE, spot = null, dockTop = 0;
  let figures = [];
  const drift = new THREE.Vector2(), driftTo = new THREE.Vector2();

  /**
   * Encaixa a cena na interface: `area` é o retângulo livre da tela (em px)
   * onde kart ou pódio aparecem, e `dock` a altura em que o chão começa. Quem
   * decide o arranjo é o CSS; aqui só se obedece.
   */
  function layout(area = spot, dock = dockTop) {
    if (!area) return;
    spot = area; dockTop = dock;
    const W = window.innerWidth, H = window.innerHeight, a = W / H;
    Object.assign(ortho, { left: -a, right: a });
    ortho.updateProjectionMatrix();
    const px = (x) => (x / H) * 2 - a, py = (y) => 1 - (y / H) * 2, unit = 2 / H;
    const cx = area.left + area.width / 2, cy = area.top + area.height / 2;

    const visible = Math.max((size.h * H) / area.height, (size.w * (a < 1 ? 1.2 : 1) * H) / area.width);
    const D = visible / 2 / Math.tan((camera.fov * Math.PI) / 360);
    const tilt = mode === 'menu' ? 0.24 : 0.1;
    camera.aspect = a;
    camera.position.set(0, size.y + Math.sin(tilt) * D, Math.cos(tilt) * D);
    camera.lookAt(0, size.y, 0);
    camera.far = D + 30;
    camera.setViewOffset(W, H, W / 2 - cx, H / 2 - cy, W, H);
    camera.updateProjectionMatrix();

    // no pódio o sol cabe inteiro embaixo do título; no menu ele sangra no topo
    const menu = mode === 'menu';
    const tall = a < 1;
    const R = Math.min(area.width * 0.42, area.height * (menu && !tall ? 0.46 : 0.41)) * unit;
    const sunY = py(cy) + R * (menu && !tall ? 0.12 : 0);
    sunGroup.position.set(px(cx), sunY, 0);
    sunGroup.scale.setScalar(R);
    const horizon = Math.max(py(dock), py(cy + area.height * 0.34));
    hills.forEach((h, i) => { h.position.set(px(cx) * (0.3 + i * 0.2), horizon, 0); });
    ground.position.y = py(dock);

    // em tela estreita a folhagem da frente encolhe para não engolir o texto
    const k = Math.min(1, a * 0.72 + 0.1);
    for (const p of plants) {
      if (p.at === 'sun') { p.g.position.set(px(cx) + p.x * R, horizon + (p.y + 0.45) * R, 0); p.scale = p.size * R; }
      else {
        const side = p.at[1] === 'r' ? 1 : -1, top = p.at[0] === 't';
        const s = top && !menu ? k * 0.55 : !top && tall ? k * 0.6 : k; // no pódio a folha não desce até a tabela
        p.g.position.set(side * a + p.x * s, top ? 1 + p.y * s : py(dock) + p.y * s, 0);
        p.scale = p.size * s;
      }
    }
    grain.scale.set(a * 1.05, 1.05, 1);
    grain.material.map.repeat.set(W / 256, H / 256);
  }

  function setPilot(animal) {
    const look = `${animal.name}-${animal.paint}`;
    const changed = shown.mesh?.userData.look !== look;
    setInks(POSTERS[animal.name], !shown.mesh);
    if (!changed) return;
    if (shown.mesh) { kartGroup.remove(shown.mesh); kick = calm ? 0 : 1; }
    const old = karts.get(animal.name);
    if (old?.userData.look !== look) { // guarda um kart por piloto, na última cor
      if (old) disposeTree(old);
      const m = buildCarMesh(animal.paint, animal);
      m.userData.look = look;
      karts.set(animal.name, m);
    }
    shown.mesh = karts.get(animal.name);
    shown.wheels = shown.mesh.userData.wheels;
    shown.mesh.userData.wheels.forEach((w) => { if (w.userData.front) w.rotation.y = -0.3; });
    kartGroup.add(shown.mesh);
    wheels ??= new WheelField(kartGroup, [shown]);
  }

  function showMenu(animal) {
    mode = 'menu';
    size = KART_SIZE;
    kartGroup.visible = true;
    podium.visible = confetti.visible = false;
    table.scale.setScalar(1);
    shade.scale.setScalar(1);
    since = 0;
    setPilot(animal);
  }

  /** Pódio com os três primeiros; o cartaz sai nas cores de quem venceu. */
  function showPodium(top) {
    mode = 'podium';
    size = PODIUM_SIZE;
    kartGroup.visible = false;
    podium.visible = true;
    confetti.visible = !calm;
    table.scale.set(1.2, 1, 1.2);
    shade.scale.set(1.2, 1, 1.2);
    since = 0;
    const p = POSTERS[top[0].name];
    setInks(p);

    podium.traverse((o) => { if (o.userData.own) { o.geometry.dispose(); o.material.map?.dispose(); o.material.dispose(); } });
    podium.clear();
    figures = [];
    const css = (c) => `#${new THREE.Color(c).getHexString()}`;
    top.forEach((animal, i) => {
      const [x, h] = STEPS[i], w = 1.9, d = 1.7;
      const paper = [p.pop, CREAM, mix(p.sun, CREAM, 0.35).getHex()][i];
      const box = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshStandardMaterial({ color: paper, roughness: 0.9 }));
      box.position.set(x, h / 2, 0);
      box.castShadow = box.receiveShadow = true;
      box.userData.own = true;
      const label = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({
        map: stepLabel(i + 1, animal.name, w, h, css(paper), css(p.near)), toneMapped: false,
      }));
      label.position.set(x, h / 2, d / 2 + 0.004);
      label.userData.own = true;
      podium.add(box, label);

      const f = new THREE.Group();
      const { body, head, arm, tail } = buildMarshal(animal);
      const shoulder = new THREE.Group();
      shoulder.position.set(0.38, 1.5, 0);
      shoulder.add(arm);
      f.add(body, head, shoulder);
      if (tail) f.add(tail);
      if (i === 0) {
        const cup = trophy();
        cup.position.set(0, 0.76, 0.06);
        shoulder.add(cup);
        cup.traverse((o) => { if (o.isMesh) o.userData.own = true; });
      }
      f.position.set(x, h, 0.05);
      f.rotation.y = -x * 0.09;
      podium.add(f);
      figures.push({ f, head, shoulder, h, i });
    });

    const palette = [p.pop, p.sun, CREAM, top[0].paint, top[0].suit].map((c) => new THREE.Color(c));
    flakes.forEach((_, i) => confetti.setColorAt(i, palette[i % palette.length]));
    confetti.instanceColor.needsUpdate = true;
  }

  const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), E = new THREE.Euler(), V = new THREE.Vector3(), ONE = new THREE.Vector3(1, 1, 1);

  function update(dt) {
    time += dt;
    since += dt;
    const k = 1 - Math.exp(-dt * 7);
    field.lerp(fieldTo, k);
    for (const r of ROLES) ink[r].color.lerp(target[r], k);

    drift.lerp(driftTo, 1 - Math.exp(-dt * 4));
    back.position.set(-drift.x * 0.012, drift.y * 0.008, 0);
    front.position.set(-drift.x * 0.035, drift.y * 0.014, 0);
    grain.position.set(-front.position.x, -front.position.y, 0);

    if (!calm) sunRing.rotation.z = time * 0.04;
    for (const p of plants) {
      // brotam em sequência quando a tela abre, depois só balançam
      const t = calm ? 1 : Math.min(1, Math.max(0, (since - p.delay) / 0.7));
      const e = 1 + 2.2 * (t - 1) ** 3 + 1.2 * (t - 1) ** 2;
      p.g.scale.setScalar(Math.max(0.001, e * p.scale));
      p.g.rotation.z = p.rot + (calm ? 0 : Math.sin(time * 0.8 + p.phase) * 0.028);
    }

    if (mode === 'menu') {
      kick *= Math.exp(-dt * 5);
      if (dragging == null && !calm) spin += dt * 0.2;
      const m = shown.mesh;
      m.rotation.y = table.rotation.y = spin - kick * 2.6;
      m.position.y = kick * 0.5;
      m.updateMatrixWorld();
      wheels.sync();
      return;
    }

    table.rotation.y = time * 0.05;
    for (const { f, head, shoulder, h, i } of figures) {
      const t = calm ? 0 : time * (i === 0 ? 5.4 : 4.2) + i * 1.3;
      const hop = i === 0 && !calm ? Math.abs(Math.sin(t * 0.5)) : 0;
      f.position.y = h + hop * 0.16;
      shoulder.rotation.z = i === 0 ? -0.34 + Math.sin(t * 0.5) * 0.07 : -0.62 + Math.sin(t) * 0.3;
      head.rotation.set(i === 0 ? -0.1 : 0, Math.sin(t * 0.35) * 0.22, Math.sin(t * 0.5) * 0.06);
    }
    flakes.forEach((c, i) => {
      c.y -= c.v * dt;
      if (c.y < -1.2) c.y = 8;
      E.set(time * c.w + c.a, c.a, time * c.w * 0.7);
      M.compose(V.set(c.x + Math.sin(time * 0.9 + c.a) * 0.35, c.y, c.z), Q.setFromEuler(E), ONE);
      confetti.setMatrixAt(i, M);
    });
    confetti.instanceMatrix.needsUpdate = true;
  }

  function render() {
    const auto = renderer.autoClear;
    renderer.autoClear = false;
    renderer.setClearColor(field, 1);
    renderer.clear();
    renderer.render(back, ortho);
    renderer.clearDepth();
    renderer.render(solid, camera);
    renderer.clearDepth();
    renderer.render(front, ortho);
    renderer.autoClear = auto;
  }

  /** Arrastar sobre `el` gira o kart; o ponteiro também desloca as camadas. */
  function attach(el) {
    el.addEventListener('pointerdown', (e) => { dragging = e.clientX; el.setPointerCapture(e.pointerId); });
    el.addEventListener('pointermove', (e) => {
      if (dragging == null) return;
      spin += (e.clientX - dragging) * 0.01;
      dragging = e.clientX;
    });
    const drop = () => { dragging = null; };
    el.addEventListener('pointerup', drop);
    el.addEventListener('pointercancel', drop);
    if (!calm) addEventListener('pointermove', (e) => driftTo.set((e.clientX / innerWidth) * 2 - 1, (e.clientY / innerHeight) * 2 - 1));
  }

  return { layout, setPilot, showMenu, showPodium, update, render, attach };
}
