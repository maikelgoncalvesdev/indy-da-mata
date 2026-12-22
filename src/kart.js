import * as THREE from 'three';
import { BATCH, addShadowProxy, flattenByMaterial } from './meshutil.js';
import { Sculpt, dye, rgb, tint } from './sdf.js';
import { buildDriver } from './animals.js';

/* ------------------------------------------------------------------ */
/* Modelo do kart. Aponta para +Z, Y para cima; a direita é −X.         */
/*                                                                      */
/* A carenagem é feita de lofts: seções de superelipse encadeadas ao    */
/* longo do comprimento, como as cavernas de um casco. As faixas são    */
/* fitas cortadas da mesma superfície, por isso acompanham as curvas.   */
/* ------------------------------------------------------------------ */

const DARK = 0x15181d;
const CARBON = 0x23272e;

/** Cromado único para todos os karts. */
const CHROME = new THREE.MeshStandardMaterial({ color: 0xb9c2cc, roughness: 0.25, metalness: 0.9 });
CHROME.userData.shared = true;

/** Rodas: aro metálico tingido por instância com a cor de cada equipe. */
const RIM = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.35, metalness: 0.45 });
RIM.userData.shared = true;

const WHEELS = { front: { r: 0.32, width: 0.30 }, rear: { r: 0.42, width: 0.46 } };

/** Seção intermediária em `t` (0..1), por Catmull-Rom entre as de controle. */
function sectionAt(sections, t) {
  const f = t * (sections.length - 1), i = Math.min(sections.length - 2, Math.floor(f)), u = f - i;
  const at = (j) => sections[Math.max(0, Math.min(sections.length - 1, j))];
  return at(i).map((_, k) => {
    const [a, b, c, d] = [at(i - 1)[k], at(i)[k], at(i + 1)[k], at(i + 2)[k]];
    return b + 0.5 * u * (c - a + u * (2 * a - 5 * b + 4 * c - d + u * (3 * (b - c) + d - a)));
  });
}

function geometry(P, I) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((P.length / 3) * 2), 2));
  g.setIndex(I);
  g.computeVertexNormals();
  return g;
}

/**
 * Casco fechado. Cada seção é [z, x, y, meia largura, meia altura] e `p` é o
 * quanto ela é quadrada (2 = elipse, 4 = caixa de cantos redondos).
 */
function loft(sections, { p = 3, around = 22, steps = 14 } = {}) {
  const P = [], I = [];
  const down = sections[0][0] > sections[sections.length - 1][0];
  for (let i = 0; i <= steps; i++) {
    const [z, x, y, w, h] = sectionAt(sections, i / steps);
    for (let j = 0; j < around; j++) {
      const a = (j / around) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
      P.push(x + Math.sign(c) * Math.abs(c) ** (2 / p) * w, y + Math.sign(s) * Math.abs(s) ** (2 / p) * h, z);
      if (i < steps) {
        const b = i * around + j, n = i * around + (j + 1) % around;
        if (down) I.push(b, b + around, n, n, b + around, n + around);
        else I.push(b, n, b + around, n, n + around, b + around);
      }
    }
  }
  for (const [ring, front] of [[0, down], [steps, !down]]) { // tampas
    const c = P.length / 3;
    const [z, x, y] = sectionAt(sections, ring / steps);
    P.push(x, y, z);
    for (let j = 0; j < around; j++) P.push(...P.slice((ring * around + j) * 3, (ring * around + j) * 3 + 3));
    for (let j = 0; j < around; j++) {
      const a = c + 1 + j, b = c + 1 + (j + 1) % around;
      if (front) I.push(c, a, b); else I.push(c, b, a);
    }
  }
  return geometry(P, I);
}

/**
 * Fita sobre um loft: no topo, de x0 a x1; no lado (`side` ±1), de y0 a y1,
 * sempre relativa ao centro da seção. `from`/`to` recortam o comprimento.
 */
