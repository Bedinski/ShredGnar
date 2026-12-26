import * as THREE from 'three';
import { Spring, clamp, damp, lerp, smooth, wrapPi } from './math.js';

/** Chase camera. Yaw lags the rider, so in a hard turn they swing across the
 *  frame and the hill comes round after them. */
export class ChaseCam {
  constructor(cam) {
    this.cam = cam; this.anchor = new THREE.Vector3(); this.look = new THREE.Vector3(); this.pos = new THREE.Vector3();
    this.yaw = 0; this.yawV = 0; this.pitch = 0.3; this.roll = 0; this.fov = 62; this.air = 0; this.trauma = 0; this.spd = 0; this.y = new Spring(13, 1); this.t = 0; this.dist = 10; this.zoom = 1;
    this._d = new THREE.Vector3(); this._u = new THREE.Vector3(0, 1, 0);
  }
  snap(r, p) { this.yaw = r.yaw; this.yawV = 0; this.anchor.copy(p); this.y.set(p.y); this.first = true; this.spd = r.speed; this.pitch = 0.28; this.air = 0; this.trauma = 0; }
  shake(a) { this.trauma = Math.min(1, this.trauma + a); }
  update(dt, r, p, terrain) {
    this.t += dt;
    const v = r.vel, hs = Math.hypot(v.x, v.z), air = r.mode === 'air';
    this.spd = damp(this.spd, r.speed, 2.6, dt);
    const sn = smooth(6, 34, this.spd);
    const tyaw = hs > 1.5 ? Math.atan2(v.x, -v.z) + clamp(r.yawRate * 0.16, -0.25, 0.25) * (air ? 0 : 1) : r.yaw;
    const w = air ? 2.2 : r.mode === 'crash' ? 1.2 : 4.3, n = Math.max(1, Math.ceil(dt * 120)), h = dt / n;
    for (let i = 0; i < n; i++) { this.yawV += (w * w * wrapPi(tyaw - this.yaw) - 2 * 0.92 * w * this.yawV) * h; this.yaw = wrapPi(this.yaw + this.yawV * h); }
    // ride parallel to the hill ahead, not to every bump under the board
    const ah = 16, sx = Math.sin(this.yaw), cz = Math.cos(this.yaw), g0 = terrain.height(p.x - sx * 6, -p.z - cz * 6), g1 = terrain.height(p.x + sx * ah, -p.z + cz * ah);
    const tp = clamp(Math.atan2(g0 - g1, ah + 6), -0.1, 0.72); this.pitch = damp(this.pitch, tp, air ? 1.0 : 2.4, dt);
    this.air = damp(this.air, air ? smooth(0.15, 1.1, r.airTime + 0.2) * smooth(0.35, 1.0, r.airTime + r.tLand) : 0, air ? 2.6 : 3.4, dt);
    const drop = p.y - this.y.x; if (Math.abs(drop) > 14) this.y.set(p.y); this.y.w = air ? 15 : 13; 
    // feed the slope's descent rate forward so the follow has no steady lag
    this.y.x += v.y * dt; this.y.step(p.y, dt);
    this.anchor.set(p.x, this.y.x, p.z);
    const dist = (lerp(7.9, 10.4, sn) + this.air * 2.2) * this.zoom, up = (lerp(2.8, 3.2, sn) + this.air * 1.1) * this.zoom, P = this.pitch * lerp(1, 0.86, this.air);
    this.dist = this.first ? dist : damp(this.dist, dist, 5, dt);
    const d = this._d.set(sx * Math.cos(P), -Math.sin(P), -cz * Math.cos(P)), c = this.pos.copy(this.anchor).addScaledVector(d, -this.dist); c.y += up;
    const gy = terrain.height(clamp(c.x, -250, 250), -c.z) + 1.25; if (c.y < gy) c.y = gy;
    this.look.copy(this.anchor).addScaledVector(d, 10.5); this.look.y += lerp(1.9, 2.3, sn) - this.air * 0.4;
    this.trauma = Math.max(0, this.trauma - dt * 1.9); const s = this.trauma * this.trauma, t = this.t * 34, buzz = smooth(24, 40, this.spd) * 0.010;
    c.x += (Math.sin(t) * 0.16 + Math.sin(t * 1.7) * 0.08) * s; c.y += Math.sin(t * 1.3 + 2) * 0.24 * s + Math.sin(t * 1.9) * buzz;
    const lat = r.mode === 'ground' ? clamp((r.speed * r.yawRate) / 26, -1, 1) : 0; this.roll = damp(this.roll, -lat * 0.085, 3.4, dt);
    const fov = lerp(60, 77, sn) + (r.boosting ? 7 : 0) + this.air * 2; this.fov = this.first ? fov : damp(this.fov, fov, 3.2, dt);
    this.apply(); this.first = false;
  }
  apply() {
    const c = this.cam; c.position.copy(this.pos); c.up.set(0, 1, 0); c.lookAt(this.look); c.rotateZ(this.roll);
    const asp = c.aspect, f = asp < 1 ? this.fov * lerp(1.22, 1, smooth(0.5, 1, asp)) : this.fov; if (Math.abs(c.fov - f) > 0.01) { c.fov = f; c.updateProjectionMatrix(); } c.updateMatrixWorld();
  }
}
