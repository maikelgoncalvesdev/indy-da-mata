import * as THREE from 'three';
import { Sculpt, blend, dye, rgb, smooth, tint } from './sdf.js';
import { BATCH } from './meshutil.js';

/* ------------------------------------------------------------------ */
/* Pelagem                                                              */
/* ------------------------------------------------------------------ */

/**
 * Mapas quase brancos que multiplicam a cor dos vértices: riscos de pelo,
 * escamas, placas, penas e as pintas dos felinos. As manchas grandes (máscara,
 * focinho, ventre) não moram aqui, e sim na cor da própria malha.
 */
function coatTexture(coat) {
  const S = 512;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, S, S);
  /** Repete o desenho nas bordas para o mapa emendar consigo mesmo. */
  const tiled = (x, y, r, draw) => {
    for (const dx of [-S, 0, S]) for (const dy of [-S, 0, S]) {
      if (x + dx < -r || x + dx > S + r || y + dy < -r || y + dy > S + r) continue;
      g.save(); g.translate(x + dx, y + dy); draw(); g.restore();
    }
  };

  if (coat === 'escama' || coat === 'pena') {
    const w = coat === 'escama' ? 32 : 42.667, h = coat === 'escama' ? 25.6 : 32;
    for (let j = 0; j < S / h; j++) for (let i = 0; i < S / w; i++) {
      const x = (i + (j % 2) / 2) * w, y = j * h;
      const v = 0.82 + Math.random() * 0.18;
      tiled(x, y, w, () => {
        const gr = g.createLinearGradient(0, -h * 0.2, 0, h);
        gr.addColorStop(0, `rgba(255,255,255,${v * 0.5})`);
        gr.addColorStop(1, `rgba(0,0,0,${coat === 'escama' ? 0.2 : 0.12})`);
        g.fillStyle = gr;
        g.strokeStyle = 'rgba(0,0,0,0.26)';
        g.lineWidth = 2;
        g.beginPath();
        g.ellipse(0, 0, w * 0.52, h * 0.98, 0, 0, Math.PI);
        g.fill();
        g.stroke();
      });
    }
  } else if (coat === 'placa') {
    const w = 42.667, h = 32;
    for (let j = 0; j < 16; j++) for (let i = 0; i < 12; i++) {
      tiled((i + (j % 2) / 2) * w, j * h, w, () => {
        g.fillStyle = `rgba(0,0,0,${0.03 + Math.random() * 0.1})`;
        g.beginPath(); g.roundRect(-w / 2 + 2, -h / 2 + 2, w - 4, h - 4, 9); g.fill();
        g.strokeStyle = 'rgba(0,0,0,0.3)'; g.lineWidth = 2.4; g.stroke();
      });
    }
  } else {
    for (let i = 0; i < 9000; i++) {
      const x = Math.random() * S, y = Math.random() * S;
      const a = Math.PI / 2 + (Math.random() - 0.5) * 1.1, l = 7 + Math.random() * 10;
      g.strokeStyle = Math.random() < 0.55 ? 'rgba(0,0,0,0.075)' : 'rgba(255,255,255,0.2)';
      g.lineWidth = 1 + Math.random() * 0.8;
      g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke();
    }
  }

  if (coat === 'onca' || coat === 'jaguatirica') {
    // pintas espalhadas com distância mínima, para não se atropelarem
    const big = coat === 'onca';
    const gap = big ? 74 : 56, pts = [];
    for (let n = 0; n < 4000; n++) {
      const x = Math.random() * S, y = Math.random() * S;
      const ok = pts.every(([a, b]) => {
        const dx = Math.abs(a - x), dy = Math.abs(b - y);
        return Math.hypot(Math.min(dx, S - dx), Math.min(dy, S - dy)) > gap;
      });
      if (ok) pts.push([x, y]);
    }
    for (const [x, y] of pts) {
      const r = big ? 21 + Math.random() * 7 : 13 + Math.random() * 5;
      const rot = Math.random() * 6.28, n = 4 + ((Math.random() * 3) | 0);
      const blobs = Array.from({ length: n }, (_, i) => [(i / n) * 6.28 + Math.random() * 0.4, 0.75 + Math.random() * 0.4]);
      tiled(x, y, 50, () => {
        g.rotate(rot);
        if (!big) g.scale(1.75, 0.8);          // a jaguatirica tem pintas alongadas
        g.fillStyle = 'rgba(120,62,14,0.34)';  // miolo mais escuro que o pelo
        g.beginPath(); g.arc(0, 0, r, 0, 6.3); g.fill();
        g.fillStyle = 'rgba(20,12,7,0.9)';
        for (const [a, s] of blobs) {
          g.save();
          g.rotate(a); g.translate(r, 0);
          g.beginPath(); g.ellipse(0, 0, r * 0.3, r * 0.5 * s, 0, 0, 6.3); g.fill();
          g.restore();
        }
        if (big && blobs.length > 4) { g.beginPath(); g.arc(2, 1, 4.5, 0, 6.3); g.fill(); }
      });
    }
  }

  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  return t;
}

const _coats = new Map();
/** Material da pelagem: um por tipo, compartilhado por todos os bichos. */
function coatMaterial(coat) {
  if (!_coats.has(coat)) {
    const m = new THREE.MeshStandardMaterial({
      vertexColors: true, map: coatTexture(coat), roughness: coat === 'escama' ? 0.55 : 0.9,
    });
    m.userData.shared = true;
    _coats.set(coat, m);
  }
  return _coats.get(coat);
}

/* ------------------------------------------------------------------ */
/* Peças comuns a todas as cabeças                                      */
/* ------------------------------------------------------------------ */

const mesh = (geo, mat, cast = false) => {
  const m = new THREE.Mesh(geo, mat);
  m.castShadow = cast;
  return m;
};

/**
 * Globo com polo virado para +Z: pupila, íris com borda escura e esclera são
 * anéis da própria esfera, com fronteira nítida. `slit` < 1 afina a pupila.
 */
