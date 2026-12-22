import * as THREE from 'three';

/**
 * Escultura por campo de distância: o modelo é uma lista de volumes simples
 * (elipsoides e cápsulas afiladas) que se fundem com transição suave, como
 * argila. A malha final sai numa peça só, sem emendas entre crânio, focinho e
 * orelhas — o que não dá para conseguir encostando esferas umas nas outras.
 */

const _c = new THREE.Color();
/** Hex sRGB → [r, g, b] linear, que é o que os vértices guardam. */
export const rgb = (hex) => { _c.setHex(hex); return [_c.r, _c.g, _c.b]; };

export const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Mistura a cor `c` (no lugar) com `to` na proporção `w`. */
export const blend = (c, to, w) => {
  for (let i = 0; i < 3; i++) c[i] += (to[i] - c[i]) * w;
};

const _m = new THREE.Matrix4();
const _e = new THREE.Euler();

export class Sculpt {
  /** `mirror`: tudo que é posto em x > 0 aparece também do outro lado. */
  constructor({ mirror = true, color = 0xffffff } = {}) {
    this.mirror = mirror;
    this.color = rgb(color);
    this.items = [];
  }

  push(o, item) {
    this.items.push({
      k: o.k ?? 0.08,             // largura da transição com o que já existe
      cut: !!o.cut,               // escava em vez de somar
      soft: !!o.soft,             // não conta como pele ao plantar olhos e tiras
      color: o.color != null ? rgb(o.color) : null,
      kc: o.kc ?? Math.min(o.k ?? 0.08, 0.05),
      ...item,
    });
    return this;
  }

  /** Elipsoide no centro `p`, raios `r`, rotação opcional `rot` (XYZ). */
  ball(p, r, o = {}) {
    const rad = typeof r === 'number' ? [r, r, r] : r;
    let m = null;
    if (o.rot) {
      _m.makeRotationFromEuler(_e.set(...o.rot));
      m = Array.from(_m.elements);
    }
    return this.push(o, { p, r: rad, m, bound: Math.max(...rad) });
  }

  /** Cápsula de `a` até `b`, com raio variando de `ra` a `rb`. */
  limb(a, b, ra, rb, o = {}) {
    const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    return this.push(o, { a, b, d, ra, rb, len2: d[0] ** 2 + d[1] ** 2 + d[2] ** 2 });
  }

  static prim(it, x, y, z) {
    if (it.r) {
      let px = x - it.p[0], py = y - it.p[1], pz = z - it.p[2];
      const m = it.m;
      if (m) {
        const qx = m[0] * px + m[1] * py + m[2] * pz;
        const qy = m[4] * px + m[5] * py + m[6] * pz;
        pz = m[8] * px + m[9] * py + m[10] * pz;
        px = qx; py = qy;
      }
      const [rx, ry, rz] = it.r;
      px /= rx; py /= ry; pz /= rz;
      const k0 = Math.sqrt(px * px + py * py + pz * pz);
      if (k0 < 1e-6) return -Math.min(rx, ry, rz);
      px /= rx; py /= ry; pz /= rz;
      return (k0 * (k0 - 1)) / Math.sqrt(px * px + py * py + pz * pz);
    }
    const ax = x - it.a[0], ay = y - it.a[1], az = z - it.a[2];
    const t = Math.min(1, Math.max(0, (ax * it.d[0] + ay * it.d[1] + az * it.d[2]) / it.len2));
    const qx = ax - it.d[0] * t, qy = ay - it.d[1] * t, qz = az - it.d[2] * t;
    return Math.sqrt(qx * qx + qy * qy + qz * qz) - (it.ra + (it.rb - it.ra) * t);
  }

  /** Distância até a superfície; `c` recebe a cor e `skin` ignora os `soft`. */
  dist(x, y, z, c = null, skin = false) {
    if (this.mirror && x < 0) x = -x;
    let d = 1e3;
    if (c) { c[0] = this.color[0]; c[1] = this.color[1]; c[2] = this.color[2]; }
    for (const it of this.items) {
      if (skin && it.soft) continue;
      const e = it.cut ? -Sculpt.prim(it, x, y, z) : Sculpt.prim(it, x, y, z);
      const diff = it.cut ? e - d : d - e; // > 0: a peça nova manda aqui
      if (c && it.color) blend(c, it.color, it.kc > 0 ? smooth(-it.kc, it.kc, diff) : +(diff > 0));
      const h = it.k > 0 ? Math.max(0, it.k - Math.abs(diff)) / it.k : 0;
      const s = h * h * it.k * 0.25;
      d = it.cut ? Math.max(d, e) + s : Math.min(d, e) - s;
    }
    return d;
  }

  normal(x, y, z, out = new THREE.Vector3(), skin = false) {
    const h = 0.004;
    // tetraedro: quatro amostras em vez de seis
    const a = this.dist(x + h, y - h, z - h, null, skin), b = this.dist(x - h, y - h, z + h, null, skin);
    const c = this.dist(x - h, y + h, z - h, null, skin), d = this.dist(x + h, y + h, z + h, null, skin);
    return out.set(a - b - c + d, -a - b + c + d, -a + b - c + d).normalize();
  }

