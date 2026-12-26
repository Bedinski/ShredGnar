import * as THREE from 'three';

// Uniform objects shared by reference between every material in the game, so a
// palette change or a new resort updates the whole scene at once.
export const U = {
  uTime: { value: 0 },
  uSunDir: { value: new THREE.Vector3(0, 1, 0) },
  uSunCol: { value: new THREE.Color() },
  uSnowSun: { value: new THREE.Color() }, // sunlight as snow shows it: paler than the light itself
  uAmb: { value: new THREE.Color() },
  uBounce: { value: new THREE.Color() },
  uZenith: { value: new THREE.Color() },
  uSky: { value: new THREE.Color() },
  uHorizon: { value: new THREE.Color() },
  uFogCol: { value: new THREE.Color() },
  uFogSun: { value: new THREE.Color() },
  uFogDen: { value: 0.0004 },
  uSea: { value: new THREE.Vector4(-1e5, 1, 0, 0) }, // y, thickness, amount
  uCloud: { value: new THREE.Color() },
  uCloudShade: { value: new THREE.Color() },
  uCloudAmt: { value: 0.3 },
  uNight: { value: 0 },
  uLampCol: { value: new THREE.Color() },
  uLampTex: { value: null },
  uLampInfo: { value: new THREE.Vector4(1, 0, 0, 0) }, // spacing, first s, count

  uHeight: { value: null },
  uGrad: { value: null },
  uShade: { value: null },
  uCoarse: { value: null },
  uPath: { value: null },
  uNoise: { value: null },
  uNoiseG: { value: null }, // slopes of uNoise.g, baked
  uNoiseGk: { value: new THREE.Vector2(1, 1) },
  uCoarseG: { value: null },
  uMap: { value: new THREE.Vector4() }, // origin x, origin s, cell, -
  uMapDim: { value: new THREE.Vector2() },
  uFar: { value: new THREE.Vector4() }, // origin x, origin s, cell, dim

  uDeform: { value: null },
  uDeformC: { value: new THREE.Vector3(0, 0, 80) }, // centre x, centre s, size
  uDeformRes: { value: 2048 },
  uTracked: { value: null }, // tiny map: is there a track near here at all?

  uShadowMap: { value: null },
  uShadowMat: { value: new THREE.Matrix4() },
  uShadowC: { value: new THREE.Vector4(0, 0, 0, 36) }, // centre xyz, radius
};

export const NOISE_GLSL = /* glsl */ `
float hash12(vec2 p){ vec3 p3=fract(vec3(p.xyx)*.1031); p3+=dot(p3,p3.yzx+33.33); return fract((p3.x+p3.y)*p3.z); }
vec2 hash22(vec2 p){ vec3 p3=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973)); p3+=dot(p3,p3.yzx+33.33); return fract((p3.xx+p3.yz)*p3.zy); }
vec3 hash32(vec2 p){ vec3 p3=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973)); p3+=dot(p3,p3.yxz+33.33); return fract((p3.xxy+p3.yzz)*p3.zyx); }
float gnoise(vec2 p){ vec2 i=floor(p), f=p-i; vec2 u=f*f*f*(f*(f*6.-15.)+10.);
  vec2 a=hash22(i)*2.-1., b=hash22(i+vec2(1,0))*2.-1., c=hash22(i+vec2(0,1))*2.-1., d=hash22(i+vec2(1,1))*2.-1.;
  return 1.4*mix(mix(dot(a,f),dot(b,f-vec2(1,0)),u.x),mix(dot(c,f-vec2(0,1)),dot(d,f-vec2(1,1)),u.x),u.y); }
`;