function eyeGeometry(r, iris, { pupil = 0.42, ring = 0.78, slit = 1, sclera = 0xf7f4ec } = {}) {
  const dark = rgb(iris).map((v) => v * 0.32);
  const bands = [
    [0, pupil, rgb(0x08080a), rgb(0x08080a)],
    [pupil, ring * 0.86, rgb(iris).map((v) => v * 0.7), rgb(iris)],
    [ring * 0.86, ring, dark, dark],
    [ring, 1.5, rgb(sclera), rgb(sclera)],
    [1.5, 2.6, rgb(sclera), rgb(sclera)],
  ];
  const N = 22, P = [], C = [], I = [], U = [];
  bands.forEach(([a0, a1, c0, c1], b) => {
    const base = P.length / 3;
    for (const [a, c, edge] of [[a0, c0, b], [a1, c1, b + 1]]) {
      for (let i = 0; i <= N; i++) {
        const t = (i / N) * Math.PI * 2;
        // só a fronteira da pupila é achatada na fenda
        const k = edge === 1 ? 1 / Math.hypot(Math.cos(t) / slit, Math.sin(t)) : 1;
        const s = Math.sin(a * k), z = Math.cos(a * k);
        P.push(s * Math.cos(t) * r, s * Math.sin(t) * r, z * r);
        C.push(...c);
        U.push(0, 0);
      }
    }
    for (let i = 0; i < N; i++) {
      const p = base + i, q = p + N + 1;
      I.push(p, q, p + 1, p + 1, q, q + 1);
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(P.map((v) => v / r), 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3));
  g.setIndex(I);
  return g;
}

/** Monta as peças de uma espécie em volta do crânio esculpido `s`. */
class HeadKit {
  constructor(animal, coat) {
    this.g = new THREE.Group();
    this.animal = animal;
    this.fur = coatMaterial(coat);
    this.s = new Sculpt({ color: animal.color });
    this.skin = this.s; // onde os óculos assentam (no tatu, o escudo)
  }

  /** Fecha a escultura e a transforma em malha. */
  finish(paint, { cell = 0.035, uv = 1.25, wrap = null } = {}) {
    this.g.add(mesh(this.s.mesh({ cell, uv, paint, wrap }), this.fur, true));
    return this.g;
  }

  /** Peça lisa (bico, dente, nariz) esculpida à parte. */
  part(build, { color, cell = 0.036, paint = null, batch = BATCH.gloss, cast = true } = {}) {
    const s = new Sculpt({ color });
    build(s);
    this.g.add(mesh(s.mesh({ cell, paint }), batch, cast));
  }

  /**
   * Par de olhos na direção `dir`. `gaze` 0 olha para onde a pele aponta, 1
   * para a frente; `lid` é quanto a pálpebra cobre e `tilt` a inclina para
   * dentro (olhar decidido) ou para fora (olhar manso).
   */
  eyes(dir, r, iris, { gaze = 0.78, sink = 0.36, lid = 0.8, tilt = 0.25, lidColor = this.animal.color, lower = 0, ...eye } = {}) {
    for (const sx of [1, -1]) {
      const { p, n } = this.s.at(sx * dir[0], dir[1], dir[2]);
      const e = new THREE.Group();
      e.position.copy(p).addScaledVector(n, -r * sink);
      const look = n.clone().lerp(new THREE.Vector3(0, 0.04, 1), gaze).normalize();
      e.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), look);
      e.add(mesh(eyeGeometry(r, iris, eye), BATCH.gloss));
      const glint = mesh(tint(new THREE.SphereGeometry(r * 0.17, 8, 6), 0xffffff), BATCH.gloss);
      glint.position.set(r * 0.3, r * 0.36, r * 0.86);
      e.add(glint);
      if (lid > 0) {
        const cap = mesh(tint(new THREE.SphereGeometry(r * 1.13, 18, 8, 0, Math.PI * 2, 0, lid), lidColor), BATCH.matte, true);
        cap.rotation.set(0.42, 0, sx * tilt, 'ZXY');
        e.add(cap);
      }
      if (lower > 0) {
        const cap = mesh(tint(new THREE.SphereGeometry(r * 1.1, 18, 6, 0, Math.PI * 2, 0, lower), lidColor), BATCH.matte);
        cap.rotation.x = Math.PI - 0.35;
        e.add(cap);
      }
      this.g.add(e);
    }
  }

  /** Nariz de couro: triângulo arredondado com duas narinas. */
  nose(y, r, color = 0x17130f, from = [0, 0, 0]) {
    const { p } = this.s.at(0, y, 1, from);
    this.part((s) => {
      s.ball([p.x, p.y + r * 0.12, p.z], [r * 1.15, r * 0.62, r * 0.6])
        .ball([p.x, p.y - r * 0.4, p.z - r * 0.04], [r * 0.55, r * 0.55, r * 0.5], { k: r * 0.7 })
        .ball([r * 0.62, p.y - r * 0.02, p.z + r * 0.62], [r * 0.24, r * 0.17, r * 0.3], { cut: true, k: r * 0.12, color: 0x050404 });
    }, { color, cell: Math.max(0.014, r * 0.27), cast: false });
    return p;
  }

  /** Traço fino assentado na pele, passando pelas direções dadas. */
  line(dirs, r = 0.011, color = 0x1a100c, from = [0, 0, 0], out = 0.002) {
    for (const sx of dirs.some((d) => d[0] !== 0) ? [1, -1] : [1]) {
      const pts = dirs.map(([x, y, z]) => {
        const { p, n } = this.s.at(sx * x, y, z, from);
        return p.addScaledVector(n, out);
      });
      this.g.add(mesh(tint(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 14, r, 5), color), BATCH.matte));
    }
  }

  whiskers(dir, len, color = 0xf5f1e6) {
    for (const sx of [1, -1]) for (let i = 0; i < 3; i++) {
      const { p, n } = this.s.at(sx * dir[0], dir[1] + (i - 1) * 0.09, dir[2]);
      const end = p.clone().addScaledVector(new THREE.Vector3(sx, 0.14 - i * 0.2, -0.25).normalize(), len);
      const mid = p.clone().lerp(end, 0.5).addScaledVector(n, len * 0.12);
      this.g.add(mesh(tint(new THREE.TubeGeometry(new THREE.QuadraticBezierCurve3(p, mid, end), 5, 0.0045, 3), color), BATCH.matte));
    }
  }

  /**
   * Óculos de aviador erguidos na testa, com a tira dando a volta no crânio.
   * É o que mostra a cor da equipe para quem vem atrás.
   */
  goggles(color, { y = 0.62, z = 0.72, back = -0.12, r = 0.115, spread = 0.36, width = 0.042 } = {}) {
    const N = 40, ROWS = 5, P = [], U = [], I = [], up = new THREE.Vector3();
    const len = Math.hypot(y, z), fy = y / len, fz = z / len, bl = Math.hypot(back, 1);
    for (let i = 0; i <= N; i++) {
      const a = (i / N) * Math.PI * 2;
      // plano inclinado: passa pelos óculos na frente e pela nuca atrás
      const w = (1 + Math.cos(a)) / 2;
      const { p } = this.skin.at(Math.sin(a), fy * w + (back / bl) * (1 - w), fz * w - (1 - w) / bl);
      up.set(0, fz + 1 / bl, back / bl - fy).normalize();
      for (let j = 0; j < ROWS; j++) {
        const k = (j / (ROWS - 1)) * 2 - 1;
        const { p: q, n } = this.skin.at(...p.clone().addScaledVector(up, k * width).toArray());
        q.addScaledVector(n, Math.abs(k) === 1 ? 0.002 : 0.02);
        P.push(q.x, q.y, q.z);
        U.push(0, 0);
      }
      if (i < N) for (let j = 0; j < ROWS - 1; j++) {
        const b = i * ROWS + j;
        I.push(b, b + ROWS, b + 1, b + 1, b + ROWS, b + ROWS + 1);
      }
    }
    const strap = new THREE.BufferGeometry();
    strap.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
    strap.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2));
    strap.setIndex(I);
    strap.computeVertexNormals();
    const band = mesh(tint(strap, color), BATCH.matte, true);
    band.name = 'strap';
    this.g.add(band);

    for (const sx of [1, -1]) {
      const { p, n } = this.skin.at(sx * spread, y, z);
      const cup = new THREE.Group();
      cup.position.copy(p).addScaledVector(n, 0.012);
      cup.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), n);
      const rim = mesh(tint(new THREE.TorusGeometry(r, r * 0.27, 8, 22), 0x23262c), BATCH.gloss, true);
      rim.scale.y = 0.86;
      const lens = mesh(tint(new THREE.SphereGeometry(r * 1.02, 18, 6, 0, Math.PI * 2, 0, Math.PI / 2).rotateX(Math.PI / 2), 0x2f6f9e), BATCH.gloss);
      lens.scale.set(1, 0.86, 0.38);
      cup.add(rim, lens);
      this.g.add(cup);
    }
  }
}

/* ------------------------------------------------------------------ */
/* As espécies. Tudo olha para +Z e gira em torno da origem.            */
/* ------------------------------------------------------------------ */

const CREAM = rgb(0xf6e7c8);
const WHITE = rgb(0xf7f3ea);
const BLACK = rgb(0x17130f);

