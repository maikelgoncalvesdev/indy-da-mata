import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/**
 * Materiais compartilhados por todos os karts: a cor vai nos vértices, então
 * pintura, faixas, banco, olhos e focinho cabem em dois lotes em vez de sete.
 * Um material entra no lote marcando `userData.batch`.
 */
export const BATCH = {
  gloss: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.32, metalness: 0.25 }),
  matte: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.58, metalness: 0.06 }),
};
for (const m of Object.values(BATCH)) m.userData.shared = true;

function paint(geo, color) {
  const n = geo.attributes.position.count;
  const c = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) color.toArray(c, i * 3);
  geo.setAttribute('color', new THREE.BufferAttribute(c, 3));
}

/** Descarta geometrias e materiais de uma árvore, poupando os compartilhados. */
export function disposeTree(root) {
  root.traverse((o) => {
    if (!o.isMesh) return;
    o.geometry?.dispose();
    if (!o.material?.userData.shared) o.material?.dispose();
  });
}

/**
 * Achata a árvore de um objeto: tudo que não se move vira um único mesh por
 * material. Um kart montado peça a peça custa ~35 draw calls (×10 karts, ×2
 * pelo passe de sombra); depois disto ficam ~7. Marque `userData.dynamic` no
 * que precisa continuar articulado ou transparente.
 */
export function flattenByMaterial(root) {
  root.updateMatrixWorld(true);
  const toLocal = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const buckets = new Map();
  const drop = [];

  root.traverse((o) => {
    if (!o.isMesh || o.isInstancedMesh) return;
    for (let p = o; p && p !== root; p = p.parent) if (p.userData.dynamic) return;
    const g = o.geometry.clone();
    // ExtrudeGeometry (orelhas, penas) vem sem índice, e o merge recusa o lote
    // inteiro quando as geometrias divergem nisso — as peças sumiam do kart
    if (!g.index) g.setIndex([...Array(g.attributes.position.count).keys()]);
    g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(toLocal, o.matrixWorld));
    const shared = BATCH[o.material.userData.batch];
    if (shared) paint(g, o.material.color);
    const mat = shared ?? o.material;
    if (!buckets.has(mat)) buckets.set(mat, []);
    buckets.get(mat).push({ g, cast: o.castShadow, receive: o.receiveShadow });
    drop.push(o);
  });

  for (const o of drop) o.parent?.remove(o);

  for (const [mat, parts] of buckets) {
    const geos = parts.map((p) => p.g);
    const merged = geos.length > 1 ? mergeGeometries(geos, false) : geos[0];
    if (!merged) continue; // atributos incompatíveis: perder o batch é melhor que quebrar
    const m = new THREE.Mesh(merged, mat);
    m.castShadow = parts.some((p) => p.cast);
    m.receiveShadow = parts.some((p) => p.receive);
    root.add(m);
    for (const g of geos) if (g !== merged) g.dispose();
  }
  return root;
}

const SHADOW_ONLY = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });
SHADOW_ONLY.userData.shared = true;

/**
 * Casca simplificada que projeta a sombra no lugar das malhas de `root`: os
 * vértices de cada cubo de lado `cell` viram um só. No mapa de sombra ninguém
 * nota, e o kart passa de cinco desenhos de ~5 mil triângulos para um pequeno.
 */
export function addShadowProxy(root, cell = 0.1) {
  const ids = new Map(), sum = [], index = [], seen = new Set();
  for (const m of root.children) {
    if (!m.isMesh || !m.castShadow) continue;
    m.castShadow = false;
    const p = m.geometry.attributes.position, ix = m.geometry.index;
    const map = new Uint32Array(p.count);
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      const key = ((Math.floor(x / cell) + 128) * 256 + Math.floor(y / cell) + 128) * 256 + Math.floor(z / cell) + 128;
      let q = ids.get(key);
      if (q === undefined) { q = sum.length; ids.set(key, q); sum.push([0, 0, 0, 0]); }
      const s = sum[q];
      s[0] += x; s[1] += y; s[2] += z; s[3]++;
      map[i] = q;
    }
    for (let i = 0; i < ix.count; i += 3) {
      let a = map[ix.getX(i)], b = map[ix.getX(i + 1)], c = map[ix.getX(i + 2)];
      if (a === b || b === c || a === c) continue;
      while (a > b || a > c) [a, b, c] = [b, c, a]; // mesma ordem de giro, menor índice na frente
      const key = (a * 65536 + b) * 65536 + c;
      if (!seen.has(key)) { seen.add(key); index.push(a, b, c); }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(sum.flatMap(([x, y, z, n]) => [x / n, y / n, z / n]), 3));
  g.setIndex(index);
  const proxy = new THREE.Mesh(g, SHADOW_ONLY);
  proxy.castShadow = true;
  root.add(proxy);
}

/** Geometria única a partir de um grupo (usada para semear InstancedMesh). */
export function bakeGeometry(group, material) {
  group.updateMatrixWorld(true);
  const geos = [];
  group.traverse((o) => {
    if (!o.isMesh || o.material !== material) return;
    const g = o.geometry.clone();
    g.applyMatrix4(o.matrixWorld);
    geos.push(g);
  });
  if (!geos.length) return null;
  return geos.length > 1 ? mergeGeometries(geos, false) : geos[0];
}
