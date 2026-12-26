import * as THREE from 'three';
import { Spring, clamp, damp, lerp, smooth, wrapPi } from '../core/math.js';

// Board physics on the height field, stepped at 120 Hz.
//
// Feel comes from three things:
//  1. the edge is a spring, so weight takes a beat to roll across the board;
//  2. grip turns velocity toward the heading (energy-conserving), so carves
//     hook up and hold instead of sliding on rails;
//  3. holding a carve loads the board, and letting it go gives that back as
//     speed, which makes linking turns the fast way down.
const G = 9.81, AIR_G = 10.4;
const V3 = THREE.Vector3;

export class Rider {
  constructor(terrain) {
    this.terrain = terrain;
    this.pos = new V3(); this.vel = new V3(); this.n = new V3(0, 1, 0);
    this.prevPos = new V3();
    this.t = new V3(0, 0, -1); this.r = new V3(1, 0, 0);
    this.q = new THREE.Quaternion(); this.prevQ = new THREE.Quaternion();
    this.gs = {}; this.gs2 = {};
    this.edgeS = new Spring(15, 0.92);
    this.events = [];
    this.rails = []; this.colliders = null; this.def = null;
    this._m = new THREE.Matrix4(); this._a = new V3(); this._b = new V3(); this._c = new V3(); this._q = new THREE.Quaternion();
    this.reset(0);
  }

  get s() { return -this.pos.z; }

  reset(s, speed = 0) {
    const p = this.def ? this.terrain.at(s) : { c: 0 };
    this.pos.set(p.c, this.terrain.height(p.c, s), -s);
    this.prevPos.copy(this.pos);
    this.yaw = Math.atan(p.tan || 0);
    this.vel.set(Math.sin(this.yaw) * speed, 0, -Math.cos(this.yaw) * speed);
    this.mode = 'ground';
    this.edge = 0; this.edgeS.set(0); this.steer = 0; this.carve = 0; this.carveDir = 0;
    this.tuck = 0; this.brake = 0; this.brakeSide = 1; this.charge = 0; this.jumpHeld = false; this.coyote = 0;
    this.switch = false; this.powder = 0; this.slip = 0; this.vR = 0; this.speed = speed; this.load = 1; this.yawRate = 0;
    this.airTime = 0; this.spin = 0; this.spinV = 0; this.flip = 0; this.flipV = 0; this.airYaw = 0; this.tLand = 0; this.airMax = 0; this.landErr = 0;
    this.grab = null; this.grabT = 0; this.grabs = {}; this.takeoffY = 0; this.flipBuf = 0;
    this.rail = null; this.railU = 0; this.railYaw = 0; this.railT = 0;
    this.crashT = 0; this.ghost = 0; this.impact = 0; this.impactV = 0; this.flow = 0.25; this.boosting = false;
    this.nearCd = 0; this.finished = false; this.time = 0; this.sideAir = 0; this.steerFresh = false;
    this.landN = new V3(0, 1, 0); this.takeN = new V3(0, 1, 0);
    this.baseUp = new V3(0, 1, 0);
    this._groundQuat(); this.prevQ.copy(this.q);
  }

  emit(type, data) { this.events.push({ type, ...data }); }

  step(dt, inp) {
    this.prevPos.copy(this.pos); this.prevQ.copy(this.q);
    this.time += dt;
    this.ghost = Math.max(0, this.ghost - dt); this.nearCd = Math.max(0, this.nearCd - dt);
    this.flipBuf = inp.flip && this.mode !== 'air' ? 0.3 : Math.max(0, this.flipBuf - dt); // pressed just before the lip still counts
    const tgt = inp.steer, flipSide = tgt * this.steer < 0;
    // quick onto the edge, then a beat to full lock: a tap on a key trims the line, a hold lays it over
    const rate = flipSide ? 13 : Math.abs(tgt) < Math.abs(this.steer) ? 9 : Math.abs(this.steer) < 0.5 ? 7.5 : 4.5;
    this.steer += clamp(tgt - this.steer, -rate * dt, rate * dt);
    if (this.mode === 'ground') this.ground(dt, inp);
    else if (this.mode === 'air') this.air(dt, inp);
    else if (this.mode === 'rail') this.grind(dt, inp);
    else this.tumble(dt);
    this.speed = this.vel.length();
    const L = 244;
    if (Math.abs(this.pos.x) > L) { this.pos.x = Math.sign(this.pos.x) * L; this.vel.x *= -0.2; }
    if (this.mode !== 'crash') this.checkTrees();
  }