/** Felinos: crânio largo, focinho curto e quadrado, orelhas redondas. */
function feline(k, big) {
  const { s, animal } = k;
  const c = animal.color;
  s.ball([0, 0.04, -0.06], [0.44, 0.4, 0.42])
    .ball([0.23, -0.1, 0.1], [0.22, 0.2, 0.23], { k: 0.12 })              // maçãs
    .ball([0, -0.17, 0.14], [big ? 0.31 : 0.26, 0.17, 0.27], { k: 0.14 }) // mandíbula
    .limb([0, 0.1, 0.2], [0, 0.0, big ? 0.47 : 0.4], 0.17, big ? 0.135 : 0.115, { k: 0.14 })
    .ball([0.17, 0.19, 0.27], [0.13, 0.06, 0.1], { k: 0.09, rot: [0, 0.3, -0.25] }) // sobrancelhas
    .ball([big ? 0.092 : 0.08, -0.1, big ? 0.47 : 0.4], [big ? 0.14 : 0.118, big ? 0.115 : 0.095, 0.13], { k: 0.05, color: 0xf6e7c8 })
    .ball([0, -0.225, big ? 0.4 : 0.34], [0.12, 0.075, 0.12], { k: 0.07, color: 0xf6e7c8 });
  const er = big ? 0.135 : 0.155, eh = big ? 0.15 : 0.2;
  s.ball([0.3, 0.38, -0.1], [er, eh, 0.06], { k: 0.06, rot: [-0.15, 0.35, -0.42], soft: true })
    .ball([0.31, 0.39, -0.045], [er * 0.62, eh * 0.66, 0.05], { cut: true, k: 0.03, rot: [-0.15, 0.35, -0.42], color: 0xe9b9a0, soft: true });
  const nose = k.nose(big ? -0.02 : -0.03, big ? 0.075 : 0.06, big ? 0xb0625a : 0xd98880);
  k.line([[0, nose.y - 0.06, nose.z], [0, nose.y - 0.13, nose.z]], 0.01);
  k.line([[0, nose.y - 0.125, nose.z], [0.09, nose.y - 0.17, nose.z - 0.03], [0.2, nose.y - 0.14, nose.z - 0.13]], 0.011);
  k.eyes([0.42, 0.21, 0.86], big ? 0.108 : 0.12, big ? 0xe8ab1e : 0xb5802a, { tilt: 0.34, lid: big ? 0.92 : 0.8 });
  k.whiskers([0.36, -0.2, 0.9], big ? 0.34 : 0.3);
  k.goggles(animal.paint, { y: 0.86, z: 0.5 });
  const nape = rgb(c).map((v) => v * 0.78);
  return k.finish((col, x, y, z, n) => {
    const ax = Math.abs(x);
    blend(col, CREAM, smooth(-0.02, -0.2, y) * smooth(-0.2, 0.15, z) * 0.95);                 // papo
    blend(col, WHITE, smooth(0.075, 0.045, Math.hypot(ax - 0.19, y - 0.235)) * smooth(0.1, 0.25, z) * 0.85); // mancha sobre o olho
    blend(col, nape, smooth(0.1, 0.4, y) * smooth(0.05, -0.35, z));
    if (y > 0.4 && z < -0.12 && ax > 0.2) blend(col, BLACK, 0.85);                            // verso da orelha
    if (!big) { // riscos do canto do olho até a nuca
      for (const [a, b] of [[0.1, 0.02], [-0.03, -0.12]]) {
        const l = a + (b - a) * smooth(0.35, -0.1, z);
        blend(col, BLACK, smooth(0.028, 0.014, Math.abs(y - l)) * smooth(0.24, 0.29, ax) * smooth(-0.25, -0.1, z));
      }
      blend(col, BLACK, smooth(0.024, 0.01, Math.abs(ax - 0.1 - y * 0.12)) * smooth(0.24, 0.32, y) * 0.9);
    }
  }, { wrap: [0, 0.5, -0.87], cell: 0.033 });
}

