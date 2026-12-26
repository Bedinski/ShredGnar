import * as THREE from 'three';

/** Tiny mesh builder: primitives with per-vertex colour, snow weight and glow. */
export class Builder {
  constructor() { this.P = []; this.N = []; this.C = []; this.S = []; this.I = []; this.m = new THREE.Matrix4(); this.nm = new THREE.Matrix3(); this.col = new THREE.Color(1, 1, 1); this.snow = 0; this.glow = 0; }
  at(x = 0, y = 0, z = 0, ry = 0, rx = 0, rz = 0, s = 1) {
    this.m.compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ')), new THREE.Vector3(s, s, s));
    this.nm.getNormalMatrix(this.m); return this;
  }
  mat(m) { this.m.copy(m); this.nm.getNormalMatrix(m); return this; }
  paint(c, snow = 0, glow = 0) { this.col.set(c); this.snow = snow; this.glow = glow; return this; }
  add(g, flat = false) {
    if (flat && g.index) g = g.toNonIndexed();
    if (flat) g.computeVertexNormals();
    const p = g.attributes.position, n = g.attributes.normal, o = this.P.length / 3, v = new THREE.Vector3();
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i).applyMatrix4(this.m); this.P.push(v.x, v.y, v.z);
      v.fromBufferAttribute(n, i).applyMatrix3(this.nm).normalize(); this.N.push(v.x, v.y, v.z);
      this.C.push(this.col.r, this.col.g, this.col.b); this.S.push(this.snow, this.glow);
    }
    if (g.index) for (const k of g.index.array) this.I.push(k + o); else for (let i = 0; i < p.count; i++) this.I.push(o + i);
    return this;
  }
  box(w, h, d, x = 0, y = 0, z = 0) { const g = new THREE.BoxGeometry(w, h, d); g.translate(x, y, z); return this.add(g); }
  cyl(r0, r1, h, seg = 8, x = 0, y = 0, z = 0) { const g = new THREE.CylinderGeometry(r1, r0, h, seg, 1); g.translate(x, y + h / 2, z); return this.add(g); }
  ball(r, x = 0, y = 0, z = 0, d = 1) { const g = new THREE.IcosahedronGeometry(r, d); g.translate(x, y, z); return this.add(g); }
  /** cylinder between two points */
  bar(a, b, r, seg = 6, open = false) {
    const A = new THREE.Vector3(...a), D = new THREE.Vector3(...b).sub(A), L = D.length(), g = new THREE.CylinderGeometry(r, r, L, seg, 1, open);
    g.translate(0, L / 2, 0); g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), D.normalize())); g.translate(A.x, A.y, A.z);
    return this.add(g);
  }
  quad(a, b, c, d) {
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([...a, ...b, ...c, ...d], 3)); g.setIndex([0, 1, 2, 0, 2, 3]); g.computeVertexNormals(); return this.add(g);
  }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(this.N, 3));
    g.setAttribute('aCol', new THREE.Float32BufferAttribute(this.C, 3)); g.setAttribute('aSnow', new THREE.Float32BufferAttribute(this.S, 2)); g.setIndex(this.I);
    return g;
  }
}

