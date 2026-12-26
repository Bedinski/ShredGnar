import { clamp, lerp, smooth } from './math.js';

// All sound is synthesised: filtered noise for wind and edges, a small step
// sequencer for the music. Nothing is loaded from disk.
export class Audio {
  constructor() { this.ctx = null; this.muted = false; this.step = 0; this.next = 0; this.track = null; this.energy = 0; }
  start() {
    if (this.ctx) { this.ctx.resume?.(); return; }
    const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
    const c = (this.ctx = new AC());
    this.master = c.createGain(); this.master.gain.value = this.muted ? 0 : 0.85;
    const lim = c.createDynamicsCompressor(); lim.threshold.value = -10; lim.ratio.value = 8; lim.attack.value = 0.004; lim.release.value = 0.16; this.master.connect(lim).connect(c.destination);
    const n = c.sampleRate * 3, b = (this.noise = c.createBuffer(1, n, c.sampleRate)), d = b.getChannelData(0); let br = 0; for (let i = 0; i < n; i++) { const w = Math.random() * 2 - 1; br = br * 0.86 + w * 0.14; d[i] = w * 0.55 + br * 1.4; }
    const loop = (type, f, q) => { const s = c.createBufferSource(); s.buffer = b; s.loop = true; s.loopStart = Math.random(); const fl = c.createBiquadFilter(); fl.type = type; fl.frequency.value = f; fl.Q.value = q; const g = c.createGain(); g.gain.value = 0; s.connect(fl).connect(g).connect(this.master); s.start(); return { f: fl.frequency, g: g.gain, q: fl.Q }; };
    this.wind = loop('bandpass', 420, 0.6); this.air = loop('highpass', 2600, 0.4); this.carve = loop('bandpass', 1500, 0.8); this.base = loop('lowpass', 260, 0.5); this.grind = loop('bandpass', 2900, 5);
    this.mus = c.createGain(); this.mus.gain.value = 0.0; this.lp = c.createBiquadFilter(); this.lp.type = 'lowpass'; this.lp.frequency.value = 900; this.mus.connect(this.lp).connect(this.master);
    const dl = c.createDelay(1), fb = c.createGain(), wet = c.createGain(); this.dl = dl; dl.delayTime.value = 0.36; fb.gain.value = 0.36; wet.gain.value = 0.3; this.send = c.createGain(); this.send.connect(dl); dl.connect(fb).connect(dl); dl.connect(wet).connect(this.mus);
    this.next = c.currentTime + 0.1;
  }
  setMuted(m) { this.muted = m; if (this.ctx) this.master.gain.setTargetAtTime(m ? 0 : 0.85, this.ctx.currentTime, 0.03); }
  setTrack(t) { this.track = t; this.step = 0; if (this.ctx) this.next = Math.max(this.next, this.ctx.currentTime + 0.05); }
  update(r, playing) {
    const c = this.ctx; if (!c) return; const t = c.currentTime, set = (p, v, k = 0.05) => { if (Math.abs(v - (p.aim ?? 1e9)) <= Math.abs(v) * 0.004) return; p.aim = v; p.setTargetAtTime(v, t, k); };
    const sp = playing ? r.speed : 0, g = r.mode === 'ground' && playing, a = r.mode === 'air' && playing, sn = clamp(sp / 34);
    set(this.wind.g, 0.02 + 0.20 * sn * sn + (a ? 0.05 : 0), 0.12); set(this.wind.f, 260 + 760 * sn + (a ? 220 : 0), 0.12); set(this.air.g, 0.05 * sn * sn, 0.15);
    const bite = g ? clamp(Math.abs(r.edge) * sp * 0.030 + Math.abs(r.vR) * 0.075 + r.brake * sp * 0.05) : 0;
    set(this.carve.g, bite * 0.42, 0.035); set(this.carve.f, lerp(2300, 900, r.powder) + bite * 900 - r.brake * 300, 0.05); set(this.base.g, g ? (0.10 + 0.16 * r.powder) * sn : 0, 0.05); set(this.base.f, 170 + sp * 9);
    set(this.grind.g, r.mode === 'rail' && playing ? 0.16 : 0, 0.02); set(this.grind.f, 2100 + sp * 50);
    set(this.mus.gain, playing ? 0.34 : 0.22, 0.4); this.energy = lerp(this.energy, playing ? smooth(5, 24, sp) : 0.1, 0.02); set(this.lp.frequency, a ? 620 : 700 + 7200 * this.energy * this.energy, a ? 0.12 : 0.3); // music ducks under the lip, opens on landing
    this._sequence();
  }
  _env(g, t, a, d, v) { g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(v, t + a); g.gain.exponentialRampToValueAtTime(0.0001, t + a + d); }
  _tone(t, f, d, v, type = 'triangle', out = this.mus, send = 0, cut = 0) { const c = this.ctx, o = c.createOscillator(), g = c.createGain(); o.type = type; o.frequency.value = f; this._env(g, t, 0.006, d, v); let n = o; if (cut) { const l = c.createBiquadFilter(); l.type = 'lowpass'; l.frequency.setValueAtTime(cut * 2.6, t); l.frequency.exponentialRampToValueAtTime(cut, t + d); n = o.connect(l); } n.connect(g); g.connect(out); if (send) { const s = c.createGain(); s.gain.value = send; g.connect(s).connect(this.send); } o.start(t); o.stop(t + d + 0.05); return o; }
  _hit(t, type, f, q, d, v, out = this.mus) { const c = this.ctx, s = c.createBufferSource(), l = c.createBiquadFilter(), g = c.createGain(); s.buffer = this.noise; l.type = type; l.frequency.value = f; l.Q.value = q; this._env(g, t, 0.002, d, v); s.connect(l).connect(g).connect(out); s.start(t, Math.random() * 2); s.stop(t + d + 0.05); }
  _sequence() {
    const c = this.ctx, T = this.track; if (!T) return; const sx = 60 / T.bpm / 4; this.dl.delayTime.value = Math.min(0.95, sx * 3); if (this.next < c.currentTime - 0.3) this.next = c.currentTime + 0.05;
    const hz = (m) => 440 * Math.pow(2, (m - 69) / 12), sc = (i) => T.root + T.scale[((i % 5) + 5) % 5] + 12 * Math.floor(i / 5);
    while (this.next < c.currentTime + 0.16) {
      const s = this.step, t = this.next + (s & 1 ? sx * 0.12 : 0), b = s % 16, bar = Math.floor(s / 16), ch = [0, 0, 3, 2, 0, 0, 4, 1][bar % 8], hot = this.energy > 0.35, mood = T.mood;
      const kick = [[0, 6, 10], [0, 10], [0, 3, 8, 11], [0, 4, 8, 12]][mood], snare = [[4, 12], [8], [4, 12], [4, 12]][mood];
      if (kick.includes(b)) { const o = this._tone(t, 118, 0.26, 0.85, 'sine'); o.frequency.setValueAtTime(136, t); o.frequency.exponentialRampToValueAtTime(43, t + 0.13); }
      if (snare.includes(b) && (hot || bar % 2)) { this._hit(t, 'bandpass', 1900, 0.7, 0.16, 0.42); this._tone(t, 188, 0.08, 0.2); }
      if (hot ? b % 2 === 0 || (b * 7 + bar) % 11 === 0 : b % 4 === 2) this._hit(t, 'highpass', 7600, 0.6, b % 4 === 2 ? 0.075 : 0.032, 0.13);
      if ([0, 3, 6, 8, 11, 14].includes(b) && (hot || b < 9)) this._tone(t, hz(sc(ch) - 24 + (b === 14 ? 12 : 0)), sx * 1.9, 0.44, 'sawtooth', this.mus, 0, 210);
      if (b === 0) for (const k of [0, 2, 4, 6]) this._tone(t, hz(sc(ch + k)), sx * 15, 0.055, 'sawtooth', this.mus, 0.5, 620);
      const arp = [[0, 4, 7, 9], [0, 5, 7, 4], [0, 7, 4, 10], [0, 4, 9, 7]][mood], hits = [0b1001001001001001, 0b0000100001000001, 0b1001001001010010, 0b0101101101101101][mood];
      if ((hits >> b) & 1) this._tone(t, hz(sc(ch + arp[(s * 3 + bar) % 4]) + 12), sx * 2.2, 0.11, 'triangle', this.mus, 0.8);
      this.step++; this.next += sx;
    }
  }
  /** Beats since the track began, as heard now. Null while there is no sound. */
  beat() { const c = this.ctx; return c?.state === 'running' && this.track ? (this.step - ((this.next - c.currentTime) * this.track.bpm * 4) / 60) / 4 : null; }
  /** The yeti: a buzzy throat through two vowel resonances. Each syllable is [start, length, pitch from, via, to, vowel from, vowel to]. */
  voice(kind, vol = 1, pan = 0) {
    const c = this.ctx; if (!c || vol < 0.02) return; const t0 = c.currentTime, A = [760, 1180], E = [480, 1850], O = [430, 820], OO = [310, 720];
    if (kind === 'throw') { this._hit(t0, 'bandpass', 900, 1.1, 0.2, 0.5 * vol, this.master); return; }
    const S = { hey: [[0, 0.42, 165, 250, 205, E, [330, 2150]]], woo: [[0, 0.62, 190, 345, 300, OO, O]], haha: [0, 1, 2, 3].map((i) => [i * 0.145, 0.12, 235 - i * 14, 220 - i * 14, 175 - i * 12, A, A]), aww: [[0, 0.62, 225, 190, 128, A, OO]], ooh: [[0, 0.5, 250, 215, 165, OO, OO]], oof: [[0, 0.2, 175, 130, 92, O, OO]], rawr: [[0, 0.72, 112, 168, 96, O, A, 1]] }[kind];
    const out = c.createGain(); out.gain.value = vol; if (c.createStereoPanner) { const p = c.createStereoPanner(); p.pan.value = clamp(pan, -1, 1); out.connect(p).connect(this.master); } else out.connect(this.master);
    for (const [at, d, f0, f1, f2, v0, v1, growl] of S) {
      const t = t0 + at + 0.01, o = c.createOscillator(), sub = c.createOscillator(), env = c.createGain(), k = 0.95 + Math.random() * 0.1; o.type = 'sawtooth'; sub.type = 'triangle';
      for (const [q, m] of [[o, k], [sub, k / 2]]) { q.frequency.setValueAtTime(f0 * m, t); q.frequency.linearRampToValueAtTime(f1 * m, t + d * 0.35); q.frequency.linearRampToValueAtTime(f2 * m, t + d); }
      env.gain.setValueAtTime(0.0001, t); env.gain.linearRampToValueAtTime(1, t + Math.min(0.05, d * 0.25)); env.gain.setValueAtTime(1, t + d * 0.55); env.gain.exponentialRampToValueAtTime(0.0001, t + d);
      if (growl) { const l = c.createOscillator(), a = c.createGain(); l.type = 'square'; l.frequency.value = 27; a.gain.value = 26; l.connect(a); a.connect(o.frequency); a.connect(sub.frequency); l.start(t); l.stop(t + d); }
      [0, 1].forEach((i) => { const b = c.createBiquadFilter(), g = c.createGain(); b.type = 'bandpass'; b.Q.value = i ? 7 : 4.5; b.frequency.setValueAtTime(v0[i], t); b.frequency.linearRampToValueAtTime(v1[i], t + d * 0.8); g.gain.value = i ? 0.75 : 1.5; o.connect(b).connect(g).connect(env); });
      const lo = c.createGain(); lo.gain.value = 0.22; sub.connect(lo).connect(env); env.connect(out); o.start(t); sub.start(t); o.stop(t + d + 0.02); sub.stop(t + d + 0.02);
    }
  }
  play(name, p = 1) {
    const c = this.ctx; if (!c) return; const t = c.currentTime, o = this.master;
    if (name === 'land') { this._hit(t, 'lowpass', 380, 0.7, 0.24, 0.30 + 0.5 * p, o); this._hit(t, 'bandpass', 1500, 0.5, 0.34, 0.16 + 0.24 * p, o); const k = this._tone(t, 90, 0.2, 0.34 * p + 0.1, 'sine', o); k.frequency.exponentialRampToValueAtTime(38, t + 0.16); }
    if (name === 'pop') { this._hit(t, 'bandpass', 950, 1.2, 0.07, 0.5, o); this._hit(t, 'highpass', 3600, 0.7, 0.13, 0.12, o); }
    if (name === 'crash') { this._hit(t, 'lowpass', 520, 0.6, 0.7, 1.0, o); this._hit(t + 0.06, 'bandpass', 1700, 0.4, 0.8, 0.45, o); }
    if (name === 'trick') [0, 4, 7, 9].forEach((n, i) => this._tone(t + i * 0.055, 440 * Math.pow(2, (this.track.root - 45 + this.track.scale[n % 5] + 12 * Math.floor(n / 5)) / 12), 0.24, 0.10 + 0.03 * p, 'triangle', o, 0.5));
    if (name === 'near') { this._hit(t, 'bandpass', 760, 2.4, 0.24, 0.42, o); }
    if (name === 'clink') { this._tone(t, 1870, 0.16, 0.12, 'square', o); this._tone(t, 2790, 0.22, 0.09, 'triangle', o); this._hit(t, 'highpass', 4200, 0.8, 0.08, 0.3, o); }
    if (name === 'slap') { this._hit(t, 'bandpass', 1450, 0.8, 0.09, 1.1, o); this._hit(t, 'highpass', 3200, 0.6, 0.05, 0.5, o); }
    if (name === 'boing') { const k = this._tone(t, 150, 0.42, 0.4, 'sine', o); k.frequency.setValueAtTime(130, t); k.frequency.exponentialRampToValueAtTime(330, t + 0.12); k.frequency.exponentialRampToValueAtTime(190, t + 0.4); this._hit(t, 'lowpass', 420, 0.7, 0.2, 0.6, o); }
    if (name === 'ui') this._tone(t, 620, 0.09, 0.12, 'triangle', o);
    if (name === 'go') [0, 7, 12].forEach((n, i) => this._tone(t + i * 0.07, 392 * Math.pow(2, n / 12), 0.35, 0.13, 'triangle', o, 0.6));
  }
}