const BUILD = {
  onca: (k) => feline(k, true),
  jaguatirica: (k) => feline(k, false),

  /** Macaco-prego: capuz escuro, topete e cara clara em coração. */
  macaco(k) {
    const { s, animal } = k;
    s.ball([0, 0.06, -0.06], [0.42, 0.42, 0.42])
      .ball([0.17, 0.13, 0.27], [0.15, 0.07, 0.09], { k: 0.08 })             // arcada
      .ball([0.16, -0.08, 0.22], [0.17, 0.16, 0.15], { k: 0.1 })
      .ball([0, -0.13, 0.33], [0.2, 0.145, 0.15], { k: 0.09 })               // focinho
      .ball([0, -0.25, 0.24], [0.15, 0.09, 0.13], { k: 0.08 })
      .ball([0, 0.02, 0.4], [0.06, 0.07, 0.05], { k: 0.05 })                 // nariz chato
      .ball([0.032, -0.03, 0.46], [0.017, 0.013, 0.04], { cut: true, k: 0.01, color: 0x1a0f0a });
    for (const [x, z, h] of [[0.13, 0.05, 0.2], [0.1, -0.08, 0.16], [0.02, 0.0, 0.18]]) {
      s.limb([x, 0.4, z], [x * 1.7, 0.4 + h, z - 0.05], 0.09, 0.025, { k: 0.08, soft: true });
    }
    s.ball([0.43, 0.02, -0.02], [0.055, 0.14, 0.12], { k: 0.04, rot: [0, -0.35, 0], color: 0xd9a57c, soft: true })
      .ball([0.47, 0.02, 0.02], [0.04, 0.09, 0.075], { cut: true, k: 0.03, rot: [0, -0.35, 0], color: 0xb9785a, soft: true });
    k.eyes([0.33, 0.2, 0.9], 0.088, 0x7a4a1e, { gaze: 0.85, lid: 0.72, tilt: 0.1, lidColor: 0xd9a57c });
    k.line([[0, -0.36, 0.95], [0.16, -0.36, 0.9], [0.32, -0.27, 0.8]], 0.012, 0x5a2d1c);
    k.goggles(animal.paint, { y: 0.72, z: 0.66, back: 0.0 });
    const face = rgb(0xe8bd94), cap = rgb(0x2b1a10), cheek = rgb(0xc79a63);
    return k.finish((c, x, y, z) => {
      const ax = Math.abs(x);
      const heart = Math.hypot(ax - 0.12, (y - 0.06) * 0.95);   // dois círculos formam o coração
      const f = Math.min(heart / 0.23, Math.hypot(ax, y + 0.14) / 0.27);
      blend(c, cheek, smooth(0.0, -0.16, y) * 0.7);
      blend(c, cap, smooth(0.16, 0.24, y - ax * 0.12) * (ax > 0.4 && y < 0.2 ? 0 : 1));
      blend(c, cap, smooth(0.34, 0.39, ax) * smooth(-0.3, -0.1, y) * smooth(0.12, 0.0, z) * (ax < 0.42 ? 1 : 0));
      blend(c, face, smooth(1.08, 0.94, f) * smooth(0.02, 0.14, z));
    });
  },

  /** Quati: focinho de mangueira arrebitado e máscara listrada. */
  quati(k) {
    const { s, animal } = k;
    s.ball([0, 0.05, -0.1], [0.36, 0.34, 0.36])
      .ball([0.18, -0.06, 0.06], [0.18, 0.17, 0.2], { k: 0.1 })
      .limb([0, 0.0, 0.12], [0, -0.05, 0.52], 0.21, 0.105, { k: 0.14 })
      .limb([0, -0.05, 0.5], [0, 0.03, 0.76], 0.1, 0.068, { k: 0.06 })
      .limb([0, -0.14, 0.2], [0, -0.13, 0.52], 0.12, 0.06, { k: 0.07 })
      .ball([0.15, 0.16, 0.17], [0.11, 0.06, 0.1], { k: 0.08 })
      .ball([0.27, 0.32, -0.14], [0.11, 0.12, 0.055], { k: 0.04, rot: [-0.1, 0.3, -0.5], soft: true, color: 0xf4e6cd })
      .ball([0.275, 0.325, -0.09], [0.072, 0.08, 0.045], { cut: true, k: 0.02, rot: [-0.1, 0.3, -0.5], soft: true, color: 0x5b382a });
    k.nose(0.05, 0.072);
    k.eyes([0.5, 0.28, 0.8], 0.088, 0x5a3418, { gaze: 0.6, lid: 0.75, tilt: 0.2, lidColor: 0x3b2417 });
    k.line([[0.05, -0.27, 0.9], [0.12, -0.24, 0.8], [0.26, -0.2, 0.62]], 0.01);
    k.whiskers([0.16, -0.1, 0.95], 0.24, 0x2a1a12);
    k.goggles(animal.paint, { y: 0.9, z: 0.4, r: 0.1, spread: 0.36 });
    const dark = rgb(0x32201a), pale = rgb(0xf4e6cd);
    return k.finish((c, x, y, z) => {
      const ax = Math.abs(x);
      blend(c, pale, smooth(-0.08, -0.16, y) * smooth(-0.1, 0.1, z) * 0.95);                    // garganta
      blend(c, dark, smooth(0.14, 0.3, z) * smooth(-0.12, -0.04, y));                           // focinho escuro
      blend(c, pale, smooth(0.035, 0.018, Math.abs(ax - 0.075)) * smooth(0.14, 0.2, z) * smooth(0.46, 0.38, z) * smooth(0.02, 0.07, y));
      for (const [ex, ey, ez, r] of [[0.17, 0.235, 0.17, 0.06], [0.25, 0.03, 0.17, 0.055]]) {   // manchas em volta do olho
        blend(c, pale, smooth(r, r * 0.65, Math.hypot(ax - ex, y - ey, (z - ez) * 0.7)));
      }
    });
  },

  /** Tucano-toco: cabeça pequena, papo branco e o bico que é meio bicho. */
  tucano(k) {
    const { s, animal } = k;
    s.ball([0, 0.04, -0.06], [0.36, 0.37, 0.38])
      .ball([0, -0.16, 0.0], [0.29, 0.24, 0.29], { k: 0.14 })
      .ball([0, 0.02, 0.22], [0.2, 0.2, 0.16], { k: 0.12 });
    for (const [x, y, z] of [[0, 0.4, -0.2], [0.07, 0.38, -0.3]]) s.limb([x, y - 0.06, z + 0.06], [x * 1.6, y + 0.05, z - 0.16], 0.07, 0.015, { k: 0.06, soft: true });
    const orange = rgb(0xff8a12), red = rgb(0xd8421a), tip = rgb(0x120e0c), yellow = rgb(0xffc21f);
    const paint = (c, x, y, z) => {
      const top = smooth(-0.02, 0.18, y + (z - 0.3) * 0.34);
      blend(c, yellow, top * 0.85);
      blend(c, red, smooth(0.1, -0.06, y + (z - 0.3) * 0.34) * 0.55);
      const end = (z - 0.86) + (y + 0.16) * 0.55;               // ponta preta em diagonal
      blend(c, tip, smooth(-0.015, 0.015, end));
      blend(c, tip, smooth(0.335, 0.315, z));                   // aro preto na base
    };
    k.part((b) => { // maxila: lâmina alta, arqueada até a ponta em gancho
      b.ball([0, 0.06, 0.36], [0.135, 0.185, 0.14])
        .limb([0, 0.075, 0.38], [0, 0.045, 0.68], 0.135, 0.12, { k: 0.1 })
        .limb([0, 0.045, 0.68], [0, -0.05, 0.94], 0.12, 0.072, { k: 0.06 })
        .limb([0, -0.05, 0.94], [0, -0.14, 1.02], 0.07, 0.028, { k: 0.04 });
    }, { color: 0xff8a12, paint, cell: 0.026 });
    k.part((b) => {
      b.limb([0, -0.08, 0.32], [0, -0.095, 0.66], 0.105, 0.075).limb([0, -0.095, 0.66], [0, -0.125, 0.92], 0.075, 0.03, { k: 0.05 });
    }, { color: 0xe2641a, paint, cell: 0.026 });
    k.eyes([0.7, 0.22, 0.62], 0.082, 0x2450b0, { gaze: 0.4, lid: 0.55, tilt: 0.1, lidColor: 0x2f7fd0 });
    k.goggles(animal.paint, { y: 0.9, z: 0.42, r: 0.1, spread: 0.38, back: 0.05 });
    const skin = rgb(0xff9a2b), blue = rgb(0x2f7fd0), orangeRed = orange;
    return k.finish((c, x, y, z) => {
      const ax = Math.abs(x);
      const bib = Math.hypot(ax * 0.9, (y + 0.2) * 1.05, z - 0.2);
      blend(c, WHITE, smooth(0.31, 0.28, bib));
      blend(c, orangeRed, smooth(-0.31, -0.35, y) * smooth(0, 0.12, z));
      const e = Math.hypot(y - 0.115, (z - 0.17) * 0.9);
      if (ax > 0.17) { blend(c, skin, smooth(0.165, 0.145, e)); blend(c, blue, smooth(0.1, 0.085, e)); }
    });
  },

  /** Arara-canindé: testa verde, face nua riscada e bico em gancho. */
  arara(k) {
    const { s, animal } = k;
    s.ball([0, 0.05, -0.06], [0.39, 0.41, 0.41])
      .ball([0, -0.12, 0.05], [0.33, 0.27, 0.32], { k: 0.15 })
      .ball([0, 0.1, 0.22], [0.25, 0.23, 0.17], { k: 0.12 });
    for (const [x, z, h] of [[0, -0.18, 0.2], [0.09, -0.24, 0.17], [0.0, -0.34, 0.14]]) {
      s.limb([x, 0.36, z], [x * 1.5, 0.4 + h, z - 0.2], 0.085, 0.02, { k: 0.06, soft: true });
    }
    k.part((b) => { // maxila em foice sobre a mandíbula curta
      b.ball([0, 0.06, 0.36], [0.155, 0.19, 0.13])
        .limb([0, 0.08, 0.42], [0, -0.02, 0.56], 0.145, 0.115, { k: 0.08 })
        .limb([0, -0.02, 0.56], [0, -0.17, 0.59], 0.11, 0.065, { k: 0.05 })
        .limb([0, -0.17, 0.59], [0, -0.28, 0.54], 0.062, 0.018, { k: 0.03 });
    }, { color: 0x1b1a1d, cell: 0.024 });
    k.part((b) => { b.ball([0, -0.16, 0.38], [0.12, 0.1, 0.12]).limb([0, -0.16, 0.4], [0, -0.13, 0.49], 0.085, 0.045, { k: 0.05 }); }, { color: 0x2a282c });
    k.eyes([0.62, 0.24, 0.72], 0.08, 0xf2d13a, { gaze: 0.35, pupil: 0.36, lid: 0.55, tilt: 0.18, lidColor: 0xf7f3ea });
    k.goggles(animal.paint, { y: 0.92, z: 0.36, r: 0.1, spread: 0.36, back: 0.05 });
    // filetes de peninhas na face branca
    for (const [y0, y1] of [[0.0, 0.03], [-0.09, -0.08], [-0.18, -0.2], [-0.27, -0.33]]) k.line([[0.62, y0, 0.72], [0.74, (y0 + y1) / 2 - 0.02, 0.58], [0.86, y1, 0.42]], 0.0045, 0x2c5a34);
    const green = rgb(0x5fae3a), yellow = rgb(0xffc422), dark = rgb(0x18171a);
    return k.finish((c, x, y, z) => {
      const ax = Math.abs(x);
      blend(c, green, smooth(0.2, 0.32, z + y * 0.35) * smooth(0.12, 0.2, y));
      blend(c, yellow, smooth(-0.1, -0.2, y + Math.max(0, -z) * 0.6));
      const face = Math.hypot((y - 0.02) * 0.95, (z - 0.2) * 1.05);
      if (ax > 0.1) blend(c, WHITE, smooth(0.235, 0.215, face));
      blend(c, dark, smooth(0.03, 0.015, Math.abs(Math.hypot(y + 0.05, z - 0.16) - 0.28)) * smooth(-0.12, -0.2, y));
    });
  },

  /** Capivara: tijolo comprido, narinas no alto e cara de quem não tem pressa. */
  capivara(k) {
    const { s, animal } = k;
    s.ball([0, 0.04, -0.12], [0.36, 0.34, 0.38])
      .ball([0, -0.05, 0.1], [0.32, 0.3, 0.32], { k: 0.16 })
      .ball([0.05, -0.05, 0.4], [0.23, 0.235, 0.22], { k: 0.16 })           // focinho quadradão
      .ball([0.1, 0.07, 0.5], [0.12, 0.09, 0.1], { k: 0.08 })
      .ball([0.09, -0.15, 0.55], [0.12, 0.1, 0.08], { k: 0.05 })            // lábio partido
      .ball([0, -0.25, 0.36], [0.17, 0.1, 0.19], { k: 0.09 })
      .ball([0.23, 0.2, 0.08], [0.11, 0.075, 0.13], { k: 0.08 })
      .ball([0.085, 0.085, 0.605], [0.032, 0.022, 0.04], { cut: true, k: 0.02, color: 0x140b07 })
      .ball([0.26, 0.33, -0.2], [0.085, 0.1, 0.05], { k: 0.04, rot: [-0.3, 0.7, -0.45], soft: true })
      .ball([0.285, 0.34, -0.165], [0.055, 0.066, 0.04], { cut: true, k: 0.02, rot: [-0.3, 0.7, -0.45], soft: true, color: 0x3a2114 });
    k.line([[0, 0.0, 1], [0, -0.16, 1]], 0.01);
    k.line([[0, -0.25, 1], [0.14, -0.33, 0.95], [0.34, -0.28, 0.8]], 0.012);
    k.part((b) => b.ball([0.026, -0.225, 0.585], [0.027, 0.05, 0.016]), { color: 0xf3e3b8, cell: 0.012, cast: false });
    k.eyes([0.74, 0.46, 0.5], 0.072, 0x3a2012, { gaze: 0.45, lid: 1.12, tilt: -0.12 });
    k.whiskers([0.38, -0.12, 0.92], 0.2, 0x2f1c10);
    k.goggles(animal.paint, { y: 0.95, z: 0.02, r: 0.1, spread: 0.3, back: 0.1 });
    const dark = rgb(0x4e2f1a);
    return k.finish((c, x, y, z) => {
      blend(c, dark, smooth(0.42, 0.62, z) * smooth(-0.24, 0.0, y) * 0.8);
      blend(c, dark, smooth(0.15, 0.35, y) * smooth(0.0, -0.3, z) * 0.45);
      blend(c, CREAM, smooth(-0.2, -0.34, y) * 0.35);
    });
  },

  /** Tatu: escudo de placas na testa, orelhas de tubo e focinho fino. */
  tatu(k) {
    const { s, animal } = k;
    s.ball([0, 0.02, -0.1], [0.34, 0.32, 0.36])
      .limb([0, -0.02, 0.1], [0, -0.09, 0.58], 0.24, 0.085, { k: 0.12 })
      .ball([0.16, -0.07, 0.08], [0.17, 0.16, 0.19], { k: 0.09 })
      .limb([0, -0.15, 0.2], [0, -0.14, 0.5], 0.11, 0.05, { k: 0.06 })
      .limb([0.17, 0.24, -0.2], [0.25, 0.62, -0.28], 0.075, 0.045, { k: 0.05, soft: true })
      .limb([0.18, 0.32, -0.13], [0.26, 0.61, -0.2], 0.045, 0.028, { cut: true, k: 0.02, color: 0xd99f8a, soft: true });
    // o escudo é uma casca à parte, com espessura e borda à vista
    const shield = new Sculpt({ color: 0x7d6a50 });
    shield.ball([0, 0.075, -0.09], [0.36, 0.315, 0.385]).limb([0, 0.07, 0.1], [0, -0.015, 0.44], 0.225, 0.095, { k: 0.12 })
      .ball([0, -0.42, 0.36], [0.8, 0.52, 0.72], { cut: true, k: 0.03 }); // desce pela nuca
    const seam = rgb(0x4b3d2c);
    k.g.add(mesh(shield.mesh({
      cell: 0.032,
      uv: 1.5,
      paint: (c, x, y, z) => { // cintas da nuca
        const band = Math.abs((((y + 0.3) / 0.105) % 1 + 1) % 1 - 0.5);
        blend(c, seam, smooth(0.36, 0.46, band) * smooth(0.1, 0.0, y + z * 0.4) * 0.9);
      },
    }), k.fur, true));
    k.skin = shield;
    k.nose(-0.13, 0.052, 0xc07f74);
    k.eyes([0.62, 0.06, 0.78], 0.078, 0x2a1a10, { gaze: 0.55, lid: 0.6, tilt: 0.15, lidColor: 0xb79f80 });
    k.line([[0.05, -0.31, 0.92], [0.12, -0.3, 0.8], [0.27, -0.26, 0.6]], 0.01);
    k.goggles(animal.paint, { y: 0.82, z: 0.55, r: 0.1, spread: 0.32, back: 0.05 });
    const pink = rgb(0xd9ab95);
    return k.finish((c, x, y, z) => {
      blend(c, pink, smooth(0.38, 0.58, z) * 0.85);
      blend(c, CREAM, smooth(-0.1, -0.24, y) * 0.5);
    }, { uv: 1.5 });
  },

  /** Jacaré: focinho largo e chato, olhos em torres, dentes e escudos. */
  reptil(k) {
    const { s, animal } = k;
    s.ball([0, 0.0, -0.14], [0.37, 0.25, 0.36])
      .ball([0.2, -0.06, 0.0], [0.2, 0.17, 0.26], { k: 0.1 })
      .limb([0.1, 0.0, 0.1], [0.1, -0.03, 0.62], 0.155, 0.1, { k: 0.12 })
      .ball([0, -0.0, 0.64], [0.2, 0.1, 0.13], { k: 0.08 })
      .ball([0.065, 0.085, 0.68], [0.055, 0.04, 0.06], { k: 0.04 })
      .ball([0.07, 0.115, 0.7], [0.018, 0.02, 0.022], { cut: true, k: 0.01, color: 0x10160d })
      .ball([0.185, 0.2, 0.0], [0.125, 0.125, 0.16], { k: 0.07 })
      .ball([0, -0.2, 0.42], [0.6, 0.115, 0.62], { cut: true, k: 0.02, color: 0xc9655c }); // céu da boca
    k.part((b) => { // mandíbula, um pouco aberta
      b.ball([0, -0.19, -0.1], [0.28, 0.13, 0.26]).limb([0.09, -0.21, 0.05], [0.075, -0.3, 0.6], 0.125, 0.07, { k: 0.12 })
        .ball([0, -0.13, 0.42], [0.13, 0.11, 0.36], { cut: true, k: 0.03, color: 0xd9766c });
    }, { color: 0xc9cf8a, batch: k.fur, cell: 0.028 });
    k.part((b) => { // língua
      b.ball([0, -0.215, 0.28], [0.09, 0.04, 0.24]);
    }, { color: 0xe0857c, cast: false });
    const tooth = (x, y, z, h, up) => {
      for (const sx of [1, -1]) {
        const t = mesh(tint(new THREE.ConeGeometry(h * 0.36, h, 6), 0xfbf6e2), BATCH.gloss);
        t.position.set(sx * x, y, z);
        if (!up) t.rotation.x = Math.PI;
        k.g.add(t);
      }
    };
    [[0.2, 0.2, 0.06], [0.215, 0.32, 0.085], [0.2, 0.44, 0.06], [0.195, 0.55, 0.075], [0.16, 0.67, 0.07], [0.06, 0.74, 0.055]]
      .forEach(([x, z, h]) => tooth(x, -0.09 - h / 2, z, h, false));
    [[0.17, 0.26, 0.055], [0.165, 0.38, 0.06], [0.15, 0.49, 0.055], [0.125, 0.6, 0.065], [0.045, 0.655, 0.05]]
      .forEach(([x, z, h]) => tooth(x, -0.235 - (z - 0.2) * 0.1 + h * 0.4, z, h, true));
    // escudos dorsais em duas fileiras, da testa à nuca
    for (let i = 0; i < 6; i++) for (const sx of [1, -1]) {
      const { p, n } = s.at(sx * (0.22 + (i > 2 ? 0.05 : 0)), 0.95 - i * 0.24, -0.35 - i * 0.26);
      const sc = mesh(tint(new THREE.ConeGeometry(0.06, 0.11, 4).scale(0.55, 1, 1.25), 0x2c5a26), BATCH.matte, true);
      sc.position.copy(p).addScaledVector(n, 0.025);
      sc.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), n);
      k.g.add(sc);
    }
    for (const sx of [1, -1]) { // olho dourado de fenda, no alto da torre
      const e = new THREE.Group();
      e.position.set(sx * 0.225, 0.225, 0.075);
      e.rotation.set(-0.08, sx * 0.55, 0);
      e.add(mesh(eyeGeometry(0.088, 0xf0c22c, { pupil: 0.6, ring: 1.05, slit: 0.3, sclera: 0xc79a1c }), BATCH.gloss));
      const lid = mesh(tint(new THREE.SphereGeometry(0.1, 16, 8, 0, Math.PI * 2, 0, 1.1), 0x2f6a2b), k.fur, true);
      lid.rotation.set(0.35, 0, sx * -0.35, 'ZXY');
      e.add(lid);
      k.g.add(e);
    }
    k.goggles(animal.paint, { y: 0.9, z: -0.42, r: 0.085, spread: 0.34, back: -0.35 });
    const belly = rgb(0xd5d99a), dark = rgb(0x285a24);
    return k.finish((c, x, y, z) => {
      blend(c, belly, smooth(-0.04, -0.12, y) * 0.9);
      const bars = Math.sin(z * 24 + Math.sin(x * 9) * 0.8);
      blend(c, dark, smooth(0.25, 0.8, bars) * smooth(0.0, 0.1, y) * 0.55);
    }, { uv: 1.6 });
  },

  /** Lobo-guará: orelhas enormes, focinho preto e crina escura na nuca. */
  canideo(k) {
    const { s, animal } = k;
    s.ball([0, 0.04, -0.1], [0.35, 0.33, 0.35])
      .ball([0.2, -0.08, 0.02], [0.18, 0.17, 0.19], { k: 0.1 })
      .limb([0.29, -0.1, -0.04], [0.4, -0.25, -0.16], 0.11, 0.02, { k: 0.08 })  // tufos da bochecha
      .limb([0, 0.02, 0.12], [0, -0.06, 0.6], 0.2, 0.082, { k: 0.12 })
      .limb([0, -0.13, 0.15], [0, -0.14, 0.52], 0.11, 0.055, { k: 0.06 })
      .ball([0.14, 0.17, 0.17], [0.11, 0.05, 0.1], { k: 0.07, rot: [0, 0.2, -0.3] })
      .ball([0.27, 0.46, -0.13], [0.15, 0.31, 0.065], { k: 0.06, rot: [-0.08, 0.3, -0.24], soft: true })
      .limb([0.3, 0.6, -0.13], [0.37, 0.8, -0.14], 0.075, 0.02, { k: 0.06, soft: true })
      .ball([0.285, 0.48, -0.065], [0.098, 0.25, 0.06], { cut: true, k: 0.03, rot: [-0.08, 0.3, -0.24], color: 0xfbf4e8, soft: true });
    for (let i = 0; i < 7; i++) s.limb([0, 0.33 - i * 0.09, -0.25 - Math.min(i, 3) * 0.045], [0, 0.43 - i * 0.105, -0.45 - Math.min(i, 3) * 0.045], 0.1, 0.03, { k: 0.05, color: 0x17130f, soft: true });
    k.nose(-0.05, 0.07);
    k.line([[0.04, -0.27, 0.95], [0.12, -0.25, 0.8], [0.28, -0.2, 0.58]], 0.011);
    k.eyes([0.48, 0.24, 0.82], 0.088, 0xd98a1e, { gaze: 0.7, tilt: 0.4, lid: 0.85 });
    k.whiskers([0.2, -0.12, 0.95], 0.22, 0x17130f);
    k.goggles(animal.paint, { y: 0.88, z: 0.46, r: 0.1, spread: 0.31 });
    return k.finish((c, x, y, z) => {
      const ax = Math.abs(x);
      blend(c, WHITE, smooth(-0.09, -0.17, y) * smooth(-0.2, 0.0, z));                       // garganta
      blend(c, WHITE, smooth(0.06, 0.035, Math.hypot(ax - 0.13, y - 0.235)) * smooth(0.1, 0.2, z) * 0.7);
      blend(c, BLACK, smooth(0.33, 0.43, z + Math.abs(y) * 0.2) * smooth(-0.17, -0.1, y));   // focinho
      if (y > 0.35 && z < -0.1) blend(c, rgb(0x6b2a12), smooth(0.35, 0.75, y) * 0.8);
    });
  },

  /** Tamanduá-bandeira: tubo comprido, olho miúdo e a faixa preta. */
  tamandua(k) {
    const { s, animal } = k;
    s.ball([0, 0.04, -0.12], [0.33, 0.32, 0.36])
      .limb([0, 0.02, 0.0], [0, -0.06, 0.45], 0.27, 0.15, { k: 0.12 })
      .limb([0, -0.06, 0.45], [0, -0.2, 1.0], 0.15, 0.072, { k: 0.08 })
      .ball([0, -0.205, 1.02], [0.078, 0.07, 0.07], { k: 0.04, color: 0x1b181b })
      .ball([0.03, -0.185, 1.085], [0.014, 0.014, 0.02], { cut: true, k: 0.008, color: 0x000000 })
      .ball([0.27, 0.27, -0.16], [0.085, 0.1, 0.045], { k: 0.04, rot: [-0.1, 0.4, -0.5], soft: true })
      .ball([0.28, 0.275, -0.12], [0.055, 0.066, 0.035], { cut: true, k: 0.02, rot: [-0.1, 0.4, -0.5], soft: true, color: 0x2a262b });
    for (let i = 0; i < 7; i++) s.limb([0, 0.31 - i * 0.085, -0.27 - Math.min(i, 3) * 0.05], [0, 0.4 - i * 0.1, -0.45 - Math.min(i, 3) * 0.05], 0.085, 0.025, { k: 0.05, color: 0x2b282d, soft: true });
    k.g.add(mesh(tint(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([ // língua
      new THREE.Vector3(0, -0.235, 1.04), new THREE.Vector3(0.01, -0.27, 1.17), new THREE.Vector3(0.05, -0.23, 1.29),
    ]), 10, 0.015, 6), 0xe07a8a), BATCH.gloss));
    k.eyes([0.62, 0.16, 0.76], 0.066, 0x2b1c14, { gaze: 0.55, lid: 0.7, tilt: 0.1 });
    k.goggles(animal.paint, { y: 0.92, z: 0.38, r: 0.1, spread: 0.33 });
    const pale = rgb(0xd9d4cb), dark = rgb(0x1f1c20);
    return k.finish((c, x, y, z) => {
      const ax = Math.abs(x);
      blend(c, pale, smooth(0.15, 0.55, z) * 0.45);
      blend(c, dark, smooth(0.96, 1.0, z));
      const band = y + 0.15 + z * 0.75;                        // da garganta ao ombro
      const w = smooth(0.12, 0.24, ax + Math.max(0, -y) * 0.5);
      blend(c, pale, smooth(0.13, 0.11, Math.abs(band)) * w);
      blend(c, dark, smooth(0.085, 0.065, Math.abs(band)) * w);
    });
  },

  /** Preguiça: cara chata e clara, tarja nos olhos e sorriso permanente. */
  preguica(k) {
    const { s, animal } = k;
    s.ball([0, 0.03, -0.06], [0.42, 0.39, 0.38])
      .ball([0, -0.03, 0.17], [0.34, 0.29, 0.2], { k: 0.12 })
      .ball([0, -0.08, 0.34], [0.14, 0.1, 0.1], { k: 0.08 })
      .ball([0.2, -0.15, 0.15], [0.16, 0.13, 0.17], { k: 0.1 });
    // pelo comprido e escorrido em mechas, com franja
    for (let i = 0; i < 9; i++) {
      const a = 0.55 + i * 0.29, x = Math.sin(a), z = Math.cos(a);
      s.limb([x * 0.33, 0.12, z * 0.32 - 0.07], [x * 0.47, -0.27 - (i % 2) * 0.07, z * 0.43 - 0.09], 0.1, 0.022, { k: 0.05 });
    }
    for (const [x, z] of [[0.05, 0.12], [0.16, 0.08], [0.0, -0.06]]) s.limb([x, 0.37, z - 0.06], [x * 1.6, 0.33, z + 0.17], 0.075, 0.018, { k: 0.05, soft: true });
    const nose = k.nose(-0.1, 0.078, 0x2a1d16);
    k.line([[0, nose.y - 0.12, 0.42], [0.12, nose.y - 0.13, 0.4], [0.26, nose.y - 0.05, 0.34], [0.33, nose.y + 0.03, 0.28]], 0.013, 0x3a251a);
    k.eyes([0.43, 0.12, 0.88], 0.082, 0x4a2f1c, { gaze: 0.85, lid: 1.0, tilt: -0.3, lidColor: 0x4a382a });
    k.goggles(animal.paint, { y: 0.84, z: 0.54, r: 0.105, spread: 0.33, back: 0.25 });
    const face = rgb(0xeadcc0), mask = rgb(0x4a382a), moss = rgb(0x7c8a50);
    return k.finish((c, x, y, z) => {
      const ax = Math.abs(x);
      blend(c, moss, smooth(0.15, 0.36, y) * smooth(0.1, -0.2, z) * 0.4);                      // algas do pelo
      blend(c, face, smooth(1.06, 0.95, Math.hypot(ax / 0.33, (y + 0.02) / 0.27)) * smooth(0.12, 0.22, z));
      const ex = ax - 0.17, ey = y - 0.05;                                                     // tarja caída do olho à bochecha
      const u = ex * 0.86 - ey * 0.5, v = ex * 0.5 + ey * 0.86;
      blend(c, mask, smooth(1.08, 0.92, Math.hypot((u - 0.045) / 0.155, v / 0.078)) * smooth(0.12, 0.2, z));
    });
  },
};