function ribbon(sections, { p = 3, side = 0, a0, a1, from = 0, to = 1, steps = 14, lift = 0.006 } = {}) {
  const P = [], I = [], N = 4;
  const down = sections[0][0] > sections[sections.length - 1][0];
  for (let i = 0; i <= steps; i++) {
    const [z, x, y, w, h] = sectionAt(sections, from + (to - from) * (i / steps));
    for (let j = 0; j <= N; j++) {
      const v = a0 + (a1 - a0) * (j / N);
      const k = Math.max(-0.98, Math.min(0.98, v / (side ? h : w)));
      const out = (1 - Math.abs(k) ** p) ** (1 / p);
      if (side) P.push(x + side * (w * out + lift), y + k * h, z);
      else P.push(x + k * w, y + h * out + lift, z);
      if (i < steps && j < N) {
        const b = i * (N + 1) + j;
        // no topo a fita cresce em +X; nos lados, em +Y
        if ((side || 1) * (side ? -1 : 1) * (down ? 1 : -1) < 0) I.push(b, b + N + 1, b + 1, b + 1, b + N + 1, b + N + 2);
        else I.push(b, b + 1, b + N + 1, b + 1, b + N + 2, b + N + 1);
      }
    }
  }
  return geometry(P, I);
}

/** Perfil de asa extrudado em X: dorso curvo, bordo de ataque redondo. */
function airfoil(width, chord, thick, camber = 0.12) {
  const P = [], I = [], N = 8, ring = [];
  for (let i = 0; i <= N; i++) { // dorso, do ataque (+z) à fuga
    const t = i / N, z = (0.5 - t) * chord;
    ring.push([z, thick * 1.6 * Math.sqrt(t + 0.01) * (1 - t * 0.85) - camber * chord * Math.sin(t * Math.PI) + t * camber * chord]);
  }
  for (let i = N; i >= 0; i--) {
    const t = i / N, z = (0.5 - t) * chord;
    ring.push([z, -thick * 0.5 * Math.sqrt(t + 0.01) * (1 - t) - camber * chord * Math.sin(t * Math.PI) + t * camber * chord]);
  }
  const n = ring.length;
  for (const x of [width / 2, -width / 2]) for (const [z, y] of ring) P.push(x, y, z);
  for (let j = 0; j < n; j++) {
    const k = (j + 1) % n;
    I.push(j, k, n + j, k, n + k, n + j);
  }
  for (const s of [0, n]) { // tampas com vértices próprios, para a aresta ficar viva
    const c = P.length / 3;
    for (let j = 0; j < n; j++) P.push(P[(s + j) * 3], P[(s + j) * 3 + 1], P[(s + j) * 3 + 2]);
    for (let j = 1; j < n - 1; j++) if (s) I.push(c, c + j, c + j + 1); else I.push(c, c + j + 1, c + j);
  }
  return geometry(P, I);
}

/** Chapa vertical (lateral de asa) recortada por pontos [z, y]. */
function endplate(points, thick = 0.035) {
  const s = new THREE.Shape(points.map(([z, y]) => new THREE.Vector2(z, y)));
  return new THREE.ExtrudeGeometry(s, { depth: thick, bevelEnabled: true, bevelSize: 0.012, bevelThickness: 0.01, bevelSegments: 1, curveSegments: 5 })
    .translate(0, 0, -thick / 2).rotateY(-Math.PI / 2);
}

const tube = (points, r, sides = 7, segs = 10) =>
  new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points.map((q) => new THREE.Vector3(...q))), segs, r, sides);

// Seções do casco, da frente para trás: [z, x, y, meia largura, meia altura]
const NOSE = [
  [1.83, 0, 0.335, 0.17, 0.05], [1.74, 0, 0.35, 0.25, 0.09], [1.45, 0, 0.395, 0.32, 0.145],
  [1.05, 0, 0.45, 0.4, 0.21], [0.7, 0, 0.5, 0.46, 0.27], [0.44, 0, 0.515, 0.48, 0.285],
];
const POD = (s) => [
  [0.66, s * 0.7, 0.425, 0.2, 0.135], [0.5, s * 0.7, 0.435, 0.235, 0.18], [0.1, s * 0.7, 0.44, 0.25, 0.195],
  [-0.35, s * 0.69, 0.42, 0.235, 0.175], [-0.74, s * 0.62, 0.385, 0.16, 0.12],
];
const TAIL = [
  [-0.92, 0, 0.62, 0.4, 0.3], [-1.15, 0, 0.63, 0.39, 0.3], [-1.45, 0, 0.6, 0.33, 0.24], [-1.68, 0, 0.57, 0.27, 0.17],
];

