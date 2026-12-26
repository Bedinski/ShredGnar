import * as THREE from 'three';

// Thousands of trees and rocks in a handful of draw calls. Every instance lives
// once in a float texture; each frame we decide per 32 m tile whether it is in
// view and how much detail it needs, and hand the GPU a short list of ids.
const TILE = 32, TEX = 512;
const NEAR = 175, MID = 420, FAR = 1500; // metres from the camera: outlined, plain, bare minimum

/** Vertex shader half: instance transform from the texture. Defines iPos(), iDir() and iVar. */
export const INST_GLSL = /* glsl */ `
attribute float aId; uniform highp sampler2D uInst; vec4 iA, iB;
void iLoad(){ int i=int(aId+.5); ivec2 t=ivec2((i&${TEX / 2 - 1})*2,i/${TEX / 2}); iA=texelFetch(uInst,t,0); iB=texelFetch(uInst,t+ivec2(1,0),0); }
vec3 iDir(vec3 v){ v*=vec3(iB.x,iA.w,iB.x); return vec3(iB.y*v.x+iB.z*v.z,v.y,iB.y*v.z-iB.z*v.x); }
vec3 iPos(vec3 v){ return iA.xyz+iDir(v); }`;

class Batch {
  constructor(geo, mat, cap, order) {
    const g = (this.geo = new THREE.InstancedBufferGeometry());
    for (const k in geo.attributes) g.setAttribute(k, geo.attributes[k]);
    g.setIndex(geo.index);
    this.ids = new Uint16Array(cap);
    this.attr = new THREE.InstancedBufferAttribute(this.ids, 1).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('aId', this.attr);
    g.instanceCount = 0;
    this.n = 0;
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.frustumCulled = false; this.mesh.matrixAutoUpdate = false; this.mesh.renderOrder = order;
  }
  add(from, n) { n = Math.min(n, this.ids.length - this.n); for (let i = 0; i < n; i++) this.ids[this.n + i] = from + i; this.n += n; }
  flush() {
    this.geo.instanceCount = this.n; this.mesh.visible = this.n > 0; if (!this.n) return;
    this.attr.clearUpdateRanges(); this.attr.addUpdateRange(0, this.n); this.attr.needsUpdate = true;
  }
}

export class Scatter {
  /** kinds: [{ hi, mid, far, mat, line, depth }]; mid and far fall back to the level above */
  constructor(kinds) {
    this.group = new THREE.Group(); this.shadow = new THREE.Group(); this.uInst = { value: null };
    this.kinds = kinds.map((k) => {
      const lods = [k.hi, k.mid, k.far].filter(Boolean).map((g, i) => new Batch(g, k.mat, 8192, 1));
      const cast = new Batch(k.hi, k.depth, 2048, 0);
      for (const b of lods) this.group.add(b.mesh);
      if (k.line) { const m = new THREE.Mesh(lods[0].geo, k.line); m.frustumCulled = false; m.matrixAutoUpdate = false; m.renderOrder = 1; this.group.add(m); lods[0].line = m; }
      this.shadow.add(cast.mesh);
      return { lods, cast };
    });
    this.tiles = []; this.ball = new Float64Array(0); this.pv = new Float64Array(24); this.ps = new Float64Array(24);
    this._s = new THREE.Sphere();
  }

  /** lists[kind] = [[x, y, s, height, turn, girth, tint], ...] */
  build(lists) {
    const by = new Map(), total = lists.reduce((a, l) => a + l.length, 0), rows = Math.max(1, Math.ceil(total / (TEX / 2))), D = new Float32Array(TEX * rows * 4);
    lists.forEach((l, k) => { for (const t of l) { const i = Math.floor(t[0] / TILE), j = Math.floor(t[2] / TILE), key = (j + 512) * 1024 + i + 512; let q = by.get(key); if (!q) by.set(key, (q = { i, j, lists: lists.map(() => []), y0: 1e9, y1: -1e9 })); q.lists[k].push(t); q.y0 = Math.min(q.y0, t[1]); q.y1 = Math.max(q.y1, t[1] + t[3]); } });
    let id = 0; this.tiles = [];
    for (const q of [...by.values()].sort((a, b) => a.j - b.j || a.i - b.i)) {
      const t = { x: (q.i + 0.5) * TILE, y: (q.y0 + q.y1) / 2, z: -(q.j + 0.5) * TILE, r: Math.hypot(TILE * 0.71 + 2, (q.y1 - q.y0) / 2 + 1), from: [], n: [], lod: -2, cast: false };
      q.lists.forEach((l, k) => { t.from[k] = id; t.n[k] = l.length; for (const [x, y, s, h, a, w, v] of l) { D.set([x, y, -s, h, h * w, Math.cos(a), Math.sin(a), v], id++ * 8); } });
      this.tiles.push(t);
    }
    this.ball = new Float64Array(this.tiles.length * 4); this.tiles.forEach((t, i) => this.ball.set([t.x, t.y, t.z, t.r], i * 4));
    this.uInst.value?.dispose();
    const tx = (this.uInst.value = new THREE.DataTexture(D, TEX, rows, THREE.RGBAFormat, THREE.FloatType)); tx.needsUpdate = true;
    this.stale = true;
  }

  /** view, sun: frusta of the camera and of the shadow map. Only touches the GPU when a tile changes state. */
  update(eye, view, sun) {
    let ch = this.stale, cs = this.stale; this.stale = false;
    const B = this.ball, V = planes(view, this.pv), S = planes(sun, this.ps), T = this.tiles, ex = eye.x, ey = eye.y, ez = eye.z;
    for (let i = 0, k = 0; i < T.length; i++, k += 4) {
      const dx = B[k] - ex, dy = B[k + 1] - ey, dz = B[k + 2] - ez, d2 = dx * dx + dy * dy + dz * dz, t = T[i];
      const lod = d2 > FAR * FAR || !touches(V, B, k) ? -1 : d2 < NEAR * NEAR ? 0 : d2 < MID * MID ? 1 : 2, cast = d2 < 25600 && touches(S, B, k);
      if (lod !== t.lod) { t.lod = lod; ch = true; } if (cast !== t.cast) { t.cast = cast; cs = true; }
    }
    if (ch) for (let i = 0; i < this.kinds.length; i++) {
      const L = this.kinds[i].lods; for (const b of L) b.n = 0;
      for (const t of T) if (t.lod >= 0 && t.n[i]) L[Math.min(t.lod, L.length - 1)].add(t.from[i], t.n[i]);
      for (const b of L) { b.flush(); if (b.line) b.line.visible = b.n > 0; }
    }
    if (cs) for (let i = 0; i < this.kinds.length; i++) { const b = this.kinds[i].cast; b.n = 0; for (const t of T) if (t.cast && t.n[i]) b.add(t.from[i], t.n[i]); b.flush(); }
  }
}

// a frustum as 24 plain numbers, and a sphere (x, y, z, r at B[k]) against it: no objects, so nothing for the collector
function planes(f, out) { for (let i = 0; i < 6; i++) { const p = f.planes[i], n = p.normal; out[i * 4] = n.x; out[i * 4 + 1] = n.y; out[i * 4 + 2] = n.z; out[i * 4 + 3] = p.constant; } return out; }
function touches(P, B, k) { for (let i = 0; i < 24; i += 4) if (P[i] * B[k] + P[i + 1] * B[k + 1] + P[i + 2] * B[k + 2] + P[i + 3] < -B[k + 3]) return false; return true; }
