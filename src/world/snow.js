import * as THREE from 'three';
import { U, COMMON_GLSL } from '../core/shaderlib.js';

// CDLOD quadtree: a small grid instanced over the visible hill, morphing
// between levels in the vertex shader so levels never pop. There are two grids:
// a dense one where the surface needs it (tracks up close, jump lips further
// out) and a half-density one everywhere else. Small triangles are what make
// this mesh expensive: with MSAA every shared edge is shaded twice. A short
// skirt round each tile hides the hairline where the two densities meet.
const LEAF = 4.8, LEVELS = 11, MAXN = 1400;

function grid(G) {
  const pos = [], idx = [], put = (i, j, z) => pos.push(i, j, z) / 3 - 1;
  for (let j = 0; j <= G; j++) for (let i = 0; i <= G; i++) put(i, j, 0);
  for (let j = 0; j < G; j++) for (let i = 0; i < G; i++) {
    const a = j * (G + 1) + i, b = a + 1, c = a + G + 1, d = c + 1;
    if ((i + j) & 1) idx.push(a, b, c, b, d, c); else idx.push(a, b, d, a, d, c);
  }
  for (const [at, flip] of [[(k) => [k, 0], 0], [(k) => [k, G], 1], [(k) => [0, k], 1], [(k) => [G, k], 0]]) for (let k = 0; k < G; k++) {
    const p = at(k), q = at(k + 1), P = p[1] * (G + 1) + p[0], Q = q[1] * (G + 1) + q[0], p2 = put(...p, 1), q2 = put(...q, 1);
    if (flip) idx.push(p2, Q, q2, p2, P, Q); else idx.push(p2, q2, Q, p2, Q, P);
  }
  return { pos: new THREE.Float32BufferAttribute(pos, 3), idx: new THREE.BufferAttribute(new Uint16Array(idx), 1) };
}

export class SnowField {
  constructor(quality, crags) {
    this.uniforms = {
      ...U,
      uFocus: { value: new THREE.Vector2() }, uRange0: { value: 18 },
      uPowder: { value: 0 }, uGroom: { value: 1 }, uRock: { value: new THREE.Color() }, uRockLit: { value: new THREE.Color() }, uRunLen: { value: 2500 },
    };
    this.group = new THREE.Group();
    this.sets = [0, 1].map(() => {
      const nodes = new Float32Array(MAXN * 4), attr = new THREE.InstancedBufferAttribute(nodes, 4).setUsage(THREE.DynamicDrawUsage), uGrid = { value: 48 };
      const mat = new THREE.ShaderMaterial({ uniforms: { ...this.uniforms, uGrid }, vertexShader: VS, fragmentShader: FS });
      const mesh = new THREE.Mesh(new THREE.InstancedBufferGeometry(), mat);
      mesh.frustumCulled = false;
      mesh.renderOrder = 3; // after the trees and the rider: this is the dear shader, so let them hide what they can
      this.group.add(mesh);
      return { nodes, attr, uGrid, mesh, n: 0 };
    });
    this.setGrid(quality, crags);
    this.frustum = new THREE.Frustum();
    this._m = new THREE.Matrix4();
    this._sp = new THREE.Sphere();
    this.lips = [];
  }

  /** crags: the level from which far peaks get the dense grid too */
  setGrid(G, crags = LEVELS) {
    this.crags = crags;
    this.sets.forEach((q, i) => {
      const { pos, idx } = grid(G >> i), g = new THREE.InstancedBufferGeometry();
      q.mesh.geometry.dispose();
      g.setAttribute('position', pos);
      g.setIndex(idx);
      g.setAttribute('iNode', q.attr);
      g.instanceCount = q.n;
      q.mesh.geometry = g;
      q.uGrid.value = G >> i;
    });
  }

  setResort(def, terrain) {
    const u = this.uniforms;
    u.uPowder.value = def.snow.powder;
    u.uGroom.value = def.snow.groom;
    u.uRock.value.set(def.light.rock);
    u.uRockLit.value.set(def.light.rockLit);
    u.uRunLen.value = def.length;
    // built shapes with edges worth keeping sharp from a distance
    this.lips = terrain.features.filter((f) => f.t === 'kicker' || f.t === 'drop' || f.t === 'rail' || f.t === 'pipe').map((f) => {
      const L = (f.len || 8) + (f.deck || 0) + (f.land || 0) * 0.4, x1 = f.x + f.dx * L, s1 = f.s + f.ds * L, w = (f.w || 2) + 3;
      return [Math.min(f.x, x1) - w, Math.min(f.s, s1) - 6, Math.max(f.x, x1) + w, Math.max(f.s, s1) + 6];
    });
  }