/** Stylised conifer, unit height. aSnow.x = 1 near the trunk → 0 at the needle tips. `bare`: plain cones, for the far side of the valley. */
export function pineGeometry(layers, spikes, rnd, bare) {
  const P = [], N = [], C = [], S = [], I = [];
  const put = (x, y, z, nx, ny, nz, c, s, g = 0) => { const l = Math.hypot(nx, ny, nz); P.push(x, y, z); N.push(nx / l, ny / l, nz / l); C.push(c, c, c); S.push(s, g); return P.length / 3 - 1; };
  // trunk
  const ts = bare ? 3 : 6, t0 = P.length / 3;
  for (let i = 0; i <= ts; i++) { const a = (i / ts) * 6.2832, c = Math.cos(a), s = Math.sin(a); put(c * 0.026, -0.08, s * 0.026, c, 0, s, -1, 0); put(c * 0.018, 0.4, s * 0.018, c, 0, s, -1, 0); }
  for (let i = 0; i < ts; i++) { const a = t0 + i * 2; I.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  for (let l = 0; l < layers; l++) {
    const f = l / (layers - 1), yb = 0.13 + 0.70 * Math.pow(f, 0.94), hgt = 0.30 * (1 - f * 0.42), R = 0.215 * Math.pow(1 - f, 0.82) + 0.036;
    const n = spikes * 2, tw = rnd() * 6.28, ox = (rnd() - 0.5) * 0.012, oz = (rnd() - 0.5) * 0.012, shade = 0.78 + f * 0.3;
    const top = put(ox, yb + hgt, oz, 0, 1, 0, shade, 1);
    if (bare) { const m = P.length / 3; for (let i = 0; i <= spikes; i++) { const a = tw + ((i % spikes) / spikes) * 6.2832, c = Math.cos(a), s = Math.sin(a); put(ox + c * R * 0.92, yb, oz + s * R * 0.92, c, 0.5, s, shade * 0.95, 0.12); } for (let i = 0; i < spikes; i++) I.push(top, m + i + 1, m + i); continue; }
    const mid = P.length / 3;
    for (let i = 0; i <= n; i++) { const a = tw + ((i % n) / n) * 6.2832, c = Math.cos(a), s = Math.sin(a), r = R * 0.5; put(ox + c * r, yb + hgt * 0.36, oz + s * r, c, 0.75, s, shade, 0.62); }
    const rim = P.length / 3, jag = Array.from({ length: n }, (_, i) => (i & 1 ? 0.66 : 0.92 + rnd() * 0.2)), dr = Array.from({ length: n }, (_, i) => (i & 1 ? 0.012 : -0.016 - rnd() * 0.02));
    for (let i = 0; i <= n; i++) { const k = i % n, a = tw + (k / n) * 6.2832, c = Math.cos(a), s = Math.sin(a), r = R * jag[k]; put(ox + c * r, yb + dr[k], oz + s * r, c, 0.42, s, shade * 0.94, k & 1 ? 0.24 : 0.0); }
    const un = P.length / 3;
    for (let i = 0; i <= n; i++) { const k = i % n, a = tw + (k / n) * 6.2832, c = Math.cos(a), s = Math.sin(a), r = R * jag[k]; put(ox + c * r, yb + dr[k], oz + s * r, c * 0.4, -1, s * 0.4, shade * 0.5, -1); }
    const hub = put(ox, yb + hgt * 0.3, oz, 0, -1, 0, shade * 0.36, -1);
    for (let i = 0; i < n; i++) { I.push(top, mid + i + 1, mid + i); I.push(mid + i, mid + i + 1, rim + i, mid + i + 1, rim + i + 1, rim + i); I.push(hub, un + i, un + i + 1); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
  g.setAttribute('aCol', new THREE.Float32BufferAttribute(C, 3)); g.setAttribute('aSnow', new THREE.Float32BufferAttribute(S, 2)); g.setIndex(I);
  return g;
}

export function birchGeometry(rnd, hi, bare) {
  const b = new Builder(), segs = hi ? 11 : bare ? 2 : 4;
  let x = 0, z = 0, y = -0.05; const pts = [];
  for (let i = 0; i <= segs; i++) { pts.push([x, y, z]); y += 1.02 / segs; x += (rnd() - 0.5) * 0.035; z += (rnd() - 0.5) * 0.035; }
  for (let i = 0; i < segs; i++) { const r = 0.017 * (1 - (i / segs) * 0.8); b.paint(i % 3 === 1 && hi ? 0x4a4458 : 0xe9e2ea).at().bar(pts[i], pts[i + 1], r, hi ? 6 : bare ? 3 : 4, bare); }
  for (let i = 0; i < (hi ? 15 : 6); i++) {
    const f = 0.34 + 0.6 * (i / 15) * (hi ? 1 : 2.5), a = i * 2.4, L = 0.2 * (1.15 - f) + 0.05, k = Math.min(segs, Math.floor(f * segs)), p = pts[k];
    const e = [p[0] + Math.cos(a) * L, p[1] + L * 0.85, p[2] + Math.sin(a) * L];
    b.paint(0x57506a).at().bar(p, e, 0.0045, 3, bare);
    b.paint(0xffffff, 1).at(); const g = bare ? new THREE.OctahedronGeometry(L * 0.3, 0) : new THREE.IcosahedronGeometry(L * 0.27, 0); g.scale(1.25, 0.5, 1.25); g.translate(e[0], e[1], e[2]); b.add(g);
  }
  return b.build();
}

export function rockGeometry(rnd) {
  const g = new THREE.IcosahedronGeometry(1, 1), p = g.attributes.position, seen = new Map();
  for (let i = 0; i < p.count; i++) {
    const k = [p.getX(i), p.getY(i), p.getZ(i)].map((v) => v.toFixed(3)).join();
    if (!seen.has(k)) seen.set(k, 0.72 + rnd() * 0.5);
    const s = seen.get(k); p.setXYZ(i, p.getX(i) * s * 1.15, p.getY(i) * s * 0.8, p.getZ(i) * s);
  }
  return new Builder().paint(0xffffff, 1).add(g, true).build();
}