// World <-> "xs" space: x is across the hill, s is metres downhill (s = -z).
export const COMMON_GLSL = /* glsl */ `
uniform float uTime; uniform vec3 uSunDir, uSunCol, uSnowSun, uAmb, uBounce, uZenith, uSky, uHorizon, uFogCol, uFogSun;
uniform float uFogDen; uniform vec4 uSea; uniform vec3 uCloud, uCloudShade; uniform float uCloudAmt;
uniform float uNight; uniform vec3 uLampCol; uniform sampler2D uLampTex; uniform vec4 uLampInfo;
uniform sampler2D uHeight, uGrad, uShade, uCoarse, uPath, uNoise, uDeform;
uniform vec4 uMap, uFar; uniform vec2 uMapDim; uniform vec3 uDeformC; uniform float uDeformRes;
uniform highp sampler2DShadow uShadowMap; uniform mat4 uShadowMat; uniform vec4 uShadowC;
${NOISE_GLSL}
#define sq(x) ((x)*(x))
#define sat(x) clamp(x,0.,1.)

vec4 pathAt(float s){
  float f=clamp(s+1024.,0.,8190.); int i=int(f); float t=f-float(i);
  return mix(texelFetch(uPath,ivec2(i&1023,i>>10),0), texelFetch(uPath,ivec2((i+1)&1023,(i+1)>>10),0), t);
}
// the path here and one metre on, sharing the middle sample
void pathAt2(float s, out vec4 P, out vec4 P2){
  float f=clamp(s+1024.,0.,8189.); int i=int(f); float t=f-float(i);
  vec4 a=texelFetch(uPath,ivec2(i&1023,i>>10),0), b=texelFetch(uPath,ivec2((i+1)&1023,(i+1)>>10),0), c=texelFetch(uPath,ivec2((i+2)&1023,(i+2)>>10),0);
  P=mix(a,b,t); P2=mix(b,c,t); }
float hF(ivec2 p){ return texelFetch(uHeight, clamp(p,ivec2(0),ivec2(uMapDim)-1),0).r; }
float heightLin(vec2 xs){ vec2 g=(xs-uMap.xy)/uMap.z-.5; ivec2 i=ivec2(floor(g)); vec2 f=g-floor(g);
  return mix(mix(hF(i),hF(i+ivec2(1,0)),f.x),mix(hF(i+ivec2(0,1)),hF(i+ivec2(1,1)),f.x),f.y); }
vec4 bspl(float t){ float t2=t*t,t3=t2*t; return vec4(1.-3.*t+3.*t2-t3, 4.-6.*t2+3.*t3, 1.+3.*t+3.*t2-3.*t3, t3)/6.; }
float heightCub(vec2 xs){ vec2 g=(xs-uMap.xy)/uMap.z-.5; ivec2 i=ivec2(floor(g)); vec2 f=g-floor(g);
  vec4 wx=bspl(f.x), wy=bspl(f.y); float h=0.;
  for(int y=0;y<4;y++) for(int x=0;x<4;x++) h+=hF(i+ivec2(x-1,y-1))*wx[x]*wy[y];
  return h; }
vec4 coarseAt(vec2 xs){ vec2 g=(xs-uFar.xy)/uFar.z-.5; ivec2 i=ivec2(floor(g)); vec2 f=g-floor(g); ivec2 m=ivec2(int(uFar.w)-1);
  #define CF(o) texelFetch(uCoarse,clamp(i+o,ivec2(0),m),0)
  return mix(mix(CF(ivec2(0,0)),CF(ivec2(1,0)),f.x),mix(CF(ivec2(0,1)),CF(ivec2(1,1)),f.x),f.y); }
float fineMask(vec2 xs){ vec2 a=(xs-uMap.xy)/uMap.z, b=uMapDim-a; float m=min(min(a.x,a.y),min(b.x,b.y))*uMap.z; return smoothstep(3.,34.,m); }
float groundH(vec2 xs){ float m=fineMask(xs); if(m<=0.) return coarseAt(xs).r; float h=heightLin(xs); return m>=1.?h:mix(coarseAt(xs).r,h,m); }

float softBand(float x,float e,float w){ return smoothstep(e-w,e+w,x); }

// Stylised sky, also used as the fog target so distant peaks melt into it.
vec3 skyBase(vec3 d){
  float y=d.y;
  vec3 c=mix(uHorizon,uSky,smoothstep(-.02,.24,y)); c=mix(c,uZenith,smoothstep(.16,.85,y));
  float s=sat(dot(d,uSunDir));
  c+=uSunCol*(pow(s,7.)*.10+pow(s,60.)*.16)*(1.-uNight*.6);
  return c;
}
vec3 applyFog(vec3 col, vec3 wp){
  vec3 v=wp-cameraPosition; float d=length(v); vec3 dir=v/max(d,.001);
  float f=1.-exp(-pow(d*uFogDen,1.25));
  float s=pow(sat(dot(dir,uSunDir)),5.);
  vec3 fc=mix(uFogCol,uFogSun,s*.75);
  fc=mix(fc, skyBase(vec3(dir.x,max(dir.y,.015),dir.z)), smoothstep(.55,1.,f)*.8);
  col=mix(col,fc,f);
  if(uSea.z>0.){ // sea of cloud filling the valley
    float n=texture(uNoise,wp.xz*.00042+uTime*.0006).r*.6+texture(uNoise,wp.xz*.0017-uTime*.0009).g*.4;
    float top=uSea.x+(n-.5)*uSea.y*1.5;
    float k=smoothstep(uSea.y*.16,-uSea.y*.2,wp.y-top)*uSea.z*smoothstep(120.,900.,d);
    vec3 sc=mix(uCloudShade,uCloud,softBand(n,.5,.1)); sc=mix(sc,fc,sat(f*.65));
    col=mix(col,sc,k);
  }
  return col;
}

float sunMap(vec3 wp, vec3 n){
  vec3 c=wp-uShadowC.xyz; float r=length(c.xz)/uShadowC.w;
  if(r>1.) return 1.;
  vec4 q=uShadowMat*vec4(wp+n*.03,1.); vec3 p=q.xyz*.5+.5; p.z-=.0012;
  float t=1./2048., a=0.;
  #define SH(o) textureLod(uShadowMap,p+o,0.)
  a=SH(vec3(0.))*2.+SH(vec3(t,0,0))+SH(vec3(-t,0,0))+SH(vec3(0,t,0))+SH(vec3(0,-t,0));
  return smoothstep(.12,.88,a/6.);
}
// x: terrain shadow, y: prop shadow stamps, z: ambient occlusion
vec3 bakedShade(vec2 xs){ vec2 uv=(xs-uMap.xy)/(uMap.z*uMapDim); vec3 t=texture(uShade,uv).rgb; float m=fineMask(xs);
  return mix(vec3(1.),t,m); }
float sunVisB(vec3 wp, vec3 n, vec3 b){
  float r=length(wp.xz-uShadowC.xz)/uShadowC.w;
  float stamp=softBand(b.y,.5,.22);
  return smoothstep(.15,.85,b.x)*mix(sunMap(wp,n),stamp,smoothstep(.78,.97,r));
}
float sunVis(vec3 wp, vec3 n){ return sunVisB(wp,n,bakedShade(vec2(wp.x,-wp.z))); }
// Floodlight pools for the night park. Lamps sit in a 1D table indexed by s.
vec3 lampLight(vec3 wp, vec3 n, float wrap){
  if(uNight<.5) return vec3(0.);
  float s=-wp.z, fi=(s-uLampInfo.y)/uLampInfo.x; vec3 sum=vec3(0.);
  int i0=int(floor(fi));
  for(int k=-1;k<=2;k++){ int i=i0+k; if(i<0||i>=int(uLampInfo.z)) continue;
    vec3 L=texelFetch(uLampTex,ivec2(i,0),0).xyz; vec3 aim=texelFetch(uLampTex,ivec2(i,1),0).xyz;
    vec3 d=L-wp; float r=length(d); d/=r; vec3 ax=normalize(L-aim);
    float cone=dot(d,ax); float c=smoothstep(.42,.60,cone)*.55+smoothstep(.66,.72,cone)*.45;
    float nl=sat((dot(n,d)+wrap)/(1.+wrap));
    sum+=uLampCol*c*nl*340./(90.+r*r);
  }
  return sum;
}
`;

