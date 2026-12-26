import * as THREE from 'three';
import { U, COMMON_GLSL } from '../core/shaderlib.js';
import { clamp, lerp, smooth } from '../core/math.js';

// Snow in the air. Everything is closed-form in the vertex shader (drag +
// gravity + wind), so the CPU only writes a particle once, when it is thrown.
//  - curtain: a continuous sheet peeled off the working edge
//  - puffs:   billowing cel-shaded powder that erodes as it ages
//  - crumbs:  hard little chunks that arc, land and settle
//  - glitter: diamond dust that hangs in the sun
const MOTION = /* glsl */ `
uniform vec3 uWind;
vec3 fly(vec3 p, vec3 v, float t, float k, float g){
  float e=(1.-exp(-k*t))/k; vec3 w=uWind-vec3(0.,g/k,0.);
  return p+w*t+(v-w)*e; }
vec3 flyV(vec3 v, float t, float k, float g){ vec3 w=uWind-vec3(0.,g/k,0.); return w+(v-w)*exp(-k*t); }
`;
const SNOW_LIGHT = /* glsl */ `
vec3 airSnow(float lit, float thin, vec3 wp, vec3 V, float vis){
  float back=pow(sat(dot(-V,uSunDir)*.5+.5),4.);
  vec3 sh=mix(uAmb*1.02,uAmb*.72+uSnowSun*.31,vis); vec3 li=uAmb*.24+uSnowSun*1.04;
  vec3 c=mix(sh,li,lit*vis);
  c+=uSunCol*vis*back*(.04+thin*.55);
  c+=lampLight(wp,vec3(0.,1.,0.),1.)*(.8+thin*.5);
  return c; }
`;

// Thin out anything that drifts between the lens and the rider.
const CLEAR = /* glsl */ `
uniform vec3 uRiderP;
float clearView(vec3 w){ vec3 d=uRiderP-cameraPosition; float L=length(d); d/=L; vec3 q=w-cameraPosition; float a=dot(q,d); float r=length(q-d*a)*L/max(a,.5);
  return mix(1.,mix(.10,1.,smoothstep(.45,1.5,r)),(1.-smoothstep(L-.3,L+.5,a))); }
`;

const BLOCK = 256, BLOCKS = 56, CAP = BLOCK * BLOCKS, COLS = 220, ROWS = 14;

export class Spray {
  constructor(scale = 1) {
    this.group = new THREE.Group();
    this.uWind = { value: new THREE.Vector3() };
    this.uRiderP = { value: new THREE.Vector3(0, -1e4, 0) };
    this.scale = scale;
    this.t = 0;
    this._initParticles();
    this._initCurtain();
    this.acc = { puff: 0, crumb: 0, glit: 0, mist: 0 };
    this.colDist = 0; this.lastT = -9;
    this.lastCol = null;
  }