  basis(n) {
    const t = this.t.set(Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    t.addScaledVector(n, -t.dot(n)).normalize();
    this.r.crossVectors(t, n);
  }

  _groundQuat() {
    // pitch from the snow under nose and tail so the board bridges small bumps
    const T = this.terrain, x = this.pos.x, s = this.s, sy = Math.sin(this.yaw), cy = Math.cos(this.yaw), e = 0.62;
    const hf = T.height(x + sy * e, s + cy * e), hb = T.height(x - sy * e, s - cy * e);
    const f = this._a.set(sy * 2 * e, hf - hb, -cy * 2 * e).normalize();
    T.sample(x, s, this.gs2);
    const u = this._b.set(this.gs2.x, this.gs2.y, this.gs2.z);
    u.addScaledVector(f, -u.dot(f)).normalize();
    const r = this._c.crossVectors(f, u);
    if (this.switch) { f.negate(); r.negate(); }
    this._m.makeBasis(f, u, r);
    this.q.setFromRotationMatrix(this._m);
  }

  ground(dt, inp) {
    const T = this.terrain, gs = T.sample(this.pos.x, this.s, this.gs), n = this.n.set(gs.x, gs.y, gs.z), v = this.vel;
    const speed = v.length();
    const p = T.at(this.s, this._p || (this._p = {})), off = smooth(p.w - 1, p.w + 3, Math.abs(this.pos.x - p.c));
    this.powder = damp(this.powder, Math.max(this.def.snow.powder, off * 0.85), 8, dt);
    this.offPiste = off;
    this.tuck = damp(this.tuck, inp.up * (1 - 0.9 * smooth(0.1, 0.6, Math.abs(this.steer))), 9, dt); // stands up to turn, so holding tuck never dulls the steering
    this.brake = damp(this.brake, inp.down, inp.down > this.brake ? 11 : 8, dt);
    if (inp.down < 0.1 || this.brake < 0.12) { if (Math.abs(this.edge) > 0.12) this.brakeSide = Math.sign(this.edge); }

    // --- edge & heading
    this.edge = this.edgeS.step(this.steer * (1 - 0.3 * this.tuck), dt);
    const ae = Math.abs(this.edge), dir = Math.sign(this.edge);
    if (ae > 0.62 && dir === this.carveDir && speed > 7) this.carve = Math.min(1, this.carve + dt / 0.85);
    else if (ae < 0.42 || dir !== this.carveDir) {
      if (this.carve > 0.3) {
        const c = this.carve;
        v.addScaledVector(this.t, c * 1.5);
        this.flow = Math.min(1, this.flow + c * 0.035);
        this.emit('carve', { power: c });
      }
      this.carve = 0; this.carveDir = dir;
    }
    const velYaw = speed > 0.6 ? Math.atan2(v.x, -v.z) : this.yaw;
    let turn = (2.55 / (1 + speed / 27)) * (1 + 0.24 * this.carve) * (1 - 0.35 * this.tuck) * (1 + 0.35 * this.brake);
    if (speed < 5) turn *= lerp(0.75, 1, speed / 5);
    const fallYaw = Math.atan2(n.x, -n.z), steep = smooth(0.03, 0.2, Math.hypot(n.x, n.z));
    const away = wrapPi(this.yaw - (steep > 0.3 ? fallYaw : 0));
    if (away * this.edge > 0) turn *= 1 - smooth(1.15, 1.85, Math.abs(away)); // don't let a held carve ride back uphill
    // hands off, the board drifts back to the middle of the run rather than straight down the fall line into the trees
    const across = (this.pos.x - p.c) / p.w, home = Math.atan(p.tan || 0) - Math.sign(across) * 0.4 * smooth(0.4, 1, Math.abs(across)), lean = wrapPi(this.yaw - fallYaw - wrapPi(home - fallYaw) * 0.75);
    let yr = this.edge * turn;
    const slip = wrapPi(this.yaw - velYaw), idle = 1 - smooth(0.05, 0.35, Math.abs(this.steer));
    yr += idle * (-slip * 3.2 + Math.sin(-lean) * 0.6 * steep);
    this.yawRate = yr;
    this.yaw = wrapPi(this.yaw + yr * dt);

    // --- forces in the plane of the snow
    this.basis(n);
    const gn = G * n.y;
    v.y -= G * dt; v.addScaledVector(n, gn * dt);
    let vF = v.dot(this.t), vR = v.dot(this.r);
    const grip = lerp(2.4, 10.5, Math.min(1, ae * 1.35)) * lerp(1, 0.74, this.powder) * (1 - 0.74 * this.brake);
    const vR2 = vR * Math.exp(-grip * dt), sa = Math.abs(vR) / (Math.abs(vF) + 0.6);
    const eff = lerp(0.96, 0.3, smooth(0.25, 1.2, sa));
    vF = (speed < 4 ? 1 : Math.sign(vF) || 1) * Math.sqrt(vF * vF + eff * (vR * vR - vR2 * vR2));
    let dec = (0.0045 + 0.0012 * this.powder - 0.0017 * this.tuck) * vF * vF + 0.22 + 0.55 * this.powder * smooth(0, 10, speed) + ae * ae * 0.35;
    dec += this.brake * (8.5 + speed * 0.16);
    if (this.finished) dec += 5;
    vF -= Math.sign(vF) * Math.min(Math.abs(vF), dec * dt);
    vR = vR2 * (1 - Math.min(1, this.brake * dt * 0.8));
    this.boosting = inp.boost && this.flow > 0.01 && !this.finished;
    if (this.boosting) { this.flow = Math.max(0, this.flow - dt * 0.24); if (vF < 41) vF += 10.5 * dt; }
    if (!this.finished && speed < 4.5 && this.brake < 0.1) vF += 3.2 * dt; // skate off the line
    v.set(0, 0, 0).addScaledVector(this.t, vF).addScaledVector(this.r, vR);
    this.vR = vR; this.slip = sa;

    // --- ollie
    if (inp.jump) { this.charge = Math.min(1, this.charge + dt / 0.5); this.jumpHeld = true; }
    else if (this.jumpHeld) { this.jumpHeld = false; this.launch(true); return; }

    // --- advance and stay on (or leave) the snow
    this.pos.addScaledVector(v, dt);
    const g2 = T.sample(this.pos.x, this.s, this.gs2), n2 = this._a.set(g2.x, g2.y, g2.z), vn = v.dot(n2);
    const need = vn / dt; // acceleration required to follow the ground
    this.load = damp(this.load, clamp((gn - need) / G, 0, 3.2), 16, dt);
    if (speed > 5 && need > gn + (inp.jump ? 14 : 4) && this.leaves()) { this.launch(false); return; }
    this.pos.y = g2.h;
    const sp = v.length();
    v.addScaledVector(n2, -vn);
    if (sp > 0.01) v.multiplyScalar(lerp(sp, v.length(), smooth(3, 9, -vn)) / Math.max(v.length(), 1e-4));
    this.n.copy(n2);
    this.airTime = 0;
    this._groundQuat();
    this.checkRails(inp);
  }

  /** Would we really be off the snow, or is this just chatter? */
  leaves() {
    const v = this.vel, p = this.pos;
    for (const t of [0.12, 0.22]) {
      const y = p.y + v.y * t - 0.5 * AIR_G * t * t;
      if (y - this.terrain.height(p.x + v.x * t, this.s - v.z * t) < 0.07 * (t / 0.12)) return false;
    }
    return true;
  }

  launch(pop) {
    const v = this.vel;
    if (pop) {
      const c = this.charge;
      this._a.copy(this.n).lerp(this._b.set(0, 1, 0), 0.5).normalize();
      v.addScaledVector(this._a, 2.9 + 2.7 * c);
      this.emit('ollie', { power: c });
    } else this.emit('lift', {});
    this.mode = 'air';
    this.airTime = 0; this.airMax = 0; this.takeoffY = this.pos.y; this.takeS = this.s; this.takeX = this.pos.x;
    this.airYaw = this.yaw; this.spin = 0; this.flip = 0; this.flipV = 0;
    this.spinV = (this.edge * 1.6 + this.yawRate * 0.35) * (pop ? 1 : 0.3);
    this.popped = pop; if (pop) this.charge = 0;
    this.grabs = {}; this.grab = null; this.grabT = 0; this.airHold = 0; this.spinning = false; this.settle = false; this.flipGoal = 0; this.steer0 = Math.abs(this.steer) > 0.3 ? Math.sign(this.steer) : 0; this.trickRail = this.trickRail || null;
    this.takeN.copy(this.n); this.landN.copy(this.n); this.baseUp.copy(this.n);
    this.pos.y += 0.02; this.predict(); this.airFull = this.tLand;
    this.carve = 0;
  }

  predict() {
    const p = this.pos, v = this.vel, T = this.terrain;
    let t = 0;
    const h = 0.06;
    for (; t < 5; t += h) {
      const k = t + h, y = p.y + v.y * k - 0.5 * AIR_G * k * k;
      if (y <= T.height(p.x + v.x * k, this.s - v.z * k)) break;
    }
    this.tLand = t;
    T.sample(p.x + v.x * t, this.s - v.z * t, this.gs2);
    this.landN.set(this.gs2.x, this.gs2.y, this.gs2.z);
  }

  air(dt, inp) {
    const v = this.vel, T = this.terrain;
    this.airTime += dt;
    v.y -= AIR_G * dt;
    v.multiplyScalar(1 - 0.012 * dt);
    const yv = Math.atan2(v.x, -v.z);
    const push = this.steer * (this.spinning ? 3 : 6.5) * dt; v.x += Math.cos(yv) * push; v.z += Math.sin(yv) * push; // enough to pick a landing
    if (inp.jump) { if (this.airTime > 0.16 || this.popped) this.jumpHeld = true; this.charge = Math.min(1, this.charge + dt / 0.5); }
    else if (this.jumpHeld) {
      this.jumpHeld = false; // late pop: forgive releasing just after the lip
      if (!this.popped && this.airTime < 0.17) { v.y += 2.3 + 2.4 * this.charge; this.popped = true; this.emit('ollie', { power: this.charge }); }
      this.charge = 0;
    } else this.charge = 0;
    this.edge = this.edgeS.step(this.steer * 0.35, dt);
    this.tuck = damp(this.tuck, 0, 6, dt); this.brake = damp(this.brake, 0, 8, dt);
    if (((this.predI = (this.predI || 0) + 1) & 3) === 0) this.predict();
    const left = this.tLand, big = this.airFull > 0.5 || this.airTime + left > 0.6;

    // --- spin: hold to rotate, let go and it completes to the next clean 180
    //     A turn still held from the snow only counts as a spin off a real pop: rolling over a bump mid-carve is just steering.
    //     Out of time, he squares the board up by himself.
    const st = inp.steer, on = Math.abs(st) > 0.35, K = Math.PI, off = this.airYaw + this.spin - yv;
    if (!on || Math.sign(st) !== this.steer0) this.steer0 = 0;
    if (big && on && (this.popped || !this.steer0)) { this.airHold += dt; if (this.airHold > (this.steer0 ? 0.16 : 0.09)) this.spinning = true; }
    else this.airHold = 0;
    if (this.spinning && on && !this.settle) { const nx = (st > 0 ? Math.ceil(off / K + 0.06) : Math.floor(off / K - 0.06)) * K; if (Math.abs(nx - off) / 6.6 + 0.16 > left) this.settle = true; }
    if (this.spinning && on && !this.settle) {
      this.spinV = damp(this.spinV, Math.sign(st) * 7.0 * lerp(0.7, 1, Math.abs(st)), 9, dt);
    } else {
      const d = off, dirn = Math.abs(this.spinV) > 2.2 ? Math.sign(this.spinV) : 0;
      const k = K; let tgt = (dirn ? (dirn > 0 ? Math.ceil((d - 0.5) / k) : Math.floor((d + 0.5) / k)) : Math.round(d / k)) * k;
      if (Math.abs(tgt - d) / 7 + 0.12 > left) tgt = Math.round(d / k) * k;
      const err = tgt - d, want = clamp(err * 9, -9, 9);
      this.spinV = damp(this.spinV, want, 12, dt);
    }
    this.spin += this.spinV * dt;

    // --- flips: only ever on the flip button. One press is one whole flip, turned at the pace the air time asks for; keep
    //     holding for another. It never starts one there is no time to finish. (negative = front flip)
    const TAU = Math.PI * 2; let rem = this.flipGoal - this.flip;
    if ((inp.flip || this.flipBuf > 0) && this.airTime > 0.05 && Math.abs(rem) < 1.2 && left > (TAU + Math.abs(rem)) / 10.5 + 0.16) { this.flipBuf = 0; const dir = Math.sign(this.flipGoal) || (inp.up > 0.4 ? -1 : 1); this.flipGoal += dir * TAU; rem += dir * TAU; }
    this.flipV = damp(this.flipV, Math.sign(rem) * Math.min(Math.abs(rem) * 9, clamp(Math.abs(rem) / Math.max(left - 0.2, 0.05), 6, 12.5)), 13, dt);
    this.flip += this.flipV * dt;

    // --- grabs
    if (inp.grab && this.airTime > 0.1 && left > 0.12) {
      this.grab = inp.grab; this.grabT += dt;
      this.grabs[inp.grab] = (this.grabs[inp.grab] || 0) + dt;
    } else this.grab = null;

    // --- orientation: takeoff plane easing to landing plane, then flip, then spin
    const prog = smooth(0.25, 0.95, this.airTime / Math.max(0.2, this.airTime + left));
    this.baseUp.copy(this.takeN).lerp(this.landN, prog).normalize();
    this.airQuat(yv);

    this.pos.addScaledVector(v, dt);
    const g = T.sample(this.pos.x, this.s, this.gs);
    this.airMax = Math.max(this.airMax, this.pos.y - g.h);
    this.n.set(g.x, g.y, g.z);
    if (this.checkRails(inp)) return;
    if (this.pos.y <= g.h && v.dot(this.n) < 0.5) this.land();
  }

  airQuat() {
    const y = this.airYaw, up = this.baseUp;
    const f = this._a.set(Math.sin(y), 0, -Math.cos(y)); f.addScaledVector(up, -f.dot(up)).normalize();
    const r = this._b.crossVectors(f, up);
    this._m.makeBasis(f, up, r);
    this.q.setFromRotationMatrix(this._m);
    this._q.setFromAxisAngle(r, this.flip); this.q.premultiply(this._q);
    this._q.setFromAxisAngle(this._c.set(0, 1, 0), -this.spin + (this.switch ? Math.PI : 0)); this.q.multiply(this._q);
  }

  land() {
    const v = this.vel, n = this.n;
    this.pos.y = this.gs.h;
    const vn = -v.dot(n), yv = Math.atan2(v.x, -v.z), nose = this.airYaw + this.spin;
    const d = nose - yv, k = Math.round(d / Math.PI), err = d - k * Math.PI;
    const flipErr = Math.abs(wrapPi(this.flip));
    const info = {
      air: this.airTime, spin: Math.round((this.spin + (this.airYaw - yv)) / Math.PI) * 180, flips: Math.round(this.flip / (Math.PI * 2)),
      grabs: this.grabs, impact: vn, err: Math.abs(err), height: this.airMax, dist: Math.hypot(this.pos.x - this.takeX, this.s - this.takeS), wasSwitch: this.switch, rail: this.trickRail,
    };
    this.trickRail = null;
    if (flipErr > 1.4 || vn > 38 || (Math.abs(err) > 1.4 && this.airTime > 0.7)) { this.crash('bail'); return; }
    if (k & 1) this.switch = !this.switch;
    this.yaw = wrapPi(yv + err * 0.85);
    const sp = v.length();
    v.addScaledVector(n, vn);
    // clean landings keep their speed, crooked ones scrub it
    const keep = lerp(1, 0.7, smooth(0.35, 1.2, Math.abs(err))) * lerp(1, 0.86, smooth(8, 17, vn)) * lerp(1, 0.75, smooth(19, 34, vn));
    const after = Math.max(v.length(), sp * 0.9) * keep;
    v.setLength(Math.max(after, 0.1));
    this.mode = 'ground'; this.impact = vn; this.landErr = err; this.edgeS.set(clamp(-err * 0.6, -0.5, 0.5)); this.carve = 0; this.grab = null;
    if (!this.jumpHeld) this.charge = 0;
    info.clean = Math.abs(err) < 0.3 && flipErr < 0.4;
    if (info.clean && this.airTime > 0.7) v.addScaledVector(this._a.copy(v).normalize(), 1.2);
    this.emit('land', info);
    this._groundQuat();
  }

  checkRails(inp) {
    if (this.vel.lengthSq() < 9) return false;
    for (const R of this.rails) {
      const dx = this.pos.x - R.ax, dy = this.pos.y - R.ay, dz = this.pos.z - R.az;
      const u = dx * R.dx + dy * R.dy + dz * R.dz;
      if (u < -0.25 || u > R.len - 0.6 || R === this.lastRail) continue;
      const px = dx - R.dx * u, py = dy - R.dy * u, pz = dz - R.dz * u;
      if (Math.hypot(px, pz) > 0.85 || py < -0.55 || py > 0.42) continue;
      if (this.vel.y - R.dy * this.vel.length() > 2.2) continue;
      if (Math.abs(wrapPi(this.flip)) > 1 && this.mode === 'air') continue;
      const yv = Math.atan2(R.dx, -R.dz), nose = this.mode === 'air' ? this.airYaw + this.spin : this.yaw;
      const pre = this.mode === 'air' && this.airTime > 0.4 ? { spin: Math.round((nose - yv) / Math.PI) * 180, flips: Math.round(this.flip / 6.283), grabs: this.grabs, air: this.airTime } : null;
      this.rail = R; this.railU = Math.max(0, u); this.railT = 0; this.railSp = Math.max(6, this.vel.x * R.dx + this.vel.y * R.dy + this.vel.z * R.dz);
      const d = nose - yv, k = Math.round(d / Math.PI);
      if (k & 1) this.switch = !this.switch;
      this.railYaw = wrapPi(d - k * Math.PI); this.railBase = yv; this.mode = 'rail'; this.railMax = 0; this.flip = 0; this.jumpHeld = false; this.charge = 0;
      this.railOff = new V3(px, py, pz);
      this.emit('railOn', { kind: R.kind, pre });
      return true;
    }
    return false;
  }

  grind(dt, inp) {
    const R = this.rail;
    this.railT += dt;
    this.railSp += (-G * R.dy - 0.5) * dt; this.railSp = Math.max(4, this.railSp);
    this.railU += this.railSp * dt;
    this.railYaw = damp(this.railYaw, inp.steer * 1.5, 9, dt);
    this.railMax = Math.max(this.railMax, Math.abs(this.railYaw));
    this.railOff.multiplyScalar(Math.exp(-14 * dt));
    this.edge = this.edgeS.step(this.steer * 0.2, dt);
    this.pos.set(R.ax + R.dx * this.railU, R.ay + R.dy * this.railU, R.az + R.dz * this.railU).add(this.railOff);
    this.vel.set(R.dx, R.dy, R.dz).multiplyScalar(this.railSp);
    this.yaw = this.railBase + this.railYaw;
    this.n.set(0, 1, 0).addScaledVector(this._a.set(R.dx, R.dy, R.dz), -R.dy).normalize();
    this.basis(this.n);
    const f = this.t.clone(), r = this.r.clone();
    if (this.switch) { f.negate(); r.negate(); }
    this._m.makeBasis(f, this.n, r); this.q.setFromRotationMatrix(this._m);
    this.load = 1;
    const jump = this.jumpHeld && !inp.jump;
    if (inp.jump) { this.jumpHeld = true; this.charge = Math.min(1, this.charge + dt / 0.4); }
    if (jump || this.railU >= R.len) {
      const T = this.railT, slide = this.railMax > 0.9;
      this.trickRail = { t: T, name: slide ? 'Boardslide' : '50-50', kind: R.kind };
      this.lastRail = R;
      const c = this.charge, yw = this.yaw;
      this.mode = 'ground'; this.n.set(0, 1, 0); this.edge = 0; this.yawRate = 0;
      this.jumpHeld = false;
      this.launch(false);
      this.airYaw = yw; this.popped = true;
      this.vel.y += jump ? 3.4 + 1.8 * c : 0.9; this.charge = 0;
      this.predict(); this.airFull = this.tLand;
      this.emit('railOff', this.trickRail);
    }
  }

  checkTrees() {
    if (!this.colliders || this.ghost > 0) return;
    const x = this.pos.x, s = this.s, cx = Math.floor(x / 8), cs = Math.floor(s / 8);
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
      const cell = this.colliders.get((cs + j) * 4096 + cx + i + 2048);
      if (!cell) continue;
      for (const c of cell) {
        const dx = x - c.x, ds = s - c.s, d = Math.hypot(dx, ds);
        if (d < c.r + 0.34 && this.pos.y < c.top) {
          const nx = dx / (d || 1), ns = ds / (d || 1), into = -(this.vel.x * nx - this.vel.z * ns);
          if (into > 9) { this.pos.x += nx * 0.3; this.pos.z -= ns * 0.3; this.crash(c.kind || 'tree'); return; }
          if (into > 0) { this.vel.x += nx * into * 1.4; this.vel.z -= ns * into * 1.4; this.emit('bump', { x: c.x, s: c.s }); }
          this.pos.x = c.x + nx * (c.r + 0.35); this.pos.z = -(c.s + ns * (c.r + 0.35));
          // slide round it, on the downhill side: nobody gets pinned against a trunk
          let tx = -ns, ts = nx; const mid = this.terrain.at(s).c - x; if (Math.abs(ts) > 0.25 ? ts < 0 : tx * mid < 0) { tx = -tx; ts = -ts; }
          const along = this.vel.x * tx - this.vel.z * ts;
          if (along < 3.5 && this.mode === 'ground') { this.vel.x += tx * (3.5 - along); this.vel.z -= ts * (3.5 - along); this.yaw = wrapPi(this.yaw + wrapPi(Math.atan2(tx, ts) - this.yaw) * 0.5); }
        } else if (d < c.r + 1.5 && this.speed > 13 && this.nearCd <= 0 && this.pos.y < c.top - 1 && this.mode !== 'rail') {
          this.nearCd = 0.7; this.flow = Math.min(1, this.flow + 0.06); this.emit('near', { x: c.x, s: c.s });
        }
      }
    }
  }

