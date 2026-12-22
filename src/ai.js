import { TRACK, PERIMETER, sample, project, racingLineLat, racingLineCurvature, speedProfile } from './track.js';
import { CAR_SPEC } from './car.js';

const _aim = {};
const _p = {};

function wrapAngle(a) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/**
 * Níveis de dificuldade. `skill` é a fração da aderência que a CPU usa nas
 * curvas (pole → último), `pace` a fração da velocidade final, `band` o
 * elástico que segura quem dispara e puxa quem ficou, e `turbo` a frequência
 * com que ela gasta o turbo.
 */
export const DIFFICULTIES = [
  { id: 'facil', name: 'Fácil', skill: [0.80, 0.66], pace: 0.935, band: 0.045, turbo: 0.0 },
  { id: 'normal', name: 'Normal', skill: [0.90, 0.78], pace: 0.975, band: 0.025, turbo: 0.6 },
  { id: 'dificil', name: 'Difícil', skill: [0.97, 0.90], pace: 1.0, band: 0.0, turbo: 1.0 },
];

/** Faixas candidatas ao planejar uma ultrapassagem, da externa à interna. */
const LANES = [];
for (let l = -(TRACK.halfWidth - 2.2); l <= TRACK.halfWidth - 2.1; l += 2.7) LANES.push(l);

/**
 * Piloto da CPU. Segue a linha de corrida ideal com um perfil de velocidade
 * próprio e, a cada instante, escolhe a faixa mais barata entre "ficar na
 * linha", "pegar o vácuo" e "passar por um lado livre".
 */
export class AIDriver {
  constructor(car, order = 0, total = 9) {
    this.car = car;
    this.order = total > 1 ? order / (total - 1) : 0; // 0 = pole, 1 = último
    this.ctrl = { throttle: 0, brake: 0, steer: 0, handbrake: false, boost: false };
    this.setDifficulty(DIFFICULTIES[1]);
    this.reset();
  }

  setDifficulty(d) {
    this.level = d;
    this.skill = d.skill[0] + (d.skill[1] - d.skill[0]) * this.order;
    this.speedAt = speedProfile(CAR_SPEC.latGrip * this.skill, CAR_SPEC.brake * 0.6, 200);
  }

  reset() {
    this.lane = this.car.lateral;   // lateral que está perseguindo agora
    this.target = this.car.lateral;
    this.planT = Math.random() * 0.2;
    this.noise = 0;
    this.noiseT = 0;
    this.boostT = 0;
    this.stuckT = 0;
    this.reverseT = 0;
    this.react = 0.05 + Math.random() * 0.3; // tempo de reação na largada
  }

  /** Escolhe a faixa de menor custo olhando os rivais à frente e ao lado. */
  plan(rivals, line) {
    const car = this.car;
    const turning = racingLineCurvature(car.u + 0.01) * 125; // 0 na reta, ~1 na curva
    let best = Infinity, pick = line;

    const near = [];
    for (const r of rivals) {
      if (r === car) continue;
      // distância ao longo da pista, em metros, no caminho mais curto
      let gap = r.u - car.u;
      gap = (gap - Math.round(gap)) * PERIMETER;
      if (gap < -7 || gap > 45) continue;
      near.push({ gap, lat: r.lateral, closing: car.speed - r.speed });
    }

    const evaluate = (lat) => {
      // sair da linha custa, e custa bem mais no meio da curva
      let cost = Math.abs(lat - line) * (0.16 + 0.5 * turning) + Math.abs(lat - car.lateral) * 0.10;
      for (const n of near) {
        const d = Math.abs(lat - n.lat);
        if (n.gap < 5) {
          // rival ao lado: a faixa dele e tudo que fica além estão fechados
          const beyond = (n.lat - car.lateral) * (lat - n.lat) > 0;
          if (d < 2.7 || beyond) cost += 30;
        } else if (d < 2.6) {
          // rival à frente: só atrapalha se eu estiver chegando nele
          const urgent = n.closing > 0.4 || n.gap < 9;
          if (urgent) cost += (1 - d / 2.6) * (4 + 60 / n.gap);
          else if (turning < 0.4) cost -= (1 - d / 2.6) * 1.1; // vácuo de graça
        }
      }
      if (cost < best) { best = cost; pick = lat; }
    };
    evaluate(line);
    for (const lat of LANES) evaluate(lat);
    this.target = pick;
  }