  _initParticles() {
    const g = (this.pGeo = new THREE.InstancedBufferGeometry());
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    const mk = () => new THREE.InstancedBufferAttribute(new Float32Array(CAP * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.aP = mk(); this.aV = mk(); this.aM = mk();
    this.aP.array.fill(-1e4);
    g.setAttribute('aP', this.aP); g.setAttribute('aV', this.aV); g.setAttribute('aM', this.aM);
    g.instanceCount = 0;
    this.block = 0; this.fill = 0; this.sent = 0; // where the next particle goes, and how much of this block the GPU has
    this.ends = new Float32Array(BLOCKS).fill(-1); // when the last particle in each block dies
    this.pMat = new THREE.ShaderMaterial({
      uniforms: { ...U, uWind: this.uWind, uRiderP: this.uRiderP },
      vertexShader: `${COMMON_GLSL} ${MOTION} attribute vec4 aP, aV, aM; varying vec2 vUv; varying vec4 vI; varying vec3 vW; varying vec2 vG; varying vec3 vC0,vC1,vC2;
        // light and fog are the same all over a particle, so they are worked out here, once, as
        // colour = vC0 + lit*vC1 + thin*vC2; the pixel shader only sculpts the puff
        // Sun comes from the baked shade only: reading the shadow map in a vertex shader loses the whole
        // GL context under ANGLE/D3D11 (seen on NVIDIA and AMD), so never call sunVis or sunMap from here.
        void shade(vec3 p, int ty){ vec3 V=normalize(cameraPosition-p); vec3 b=bakedShade(vec2(p.x,-p.z)); float vis=smoothstep(.15,.85,b.x)*softBand(b.y,.5,.22); vec3 lamp=lampLight(p,vec3(0.,1.,0.),1.);
          if(ty==2){ vC0=(uSunCol*3.4+lamp*3.)*(vis*.9+.1); vC1=vC2=vec3(0.); return; }
          float back=pow(sat(dot(-V,uSunDir)*.5+.5),4.); vec3 sh=mix(uAmb*1.02,uAmb*.72+uSnowSun*.31,vis), li=uAmb*.24+uSnowSun*1.04, sun=uSunCol*vis*back;
          vec3 fog=applyFog(vec3(0.),p), k=applyFog(vec3(1.),p)-fog; vC0=(sh+sun*.04+lamp*.8)*k+fog; vC1=(li-sh)*vis*k; vC2=(sun*.55+lamp*.5)*k; }
        void main(){ float age=uTime-aP.w, life=aV.w; float t=age/life; int ty=int(aM.z+.5);
          if(t<0.||t>=1.){ gl_Position=vec4(2.,2.,2.,0.); return; }
          float k= ty==0?2.5: ty==1?.55: ty==2?1.7:3.2; float gr= ty==0?3.1: ty==1?9.8: ty==2?1.0:.7;
          vec3 p=fly(aP.xyz,aV.xyz,age,k,gr); 
          if(ty==2) p+=vec3(sin(age*2.1+aM.y*40.),cos(age*1.7+aM.y*70.)*.5,sin(age*1.9+aM.y*90.))*.22*t;
          float gh=groundH(vec2(p.x,-p.z)); float ab=p.y-gh; float land=1.;
          if(ty==1&&ab<.01){ p.y=gh+.012; land=.75*(1.-smoothstep(.75,1.,t)); }
          if((ty==0||ty==3)&&ab<.05) p.y=gh+.05;
          float s=aM.x; if(ty==0) s*=.32+1.15*pow(t,.55); else if(ty==3) s*=.6+1.1*sqrt(t); else if(ty==1) s*=(1.-t*.4)*land; else s*=smoothstep(1.5,6.,distance(p,cameraPosition));
          
          vec3 R=vec3(viewMatrix[0][0],viewMatrix[1][0],viewMatrix[2][0]), Up=vec3(viewMatrix[0][1],viewMatrix[1][1],viewMatrix[2][1]);
          vec2 q=position.xy; vUv=q;
          vec3 vel=flyV(aV.xyz,age,k,gr); vec2 vs=vec2(dot(vel,R),dot(vel,Up)); float sp=length(vs);
          if(ty==1){ vec2 u=sp>.01?vs/sp:vec2(1.,0.); float st=1.+min(sp*.10,1.6)*step(.011,ab); q=u*q.x*st+vec2(-u.y,u.x)*q.y; }
          else if(ty==0){ vec2 u=sp>.01?vs/sp:vec2(1.,0.); float st=1.+min(sp*.065,.85); q=u*q.x*st+vec2(-u.y,u.x)*q.y/sqrt(st); vUv=q/st; }
          vW=p; shade(p,ty); vec3 wp=p+(R*q.x+Up*q.y)*s; vG=vec2(wp.y-gh,s); vI=vec4(t,aM.y,float(ty),aM.w);
          gl_Position=projectionMatrix*viewMatrix*vec4(wp,1.); }`,
      fragmentShader: `${COMMON_GLSL} ${CLEAR} varying vec2 vUv; varying vec4 vI; varying vec3 vW; varying vec2 vG; varying vec3 vC0,vC1,vC2;
        void main(){ float t=vI.x, sd=vI.y; int ty=int(vI.z+.5); float r=length(vUv);
          vec3 R=vec3(viewMatrix[0][0],viewMatrix[1][0],viewMatrix[2][0]), Up=vec3(viewMatrix[0][1],viewMatrix[1][1],viewMatrix[2][1]);
          if(ty==1){ float a=1.-smoothstep(.62,.95,r); if(a<.02) discard; float l=softBand(dot(vec2(dot(uSunDir,R),dot(uSunDir,Up)),vUv)+.35,.1,.18);
            vec3 c=vC0+vC1*l+vC2*.25; a*=vI.w; gl_FragColor=vec4(c*a,a); return; }
          if(ty==2){ float tw=pow(.5+.5*sin(uTime*(9.+sd*14.)+sd*80.),10.); vec2 q=abs(vUv); float a=max(0.,1.-r*1.5)+.55*max(0.,1.-q.x*9.-q.y)+.55*max(0.,1.-q.y*9.-q.x);
            a*=tw*(1.-t)*vI.w; gl_FragColor=vec4(vC0*a,0.); return; }
          if(r>1.35) discard;
          vec2 q=vUv*.17+vec2(sd*7.13,sd*3.71); vec4 n=texture(uNoise,q+vec2(0.,-t*.035)); vec4 n2=texture(uNoise,q*2.7+t*.05);
          float bill=n.b*.62+n2.b*.38; float body=1.-r*r*.92;
          if(ty==3){ float a=smoothstep(0.,.9,body*.8+(bill-.5)*.9-t*.55)*vI.w*(1.-t)*smoothstep(0.,.12,t); a*=smoothstep(-.02,.5,vG.x/max(vG.y,.2))*clearView(vW); if(a<.004) discard;
            gl_FragColor=vec4((vC0+vC1*.6+vC2*.7)*a,a); return; }
          float ero=mix(.06,1.12,pow(t,1.15)); float d=body+(bill-.55)*1.15-ero; float a=smoothstep(0.,.20,d); 
          a*=smoothstep(-.03,.16,vG.x)*vI.w*(1.-smoothstep(.82,1.,t))*clearView(vW+(R*vUv.x+Up*vUv.y)*vG.y); if(a<.01) discard;
          float z=sqrt(max(0.,1.-min(1.,r*r))); vec2 ng=vec2(n2.b-texture(uNoise,q*2.7+t*.05+vec2(.02,0.)).b, n2.b-texture(uNoise,q*2.7+t*.05+vec2(0.,.02)).b)*3.2;
          vec3 F=normalize(cameraPosition-vW); vec3 N=normalize(R*(vUv.x*.9+ng.x)+Up*(vUv.y*.9+ng.y+.25)+F*z*.75);
          float nl=dot(N,uSunDir); float lit=softBand(nl,.08,.13)*.62+softBand(nl,.50,.12)*.38; float thin=1.-smoothstep(.0,.55,d);
          gl_FragColor=vec4((vC0+vC1*lit+vC2*thin)*a,a); }`,
      transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendEquation: THREE.AddEquation,
      blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    });
    this.particles = new THREE.Mesh(g, this.pMat);
    this.particles.frustumCulled = false;
    this.particles.renderOrder = 12;
    this.group.add(this.particles);
  }

  _initCurtain() {
    const g = (this.cGeo = new THREE.BufferGeometry());
    const V = COLS * ROWS, row = new Float32Array(V * 3), idx = [];
    for (let c = 0; c < COLS; c++) for (let r = 0; r < ROWS; r++) row[(c * ROWS + r) * 3] = r / (ROWS - 1);
    for (let c = 0; c < COLS; c++) for (let r = 0; r < ROWS - 1; r++) {
      const a = c * ROWS + r, b = ((c + 1) % COLS) * ROWS + r;
      idx.push(a, b, a + 1, a + 1, b, b + 1);
    }
    g.setIndex(idx);
    g.setAttribute('position', new THREE.BufferAttribute(row, 3));
    const mk = () => new THREE.BufferAttribute(new Float32Array(V * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.cP = mk(); this.c0 = mk(); this.c1 = mk();
    g.setAttribute('aP', this.cP); g.setAttribute('a0', this.c0); g.setAttribute('a1', this.c1);
    this.col = 0;
    this.cMat = new THREE.ShaderMaterial({
      uniforms: { ...U, uWind: this.uWind, uRiderP: this.uRiderP },
      vertexShader: `${COMMON_GLSL} ${MOTION} attribute vec4 aP,a0,a1; varying vec4 vI; varying vec3 vW; varying float vAb;
        void main(){ float j=position.x; float age=max(uTime-aP.w,0.); float life=1.15; float t=age/life; float along=a1.w, str=a0.w;
          vec2 nq=vec2(along*.21,j*.33+along*.05); vec3 n=texture2DLod(uNoise,nq,0.).rgb-.5; 
          vec3 v=mix(a0.xyz,a1.xyz,pow(j,.85)); v*=1.+n.g*.55*j; v+=vec3(n.r,n.b*.8,n.g)*2.2*j;
          vec3 p=fly(aP.xyz,v,age,1.7,7.2); float gh=groundH(vec2(p.x,-p.z)); vAb=p.y-gh; p.y=max(p.y,gh+.02);
          vW=p; vI=vec4(j,t,along,t>=1.?0.:str); gl_Position=projectionMatrix*viewMatrix*vec4(p,1.); }`,
      fragmentShader: `${COMMON_GLSL} ${SNOW_LIGHT} ${CLEAR} varying vec4 vI; varying vec3 vW; varying float vAb;
        void main(){ float j=vI.x,t=vI.y,al=vI.z,str=vI.w; if(str<=.002||t>=1.) discard;
          float f1=texture(uNoise,vec2(al*.30+j*.10,j*.20-t*.10)).b, f2=texture(uNoise,vec2(al*.95-j*.25,j*.34-t*.22)).r, f3=texture(uNoise,vec2(al*2.1,j*.8-t*.4)).g;
          float n=f1*.52+f2*.30+f3*.30; float cover=mix(1.05,.20,j)*min(1.,str*1.25)+.10; float ero=t*(.55+j*.85);
          float d=n+cover-ero-.62; float a=smoothstep(0.,.17,d)*(1.-smoothstep(.72,1.,t))*smoothstep(0.,.05,t+.02); a*=min(1.,str*1.6);
          a*=(1.-smoothstep(.86,1.,j)*.7)*clearView(vW); if(a<.01) discard;
          vec3 V=normalize(cameraPosition-vW); vec3 N=normalize(cross(dFdx(vW),dFdy(vW))); if(dot(N,V)<0.) N=-N;
          N=normalize(N+vec3(f1-.5,f2-.3,f3-.5)*1.1); float vis=sunVis(vW,vec3(0.,1.,0.));
          float nl=dot(N,uSunDir); float lit=softBand(nl+(f3-.5)*.7+(f1-.5)*.6,.12,.14)*.65+softBand(nl+(f2-.4)*.5,.52,.12)*.35; float thin=1.-smoothstep(0.,.55,d);
          vec3 c=airSnow(lit,thin*.9+.1,vW,V,vis); a*=mix(.95,.72,j); gl_FragColor=vec4(applyFog(c,vW)*a,a); }`.replace(/texture2DLod/g, 'textureLod'),
      transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.CustomBlending, blendEquation: THREE.AddEquation,
      blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    });
    this.cMat.vertexShader = this.cMat.vertexShader.replace(/texture2DLod/g, 'textureLod');
    this.curtain = new THREE.Mesh(g, this.cMat);
    this.curtain.frustumCulled = false;
    this.curtain.renderOrder = 11;
    this.group.add(this.curtain);
  }

  add(x, y, z, vx, vy, vz, size, life, type, op, delay = 0) {
    if (this.fill === BLOCK) this._nextBlock();
    const i = (this.block * BLOCK + this.fill++) * 4;
    this.ends[this.block] = Math.max(this.ends[this.block], this.t + delay + life);
    const P = this.aP.array, V = this.aV.array, M = this.aM.array;
    P[i] = x; P[i + 1] = y; P[i + 2] = z; P[i + 3] = this.t + delay;
    V[i] = vx; V[i + 1] = vy; V[i + 2] = vz; V[i + 3] = life;
    M[i] = size; M[i + 1] = Math.random(); M[i + 2] = type; M[i + 3] = op;
  }

  _nextBlock() {
    this._send();
    let b = 0; for (let i = 0; i < BLOCKS; i++) { if (this.ends[i] <= this.t) { b = i; break; } if (this.ends[i] < this.ends[b]) b = i; }
    this.block = b; this.fill = this.sent = 0; this.ends[b] = -1;
    this.aP.array.fill(-1e4, b * BLOCK * 4, (b + 1) * BLOCK * 4); this.wiped = true;
  }
  _send() {
    if (this.fill === this.sent && !this.wiped) return;
    const a = this.block * BLOCK + (this.wiped ? 0 : this.sent), n = this.block * BLOCK + (this.wiped ? BLOCK : this.fill) - a;
    for (const at of [this.aP, this.aV, this.aM]) { at.addUpdateRange(a * 4, n * 4); at.needsUpdate = true; }
    this.sent = this.fill; this.wiped = false;
  }

  _writeCol(c, P, v0, str, v1, along) {
    for (let r = 0; r < ROWS; r++) {
      const i = (c * ROWS + r) * 4;
      this.cP.array.set(P, i);
      const a = this.c0.array, b = this.c1.array;
      a[i] = v0[0]; a[i + 1] = v0[1]; a[i + 2] = v0[2]; a[i + 3] = str;
      b[i] = v1[0]; b[i + 1] = v1[1]; b[i + 2] = v1[2]; b[i + 3] = along;
    }
    for (const at of [this.cP, this.c0, this.c1]) { at.addUpdateRange(c * ROWS * 4, ROWS * 4); at.needsUpdate = true; }
  }

  addCol(P, v0, v1, str) {
    this.colDist += this.lastCol ? Math.min(2, Math.hypot(P[0] - this.lastCol[0], P[2] - this.lastCol[2])) : 0;
    this.lastCol = P; this.lastT = this.t;
    const p4 = [P[0], P[1], P[2], this.t];
    this._writeCol(this.col, p4, v0, str, v1, this.colDist);
    this._writeCol((this.col + 1) % COLS, p4, v0, 0, v1, this.colDist); // separator
    this.col = (this.col + 1) % COLS;
  }

  reset() {
    this.aP.array.fill(-1e4); this.aP.clearUpdateRanges(); this.aP.needsUpdate = true;
    this.ends.fill(-1); this.block = this.fill = this.sent = 0; this.wiped = false;
    this.c0.array.fill(0); this.c0.clearUpdateRanges(); this.c0.needsUpdate = true;
    this.lastCol = null;
  }

  /** Continuous spray from the board. `b` describes the contact this frame. */
  emitBoard(dt, b) {
    const S = this.scale;
    const q = b.amount;
    const o = b.out, u = b.up, v = b.vel, f = b.fwd;
    const L = 0.62;
    if (q > 0.02) {
      const sp = b.speed, load = clamp(q, 0, 1.6);
      const outV = 1.2 + sp * 0.17 * load + load * 1.6, upV = (1.0 + sp * 0.23 * load + load * 2.7) * lerp(1, 0.55, b.slide);
      const carry = lerp(lerp(0.70, 0.76, clamp(load)), 1.02, b.slide), fan = b.slide * (1 + sp * 0.24), off = lerp(0.12, 0.34, b.slide);
      const pt = (k, j = 0) => [b.x + f.x * k + o.x * off, b.y + f.y * k + 0.03 + j, b.z + f.z * k + o.z * off];
      // curtain
      const str = smooth(0.04, 0.6, q);
      const back = lerp(-0.45, 0.1, b.slide);
      const c = pt(back);
      const v0 = [v.x * (carry + 0.18) + o.x * outV * 0.28, v.y * (carry + 0.18) + u.y * upV * 0.1, v.z * (carry + 0.18) + o.z * outV * 0.28];
      const v1 = [v.x * carry + o.x * outV * 1.0 + u.x * upV, v.y * carry + o.y * outV + u.y * upV * 1.02, v.z * carry + o.z * outV + u.z * upV];
      this.addCol(c, v0, v1, str);
      // puffs, crumbs, glitter
      const A = this.acc;
      A.puff += dt * S * (24 + 120 * load) * smooth(0.02, 0.4, q);
      A.crumb += dt * S * (60 + 420 * load) * smooth(0.02, 0.3, q);
      A.glit += dt * S * (10 + 90 * load) * smooth(0.05, 0.6, q);
      const rnd = Math.random;
      while (A.puff > 1) {
        A.puff--;
        const k = lerp(-L, lerp(-0.1, L, b.slide), rnd()), h = Math.pow(rnd(), 1.5), p = pt(k), t0 = rnd() * dt;
        const a = 0.35 + h * 0.8, w = 0.25 + h * 0.8, F = (k / L) * fan;
        this.add(p[0] - v.x * t0, p[1] - v.y * t0, p[2] - v.z * t0,
          v.x * carry + o.x * outV * a + u.x * upV * w + f.x * F + (rnd() - 0.5) * 1.2, v.y * carry + o.y * outV * a + u.y * upV * w + f.y * F + rnd() * 0.5, v.z * carry + o.z * outV * a + u.z * upV * w + f.z * F + (rnd() - 0.5) * 1.2,
          lerp(0.22, 0.66, rnd()) * (0.58 + load * 0.55) * b.puff, lerp(0.6, 1.35, rnd()) * lerp(1, 0.62, b.slide), 0, lerp(0.55, 0.95, rnd()));
      }
      while (A.crumb > 1) {
        A.crumb--;
        const k = lerp(-L, lerp(0, L, b.slide), rnd()), h = rnd(), p = pt(k), t0 = rnd() * dt;
        const a = 0.2 + h * 1.25, w = 0.15 + rnd() * 1.25, F = (k / L) * fan;
        this.add(p[0] - v.x * t0, p[1] - v.y * t0, p[2] - v.z * t0,
          v.x * (carry + 0.1 * rnd()) + o.x * outV * a + u.x * upV * w + f.x * F + (rnd() - 0.5) * 1.6, v.y * carry + o.y * outV * a + u.y * upV * w + rnd() * 0.8, v.z * (carry + 0.1 * rnd()) + o.z * outV * a + u.z * upV * w + f.z * F + (rnd() - 0.5) * 1.6,
          0.010 + Math.pow(rnd(), 3) * 0.036, lerp(0.7, 1.7, rnd()), 1, 0.95);
      }
      while (A.glit > 1) {
        A.glit--;
        const p = pt(lerp(-L, L, rnd())), a = 0.4 + rnd(), w = 0.5 + rnd();
        this.add(p[0], p[1], p[2], v.x * carry + o.x * outV * a + (rnd() - 0.5) * 2, v.y * carry + upV * w, v.z * carry + o.z * outV * a + (rnd() - 0.5) * 2,
          0.02 + rnd() * 0.035, 1.2 + rnd() * 1.6, 2, 1);
      }
    } else if (this.lastCol) this.lastCol = null;
    // soft wake that hangs behind the board in powder
    this.acc.mist += dt * S * b.wake * 26;
    while (this.acc.mist > 1) {
      this.acc.mist--;
      const r = Math.random, k = -0.75;
      this.add(b.x + f.x * k + (r() - 0.5) * 0.5, b.y + 0.12, b.z + f.z * k + (r() - 0.5) * 0.5, v.x * 0.3 + (r() - 0.5) * 1.5, v.y * 0.3 + 0.8 + r(), v.z * 0.3 + (r() - 0.5) * 1.5,
        0.5 + r() * 0.7, 0.9 + r() * 1.1, 3, 0.30 * Math.min(1, b.wake));
    }
  }

  /** Radial explosion: landings and crashes. */
  burst(x, y, z, vel, power) {
    const n = Math.floor(46 * power * this.scale), r = Math.random;
    for (let i = 0; i < n; i++) {
      const a = r() * 6.283, s = (1.6 + r() * 3.2) * Math.sqrt(power), c = Math.cos(a), d = Math.sin(a);
      this.add(x + c * 0.4, y + 0.05, z + d * 0.4, vel.x * 0.45 + c * s, vel.y * 0.25 + 0.6 + r() * 2.4 * power, vel.z * 0.45 + d * s, 0.3 + r() * 0.5 * power, 0.6 + r() * 0.8, 0, 0.9);
    }
    for (let i = 0; i < n * 5; i++) {
      const a = r() * 6.283, s = (1 + r() * 6) * Math.sqrt(power), c = Math.cos(a), d = Math.sin(a);
      this.add(x + c * 0.3, y + 0.05, z + d * 0.3, vel.x * 0.5 + c * s, vel.y * 0.25 + 1 + r() * 5 * power, vel.z * 0.5 + d * s, 0.012 + Math.pow(r(), 3) * 0.045, 0.8 + r() * 1.1, 1, 0.95);
    }
    for (let i = 0; i < n; i++) this.add(x, y + 0.3, z, vel.x * 0.3 + (r() - 0.5) * 6, 1 + r() * 4, vel.z * 0.3 + (r() - 0.5) * 6, 0.02 + r() * 0.035, 1.5 + r() * 1.8, 2, 1);
  }

  update(time) {
    this.t = time;
    this._send();
    let top = BLOCKS; while (top && this.ends[top - 1] <= time) top--;
    this.pGeo.instanceCount = top * BLOCK; this.particles.visible = top > 0;
    this.curtain.visible = time - this.lastT < 1.2;
  }
}

/** Falling snow in a box that wraps around the camera; stretches with speed. */
export class Snowfall {
  constructor(n = 5000) {
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    const a = new Float32Array(n * 4);
    for (let i = 0; i < a.length; i++) a[i] = Math.random();
    g.setAttribute('aR', new THREE.InstancedBufferAttribute(a, 4));
    this.n = n;
    this.u = { uVel: { value: new THREE.Vector3() }, uOff: { value: new THREE.Vector3() }, uCamV: { value: new THREE.Vector3() }, uAmt: { value: 1 } };
    this.mat = new THREE.ShaderMaterial({
      uniforms: { ...U, ...this.u },
      vertexShader: `${COMMON_GLSL} attribute vec4 aR; uniform vec3 uVel,uOff,uCamV; varying vec2 vUv; varying float vA; varying vec3 vC;
        void main(){ vec3 B=vec3(46.,26.,46.); vec3 p=aR.xyz*B+uOff*(.7+.6*aR.w)+vec3(sin(uTime*.8+aR.x*50.),0.,cos(uTime*.7+aR.y*50.))*.5;
          p=mod(p-cameraPosition,B)-B*.5; float d=length(p); vec3 wp=p+cameraPosition; vec3 rel=(uVel*(.7+.6*aR.w)-uCamV)*.013;
          vec3 toC=normalize(-p); vec3 ax=rel-toC*dot(rel,toC); float L=length(ax); float s=.011+.018*aR.w*aR.w; s*=clamp(d*.11,.55,1.7);
          vec3 u=L>.002?ax/L:vec3(0.,1.,0.); vec3 w=normalize(cross(u,toC)); vUv=position.xy; wp+=u*position.y*(s+L*.5)+w*position.x*s; 
          vA=smoothstep(1.2,4.,d)*(1.-smoothstep(16.,22.,d))*(s/(s+L*.32)); vC=uAmb*.75+uSunCol*.8+lampLight(wp,vec3(0.,1.,0.),1.); gl_Position=projectionMatrix*viewMatrix*vec4(wp,1.); }`,
      fragmentShader: `varying vec2 vUv; varying float vA; varying vec3 vC; void main(){ float a=(1.-smoothstep(.3,1.,length(vUv)))*vA; if(a<.01) discard;
        gl_FragColor=vec4(vC*a,a); }`,
      transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    });
    this.mesh = new THREE.Mesh(g, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 14;
    this.geo = g;
  }
  update(dt, wind, amount, camV) {
    this.geo.instanceCount = Math.floor(this.n * clamp(amount));
    this.u.uVel.value.set(wind.x * 1.4, -1.9, wind.z * 1.4);
    this.u.uOff.value.addScaledVector(this.u.uVel.value, dt);
    this.u.uCamV.value.copy(camV);
  }
}
