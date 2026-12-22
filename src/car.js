import * as THREE from 'three';
import { TRACK, PIT, sample, project, signedMeters, pitBounds, pitDivided } from './track.js';
import { disposeTree } from './meshutil.js';
import { buildCarMesh } from './kart.js';

export const CAR_SPEC = {
  maxSpeed: 79,        // m/s  (~285 km/h) — sem vácuo nem turbo
  maxReverse: 9,
  accel: 26,           // m/s² a velocidade zero; cai linearmente até 0 na máxima
  brake: 38,
  reverse: 12,
  coast: 0.10,         // freio-motor proporcional a v (só fora do acelerador)
  roll: 2.0,
  offDrag: 0.30,       // arrasto extra fora do asfalto
  offRoll: 6.0,
  turn: 2.0,           // rad/s no esterço máximo em baixa
  latGrip: 40,         // m/s² que o pneu segura de lado; acima disso, escorrega
  overSteer: 1.14,     // esterço máximo em alta pede um pouco mais que o pneu dá
  corneringDrag: 0.06, // curva rouba velocidade
  scrub: 9,            // arrasto do pneu escorregando
  handbrake: 20,
  draftTop: 0.065,     // ganho de velocidade final no vácuo cheio
  turboTop: 0.07,      // ganho de velocidade final com turbo
  turboAccel: 7,
  turboDrain: 1 / 3.5, // tanque cheio dura 3,5 s
  turboFill: 1 / 28,   // recarga passiva
  turboDraft: 1 / 9,   // recarga extra andando no vácuo
  halfWidth: 1.05,
  halfLength: 1.85,
};

/** Relação de marchas: fração da velocidade máxima em que cada uma termina. */
const GEARS = [0.17, 0.32, 0.48, 0.65, 0.83, 1.08];

const _p = {};
const _s = {};

function wrapAngle(a) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

/* ------------------------------------------------------------------ */

export class Car {
  constructor({ color, name, animal = {}, isPlayer = false, spec = CAR_SPEC }) {
    this.name = name;
    this.color = color;
    this.animal = animal;
    this.isPlayer = isPlayer;
    this.spec = spec;
    this.mesh = buildCarMesh(color, animal);
    this.wheels = this.mesh.userData.wheels;
    this.roll = 0;
    this.pitch = 0;
    this.clear();
  }

  /** Estado de início de prova. */
  clear() {
    this.x = 0; this.z = 0;
    this.heading = 0;
    this.speed = 0;        // componente da velocidade na direção do bico
    this.side = 0;         // componente para a direita: é o carro escorregando
    this.accel = 0;        // aceleração do último passo, para o corpo mergulhar
    this.steer = 0;
    this.lateral = 0;
    this.u = 0; this.prevU = 0;
    this.lap = -1;         // vira 0 ao cruzar a linha na largada
    this.maxLap = -1;      // maior volta já alcançada: ré na linha não conta volta
    this.progress = 0;
    this.offTrack = false;
    this.wallHit = 0;
    this.lapStart = 0;
    this.lapTimes = [];
    this.bestLap = null;
    this.finished = false;
    this.finishTime = null;
    // lidos pelos efeitos, pelo som e pelo HUD
    this.slip = 0;         // 0..1, quanto o pneu passou do limite
    this.handbrake = false;
    this.draft = 0;        // 0..1, vácuo do carro da frente
    this.turbo = 0.5;      // 0..1, carga do turbo
    this.boosting = false;
    this.throttle = 0;
    this.braking = false;
    this.inPit = false;    // true quando o carro está do lado dos boxes do muro
    // pose anterior e pose desenhada (interpolada entre dois passos de física)
    this.px = this.rx = 0; this.pz = this.rz = 0; this.ph = this.rh = 0;
  }

  get dirX() { return Math.cos(this.heading); }
  get dirZ() { return Math.sin(this.heading); }

