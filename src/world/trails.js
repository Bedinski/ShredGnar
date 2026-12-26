import * as THREE from 'three';
import { U, NOISE_GLSL } from '../core/shaderlib.js';

// A scrolling (toroidal) deformation map centred on the rider.
//   R trench depth (m)   G berm height (m)   B loose crumbs 0..1   A scraped/polished 0..1
// The board writes ribbons into it; the snow mesh displaces and re-lights from it.
const MAXQ = 160;
const TILE = 4.8, TN = 64; // snow mesh leaf size, and how many of them the marks wrap over

export class Trails {
  constructor(renderer, res = 2048, size = 80) {
    this.renderer = renderer;
    this.size = size;
    this.rt = new THREE.WebGLRenderTarget(res, res, {
      type: THREE.HalfFloatType, format: THREE.RGBAFormat, depthBuffer: false,
      minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
      wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping,
    });
    // a tiny copy of the map that only says "tracks near here", so untouched snow skips the track shading
    this.seen = new THREE.WebGLRenderTarget(128, 128, { type: THREE.UnsignedByteType, format: THREE.RedFormat, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping });
    this.marks = new Int32Array(TN * TN).fill(-1);
    this.res = res;
    this.step = (size / res) * 32;
    this.cx = this.cs = 1e9;
    const geo = (this.geo = new THREE.InstancedBufferGeometry());
    const V = MAXQ * 4;
    this.pos = new Float32Array(V * 3); // x, s, across (m)
    this.pA = new Float32Array(V * 4); // half width, depth, berm, along
    this.pB = new Float32Array(V * 4); // outer side, crumbs, tilt, kind
    const dyn = (a, n) => new THREE.BufferAttribute(a, n).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', dyn(this.pos, 3));
    geo.setAttribute('aA', dyn(this.pA, 4));
    geo.setAttribute('aB', dyn(this.pB, 4));
    const idx = [];
    for (let i = 0; i < MAXQ; i++) idx.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4 + 2, i * 4 + 1, i * 4 + 3);
    geo.setIndex(idx);
    geo.instanceCount = 4;
    this.n = 0;
    this.uT0 = { value: new THREE.Vector2() };
    this.mat = new THREE.ShaderMaterial({
      uniforms: { uDeformC: U.uDeformC, uT0: this.uT0 },
      vertexShader: `uniform vec3 uDeformC; uniform vec2 uT0; attribute vec4 aA, aB; varying vec4 vA, vB; varying vec3 vP;
        void main(){ vA=aA; vB=aB; vP=position; vec2 o=uT0+vec2(float(gl_InstanceID&1),float(gl_InstanceID>>1));
          gl_Position=vec4((position.xy/uDeformC.z-o)*2.-1.,0.,1.); }`,
      fragmentShader: `${NOISE_GLSL} varying vec4 vA, vB; varying vec3 vP;
        void main(){
          vec2 q=mod(vP.xy,512.); float n1=gnoise(q*7.)*.5+.5, n2=gnoise(q*19.)*.5+.5, n3=gnoise(q*2.3)*.5+.5;
          if(vB.w>2.5){ gl_FragColor=vec4(0.); return; }
          float hw=vA.x, dep=vA.y, brm=vA.z, along=vA.w, a=vP.z;
          if(vB.w>.5){ // splat: along carries the 2nd local axis
            float r=length(vec2(a,along))/hw; float rr=r+ (n1-.5)*.22;
            float d=dep*(1.-smoothstep(.45,.95,rr)); float b=brm*exp(-((rr-1.05)*(rr-1.05)*25.))*(.45+n1*.9);
            gl_FragColor=vec4(d,b,vB.y*(1.-smoothstep(1.,2.4,rr))*smoothstep(.35,.75,n2+.25*n3),0.); return; }
          float side=sign(vB.x+1e-4), as=a*side; float aa=abs(a);
          float core=1.-smoothstep(hw*.72,hw*1.08+.015,aa);
          float tilt=1.-.62*vB.z*sat01((a/hw)*side*.5+.5);
          float grain=mix(1.,.72+.5*gnoise(vec2(a*26.,along*1.1)),.5);
          float d=dep*core*tilt*grain;
          float e=(aa-hw-.055)/.075; float lump=.35+.95*n1*(.6+.8*n2);
          float b=brm*exp(-e*e)*(as>0.?1.:.32)*lump;
          float fall=as-hw; // loose snow thrown to the outside of the turn
          float cr=fall>0.? exp(-fall*1.35)*vB.y*smoothstep(.40,.72,n1*.55+n3*.5+.1) : 0.;
          b+=cr*.035*n2;
          gl_FragColor=vec4(d,b,max(cr,core*.10*vB.y),core*sat01(1.-vB.y));
        }`.replaceAll('sat01(', 'clamp01(').replace('varying vec4 vA', 'float clamp01(float x){return clamp(x,0.,1.);} varying vec4 vA'),
      depthTest: false, depthWrite: false, side: THREE.DoubleSide, transparent: true,
      blending: THREE.CustomBlending, blendEquation: THREE.MaxEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
    });
    this.seenMat = this.mat.clone();
    this.seenMat.uniforms = this.mat.uniforms;
    this.seenMat.fragmentShader = 'varying vec4 vA, vB; varying vec3 vP; void main(){ gl_FragColor=vec4(vB.w>2.5?0.:1.); }';
    this.seenClear = this.seenMat.clone();
    this.seenClear.uniforms = this.mat.uniforms;
    this.seenClear.blending = THREE.NoBlending;
    this.clearMat = this.mat.clone();
    this.clearMat.uniforms = this.mat.uniforms;
    this.clearMat.blending = THREE.NoBlending;
    this.mesh = new THREE.Mesh(geo, this.mat);
    this.mesh.frustumCulled = false;
    this.scene = new THREE.Scene();
    this.scene.add(this.mesh);
    this.cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.prev = null;
    U.uDeform.value = this.rt.texture;
    U.uTracked.value = this.seen.texture;
    U.uDeformC.value.set(0, 0, size);
    U.uDeformRes.value = res;
  }

  reset() {
    this.cx = this.cs = 1e9;
    this.prev = null;
    this.n = 0;
    this.marks.fill(-1);
  }

  /** Remember which snow-mesh tiles hold tracks, so only those get the dense grid. */
  _mark(x, s, r) {
    for (let j = Math.floor((s - r) / TILE); j <= Math.floor((s + r) / TILE); j++) for (let i = Math.floor((x - r) / TILE); i <= Math.floor((x + r) / TILE); i++) this.marks[(j & (TN - 1)) * TN + (i & (TN - 1))] = (j + 2048) * 4096 + i + 2048;
  }
  /** Any tracks in the n x n tiles from (i, j)? */
  tracked(i, j, n) {
    for (let b = j; b < j + n; b++) for (let a = i; a < i + n; a++) if (this.marks[(b & (TN - 1)) * TN + (a & (TN - 1))] === (b + 2048) * 4096 + a + 2048) return true;
    return false;
  }

  _quad(c, A, B) {
    if (this.n >= MAXQ) return;
    const v = this.n++ * 4;
    this.pos.set(c, v * 3);
    this.pA.set(A, v * 4);
    for (let i = 0; i < 4; i++) this.pB.set(B, (v + i) * 4);
  }

  /** Break the ribbon (airborne, rail...). Each thing that leaves tracks keeps its own `slot` with the last point in it. */
  lift(slot = this) { slot.prev = null; }

  /** Extend the ribbon to (x,s). (rx,rs) is the unit vector to the right of travel. */
  draw(x, s, rx, rs, o, slot = this) {
    const p = slot.prev;
    const cur = { x, s, rx, rs, hw: o.hw, depth: o.depth, berm: o.berm, along: p ? p.along : 0 };
    if (p) {
      const d = Math.hypot(x - p.x, s - p.s);
      if (d < 0.035) return;
      if (d < 3) {
        cur.along = p.along + d;
        const eL = o.side < 0 ? 2.6 : 1.3, eR = o.side < 0 ? 1.3 : 2.6;
        this._mark(x, s, 1.2);
        const L0 = p.hw + eL, R0 = p.hw + eR, L1 = o.hw + eL, R1 = o.hw + eR;
        this._quad(
          [p.x - p.rx * L0, p.s - p.rs * L0, -L0, p.x + p.rx * R0, p.s + p.rs * R0, R0,
            x - rx * L1, s - rs * L1, -L1, x + rx * R1, s + rs * R1, R1],
          [p.hw, p.depth, p.berm, p.along, p.hw, p.depth, p.berm, p.along, o.hw, o.depth, o.berm, cur.along, o.hw, o.depth, o.berm, cur.along],
          [o.side, o.crumbs, o.tilt, 0]);
      }
    }
    slot.prev = cur;
  }

  splat(x, s, r, depth, berm, crumbs) {
    const e = r * 2.5;
    this._mark(x, s, e);
    this._quad([x - e, s - e, -e, x + e, s - e, e, x - e, s + e, -e, x + e, s + e, e],
      [r, depth, berm, -e, r, depth, berm, -e, r, depth, berm, e, r, depth, berm, e], [1, crumbs, 0, 1]);
  }

  _clearRect(x0, s0, x1, s1) {
    this._quad([x0, s0, 0, x1, s0, 0, x0, s1, 0, x1, s1, 0], new Array(16).fill(0), [0, 0, 0, 3]);
  }

  _flush(mat) {
    if (!this.n) return;
    const g = this.geo;
    for (const k of ['position', 'aA', 'aB']) {
      const a = g.attributes[k];
      a.clearUpdateRanges();
      a.addUpdateRange(0, this.n * 4 * a.itemSize);
      a.needsUpdate = true;
    }
    g.setDrawRange(0, this.n * 6);
    this.mesh.material = mat;
    const r = this.renderer, auto = r.autoClear;
    r.autoClear = false;
    r.setRenderTarget(this.rt);
    r.render(this.scene, this.cam);
    this.mesh.material = mat === this.clearMat ? this.seenClear : this.seenMat;
    r.setRenderTarget(this.seen);
    r.render(this.scene, this.cam);
    r.autoClear = auto;
    this.n = 0;
  }

  /** Scroll the window to follow (x,s), wipe what scrolled in, then draw queued stamps. */
  update(x, s) {
    const q = this.step, h = this.size / 2;
    const nx = Math.round(x / q) * q, ns = Math.round(s / q) * q;
    if (nx !== this.cx || ns !== this.cs) {
      const stash = this.n, keep = [this.pos.slice(0, stash * 12), this.pA.slice(0, stash * 16), this.pB.slice(0, stash * 16)];
      this.n = 0;
      const ox = this.cx, os = this.cs;
      this.cx = nx; this.cs = ns;
      this.uT0.value.set(Math.floor((nx - h) / this.size), Math.floor((ns - h) / this.size));
      U.uDeformC.value.set(nx, ns, this.size);
      if (Math.abs(nx - ox) >= this.size || Math.abs(ns - os) >= this.size) this._clearRect(nx - h, ns - h, nx + h, ns + h);
      else {
        if (nx > ox) this._clearRect(ox + h, ns - h, nx + h, ns + h);
        else if (nx < ox) this._clearRect(nx - h, ns - h, ox - h, ns + h);
        if (ns > os) this._clearRect(nx - h, os + h, nx + h, ns + h);
        else if (ns < os) this._clearRect(nx - h, ns - h, nx + h, os - h);
      }
      this._flush(this.clearMat);
      this.pos.set(keep[0]); this.pA.set(keep[1]); this.pB.set(keep[2]);
      this.n = stash;
    }
    this._flush(this.mat);
  }
}