/** Revestimento e tipo de cauda de cada família. */
const SPECIES = {
  felino: { coat: 'onca', tail: 'long' },
  macaco: { coat: 'pelo', tail: 'curl' },
  quati: { coat: 'pelo', tail: 'ringed' },
  capivara: { coat: 'pelo', tail: null },
  tatu: { coat: 'placa', tail: 'thin' },
  tucano: { coat: 'pena', tail: 'feather' },
  arara: { coat: 'pena', tail: 'feather' },
  canideo: { coat: 'pelo', tail: 'brush' },
  reptil: { coat: 'escama', tail: 'croc' },
  tamandua: { coat: 'pelo', tail: 'banner' },
  preguica: { coat: 'pelo', tail: null },
};

const _heads = new Map();
/**
 * Cabeça completa do bicho, usada no kart, no bandeirinha e nos retratos.
 * Esculpir custa algumas dezenas de ms, então cada espécie é feita uma vez; a
 * tira dos óculos, na cor da equipe, é tingida de novo se o kart mudou de cor.
 */
export function buildAnimalHead(animal) {
  if (!_heads.has(animal.name)) {
    const kind = animal.kind ?? 'felino';
    const shape = animal.shape ?? (kind === 'felino' ? 'onca' : kind);
    const coat = animal.shape === 'jaguatirica' ? 'jaguatirica' : (SPECIES[kind] ?? SPECIES.felino).coat;
    const made = BUILD[shape](new HeadKit(animal, coat));
    made.userData.paint = animal.paint;
    _heads.set(animal.name, made);
  }
  const head = _heads.get(animal.name).clone(); // geometrias e materiais são compartilhados
  if (animal.paint !== head.userData.paint) {
    const band = head.getObjectByName('strap');
    if (band) band.geometry = tint(band.geometry.clone(), animal.paint);
  }
  return head;
}