let _seat = null;
/** Banco concha: casca na cor do macacão da equipe, forro escuro. */
function seatGeometry(shell) {
  _seat ??= new Sculpt({ color: 0xff0000 })
    .ball([0, 0.78, -0.8], [0.46, 0.46, 0.33])
    .limb([0.31, 0.58, -0.65], [0.33, 0.56, -0.2], 0.13, 0.085, { k: 0.1 })
    .ball([0, 0.98, -0.6], [0.375, 0.62, 0.31], { cut: true, k: 0.04, kc: 0.02, color: 0x00ff00 })
    .mesh({ cell: 0.058 });
  return dye(_seat, [shell, 0x15171b]);
}

/** Cor mais clara das duas da equipe: o aro precisa se destacar do pneu. */
export function rimColor(paint, trim) {
  const lum = (h) => { const [r, g, b] = rgb(h); return r * 0.3 + g * 0.6 + b * 0.1; };
  return lum(paint) > 0.12 ? paint : trim;
}

/**
 * Kart completo com piloto. Quem anima procura em `userData`: `body` (tudo que
 * inclina), `wheels`, `steerRing`, `brakeLight` e `flame`.
 */
export function buildCarMesh(color, animal = {}) {
  const paint = animal.paint ?? color, trim = animal.suit ?? 0xf2efe6;
  const pilot = { name: `kart-${color}`, color, ...animal, paint, suit: trim };

  const g = new THREE.Group();
  // tudo menos rodas e sombra: inclina na curva e mergulha na freada
  const body = new THREE.Group();
  body.userData.dynamic = true;
  g.add(body);

  const add = (geo, mat, x = 0, y = 0, z = 0, parent = body) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.castShadow = true;
    parent.add(m);
    return m;
  };
  const gloss = (geo, c, x, y, z) => add(tint(geo, c), BATCH.gloss, x, y, z);
  const matte = (geo, c, x, y, z) => add(tint(geo, c), BATCH.matte, x, y, z);
  const chrome = (geo, x, y, z) => add(geo, CHROME, x, y, z);
  const plate = numberMaterial(animal.num ?? 0);
  const number = (size, x, y, z, rx, ry) => {
    const m = add(new THREE.PlaneGeometry(size, size), plate, x, y, z);
    m.rotation.set(rx, ry, 0, 'YXZ');
  };

  // --- assoalho e casco ---
  matte(loft([[1.5, 0, 0.225, 0.42, 0.035], [0.7, 0, 0.225, 0.66, 0.04], [-0.6, 0, 0.225, 0.74, 0.04], [-0.95, 0, 0.225, 0.62, 0.04], [-1.55, 0, 0.24, 0.6, 0.04]], { p: 6, steps: 10, around: 12 }), CARBON);
  gloss(loft(NOSE, { p: 2.7, steps: 16, around: 24 }), paint);
  gloss(ribbon(NOSE, { p: 2.7, a0: -0.075, a1: 0.075, from: 0.1, to: 0.985, steps: 16 }), trim);
  for (const s of [1, -1]) gloss(ribbon(NOSE, { p: 2.7, a0: s > 0 ? 0.1 : -0.125, a1: s > 0 ? 0.125 : -0.1, from: 0.12, to: 0.985, steps: 16 }), trim);
  // boca do cockpit e para-brisa baixo
  const lip = matte(new THREE.TorusGeometry(1, 0.075, 7, 26, Math.PI), DARK, 0, 0.52, 0.45);
  lip.scale.set(0.475, 0.285, 0.5);

  gloss(loft(TAIL, { p: 2.8, steps: 8 }), paint);
  gloss(ribbon(TAIL, { p: 2.8, a0: -0.075, a1: 0.075, to: 0.97, steps: 8 }), trim);

  for (const s of [1, -1]) {
    const pod = POD(s);
    gloss(loft(pod, { p: 3.4, around: 20, steps: 12 }), paint);
    gloss(ribbon(pod, { p: 3.4, side: s, a0: -0.11, a1: -0.05, from: 0.03, to: 0.96, steps: 12 }), trim);
    gloss(ribbon(pod, { p: 3.4, side: s, a0: -0.035, a1: -0.015, from: 0.03, to: 0.96, steps: 12 }), trim);
    // entrada de ar: moldura na cor de contraste, boca escura e aletas
    gloss(loft([[0.685, s * 0.7, 0.425, 0.18, 0.115], [0.655, s * 0.7, 0.425, 0.205, 0.14]], { p: 3.4, around: 20, steps: 2 }), trim);
    matte(loft([[0.692, s * 0.7, 0.425, 0.155, 0.09], [0.67, s * 0.7, 0.425, 0.155, 0.09]], { p: 3.4, around: 16, steps: 1 }), 0x08090b);
    for (const y of [-0.035, 0.035]) matte(new THREE.BoxGeometry(0.29, 0.014, 0.02), 0x3a3f48, s * 0.7, 0.425 + y, 0.695);
    number(0.3, s * 0.957, 0.47, 0.06, 0, s * Math.PI / 2);
  }

  // --- asa dianteira ---
  gloss(airfoil(1.74, 0.34, 0.03), paint, 0, 0.2, 1.7);
  gloss(airfoil(0.52, 0.16, 0.022, 0.2), trim, 0.55, 0.285, 1.6).rotation.x = 0.35;
  gloss(airfoil(0.52, 0.16, 0.022, 0.2), trim, -0.55, 0.285, 1.6).rotation.x = 0.35;
  for (const s of [1, -1]) {
    gloss(endplate([[1.52, 0.13], [1.86, 0.13], [1.88, 0.2], [1.72, 0.34], [1.5, 0.37]]), trim, s * 0.88);
    matte(new THREE.BoxGeometry(0.03, 0.13, 0.16), CARBON, s * 0.16, 0.265, 1.7);
  }

  // --- asa traseira ---
  gloss(airfoil(1.46, 0.4, 0.04), paint, 0, 1.13, -1.62).rotation.x = 0.12;
  gloss(airfoil(1.46, 0.17, 0.026, 0.2), trim, 0, 1.225, -1.82).rotation.x = 0.5;
  for (const s of [1, -1]) {
    gloss(endplate([[-1.38, 1.0], [-1.36, 1.2], [-1.5, 1.27], [-1.9, 1.33], [-1.92, 1.02], [-1.74, 0.9]]), paint, s * 0.74);
    gloss(endplate([[-1.5, 1.04], [-1.5, 1.12], [-1.86, 1.18], [-1.86, 1.1]], 0.05), trim, s * 0.74);
    matte(endplate([[-1.38, 0.72], [-1.58, 0.68], [-1.72, 1.12], [-1.56, 1.12]], 0.03), CARBON, s * 0.2);
  }
  number(0.34, 0, 0.64, -1.705, 0.1, Math.PI);

  // --- mecânica à mostra: cabeçotes aletados, escapes duplos, difusor ---
  for (const s of [1, -1]) {
    for (let i = 0; i < 5; i++) {
      const fin = matte(new THREE.BoxGeometry(0.2, 0.022, 0.3), i === 4 ? 0x9aa3ad : 0x4a5058, s * (0.42 + i * 0.022), 0.62 + i * 0.045, -1.18);
      fin.rotation.z = -s * 0.45;
    }
    chrome(tube([[s * 0.36, 0.7, -1.02], [s * 0.56, 0.62, -1.08], [s * 0.52, 0.5, -1.4], [s * 0.45, 0.52, -1.72]], 0.052, 8, 12));
    const tip = chrome(new THREE.LatheGeometry([[0.05, 0], [0.085, 0.05], [0.085, 0.24], [0.066, 0.24], [0.06, 0.1]].map((q) => new THREE.Vector2(...q)), 14), s * 0.45, 0.52, -1.68);
    tip.rotation.x = -Math.PI / 2 - 0.06;
    matte(new THREE.CircleGeometry(0.064, 12).rotateY(Math.PI), 0x050506, s * 0.45, 0.53, -1.85);
  }
  matte(loft([[-1.45, 0, 0.3, 0.5, 0.09], [-1.8, 0, 0.32, 0.56, 0.03]], { p: 6, around: 12, steps: 2 }), CARBON);
  for (const x of [-0.42, -0.21, 0, 0.21, 0.42]) matte(new THREE.BoxGeometry(0.02, 0.15, 0.36), DARK, x, 0.24, -1.66);
  chrome(tube([[-0.62, 0.33, -1.5], [-0.58, 0.38, -1.84], [0, 0.39, -1.88], [0.58, 0.38, -1.84], [0.62, 0.33, -1.5]], 0.035, 7, 22));

  // --- suspensão: triângulos duplos até o miolo de cada roda ---
  for (const s of [1, -1]) {
    for (const [inner, y0, y1] of [[0.32, 0.36, 0.27], [0.34, 0.5, 0.38]]) {
      for (const z of [0.92, 1.32]) matte(tube([[s * inner, y0, z], [s * 0.74, y1, 1.12]], 0.02, 5, 1), 0x3a3f48);
    }
    gloss(tube([[s * 0.36, 0.56, 1.0], [s * 0.7, 0.3, 1.12]], 0.034, 7, 1), trim);          // amortecedor
    for (const z of [-0.95, -1.42]) matte(tube([[s * 0.34, 0.44, z], [s * 0.76, 0.42, -1.2]], 0.026, 5, 1), 0x3a3f48);
  }
  matte(new THREE.CylinderGeometry(0.045, 0.045, 1.5, 8).rotateZ(Math.PI / 2), 0x5a616b, 0, 0.42, -1.2);

  // --- cockpit: banco concha, retrovisores, coluna ---
  add(seatGeometry(trim), BATCH.gloss);
  for (const s of [1, -1]) {
    matte(tube([[s * 0.4, 0.66, 0.55], [s * 0.56, 0.86, 0.6]], 0.014, 5, 1), DARK);
    gloss(new THREE.SphereGeometry(0.1, 12, 8).scale(1, 0.62, 0.5), paint, s * 0.6, 0.89, 0.6);
    chrome(new THREE.CircleGeometry(0.078, 14).scale(1, 0.6, 1).rotateY(Math.PI), s * 0.6, 0.89, 0.553);
  }
  chrome(tube([[0, 0.72, 0.8], [0, 0.95, 0.66]], 0.034, 7, 1));

  // luz de freio, na asa e no centro do difusor
  const brakeLight = new THREE.MeshStandardMaterial({
    color: 0x5a0d0a, emissive: 0xff2a1a, emissiveIntensity: 0.25, roughness: 0.5,
  });
  add(new THREE.BoxGeometry(0.9, 0.045, 0.03), brakeLight, 0, 1.105, -1.835);
  add(new THREE.BoxGeometry(0.22, 0.09, 0.04), brakeLight, 0, 0.435, -1.8);

  // chama do turbo, uma em cada escape
  const flame = new THREE.Mesh(flameGeometry(), flameMaterial());
  flame.userData.dynamic = true;
  flame.position.set(0, 0.53, -1.86);
  flame.visible = false;
  body.add(flame);

  // volante em D (gira com o esterço)
  const steerHub = new THREE.Group();
  steerHub.userData.dynamic = true;
  steerHub.position.set(0, 0.98, 0.63);
  steerHub.rotation.x = -0.55;
  const steerRing = new THREE.Group();
  const rim = [];
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2;
    rim.push(new THREE.Vector3(Math.cos(a) * 0.23, Math.max(-0.15, Math.sin(a) * 0.21), 0));
  }
  add(tint(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(rim, true), 32, 0.036, 7, true), DARK), BATCH.matte, 0, 0, 0, steerRing);
  add(tint(new THREE.BoxGeometry(0.42, 0.06, 0.03), 0x3a3f48), BATCH.matte, 0, 0, 0, steerRing);
  add(tint(new THREE.BoxGeometry(0.17, 0.12, 0.05), CARBON), BATCH.matte, 0, 0, 0, steerRing);
  for (const [x, y, c] of [[-0.05, 0.03, 0xe8412c], [0.05, 0.03, 0x37c25a], [0, -0.03, 0xffc42e]]) {
    add(tint(new THREE.CylinderGeometry(0.014, 0.014, 0.02, 8).rotateX(Math.PI / 2), c), BATCH.matte, x, y, -0.032, steerRing);
  }
  flattenByMaterial(steerRing);
  steerHub.add(steerRing);
  body.add(steerHub);

  body.add(buildDriver(pilot));

  // As rodas aqui são só transformações: `hub` esterça em Y, `spin` gira em X
  // dentro dele (num grupo só, a roda bambolearia com o volante virado). Quem
  // desenha as 40 rodas do grid é o WheelField.
  const wheels = [];
  for (const [type, x, z] of [['front', 0.86, 1.12], ['front', -0.86, 1.12], ['rear', 0.94, -1.20], ['rear', -0.94, -1.20]]) {
    const { r } = WHEELS[type];
    const hub = new THREE.Group();
    const spin = new THREE.Group();
    hub.position.set(x, r, z);
    hub.add(spin);
    g.add(hub);
    Object.assign(hub.userData, { front: type === 'front', type, spin, radius: r, rim: rimColor(paint, trim) });
    wheels.push(hub);
  }

  // sombra de contato: mancha escura logo abaixo do kart. A sombra do sol é
  // rasante e distante; sem isto o carro parece flutuar em alguns ângulos.
  const blob = new THREE.Mesh(
    new THREE.CircleGeometry(1.9, 20),
    new THREE.MeshBasicMaterial({
      map: blobTexture(), transparent: true, depthWrite: false, opacity: 0.8,
    })
  );
  blob.userData.dynamic = true; // transparente: fica fora do merge
  blob.rotation.x = -Math.PI / 2;
  blob.position.y = 0.045;
  blob.scale.set(1, 1.55, 1); // alongada no sentido do kart
  blob.renderOrder = 3;
  g.add(blob);

  flattenByMaterial(body);
  // tubos cromados, placa e luz são finos demais para fazer falta na sombra
  for (const m of body.children) {
    if (m.isMesh && (m.material === CHROME || m.material === plate || m.material === brakeLight)) m.castShadow = false;
  }
  addShadowProxy(body);

  Object.assign(g.userData, { body, wheels, steerRing, brakeLight, flame });
  return g;
}