  /** Marcha atual (1..6) e giro do motor dentro dela (0..1). */
  get gear() {
    const r = Math.abs(this.speed) / this.spec.maxSpeed;
    const i = GEARS.findIndex((g) => r < g);
    return i < 0 ? GEARS.length : i + 1;
  }
  get rpm() {
    const r = Math.abs(this.speed) / this.spec.maxSpeed;
    const i = this.gear - 1;
    // o giro cai ao trocar de marcha, mas não volta para a lenta
    const floor = i === 0 ? 0.12 : 0.5;
    const lo = i === 0 ? 0 : GEARS[i - 1];
    return Math.min(1, floor + (1 - floor) * ((r - lo) / (GEARS[i] - lo)));
  }

  /** Troca o piloto sem recriar o objeto: reconstrói a malha no mesmo lugar. */
  setAppearance(animal) {
    const parent = this.mesh.parent;
    parent?.remove(this.mesh);
    disposeTree(this.mesh);

    this.animal = animal;
    this.color = animal.paint;
    this.name = animal.name;
    this.mesh = buildCarMesh(this.color, animal);
    this.wheels = this.mesh.userData.wheels;
    parent?.add(this.mesh);
    this.render(1);
  }

  reset(u, lateral) {
    this.clear();
    sample(u, lateral, _s);
    this.x = _s.x; this.z = _s.z;
    this.heading = Math.atan2(_s.dz, _s.dx);
    project(this.x, this.z, _p);
    this.u = this.prevU = _p.u;
    this.lateral = _p.lateral;
    this.progress = this.lap + _p.u;
    this.snapshot();
    this.roll = this.pitch = 0;
    this.render(1);
  }

  /** Guarda a pose antes de um passo de física (ver `render`). */
  snapshot() { this.px = this.x; this.pz = this.z; this.ph = this.heading; }

  /** Soma um impulso (vetor do mundo) à velocidade do carro. */
  push(ix, iz) {
    const dx = this.dirX, dz = this.dirZ;
    this.speed += ix * dx + iz * dz;
    this.side += -ix * dz + iz * dx;
  }