/* ------------------------------------------------------------------ */
/* Corpo: macacão de corrida, luvas, botas e cauda                      */
/* ------------------------------------------------------------------ */

const LIMBS_SEATED = (s, glove, boot) => s
  .ball([0, 0.7, -0.6], [0.31, 0.24, 0.27])                                     // quadril
  .ball([0, 1.02, -0.56], [0.33, 0.34, 0.265], { k: 0.16 })                     // tronco
  .ball([0, 1.22, -0.52], [0.35, 0.17, 0.22], { k: 0.12 })                      // ombros
  .limb([0, 1.3, -0.48], [0, 1.45, -0.44], 0.165, 0.17, { k: 0.05, color: glove }) // gola
  .limb([0.35, 1.24, -0.47], [0.5, 0.98, -0.1], 0.135, 0.1, { k: 0.07 })        // braço
  .limb([0.5, 0.98, -0.1], [0.27, 1.0, 0.43], 0.1, 0.078, { k: 0.05, soft: true })          // antebraço
  .limb([0.285, 1.0, 0.39], [0.265, 1.0, 0.45], 0.098, 0.092, { k: 0.02, color: glove, soft: true }) // punho
  .ball([0.215, 1.01, 0.555], [0.085, 0.095, 0.09], { k: 0.04, color: glove, soft: true })  // luva fechada no aro
  .limb([0.2, 0.7, -0.48], [0.27, 0.8, 0.14], 0.165, 0.13, { k: 0.08 })         // coxa
  .limb([0.27, 0.8, 0.14], [0.21, 0.52, 0.62], 0.125, 0.09, { k: 0.05 })        // canela
  .ball([0.2, 0.47, 0.72], [0.09, 0.09, 0.16], { k: 0.04, color: boot });