/** Uma roda completa: pneu de ombro redondo com friso claro e aro de 5 raios. */
function wheelProto({ r, width }) {
  const spin = new THREE.Group();
  const half = width / 2;
  const put = (geo, mat) => {
    const m = new THREE.Mesh(geo, mat);
    spin.add(m);
    return m;
  };

  const V = (a, b) => new THREE.Vector2(r * a, half * b);
  const profile = [
    V(0.6, -0.86), V(0.66, -0.98), V(0.8, -1.02), V(0.9, -0.97), V(0.965, -0.86), V(0.995, -0.68),
    V(1, -0.3), V(1, 0.3), V(0.995, 0.68), V(0.965, 0.86), V(0.9, 0.97), V(0.8, 1.02), V(0.66, 0.98), V(0.6, 0.86),
  ];
  const tyre = new THREE.LatheGeometry(profile, 24);
  put(tint(tyre, 0x1a1a1d).rotateZ(Math.PI / 2), BATCH.matte).castShadow = true;
  for (const s of [1, -1]) {
    put(tint(new THREE.TorusGeometry(r * 0.8, r * 0.018, 3, 22).scale(1, 1, 0.7), 0xe9e4d6).rotateY(Math.PI / 2).translate(s * half * 1.02, 0, 0), BATCH.matte);
    put(tint(new THREE.CylinderGeometry(r * 0.58, r * 0.58, 0.012, 14).rotateZ(Math.PI / 2), 0x0d0e10).translate(s * half * 0.5, 0, 0), BATCH.matte); // fundo escuro
    put(tint(new THREE.CylinderGeometry(r * 0.1, r * 0.12, half * 0.36, 6).rotateZ(-s * Math.PI / 2), 0x9aa3ad).translate(s * half * 0.86, 0, 0), BATCH.matte); // porca

    put(new THREE.TorusGeometry(r * 0.585, r * 0.05, 5, 20).rotateY(Math.PI / 2).translate(s * half * 0.92, 0, 0), RIM);
    put(new THREE.CylinderGeometry(r * 0.15, r * 0.2, half * 0.3, 12).rotateZ(-s * Math.PI / 2).translate(s * half * 0.72, 0, 0), RIM);
    for (let i = 0; i < 5; i++) {
      const spoke = new THREE.CylinderGeometry(r * 0.055, r * 0.11, r * 0.46, 5).scale(half * 0.18 / (r * 0.1), 1, 1);
      put(spoke.translate(0, r * 0.36, 0).rotateZ(-s * 0.1).translate(s * half * 0.76, 0, 0).rotateX((i / 5) * Math.PI * 2), RIM);
    }
  }
  return flattenByMaterial(spin);
}

