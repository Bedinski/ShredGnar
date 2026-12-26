import * as THREE from 'three';
import { Spring, clamp, damp, lerp, smooth } from '../core/math.js';
import { B, REST, PART, buildBoardGeometry, buildRiderGeometry, makeRiderMaterials } from './mesh.js';

const V3 = THREE.Vector3;
const v = (x = 0, y = 0, z = 0) => new V3(x, y, z);
const SCALE = 1.12;

// Procedural animation: every pose is solved from the physics state each frame.
// Local frame: +X toward the front foot, +Y off the topsheet, +Z where the
// chest faces. Feet are locked to the bindings; everything above is IK.
const GRABS = {
  indy: { hand: 'B', at: [-0.04, 0.03, 0.15], roll: -0.25, yaw: 0.25, bend: 0.85, name: 'Indy' },
  mute: { hand: 'F', at: [0.12, 0.03, 0.15], roll: -0.2, yaw: -0.5, bend: 0.85, name: 'Mute' },
  melon: { hand: 'F', at: [0.05, 0.03, -0.15], roll: 0.4, yaw: 0.3, bend: 0.35, name: 'Melon' },
  stale: { hand: 'B', at: [-0.08, 0.03, -0.15], roll: 0.35, yaw: -0.25, bend: 0.4, name: 'Stalefish' },
  method: { hand: 'F', at: [0.12, 0.03, -0.15], roll: 1.0, yaw: 0.7, bend: -0.25, name: 'Method' },
  tail: { hand: 'B', at: [-0.7, 0.07, 0.03], roll: 0, yaw: 0, bend: 0.7, pitch: 0.4, name: 'Tail' },
  nose: { hand: 'F', at: [0.7, 0.07, 0.03], roll: 0, yaw: 0, bend: 0.75, pitch: -0.4, name: 'Nose' },
};
export { GRABS };

export class RiderRig {
  constructor() {
    this.group = new THREE.Group();
    const m = (this.m = makeRiderMaterials());
    const geo = buildRiderGeometry(), bgeo = buildBoardGeometry();
    this.body = new THREE.Mesh(geo, m.body);
    this.line = new THREE.Mesh(geo, m.line);
    this.board = new THREE.Mesh(bgeo, m.board);
    this.boardLine = new THREE.Mesh(bgeo, m.boardLine);
    for (const o of [this.body, this.line, this.board, this.boardLine]) { o.frustumCulled = false; o.renderOrder = 3; this.group.add(o); }
    for (const o of [this.board, this.boardLine]) o.matrixAutoUpdate = false;
    this.shadow = new THREE.Group();
    for (const [g, mt] of [[buildRiderGeometry(2.6), m.depth], [bgeo, m.boardDepth]]) { const o = new THREE.Mesh(g, mt); o.frustumCulled = false; o.matrixAutoUpdate = false; this.shadow.add(o); }
    this.shadow.children[1].matrixWorld = this.board.matrixWorld;
    this._restBones();
    this.J = {}; for (const k of ['pelvis', 'chest', 'neck', 'head', 'hipF', 'hipB', 'kneF', 'kneB', 'ankF', 'ankB', 'shoF', 'shoB', 'elbF', 'elbB', 'hanF', 'hanB']) this.J[k] = v();
    this.P = { crouch: 0.4, lean: 0, roll: 0, yaw: 0, tuck: 0, air: 0, grab: 0, bend: 0.3, brake: 0, chestYaw: 0.6, look: v(1, 0, 0), swing: 0, twist: 0 };
    this.sLand = new Spring(11, 0.55); this.sFlex = new Spring(22, 0.35); this.sLean = new Spring(16, 0.8);
    this.hF = v(0.55, 1.1, 0.2); this.hB = v(-0.55, 1.1, 0.1); this.hFv = v(); this.hBv = v();
    this.root = new THREE.Matrix4(); this.boardM = new THREE.Matrix4();
    this.boardLocal = new THREE.Matrix4();
    this.centre = v(); this.handDrag = 0; this.handPos = v(); this.reach = { p: v(), w: 0 }; // somewhere in the world to put the front hand
    this.t = 0;
    this._pool = Array.from({ length: 80 }, () => v()); this._pi = 0;
    this._L = (x, y, z) => (this._pool[this._pi++] || (this._pool[this._pi - 1] = v())).set(x, y, z); this._C = (a) => this._L(a.x, a.y, a.z);
    this._initScarf();
  }

