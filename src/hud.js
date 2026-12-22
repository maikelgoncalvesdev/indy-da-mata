import { TRACK, sample } from './track.js';
import { CREAM, POSTERS } from './poster.js';

export function formatTime(t) {
  if (t == null || !isFinite(t)) return '--:--.--';
  const m = Math.floor(t / 60);
  const s = Math.floor(t % 60);
  const c = Math.floor((t * 100) % 100);
  return `${m}:${String(s).padStart(2, '0')}.${String(c).padStart(2, '0')}`;
}

const hex = (c) => '#' + c.toString(16).padStart(6, '0');

export class HUD {
  constructor() {
    this.el = {
      lap: document.getElementById('lap'),
      pos: document.getElementById('pos'),
      time: document.getElementById('time'),
      last: document.getElementById('last'),
      best: document.getElementById('best'),
      gap: document.getElementById('gap'),
      delta: document.getElementById('delta'),
      tower: document.getElementById('tower'),
      turbo: document.getElementById('turbo'),
      turboFill: document.querySelector('#turbo i'),
      turboLabel: document.getElementById('turbo-label'),
      draft: document.getElementById('draft'),
      notice: document.getElementById('notice'),
      help: document.getElementById('help'),
      pause: document.getElementById('pause'),
      resumeBtn: document.getElementById('p-resume'),
      restartBtn: document.getElementById('p-restart'),
      menuBtn: document.getElementById('p-menu'),
      diffOpts: document.getElementById('diff-opts'),
      records: document.getElementById('records'),
      speed: document.getElementById('speed-value'),
      center: document.getElementById('center'),
      centerBig: document.getElementById('center-big'),
      centerSub: document.getElementById('center-sub'),
      screen: document.getElementById('screen'),
      pitch: document.getElementById('pitch'),
      resultTitle: document.getElementById('result-title'),
      resultSub: document.getElementById('result-sub'),
      pilotNum: document.getElementById('pilot-num'),
      pilotName: document.getElementById('pilot-name'),
      pilotLine: document.getElementById('pilot-line'),
      spot: document.getElementById('stage-spot'),
      dock: document.getElementById('dock'),
      wipe: document.getElementById('wipe'),
      pickGrid: document.getElementById('pick-grid'),
      lapsOpts: document.getElementById('laps-opts'),
      standings: document.getElementById('standings'),
      startBtn: document.getElementById('start-btn'),
      backBtn: document.getElementById('back-btn'),
      controlsBox: document.getElementById('controls-box'),
      toasts: document.getElementById('toasts'),
      vignette: document.getElementById('vignette'),
      warnL: document.getElementById('warn-l'),
      warnR: document.getElementById('warn-r'),
    };

    this.map = this.sharpCanvas('minimap', 228, 136);
    this.tacho = this.sharpCanvas('tacho', 260, 150);
    this.ctx = this.map.ctx;
    this.tctx = this.tacho.ctx;
    this.drawT = 0;
    this.towerT = 0;

    this.portraits = new Map();
    this.trackPath = null;
    this.centerText = null;
    this.buildMinimapPath();
  }

  /** Canvas desenhado na densidade da tela, para não borrar em monitor HiDPI. */
  sharpCanvas(id, width, height) {
    const el = document.getElementById(id);
    const k = Math.min(3, Math.max(1, window.devicePixelRatio || 1));
    el.width = Math.round(width * k);
    el.height = Math.round(height * k);
    const ctx = el.getContext('2d');
    ctx.scale(k, k);
    return { width, height, ctx };
  }

  /** Escreve no DOM só quando muda: evita recalcular layout a cada quadro. */
  text(el, value) {
    if (el._v === value) return;
    el._v = value;
    el.textContent = value;
  }

  setPortraits(map) { this.portraits = map || new Map(); }

  /* ---------------- minimapa ---------------- */

  buildMinimapPath() {
    const w = this.map.width, h = this.map.height;
    const spanX = TRACK.halfExtentX + TRACK.wallLat;
    const spanZ = TRACK.halfExtentZ + TRACK.wallLat;
    this.scale = Math.min((w - 16) / (spanX * 2), (h - 16) / (spanZ * 2));
    this.cx = w / 2; this.cy = h / 2;

    const p = new Path2D();
    const s = {};
    for (let i = 0; i <= 160; i++) {
      sample(i / 160, 0, s);
      const x = this.cx + s.x * this.scale;
      const y = this.cy + s.z * this.scale;
      if (i === 0) p.moveTo(x, y); else p.lineTo(x, y);
    }
    p.closePath();
    this.trackPath = p;
  }

