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
      total: document.getElementById('total'),
      time: document.getElementById('time'),
      last: document.getElementById('last'),
      best: document.getElementById('best'),
      gap: document.getElementById('gap'),
      gapLabel: document.getElementById('gap-label'),
      delta: document.getElementById('delta'),
      tower: document.getElementById('tower'),
      turbo: document.getElementById('turbo'),
      turboFill: document.querySelector('#turbo i'),
      turboLabel: document.getElementById('turbo-label'),
      draft: document.getElementById('draft'),
      notice: document.getElementById('notice'),
      help: document.getElementById('help'),
      hud: document.getElementById('hud'),
      pause: document.getElementById('pause'),
      pauseStatus: document.getElementById('p-status'),
      resumeBtn: document.getElementById('p-resume'),
      restartBtn: document.getElementById('p-restart'),
      menuBtn: document.getElementById('p-menu'),
      keys: document.getElementById('p-keys'),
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
      paints: document.getElementById('paints'),
      paintName: document.getElementById('paint-name'),
      spot: document.getElementById('stage-spot'),
      dock: document.getElementById('dock'),
      wipe: document.getElementById('wipe'),
      pickGrid: document.getElementById('pick-grid'),
      lapsOpts: document.getElementById('laps-opts'),
      standings: document.getElementById('standings'),
      startBtn: document.getElementById('start-btn'),
      backBtn: document.getElementById('back-btn'),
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
    // a folha de controles do menu, repetida na pausa
    this.el.keys.replaceChildren(...document.getElementById('controls-sheet').cloneNode(true).childNodes);
    this.sheets = ['p-keys', 'p-sound'].map((id) => ({ sheet: document.getElementById(id), btn: document.getElementById(id + '-btn') }));
    for (const s of this.sheets) s.btn.addEventListener('click', () => this.showSheet(s.sheet.classList.contains('hidden') ? s : null));
    // uma casa por algarismo: a velocidade muda sem o número dançar
    this.digits = Array.from({ length: 3 }, () => this.el.speed.appendChild(document.createElement('span')));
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

    // recorte do oval: borda escura, miolo na cor da serra, pista de papel
    const { near, far, pop, cream } = this.ink;
    const road = TRACK.width * this.scale + 3;
    g.lineJoin = g.lineCap = 'round';
    g.strokeStyle = near;
    g.lineWidth = road + 8;
    g.stroke(this.trackPath);
    g.fillStyle = far;
    g.fill(this.trackPath);
    g.lineWidth = road + 4;
    g.stroke(this.trackPath);
    g.strokeStyle = cream;
    g.lineWidth = road;
    g.stroke(this.trackPath);

    // linha de chegada quadriculada
    const s = sample(0, 0, {});
    const fx = this.cx + s.x * this.scale, fy = this.cy + s.z * this.scale;
    g.fillStyle = near;
    for (let i = 0; i < 8; i++) g.fillRect(fx - road / 2 + (i >> 1) * road / 4, fy - 2.5 + ((i ^ (i >> 1)) & 1) * 2.5, road / 4, 2.5);

    // rivais primeiro, para o jogador ficar sempre por cima
    for (const c of cars) {
      if (c === player) continue;
      const x = this.cx + c.x * this.scale;
      const y = this.cy + c.z * this.scale;
      if (c === leader) { // alvo em volta de quem lidera
        g.fillStyle = near;
        g.beginPath();
        g.arc(x, y, 7, 0, Math.PI * 2);
        g.fill();
        g.fillStyle = cream;
        g.beginPath();
        g.arc(x, y, 5.4, 0, Math.PI * 2);
        g.fill();
      }
      g.fillStyle = hex(c.color);
      g.strokeStyle = near;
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
    g.moveTo(10, 0);
    g.lineTo(-6, 6.4);
    g.lineTo(-3, 0);
    g.lineTo(-6, -6.4);
    g.closePath();
    g.fillStyle = pop;
    g.strokeStyle = near;
    g.lineWidth = 2;
    g.fill();
    g.stroke();
    g.restore();
  }

  /* ---------------- tacômetro ---------------- */

  drawTacho(ratio, gear, rpm) {
    const g = this.tctx;
    const w = this.tacho.width, h = this.tacho.height;
    g.clearRect(0, 0, w, h);

    const { pop, cream } = this.ink;
    const cx = w / 2, cy = h - 16, R = 122;
    const ang = (t) => Math.PI * (1 + t);
    // tira de papel entre dois ângulos e dois raios
    const strip = (t0, t1, r0, r1, color) => {
      g.fillStyle = color;
      g.beginPath();
      g.arc(cx, cy, r1, ang(t0), ang(t1));
      g.arc(cx, cy, r0, ang(t1), ang(t0), true);
      g.fill();
    };

    // leque de tiras que engrossa com a velocidade; o fim é a bandeira
    const N = 28, FLAG = 6;
    for (let i = 0; i < N; i++) {
      const on = ratio > (i + 0.5) / N;
      const a = i / N, b = (i + 1) / N;
      const deep = 10 + 14 * a;
      if (i < N - FLAG) {
        g.globalAlpha = on ? 1 : 0.2;
        strip(a + 0.004, b - 0.004, R - deep, R, on ? pop : cream);
      } else {
        g.globalAlpha = on ? 1 : 0.42;
        const mid = R - 12;
        strip(a, b, i & 1 ? mid : R - 24, i & 1 ? R : mid, cream);
        if (on) strip(a, b, i & 1 ? R - 24 : mid, i & 1 ? mid : R, pop);
      }
    }

    // luzes de troca: acendem com o giro, da esquerda para a direita
    for (let i = 0; i < 7; i++) {
      const a = ang(0.5 + (i - 3) * 0.055);
      const on = rpm > 0.62 + i * 0.05;
      g.globalAlpha = on ? 1 : 0.22;
      g.fillStyle = on && i > 4 ? pop : cream;
      g.beginPath();
      g.arc(cx + Math.cos(a) * (R - 34), cy + Math.sin(a) * (R - 34), 3.6, 0, Math.PI * 2);
      g.fill();
    }
    g.globalAlpha = 1;

    g.fillStyle = cream;
    g.font = '400 24px Caprasimo, Georgia, serif';
    g.textAlign = 'center';
    g.fillText(gear, cx, cy - 58);
  }

  /* ---------------- estado por frame ---------------- */

  update(st, dt = 0.016) {
    const e = this.el;
    this.text(e.lap, `${st.lap} de ${st.laps}`);
    this.text(e.pos, `${st.pos}º`);
    this.text(e.total, `de ${st.total}`);
    this.text(e.gapLabel, `Para o ${st.pos > 1 ? st.pos - 1 : 2}º`);
    this.text(e.time, formatTime(st.time));
    this.text(e.last, formatTime(st.last));
    this.text(e.best, formatTime(st.best));
    this.text(e.gap, st.gap);
    const kmh = String(Math.round(st.speedKmh));
    this.digits.forEach((d, i) => {
      this.text(d, kmh[i] ?? '');
      d.hidden = i >= kmh.length;
    });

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
    this.showSheet(null);
    if (!on) return;
    this.el.pauseStatus.textContent = `Volta ${this.el.lap.textContent}, em ${this.el.pos.textContent} lugar`;
    this.el.resumeBtn.focus({ preventScroll: true });
  }

  /** Abre uma das folhas da pausa (controles, som) e fecha a outra. */
  showSheet(open) {
    for (const s of this.sheets) {
      s.sheet.classList.toggle('hidden', s !== open);
      s.btn.setAttribute('aria-expanded', String(s === open));
    }
  }

  /** Fecha as folhas da pausa; devolve se havia alguma aberta. */
  closeSheets() {
    const open = this.sheets.some((s) => !s.sheet.classList.contains('hidden'));
    this.showSheet(null);
    return open;
  }

  /** Réguas de volume no menu e na pausa, sempre iguais. onChange(tipo, 0..10, soltou). */
  buildVolumes(values, onChange) {
    const boxes = [...document.querySelectorAll('.volumes')];
    for (const box of boxes) {
      for (const [kind, label] of [['music', 'Música'], ['fx', 'Efeitos']]) {
        const row = document.createElement('label'), name = document.createElement('span'), bar = document.createElement('input'), out = document.createElement('output');
        name.textContent = label;
        Object.assign(bar, { type: 'range', min: 0, max: 10, step: 1 });
        bar.dataset.kind = kind;
        const change = (done) => { this.showVolume(kind, bar.valueAsNumber); onChange(kind, bar.valueAsNumber, done); };
        bar.addEventListener('input', () => change(false));
        bar.addEventListener('change', () => change(true));
        row.append(name, bar, out);
        box.append(row);
      }
      const tip = document.createElement('p');
      tip.innerHTML = 'A tecla <kbd>M</kbd> liga e desliga tudo.';
      box.append(tip);
    }
    for (const kind in values) this.showVolume(kind, values[kind]);
  }

  showVolume(kind, value) {
    for (const bar of document.querySelectorAll(`[data-kind=${kind}]`)) {
      bar.value = value;
      bar.style.setProperty('--at', `${value * 10}%`);
      bar.nextElementSibling.textContent = value || 'mudo';
    }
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

  /** Passa uma parte da interface para as tintas do cartaz de um piloto. */
  setInk(animal, box) {
    const p = POSTERS[animal.name];
    const ink = { cream: hex(CREAM) };
    for (const k of ['field', 'sun', 'far', 'near', 'ink', 'pop']) ink[k] = hex(p[k]);
    for (const k in ink) box.style.setProperty('--' + k, ink[k]);
    this.el.wipe.style.background = ink.near;
    return ink;
  }

  /** Ficha do piloto escolhido, ao lado do kart. */
  setPilot(animal) {
    const e = this.el;
    this.setInk(animal, e.screen);
    this.ink = this.setInk(animal, e.hud); // a corrida segue nas cores de quem você pilota
    e.pilotNum.textContent = `Nº ${animal.num}`;
    e.pilotName.textContent = animal.name;
    e.pilotName.style.setProperty('--n', animal.name.length);
    e.pilotLine.textContent = POSTERS[animal.name].line;
    for (const b of e.paints.children) {
      const on = Number(b.value) === animal.paint;
      b.setAttribute('aria-pressed', String(on));
      if (on) e.paintName.textContent = b.title + (animal.teamPaint == null ? ', a original' : '');
    }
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

  /** Enter em quem já está escolhido larga, em vez de escolher de novo. */
  enterStarts(btn, chosen) {
    btn.addEventListener('keydown', (ev) => {
      if (ev.key !== 'Enter' || !chosen()) return;
      ev.preventDefault();
      this.el.startBtn.click();
    });
  }

  /** Amostras de tinta do kart: `paints` é [{ paint, name }]. */
  buildPaints(paints, onPick) {
    this.el.paints.replaceChildren(...paints.map(({ paint, name }) => {
      const b = document.createElement('button');
      b.value = paint;
      b.title = name;
      b.setAttribute('aria-label', name);
      b.style.setProperty('--paint', hex(paint));
      b.addEventListener('click', () => onPick(paint));
      this.enterStarts(b, () => b.getAttribute('aria-pressed') === 'true');
      return b;
    }));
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
      this.enterStarts(card, () => card.classList.contains('sel'));
      return card;
    }));

    this.pickKeys ??= addEventListener('keydown', (ev) => {
      const dir = { ArrowLeft: -1, ArrowRight: 1 }[ev.key];
      if (!dir || !this.menuOpen || ev.target.type === 'range') return;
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
    for (const d of document.querySelectorAll('.slip')) d.open = false;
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
    this.setInk(winner, e.screen);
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
