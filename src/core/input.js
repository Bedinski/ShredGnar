// Keyboard, gamepad and touch folded into one state the physics can read.
const GRAB_KEYS = { KeyJ: 'indy', KeyK: 'melon', KeyL: 'method', KeyU: 'mute', KeyI: 'stale', KeyO: 'nose', KeyP: 'tail', KeyZ: 'indy', KeyX: 'melon', KeyC: 'method' };
export class Input {
  constructor(el) {
    this.keys = new Set(); this.on = {}; this.touch = { steer: 0, up: 0, down: 0, jump: false, boost: false, grab: null }; this.pad = null; this.prevPad = {}; this.device = 'keys';
    addEventListener('keydown', (e) => {
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'Tab'].includes(e.code) && !(e.target instanceof HTMLInputElement)) e.preventDefault();
      if (e.repeat) return; this.keys.add(e.code); this.device = 'keys'; this.on.key?.(e.code, e);
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('blur', () => { this.keys.clear(); this.on.blur?.(); });
    this._touch(el);
    if (Input.touchFirst()) { this.device = 'touch'; document.body.classList.add('touch'); }
  }
  static touchFirst() { return navigator.maxTouchPoints > 0 && !!window.matchMedia?.('(pointer: coarse)').matches; }
  _touch(el) {
    let id = null, x0 = 0, y0 = 0;
    el.addEventListener('touchstart', (e) => { this.device = 'touch'; document.body.classList.add('touch'); for (const t of e.changedTouches) if (id === null && t.clientX < innerWidth * 0.55) { id = t.identifier; x0 = t.clientX; y0 = t.clientY; } }, { passive: true });
    el.addEventListener('touchmove', (e) => { for (const t of e.changedTouches) if (t.identifier === id) { const dx = (t.clientX - x0) / 58, dy = (t.clientY - y0) / 62; this.touch.steer = Math.max(-1, Math.min(1, dx)); this.touch.up = dy < -0.55 ? 1 : 0; this.touch.down = dy > 0.55 ? 1 : 0; } }, { passive: true });
    const end = (e) => { for (const t of e.changedTouches) if (t.identifier === id) { id = null; Object.assign(this.touch, { steer: 0, up: 0, down: 0 }); } };
    el.addEventListener('touchend', end); el.addEventListener('touchcancel', end);
  }
  bindButton(el, prop, value = true) {
    const off = prop === 'grab' ? null : false;
    el.addEventListener('pointerdown', (e) => { e.preventDefault(); this.touch[prop] = value; el.classList.add('down'); try { el.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ } });
    for (const n of ['pointerup', 'pointercancel']) el.addEventListener(n, () => { this.touch[prop] = off; el.classList.remove('down'); });
  }
  read(out) {
    const k = this.keys, h = (...c) => c.some((x) => k.has(x));
    let steer = (h('ArrowRight', 'KeyD') ? 1 : 0) - (h('ArrowLeft', 'KeyA') ? 1 : 0), up = h('ArrowUp', 'KeyW') ? 1 : 0, down = h('ArrowDown', 'KeyS') ? 1 : 0, jump = h('Space'), boost = h('ShiftLeft', 'ShiftRight'), grab = null;
    for (const c in GRAB_KEYS) if (k.has(c)) grab = GRAB_KEYS[c];
    const t = this.touch; steer += t.steer; up = Math.max(up, t.up); down = Math.max(down, t.down); jump ||= t.jump; boost ||= t.boost; grab ||= t.grab;
    const p = [...(navigator.getGamepads?.() || [])].find((q) => q && q.connected);
    if (p) {
      const dz = (v) => (Math.abs(v) < 0.14 ? 0 : Math.sign(v) * Math.pow((Math.abs(v) - 0.14) / 0.86, 1.25)), b = (i) => p.buttons[i]?.pressed;
      const x = dz(p.axes[0] || 0), y = dz(p.axes[1] || 0); if (x || y || p.buttons.some((q) => q.pressed)) this.device = 'pad';
      steer += x + (b(15) ? 1 : 0) - (b(14) ? 1 : 0); up = Math.max(up, -y > 0.35 ? -y : 0, b(12) ? 1 : 0); down = Math.max(down, y > 0.35 ? y : 0, b(13) ? 1 : 0, p.buttons[6]?.value || 0);
      jump ||= b(0); boost ||= b(5) || (p.buttons[7]?.value || 0) > 0.4; if (b(2)) grab = 'indy'; if (b(3)) grab = 'method'; if (b(1)) grab = 'melon'; if (b(4)) grab = 'tail';
      for (const [i, code] of [[9, 'Escape'], [0, 'PadA'], [1, 'PadB'], [14, 'PadL'], [15, 'PadR'], [8, 'KeyR']]) { if (b(i) && !this.prevPad[i]) this.on.key?.(code); this.prevPad[i] = b(i); }
    }
    out.steer = Math.max(-1, Math.min(1, steer)); out.up = up; out.down = down; out.jump = !!jump; out.boost = !!boost; out.grab = grab; return out;
  }
}