  drawMinimap(cars, player, leader) {
    const g = this.ctx;
    const w = this.map.width, h = this.map.height;
    g.clearRect(0, 0, w, h);

    g.lineJoin = g.lineCap = 'round';
    g.strokeStyle = 'rgba(255,255,255,0.16)';
    g.lineWidth = TRACK.width * this.scale + 4;
    g.stroke(this.trackPath);
    g.strokeStyle = 'rgba(150,168,190,0.5)';
    g.lineWidth = TRACK.width * this.scale;
    g.stroke(this.trackPath);
    g.strokeStyle = 'rgba(255,255,255,0.28)';
    g.lineWidth = 1;
    g.stroke(this.trackPath);

    // linha de chegada
    const s = sample(0, 0, {});
    g.strokeStyle = '#ffffff';
    g.lineWidth = 2.5;
    g.beginPath();
    g.moveTo(this.cx + s.x * this.scale - 5, this.cy + s.z * this.scale);
    g.lineTo(this.cx + s.x * this.scale + 5, this.cy + s.z * this.scale);
    g.stroke();

    // rivais primeiro, para o jogador ficar sempre por cima
    for (const c of cars) {
      if (c === player) continue;
      const x = this.cx + c.x * this.scale;
      const y = this.cy + c.z * this.scale;
      if (c === leader) {
        g.strokeStyle = 'rgba(245,197,24,0.95)';
        g.lineWidth = 1.6;
        g.beginPath();
        g.arc(x, y, 5.4, 0, Math.PI * 2);
        g.stroke();
      }
      g.fillStyle = hex(c.color);
      g.strokeStyle = 'rgba(0,0,0,0.65)';
      g.lineWidth = 1.2;
      g.beginPath();
      g.arc(x, y, 3.1, 0, Math.PI * 2);
      g.fill();
      g.stroke();
    }

    // jogador: seta apontando para onde ele está indo
    const px = this.cx + player.x * this.scale;
    const py = this.cy + player.z * this.scale;
    g.save();
    g.translate(px, py);
    g.rotate(player.heading);
    g.beginPath();
    g.moveTo(7.5, 0);
    g.lineTo(-4.5, 4.6);
    g.lineTo(-2.4, 0);
    g.lineTo(-4.5, -4.6);
    g.closePath();
    g.fillStyle = '#ffffff';
    g.strokeStyle = 'rgba(0,0,0,0.8)';
    g.lineWidth = 1.4;
    g.fill();
    g.stroke();
    g.restore();
  }

  /* ---------------- tacômetro ---------------- */

  drawTacho(ratio, gear, rpm) {
    const g = this.tctx;
    const w = this.tacho.width, h = this.tacho.height;
    g.clearRect(0, 0, w, h);

    const cx = w / 2, cy = h - 24, r = Math.min(w / 2 - 14, h - 34);
    const A0 = Math.PI * 1.02, A1 = Math.PI * 1.98;
    const ang = (t) => A0 + (A1 - A0) * t;

    // trilho
    g.lineCap = 'round';
    g.strokeStyle = 'rgba(255,255,255,0.13)';
    g.lineWidth = 11;
    g.beginPath();
    g.arc(cx, cy, r, A0, A1);
    g.stroke();

    // faixa vermelha
    g.strokeStyle = 'rgba(255,70,60,0.35)';
    g.beginPath();
    g.arc(cx, cy, r, ang(0.88), A1);
    g.stroke();

    // preenchimento
    if (ratio > 0.002) {
      const grad = g.createLinearGradient(cx - r, 0, cx + r, 0);
      grad.addColorStop(0, '#3ddc84');
      grad.addColorStop(0.55, '#f5d020');
      grad.addColorStop(1, '#ff3b30');
      g.strokeStyle = grad;
      g.lineWidth = 11;
      g.beginPath();
      g.arc(cx, cy, r, A0, ang(Math.min(1, ratio)));
      g.stroke();
    }

    // marcas a cada 20%
    g.strokeStyle = 'rgba(255,255,255,0.4)';
    g.lineWidth = 2;
    for (let i = 0; i <= 5; i++) {
      const a = ang(i / 5);
      const c = Math.cos(a), s = Math.sin(a);
      g.beginPath();
      g.moveTo(cx + c * (r - 9), cy + s * (r - 9));
      g.lineTo(cx + c * (r + 8), cy + s * (r + 8));
      g.stroke();
    }

    // luzes de troca: acendem com o giro, da esquerda para a direita
    for (let i = 0; i < 7; i++) {
      const a = ang(0.5 + (i - 3) * 0.062);
      const on = rpm > 0.62 + i * 0.05;
      g.beginPath();
      g.arc(cx + Math.cos(a) * (r - 24), cy + Math.sin(a) * (r - 24), 3.4, 0, Math.PI * 2);
      g.fillStyle = !on ? 'rgba(255,255,255,0.12)' : i > 4 ? '#ff4a3d' : i > 2 ? '#ffd23d' : '#3ddc84';
      g.fill();
    }

    g.fillStyle = '#ffd75e';
    g.font = '800 21px Consolas, monospace';
    g.textAlign = 'center';
    g.fillText(gear, cx, cy - r + 53);
  }