  /**
   * Onde a pele encontra a direção (x, y, z) saindo de `from`. Devolve ponto e
   * normal — é assim que olhos, nariz, boca e óculos assentam em cada espécie.
   */
  at(x, y, z, from = [0, 0, 0]) {
    const dir = new THREE.Vector3(x, y, z).normalize();
    const p = new THREE.Vector3(...from).addScaledVector(dir, 2.2);
    for (let i = 0; i < 90; i++) {
      const d = this.dist(p.x, p.y, p.z, null, true);
      if (d < 0.0008) break;
      p.addScaledVector(dir, -d * 0.85);
    }
    return { p, n: this.normal(p.x, p.y, p.z, new THREE.Vector3(), true) };
  }

  bounds(pad) {
    const lo = [1e3, 1e3, 1e3], hi = [-1e3, -1e3, -1e3];
    for (const it of this.items) {
      if (it.cut) continue;
      const pts = it.r ? [[it.p, it.bound, it.m ? null : it.r]] : [[it.a, it.ra], [it.b, it.rb]];
      for (const [p, r, axes] of pts) {
        for (let i = 0; i < 3; i++) {
          const e = (axes ? axes[i] : r) + pad;
          lo[i] = Math.min(lo[i], p[i] - e);
          hi[i] = Math.max(hi[i], p[i] + e);
        }
      }
    }
    if (this.mirror) { hi[0] = Math.max(hi[0], -lo[0]); lo[0] = -hi[0]; }
    return { lo, hi };
  }

