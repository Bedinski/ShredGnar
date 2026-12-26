import * as THREE from 'three';
import { U, COMMON_GLSL, NOISE_GLSL } from '../core/shaderlib.js';
import { clamp, lerp, smooth, rng } from '../core/math.js';

// The mountain is one height field. A fragment shader writes it, the CPU reads
// the same texels back for physics, and the snow mesh samples them for drawing,
// so what you ride is exactly what you see.
export const MAP_W = 1024, MAP_L = 6144, CELL = 0.5;
const ORG_X = -(MAP_W * CELL) / 2, ORG_S = -128;
const FAR_DIM = 768, FAR_CELL = 14;
const MAXF = 48;
const PATH_N = 8192, PATH_S0 = -1024;

const FEATURE_TYPE = { kicker: 1, drop: 2, roller: 3, pipe: 4, mogul: 5, dome: 6, rail: 7 };

const TERRAIN_GLSL = /* glsl */ `
uniform sampler2D uPathT; uniform vec4 uFA[${MAXF}], uFB[${MAXF}], uFC[${MAXF}]; uniform int uFN;
uniform vec4 uShape; // bump, shoulder, wall, ridge
uniform vec4 uShape2; // peaks, run length, seed, groom
vec4 pth(float s){ float f=clamp(s+1024.,0.,8190.); int i=int(f); float t=f-float(i);
  return mix(texelFetch(uPathT,ivec2(i&1023,i>>10),0),texelFetch(uPathT,ivec2((i+1)&1023,(i+1)>>10),0),t); }
float ridged(vec2 p, int oct){ float a=.52,s=0.,w=1.; for(int i=0;i<oct;i++){ float n=1.-abs(gnoise(p)); n*=n; s+=n*a*w; w=clamp(n*1.7,0.,1.); p=mat2(1.62,1.21,-1.21,1.62)*p+17.3; a*=.5; } return s; }

float features(vec2 xs, out float flatten){
  float h=0.; flatten=0.;
  for(int i=0;i<uFN;i++){
    vec4 A=uFA[i], B=uFB[i], C=uFC[i]; vec2 r=xs-A.xy;
    if(abs(r.y)>B.w+20.) continue;
    float dl=r.x*C.x+r.y*C.y, dc=abs(r.x*C.y-r.y*C.x), sc=r.x*C.y-r.y*C.x; float w=A.z, H=B.y, len=B.x; int t=int(A.w+.5);
    if(t==1||t==7){ // kicker / rail lead-in
      float after=dl-len, ww=w+smoothstep(0.,4.,after)*1.6;
      float side=1.-smoothstep(ww,ww+1.3,dc);
      float p = dl<0.?0.: after<0.? H*pow(dl/len,1.8) : mix(H, H*.5*(1.-smoothstep(B.z,B.z+C.z,after)), smoothstep(0.,1.1,after));
      if(t==7) p = dl<0.?0.: after<0.? H*pow(dl/len,1.4) : H*(1.-smoothstep(0.,.8,after));
      h+=p*side; flatten=max(flatten,side*step(-6.,dl)*(1.-smoothstep(len+B.z+C.z,len+B.z+C.z+10.,dl)));
    } else if(t==2){ // cliff drop: slope eases off, then falls away
      float n=gnoise(xs*.11)*4.+gnoise(xs*.37)*1.2; float side=1.-smoothstep(w-5.+n,w+5.+n,dc);
      float lip=gnoise(vec2(sc*.12,A.y))*2.2+gnoise(vec2(sc*.5,A.y+3.))*.5; float d2=dl+lip*side; float u=clamp(d2/len,0.,1.);
      float p = d2<len? H*u*u*(2.-u) : H*(1.-smoothstep(0.,1.4+H*.16,d2-len));
      h+=p*side;
    } else if(t==3){ float u=dl/len; if(u>0.&&u<1.) h+=H*.5*(1.-cos(6.28318*u))*(1.-smoothstep(w,w+12.,dc)); }
    else if(t==4){
      float M=smoothstep(0.,20.,dl)*(1.-smoothstep(len-20.,len,dl)); float R=H*1.04; float x=(dc-w)/R;
      float wl = x<=0.?0.: x<1.? H*(1.-sqrt(1.-x*x*.988))/(1.-sqrt(.012)) : H;
      float outer=1.-smoothstep(R+w+4.,R+w+16.,dc);
      h+=M*(wl-H*.5)*outer; flatten=max(flatten,M*outer);
    } else if(t==5){ float m=smoothstep(0.,14.,dl)*(1.-smoothstep(len-14.,len,dl))*(1.-smoothstep(w-3.,w+3.,dc));
      float a=sc/B.z,b=dl/(B.z*1.2); h+=H*sin(3.14159*(a+b))*sin(3.14159*(a-b))*m*1.6; }
    else if(t==6){ float r2=length(vec2(sc,dl*.86))/w; float q=1.-smoothstep(.12,1.,r2); h+=H*q; }
  }
  return h;
}
float terrain(vec2 xs, bool fine){
  vec4 P=pth(xs.y); float sd=uShape2.z; float L=uShape2.y;
  float d=xs.x-P.x, ad=abs(d), w=P.y;
  float h=P.z; float off=smoothstep(w-2.,w+14.,ad);
  float inRun=smoothstep(-90.,-20.,xs.y)*(1.-smoothstep(L+60.,L+200.,xs.y));
  h+=P.w*d*exp(-ad*ad/(w*w*5.));
  float fl=0., fh=0.;
  if(fine||ad<120.) fh=features(xs,fl);
  h+=fh;
  h+=gnoise(xs/vec2(34.,52.)+sd)*.55*(1.-off*.4)*(1.-fl);
  h+=uShape.y*smoothstep(w-.6,w+2.4,ad)*inRun;
  float b=uShape.x*off;
  h+=b*(gnoise(xs/31.+sd*2.)*1.7+gnoise(xs/12.5-sd)*.62);
  if(fine) h+=(b*.8+.05*uShape.x*(1.-uShape2.w))*(gnoise(xs/5.2+sd)*.24+gnoise(xs/vec2(2.6,1.9))*.055)*(1.-fl);
  float q=max(ad-w-9.,0.);
  h+=uShape.z*min(q,240.)*q/(q+46.)*(1.-.25*smoothstep(120.,500.,q));
  float qq=smoothstep(26.,330.,q);
  h+=qq*uShape.w*(ridged(xs/360.+sd,fine?6:5)*1.5-.5);
  // terraced rock bands on the flanks
  float tb=gnoise(xs/64.+sd*3.); h+=smoothstep(22.,60.,q)*smoothstep(.12,.17,tb)*(5.+4.*gnoise(xs/90.));
  // the big country beyond
  float side=smoothstep(380.,2600.,q), fwd=smoothstep(L+500.,L+3000.,xs.y);
  float big=max(side*.62,fwd*(.55+.45*smoothstep(0.,900.,abs(xs.x-250.))));
  h+=big*uShape2.x*(pow(ridged(xs/1650.+sd*1.7,6),1.35)*1.5);
  return h;
}
`;