  /* ---------------- estado por frame ---------------- */

  update(st, dt = 0.016) {
    const e = this.el;
    this.text(e.lap, `${st.lap}/${st.laps}`);
    this.text(e.pos, `${st.pos}/${st.total}`);
    this.text(e.time, formatTime(st.time));
    this.text(e.last, formatTime(st.last));
    this.text(e.best, formatTime(st.best));
    this.text(e.gap, st.gap);
    this.text(e.speed, String(Math.round(st.speedKmh)));

    // gap: verde quando você encosta, vermelho quando abre
    e.gap.classList.toggle('good', st.gapClosing === true);
    e.gap.classList.toggle('bad', st.gapClosing === false);
    // última volta: roxo quando é a melhor da prova, verde quando é sua melhor
    e.last.classList.toggle('purple', !!st.lastIsOverallBest);
    e.last.classList.toggle('good', !st.lastIsOverallBest && !!st.lastIsPersonalBest);

    // delta contra a sua melhor volta, no mesmo ponto da pista
    this.text(e.delta, st.delta == null ? '--' : `${st.delta >= 0 ? '+' : '-'}${Math.abs(st.delta).toFixed(2)}`);
    e.delta.classList.toggle('good', st.delta != null && st.delta < -0.005);
    e.delta.classList.toggle('bad', st.delta != null && st.delta > 0.005);

    e.turboFill.style.transform = `scaleX(${st.turbo.toFixed(3)})`;
    e.turbo.classList.toggle('low', st.turbo < 0.12);
    e.turboLabel.classList.toggle('on', st.boosting);
    e.draft.classList.toggle('on', st.draft > 0.25);

    // os canvas não precisam de mais que ~30 quadros por segundo
    this.drawT -= dt;
    if (this.drawT <= 0) {
      this.drawT = 1 / 31;
      this.drawTacho(Math.max(0, Math.min(1, st.speedRatio)), st.gear, st.rpm);
      this.drawMinimap(st.cars, st.player, st.order[0]);
    }
    this.towerT -= dt;
    if (this.towerT <= 0) {
      this.towerT = 0.25;
      this.drawTower(st.order, st.player, st.gapTo);
    }

    // vinheta e avisos laterais
    const v = Math.max(0, (st.speedRatio - 0.5) / 0.5);
    e.vignette.style.opacity = Math.min(0.7, v * v * 0.5).toFixed(2);
    e.warnL.style.opacity = (st.nearLeft ?? 0).toFixed(2);
    e.warnR.style.opacity = (st.nearRight ?? 0).toFixed(2);
  }

  /** Torre de posições: nome e distância até você, atualizada 4×/s. */
  drawTower(order, player, gapTo) {
    const box = this.el.tower;
    while (box.children.length < order.length) {
      const li = document.createElement('li');
      li.append(document.createElement('i'), document.createElement('b'), document.createElement('span'));
      box.appendChild(li);
    }
    order.forEach((c, i) => {
      const li = box.children[i];
      const [dot, name, gap] = li.children;
      if (li._car !== c || li._name !== c.name) {
        li._car = c;
        li._name = c.name;
        dot.style.background = hex(c.color);
        name.textContent = c.name;
        li.classList.toggle('me', c === player);
      }
      this.text(gap, c === player ? '' : gapTo(c));
    });
  }

