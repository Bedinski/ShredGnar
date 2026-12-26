import * as THREE from 'three';
import { U } from '../core/shaderlib.js';
import { Spring, clamp, damp, lerp, rng, smooth, wrapPi } from '../core/math.js';
import { YB, YR, buildYetiGeometry, makeYetiMaterials } from './mesh.js';

const V3 = THREE.Vector3, v = (x = 0, y = 0, z = 0) => new V3(x, y, z);
const SC = 1.55, PIV = 1.0, G = 16, HIDE = 1.9 * SC, REACH = 3.3;

// One yeti, always somewhere ahead. He waits at a spot, does his bit as you
// ride up, and once you are past and can't see him he is off to the next one.
// Behaviour only ever sets targets; every joint and expression is a spring
// that chases its target, which is where the weight and overshoot come from.
const CH = { // [frequency, damping, resting value]
  crouch: [13, 0.55, 0.1], bend: [12, 0.6, 0.05], twist: [11, 0.6, 0], sway: [11, 0.5, 0], hy: [13, 0.7, 0], hp: [13, 0.65, 0], hr: [12, 0.5, 0], prone: [10, 0.75, 0], sit: [11, 0.7, 0], spread: [10, 0.7, 0],
  Lx: [15, 0.55, 0.74], Ly: [15, 0.55, -0.34], Lz: [15, 0.55, 0.2], Rx: [15, 0.55, -0.74], Ry: [15, 0.55, -0.34], Rz: [15, 0.55, 0.2], Lu: [20, 0.7, 0], Ru: [20, 0.7, 0], toe: [16, 0.5, 0],
  open: [20, 0.7, 0.2], grin: [14, 0.9, 1], brow: [16, 0.6, 0], tilt: [16, 0.8, 0], squint: [18, 0.9, 0], lx: [24, 0.9, 0], ly: [24, 0.9, 0],
};
const KEYS = Object.keys(CH);

export class Yeti {
  constructor() {
    const m = (this.m = makeYetiMaterials()), g = (this.near = buildYetiGeometry()); this.far = buildYetiGeometry(1.9);
    this.group = new THREE.Group(); this.shadow = new THREE.Mesh(this.far, m.depth);
    for (const o of [new THREE.Mesh(g, m.body), new THREE.Mesh(g, m.line)]) { o.renderOrder = 3; o.frustumCulled = false; this.group.add(o); }
    this.shadow.frustumCulled = false; this.shadow.matrixAutoUpdate = false;
    this.C = {}; this.T = {}; for (const k of KEYS) this.C[k] = new Spring(CH[k][0], CH[k][1], CH[k][2]);
    this.sq = new Spring(17, 0.32); // squash and stretch
    this.n = v(0, 1, 0); this.gs = {}; this.pp = {}; this.pos = v(); this.events = []; this.slot = { prev: null };
    this.balls = [0, 1].map(() => ({ on: false, held: false, p: v(), v: v(), rel: v(), size: 0, near: 9 }));
    this.root = new THREE.Matrix4(); this.pose = Array.from({ length: 13 }, () => new THREE.Matrix4()); this.reach = { p: v(), w: 0 };
    this.jig = v(); this.jigV = v(); this.lastV = v(); this.lastP = v();
    this.o = Array.from({ length: 256 }, () => v()); this.oi = 0; this.V = (x, y, z) => this.o[this.oi++ & 255].set(x, y, z);
    this.q = new THREE.Quaternion(); this.q2 = new THREE.Quaternion(); this.e = new THREE.Euler(0, 0, 0, 'YXZ'); this.m4 = new THREE.Matrix4(); this.one = v(1, 1, 1); this.sphere = new THREE.Sphere(v(), 2.4 * SC);
    this.time = 0; this.on = false; this.spots = []; this.i = -1; this.blink = 2; this._rest();
  }