/**
 * Desenha as rodas de todos os karts em quatro draw calls. Chame `sync` uma
 * vez por quadro, depois de posicionar os carros.
 */
export class WheelField {
  constructor(scene, cars) {
    this.cars = cars;
    this.sets = {};
    this.rims = null;
    for (const [type, spec] of Object.entries(WHEELS)) {
      this.sets[type] = wheelProto(spec).children.map((m) => {
        const inst = new THREE.InstancedMesh(m.geometry, m.material, cars.length * 2);
        inst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        inst.castShadow = m.castShadow;
        inst.frustumCulled = false; // as instâncias se espalham pela pista toda
        scene.add(inst);
        return inst;
      });
    }
  }

  /** Tinge os aros; só refaz quando alguém trocou de piloto. */
  paintRims() {
    const key = this.cars.map((c) => c.wheels[0].userData.rim).join();
    if (key === this.rims) return;
    this.rims = key;
    const color = new THREE.Color();
    for (const set of Object.values(this.sets)) for (const inst of set) {
      if (inst.material !== RIM) continue;
      this.cars.forEach((c, i) => {
        color.setHex(c.wheels[0].userData.rim);
        inst.setColorAt(i * 2, color);
        inst.setColorAt(i * 2 + 1, color);
      });
      inst.instanceColor.needsUpdate = true;
    }
  }