const VERT = /* glsl */ `void main(){ gl_Position=vec4(position.xy,0.,1.); }`;

export class Terrain {
  constructor(renderer) {
    this.renderer = renderer;
    const rt = (w, h, format, type, filter) =>
      new THREE.WebGLRenderTarget(w, h, {
        format, type, minFilter: filter, magFilter: filter, depthBuffer: false, stencilBuffer: false, generateMipmaps: false,
      });
    this.heightRT = rt(MAP_W, MAP_L, THREE.RedFormat, THREE.FloatType, THREE.NearestFilter);
    this.gradRT = rt(MAP_W, MAP_L, THREE.RGFormat, THREE.HalfFloatType, THREE.LinearFilter);
    this.shadeRT = rt(MAP_W, MAP_L, THREE.RGBAFormat, THREE.UnsignedByteType, THREE.LinearFilter);
    this.farRT = rt(FAR_DIM, FAR_DIM, THREE.RGBAFormat, THREE.FloatType, THREE.NearestFilter);
    this.farGradRT = rt(FAR_DIM, FAR_DIM, THREE.RGFormat, THREE.HalfFloatType, THREE.LinearFilter);

    this.H = new Float32Array(MAP_W * MAP_L);
    this.far = new Float32Array(FAR_DIM * FAR_DIM);
    this.path = new Float32Array(PATH_N * 4);
    this.pathTex = new THREE.DataTexture(this.path, 1024, PATH_N / 1024, THREE.RGBAFormat, THREE.FloatType);
    this.pathTex.minFilter = this.pathTex.magFilter = THREE.NearestFilter;

    const v4 = () => Array.from({ length: MAXF }, () => new THREE.Vector4());
    this.u = {
      uPathT: { value: this.pathTex }, uFA: { value: v4() }, uFB: { value: v4() }, uFC: { value: v4() }, uFN: { value: 0 },
      uShape: { value: new THREE.Vector4() }, uShape2: { value: new THREE.Vector4() }, uRect: { value: new THREE.Vector4() },
    };
    const mat = (frag, uniforms) =>
      new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: frag, uniforms, depthTest: false, depthWrite: false, blending: THREE.NoBlending });

    this.mHeight = mat(`uniform vec4 uRect; ${NOISE_GLSL} ${TERRAIN_GLSL}
      void main(){ gl_FragColor=vec4(terrain(uRect.xy+gl_FragCoord.xy*uRect.z,true),0.,0.,1.); }`, this.u);
    this.mFar = mat(`uniform vec4 uRect; ${NOISE_GLSL} ${TERRAIN_GLSL}
      void main(){ vec2 p=uRect.xy+gl_FragCoord.xy*uRect.z; float e=uRect.z*.5; float h=terrain(p,false);
        float gx=(terrain(p+vec2(e,0),false)-terrain(p-vec2(e,0),false))/(2.*e);
        float gs=(terrain(p+vec2(0,e),false)-terrain(p-vec2(0,e),false))/(2.*e);
        gl_FragColor=vec4(h,gx,gs,1.); }`, this.u);
    this.mGrad = mat(`${COMMON_GLSL}
      void main(){ ivec2 i=ivec2(gl_FragCoord.xy); vec3 k=vec3(1.,4.,1.)/6.; float gx=0.,gs=0.;
        for(int a=-1;a<=1;a++){ gx+=(hF(i+ivec2(1,a))-hF(i+ivec2(-1,a)))*k[a+1]; gs+=(hF(i+ivec2(a,1))-hF(i+ivec2(a,-1)))*k[a+1]; }
        gl_FragColor=vec4(vec2(gx,gs)*.5/uMap.z,0.,1.); }`, U);
    this.mShade = mat(`${COMMON_GLSL}
      void main(){ vec2 xs=uMap.xy+gl_FragCoord.xy*uMap.z; float h=heightLin(xs)+.12;
        vec2 dir=vec2(uSunDir.x,-uSunDir.z); float hl=max(length(dir),.001); dir/=hl; float te=uSunDir.y/hl;
        float k=1., t=1.; for(int i=0;i<44;i++){ float g=groundH(xs+dir*t); k=min(k,(h+te*t-g)/(t*.055+.12)); if(k<-.2) break; t*=1.14; t+=.35; }
        float ao=0.; for(int i=0;i<8;i++){ float a=float(i)*.7854+.3; vec2 o=vec2(cos(a),sin(a)); 
          ao+=max(0.,(heightLin(xs+o*2.2)-h+.12)/2.2-.10)*.5+max(0.,(heightLin(xs+o*7.)-h)/7.-.18)*.5; }
        vec2 g=texture(uGrad,gl_FragCoord.xy/uMapDim).rg; 
        float lap=0.; for(int i=0;i<4;i++){ float a=float(i)*1.5708; vec2 o=vec2(cos(a),sin(a)); lap+=heightLin(xs+o*1.6)-h+.12; }
        gl_FragColor=vec4(sat(k*.5+.5), 1., 1.-sat(ao*.42), sat(.5-lap*.55)); }`, U);
    this.mFarGrad = mat('uniform sampler2D uCoarse; void main(){ gl_FragColor=vec4(texelFetch(uCoarse,ivec2(gl_FragCoord.xy),0).yz,0.,1.); }', U);
    // prop shadow stamps multiply into the green channel only
    this.mStamp = new THREE.ShaderMaterial({
      vertexShader: `${COMMON_GLSL} attribute vec4 aA; attribute vec4 aB; varying vec2 vP; varying vec4 vB;
        void main(){ vec2 d=aA.zw; float L=length(d); vec2 u=d/L, n=vec2(-u.y,u.x); float r=aB.x+.6;
          vec2 q=position.xy; vP=vec2(q.y*(L+1.2)-.6, (q.x-.5)*2.*r); vB=vec4(aB.xyz,L);
          vec2 xs=aA.xy+u*vP.x+n*vP.y; vec2 uv=(xs-uMap.xy)/(uMap.z*uMapDim); gl_Position=vec4(uv*2.-1.,0.,1.); }`,
      fragmentShader: `varying vec2 vP; varying vec4 vB;
        void main(){ float t=clamp(vP.x/vB.w,0.,1.); float w;
          if(vB.y<.5){ float lay=fract(t*4.6+.15); w=vB.x*(1.05-t)*(.72+.42*(1.-lay)); w=t<.07?.22:w; }
          else if(vB.y<1.5){ w=vB.x*sqrt(max(0.,1.-((t*2.-1.)*(t*2.-1.)))); } else w=vB.x;
          float e=min(w-abs(vP.y), min(vP.x+.1,vB.w-vP.x+.1)); float a=smoothstep(-.42,.42,e);
          gl_FragColor=vec4(1.,1.-a,1.,1.); }`,
      uniforms: U, depthTest: false, depthWrite: false, transparent: true,
      blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.DstColorFactor, blendDst: THREE.ZeroFactor,
      blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
    });

    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.mHeight);
    this.quad.frustumCulled = false;
    this.scene = new THREE.Scene();
    this.scene.add(this.quad);
    this.cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

    U.uPath.value = this.pathTex;
    U.uHeight.value = this.heightRT.texture;
    U.uGrad.value = this.gradRT.texture;
    U.uShade.value = this.shadeRT.texture;
    U.uCoarse.value = this.farRT.texture;
    U.uCoarseG.value = this.farGradRT.texture;
    U.uMap.value.set(ORG_X, ORG_S, CELL, 0);
    U.uMapDim.value.set(MAP_W, MAP_L);
    this._s = { h: 0, x: 0, y: 1, z: 0 };
  }

  pass(material, rt, tiles) {
    const r = this.renderer;
    this.quad.material = material;
    const { width: w, height: h } = rt;
    const step = Math.ceil(h / tiles);
    rt.scissorTest = tiles > 1;
    for (let y = 0; y < h; y += step) {
      rt.scissor.set(0, y, w, Math.min(step, h - y));
      r.setRenderTarget(rt);
      r.render(this.scene, this.cam);
      if (tiles > 1) r.getContext().flush();
    }
    rt.scissorTest = false;
  }

  buildPath(def) {
    const p = this.path, L = def.length;
    const slopeAt = (s) => {
      if (s < -330) return -0.55;
      if (s < 0) return lerp(-0.55, 0.42, smooth(-330, -120, s)) * lerp(1, 0.28, smooth(-40, 0, s));
      if (s > L) return Math.tan((lerp(8, 0, smooth(L, L + 420, s)) * Math.PI) / 180) * (s < L + 420 ? 1 : 0) + 0.0001;
      const k = def.slope;
      let i = 0;
      while (i < k.length - 2 && s > k[i + 1][0]) i++;
      return Math.tan((lerp(k[i][1], k[i + 1][1], smooth(k[i][0], k[i + 1][0], s)) * Math.PI) / 180);
    };
    const c0 = (s) => def.waves.reduce((a, [A, l, f]) => a + A * Math.sin((s / l) * Math.PI * 2 + f), 0);
    const base = c0(0);
    const centre = (s) => {
      const q = clamp(s, 0, L + 40);
      return (c0(q) - base) * smooth(0, 160, q) * 1 ;
    };
    const [w0, wA, wL] = def.width;
    let y = 0;
    const i0 = -PATH_S0;
    for (let i = i0; i < PATH_N; i++) {
      p[i * 4 + 2] = y;
      y -= slopeAt(PATH_S0 + i + 0.5);
    }
    y = 0;
    for (let i = i0; i >= 0; i--) {
      p[i * 4 + 2] = y;
      y += slopeAt(PATH_S0 + i - 0.5);
    }
    for (let i = 0; i < PATH_N; i++) {
      const s = PATH_S0 + i;
      p[i * 4] = centre(s);
      p[i * 4 + 1] = (w0 + wA * Math.sin((s / wL) * Math.PI * 2 + 1)) * lerp(0.72, 1, smooth(0, 120, s)) + smooth(L - 160, L - 20, s) * 14;
      const cur = (centre(s + 6) - 2 * centre(s) + centre(s - 6)) / 36;
      p[i * 4 + 3] = clamp(-cur * 17, -0.17, 0.17);
    }
    this.pathTex.needsUpdate = true;
  }

  /** Centre line sample: {c, w, y, tan} at distance s. */
  at(s, out = {}) {
    const f = clamp(s - PATH_S0, 0, PATH_N - 2), i = Math.floor(f), t = f - i, p = this.path;
    const o = i * 4;
    out.c = lerp(p[o], p[o + 4], t); out.w = lerp(p[o + 1], p[o + 5], t); out.y = lerp(p[o + 2], p[o + 6], t); out.tan = p[o + 4] - p[o];
    return out;
  }

  build(def) {
    this.def = def;
    this.buildPath(def);
    const u = this.u, sn = def.snow;
    const list = def.features;
    this.features = list.map((f, i) => {
      const a = this.at(f.s), ang = Math.atan(a.tan), cs = Math.cos(ang), sn2 = Math.sin(ang);
      const x = a.c + f.off * cs, s = f.s - f.off * sn2;
      const A = u.uFA.value[i], B = u.uFB.value[i], C = u.uFC.value[i];
      let len = f.len, H = f.H, bz = f.deck ?? 0, cz = f.land ?? 0, w = f.w, s0 = s, x0 = x;
      let ext = len;
      if (f.t === 'kicker') ext = len + f.deck + f.land;
      if (f.t === 'drop') { len = f.ramp; ext = len + 12; }
      if (f.t === 'mogul') bz = f.wave;
      if (f.t === 'dome') { len = 1; ext = f.w; }
      if (f.t === 'rail') { len = 5; H = 0.62; w = 1.15; ext = 8; s0 = s - 5.6 * cs; x0 = x - 5.6 * sn2; }
      A.set(x0, s0, w, FEATURE_TYPE[f.t]);
      B.set(len, H, bz, ext + w);
      C.set(sn2, cs, cz, 0);
      return { ...f, x, s, dx: sn2, ds: cs, len: f.t === 'drop' ? f.ramp : f.len };
    });
    u.uFN.value = list.length;
    u.uShape.value.set(sn.bump, sn.shoulder, sn.wall, sn.ridge);
    u.uShape2.value.set(sn.peaks, def.length, def.seed * 1.37, sn.groom);

    const r = this.renderer, gl = r.getContext(), auto = r.autoClear;
    r.autoClear = false;
    const farS = def.length * 0.5 + 1500 - (FAR_DIM * FAR_CELL) / 2;
    U.uFar.value.set(-(FAR_DIM * FAR_CELL) / 2, farS, FAR_CELL, FAR_DIM);
    u.uRect.value.set(U.uFar.value.x, farS, FAR_CELL, 0);
    this.pass(this.mFar, this.farRT, 1);
    u.uRect.value.set(ORG_X, ORG_S, CELL, 0);
    this.pass(this.mHeight, this.heightRT, 8);

    // read the height field back for physics
    const rows = 512, buf = new Float32Array(MAP_W * rows * 4);
    r.setRenderTarget(this.heightRT);
    for (let y = 0; y < MAP_L; y += rows) {
      gl.readPixels(0, y, MAP_W, rows, gl.RGBA, gl.FLOAT, buf);
      for (let i = 0, o = y * MAP_W; i < buf.length; i += 4) this.H[o++] = buf[i];
    }
    r.setRenderTarget(this.farRT);
    const fb = new Float32Array(FAR_DIM * FAR_DIM * 4);
    gl.readPixels(0, 0, FAR_DIM, FAR_DIM, gl.RGBA, gl.FLOAT, fb);
    for (let i = 0; i < this.far.length; i++) this.far[i] = fb[i * 4];

    this.pass(this.mFarGrad, this.farGradRT, 1);
    this.pass(this.mGrad, this.gradRT, 4);
    this.pass(this.mShade, this.shadeRT, 12);
    r.setRenderTarget(null);
    r.autoClear = auto;
  }

  /** Multiply projected prop shadows into the baked shade map.
   *  stamps: [{x, s, h, r, kind}] kind 0 conifer, 1 blob, 2 bar */
  stampShadows(stamps) {
    const sun = U.uSunDir.value, hl = Math.hypot(sun.x, sun.z), te = sun.y / hl;
    const dx = -sun.x / hl, ds = sun.z / hl;
    const a = new Float32Array(stamps.length * 4), b = new Float32Array(stamps.length * 4);
    const g = {};
    stamps.forEach((t, i) => {
      this.sample(t.x, t.s, g);
      const slope = (-g.x / g.y) * dx + (g.z / g.y) * ds; // dh per metre along the shadow
      const len = clamp(t.h / Math.max(te + slope, te * 0.35), 0.5, t.h * 5);
      a.set([t.x, t.s, dx * len, ds * len], i * 4);
      b.set([t.r, t.kind, 0, 0], i * 4);
    });
    const geo = new THREE.InstancedBufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0]), 3));
    geo.setIndex([0, 1, 2, 0, 2, 3]);
    geo.setAttribute('aA', new THREE.InstancedBufferAttribute(a, 4));
    geo.setAttribute('aB', new THREE.InstancedBufferAttribute(b, 4));
    geo.instanceCount = stamps.length;
    this.mStamp.side = THREE.DoubleSide;
    const m = new THREE.Mesh(geo, this.mStamp);
    m.frustumCulled = false;
    const sc = new THREE.Scene();
    sc.add(m);
    const auto = this.renderer.autoClear;
    this.renderer.autoClear = false;
    this.renderer.setRenderTarget(this.shadeRT);
    this.renderer.render(sc, this.cam);
    this.renderer.setRenderTarget(null);
    this.renderer.autoClear = auto;
    geo.dispose();
  }

  /** Cubic B-spline height + analytic normal: identical to the GPU sampling. */
  sample(x, s, out) {
    const gx = (x - ORG_X) / CELL - 0.5, gs = (s - ORG_S) / CELL - 0.5;
    const ix = clamp(Math.floor(gx), 1, MAP_W - 3), is = clamp(Math.floor(gs), 1, MAP_L - 3);
    const a = clamp(gx - ix), b = clamp(gs - is);
    const a2 = a * a, a3 = a2 * a, b2 = b * b, b3 = b2 * b;
    const x0 = (1 - 3 * a + 3 * a2 - a3) / 6, x1 = (4 - 6 * a2 + 3 * a3) / 6, x2 = (1 + 3 * a + 3 * a2 - 3 * a3) / 6, x3 = a3 / 6;
    const y0 = (1 - 3 * b + 3 * b2 - b3) / 6, y1 = (4 - 6 * b2 + 3 * b3) / 6, y2 = (1 + 3 * b + 3 * b2 - 3 * b3) / 6, y3 = b3 / 6;
    const p0 = -(1 - 2 * a + a2) / 2, p1 = (3 * a2 - 4 * a) / 2, p2 = (1 + 2 * a - 3 * a2) / 2, p3 = a2 / 2;
    const q0 = -(1 - 2 * b + b2) / 2, q1 = (3 * b2 - 4 * b) / 2, q2 = (1 + 2 * b - 3 * b2) / 2, q3 = b2 / 2;
    const H = this.H;
    let h = 0, hx = 0, hs = 0;
    let o = (is - 1) * MAP_W + ix - 1;
    for (let j = 0; j < 4; j++, o += MAP_W) {
      const A = H[o], B = H[o + 1], C = H[o + 2], D = H[o + 3];
      const v = A * x0 + B * x1 + C * x2 + D * x3, dv = A * p0 + B * p1 + C * p2 + D * p3;
      const wy = j === 0 ? y0 : j === 1 ? y1 : j === 2 ? y2 : y3;
      const qy = j === 0 ? q0 : j === 1 ? q1 : j === 2 ? q2 : q3;
      h += v * wy; hx += dv * wy; hs += v * qy;
    }
    hx /= CELL; hs /= CELL;
    const inv = 1 / Math.sqrt(hx * hx + hs * hs + 1);
    out.h = h; out.x = -hx * inv; out.y = inv; out.z = hs * inv; // z = -s
    return out;
  }
  height(x, s) { return this.sample(x, s, this._s).h; }

  /** Height anywhere, including the far country (coarse). */
  anyHeight(x, s) {
    if (Math.abs(x) < 250 && s > ORG_S + 4 && s < ORG_S + MAP_L * CELL - 4) {
      const ix = clamp(Math.floor((x - ORG_X) / CELL), 0, MAP_W - 1), is = clamp(Math.floor((s - ORG_S) / CELL), 0, MAP_L - 1);
      return this.H[is * MAP_W + ix];
    }
    const f = U.uFar.value;
    const ix = clamp(Math.floor((x - f.x) / FAR_CELL), 0, FAR_DIM - 1), is = clamp(Math.floor((s - f.y) / FAR_CELL), 0, FAR_DIM - 1);
    return this.far[is * FAR_DIM + ix];
  }
}
export { rng };
