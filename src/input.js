const KEYS = {
  up: ['ArrowUp', 'KeyW'],
  down: ['ArrowDown', 'KeyS'],
  left: ['ArrowLeft', 'KeyA'],
  right: ['ArrowRight', 'KeyD'],
  handbrake: ['Space'],
  boost: ['KeyX', 'KeyE'],
  back: ['KeyB'],
};

// controle padrão (layout "standard" da Gamepad API)
const PAD = { A: 0, B: 1, X: 2, Y: 3, LT: 6, RT: 7, START: 9, LEFT: 14, RIGHT: 15 };

export class Input {
  constructor() {
    this.down = new Set();
    this.touch = { up: false, down: false, left: false, right: false, boost: false };
    this.ctrl = { throttle: 0, brake: 0, steer: 0, handbrake: false, boost: false, back: false };
    this.padPrev = [];
    this.onRestart = null;
    this.onStart = null;
    this.onEscape = null;
    this.onBlur = null;
    this.onCamera = null;
    this.onMute = null;
    this.onHud = null;
    this.onQuality = null;
    this.onFirstInput = null;
    this._used = false;

    addEventListener('keydown', (e) => {
      if (e.repeat) return;
      // com o foco num botão da tela de menu, Enter/Espaço são do próprio
      // botão — senão largar pelo teclado dispararia a corrida duas vezes
      const inUI = e.target?.closest?.('#screen, #pause');
      if (inUI && ['Enter', 'NumpadEnter', 'Space'].includes(e.code)) return;
      this.down.add(e.code);
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
      if (e.code === 'KeyR') this.onRestart?.();
      if (e.code === 'Enter' || e.code === 'NumpadEnter') this.onStart?.();
      if (e.code === 'Escape') this.onEscape?.();
      if (e.code === 'KeyC') this.onCamera?.();
      if (e.code === 'KeyM') this.onMute?.();
      if (e.code === 'KeyH') this.onHud?.();
      if (e.code === 'KeyG') this.onQuality?.();
      if (!this._used) { this._used = true; this.onFirstInput?.(); }
    });
    addEventListener('keyup', (e) => this.down.delete(e.code));
    const release = () => { this.down.clear(); this.clearTouch(); this.onBlur?.(); };
    addEventListener('blur', release);
    document.addEventListener('visibilitychange', () => { if (document.hidden) release(); });

    this.setupTouch();
  }

  clearTouch() {
    for (const k of Object.keys(this.touch)) this.touch[k] = false;
    document.querySelectorAll('.tbtn.on').forEach((b) => b.classList.remove('on'));
  }

  /**
   * Botões de toque: só aparecem em telas sem teclado. Cada botão é um
   * pointer independente, então dá para acelerar e virar ao mesmo tempo.
   */
  setupTouch() {
    const coarse = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
    const pad = document.getElementById('touch');
    if (!coarse || !pad) return;
    pad.classList.remove('hidden');
    document.body.classList.add('touch'); // o CSS sobe os painéis de baixo

    const bind = (id, action) => {
      const el = document.getElementById(id);
      if (!el) return;
      const on = (e) => {
        e.preventDefault();
        el.setPointerCapture?.(e.pointerId);
        this.touch[action] = true;
        el.classList.add('on');
        if (!this._used) { this._used = true; this.onFirstInput?.(); }
      };
      const off = (e) => {
        e.preventDefault();
        this.touch[action] = false;
        el.classList.remove('on');
      };
      el.addEventListener('pointerdown', on);
      el.addEventListener('pointerup', off);
      el.addEventListener('pointercancel', off);
      el.addEventListener('pointerleave', off);
      el.addEventListener('contextmenu', (e) => e.preventDefault());
    };
    bind('t-gas', 'up');
    bind('t-brake', 'down');
    bind('t-left', 'left');
    bind('t-right', 'right');
    bind('t-boost', 'boost');
    document.getElementById('t-pause')?.addEventListener('click', () => this.onStart?.());
  }

  /** Primeiro controle conectado, ou null. */
  get pad() {
    const pads = navigator.getGamepads?.() ?? [];
    for (const p of pads) if (p?.connected && p.mapping === 'standard') return p;
    return null;
  }

  /** Vibração curta no controle, se ele suportar. */
  rumble(strength, ms = 160) {
    this.pad?.vibrationActuator?.playEffect?.('dual-rumble', {
      duration: ms, strongMagnitude: Math.min(1, strength), weakMagnitude: Math.min(1, strength * 0.7),
    })?.catch?.(() => {});
  }

  has(action) {
    return KEYS[action].some((k) => this.down.has(k)) || !!this.touch[action];
  }

  poll() {
    const c = this.ctrl;
    c.throttle = this.has('up') ? 1 : 0;
    c.brake = this.has('down') ? 1 : 0;
    // steer > 0 = direita (o ângulo do carro cresce nesse sentido)
    c.steer = (this.has('right') ? 1 : 0) - (this.has('left') ? 1 : 0);
    c.handbrake = this.has('handbrake');
    c.boost = this.has('boost');
    c.back = this.has('back');

    const p = this.pad;
    if (p) {
      const val = (i) => p.buttons[i]?.value ?? 0;
      const hit = (i) => !!p.buttons[i]?.pressed && !this.padPrev[i];
      c.throttle = Math.max(c.throttle, val(PAD.RT));
      c.brake = Math.max(c.brake, val(PAD.LT));
      // zona morta e curva suave: perto do centro o analógico fica mais fino
      const x = p.axes[0] ?? 0, m = Math.max(0, Math.abs(x) - 0.12) / 0.88;
      const stick = Math.sign(x) * m ** 1.4;
      const pads = val(PAD.RIGHT) - val(PAD.LEFT);
      if (!c.steer) c.steer = pads || stick;
      c.boost ||= val(PAD.A) > 0.5;
      c.handbrake ||= val(PAD.B) > 0.5;
      c.back ||= val(PAD.X) > 0.5;
      if (hit(PAD.START)) this.onStart?.();
      if (hit(PAD.Y)) this.onCamera?.();
      this.padPrev = p.buttons.map((b) => b.pressed);
    }
    return c;
  }
}