  sync() {
    this.paintRims();
    const n = { front: 0, rear: 0 };
    for (const c of this.cars) {
      c.mesh.updateMatrixWorld();
      for (const w of c.wheels) {
        const { type, spin } = w.userData;
        const i = n[type]++;
        for (const inst of this.sets[type]) inst.setMatrixAt(i, spin.matrixWorld);
      }
    }
    for (const set of Object.values(this.sets)) for (const inst of set) inst.instanceMatrix.needsUpdate = true;
  }
}

/** Placa redonda com o número do piloto. */
function numberMaterial(num) {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = '#15181d';
  g.beginPath(); g.arc(64, 64, 62, 0, Math.PI * 2); g.fill();
  g.fillStyle = '#f8f5ec';
  g.beginPath(); g.arc(64, 64, 55, 0, Math.PI * 2); g.fill();
  g.fillStyle = '#15181d';
  g.font = '900 78px "Segoe UI", system-ui, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(String(num), 64, 69);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  const m = new THREE.MeshStandardMaterial({ map: t, alphaTest: 0.5, roughness: 0.6 });
  m.addEventListener('dispose', () => t.dispose());
  return m;
}

/** Dois cones abertos para trás, claros na base e transparentes na ponta. */
function flameGeometry() {
  const P = [], C = [], I = [], N = 10, R = 4;
  for (const x of [0.45, -0.45]) {
    const base = P.length / 3;
    for (let i = 0; i <= R; i++) for (let j = 0; j <= N; j++) {
      const t = i / R, a = (j / N) * Math.PI * 2, r = 0.095 * (1 - t) * (1 + t * 1.6), k = (1 - t) * (1 - t);
      P.push(x + Math.cos(a) * r, Math.sin(a) * r, -t * 0.95);
      C.push(1.6 * (1 - t), 0.75 * k, 0.9 * k * k + 0.12 * (1 - t));
      if (i < R && j < N) {
        const b = base + i * (N + 1) + j;
        I.push(b, b + N + 1, b + 1, b + 1, b + N + 1, b + N + 2);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3));
  g.setIndex(I);
  return g;
}

const flameMaterial = () => new THREE.MeshBasicMaterial({
  vertexColors: true, transparent: true, blending: THREE.AdditiveBlending,
  depthWrite: false, side: THREE.DoubleSide,
});

let _blobTex = null;
function blobTexture() {
  if (_blobTex) return _blobTex;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0.0, 'rgba(0,0,0,0.85)');
  grad.addColorStop(0.55, 'rgba(0,0,0,0.35)');
  grad.addColorStop(1.0, 'rgba(0,0,0,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  _blobTex = new THREE.CanvasTexture(c);
  return _blobTex;
}