  /** ctrl: { throttle, brake, steer, handbrake, boost } — `raceTime` é o fim do passo */
  update(dt, ctrl, raceTime) {
    const S = this.spec;
    // a pit lane é asfalto contíguo à pista, então não há margem entre as duas
    const pit = pitBounds(signedMeters(this.u));
    const onAsphalt = Math.abs(this.lateral) <= TRACK.halfWidth - 0.3
      || (!!pit && this.lateral > TRACK.halfWidth - 0.3 && this.lateral < pit[1] - 0.3);
    this.offTrack = !onAsphalt;
    const grip = onAsphalt ? 1 : 0.45;

    const v = this.speed;
    this.throttle = ctrl.throttle;
    this.braking = ctrl.brake > 0 && v > 0.6;

    // --- turbo: tanque pequeno, que recarrega mais rápido no vácuo ---
    this.boosting = !!ctrl.boost && this.turbo > 0 && ctrl.throttle > 0 && onAsphalt
      && (this.boosting || this.turbo > 0.12); // evita gaguejar no fim do tanque
    this.turbo += this.boosting
      ? -S.turboDrain * dt
      : (S.turboFill + S.turboDraft * this.draft) * dt;
    this.turbo = Math.max(0, Math.min(1, this.turbo));

    // --- longitudinal ---
    const top = S.maxSpeed * (1 + S.draftTop * this.draft + (this.boosting ? S.turboTop : 0));
    const ratio = Math.max(0, v) / top;
    let a = 0;
    if (ctrl.throttle > 0) {
      // sem o teto em 0: ao sair do vácuo o ar empurra o carro de volta à final
      a += (S.accel + (this.boosting ? S.turboAccel : 0)) * ctrl.throttle * (1 - ratio) * (onAsphalt ? 1 : 0.4);
    }
    if (ctrl.brake > 0) {
      if (v > 0.6) a -= S.brake * ctrl.brake * grip;
      else if (v > -S.maxReverse) a -= S.reverse * ctrl.brake;
    }
    if (ctrl.handbrake && Math.abs(v) > 0.2) a -= Math.sign(v) * S.handbrake;

    if (Math.abs(v) > 0.05) {
      a -= Math.sign(v) * (1 - ctrl.throttle) * (S.coast * Math.abs(v) + S.roll);
      if (!onAsphalt) a -= Math.sign(v) * (S.offDrag * Math.abs(v) + S.offRoll);
    }
    if (!ctrl.throttle && !ctrl.brake && Math.abs(v) < 0.4) { this.speed = 0; a = 0; }
    this.accel += (a - this.accel) * Math.min(1, dt * 10);

    this.speed = Math.max(-S.maxReverse, this.speed + a * dt);

    // --- direção: em alta, o que limita a curva é o pneu, não o volante ---
    this.steer += (ctrl.steer - this.steer) * Math.min(1, dt * 8);
    const abs = Math.abs(this.speed);
    const hold = S.latGrip * grip * (ctrl.handbrake ? 0.55 : 1);
    let yawMax = Math.min(S.turn * Math.min(1, abs / 8), (S.latGrip * S.overSteer) / Math.max(1, abs));
    if (ctrl.handbrake) yawMax *= 1.5;
    const yaw = this.steer * yawMax * (onAsphalt ? 1 : 0.7) * (this.speed >= 0 ? 1 : -1);

    // o carro gira, mas a velocidade continua apontando para onde ia; quem a
    // traz de volta é o pneu, até o limite de aderência
    const da = yaw * dt, cos = Math.cos(da), sin = Math.sin(da);
    this.heading = wrapAngle(this.heading + da);
    const f = this.speed * cos + this.side * sin;
    let s = -this.speed * sin + this.side * cos;
    const demand = Math.abs(s) / dt;
    s -= Math.sign(s) * Math.min(Math.abs(s), hold * dt);
    this.side = s;
    this.speed = f - Math.sign(f) * Math.min(
      Math.abs(f),
      (Math.abs(yaw) * Math.abs(f) * S.corneringDrag + (Math.abs(s) > 0.05 ? S.scrub * Math.min(1, Math.abs(s) / 5) : 0)) * dt
    );

    // 0 até ~80% da aderência; 1 quando o pneu solta de vez
    this.handbrake = !!ctrl.handbrake;
    this.slip = Math.max(0, Math.min(1, (demand / hold - 0.8) * 1.4 + Math.abs(s) * 0.12));

    // --- integração ---
    const dx = this.dirX, dz = this.dirZ;
    this.x += (dx * this.speed - dz * this.side) * dt;
    this.z += (dz * this.speed + dx * this.side) * dt;

    this.constrain();
    this.countLap(dt, raceTime);
  }

  /** Projeta o carro na pista e o segura do lado de dentro dos muros. */
  constrain() {
    const S = this.spec;
    project(this.x, this.z, _p);
    this.u = _p.u;
    this.lateral = _p.lateral;

    /* Limites laterais. Nas duas bocas da bifurcação pista e pit lane são um
     * espaço só e o carro escolhe o lado; no meio o muro divisor separa, e aí
     * ele fica preso do lado em que entrou — daí o estado `inPit`. */
    const m = signedMeters(this.u);
    const now = pitBounds(m);
    const divided = pitDivided(m);
    this.inPit = !!now && (divided ? this.inPit : this.lateral > PIT.divider);

    const hi = now ? (this.inPit || !divided ? now[1] : PIT.divider) : TRACK.wallLat;
    const lo = this.inPit && divided ? PIT.inner : -TRACK.wallLat;

    const hiLim = hi - S.halfWidth;
    const loLim = lo + S.halfWidth;
    if (this.lateral <= hiLim && this.lateral >= loLim) return;

    const sgn = this.lateral > hiLim ? 1 : -1;
    const clamped = sgn > 0 ? hiLim : loLim;
    sample(this.u, clamped, _s);
    this.x = _s.x; this.z = _s.z;
    this.lateral = clamped;

    // velocidade contra o muro: volta um pouco, e raspar custa velocidade
    const dx = this.dirX, dz = this.dirZ;
    const vx = dx * this.speed - dz * this.side, vz = dz * this.speed + dx * this.side;
    const vn = (vx * _s.nx + vz * _s.nz) * sgn;
    if (vn <= 0) return;
    const impact = Math.min(1, vn / 22);
    const keep = 1 - 0.5 * impact;
    const vt = (vx * _s.dx + vz * _s.dz) * keep;
    const nv = -vn * 0.22 * sgn;
    const wx = _s.dx * vt + _s.nx * nv, wz = _s.dz * vt + _s.nz * nv;

    // o bico é endireitado na direção em que o carro já corria ao longo do muro
    const along = Math.atan2(_s.dz, _s.dx) + (Math.cos(this.heading - Math.atan2(_s.dz, _s.dx)) < 0 ? Math.PI : 0);
    this.heading = wrapAngle(this.heading + wrapAngle(along - this.heading) * (0.12 + 0.5 * impact));
    const hx = this.dirX, hz = this.dirZ;
    this.speed = wx * hx + wz * hz;
    this.side = -wx * hz + wz * hx;

    this.wallHit = Math.max(this.wallHit, impact);
    // ponto de contato, para as faíscas saírem do muro e não do centro do kart
    this.wallX = _s.x + _s.nx * sgn * S.halfWidth;
    this.wallZ = _s.z + _s.nz * sgn * S.halfWidth;
  }