  _dense(x, s, size, lv) {
    if (lv >= this.crags) return true;
    if (lv <= 1 && this.trails.tracked(Math.round(x / LEAF), Math.round(s / LEAF), 1 << lv)) return true;
    if (lv >= 1 && lv <= 4) for (const b of this.lips) if (b[0] < x + size && b[2] > x && b[1] < s + size && b[3] > s) return true;
    return false;
  }

  _visit(x, s, size, lv) {
    const cx = x + size / 2, cs = s + size / 2, sp = this._sp, fx = this.fx, fs = this.fs;
    sp.center.set(cx, this.terrain.anyHeight(cx, cs), -cs);
    sp.radius = size * 1.15 + 3 + (lv > 6 ? size * 0.35 : 0);
    if (!this.frustum.intersectsSphere(sp)) return;
    if (lv > 0) {
      const dx = Math.max(x - fx, 0, fx - x - size), ds = Math.max(s - fs, 0, fs - s - size), r = this.uniforms.uRange0.value * 2 ** (lv - 1);
      if (dx * dx + ds * ds < r * r) { // nearest quarter first, so the hill mostly hides itself
        const h = size / 2, i = fx > cx ? h : 0, j = fs > cs ? h : 0;
        this._visit(x + i, s + j, h, lv - 1); this._visit(x + h - i, s + j, h, lv - 1); this._visit(x + i, s + h - j, h, lv - 1); this._visit(x + h - i, s + h - j, h, lv - 1);
        return;
      }
    }
    const q = this.sets[this._dense(x, s, size, lv) ? 0 : 1];
    if (q.n >= MAXN) return;
    const o = q.n++ * 4, a = q.nodes;
    a[o] = x; a[o + 1] = s; a[o + 2] = size; a[o + 3] = lv;
  }

  update(camera, fx, fs, terrain, trails) {
    this.uniforms.uFocus.value.set(fx, fs);
    this._m.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this._m);
    this.fx = fx; this.fs = fs; this.terrain = terrain; this.trails = trails;
    for (const q of this.sets) q.n = 0;
    const root = LEAF * 2 ** (LEVELS - 1), rx = Math.floor(fx / root), rs = Math.floor(fs / root);
    this._visit(rx * root, rs * root, root, LEVELS - 1);
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) if (i || j) this._visit((rx + i) * root, (rs + j) * root, root, LEVELS - 1);
    for (const q of this.sets) {
      q.mesh.visible = q.n > 0;
      q.mesh.geometry.instanceCount = q.n;
      if (!q.n) continue;
      q.attr.clearUpdateRanges();
      q.attr.addUpdateRange(0, q.n * 4);
      q.attr.needsUpdate = true;
    }
  }
}

const DEFORM = /* glsl */ `
// explicit level 0: an implicit-derivative fetch would drag its setup out of the branch and onto every pixel
vec4 deformAt(vec2 xs){ return textureLod(uDeform, xs/uDeformC.z, 0.); }
float deformFade(vec2 xs){ vec2 a=abs(xs-uDeformC.xy)/uDeformC.z; return 1.-smoothstep(.40,.48,max(a.x,a.y)); }
float dispH(vec4 t){ return t.g*(1.-sat(t.r*9.))-t.r; }
`;

const VS = /* glsl */ `
${COMMON_GLSL} ${DEFORM}
attribute vec4 iNode; uniform float uGrid, uRange0; uniform vec2 uFocus; varying vec3 vW;
void main(){
  float cell=iNode.z/uGrid; vec2 g=position.xy, xs=iNode.xy+g*cell; float range=uRange0*exp2(iNode.w);
  float k=sat((distance(xs,uFocus)/range-.86)/.14); g-=fract(g*.5)*2.*k; xs=iNode.xy+g*cell;
  float h; float m=fineMask(xs);
  if(m>=1.) h = cell<1.2? heightCub(xs) : heightLin(xs); else h=groundH(xs);
  float fd=distance(xs,uFocus);
  if(cell<.5&&fd<30.) h+=dispH(deformAt(xs))*deformFade(xs)*(1.-smoothstep(20.,29.,fd));
  h-=position.z*(.15+cell*.5); // skirt
  vW=vec3(xs.x,h,-xs.y); gl_Position=projectionMatrix*viewMatrix*vec4(vW,1.);
}`;