export const TOON_GLSL = /* glsl */ `
vec3 toon(vec3 alb, vec3 N, vec3 wp, vec3 V, float vis, float soft){
  float nl=dot(N,uSunDir);
  float k=(softBand(nl,.10,soft)*.72+softBand(nl,.62,soft)*.28)*vis;
  vec3 amb=mix(uBounce*.78,uAmb,sat(N.y*.5+.5));
  vec3 c=alb*(amb*.72+uSunCol*k*.98);
  c+=alb*lampLight(wp,N,.35);
  float fr=1.-sat(dot(N,V));
  float back=sat(dot(-V,uSunDir)*.5+.5);
  c+=softBand(fr,.68,.07)*(uSunCol*vis*back*.55+uSky*.10)*(.35+alb*.65);
  return c;
}
`;

// Tileable RGBA noise: R billow fbm, G value fbm, B worley, A white-ish detail
export function makeNoiseTexture(size = 256) {
  const data = new Uint8Array(size * size * 4);
  let seed = 7;
  const rnd = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  const lattice = (n) => Float32Array.from({ length: n * n }, rnd);
  const vnoise = (lat, n, u, v) => {
    const x = u * n, y = v * n, xi = Math.floor(x), yi = Math.floor(y);
    let fx = x - xi, fy = y - yi;
    fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
    const a = lat[(yi % n) * n + (xi % n)], b = lat[(yi % n) * n + ((xi + 1) % n)];
    const c = lat[((yi + 1) % n) * n + (xi % n)], d = lat[((yi + 1) % n) * n + ((xi + 1) % n)];
    return (a + (b - a) * fx) * (1 - fy) + (c + (d - c) * fx) * fy;
  };
  const L = [4, 8, 16, 32, 64].map((n) => [lattice(n), n]);
  const L2 = [6, 12, 24, 48].map((n) => [lattice(n), n]);
  const cells = [7, 15].map((n) => ({ n, p: Array.from({ length: n * n }, () => [rnd(), rnd()]) }));
  const worley = ({ n, p }, u, v) => {
    const x = u * n, y = v * n, xi = Math.floor(x), yi = Math.floor(y);
    let m = 9;
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
      const c = p[((yi + j + n) % n) * n + ((xi + i + n) % n)];
      const dx = xi + i + c[0] - x, dy = yi + j + c[1] - y;
      m = Math.min(m, dx * dx + dy * dy);
    }
    return Math.sqrt(m);
  };
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const u = x / size, v = y / size, o = (y * size + x) * 4;
    let bil = 0, amp = 0.5, val = 0, va = 0.5;
    for (const [l, n] of L) { bil += Math.abs(vnoise(l, n, u, v) * 2 - 1) * amp; amp *= 0.5; }
    for (const [l, n] of L2) { val += vnoise(l, n, u, v) * va; va *= 0.5; }
    const w = 1 - Math.min(1, worley(cells[0], u, v) * 0.75 + worley(cells[1], u, v) * 0.35);
    data[o] = 255 * Math.min(1, bil * 1.5);
    data[o + 1] = 255 * Math.min(1, Math.max(0, (val / 0.94 - 0.5) * 1.35 + 0.5));
    data[o + 2] = 255 * Math.min(1, Math.max(0, w * 1.25));
    data[o + 3] = 255 * rnd();
  }
  return noiseTile(data, size);
}
const noiseTile = (data, size) => {
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
};