  setOutfit(o) {
    const p = this.m.pal.value, set = (i, c) => p[i].set(c);
    set(PART.pants, o.pants); set(PART.jacket, o.jacket); set(PART.glove, o.glove); set(PART.boot, o.boot); set(PART.helmet, o.helmet);
    set(PART.face, o.scarf); set(PART.lens, o.lens); set(PART.strap, o.pants); set(PART.hood, o.jacket); set(9, o.jacket2);
    this.m.bu.uA.value.set(o.boardA); this.m.bu.uB.value.set(o.boardB); this.m.scarf.uniforms.uCol.value.set(o.scarf);
  }

  _initScarf() {
    const n = (this.sn = 11), g = new THREE.BufferGeometry(), idx = [], uv = [];
    for (let i = 0; i < n; i++) { uv.push(i / (n - 1), 0, i / (n - 1), 1); if (i < n - 1) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 2, i * 2 + 1, i * 2 + 3); }
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 6), 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aUv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx);
    this.sp = Array.from({ length: n }, () => v()); this.sq = Array.from({ length: n }, () => v());
    this.scarf = new THREE.Mesh(g, this.m.scarf); this.scarf.frustumCulled = false; this.scarf.renderOrder = 3; this.group.add(this.scarf);
  }

  // --- bone frames -------------------------------------------------------
  _limb(out, a, b, pole) {
    const x = this._x || (this._x = v()), y = this._y || (this._y = v()), z = this._z || (this._z = v());
    x.subVectors(b, a).normalize(); z.copy(pole).addScaledVector(x, -pole.dot(x));
    if (z.lengthSq() < 1e-6) z.set(x.y, x.z, x.x).addScaledVector(x, -(x.y * x.x + x.z * x.y + x.x * x.z));
    z.normalize(); y.crossVectors(z, x);
    return out.makeBasis(x, y, z).setPosition(a);
  }
  _frame(out, o, up, face) {
    const x = this._x || (this._x = v()), y = this._y || (this._y = v()), z = this._z || (this._z = v());
    y.copy(up).normalize(); z.copy(face).addScaledVector(y, -face.dot(y)).normalize(); x.crossVectors(y, z);
    return out.makeBasis(x, y, z).setPosition(o);
  }
  _restBones() {
    const R = REST, w = (a, s) => v(a[0] * s, a[1], a[2]), M = Array.from({ length: 15 }, () => new THREE.Matrix4());
    const Y = v(0, 1, 0), Z = v(0, 0, 1);
    this._frame(M[B.pelvis], w(R.pelvis, 1), Y, Z); this._frame(M[B.chest], w(R.chest, 1), Y, Z); this._frame(M[B.head], w(R.head, 1), Y, Z);
    const ap = v(0, -0.5, -0.87);
    for (const [s, k] of [[1, 'F'], [-1, 'B']]) {
      this._limb(M[B['ua' + k]], w(R.sho, s), w(R.elb, s), ap); this._limb(M[B['fa' + k]], w(R.elb, s), w(R.han, s), ap);
      this._limb(M[B['ha' + k]], w(R.han, s), v(s, R.han[1], 0), ap);
      this._limb(M[B['th' + k]], w(R.hip, s), w(R.knee, s), Z); this._limb(M[B['sh' + k]], w(R.knee, s), w(R.ank, s), Z);
      this._frame(M[B['ft' + k]], w(R.ank, s), Y, Z);
    }
    this.restInv = M.map((q) => q.clone().invert());
    this.pose = Array.from({ length: 15 }, () => new THREE.Matrix4());
    const d = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    this.L = { th: d(R.hip, R.knee), sh: d(R.knee, R.ank), ua: d(R.sho, R.elb), fa: d(R.elb, R.han) };
  }
  // two-bone IK: returns end (clamped) and writes the mid joint
  _ik(a, end, l1, l2, pole, mid) {
    const d = this._d || (this._d = v()); d.subVectors(end, a); let L = d.length(); const mx = (l1 + l2) * 0.998;
    if (L > mx) { end.copy(a).addScaledVector(d, mx / L); L = mx; }
    L = Math.max(L, Math.abs(l1 - l2) + 0.02); d.normalize();
    const c = (l1 * l1 + L * L - l2 * l2) / (2 * L), h = Math.sqrt(Math.max(0, l1 * l1 - c * c));
    const p = this._p || (this._p = v()); p.copy(pole).addScaledVector(d, -pole.dot(d)).normalize();
    mid.copy(a).addScaledVector(d, c).addScaledVector(p, h);
  }

  snap() { this.first = true; }
  impact(a) { this.sLand.v += a; }

  /** st: physics + view-smoothed state, dt: frame time */
  update(dt, r, pos, quat, wind) {
    this.t += dt;
    const P = this.P, t = this.t, J = this.J, speed = r.speed, air = r.mode === 'air', crash = r.mode === 'crash', onRail = r.mode === 'rail';
    const side = r.switch ? -1 : 1;
    if (this.lastSide !== side) { this.lastSide = side; P.lean = -P.lean; P.roll = -P.roll; this.sLean.x *= -1; this.sLean.v *= -1; }
    // lean follows the real lateral load, so a fast carve lays right over
    const lat = r.mode === 'ground' ? (speed * r.yawRate) / 9.81 : 0;
    let lean = Math.atan(clamp(lat, -2.3, 2.3)) * 0.93 * side;
    const brake = r.mode === 'ground' ? r.brake * smooth(1.5, 7, speed) : 0, bs = r.brakeSide * side;
    lean = lerp(lean, -bs * lerp(0.35, 0.62, smooth(5, 20, speed)) * -1, brake * 0.9);
    P.lean = this.sLean.step(crash ? 0 : lean, dt);
    const edgeRoll = r.edge * side * 0.42 * smooth(0, 6, speed);
    P.roll = damp(P.roll, crash ? 0 : air ? r.edge * side * 0.4 : clamp(P.lean * 0.86 + edgeRoll * 0.55, -1.18, 1.18), 18, dt);
    P.brake = damp(P.brake, brake, 14, dt);
    P.air = damp(P.air, air ? 1 : 0, air ? 7 : 14, dt);
    P.tuck = damp(P.tuck, r.mode === 'ground' ? r.tuck : 0, 9, dt);
    const G = GRABS[r.grab]; if (G) this.G = G;
    P.grab = damp(P.grab, G ? 1 : 0, G ? 15 : 12, dt);
    const g = this.G || GRABS.indy, gk = P.grab;

    this.sLand.step(0, dt);
    const load = r.mode === 'ground' ? clamp((r.load - 1) * 0.16, -0.16, 0.22) : 0;
    const near = air ? smooth(0.38, 0.1, r.tLand) : 0; // reach for the landing
    let crouch = 0.36 + 0.42 * r.charge + 0.24 * Math.abs(P.lean) + 0.34 * P.tuck + 0.22 * P.brake + load + this.sLand.x;
    if (air) crouch = lerp(lerp(0.52, 0.18, near), 0.98, gk) + Math.min(0.3, Math.abs(r.flipV) * 0.05) + this.sLand.x;
    if (onRail) crouch = 0.5 + 0.08 * Math.sin(t * 9);
    if (crash) crouch = 0.55 + 0.35 * Math.sin(t * 13);
    P.crouch = damp(P.crouch, clamp(crouch, -0.05, 1.08), 20, dt);

    // --- board pose: roll about whichever edge is in the snow
    const hw = 0.13, roll = P.roll + g.roll * gk;
    const bq = this._bq || (this._bq = new THREE.Quaternion()), e = this._e || (this._e = new THREE.Euler(0, 0, 0, 'YXZ'));
    const sling = P.brake * -bs * 1.32 * 0; // heading swing handled on the root below
    e.set(roll, g.yaw * gk + sling, (g.pitch || 0) * gk);
    bq.setFromEuler(e);
    const lift = Math.sin(Math.abs(P.roll)) * hw * (1 - P.air), sink = r.mode === 'ground' ? 0.05 * r.powder + 0.012 : 0;
    const tuckUp = gk * 0.1;
    this.boardLocal.makeRotationFromQuaternion(bq).setPosition(0, (lift - sink) / SCALE + tuckUp, 0);

    // hockey stop: the whole rider pivots across the hill
    const slide = P.brake * 1.28 * -r.brakeSide;
    const rq = this._rq || (this._rq = new THREE.Quaternion()); rq.setFromAxisAngle(this._ax || (this._ax = v(0, 1, 0)), -slide * -1);
    this.slideAngle = slide;
    this.root.compose(pos, this._tq || (this._tq = new THREE.Quaternion()), this._sc || (this._sc = v(SCALE, SCALE, SCALE)));
    this._tq.copy(quat).multiply(rq); this.root.compose(pos, this._tq, this._sc);
    const inv = (this._iq || (this._iq = new THREE.Quaternion())).copy(this._tq).invert();
    this._pi = 0; const L = this._L, C = this._C;

    // --- torso
    const k = P.crouch, body = P.lean * lerp(1, 0.55, P.brake), toe = Math.max(0, P.lean), heel = Math.max(0, -P.lean);
    const up = L(0, Math.cos(body), Math.sin(body));
    const h = lerp(0.8, 0.37, k);
    const bc = L(0, (lift - sink) / SCALE + tuckUp + 0.09, 0);
    const pel = J.pelvis.copy(bc).addScaledVector(up, h);
    pel.x += -0.03 - 0.10 * P.tuck * 0 + 0.06 * P.tuck - 0.07 * smooth(0.3, 1, r.powder) * (1 - P.air) + (onRail ? 0 : 0);
    pel.z += -0.05 - 0.12 * k + 0.10 * toe - 0.17 * heel * (1 - 0.3 * k) - g.bend * 0.05 * gk;
    const openP = 0.34 + 0.18 * P.tuck, turnO = -P.lean * 0.55;
    P.chestYaw = damp(P.chestYaw, 0.62 + 0.25 * P.tuck + turnO + clamp(r.spinV * side * (air ? 0.13 : 0), -0.8, 0.8) - 0.5 * P.brake * bs * 0, 9, dt);
    const bend = lerp(0.24 + 0.62 * k + 0.55 * P.tuck - 0.42 * toe + 0.42 * heel, g.bend + 0.2, gk * 0.85);
    const facP = L(Math.sin(openP), 0, Math.cos(openP)), facC = L(Math.sin(P.chestYaw), 0, Math.cos(P.chestYaw));
    const sp = L(0, 1, 0).multiplyScalar(Math.cos(bend)).add(L(0.10 + 0.25 * P.tuck, 0, 0)).add(C(facC).multiplyScalar(Math.sin(bend)));
    // carve: lower body lays over, upper body stays closer to upright
    const tiltQ = (this._tilt || (this._tilt = new THREE.Quaternion())).setFromAxisAngle(L(1, 0, 0), body * 0.62); sp.applyQuaternion(tiltQ).normalize();
    const hipUp = C(up).lerp(sp, 0.45).normalize();
    J.chest.copy(pel).addScaledVector(hipUp, 0.12).addScaledVector(sp, 0.215);
    J.neck.copy(J.chest).addScaledVector(sp, 0.2);
    const pose = this.pose;
    facC.applyQuaternion(tiltQ); facP.applyQuaternion(tiltQ);
    this._frame(pose[B.pelvis], pel, hipUp, facP); const pX = C(this._x), pY = C(this._y);
    this._frame(pose[B.chest], J.chest, sp, facC); const cX = C(this._x), cY = C(this._y);

    // --- head: eyes through the turn
    const look = this._lk || (this._lk = v());
    if (air && r.landN) look.copy(r.vel).normalize().addScaledVector(this._ax, -0.12); else look.set(Math.sin(r.yaw + r.yawRate * 0.55), r.vel.y / Math.max(4, speed) - 0.06, -Math.cos(r.yaw + r.yawRate * 0.55));
    if (air && Math.abs(r.spinV) > 2) { const a = Math.sign(r.spinV) * 0.9; look.applyAxisAngle(this._ax, -a); }
    look.applyQuaternion(inv).normalize();
    const lz = Math.max(look.z, -0.25) + 0.12; look.z = lz; look.y = clamp(look.y, -0.7, 0.6); look.normalize();
    if (crash) look.set(0.4, 0, 1).normalize();
    P.look.lerp(look, 1 - Math.exp(-11 * dt)).normalize();
    const wu = this._wu || (this._wu = v()); wu.set(0, 1, 0).applyQuaternion(inv); if (air) wu.lerp(sp, 0.75);
    const headUp = C(sp).multiplyScalar(0.45).add(wu.multiplyScalar(0.55)).normalize();
    J.head.copy(J.neck).addScaledVector(headUp, 0.135).addScaledVector(P.look, 0.02);
    this._frame(pose[B.head], J.head, headUp, P.look);

    // --- legs
    for (const [s, f] of [[1, 'F'], [-1, 'B']]) {
      const hip = J['hip' + f].copy(pel).addScaledVector(pX, 0.1 * s).addScaledVector(pY, -0.05);
      const ank = J['ank' + f].set(0.26 * s, 0.13, 0).applyMatrix4(this.boardLocal);
      const pole = L(0.42 * s, 0.1, 1).applyQuaternion(tiltQ);
      this._ik(hip, ank, this.L.th, this.L.sh, pole, J['kne' + f]);
      const kd = C(J['kne' + f]).sub(C(hip).add(ank).multiplyScalar(0.5)); if (kd.lengthSq() < 1e-5) kd.copy(pole);
      this._limb(pose[B['th' + f]], hip, J['kne' + f], kd); this._limb(pose[B['sh' + f]], J['kne' + f], ank, kd);
      const bx = L(0, 1, 0).applyQuaternion(bq), bz = L(0, 0, 1).applyQuaternion(bq);
      this._frame(pose[B['ft' + f]], ank, bx, bz);
    }

    // --- arms
    J.shoF.copy(J.chest).addScaledVector(cY, 0.14).addScaledVector(cX, 0.19);
    J.shoB.copy(J.chest).addScaledVector(cY, 0.14).addScaledVector(cX, -0.19);
    const breathe = Math.sin(t * 1.7) * 0.012, flut = Math.sin(t * 6.1) * 0.012 * smooth(8, 25, speed);
    const sw = clamp(r.spinV * side, -7, 7) / 7 * P.air;
    const tF = L(0.42, -0.10 + breathe + flut, 0.10), tB = L(-0.44, -0.04 - breathe + flut, 0.02);
    tF.y += 0.10 * toe + 0.04 * P.air - 0.10 * heel; tB.y += 0.12 * heel + 0.05 * P.air - 0.22 * toe;
    tF.z += -0.24 * heel + 0.06 * toe; tB.z += 0.2 * toe - 0.05 * heel;
    tF.lerp(L(0.22, -0.2, 0.26), P.tuck); tB.lerp(L(-0.10, -0.34, 0.24), P.tuck);
    tF.lerp(L(0.30, 0.02, 0.12), P.brake * 0.7); tB.lerp(L(-0.38, 0.10, 0.02), P.brake * 0.7);
    tF.add(L(-0.12 * Math.abs(sw), 0.02, 0.22 * sw)); tB.add(L(0.12 * Math.abs(sw), 0.02, -0.18 * sw));
    if (crash) { tF.set(0.3 * Math.sin(t * 15), 0.35 * Math.cos(t * 12), 0.3); tB.set(-0.3, 0.3 * Math.sin(t * 14), 0.3 * Math.cos(t * 16)); }
    const wF = tF.add(J.shoF), wB = tB.add(J.shoB);
    // inside hand skims the snow in deep carves
    const drag = r.mode === 'ground' ? smooth(0.78, 1.02, Math.abs(P.lean)) * (1 - P.brake) : 0;
    this.handDrag = damp(this.handDrag, drag, 9, dt);
    if (this.handDrag > 0.01) { const w = P.lean > 0 ? wB : wF, zz = P.lean > 0 ? 0.62 : -0.66; w.lerp(L(P.lean > 0 ? -0.22 : 0.18, 0.05, zz), this.handDrag); }
    if (gk > 0.01) {
      const at = L(...g.at).applyMatrix4(this.boardLocal), hold = g.hand === 'F' ? wF : wB, free = g.hand === 'F' ? wB : wF, s = g.hand === 'F' ? -1 : 1, sh = g.hand === 'F' ? J.shoB : J.shoF;
      hold.lerp(at, smooth(0.1, 0.85, gk)); free.lerp(L(0.30 * s, 0.33, -0.05).add(sh), gk * 0.9);
    }
    const rc = this.reach.w * (1 - gk); if (rc > 0.01) wF.lerp(C(this.reach.p).applyMatrix4((this._ri || (this._ri = new THREE.Matrix4())).copy(this.root).invert()), rc);
    const follow = (p, vel, tgt, w) => { const n = Math.max(1, Math.ceil(dt / 0.008)), hh = dt / n; for (let i = 0; i < n; i++) { vel.addScaledVector(tgt, w * w * hh).addScaledVector(p, -w * w * hh).multiplyScalar(1 / (1 + 2 * 0.72 * w * hh)); p.addScaledVector(vel, hh); } };
    if (this.first) { this.hF.copy(wF); this.hB.copy(wB); this.hFv.set(0, 0, 0); this.hBv.set(0, 0, 0); }
    follow(this.hF, this.hFv, wF, gk > 0.4 || rc > 0.05 ? 40 : 17); follow(this.hB, this.hBv, wB, gk > 0.4 ? 40 : 15);
    for (const [s, f, tgt] of [[1, 'F', this.hF], [-1, 'B', this.hB]]) {
      const sh = J['sho' + f], ha = J['han' + f].copy(tgt), pole = L(0.25 * s, -0.75, -0.55);
      this._ik(sh, ha, this.L.ua, this.L.fa, pole, J['elb' + f]);
      const el = J['elb' + f], kd = C(el).sub(C(sh).add(ha).multiplyScalar(0.5)); if (kd.lengthSq() < 1e-5) kd.copy(pole);
      this._limb(pose[B['ua' + f]], sh, el, kd); this._limb(pose[B['fa' + f]], el, ha, kd);
      this._limb(pose[B['ha' + f]], ha, C(ha).multiplyScalar(2).sub(el), kd);
    }

    for (let i = 0; i < 15; i++) this.m.bones.value[i].multiplyMatrices(this.root, pose[i]).multiply(this.restInv[i]);
    this.boardM.multiplyMatrices(this.root, this.boardLocal);
    for (const o of [this.board, this.boardLine]) { o.matrix.copy(this.boardM); o.matrixWorld.copy(this.boardM); o.matrixWorldNeedsUpdate = false; }
    this.m.bu.uFlex.value = this.sFlex.step(r.mode === 'ground' ? clamp(Math.abs(P.lean) * 0.12 + r.charge * 0.05 + load * 0.2, 0, 0.2) : air ? -0.03 : 0, dt);
    this.centre.copy(J.pelvis).applyMatrix4(this.root);
    this.handPos.copy(P.lean > 0 ? J.hanB : J.hanF).applyMatrix4(this.root);
    this._scarf(dt, r, wind);
    this.first = false;
    this.m.uFade.value = r.ghost > 0 && r.mode === 'ground' ? (Math.sin(t * 26) > 0 ? 0.9 : 0) : 0;
  }

  _scarf(dt, r, wind) {
    const n = this.sn, p = this.sp, q = this.sq, seg = 0.072 * SCALE;
    const a = this._sa || (this._sa = v()); a.set(-0.02, 0.0, -0.10).applyMatrix4(this._sm || (this._sm = new THREE.Matrix4()));
    this._sm.multiplyMatrices(this.root, this.pose[B.chest]); a.set(-0.05, 0.235, -0.12).applyMatrix4(this._sm);
    if (this.first) for (let i = 0; i < n; i++) { p[i].copy(a).add(v(0, -i * seg, i * 0.01)); q[i].copy(p[i]); }
    if (this.first) this._lastA = null; // teleported: nothing to carry
    const steps = Math.max(1, Math.ceil(dt / 0.009)), h = dt / steps, d = this._L(0, 0, 0), C = this._C;
    // move with the body, then let relative wind take it
    const carry = this._lastA ? C(a).sub(this._lastA) : this._L(0, 0, 0); this._lastA = (this._la || (this._la = v())).copy(a);
    const rel = C(r.vel).multiplyScalar(-1).add(wind), sp = rel.length();
    for (let i = 0; i < n; i++) { p[i].addScaledVector(carry, 1); q[i].addScaledVector(carry, 1); }
    for (let s = 0; s < steps; s++) {
      const tt = this.t + s * h;
      for (let i = 1; i < n; i++) {
        d.subVectors(p[i], q[i]).multiplyScalar(0.955); q[i].copy(p[i]);
        const f = i / n, w = Math.sin(tt * 17 - i * 0.95) * 0.34 + Math.sin(tt * 11.3 - i * 0.6) * 0.22;
        p[i].add(d); p[i].addScaledVector(rel, 1.55 * h * h * (1 + f)); p[i].y += (-5 + w * sp * 1.7) * h * h; p[i].x += Math.cos(tt * 13 - i * 0.8) * sp * 0.75 * h * h;
      }
      for (let k = 0; k < 3; k++) { p[0].copy(a); for (let i = 1; i < n; i++) { d.subVectors(p[i], p[i - 1]); const L = d.length() || 1e-4; const c = (L - seg) / L; if (i === 1) p[i].addScaledVector(d, -c); else { p[i].addScaledVector(d, -c * 0.6); p[i - 1].addScaledVector(d, c * 0.4); } } }
    }
    const at = this.scarf.geometry.attributes.position, up = this._L(0, 1, 0), w = this._L(0, 0, 0);
    for (let i = 0; i < n; i++) {
      d.subVectors(p[Math.min(n - 1, i + 1)], p[Math.max(0, i - 1)]).normalize();
      w.copy(up).addScaledVector(d, -up.dot(d)); if (w.lengthSq() < 1e-4) w.set(1, 0, 0); w.normalize().multiplyScalar(lerp(0.045, 0.068, i / n) * SCALE);
      at.setXYZ(i * 2, p[i].x - w.x, p[i].y - w.y, p[i].z - w.z); at.setXYZ(i * 2 + 1, p[i].x + w.x, p[i].y + w.y, p[i].z + w.z);
    }
    at.needsUpdate = true;
  }
}