const FS = /* glsl */ `
${COMMON_GLSL} ${DEFORM}
uniform vec2 uFocus; uniform float uPowder, uGroom, uRunLen; uniform vec3 uRock, uRockLit; varying vec3 vW;
uniform sampler2D uNoiseG, uCoarseG, uTracked; uniform vec2 uNoiseGk;
// Everything below is skipped where it cannot show: this shader covers most of the screen.

vec2 nGrad(vec2 p, float sc){ return (texture(uNoiseG,p*sc).rg-128./255.)*uNoiseGk.x*sc; }
vec2 nGradW(vec2 p, float sc){ return (texture(uNoiseG,p*sc).ba-128./255.)*uNoiseGk.y*sc; }

float glint(vec2 xs, vec3 N, vec3 Hv, float px){
  float l=log2(max(px*1.7,.009)/.009); float l0=floor(l), lf=l-l0; float s=0.;
  for(int k=0;k<2;k++){ float c=.009*exp2(l0+float(k)); vec2 q=mod(xs,256.)/c; vec2 id=floor(q); vec3 h=hash32(id+float(k)*31.);
    vec2 f=q-id-.5-(h.xy-.5)*.5; float dt=1.-smoothstep(.12,.42,length(f));
    vec3 fn=normalize(N+(hash32(id+77.)-.5)*1.25); float a=pow(sat(dot(fn,Hv)),260.);
    s+=dt*a*step(.62,h.z)*(k==0?1.-lf:lf); }
  return s;
}

void main(){
  vec2 xs=vec2(vW.x,-vW.z); vec3 V=cameraPosition-vW; float dist=length(V); V/=dist;
  float m=fineMask(xs); vec2 uv=(xs-uMap.xy)/(uMap.z*uMapDim);
  vec2 gf=texture(uGrad,uv).rg, g=gf; if(m<1.) g=mix(textureLod(uCoarseG,(xs-uFar.xy)/(uFar.z*uFar.w),0.).rg,gf,m); vec2 g0=g;
  vec4 sh4=texture(uShade,uv); sh4=mix(vec4(1.,1.,1.,.5),sh4,m);
  float px=max(length(dFdx(xs)),length(dFdy(xs)));  // metres per pixel
  float near=1.-smoothstep(45.,160.,dist);

  vec4 P=vec4(0.,1.,0.,0.); float ta=0.; if(m>0.){ vec4 P2; pathAt2(xs.y,P,P2); ta=P2.x-P.x; } float cA=1./sqrt(1.+ta*ta); vec2 acr=vec2(cA,-ta*cA);
  float d=(xs.x-P.x)*cA, ad=abs(d); float inRun=smoothstep(-30.,-6.,xs.y)*(1.-smoothstep(uRunLen+50.,uRunLen+90.,xs.y))*m;
  float slopeN=1./sqrt(1.+dot(g,g)), groom=0.;
  if(uGroom>0.&&inRun>0.){ float edgeN=(texture(uNoise,xs*.043).g-.5)*3.2; groom=uGroom*(1.-smoothstep(P.y-1.6,P.y+.2,ad+edgeN*.5))*inRun*smoothstep(.80,.88,slopeN); }

  // --- tracks ------------------------------------------------------------
  vec4 df=vec4(0.); float dh=0., tshadow=1., tr=0.;
  float dfade=deformFade(xs)*step(dist,75.);
  if(dfade>0.&&textureLod(uTracked,xs/uDeformC.z,0.).r>0.){
    df=deformAt(xs)*dfade; dh=dispH(df); float e=uDeformC.z/uDeformRes*1.15;
    float hx=dispH(deformAt(xs+vec2(e,0.)))*dfade, hs=dispH(deformAt(xs+vec2(0.,e)))*dfade;
    float hx2=dispH(deformAt(xs-vec2(e,0.)))*dfade, hs2=dispH(deformAt(xs-vec2(0.,e)))*dfade;
    vec2 dg=vec2(hx-hx2,hs-hs2)/(2.*e); g+=dg*1.05/(1.+length(dg)*.35);
    tr=smoothstep(.004,.03,df.r+df.g*.7);
    if(dist<45.){ // sun-march the trench so berms throw real shadows
      vec2 sd=vec2(uSunDir.x,-uSunDir.z); float hl=max(length(sd),.001); sd/=hl; float te=uSunDir.y/hl+dot(gf,-sd); float o=0.;
      float j=hash12(gl_FragCoord.xy)*.35;
      for(int i=1;i<=7;i++){ float t=.03*float(i)*(1.+float(i)*.30)*(1.+j*.3); float hh=dispH(deformAt(xs+sd*t))*dfade; o=max(o,(hh-dh-te*t)/(.012+t*.16)); }
      tshadow=1.-smoothstep(.05,.8,o);
    }
  }
  groom*=1.-tr;

  // --- surface detail ----------------------------------------------------
  float powd=1.-groom; float fw=px/.135;
  vec3 alb=vec3(.955,.965,.98);
  if(near>0.){
    float rough=powd*near*(1.-tr*.7);
    if(rough>.002){
      if(px<2.4) g+=nGrad(xs*vec2(1.,.62),.042)*rough*.95*(1.-smoothstep(.6,2.4,px));     // pillows
      if(px<.9) g+=nGrad(xs*vec2(1.,.55)+9.1,.13)*rough*.13*(1.-smoothstep(.2,.9,px));    // wind-packed swells
      if(px<.2) g+=nGrad(xs*vec2(.8,1.7)+3.7,.45)*rough*.055*(1.-smoothstep(.04,.2,px));  // ripples
    }
    if(px<.06){
      g+=nGrad(xs,1.7)*.012*(1.-smoothstep(.01,.05,px));                                  // crystals
      float cr=max(df.b,tr*.3); if(cr>.01) g+=nGrad(xs,3.1)*cr*.05*(1.-smoothstep(.015,.06,px));
    }
    if(groom>0.&&px<.14){ // corduroy, and the seams between groomer passes
      float cw=d/.135; float cfade=groom*(1.-smoothstep(.16,.48,fw)); float cph=cw*6.28318+(texture(uNoise,xs*.02).g-.5)*2.;
      g+=acr*sin(cph)*.30*cfade; alb*=1.-(.5-.5*cos(cph))*.035*cfade;
      float lane=d/5.4, lf=fract(lane)-.5; float seam=exp(-sq(lf*5.4/.055)); g+=acr*seam*sign(lf)*.35*groom*(1.-smoothstep(.03,.14,px));
    }
    // yesterday's lines
    if(px<.3&&inRun>0.) for(int k=0;k<4;k++){ float fk=float(k); float A=3.+fk*2.1, w=17.+fk*7.; float ph=xs.y/w*6.28318+fk*2.4;
      float x0=(fk-1.5)*6.5+A*sin(ph); if(abs(d-x0)>1.6) continue; float sl=A*6.28318/w*cos(ph); float dd=(d-x0)/sqrt(1.+sl*sl);
      float on=smoothstep(.42,.6,textureLod(uNoise,vec2(xs.y*.0021+fk*.27,fk*.37),0.).g)*inRun*(1.-tr)*(1.-smoothstep(.06,.3,px));
      float gr=exp(-sq(dd/.10)); g+=acr*dd/.10*gr*.34*on; alb*=1.-gr*.05*on; }
  }
  float laneT=step(.5,fract(d/10.8)); alb*=1.-groom*(laneT*.022); 

  vec3 N=normalize(vec3(-g.x,1.,g.y)); vec3 baseN=normalize(vec3(-g0.x,1.,g0.y));
  float vis=sunVisB(vW,N,sh4.xyz)*mix(1.,tshadow,step(.0001,dfade));
  float ao=sh4.z; ao*=1.-sat(df.r*2.4)*.30;

  // --- rock --------------------------------------------------------------
  float farR=smoothstep(200.,1200.,dist);
  float thr=mix(.63,.80,farR), rk=mix(.16,.34,farR), rn=.5, rn2=.5, rock=0.;
  if(slopeN<thr+.035+rk*.5){ rn=texture(uNoise,xs*.013).g*.6+texture(uNoise,xs*.071).g*.4; rn2=texture(uNoise,vec2(xs.x*.05+xs.y*.03,vW.y*.045)*mix(1.,.16,farR)).r;
    rock=1.-smoothstep(thr-.035,thr+.035,slopeN+(rn-.5)*rk); }
  rock*=1.-step(.5,uGroom)*inRun*(1.-smoothstep(P.y+3.,P.y+12.,ad)); // built features are packed snow

  if(rock>0.){ float rs=mix(.055,.0075,farR); vec2 gn=abs(g)/(abs(g.x)+abs(g.y)+.001);
    vec2 r1=nGradW(vec2(xs.y+xs.x*.3,vW.y),rs)*gn.x+nGradW(vec2(xs.x-xs.y*.3,vW.y),rs)*gn.y; r1+=(nGradW(vec2(xs.y,vW.y),rs*3.7)*gn.x+nGradW(vec2(xs.x,vW.y),rs*3.7)*gn.y)*.22; r1*=.055/rs*2.3;
    N=normalize(mix(N,normalize(vec3(-g.x-r1.x,.8+r1.y*.5,g.y+r1.x)),rock)); }

  // --- light -------------------------------------------------------------
  float nl=dot(N,uSunDir), nb=dot(baseN,uSunDir);
  float k=smoothstep(-.04,.46,nl); float st=k*3.; float fl=floor(st); k=mix(k,(fl+smoothstep(.25,.75,st-fl))/3.,.6);
  float lit=k*vis;
  vec3 amb=mix(uBounce,uAmb,sat(N.y*.6+.32))*mix(vec3(.60,.68,.84),vec3(1.),ao);
  // lit snow is graded, not clipped: relief reads as brightness around a cream mid-tone
  float relief=clamp((nl-nb)*1.15,-.42,.42); float grade=.80+.26*smoothstep(.15,1.,nl)+relief*.72;
  grade=mix(grade,floor(grade*9.+.5)/9.,.35*near);
  vec3 shade=amb*(1.02+relief*.55);
  // snow keeps a pale face under a coloured sun, and rolls off into sky colour, never into brown
  vec3 pale=uSnowSun;
  vec3 hiT=pale*.83+amb*.24, loT=pale*.40+amb*.62; float gt=sat((grade-.46)/.60);
  vec3 col=alb*mix(shade, mix(loT,hiT,gt), lit);
  col+=uSunCol*vec3(1.,.50,.42)*lit*(1.-lit)*.16;                 // warm terminator
  col=mix(col,col*vec3(.70,.88,1.04),sat(df.r*4.)*.55*(1.-lit*.4)); // light bleeding blue through the trench walls
  col*=1.+(sh4.w-.5)*.22*(1.-farR);                               // crisp crests, soft hollows
  vec3 lamp=lampLight(vW,N,.25); col+=alb*lamp;

  vec3 Hv=normalize(V+uSunDir); float back=pow(sat(dot(-V,uSunDir)*.5+.5),3.);
  float sheen=pow(sat(dot(N,Hv)),26.); sheen=mix(sheen,softBand(sheen,.5,.18),.6);
  col+=uSunCol*vis*sheen*(.05+.09*groom+.22*df.a)*(.35+back);
  if(dist<110.) col+=uSunCol*(vis*.92+.08)*glint(xs,N,Hv,px)*(1.-smoothstep(30.,110.,dist))*(1.-rock)*4.2;
  if(uNight>.5&&dist<70.){ vec3 hv2=normalize(V+vec3(.2,1.,.1)); col+=lamp*glint(xs+9.,N,hv2,px)*6.*(1.-smoothstep(20.,70.,dist)); }
  float fr=pow(1.-sat(dot(N,V)),4.); col+=uSky*fr*.16*(.4+.6*vis);

  if(rock>0.){
    float band=softBand(rn2+(rn-.5)*.4,.38,.05); float kl=softBand(nl,.20,.06)*.65+softBand(nl,.55,.06)*.35;
    vec3 ra=mix(uRock,uRockLit,band*.55+.2); vec3 rc=ra*(amb*1.0+uSunCol*kl*vis*1.05)+ra*lampLight(vW,N,.1);
    float cap=smoothstep(.55,.72,rn2*.6+N.y*.55); rc=mix(rc,col,cap*.55*(1.-farR*.4));
    col=mix(col,rc,rock);
  }
  gl_FragColor=vec4(applyFog(col,vW),1.);
}`;