  crash(why) {
    if (this.mode === 'crash') return;
    this.mode = 'crash'; this.crashT = 0; this.crashV = this.vel.length();
    this.vel.multiplyScalar(why === 'bail' ? 0.62 : 0.22); this.vel.y = Math.max(this.vel.y, 0) + 2.2;
    if (why !== 'bail') { this.vel.x += (Math.random() - 0.5) * 3; }
    this.tumbleAxis = new V3(Math.random() - 0.3, Math.random() * 0.7, Math.random() - 0.5).normalize();
    this.grab = null; this.carve = 0; this.trickRail = null; this.boosting = false; this.jumpHeld = false; this.charge = 0;
    this.emit('crash', { why, speed: this.crashV });
  }

  tumble(dt) {
    const v = this.vel, T = this.terrain;
    this.crashT += dt;
    v.y -= AIR_G * dt;
    this.pos.addScaledVector(v, dt);
    const g = T.sample(this.pos.x, this.s, this.gs);
    this.n.set(g.x, g.y, g.z);
    if (this.pos.y <= g.h) {
      this.pos.y = g.h;
      const vn = v.dot(this.n);
      if (vn < 0) v.addScaledVector(this.n, -vn * (vn < -4 ? 1.22 : 1));
      const sp = v.length();
      if (sp > 0) v.multiplyScalar(Math.max(0, sp - 9.5 * dt) / sp);
    }
    this._q.setFromAxisAngle(this.tumbleAxis, Math.min(v.length(), 11) * 0.95 * dt); this.q.premultiply(this._q);
    this.edge = this.edgeS.step(0, dt); this.brake = damp(this.brake, 0, 5, dt); this.tuck = damp(this.tuck, 0, 5, dt);
    if (this.crashT > 1.55) this.recover();
  }

  recover() {
    const s = this.s, p = this.terrain.at(s);
    const lim = p.w * 0.8;
    const x = p.c + clamp(this.pos.x - p.c, -lim, lim);
    const y = p.tan ? Math.atan(p.tan) : 0;
    this.pos.set(x, this.terrain.height(x, s), -s); this.prevPos.copy(this.pos);
    this.yaw = y; this.vel.set(Math.sin(y) * 7, 0, -Math.cos(y) * 7);
    this.mode = 'ground'; this.ghost = 1.6; this.switch = false; this.steer = 0; this.edgeS.set(0); this.flip = 0; this.spin = 0;
    this.n.set(0, 1, 0); this._groundQuat(); this.prevQ.copy(this.q);
    this.lastRail = null;
    this.emit('recover', {});
  }
}