  /** Voltas, com o instante da passagem interpolado dentro do passo. */
  countLap(dt, raceTime) {
    const du = this.u - this.prevU;
    if (du < -0.5) {
      this.lap++;
      // só vale a primeira vez: recuar e cruzar de novo não cria volta
      if (this.lap > this.maxLap) {
        this.maxLap = this.lap;
        const before = 1 - this.prevU, after = this.u;
        const t = raceTime - dt * (after / Math.max(1e-9, before + after));
        if (this.lap >= 1) {
          const lapTime = t - this.lapStart;
          this.lapTimes.push(lapTime);
          if (this.bestLap === null || lapTime < this.bestLap) this.bestLap = lapTime;
        }
        this.lapStart = t;
      }
    } else if (du > 0.5) {
      this.lap--;
    }
    this.prevU = this.u;
    this.progress = this.lap + this.u;
  }

  /**
   * Posiciona a malha entre o passo anterior (alpha 0) e o atual (alpha 1). A
   * física roda em passo fixo e a tela não: sem isto o carro tremeria.
   */
  render(alpha, dt = 0) {
    this.rx = this.px + (this.x - this.px) * alpha;
    this.rz = this.pz + (this.z - this.pz) * alpha;
    this.rh = this.ph + wrapAngle(this.heading - this.ph) * alpha;

    const m = this.mesh;
    const ratio = Math.min(1, Math.abs(this.speed) / this.spec.maxSpeed);
    m.position.set(this.rx, 0, this.rz);
    m.rotation.y = Math.PI / 2 - this.rh;

    // o corpo inclina para fora da curva e mergulha na frenagem
    const k = dt > 0 ? Math.min(1, dt * 9) : 1;
    this.roll += (-this.steer * ratio * 0.07 - this.roll) * k;
    this.pitch += (Math.max(-0.03, Math.min(0.045, -this.accel * 0.0011)) - this.pitch) * k;
    const body = m.userData.body;
    body.rotation.z = this.roll;
    body.rotation.x = this.pitch;
    // trepidação na grama
    body.position.y = this.offTrack && ratio > 0.05 && dt > 0 ? Math.random() * 0.07 : 0;

    m.userData.steerRing.rotation.z = this.steer * 1.3;
    const flame = m.userData.flame;
    flame.visible = this.boosting;
    if (this.boosting) flame.scale.set(1, 1, 0.8 + Math.random() * 0.7);
    m.userData.brakeLight.emissiveIntensity = this.braking ? 2.6 : 0.25;

    if (dt > 0) {
      for (const w of this.wheels) {
        // cada roda gira pelo próprio raio; acima de ~0,5 rad por quadro o
        // pneu vira estroboscópio (parece tremer ou girar ao contrário), então
        // a rotação aparente satura em vez de acompanhar a velocidade real
        const d = (this.speed * dt) / w.userData.radius;
        w.userData.spin.rotation.x += Math.max(-0.5, Math.min(0.5, d));
        if (w.userData.front) w.rotation.y = -this.steer * 0.42;
      }
    }
  }
}

/* ------------------------------------------------------------------ */
/* Interação entre carros                                               */
/* ------------------------------------------------------------------ */

