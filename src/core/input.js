// Keyboard, gamepad and touch folded into one state the physics can read.
// Everything sits under the left hand: WASD, Space, Q flip, E grab, Shift boost. Arrows work in place of WASD.
const GRABS = ['indy', 'method', 'melon', 'mute', 'stale', 'nose', 'tail'];
const LEFT = ['ArrowLeft', 'KeyA'], RIGHT = ['ArrowRight', 'KeyD'], UP = ['ArrowUp', 'KeyW'], DOWN = ['ArrowDown', 'KeyS'];
const PAD_KEYS = [[9, 'Escape'], [0, 'PadA'], [1, 'PadB'], [14, 'PadL'], [15, 'PadR'], [12, 'PadL'], [13, 'PadR'], [8, 'KeyR']];
const STICK = 46; // thumb travel, in CSS px, from centre to a full carve
export class Input {
  constructor(el) {
    this.keys = new Set(); this.taps = new Set(); this.at = {}; this.seq = 0; this.gn = 0; this.playing = false; this.on = {}; this.touch = { steer: 0, up: 0, down: 0, jump: false, boost: false, flip: false, grab: null }; this.pad = null; this.prevPad = {}; this.device = 'keys';
    addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.altKey || e.metaKey) return; // Ctrl+R and friends belong to the browser
      // Tab and Space only belong to the game mid-run; in the menus they move between buttons and press them
      if (e.code.startsWith('Arrow') || (e.code === 'Tab' && this.playing) || (e.code === 'Space' && (this.playing || !(e.target instanceof HTMLButtonElement)))) e.preventDefault();
      if (e.repeat) return; this.keys.add(e.code); this.taps.add(e.code); this.at[e.code] = ++this.seq; this.use('keys'); this.on.key?.(e.code, e);
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    const away = () => { this.release(); this.on.blur?.(); };
    addEventListener('blur', away); document.addEventListener('visibilitychange', () => { if (document.hidden) away(); this.on.visible?.(!document.hidden); });
    addEventListener('touchstart', () => this.use('touch'), { passive: true, capture: true }); // also lets :active work on iOS
    addEventListener('contextmenu', (e) => { if (this.device === 'touch' || this.playing) e.preventDefault(); });
    addEventListener('mousemove', () => this._cursor());
    this._touch(el);
    if (Input.touchFirst()) this.use('touch');
  }
  /** On-screen controls follow whatever was used last, so a paired pad or keyboard clears them. */
  use(d) { if (this.device !== d) { this.device = d; for (const c of ['touch', 'pad']) document.body.classList.toggle(c, d === c); if (d !== 'touch') this.release('touch'); } }
  /** Mid-run the mouse pointer is only in the way, so it goes once it has been still for a moment. */
  setPlaying(on) { this.playing = on; this._cursor(); }
  _cursor() { document.body.classList.remove('idle'); clearTimeout(this.idleT); if (this.playing) this.idleT = setTimeout(() => document.body.classList.add('idle'), 1200); }
  /** Let go of everything: the page lost focus or rotated under the player's thumbs. `what`: 'touch' leaves the
   *  keyboard alone; 'jump' keeps keys that are still physically down, so a held carve survives a restart or a pause. */
  release(what) { if (what !== 'touch') { this.taps.clear(); if (what === 'jump') this.keys.delete('Space'); else this.keys.clear(); this.hush = true; } Object.assign(this.touch, { steer: 0, up: 0, down: 0, jump: false, boost: false, flip: false, grab: null }); document.querySelectorAll('#pads .down').forEach((b) => b.classList.remove('down')); this._endStick?.(); }
  static touchFirst() { return navigator.maxTouchPoints > 0 && !!window.matchMedia?.('(pointer: coarse)').matches; }
  _touch(el) {
    // A stick that appears under the thumb. Its centre trails the thumb once the
    // stick is full over, so swapping edges never means dragging all the way back.
    let id = null, x0 = 0, y0 = 0, lx = 0, ly = 0; const T = this.touch, clamp1 = (v) => Math.max(-1, Math.min(1, v));
    const show = (nx, ny) => { const s = this.stick; if (!s) return; s.classList.add('on'); s.style.left = `${x0}px`; s.style.top = `${y0}px`; s.firstElementChild.style.transform = `translate(${(nx * 30).toFixed(1)}px,${(ny * 30).toFixed(1)}px)`; };
    const end = (this._endStick = () => { id = null; T.steer = T.up = T.down = 0; const s = this.stick; if (s) { s.classList.remove('on'); s.style.left = s.style.top = s.firstElementChild.style.transform = ''; } });
    el.addEventListener('touchstart', (e) => {
      e.preventDefault(); // no edge-swipe back, loupe or double-tap zoom mid-run
      if (id !== null && ![...e.touches].some((t) => t.identifier === id)) end();
      for (const t of e.changedTouches) if (id === null && t.clientX < innerWidth * 0.58) { id = t.identifier; x0 = lx = t.clientX; y0 = ly = t.clientY; show(0, 0); }
    }, { passive: false });
    el.addEventListener('touchmove', (e) => {
      for (const t of e.changedTouches) if (t.identifier === id) {
        // Thumbs swing in arcs. On snow the up or down part of a sideways stroke is drift, never a tuck or a brake; in the air diagonals are fair game.
        const mx = t.clientX - lx, my = t.clientY - ly; lx = t.clientX; ly = t.clientY; if (!this.air && Math.abs(mx) > Math.abs(my)) y0 += my;
        let dx = t.clientX - x0, dy = t.clientY - y0; const ex = dx - clamp1(dx / STICK) * STICK, ey = dy - clamp1(dy / STICK) * STICK; x0 += ex; y0 += ey; dx = (dx - ex) / STICK; dy = (dy - ey) / STICK;
        const ax = Math.abs(dx); T.steer = ax < 0.08 ? 0 : Math.sign(dx) * Math.pow((ax - 0.08) / 0.92, 1.15);
        const v = (on, d) => (d > (on ? 0.4 : 0.66) && d > ax * (on ? 0.5 : 0.75) ? 1 : 0); T.up = v(T.up, -dy); T.down = v(T.down, dy); show(dx, dy);
      }
    }, { passive: true });
    const up = (e) => { for (const t of e.changedTouches) if (t.identifier === id) end(); };
    el.addEventListener('touchend', up); el.addEventListener('touchcancel', up);
  }
  /** A fresh grab every press, so one button is all it takes. */
  nextGrab() { return GRABS[this.gn++ % GRABS.length]; }
  /** `value` may be a function, called once per press. `prop` may be one too: which control the button is right now. */
  bindButton(el, prop, value = true) {
    const T = this.touch, up = () => { for (const q of typeof prop === 'function' ? ['boost', 'flip'] : [prop]) T[q] = q === 'grab' ? null : false; };
    el.addEventListener('touchstart', (e) => e.preventDefault(), { passive: false }); // no long-press menu or buzz
    el.addEventListener('pointerdown', (e) => { e.preventDefault(); T[typeof prop === 'function' ? prop() : prop] = typeof value === 'function' ? value() : value; el.classList.add('down'); try { el.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ } });
    for (const n of ['pointerup', 'pointercancel', 'lostpointercapture']) el.addEventListener(n, () => { up(); el.classList.remove('down'); });
  }
  read(out) {
    // a key counts as down until a physics step has seen it (`taps` is cleared there), so quick taps never fall between frames
    const k = this.keys, q = this.taps, has = (c) => k.has(c) || q.has(c), t0 = (cs) => { let m = 0; for (const c of cs) if (has(c) && this.at[c] > m) m = this.at[c]; return m; };
    // with both directions down the newer press wins: rolling from A to D swaps edges with no dead spot between
    const l = t0(LEFT), r = t0(RIGHT), u = t0(UP), d = t0(DOWN);
    let steer = r > l ? 1 : l > r ? -1 : 0, up = u > d ? 1 : 0, down = d > u ? 1 : 0, jump = has('Space'), boost = has('ShiftLeft') || has('ShiftRight'), flip = has('KeyQ'), grab = null;
    if (has('KeyE')) { if (this.at.KeyE !== this.gAt) { this.gAt = this.at.KeyE; this.gKey = this.nextGrab(); } grab = this.gKey; }
    const t = this.touch; steer += t.steer; up = Math.max(up, t.up); down = Math.max(down, t.down); jump ||= t.jump; boost ||= t.boost; flip ||= t.flip; grab ||= t.grab;
    const ps = navigator.getGamepads?.() || []; let p = null; for (const g of ps) if (g?.connected && (g.mapping === 'standard' || (!p && g.buttons.length > 9))) { p = g; if (g.mapping === 'standard') break; }
    if (p) {
      const dz = (v) => (Math.abs(v) < 0.14 ? 0 : Math.sign(v) * Math.pow((Math.abs(v) - 0.14) / 0.86, 1.25)), b = (i) => p.buttons[i]?.pressed;
      const x = dz(p.axes[0] || 0), y = dz(p.axes[1] || 0); if (x || y || p.buttons.some((q) => q.pressed)) this.use('pad');
      steer += x + (b(15) ? 1 : 0) - (b(14) ? 1 : 0); up = Math.max(up, -y > 0.35 ? -y : 0, b(12) ? 1 : 0); down = Math.max(down, y > 0.35 ? y : 0, b(13) ? 1 : 0, p.buttons[6]?.value || 0);
      if (!b(0)) this.hush = false; else if (!this.hush) jump = true; boost ||= b(5) || (p.buttons[7]?.value || 0) > 0.4; if (b(2)) grab = 'indy'; if (b(3)) grab = 'method'; if (b(1)) flip = true; if (b(4)) grab = 'tail';
      const was = this.prevPad, now = (this.prevPad = {}); for (const [i] of PAD_KEYS) now[i] = b(i); now.u = y < -0.55; now.d = y > 0.55;
      for (const [i, code] of PAD_KEYS) if (now[i] && !was[i]) this.on.key?.(code); if (!this.playing) { if (now.u && !was.u) this.on.key?.('PadL'); if (now.d && !was.d) this.on.key?.('PadR'); }
    }
    out.steer = Math.max(-1, Math.min(1, steer)); out.up = up; out.down = down; out.jump = !!jump; out.boost = !!boost; out.flip = flip ? 1 : 0; out.grab = grab; return out;
  }
}