/** Slopes of the noise tile's G channel, so a shader reads a gradient in one fetch instead of
 *  differencing three. RG over a short step (snow relief), BA over a wide one (rock faces). */
export function makeNoiseSlopes(noise) {
  const n = noise.image.width, src = noise.image.data, G = new Float32Array(n * n), k = [0, 0];
  for (let i = 0; i < G.length; i++) G[i] = src[i * 4 + 1] / 255;
  const at = (x, y) => { const xi = Math.floor(x), f = x - xi; const a = G[(y % n) * n + (xi % n)]; return a + (G[(y % n) * n + ((xi + 1) % n)] - a) * f; };
  const atY = (x, y) => { const yi = Math.floor(y), f = y - yi; const a = G[(yi % n) * n + x]; return a + (G[((yi + 1) % n) * n + x] - a) * f; };
  const D = new Float32Array(n * n * 4);
  [0.012, 0.03].forEach((e, c) => { for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const o = y * n + x, a = (at(x + e * n, y) - G[o]) / e, b = (atY(x, y + e * n) - G[o]) / e; D[o * 4 + c * 2] = a; D[o * 4 + c * 2 + 1] = b; k[c] = Math.max(k[c], Math.abs(a), Math.abs(b)); } });
  const out = new Uint8Array(D.length);
  for (let i = 0; i < D.length; i++) out[i] = 128 + Math.round((D[i] / k[(i & 3) >> 1]) * 127);
  U.uNoiseGk.value.set((k[0] * 255) / 127, (k[1] * 255) / 127);
  return noiseTile(out, n);
}