/** Vácuo: quem anda colado atrás de outro carro corta menos ar. */
export function updateDraft(cars, dt) {
  for (const c of cars) {
    let best = 0;
    if (c.speed > 30) {
      const dx = c.dirX, dz = c.dirZ;
      for (const o of cars) {
        if (o === c || o.speed < 25) continue;
        const ex = o.x - c.x, ez = o.z - c.z;
        const fwd = ex * dx + ez * dz;
        if (fwd < 3 || fwd > 34) continue;
        const side = Math.abs(-ex * dz + ez * dx);
        // o rastro alarga com a distância
        const w = 2.2 + fwd * 0.03;
        best = Math.max(best, (1 - side / w) * 1.6 * (1 - (fwd - 3) / 31));
      }
    }
    best = Math.max(0, Math.min(1, best));
    c.draft += (best - c.draft) * Math.min(1, dt * (best > c.draft ? 3 : 1.6));
  }
}

const CAP_R = 1.12;                                 // raio da cápsula do kart
const CAP_L = CAR_SPEC.halfLength - CAP_R;          // meia-distância entre os centros
const _hit = { d: 0, ax: 0, az: 0, bx: 0, bz: 0 };

/** Pontos mais próximos entre os eixos (bico–traseira) de dois karts. */
function closestAxes(a, b) {
  _hit.d = Infinity;
  const test = (px, pz, o, flip) => {
    const dx = o.dirX, dz = o.dirZ;
    const t = Math.max(-CAP_L, Math.min(CAP_L, (px - o.x) * dx + (pz - o.z) * dz));
    const qx = o.x + dx * t, qz = o.z + dz * t;
    const d = Math.hypot(qx - px, qz - pz);
    if (d >= _hit.d) return;
    _hit.d = d;
    _hit.ax = flip ? qx : px; _hit.az = flip ? qz : pz;
    _hit.bx = flip ? px : qx; _hit.bz = flip ? pz : qz;
  };
  for (const e of [-CAP_L, CAP_L]) {
    test(a.x + a.dirX * e, a.z + a.dirZ * e, b, false);
    test(b.x + b.dirX * e, b.z + b.dirZ * e, a, true);
  }
  return _hit;
}

/**
 * Batidas entre karts, com troca de impulso: quem vem mais rápido empurra o da
 * frente em vez de os dois perderem velocidade a cada quadro de contato.
 * `onHit(a, b, x, z, força 0..1)` alimenta som, faíscas e câmera.
 */
export function collideCars(cars, onHit) {
  for (let i = 0; i < cars.length; i++) {
    for (let j = i + 1; j < cars.length; j++) {
      const a = cars[i], b = cars[j];
      if (Math.abs(a.x - b.x) > 4 || Math.abs(a.z - b.z) > 4) continue;
      const h = closestAxes(a, b);
      if (h.d >= CAP_R * 2) continue;

      let nx, nz;
      if (h.d > 1e-3) { nx = (h.bx - h.ax) / h.d; nz = (h.bz - h.az) / h.d; }
      else { nx = -a.dirZ; nz = a.dirX; }
      const pen = (CAP_R * 2 - h.d) / 2;
      a.x -= nx * pen; a.z -= nz * pen;
      b.x += nx * pen; b.z += nz * pen;

      const vax = a.dirX * a.speed - a.dirZ * a.side, vaz = a.dirZ * a.speed + a.dirX * a.side;
      const vbx = b.dirX * b.speed - b.dirZ * b.side, vbz = b.dirZ * b.speed + b.dirX * b.side;
      const closing = (vax - vbx) * nx + (vaz - vbz) * nz;
      if (closing > 0) {
        const j2 = closing * 0.65; // (1 + restituição 0,3) / 2, massas iguais
        a.push(-nx * j2, -nz * j2);
        b.push(nx * j2, nz * j2);
        if (closing > 1) onHit?.(a, b, (h.ax + h.bx) / 2, (h.az + h.bz) / 2, Math.min(1, closing / 16));
      }
      // o empurrão não pode atravessar um muro
      a.constrain();
      b.constrain();
    }
  }
}