  /**
   * Extrai a malha (surface nets), encosta os vértices na superfície exata e
   * tira a normal do próprio campo. `paint(cor, x, y, z, normal)` pinta por
   * cima da cor dos volumes; `uv` é a escala da projeção de textura e `wrap`,
   * opcional, a direção que fica livre de emendas (a nuca dos felinos).
   */
  mesh({ cell = 0.03, uv = 1.2, paint = null, wrap = null } = {}) {
    const { lo, hi } = this.bounds(cell * 1.5);
    const half = Math.ceil(hi[0] / cell);
    const nx = this.mirror ? half * 2 + 1 : Math.ceil((hi[0] - lo[0]) / cell) + 1;
    const x0 = this.mirror ? -half * cell : lo[0];
    const ny = Math.ceil((hi[1] - lo[1]) / cell) + 1, nz = Math.ceil((hi[2] - lo[2]) / cell) + 1;
    const sx = 1, sy = nx, sz = nx * ny;
    const f = new Float32Array(nx * ny * nz);
    // Blocos de 4³ amostras: longe da superfície uma conta só vale pelo bloco
    // inteiro, e a extração adiante nem passa por ele.
    const B = 4, reach = cell * (B * 0.87 + 1) * 1.35;
    const live = [];
    const i0 = this.mirror ? half : 0;
    for (let bk = 0; bk < nz; bk += B) for (let bj = 0; bj < ny; bj += B) for (let bi = i0; bi < nx; bi += B) {
      const mid = (B - 1) / 2;
      const far = this.dist(x0 + (bi + mid) * cell, lo[1] + (bj + mid) * cell, lo[2] + (bk + mid) * cell);
      const on = Math.abs(far) < reach;
      const ei = Math.min(nx, bi + B), ej = Math.min(ny, bj + B), ek = Math.min(nz, bk + B);
      if (on) {
        live.push([bi, ei, bj, ej, bk, ek]);
        if (this.mirror) live.push([nx - 1 - ei, nx - 1 - bi, bj, ej, bk, ek]);
      }
      for (let k = bk; k < ek; k++) for (let j = bj; j < ej; j++) {
        const row = j * sy + k * sz;
        for (let i = bi; i < ei; i++) {
          const v = on ? this.dist(x0 + i * cell, lo[1] + j * cell, lo[2] + k * cell) : far;
          f[row + i] = v;
          if (this.mirror) f[row + nx - 1 - i] = v;
        }
      }
    }
    /** Percorre as células dos blocos vivos, com a vizinha de cada borda. */
    const cells = (from, visit) => {
      for (const [ai, bi, aj, bj, ak, bk] of live) {
        for (let k = Math.max(from, ak); k < Math.min(nz - 1, bk); k++) {
          for (let j = Math.max(from, aj); j < Math.min(ny - 1, bj); j++) {
            for (let i = Math.max(from, ai); i < Math.min(nx - 1, bi); i++) visit(i, j, k, i + j * sy + k * sz);
          }
        }
      }
    };

    // um vértice por célula atravessada, na média dos cruzamentos das arestas
    const id = new Int32Array(f.length).fill(-1);
    const verts = [];
    const corner = [0, sx, sy, sx + sy, sz, sx + sz, sy + sz, sx + sy + sz];
    const edges = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
    cells(0, (i, j, k, o) => {
      let mask = 0;
      for (let c = 0; c < 8; c++) if (f[o + corner[c]] < 0) mask |= 1 << c;
      if (mask === 0 || mask === 255) return;
      let px = 0, py = 0, pz = 0, n = 0;
      for (const [a, b] of edges) {
        if (((mask >> a) & 1) === ((mask >> b) & 1)) continue;
        const fa = f[o + corner[a]], t = fa / (fa - f[o + corner[b]]);
        px += (a & 1) + ((b & 1) - (a & 1)) * t;
        py += ((a >> 1) & 1) + (((b >> 1) & 1) - ((a >> 1) & 1)) * t;
        pz += (a >> 2) + ((b >> 2) - (a >> 2)) * t;
        n++;
      }
      id[o] = verts.length;
      verts.push([x0 + (i + px / n) * cell, lo[1] + (j + py / n) * cell, lo[2] + (k + pz / n) * cell]);
    });

    const tris = [];
    const quad = (a, b, c, d, flip) => {
      if (a < 0 || b < 0 || c < 0 || d < 0) return;
      if (flip) tris.push([a, c, b], [b, c, d]); else tris.push([a, b, c], [b, d, c]);
    };
    cells(1, (i, j, k, o) => {
      const s = f[o] < 0;
      if (s !== f[o + sx] < 0) quad(id[o - sy - sz], id[o - sz], id[o - sy], id[o], !s);
      if (s !== f[o + sy] < 0) quad(id[o - sx - sz], id[o - sx], id[o - sz], id[o], !s);
      if (s !== f[o + sz] < 0) quad(id[o - sx - sy], id[o - sy], id[o - sx], id[o], !s);
    });

    const nor = [], col = [];
    const nv = new THREE.Vector3();
    for (const v of verts) {
      this.normal(v[0], v[1], v[2], nv);
      const d = Math.max(-cell, Math.min(cell, this.dist(v[0], v[1], v[2])));
      v[0] -= nv.x * d; v[1] -= nv.y * d; v[2] -= nv.z * d;
      const c = [1, 1, 1];
      this.dist(v[0], v[1], v[2], c);
      paint?.(c, v[0], v[1], v[2], nv);
      nor.push([nv.x, nv.y, nv.z]);
      col.push(c);
    }

    // UV por projeção em caixa: cada triângulo usa o plano que mais o encara,
    // então a pelagem não estica no focinho. Vértices na fronteira se duplicam.
    const P = [], N = [], C = [], U = [], I = [], seen = new Map();
    const pole = wrap && new THREE.Vector3(...wrap).normalize();
    const e1 = wrap && new THREE.Vector3(1, 0, 0), e2 = wrap && new THREE.Vector3().crossVectors(pole, e1);
    const q3 = new THREE.Vector3();
    const facing = (v) => q3.set(...verts[v]).normalize().dot(pole);
    for (const t of tris) {
      const s = [0, 1, 2].map((q) => nor[t[0]][q] + nor[t[1]][q] + nor[t[2]][q]);
      const ab = s.map(Math.abs);
      let ax = ab[0] > ab[1] && ab[0] > ab[2] ? 0 : ab[1] > ab[2] ? 1 : 2;
      if (wrap && t.every((v) => facing(v) > -0.1)) ax = 3;
      for (const v of t) {
        const key = v * 4 + ax;
        let q = seen.get(key);
        if (q === undefined) {
          q = P.length / 3;
          seen.set(key, q);
          const p = verts[v];
          P.push(...p); N.push(...nor[v]); C.push(...col[v]);
          if (ax === 3) { // desenrolada em volta do polo, sem emenda
            const a = Math.acos(Math.min(1, facing(v))), x = q3.dot(e1), y = q3.dot(e2);
            const k = (a * 0.44 * uv) / Math.max(1e-6, Math.hypot(x, y));
            U.push(x * k, y * k);
          } else if (ax === 0) U.push(p[2] * uv, p[1] * uv);
          else if (ax === 1) U.push(p[0] * uv + 0.37, p[2] * uv);
          else U.push(p[0] * uv, p[1] * uv + 0.61);
        }
        I.push(q);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3));
    g.setIndex(I);
    return g;
  }
}

/**
 * Recolore uma malha esculpida em vermelho, verde e azul puros: cada canal vira
 * uma das `colors`, preservando a transição entre elas. Assim uma escultura só
 * serve a todas as equipes.
 */
export function dye(geo, colors) {
  const out = geo.clone(), c = out.attributes.color, to = colors.map(rgb);
  for (let i = 0; i < c.count; i++) {
    const w = [c.getX(i), c.getY(i), c.getZ(i)];
    c.setXYZ(i, ...[0, 1, 2].map((q) => to.reduce((sum, t, n) => sum + t[q] * w[n], 0)));
  }
  return out;
}

/** Pinta uma geometria inteira de uma cor (atributo por vértice). */
export function tint(geo, hex) {
  const c = rgb(hex), n = geo.attributes.position.count;
  const a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) a.set(c, i * 3);
  geo.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return geo;
}