  clearEffects() {
    this.el.vignette.style.opacity = 0;
    this.el.warnL.style.opacity = 0;
    this.el.warnR.style.opacity = 0;
  }

  /* ---------------- mensagens ---------------- */

  showCenter(big, sub = '') {
    const e = this.el;
    e.center.classList.remove('hidden');
    if (big !== this.centerText) {
      e.center.classList.remove('pop');
      void e.center.offsetWidth; // reinicia a animação
      e.center.classList.add('pop');
      this.centerText = big;
    }
    e.centerBig.textContent = big;
    e.centerSub.textContent = sub;
  }

  hideCenter() {
    this.el.center.classList.add('hidden');
    this.centerText = null;
  }

  /** Aviso fixo enquanto a condição durar (contramão). */
  setNotice(text) {
    this.el.notice.classList.toggle('hidden', !text);
    if (text) this.text(this.el.notice, text);
  }

  /** A legenda de teclas aparece na largada e depois sai da frente. */
  showHelp(on) { this.el.help.classList.toggle('gone', !on); }

  showPause(on) {
    this.el.pause.classList.toggle('hidden', !on);
    if (on) this.el.resumeBtn.focus({ preventScroll: true });
  }

  onPauseMenu({ resume, restart, menu }) {
    this.el.resumeBtn.addEventListener('click', resume);
    this.el.restartBtn.addEventListener('click', restart);
    this.el.menuBtn.addEventListener('click', menu);
  }

  /** Aviso efêmero no topo: ultrapassagem, melhor volta, última volta… */
  toast(text, kind = '', ms = 1900) {
    const d = document.createElement('div');
    d.className = `toast ${kind}`.trim();
    d.textContent = text;
    this.el.toasts.appendChild(d);
    setTimeout(() => {
      d.classList.add('out');
      setTimeout(() => d.remove(), 320);
    }, ms);
    // no máximo quatro na tela
    while (this.el.toasts.children.length > 4) this.el.toasts.firstChild.remove();
  }

  clearToasts() { this.el.toasts.replaceChildren(); }

  /* ---------------- telas ---------------- */

  /** Passa a interface para as tintas do cartaz de um piloto. */
  setInk(animal) {
    const p = POSTERS[animal.name], st = this.el.screen.style;
    for (const k of ['field', 'near', 'ink', 'pop']) st.setProperty('--' + k, hex(p[k]));
    st.setProperty('--cream', hex(CREAM));
    this.el.wipe.style.background = hex(p.near);
  }

  /** Ficha do piloto escolhido, ao lado do kart. */
  setPilot(animal) {
    const e = this.el;
    this.setInk(animal);
    e.pilotNum.textContent = `Nº ${animal.num}`;
    e.pilotName.textContent = animal.name;
    e.pilotName.style.setProperty('--n', animal.name.length);
    e.pilotLine.textContent = POSTERS[animal.name].line;
    for (const c of e.pickGrid.children) {
      const on = c.dataset.name === animal.name;
      c.classList.toggle('sel', on);
      c.setAttribute('aria-pressed', String(on));
      // só mexe na fileira, e só quando ela rola (celular)
      if (on && e.pickGrid.scrollWidth > e.pickGrid.clientWidth) {
        e.pickGrid.scrollTo({ left: c.offsetLeft - (e.pickGrid.clientWidth - c.offsetWidth) / 2, behavior: 'smooth' });
      }
    }
  }

  /** Fileira de pilotos. Setas trocam; Enter no escolhido larga. */
  buildPicker(animals, onPick) {
    const grid = this.el.pickGrid;
    grid.replaceChildren(...animals.map((a) => {
      const card = document.createElement('button');
      card.className = 'pick-card';
      card.dataset.name = a.name;
      const face = document.createElement('span');
      face.className = 'face';
      face.style.background = hex(POSTERS[a.name].field);
      const src = this.portraits.get(a.name);
      if (src) {
        const img = document.createElement('img');
        img.src = src;
        img.alt = '';
        img.draggable = false;
        face.appendChild(img);
      }
      const nm = document.createElement('span');
      nm.className = 'nm';
      nm.textContent = a.name;
      card.append(face, nm);
      card.addEventListener('click', () => onPick(a));
      card.addEventListener('keydown', (ev) => {
        if (ev.key !== 'Enter' || !card.classList.contains('sel')) return;
        ev.preventDefault(); // Enter em quem já está escolhido larga, em vez de reescolher
        this.el.startBtn.click();
      });
      return card;
    }));

    this.pickKeys ??= addEventListener('keydown', (ev) => {
      const dir = { ArrowLeft: -1, ArrowRight: 1 }[ev.key];
      if (!dir || !this.menuOpen) return;
      const cards = [...this.el.pickGrid.children];
      const at = cards.findIndex((c) => c.classList.contains('sel'));
      const to = cards[(at + dir + cards.length) % cards.length];
      to.click();
      if (this.el.pickGrid.contains(document.activeElement)) to.focus({ preventScroll: true });
    }) ?? true;
  }