  /**
   * `gapToPlayer` é quanto o jogador está à frente (em voltas, com sinal) e só
   * alimenta o elástico; `cruise` faz a volta de desaceleração após a chegada.
   */
  update(dt, rivals, gapToPlayer = 0, cruise = false) {
    const car = this.car, c = this.ctrl;
    project(car.x, car.z, _p);
    const ratio = Math.max(0, car.speed) / CAR_SPEC.maxSpeed;
    c.handbrake = false;
    c.boost = false;

    if (this.react > 0) {
      this.react -= dt;
      c.throttle = c.brake = c.steer = 0;
      return c;
    }

    // ---- faixa ----
    const ahead = (8 + 30 * ratio) / PERIMETER;
    const line = racingLineLat(_p.u + ahead);
    this.planT -= dt;
    if (this.planT <= 0) {
      this.planT = 0.12;
      this.plan(rivals, line);
    }
    // na linha ideal o alvo acompanha a linha; fora dela, a faixa escolhida
    this.noiseT -= dt;
    if (this.noiseT <= 0) { this.noiseT = 1.5 + Math.random() * 2.5; this.noise = (Math.random() - 0.5) * 1.6; }
    const rate = (3 + 5 * ratio) * dt;
    this.lane += clamp(this.target + this.noise - this.lane, -rate, rate);
    const lim = TRACK.halfWidth - 1.7;
    this.lane = clamp(this.lane, -lim, lim);

    // ---- esterço ----
    sample(_p.u + ahead, this.lane, _aim);
    const desired = Math.atan2(_aim.z - car.z, _aim.x - car.x);
    const vel = car.heading + Math.atan2(car.side, Math.max(5, car.speed)) * 0.5;
    const diff = wrapAngle(desired - vel);
    c.steer = clamp(diff * (2.6 + 4.4 * ratio), -1, 1);

    // ---- velocidade ----
    let v = Math.min(this.speedAt(_p.u + 0.004), this.speedAt(_p.u + 0.004 + ahead * 0.5));
    v = Math.min(v, CAR_SPEC.maxSpeed * this.level.pace * (1 + 0.075 * car.draft + (this.boostT > 0 ? 0.07 : 0)));
    // o elástico satura em ~1/8 de volta de diferença
    v *= 1 + clamp(gapToPlayer * 8, -1, 1) * this.level.band;
    // fora da linha o raio é menor
    if (racingLineCurvature(_p.u + 0.004) > 0.003) v *= 1 - 0.006 * Math.abs(this.lane - racingLineLat(_p.u));

    // não atropelar quem está na mesma faixa
    const dx = car.dirX, dz = car.dirZ;
    let chase = false;
    for (const r of rivals) {
      if (r === car) continue;
      const ex = r.x - car.x, ez = r.z - car.z;
      const fwd = ex * dx + ez * dz;
      if (fwd < 0 || fwd > 40) continue;
      if (Math.abs(-ex * dz + ez * dx) > 2.5) continue;
      const room = fwd - CAR_SPEC.halfLength * 2 - 0.8;
      // quanto maior a folga, mais rápido pode chegar (freia a ~14 m/s²)
      v = Math.min(v, r.speed + (room > 0 ? Math.sqrt(2 * 14 * room) * 0.5 : room * 2));
      if (room > 4) chase = true;
    }

    if (cruise) v = Math.min(v, 42);
    if (car.offTrack) v = Math.min(v, 32);
    if (Math.abs(diff) > 0.4) v = Math.min(v, 28);

    // ---- turbo: na reta, para atacar ou se defender ----
    this.boostT -= dt;
    if (!cruise && this.boostT <= 0 && car.turbo > 0.6 && ratio > 0.5
      && racingLineCurvature(_p.u + 0.02) < 0.002 && Math.random() < this.level.turbo * (chase ? 1.2 : 0.12) * dt) {
      this.boostT = 1.2 + Math.random() * 1.4;
    }
    c.boost = this.boostT > 0;

    const err = v - car.speed;
    c.throttle = err > 0 ? clamp(err / 2.5 + 0.35, 0, 1) : 0;
    c.brake = err < -1.5 ? clamp(-err / 9, 0, 1) : 0;

    // ---- enroscado no muro: dá ré apontando o bico para fora ----
    this.stuckT = Math.abs(car.speed) < 2.5 ? this.stuckT + dt : 0;
    if (this.stuckT > 1.2) { this.reverseT = 1.1; this.stuckT = 0; }
    if (this.reverseT > 0) {
      this.reverseT -= dt;
      c.throttle = 0;
      c.brake = 1;
      c.steer = -clamp(diff * 3, -1, 1);
    }
    return c;
  }
}