/** Piloto em pé (bandeirinha); o braço direito é montado à parte. */
const LIMBS_STANDING = (s, glove, boot) => s
  .ball([0, 0.92, 0], [0.29, 0.22, 0.23])
  .ball([0, 1.25, 0], [0.31, 0.34, 0.24], { k: 0.16 })
  .ball([0, 1.5, 0], [0.35, 0.16, 0.2], { k: 0.12 })
  .limb([0, 1.58, 0.02], [0, 1.72, 0.05], 0.155, 0.165, { k: 0.05, color: glove })
  .limb([0.15, 0.9, 0], [0.19, 0.5, 0.03], 0.16, 0.115, { k: 0.06 })
  .limb([-0.15, 0.9, 0], [-0.19, 0.5, 0.03], 0.16, 0.115, { k: 0.06 })
  .limb([0.19, 0.5, 0.03], [0.2, 0.14, -0.02], 0.115, 0.095, { k: 0.05 })
  .limb([-0.19, 0.5, 0.03], [-0.2, 0.14, -0.02], 0.115, 0.095, { k: 0.05 })
  .ball([0.2, 0.08, 0.07], [0.11, 0.085, 0.19], { k: 0.04, color: boot })
  .ball([-0.2, 0.08, 0.07], [0.11, 0.085, 0.19], { k: 0.04, color: boot })
  .limb([-0.36, 1.5, 0], [-0.5, 1.16, 0.02], 0.125, 0.095, { k: 0.06 })
  .limb([-0.5, 1.16, 0.02], [-0.44, 0.86, 0.12], 0.092, 0.078, { k: 0.04 })
  .ball([-0.43, 0.8, 0.14], [0.085, 0.1, 0.09], { k: 0.04, color: glove });