  /** Grupo de botões de escolha única: `options` é [{ value, label }]. */
  buildOptions(box, options, selected, onPick) {
    box.replaceChildren();
    for (const { value, label } of options) {
      const b = document.createElement('button');
      b.className = 'opt-btn' + (value === selected ? ' sel' : '');
      b.setAttribute('aria-pressed', String(value === selected));
      b.textContent = label;
      b.addEventListener('click', () => {
        for (const c of box.children) { c.classList.remove('sel'); c.setAttribute('aria-pressed', 'false'); }
        b.classList.add('sel');
        b.setAttribute('aria-pressed', 'true');
        onPick(value);
      });
      box.appendChild(b);
    }
  }

  buildLapsPicker(options, selected, onPick) {
    this.buildOptions(this.el.lapsOpts, options.map((n) => ({ value: n, label: String(n) })), selected, onPick);
  }

  buildDifficultyPicker(options, selected, onPick) {
    this.buildOptions(this.el.diffOpts, options.map((d) => ({ value: d.id, label: d.name })), selected, onPick);
  }

  setRecords(text) { this.el.records.textContent = text; }

  /** Abre o cartaz em um dos dois arranjos do CSS: 'menu' ou 'podium'. */
  openScreen(mode) {
    const e = this.el;
    this.menuOpen = mode === 'menu';
    e.screen.className = mode;
    document.body.classList.add('no-hud');
    this.clearToasts();
    this.clearEffects();
    this.setNotice(null);
    this.showPause(false);
    e.controlsBox.open = false;
    e.screen.scrollTop = 0;
  }

  showMenu({ pitch, cta }) {
    this.openScreen('menu');
    this.el.pitch.textContent = pitch;
    this.el.startBtn.textContent = cta;
  }

  showPodium({ winner, title, subtitle, rows, cta }) {
    const e = this.el;
    this.openScreen('podium');
    this.setInk(winner);
    e.resultTitle.textContent = title;
    e.resultSub.textContent = subtitle;
    e.startBtn.textContent = cta;
    e.standings.innerHTML = '<thead><tr><th></th><th></th><th></th><th>tempo</th><th>melhor volta</th></tr></thead><tbody>'
      + rows.map((r) => {
        const src = this.portraits.get(r.name);
        return `<tr class="${r.me ? 'me' : ''}">
          <td class="p">${r.pos}</td>
          <td class="f"><span class="face" style="background:${hex(POSTERS[r.name].field)}">${src ? `<img src="${src}" alt="">` : ''}</span></td>
          <td class="n">${r.name}${r.me ? '<small>você</small>' : ''}</td>
          <td>${r.time}</td><td>${r.best}</td>
        </tr>`;
      }).join('') + '</tbody>';
  }

  /** Retângulo livre para o desenho 3D e altura onde começa o chão, em px. */
  stageArea() {
    const { left, top, width, height } = this.el.spot.getBoundingClientRect();
    return [{ left, top, width, height }, this.el.dock.getBoundingClientRect().top];
  }

  hideScreen() {
    if (!this.el.screen.classList.contains('hidden')) {
      // o papel cobre a tela e sai de cena, revelando a pista
      this.el.wipe.classList.remove('go');
      void this.el.wipe.offsetWidth;
      this.el.wipe.classList.add('go');
    }
    this.menuOpen = false;
    this.el.screen.classList.add('hidden');
    document.body.classList.remove('no-hud');
  }

  onStart(fn) { this.el.startBtn.addEventListener('click', fn); }
  onBack(fn) { this.el.backBtn.addEventListener('click', fn); }
}