  // --- where he turns up ----------------------------------------------------
  build(def, terrain, props) {
    this.terrain = terrain; this.props = props; this.bpm = def.music.bpm; { const p = this.m.u.uPal.value, o = def.outfit; p[3].set(o.jacket); p[4].set(def.id === 'revontuli' ? o.lens : o.jacket2); p[5].set(o.scarf); }
    const R = (this.R = rng(def.seed * 131 + 9)), L = def.length, T = terrain, spots = (this.spots = []);
    const acts = ['ball', 'dance', 'pop', 'slide'], turn = Math.floor(R() * 3); let s = 122, side = def.seed & 1 ? 1 : -1, n = 0;
    while (s < L - 150) {
      const act = n === 0 ? 'five' : n === 1 ? 'slide' : acts[(n - 2 + turn) % 4]; let q = null; side = -side;
      if (act === 'dance') { // beside a jump, where the show is
        const k = T.features.filter((f) => f.t === 'kicker' && f.s > s - 60 && f.s < s + 130)[0];
        if (k) for (const sd of [Math.sign(k.off) || side, -(Math.sign(k.off) || side)]) { const d = sd * (k.w + 3.4), ks = k.s + k.ds * (k.len - 2) - k.dx * d, kx = k.x + k.dx * (k.len - 2) + k.ds * d; if (!q && this._clear(kx, ks) && !T.features.some((f) => f !== k && f.t === 'kicker' && Math.abs(f.s - ks) < 30 && Math.abs(f.x - kx) < f.w + 2)) q = { act, x: kx, s: ks, tight: true }; }
      }
      for (let j = 0; j < 17 && !q; j++) for (const [sd, k] of act === 'pop' ? [[side, 0.22], [-side, 0.22], [side, 0.45]] : [[side, 0.42], [-side, 0.42], [side, 0.62]]) { const at = s + (j & 1 ? -1 : 1) * Math.ceil(j / 2) * 6, a = T.at(at, this.pp), x = a.c + sd * a.w * k; if (!q && this._free(x, at) && (j > 12 || this._seen(x, at))) q = { act, x, s: at }; }
      if (q) spots.push(q); s = (q ? q.s : s) + 235 + R() * 60 + (act === 'slide' ? 120 : 0); n++;
    }
    const e = T.at(L + 34); spots.push({ act: 'party', x: e.c + side * 3.5, s: L + 34, tight: true });
  }
  _clear(x, s, d = 2) { const C = this.props.colliders, cs = Math.floor(s / 8), cx = Math.floor(x / 8); for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) for (const c of C.get((cs + j) * 4096 + cx + i + 2048) || []) if (Math.hypot(c.x - x, c.s - s) < c.r + d) return false; return true; }
  _free(x, s) { const a = this.terrain.at(s, this.pp); return Math.abs(x - a.c) < a.w - 1.5 && !this.props.blocked(x, s, 1.5) && this._clear(x, s); }

  /** Not tucked behind a roll in the hill: the rider should have a few seconds to enjoy him. */
  _seen(x, s) { const T = this.terrain, a = T.at(s - 62, this.pp), x0 = a.c, y0 = T.height(x0, s - 62) + 3.4, y1 = T.height(x, s) + 2; for (let k = 0.15; k < 0.99; k += 0.12) if (T.height(lerp(x0, x, k), s - 62 * (1 - k)) > lerp(y0, y1, k)) return false; return true; }

  reset(s) { this.i = -1; for (const b of this.balls) b.on = false; this._next(s); }
  _next(s) { let i = this.i + 1; while (i < this.spots.length && this.spots[i].s < s + 45) i++; this.i = i; const q = this.spots[i]; this.on = !!q; if (q) this._place(q); }
  _place(q) {
    this.x = q.x; this.s = q.s; this.g = this.terrain.height(q.x, q.s); this.y = this.g; this.v = this.vx = this.vy = 0; this.air = false; this.gone = 0;
    this.home = q.x; this.lo = this.hi = q.x; if (!q.tight) this._span();
    this.yaw = Math.PI; this.want = Math.PI; this.spin = 0; this.step = 0; this.mood = null; this.moodT = 0; this.ds = 1e3; this.met = false; this.cool = 0; this.throws = 0; this.bt = 0; this.said = {}; this.offer = 0; this.slapT = 0; this.up = 0.45;
    for (const k of KEYS) this.C[k].set(CH[k][2]); this.sq.set(0); this.slot.prev = null; this._act(q.act === 'pop' ? 'hide' : q.act); this.first = true;
    if (this.act === 'hide') this.y = this.g - HIDE;
  }
  _span() { for (const sd of [-1, 1]) { let x = this.x; while (Math.abs(x - this.x) < 6 && this._free(x + sd * 0.5, this.s)) x += sd * 0.5; if (sd < 0) this.lo = x; else this.hi = x; } }
  _act(a) { this.act = a; this.t = 0; }
  feel(mood, t) { this.mood = mood; this.moodT = this.moodL = t; }
  say(kind) { this.events.push({ type: 'voice', kind }); }
  once(k, fn) { if (!this.said[k]) { this.said[k] = true; fn(); } }
  jump(u) { if (this.air) return; this.vy = u; this.air = true; this.y += 0.01; this.sq.v += u * 0.55; }
  _puff(g, power, up = 0) { g.spray.burst(this.x, this.y + 0.1, -this.s, this.V(this.vx, up, -this.v), power); if (Math.abs(this.s + g.rp.z) < 36) g.trails.splat(this.x, this.s, 0.5, 0.05 + power * 0.05, 0.05 + power * 0.04, 0.8); }

  /** What the rider just did, if he is around to see it. */
  react(e, r) {
    const d = this.s - r.s; if (!this.on || d < 3 || d > 75 || this.act === 'hide' || this.act === 'glide') return;
    if (e.type === 'crash') { this.feel('oops', 2.2); this.say('ooh'); } else if (e.type === 'land' && e.air > 0.9) { this.feel('cheer', 1.7); this.say('woo'); }
  }

  // --- each frame -----------------------------------------------------------
  update(dt, g) {
    const r = g.rider, p = g.rp, T = this.T, rs = -p.z, cam = g.camera, down = cam.matrixWorldInverse.elements[10] > 0.8, behind = -cam.position.z - this.s;
    if (this.on && this.act !== 'glide' && !r.finished && rs > this.s && (behind > 70 || (behind > 5 && down))) this._next(rs);
    this.time += dt; this._throwing(dt, g); if (!this.on) { this.reach.w = 0; return; }
    this.t += dt; this.cool = Math.max(0, this.cool - dt); this.slapT = Math.max(0, this.slapT - dt);
    for (const k of KEYS) T[k] = CH[k][2]; T.crouch += Math.sin(this.time * 2.1) * 0.03;

    // the rider, as he sees them
    const was = this.ds, ds = (this.ds = this.s - rs), close = -r.vel.z - this.v, ttp = (this.ttp = ds > 0 ? ds / Math.max(2.5, close) : 0), lat = (this.lat = p.x + (r.vel.x - this.vx) * Math.min(ttp, 1.1) - this.x);
    const hd = Math.atan2(p.x - this.x, rs - this.s), dist = Math.hypot(p.x - this.x, ds), dy = p.y - this.y; this.want = hd; this.spin = 0; this.up = 0.45;
    this.beat = g.audio.beat?.() ?? (this.time * this.bpm) / 60;
    this[this.act](dt, g, r, p);
    if (this.moodT > 0) { this.moodT -= dt; this['m_' + this.mood](this.moodL - this.moodT, r); }
    const up = this.act !== 'hide' && this.act !== 'glide' && this.mood !== 'oof' && this.act !== 'burst';

    // shuffle over so the rider passes at arm's length, never head on
    let go = 0; if (up && this.hi > this.lo && ds > 1 && ds < 48 && !r.finished) { const px = this.x + lat, sd = this.x >= px ? 1 : -1, w = clamp(Math.abs(px - this.home) < 9 ? px + sd * 2.3 : this.home, this.lo, this.hi); go = clamp((w - this.x) * 3, -3.6, 3.6); }
    if (this.act !== 'glide' && this.act !== 'rise') { this.vx = damp(this.vx, go, 9, dt); this.x += this.vx * dt; this.v = 0; }
    const wk = smooth(0.4, 2.2, Math.abs(this.vx)) * (up && this.act !== 'rise' ? 1 : 0); if (wk > 0.01) { this.step += dt * 13; const a = Math.sin(this.step); T.Lu = Math.max(T.Lu, a * 0.8 * wk); T.Ru = Math.max(T.Ru, -a * 0.8 * wk); T.sway += a * 0.16 * wk; T.crouch += 0.1 * wk; }

    this._meet(dt, g, was, ds, lat, dy, up);
    this._ground(dt, g);

    // eyes and head follow the rider, eyes first
    const yaw = this.yaw + 0, th = -wrapPi(hd - yaw), pt = Math.atan2(this.y + 1.9 * SC - (p.y + 1.2), Math.max(2, dist)); T.hy += clamp(th, -1.25, 1.25); T.hp += clamp(pt, -0.6, 0.6); T.lx = clamp((th - this.C.hy.x) * 2.2 + th * 0.35, -1, 1); T.ly = clamp((this.C.hp.x - T.hp) * 1.5 - pt * 0.8, -1, 1);
    if (this.spin) this.yaw = wrapPi(this.yaw + this.spin * dt); else this.yaw = wrapPi(this.yaw + clamp(wrapPi(this.want - this.yaw) * 9, -13, 13) * dt);
    this.blink -= dt; if (this.blink < -0.13) this.blink = 1.2 + this.R() * 3;
    for (const k of KEYS) this.C[k].step(T[k], dt); this.sq.step(0, dt);
    this._pose(dt); this.first = false;
  }

  /** Feet on the snow, or a clean arc above it. */
  _ground(dt, g) {
    const T = this.terrain, was = this.g, gs = T.sample(this.x, this.s, this.gs); this.g = gs.h; this.n.lerp(this.V(gs.x, gs.y, gs.z), this.first ? 1 : 1 - Math.exp(-12 * dt)).normalize();
    if (this.act === 'hide') { this.vy = 0; return; }
    const gv = (this.g - was) / dt;
    if (!this.air) { if (this.act === 'glide' && this.y + this.vy * dt - 0.5 * G * dt * dt > this.g + 0.05) this.air = true; else { this.y = this.g; this.vy = gv; return; } }
    this.vy -= G * dt; this.y += this.vy * dt;
    if (this.y <= this.g && this.vy <= gv + 0.5) { const hit = clamp((gv - this.vy) / 9); this.y = this.g; this.vy = gv; this.air = false; this.sq.v -= 2 + hit * 5; if (hit > 0.2) this._puff(g, 0.12 + hit * 0.5); }
  }

  /** High fives, bumps, and anyone sailing over his head. */
  _meet(dt, g, was, ds, lat, dy, up) {
    const r = g.rider, p = g.rp, side = Math.abs(lat), T = this.T, can = !this.met && r.mode !== 'crash' && !(r.ghost > 0) && !r.finished;
    const on = can && up && ds > 0 && this.ttp < 0.62 && side > 1 && side < REACH + 0.25 && Math.abs(dy) < 2.1 ? smooth(0.62, 0.3, this.ttp) : 0;
    this.offer = on > this.offer ? damp(this.offer, on, 30, dt) : damp(this.offer, on, this.slapT > 0 ? 3 : 12, dt);
    if (on > 0 || this.slapT > 0) { // where the two hands meet
      const sd = Math.sign(lat) || 1; if (on > 0) { this.hand = sd; this.reach.p.set(this.x + lat - sd * 0.72, p.y + r.vel.y * this.ttp * 0.5 + 1.62, -this.s + 0.25); }
      T.open = 0.8; T.squint = 0.4; T.sway -= sd * Math.sign(-Math.cos(this.yaw)) * 0.24 * smooth(1.6, REACH, side) * this.offer;
    }
    this.reach.w = on > 0 ? smooth(0.42, 0.12, this.ttp) : this.slapT > 0.22 ? 0.9 : 0;
    if (!can || this.act === 'hide') return;
    const now = this.rel || (this.rel = v()), before = this.relW || (this.relW = v()); before.copy(now); now.set(p.x - this.x, dy, ds); if (this.first) before.copy(now);
    const d = this.V(now.x - before.x, 0, now.z - before.z), L = d.x * d.x + d.z * d.z, k = L > 1e-8 ? clamp(-(before.x * d.x + before.z * d.z) / L) : 1, near = Math.hypot(before.x + d.x * k, before.z + d.z * k);
    const cross = was > 0 && ds <= 0;
    if (near < 1.3 && dy < 2.9 && dy > -1.5 && this.cool <= 0) { // soft, wide and very pleased about it
      this.cool = 1.2; this.sq.v -= 9; const soft = this.act === 'glide'; if (!soft) { this.met = true; this.feel('oof', 1.8); this.say('oof'); this.C.sway.v += Math.sign(now.x) * 5; } else { this.vx -= Math.sign(now.x || 1) * 4; this.C.sway.v += 4; }
      const a = this.terrain.at(this.s, this.pp), out = p.x - a.c; // near the trees, always back toward the run
      this.events.push({ type: soft ? 'bump' : 'bounce', side: (Math.abs(out) > a.w * 0.45 ? -Math.sign(out) : Math.sign(now.x)) || 1, x: (p.x + this.x) / 2, y: this.y + 1.5, z: -this.s });
    } else if (cross && dy >= 2.9 && near < 2 && r.mode === 'air') { this.met = true; this.feel('cheer', 1.5); this.say('woo'); this.events.push({ type: 'over' }); }
    else if (cross && up && near >= 1 && near < REACH && Math.abs(dy) < 2.1) { this.met = true; this.slapT = 0.34; const w = this.reach.p; this.C.twist.v += this.hand * -4; this.feel('cheer', 1.4); this.moodDelay = 0.2; this.say('woo'); this.events.push({ type: 'five', air: r.mode === 'air' && r.airTime > 0.25, x: w.x, y: w.y, z: w.z }); }
    else if (cross && up && near < 11) { this.met = true; this.feel(near < 6 ? 'aww' : 'laugh', 1.6); if (near < 6) this.say('aww'); }
  }

  // --- things he does -------------------------------------------------------
  /** Spotted you: big waves and the odd hop. Everything else ends here too, so there is always a high five on offer. */
  five(dt, g, r) {
    const T = this.T, t = this.time, w = Math.sin(t * 11), far = this.ds > 55, two = Math.sin(t * 0.9) > 0.2;
    if (this.ds < 95) this.once('hey', () => this.say('hey'));
    T.Lx = 0.84 + 0.2 * w; T.Ly = 0.88 - 0.1 * w; T.Lz = 0.14; T.sway = -0.07 * w; T.hr = 0.12 * Math.sin(t * 5.5); T.open = 0.65 + 0.2 * Math.sin(t * 5.5); T.brow = 0.02;
    if (two || far) { T.Rx = -0.84 - 0.2 * w; T.Ry = 0.88 - 0.1 * w; T.Rz = 0.14; }
    if (!this.air && this.ds < 75 && this.ttp > 0.8 && (this.bt -= dt) < 0) { this.bt = 0.75; this.jump(3.4); }
    if (this.ttp < 0.8 && this.ds > 0) { T.Ly = T.Ry = -0.1; T.crouch = 0.22; }
  }

  /** Buried to the eyebrows. Wait for it. */
  hide(dt, g, r) {
    const T = this.T, pk = smooth(0.2, 0.6, Math.sin(this.time * 1.9)); T.open = 0; T.squint = 0.25; T.brow = 0.02 * pk; T.Ly = T.Ry = -0.6; T.crouch = 0;
    this.y = this.g - HIDE + 0.26 * pk + 0.05 * Math.sin(this.time * 9) * smooth(2.6, 1.6, this.ttp); T.hr = 0.1 * Math.sin(this.time * 2.7);
    if ((this.ttp < 1.95 && this.ds < 80) || this.ds < 15) { this.air = true; this.vy = Math.sqrt(2 * G * (HIDE + 1.3)); this._act('burst'); this._puff(g, 2.4, 9); g.spray.burst(this.x, this.g + 0.4, -this.s, this.V(0, 16, 0), 1.6); this.say('rawr'); this.sq.v += 5; }
  }
  burst(dt, g) { const T = this.T, k = Math.sin(this.time * 24) * 0.08; T.Lx = 0.82 + k; T.Rx = -0.82 + k; T.Ly = T.Ry = 0.92; T.Lz = T.Rz = 0.25; T.open = 1.15; T.brow = 0.035; T.spread = 1.3; T.bend = -0.16; T.toe = 0.6; T.crouch = -0.1; if (!this.air && this.t > 0.3) { this._span(); this._act('five'); this.feel('laugh', 0.5); this.say('haha'); } }

  /** Snowball fight. He is enthusiastic rather than accurate. */
  ball(dt, g, r, p) {
    const T = this.T, b = this.balls[this.throws & 1], ds = this.ds; this.bt += dt; const t = this.bt;
    if (this.stage === undefined || this.t < dt * 1.5) { this.stage = 0; this.bt = 0; }
    if (this.stage === 0) { // toss one hand to hand until you are in range
      const k = Math.sin(this.time * 6); b.on = b.held = true; b.size = 0.8; T.Lx = 0.34; T.Rx = -0.34; T.Ly = 0.02 + 0.1 * k; T.Ry = 0.02 - 0.1 * k; T.Lz = T.Rz = 0.55; T.squint = 0.45; T.tilt = -0.25; T.open = 0; T.grin = 1.25; T.sway = 0.08 * k;
      if (ds < 88 && this.t > 0.2) { this.stage = 2; this.bt = 0; this.once('tease', () => this.say('haha')); }
    } else if (this.stage === 1) { // scoop another
      T.bend = 1; T.crouch = 0.65; T.Lx = 0.3; T.Rx = -0.3; T.Ly = T.Ry = -0.62; T.Lz = T.Rz = 0.62; T.open = 0; b.on = b.held = t > 0.22; b.size = smooth(0.2, 0.42, t);
      if (t > 0.42) { this.stage = 2; this.bt = 0; }
    } else if (this.stage === 2) { // wind up, then let go
      T.twist = -0.7; T.Rx = -0.74; T.Ry = 0.72; T.Rz = -0.36; T.Lx = 0.5; T.Ly = 0.5; T.Lz = 0.62; T.bend = -0.2; T.Lu = 0.9; T.squint = 0.5; T.tilt = -0.3; T.open = 0.25; b.size = 1;
      if (t > 0.34) { this.stage = 3; this.bt = 0; this._throw(b, r, p); this.throws++; }
    } else { T.twist = 0.75; T.bend = 0.42; T.Rx = 0.1; T.Ry = 0.1; T.Rz = 0.85; T.Lx = 0.8; T.Ly = 0; T.Lz = -0.3; T.open = 0.9; if (t > 0.26) { this.bt = 0; if (this.throws > 3 || this.ttp < 1.15 || ds < 18) { this.stage = undefined; this._act('whistle'); } else this.stage = 1; } }
  }
  whistle() { const T = this.T, t = this.time; T.Lx = 0.3; T.Rx = -0.3; T.Ly = T.Ry = -0.22; T.Lz = T.Rz = -0.5; T.hp = -0.45; T.hr = 0.16 * Math.sin(t * 4); T.open = 0.12; T.grin = -0.6; T.brow = 0.035; T.sway = 0.09 * Math.sin(t * 4); if (this.t > 0.55) this._act('five'); }

  /** Waits for you, dives in alongside, then turns round to enjoy your company. */
  slide(dt, g, r) {
    const T = this.T, t = this.time, c = Math.sin(t * 7); T.Rx = -0.5 + 0.2 * c; T.Ry = 0.85; T.Rz = 0.55; T.Lx = 0.5; T.Ly = -0.25; T.Lz = 0.25; T.crouch = 0.2 + 0.12 * c; T.open = 0.6; T.twist = 0.18 * c; T.Lu = Math.max(0, c) * 0.5; T.Ru = Math.max(0, -c) * 0.5;
    if (this.ds < 80) this.once('hey', () => this.say('hey'));
    if ((this.ttp < 1.7 && this.ds < 50) || this.ds < 20) { T.crouch = 0.8; if ((this.bt += dt) > 0.13) { this._act('glide'); this.v = Math.max(7, r.speed * 0.62); this.jump(4.4); this.say('woo'); this.dur = 8.2; this.side = this.lat > 0 ? -1 : 1; this.turned = false; this.nextSpin = 4.6; this.tx = this.x; } }
  }
  glide(dt, g, r, p) {
    const T = this.T, t = this.t, left = this.dur - t, tm = this.time, a = this.terrain.at(this.s, this.pp), tan = a.tan, rv = Math.max(0, -r.vel.z); this.up = 1;
    // keep station just ahead, then sprint off to be standing there when the rider arrives
    const gap = left < 1.9 ? 34 : 7 + Math.sin(t * 0.9) * 1.6, rs = -p.z; this.v = clamp(this.v + clamp((rs + gap - this.s) * 2.4 + (rv - this.v) * 3.1, -17, 24) * dt, 0, 47);
    const b = this.terrain.at(this.s + 7 + this.v * 0.35, this.pp), px = p.x + r.vel.x * 0.35, room = b.w - 2.4; let tx = px + this.side * 4.4 + Math.sin(t * 1.5) * 0.7;
    if (Math.abs(tx - b.c) > room) { const o = px - this.side * 4.4; if (Math.abs(o - b.c) < room - 1 && this.ds > 4) this.side *= -1; tx = clamp(tx, b.c - room, b.c + room); } tx = clamp(this._dodge(tx), b.c - room - 1, b.c + room + 1);
    const vr = clamp((tx - this.x) * 2.3, -9, 9); this.vx = damp(this.vx, vr + tan * this.v, 6, dt); this.x += this.vx * dt; this.s += this.v * dt; const hx = Math.cos(this.yaw) > 0 ? -1 : 1, roll = -hx * clamp(vr * 0.07, -0.4, 0.4);
    if (!this.turned) { // belly first, like a penguin
      const k = smooth(0.1, 0.4, t), w = Math.sin(tm * 9) * 0.1; T.prone = 1; this.want = Math.atan2(this.vx, this.v + 0.01); T.Lx = lerp(0.5, 1.02, k); T.Rx = -T.Lx; T.Ly = lerp(1.05, 0.44, k) + w; T.Ry = lerp(1.05, 0.44, k) - w; T.Lz = T.Rz = -0.02; T.hp = -1.0; T.open = 0.9; T.sway = roll; T.toe = 0.4 + w * 3;
      if (t > 2.3 && !this.air) { this.turned = true; this.jump(4.6); this.say('haha'); }
    } else { // on his backside, facing you
      const wv = Math.sin(tm * 10), hi = this.air ? 1 : 0; T.prone = 0; T.sit = 1; T.bend = 0.05; T.crouch = 0; T.sway = roll * 1.1; T.open = 0.85; T.Lx = 0.84 + 0.2 * wv; T.Ly = 0.86; T.Lz = 0.2; T.Rx = -0.86; T.Ry = lerp(0.0, 0.86, Math.max(hi, smooth(0, 0.5, Math.sin(tm * 1.7)))); T.Rz = 0.1; T.toe = 0.35 * Math.sin(tm * 8); T.Lu = 0.2 * wv; T.Ru = -0.2 * wv; T.squint = 0.55 * smooth(0, 0.6, Math.sin(tm * 1.1));
      if (t > this.nextSpin && t < this.nextSpin + 0.72 && left > 1) { this.spin = 6.283 / 0.72; T.Lx = 0.95; T.Rx = -0.95; T.Ly = T.Ry = 0.6; } else if (t >= this.nextSpin + 0.72) this.nextSpin = t + 2.2;
    }
    if (!this.air) {
      const h = Math.atan2(this.vx, this.v + 0.01), S = g.spray, pw = r.powder, sp = Math.hypot(this.v, this.vx), k = clamp(sp / 18); g.trails.draw(this.x, this.s, Math.cos(h), -Math.sin(h), { hw: 0.5, depth: lerp(0.06, 0.17, pw), berm: lerp(0.05, 0.12, pw), side: 1, crumbs: 0.45, tilt: 0 }, this.slot);
      this.puff = (this.puff || 0) + dt * S.scale * 80 * k * lerp(0.7, 1.3, pw); while (this.puff > 1) { this.puff--; const q = Math.random() < 0.4 ? 0 : 1, sd = Math.random() < 0.5 ? -1 : 1, rn = Math.random; S.add(this.x + sd * (0.45 + rn() * 0.35), this.y + 0.08, -this.s + (rn() - 0.5) * 0.9, this.vx * 0.8 + sd * (1 + rn() * 2.4), this.vy * 0.6 + 0.8 + rn() * (1.2 + 1.8 * k), -this.v * (0.7 + rn() * 0.15), q ? 0.012 + rn() * 0.03 : 0.2 + rn() * 0.35, 0.5 + rn() * 0.6, q, 0.85); }
    } else this.slot.prev = null;
    if (left <= 0 || r.mode === 'crash' || r.finished || this.s > g.def.length - 45 || rs > this.s + 26) { this._act('rise'); this.slot.prev = null; this.jump(4.2); if (r.mode === 'crash') { this.feel('oops', 2.4); this.say('ooh'); } }
  }
  rise(dt, g) { // dig the heels in and hop up
    const T = this.T; this.up = lerp(1, 0.45, smooth(0, 0.5, this.t)); this.v = Math.max(0, this.v - 21 * dt); const a = this.terrain.at(this.s + 4, this.pp), tx = this._dodge(clamp(this.x, a.c - a.w * 0.6, a.c + a.w * 0.6)); this.vx = damp(this.vx, clamp((tx - this.x) * 3, -6, 6) * clamp(this.v / 6) + a.tan * this.v, 8, dt); this.x += this.vx * dt; this.s += this.v * dt;
    T.Lx = 0.95; T.Rx = -0.95; T.Ly = T.Ry = 0.35; T.open = 0.7; T.bend = -0.2 * clamp(this.v / 10); T.crouch = 0.35; T.spread = 1;
    if (!this.air && this.v > 3) { const r = Math.random, S = g.spray; for (let i = 0; i < 3; i++) S.add(this.x + (r() - 0.5) * 0.9, this.y + 0.05, -this.s, this.vx + (r() - 0.5) * 3, 1 + r() * 2.4, -this.v * 0.9 - r() * 2, i ? 0.015 + r() * 0.03 : 0.3 + r() * 0.3, 0.6 + r() * 0.5, i ? 1 : 0, 0.9); }
    if (this.v < 0.4 && !this.air) { this.v = 0; this.home = this.x; this.lo = this.hi = this.x; this._span(); this.bt = 0.3; this._act('five'); }
  }
  /** Bend a target line around trunks, rocks, poles and rails. */
  _dodge(tx) {
    const s = this.s, C = this.props.colliders, cx = Math.floor(this.x / 8), off = (x, q, r) => { const ds = q - s; if (ds < -1 || ds > 6 + this.v * 0.9) return; const at = lerp(this.x, tx, clamp(ds / (3 + this.v * 0.35))), dx = at - x; if (Math.abs(dx) < r) tx += (dx >= 0 ? 1 : -1) * (r - Math.abs(dx) + 0.5); };
    for (let j = 0; j < 5; j++) for (let i = -1; i <= 1; i++) for (const c of C.get((Math.floor(s / 8) + j) * 4096 + cx + i + 2048) || []) off(c.x, c.s, c.r + 1.7);
    for (const R of this.props.rails) for (let u = 0; u <= R.len; u += 4) off(R.ax + R.dx * u, -(R.az + R.dz * u), 1.9); return tx;
  }

  /** In time with the music. */
  dance() {
    const T = this.T, b = this.beat, s = Math.sin(Math.PI * b), c = Math.cos(Math.PI * b), hit = c * c, mv = Math.floor(b / 4) & 3; T.crouch = 0.04 + 0.34 * hit; T.Lu = Math.max(0, s) * 0.7; T.Ru = Math.max(0, -s) * 0.7; T.open = 0.5 + 0.3 * hit; T.squint = 0.45; T.hr = 0.16 * s; T.hp = 0.14 * hit;
    if (this.ds < 85) this.once('hey', () => this.say('woo'));
    if (mv === 0) { T.Lx = 0.66; T.Rx = -0.66; T.Ly = 0.86 + 0.2 * s; T.Ry = 0.86 - 0.2 * s; T.sway = 0.15 * s; }
    else if (mv === 1) { const k = s > 0 ? 1 : 0; T.Rx = lerp(0.42, -0.85, k); T.Ry = lerp(-0.45, 0.88, k); T.Rz = lerp(0.6, 0.1, k); T.Lx = 0.6; T.Ly = -0.15; T.Lz = 0.05; T.twist = lerp(0.35, -0.35, k); T.sway = -0.1 * s; }
    else if (mv === 2) { T.Lx = 0.55; T.Rx = -0.55; T.Ly = 0.1 + 0.15 * s; T.Ry = 0.1 - 0.15 * s; T.Lz = 0.5 + 0.25 * s; T.Rz = 0.5 - 0.25 * s; T.twist = 0.5 * s; T.sway = -0.12 * s; T.spread = 0.8; }
    else { this.spin = this.ttp < 1 && this.ds > 0 ? 0 : (6.283 * this.bpm) / 60 / 4; T.Lx = 0.85; T.Rx = -0.85; T.Ly = 0.7 + 0.12 * s; T.Ry = 0.7 - 0.12 * s; T.Lz = T.Rz = 0; }
  }
  /** Waiting past the finish line with a mitt full of snow. */
  party(dt, g, r, p) {
    this.dance(); if (!r.finished) return; this.spin = 0; const T = this.T, t = (this.bt += dt) % 0.95; this.once('done', () => this.say('woo')); T.open = 1; T.squint = 0.7;
    if (t < 0.4) { T.crouch = 0.6; T.bend = 0.5; T.Lx = 0.3; T.Rx = -0.3; T.Ly = T.Ry = -0.45; T.Lz = T.Rz = 0.6; this.tossed = false; } else { T.Lx = 0.74; T.Rx = -0.74; T.Ly = T.Ry = 0.98; T.Lz = T.Rz = 0.1; T.bend = -0.15; if (!this.tossed) { this.tossed = true; this.jump(4); const S = g.spray, q = Math.random; for (let i = 0; i < 46 * S.scale; i++) { const c = i % 5, a = q() * 6.283, o = 0.4 + q() * 2.4; S.add(this.x + Math.cos(a) * 0.5, this.y + 4.1, -this.s - 0.5 + Math.sin(a) * 0.4, Math.cos(a) * o, 5 + q() * 5, Math.sin(a) * o - 0.8, c ? 0.03 + q() * 0.05 : 0.18 + q() * 0.2, c ? 1.3 + q() * 0.6 : 0.5 + q() * 0.3, c ? 1 : 0, 0.95); } } } // up over his head, never in front of the grin
    this.s += clamp((7.5 - this.ds) * 4, 0, Math.max(0, -r.vel.z) + 2) * dt; const dx = this.x - p.x; if (Math.abs(dx) < 3) { this.vx = damp(this.vx, (dx >= 0 ? 1 : -1) * 4, 10, dt); this.x += this.vx * dt * 1.5; } // back away in front of you until you have stopped
  }

  // --- moods, laid over whatever he was doing --------------------------------
  m_cheer(t) { if (this.moodDelay > 0 && t < this.moodDelay) return; this.moodDelay = 0; const T = this.T, k = Math.sin(this.time * 15) * 0.12; T.Lx = 0.7; T.Rx = -0.7; T.Ly = 0.96 + k; T.Ry = 0.96 - k; T.Lz = T.Rz = 0.12; T.open = 1; T.squint = 0.8; T.brow = 0.025; T.crouch = 0.1; T.twist = 0; T.bend = -0.08; if (!this.air && (this.cj = (this.cj || 0) + 1) > 3) { this.cj = 0; this.jump(4.2); } }
  m_laugh(t) { const T = this.T, k = Math.abs(Math.sin(this.time * 15)); T.Lx = 0.36; T.Rx = -0.36; T.Ly = T.Ry = -0.3; T.Lz = T.Rz = 0.52; T.bend = -0.12 + 0.12 * k; T.crouch = 0.18 + 0.12 * k; T.hp = -0.25; T.open = 0.7 + 0.3 * k; T.squint = 1; }
  m_oops() { const T = this.T; T.Lx = 0.42; T.Rx = -0.42; T.Ly = T.Ry = 0.6; T.Lz = T.Rz = 0.36; T.open = 0.7; T.grin = -0.9; T.brow = 0.04; T.tilt = 0.12; T.hr = 0.12 * Math.sin(this.time * 9); T.crouch = 0.25; T.twist = 0; }
  m_aww() { const T = this.T; T.Lx = 0.66; T.Rx = -0.66; T.Ly = T.Ry = -0.42; T.Lz = T.Rz = 0.3; T.bend = 0.28; T.hp = 0.25; T.grin = -0.9; T.open = 0; T.tilt = 0.16; T.brow = 0.01; T.crouch = 0.3; }
  m_oof(t) { const T = this.T, w = Math.sin(this.time * 7), k = smooth(0.05, 0.2, t) * smooth(1.8, 1.5, t); T.sit = k; T.Lx = 0.9; T.Rx = -0.9; T.Ly = 0.45 + 0.2 * w; T.Ry = 0.45 - 0.2 * w; T.Lz = T.Rz = 0.25; T.bend = -0.3; T.open = 0.9; T.grin = 0.2; T.brow = 0.04; T.hr = 0.25 * w; T.twist = 0; T.crouch = 0.1; T.toe = 0.4 * w; if (t < 0.02 && !this.air) this.jump(2.6); }

  // --- snowballs ------------------------------------------------------------
  _throw(b, r, p) {
    const h = b.p, d = Math.hypot(p.x - h.x, p.z - h.z), t = clamp(d / (21 + r.speed), 0.2, 1.5), wide = (this.R() - 0.5) * 2.8;
    b.held = false; b.near = 9; b.v.set((p.x + r.vel.x * t + wide - h.x) / t, (p.y + r.vel.y * t + 1.05 - h.y) / t + 4.5 * t, (p.z + r.vel.z * t - h.z) / t); b.rel.set(1e3, 0, 0); this.events.push({ type: 'voice', kind: 'throw' });
  }
  _throwing(dt, g) {
    const r = g.rider, p = g.rp; for (const b of this.balls) {
      if (!b.on || b.held) { if (b.held && this.act !== 'ball') b.on = b.held = false; continue; } // held ones follow the hand, below
      b.v.y -= 9 * dt; b.p.addScaledVector(b.v, dt); const c = this.V(p.x + r.n.x * 0.95, p.y + r.n.y * 0.95, p.z + r.n.z * 0.95), now = c.sub(b.p), w = b.rel, d = this.V(now.x - w.x, now.y - w.y, now.z - w.z), k = w.x > 900 ? 1 : clamp(-w.dot(d) / Math.max(1e-6, d.lengthSq())), near = this.V(w.x + d.x * k, w.y + d.y * k, w.z + d.z * k).length(), was = b.near; b.near = Math.min(was, near);
      if (near < 0.95 && r.mode !== 'crash' && !(r.ghost > 0)) { b.on = false; this.events.push({ type: 'hit', x: b.p.x, y: b.p.y, z: b.p.z }); this.feel('laugh', 1.2); this.say('haha'); continue; }
      if (now.z < -1 && w.z >= -1 && w.x < 900 && b.near < 4) this.events.push({ type: 'dodge' }); w.copy(now);
      if (b.p.y < this.terrain.height(b.p.x, -b.p.z) + 0.05) { b.on = false; g.spray.burst(b.p.x, b.p.y, b.p.z, this.V(b.v.x * 0.5, 2, b.v.z * 0.5), 0.35); if (Math.abs(b.p.z - p.z) < 34) g.trails.splat(b.p.x, -b.p.z, 0.22, 0.07, 0.04, 0.9); }
    }
  }

  // --- skeleton -------------------------------------------------------------
  _rest() {
    const R = YR, at = (a, s = 1) => this.V(a[0] * s, a[1], a[2]), M = Array.from({ length: 13 }, () => new THREE.Matrix4()), ap = v(0, -0.3, -1).normalize(), Z = v(0, 0, 1), d = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    M[YB.hips].setPosition(...R.hips); M[YB.chest].setPosition(...R.chest); M[YB.head].setPosition(...R.neck);
    for (const [s, k] of [[1, 'L'], [-1, 'R']]) { this._limb(M[YB['ua' + k]], at(R.sho, s), at(R.elb, s), ap); this._limb(M[YB['fa' + k]], at(R.elb, s), at(R.wri, s), ap); this._limb(M[YB['ha' + k]], at(R.wri, s), this.V(s * 2, R.wri[1], 0), ap); this._limb(M[YB['leg' + k]], at(R.hip, s), at(R.ank, s), Z); M[YB['ft' + k]].setPosition(R.ank[0] * s, R.ank[1], R.ank[2]); }
    this.restInv = M.map((q) => q.clone().invert()); this.len = { ua: d(R.sho, R.elb), fa: d(R.elb, R.wri), leg: d(R.hip, R.ank) };
  }
  _limb(out, a, b, pole, stretch = 1) {
    const x = this.V(0, 0, 0).subVectors(b, a).normalize(), z = this.V(0, 0, 0).copy(pole).addScaledVector(x, -pole.dot(x)); if (z.lengthSq() < 1e-6) z.set(x.y, x.z, x.x).addScaledVector(x, -(x.y * x.x + x.z * x.y + x.x * x.z)); z.normalize();
    const y = this.V(0, 0, 0).crossVectors(z, x); return out.makeBasis(x.multiplyScalar(stretch), y, z).setPosition(a);
  }
  _joint(out, parent, x, y, z, rx, ry, rz) { this.q.setFromEuler(this.e.set(rx, ry, rz, 'YXZ')); this.m4.compose(this.V(x, y, z), this.q, this.one); return parent ? out.multiplyMatrices(parent, this.m4) : out.copy(this.m4); }

  _pose(dt) {
    const c = this.C, x = (k) => c[k].x, P = this.pose, prone = x('prone'), sit = x('sit'), sy = 1 + clamp(this.sq.x, -0.32, 0.3), sx = 1 / Math.sqrt(sy);
    // the whole body: on his feet, on his belly or on his backside
    const up = this.V(0, 1, 0).lerp(this.n, this.up).normalize(), f = this.V(Math.sin(this.yaw), 0, -Math.cos(this.yaw)); f.addScaledVector(up, -f.dot(up)).normalize(); const X = this.V(0, 0, 0).crossVectors(up, f), B = this.m4.makeBasis(X, up, f); this.q.setFromRotationMatrix(B); const inv = this.q2.copy(this.q).invert(), nl = this.V(this.n.x, this.n.y, this.n.z).applyQuaternion(inv);
    this.pos.set(this.x, this.y, -this.s); const H = lerp(PIV * sy, 0.5, prone) - sit * 0.34;
    this.q.multiply(this.q2.setFromAxisAngle(this.V(1, 0, 0), prone * 1.5)); this.root.compose(this.V(0, 0, 0).copy(this.pos).addScaledVector(up, H * SC), this.q, this.V(SC * sx, SC * sy, SC * sx)).multiply(this.m4.makeTranslation(0, -PIV, 0));
    // spine
    const cr = clamp(x('crouch'), -0.25, 1), tw = x('twist'), sw = x('sway'), hips = this._joint(P[YB.hips], null, 0, 0.72 - 0.26 * cr, 0, 0.12 * cr, tw * 0.35, sw * 0.5), chest = this._joint(P[YB.chest], hips, 0, 0.33 - 0.05 * cr, 0, x('bend'), tw * 0.65, sw * 0.5);
    this._joint(P[YB.head], chest, 0, 0.45, 0.02 * cr, x('hp') - x('bend') * 0.45, x('hy') - tw * 0.6, x('hr') - sw * 0.6);
    // arms: two-bone IK that is allowed to stretch a little, because cartoons
    const slap = this.offer > 0.01 ? this.V(0, 0, 0).copy(this.reach.p).applyMatrix4(this.m4.copy(this.root).invert()) : null;
    for (const [s, k] of [[1, 'L'], [-1, 'R']]) {
      const hand = this.V(x(k + 'x'), x(k + 'y'), x(k + 'z')), lift = 0.09 * smooth(0.1, 0.9, hand.y); hand.applyMatrix4(chest); const sh = this.V(0.34 * s, 0.32 + lift, 0).applyMatrix4(chest); if (slap && Math.sign(slap.x) === s) hand.lerp(slap, this.offer);
      const d = this.V(0, 0, 0).subVectors(hand, sh); let L = d.length(); const st = clamp(L / ((this.len.ua + this.len.fa) * 0.995), 1, 1.3), l1 = this.len.ua * st, l2 = this.len.fa * st; if (L > l1 + l2 - 0.004) { L = l1 + l2 - 0.004; } L = Math.max(L, Math.abs(l1 - l2) + 0.03); d.normalize(); hand.copy(sh).addScaledVector(d, L);
      const pole = this.V(0.75 * s, -0.4, -0.45).transformDirection(chest); pole.addScaledVector(d, -pole.dot(d)).normalize(); const q = (l1 * l1 + L * L - l2 * l2) / (2 * L), el = this.V(0, 0, 0).copy(sh).addScaledVector(d, q).addScaledVector(pole, Math.sqrt(Math.max(0, l1 * l1 - q * q)));
      this._limb(P[YB['ua' + k]], sh, el, pole, st); this._limb(P[YB['fa' + k]], el, hand, pole, st); this._limb(P[YB['ha' + k]], hand, this.V(0, 0, 0).copy(hand).multiplyScalar(2).sub(el), pole);
      // legs: planted on the slope, trailing behind, or stuck out in front
      const hip = this.V(0.25 * s, -0.2, 0).applyMatrix4(hips), fx = s * (0.27 + 0.1 * x('spread')), lu = x(k + 'u'), ft = this.V(fx, 0.16 - (nl.x * fx) / nl.y + lu * 0.26 - (this.air ? 0.05 : 0), lu * 0.05); ft.lerp(this.V(0.25 * s, 0.13, -0.16), prone).lerp(this.V(0.37 * s, 0.53 + lu * 0.3, 0.7), sit);
      const fp = lerp(lerp(this.air ? 0.45 : lu * 0.25, 1.15, prone) + x('toe') * s * 0.0, -1.1, sit) + x('toe') * (prone + sit > 0.5 ? s : 1), pl = this.V(0, sit, 1 - sit * 0.9); this._limb(P[YB['leg' + k]], hip, ft, pl, hip.distanceTo(ft) / this.len.leg); this._joint(P[YB['ft' + k]], null, ft.x, ft.y, ft.z, fp, s * 0.22, 0);
    }
    const u = this.m.u, b = u.uBones.value; for (let i = 0; i < 13; i++) b[i].multiplyMatrices(this.root, P[i]).multiply(this.restInv[i]);
    for (let i = 0; i < 2; i++) { const q = this.balls[i]; if (q.on && q.held) q.p.set(0.2, 0, 0).applyMatrix4(P[YB.haR]).applyMatrix4(this.root).add(this.V(0, 0.2, 0)); const k = q.on ? q.size * 1.35 : 0; b[YB.ball + i].makeScale(k, k, k).setPosition(q.p.x, q.p.y + 3 * k, q.p.z); }
    // loose ends lag behind: pom-pom, scarf and the tips of the fur
    const at = this.sphere.center.set(0, 1.2, 0).applyMatrix4(this.root), vel = this.V(0, 0, 0).subVectors(at, this.lastP).divideScalar(Math.max(dt, 1e-3)), h = Math.min(dt, 0.033); if (this.first) { vel.set(0, 0, 0); this.lastV.copy(vel); this.jig.set(0, 0, 0); this.jigV.set(0, 0, 0); }
    const acc = this.V(0, 0, 0).subVectors(vel, this.lastV).divideScalar(Math.max(dt, 1e-3)).clampLength(0, 60); this.lastV.copy(vel); this.lastP.copy(at); for (let i = 0; i < 2; i++) { this.jigV.addScaledVector(acc, -h / 2).addScaledVector(this.jig, -190 * h / 2).multiplyScalar(1 - 8 * h / 2); this.jig.addScaledVector(this.jigV, h / 2); }
    u.uJig.value.copy(this.jig).addScaledVector(vel, -0.006).clampLength(0, 0.34); u.uT.value = this.time;
    u.uBrow.value.set(x('brow'), x('tilt') * -1, 0); u.uLook.value.set(x('lx'), x('ly')); u.uLid.value = Math.max(this.blink < 0 ? 1 : 0, 0); u.uSquint.value = clamp(x('squint'), 0, 1); u.uOpen.value = clamp(x('open'), 0, 1.2); u.uGrin.value = clamp(x('grin'), -1, 1.3);
  }

  /** After the cameras are set: is there anything to draw? */
  /** h = height of the picture in real pixels: the full coat is only worth drawing once there are pixels to see it with. */
  cull(cam, view, sun, h) {
    const s = this.sphere, px = h / (2 * Math.tan(cam.fov * 0.00873) * Math.max(1, s.center.distanceTo(cam.position))); this.fine = px > (this.fine ? 33 : 37); const geo = this.fine ? this.near : this.far; for (const o of this.group.children) o.geometry = geo;
    const ball = this.balls.some((b) => b.on && !b.held), show = (this.on && s.center.distanceTo(cam.position) < 420) || ball;
    this.group.visible = show && (ball || view.intersectsSphere(s)); this.shadow.visible = show && s.center.distanceTo(U.uShadowC.value) < 42 && sun.intersectsSphere(s);
  }
}