/**
 * Fita colada na roupa: a grade `at(u, v)` dá a origem do raio, que é lançado
 * em `dir` até o tecido. Sai com borda nítida, o que cor por vértice não dá.
 */
function patch(s, nu, nv, dir, at) {
  const P = [], I = [];
  for (let i = 0; i <= nu; i++) for (let j = 0; j <= nv; j++) {
    const { p, n } = s.at(0, 0, dir, at(i / nu, j / nv));
    p.addScaledVector(n, 0.008);
    P.push(p.x, p.y, p.z);
    if (i < nu && j < nv) {
      const b = i * (nv + 1) + j;
      if (dir > 0) I.push(b, b + nv + 1, b + 1, b + 1, b + nv + 1, b + nv + 2);
      else I.push(b, b + 1, b + nv + 1, b + 1, b + nv + 2, b + nv + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((P.length / 3) * 2), 2));
  g.setIndex(I);
  g.computeVertexNormals();
  return g;
}

const _bodies = new Map();
/** Corpo esculpido em cores puras, com chevron no peito e risca nas costas. */
function bodyParts(pose) {
  if (!_bodies.has(pose)) {
    const seated = pose === 'seated';
    const s = new Sculpt({ mirror: seated, color: 0xff0000 });
    (seated ? LIMBS_SEATED : LIMBS_STANDING)(s, 0x00ff00, 0x0000ff);
    const y0 = seated ? 0.82 : 1.02, z0 = seated ? -0.56 : 0;
    const parts = [s.mesh({ cell: 0.047 })];
    for (const [h, w] of [[0.24, 0.045], [0.145, 0.016]]) {
      parts.push(tint(patch(s, 16, 2, 1, (u, v) => {
        const x = (u * 2 - 1) * 0.25;
        return [x, y0 + h + Math.abs(x) * 0.5 + (v * 2 - 1) * w, z0];
      }), 0x00ff00));
    }
    parts.push(tint(patch(s, 4, 10, -1, (u, v) => [(u * 2 - 1) * 0.09, y0 + 0.02 + v * 0.53, z0]), 0x00ff00));
    _bodies.set(pose, parts);
  }
  return _bodies.get(pose);
}

/** Macacão nas cores da equipe: tecido, luvas e detalhes, botas. */
function suit(animal, pose) {
  const g = new THREE.Group();
  for (const p of bodyParts(pose)) g.add(mesh(dye(p, [animal.suit, animal.paint, 0x1b1d22]), BATCH.matte, true));
  return g;
}

/** Tubo de raio variável com cor por anel — a base de todas as caudas. */
function tailGeometry(points, radius, color, segs = 26, sides = 9) {
  const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)));
  const fr = curve.computeFrenetFrames(segs);
  const P = [], C = [], U = [], I = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs, p = curve.getPointAt(t), r = Math.max(0.004, radius(t) * Math.sqrt(Math.min(1, (1 - t) / 0.1))), c = color(t);
    for (let j = 0; j <= sides; j++) {
      const a = (j / sides) * Math.PI * 2;
      const q = p.clone().addScaledVector(fr.normals[i], Math.cos(a) * r).addScaledVector(fr.binormals[i], Math.sin(a) * r);
      P.push(q.x, q.y, q.z);
      C.push(...c);
      U.push(t * 1.6, j / sides);
      if (i < segs && j < sides) {
        const b = i * (sides + 1) + j;
        I.push(b, b + 1, b + sides + 1, b + 1, b + sides + 2, b + sides + 1);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3));
  g.setIndex(I);
  g.computeVertexNormals();
  return g;
}

const TAILS = {
  long: [(t) => 0.062 - 0.012 * t, (t, c) => (t > 0.88 ? BLACK : t > 0.55 && Math.sin(t * 60) > 0.2 ? BLACK : c)],
  curl: [(t) => 0.055 * (1 - t * 0.55), (t, c) => c.map((v) => v * (1 - t * 0.5))],
  ringed: [(t) => 0.05 + 0.045 * Math.sin(Math.min(1, t * 1.25) * Math.PI * 0.8) * (1 - t * 0.3), (t, c) => (Math.sin(t * 34) > 0 ? rgb(0x32201a) : rgb(0xc99a6a))],
  thin: [(t) => 0.06 * (1 - t * 0.8), (t, c) => c.map((v) => v * (Math.sin(t * 50) > 0 ? 0.65 : 0.95))],
  brush: [(t) => 0.05 + 0.085 * Math.sin(Math.min(1, t) * Math.PI * 0.86), (t, c) => (t > 0.68 ? WHITE : c)],
  banner: [(t) => 0.06 + 0.15 * Math.sin(t * Math.PI * 0.9) ** 0.8, (t) => rgb(t > 0.5 ? 0x2b282d : 0x57535a)],
  croc: [(t) => 0.125 * (1 - t * 0.88), (t, c) => c.map((v) => v * (Math.sin(t * 44) > 0.1 ? 0.6 : 1))],
  feather: [(t) => 0.045 + 0.06 * Math.sin(t * Math.PI * 0.75), (t, c) => c],
};

/** Cauda saindo pelo lado direito do banco e subindo atrás do piloto. */
function buildTail(animal) {
  const kind = SPECIES[animal.kind ?? 'felino'] ?? SPECIES.felino;
  if (!kind.tail) return null;
  const [radius, color] = TAILS[kind.tail];
  const base = rgb(animal.color);
  const path = kind.tail === 'curl'
    ? [[-0.24, 0.66, -0.78], [-0.52, 0.72, -0.92], [-0.66, 1.05, -1.02], [-0.62, 1.42, -1.05], [-0.44, 1.52, -1.05], [-0.38, 1.36, -1.04], [-0.48, 1.29, -1.03]]
    : kind.tail === 'feather' || kind.tail === 'croc'
      ? [[-0.2, 0.68, -0.78], [-0.46, 0.7, -0.92], [-0.66, 0.84, -1.12], [-0.76, 1.02, -1.4]]
      : [[-0.24, 0.66, -0.78], [-0.52, 0.72, -0.92], [-0.68, 1.02, -1.04], [-0.66, 1.4, -1.12], [-0.5, 1.66, -1.24]];
  return mesh(tailGeometry(path, radius, (t) => color(t, base)), coatMaterial(kind.coat), true);
}

/** Piloto sentado, nas coordenadas do kart (volante em z ≈ 0,6). */
export function buildDriver(animal) {
  const g = new THREE.Group();
  g.add(suit(animal, 'seated'));
  const head = buildAnimalHead(animal);
  head.position.set(0, 1.74, -0.42);
  head.scale.setScalar(1.06);
  g.add(head);
  const tail = buildTail(animal);
  if (tail) g.add(tail);
  return g;
}

/**
 * Bandeirinha em pé: `body` parado, `head` e `arm` articulados (o braço nasce
 * na origem do ombro e aponta para cima, com a luva em y ≈ 0,72). `tail` é nulo
 * nas espécies sem cauda.
 */
export function buildMarshal(animal) {
  const body = suit(animal, 'standing');
  const head = buildAnimalHead(animal);
  head.position.set(0, 2.02, 0.05);
  const s = new Sculpt({ mirror: false, color: animal.suit });
  s.ball([0, 0, 0], [0.13, 0.13, 0.13]).limb([0, 0, 0], [0.02, 0.36, 0.02], 0.12, 0.095, { k: 0.05 })
    .limb([0.02, 0.36, 0.02], [0, 0.64, 0.05], 0.092, 0.075, { k: 0.04 })
    .ball([0, 0.72, 0.06], [0.085, 0.1, 0.09], { k: 0.04, color: animal.paint });
  const tail = buildTail(animal);
  tail?.position.set(0, 0.24, 0.56); // a curva foi traçada para quem está sentado
  return { body, head, tail, arm: mesh(s.mesh({ cell: 0.034 }), BATCH.matte, true) };
}
