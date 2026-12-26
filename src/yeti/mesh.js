import * as THREE from 'three';
import { U, COMMON_GLSL, TOON_GLSL } from '../core/shaderlib.js';
import { clamp, smooth } from '../core/math.js';
import { cone, ell, len3, mirror, smin, surfaceNets } from '../core/sculpt.js';

// The yeti, sculpted like the rider: distance fields meshed once and skinned.
// Fur is rows of shingled tufts pushed out of the body, so it shows in the
// outline as well as the shading. The face is drawn in the shader, which lets
// it look around, blink, grin and laugh without any extra geometry.
// Bones 13 and 14 are his two snowballs: in his hands, in the air, or shrunk away.
export const YB = { hips: 0, chest: 1, head: 2, uaL: 3, faL: 4, haL: 5, uaR: 6, faR: 7, haR: 8, legL: 9, ftL: 10, legR: 11, ftR: 12, ball: 13 };
/** Rest pose: arms straight out, facing +Z, his left on +X. */
export const YR = { hips: [0, 0.72, 0], chest: [0, 1.05, 0], neck: [0, 1.5, 0], sho: [0.34, 1.37, 0], elb: [0.8, 1.37, 0], wri: [1.16, 1.37, 0], hip: [0.25, 0.52, 0], ank: [0.27, 0.16, 0], ball: [0, -3, 0] };
const PART = { fur: 0, skin: 1, horn: 2, hat: 3, band: 4, scarf: 5, eye: 6, ball: 7, dark: 8 };

const tri = (x) => { x -= Math.floor(x); return x < 0.5 ? x * 2 : 2 - x * 2; };
/** How far along a tuft this point is: 0 at the roots, 1 at the tip. `a` in turns around the limb, rows hang from multiples of h down y. */
function tuft(a, y, n, h) {
  let best = 0; const k0 = Math.ceil(y / h);
  for (let k = k0; k < k0 + 2; k++) {
    const q = a * n + k * 0.618, i = ((Math.floor(q) % n) + n) % n, rnd = Math.sin(i * 12.99 + k * 7.23) * 0.5 + 0.5;
    const t = (k * h - y) / (h * (0.74 + tri(q) * (0.4 + 0.95 * rnd)));
    if (t <= 1 && t > best) best = t;
  }
  return best;
}

const TAU = Math.PI * 2, body = smin(0.2, ell([0, 0.92, 0.02], [0.61, 0.56, 0.54]), ell([0, 1.3, 0], [0.42, 0.36, 0.37]), ell([0, 1.8, 0], [0.45, 0.42, 0.4]));
const leg = cone([0.25, 0.54, 0], [0.27, 0.24, 0.01], 0.2, 0.2), arm = smin(0.05, cone([0.32, 1.37, 0], [0.8, 1.37, 0], 0.155, 0.13), cone([0.8, 1.37, 0], [1.1, 1.37, 0], 0.13, 0.165));
let tip = 0; // the last fur() call's tuft position, for colouring
function fur(x, y, z) {
  const ax = Math.abs(x), t1 = tuft(Math.atan2(x, z) / TAU, y, 16, 0.2), t2 = ax > 0.3 ? tuft(Math.atan2(y - 1.37, z) / TAU, -ax, 8, 0.17) : 0;
  const face = smooth(0.02, 0.16, z) * smooth(1.49, 1.59, y) * smooth(2.13, 2.03, y) * smooth(0.38, 0.3, ax);
  const b = body(x, y, z), l = leg(ax, y, z), d0 = Math.min(b, l) - Math.max(0, 0.1 - Math.abs(b - l)) ** 2 * 2.5;
  const d1 = d0 - t1 * 0.066 * (1 - face), d2 = arm(ax, y, z) - t2 * 0.05, h = Math.max(0.14 - Math.abs(d1 - d2), 0) / 0.14;
  tip = d1 < d2 ? t1 : t2;
  return Math.max(Math.min(d1, d2) - h * h * 0.035, 0.05 - y);
}

function parts() {
  const face = smin(0.07, ell([0, 1.785, 0.19], [0.33, 0.295, 0.3]), ell([0, 1.67, 0.32], [0.22, 0.14, 0.195]));
  const ear = mirror(ell([0.465, 1.9, 0.02], [0.08, 0.11, 0.06]));
  const hand = mirror(smin(0.045, ell([1.3, 1.37, 0], [0.145, 0.08, 0.135]), ...[-0.09, 0, 0.09].map((z) => cone([1.39, 1.37, z], [1.56 - Math.abs(z) * 0.4, 1.37, z * 1.35], 0.054, 0.05)), cone([1.25, 1.37, 0.09], [1.35, 1.38, 0.235], 0.05, 0.046)));
  const footOne = smin(0.05, ell([0.28, 0.11, 0.08], [0.165, 0.115, 0.24]), ...[-0.1, 0, 0.1].map((x) => ell([0.285 + x, 0.085, 0.315 - Math.abs(x) * 0.35], [0.066, 0.066, 0.075])));
  const foot = (x, y, z) => Math.max(footOne(Math.abs(x), y, z), 0.005 - y);
  const horn = mirror(smin(0.04, cone([0.29, 2.08, -0.02], [0.47, 2.18, -0.02], 0.085, 0.066), cone([0.47, 2.18, -0.02], [0.53, 2.39, -0.02], 0.064, 0.016)));
  const rim = (y, z) => y - 2.09 - z * 0.16;
  const hat = (x, y, z) => Math.max(ell([0, 2.05, -0.02], [0.4, 0.37, 0.365])(x, y, z), -rim(y, z));
  const cuff = (x, y, z) => { const r = Math.hypot(x / 1.09, z + 0.02) - 0.372, q = rim(y, z) - 0.02; return Math.hypot(Math.max(Math.abs(r) - 0.012, 0), Math.max(Math.abs(q) - 0.03, 0)) - 0.037; };
  const pom = (x, y, z) => len3(x - 0.03, y - 2.5, z + 0.06) - 0.115 - 0.016 * Math.sin(x * 48) * Math.sin(y * 48) * Math.sin(z * 48);
  const wrap = (x, y, z) => { const r = Math.hypot(x, z * 1.08) - 0.42, q = y - 1.485 + z * 0.12; return Math.hypot(r * 0.9, q * 0.8) - 0.09; };
  const tail = (x, y, z) => { const q = clamp((1.48 - y) / 0.5), zc = 0.47 + Math.sin(q * 2.0) * 0.12, xc = 0.17 + q * 0.07; return len3(Math.max(Math.abs(x - xc) - 0.062, 0), Math.max(Math.abs(y - 1.23) - 0.23, 0), z - zc) - 0.032; };
  const eye = mirror(ell([0.128, 1.88, 0.42], [0.1, 0.125, 0.078]));
  const brow = mirror(cone([0.06, 2.045, 0.44], [0.195, 2.06, 0.395], 0.032, 0.025)), nose = ell([0, 1.758, 0.5], [0.058, 0.04, 0.042]);
  const lump = (x, y, z) => len3(x, y + 3, z) - 0.2 - 0.012 * Math.sin(x * 31 + 1) * Math.sin(y * 29) * Math.sin(z * 33 + 2);
  return [ // part, field, bounds, cell, and the coarsest cell that still shows it
    [PART.fur, fur, [-1.34, 0.02, -0.68], [1.34, 2.3, 0.68], 0.04, 1], [PART.skin, face, [-0.36, 1.46, -0.02], [0.36, 2.1, 0.57], 0.028, 1], [PART.skin, ear, [-0.58, 1.75, -0.08], [0.58, 2.05, 0.12], 0.03, 1],
    [PART.skin, hand, [-1.66, 1.25, -0.24], [1.66, 1.49, 0.32], 0.0265, 0.05], [PART.skin, foot, [-0.5, -0.03, -0.2], [0.5, 0.26, 0.42], 0.032, 1],
    [PART.horn, horn, [-0.6, 1.95, -0.14], [0.6, 2.45, 0.1], 0.026, 0.045], [PART.hat, hat, [-0.45, 1.95, -0.45], [0.45, 2.47, 0.4], 0.036, 1], [PART.band, cuff, [-0.5, 1.95, -0.5], [0.5, 2.27, 0.46], 0.029, 0.042], [PART.band, pom, [-0.13, 2.33, -0.22], [0.19, 2.67, 0.1], 0.027, 1],
    [PART.scarf, wrap, [-0.6, 1.3, -0.58], [0.6, 1.68, 0.58], 0.036, 1], [PART.scarf, tail, [0.04, 0.92, 0.36], [0.38, 1.54, 0.68], 0.026, 0.034],
    [PART.eye, eye, [-0.26, 1.73, 0.32], [0.26, 2.03, 0.53], 0.021, 0.034], [PART.dark, brow, [-0.25, 1.99, 0.34], [0.25, 2.11, 0.5], 0.0175, 0.022], [PART.dark, nose, [-0.09, 1.7, 0.44], [0.09, 1.82, 0.56], 0.016, 0.024],
    [PART.ball, lump, [-0.24, -3.24, -0.24], [0.24, -2.76, 0.24], 0.045, 1],
  ];
}

/** Up to three bones for a point of the rest pose. */
function weights(part, x, y, z) {
  const L = x >= 0, ax = Math.abs(x);
  if (part === PART.fur) {
    const a = smooth(0.3, 0.54, ax) * smooth(1.04, 1.2, y) * smooth(1.62, 1.53, y);
    if (a > 0.001) { const e = smooth(0.69, 0.91, ax); return e > 0 ? [L ? YB.uaL : YB.uaR, 1 - e, L ? YB.faL : YB.faR, e, 0, 0] : [YB.chest, 1 - a, L ? YB.uaL : YB.uaR, a, 0, 0]; }
    const g = smooth(0.56, 0.3, y); if (g > 0) { const s = smooth(-0.07, 0.07, x); return [YB.hips, 1 - g, YB.legL, g * s, YB.legR, g * (1 - s)]; }
    const h = smooth(1.45, 1.68, y); if (h > 0) return [YB.chest, 1 - h, YB.head, h, 0, 0];
    const c = smooth(0.72, 1.2, y); return [YB.hips, 1 - c, YB.chest, c, 0, 0];
  }
  if (part === PART.scarf) return z > 0.3 && y < 1.4 ? [YB.chest, 1, 0, 0, 0, 0] : [YB.chest, 0.62, YB.head, 0.38, 0, 0];
  if (part === PART.skin && y < 0.6) return [L ? YB.ftL : YB.ftR, 1, 0, 0, 0, 0];
  if (part === PART.skin && ax > 1) return [L ? YB.haL : YB.haR, 1, 0, 0, 0, 0];
  return [YB.head, 1, 0, 0, 0, 0];
}

/** k scales the cell size: 1 up close, more for the version seen from far off and by the shadow map. */
export function buildYetiGeometry(k = 1) {
  const P = [], N = [], I = [], W = [], K = [], F = [], X = [];
  for (const [part, f, lo, hi, cell, most] of parts()) {
    const m = surfaceNets(f, lo, hi, Math.min(cell * k, most), part === PART.fur ? { e: 0.012, slack: 0.1 } : { e: 0.004 });
    for (let copy = 0; copy < (part === PART.ball ? 2 : 1); copy++) {
      const o = P.length / 3;
      for (let i = 0; i < m.pos.length; i += 3) {
        const x = m.pos[i], y = m.pos[i + 1], z = m.pos[i + 2], w = part === PART.ball ? [YB.ball + copy, 1, 0, 0, 0, 0] : weights(part, x, y, z);
        P.push(x, y, z); N.push(m.nor[i], m.nor[i + 1], m.nor[i + 2]); I.push(w[0], w[2], w[4]); W.push(w[1], w[3], w[5]); K.push(part);
        let t = 0, flex = 0; // colour along the tuft, and how loosely it hangs
        if (part === PART.fur) { fur(x, y, z); t = tip; flex = 0.1 + tip * 0.3; } else if (part === PART.scarf) flex = clamp((1.46 - y) / 0.5) ** 2 * 1.5; else if (part === PART.band && y > 2.34) flex = 0.8;
        F.push(t, flex);
      }
      for (const q of m.idx) X.push(q + o);
    }
  }
  const g = new THREE.BufferGeometry(), set = (n, a, s) => g.setAttribute(n, new THREE.Float32BufferAttribute(a, s));
  set('position', P, 3); set('normal', N, 3); set('aBi', I, 3); set('aBw', W, 3); set('aPart', K, 1); set('aFur', F, 2); g.setIndex(X);
  return g;
}

const SKIN = `attribute vec3 aBi, aBw; attribute float aPart; attribute vec2 aFur; uniform mat4 uBones[15]; uniform vec3 uJig, uBrow; uniform float uT; varying vec3 vN, vW, vR; varying float vP, vF;
  vec4 skin(){ mat4 m=uBones[int(aBi.x)]*aBw.x+uBones[int(aBi.y)]*aBw.y+uBones[int(aBi.z)]*aBw.z; vec3 p=position;
    if(aPart>7.5&&p.y>1.95) p.y+=uBrow.x+abs(p.x)*uBrow.y; // eyebrows
    vec4 w=m*vec4(p,1.); vN=normalize(mat3(m)*normal); vR=position; vP=aPart; vF=aFur.x;
    w.xyz+=uJig*aFur.y+vec3(sin(uT*5.+position.y*9.+position.x*4.),0.,cos(uT*4.3+position.y*8.))*.022*aFur.y; return w; }`;
// passing right by the lens: thin out like the trees do
const NEAR = `{ float cd=length(cameraPosition-vW); if(cd<4.5&&fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))>smoothstep(1.2,4.5,cd)) discard; }`;

export function makeYetiMaterials() {
  const u = {
    uBones: { value: Array.from({ length: 15 }, () => new THREE.Matrix4()) }, uPal: { value: Array.from({ length: 10 }, () => new THREE.Color()) }, uJig: { value: new THREE.Vector3() }, uT: { value: 0 },
    uBrow: { value: new THREE.Vector3() }, uLook: { value: new THREE.Vector2() }, uLid: { value: 0 }, uSquint: { value: 0 }, uOpen: { value: 0 }, uGrin: { value: 1 },
  };
  const pal = u.uPal.value; pal[0].set(0xf1f6ff); pal[1].set(0x7fa9f2); pal[2].set(0xf6dfb4); pal[6].set(0xffffff); pal[7].set(0xf6f9ff); pal[8].set(0x27408c); pal[9].set(0xa9c1f2);
  const bodyM = new THREE.ShaderMaterial({
    uniforms: { ...U, ...u },
    vertexShader: `${SKIN} void main(){ vec4 w=skin(); vW=w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }`,
    fragmentShader: `${COMMON_GLSL} ${TOON_GLSL} uniform vec3 uPal[10]; uniform vec2 uLook; uniform float uLid,uSquint,uOpen,uGrin; varying vec3 vN,vW,vR; varying float vP,vF;
      void main(){ ${NEAR} int p=int(vP+.5); vec3 a=uPal[p]; vec3 N=normalize(vN), V=normalize(cameraPosition-vW); float aw=max(fwidth(vR.y),.0015)*.8;
        if(p==0){ float n=texture(uNoise,vec2(atan(vR.x,vR.z)*1.6+vR.x*.7,vR.y*.5)).g; a=mix(uPal[9],a,smoothstep(.02,.42,vF+(n-.5)*.3)); }
        else if(p==1){
          if(vR.y>1.45&&abs(vR.x)<.62){ // the face
            float bl=length(vec2(abs(vR.x)-.24,(vR.y-1.745)*1.25)); a=mix(a,vec3(.93,.38,.50),.55*smoothstep(.075,.035,bl));
            float w=.13+.045*uGrin, x=vR.x/w, y=vR.y-1.69, up=uGrin*.05*x*x, gap=uOpen*.135*(1.-x*x), in1=smoothstep(1.+aw/w,1.-aw/w,abs(x))*step(.2,vR.z);
            float m=smoothstep(up+.009+aw,up+.009-aw,y)*smoothstep(up-gap-.009-aw,up-gap-.009+aw,y)*in1; vec3 mc=vec3(.10,.018,.075);
            mc=mix(mc,vec3(.86,.22,.30),smoothstep(.0,.012,up-gap*.52-.006-y+.03*x*x)*step(.2,uOpen));
            a=mix(a,mc,m); float fx=abs(abs(x)-.56)/.17, fg=smoothstep(-aw,aw,.046*(1.-fx)-(up-y))*step(y,up+.002)*step(fx,1.)*in1; a=mix(a,vec3(1.),fg); }
          else if(vR.y<.6) a=mix(a,a*.72,smoothstep(.05,.02,vR.y)); // soles
          else a=mix(a,a*.8,smoothstep(1.345,1.325,vR.y)*smoothstep(.115,.1,length(vec2(abs(vR.x)-1.31,vR.z)))); } // palm pads
        else if(p==2) a*=1.-.22*smoothstep(.45,.55,fract(vR.y*16.+abs(vR.x)*6.));
        else if(p==3) a*=1.-.13*smoothstep(.35,.65,abs(fract(atan(vR.x,vR.z+.02)*3.5)-.5)*2.);
        else if(p==5){ float s=vR.z>.3&&vR.y<1.4?vR.y*7.:atan(vR.x,vR.z)*2.; a=mix(a,uPal[4],smoothstep(.62,.66,fract(s))*smoothstep(1.,.96,fract(s))); }
        float vis=sunVis(vW,N); vec3 c;
        if(p==6){ vec2 e=vec2(vR.x-sign(vR.x)*.128,vR.y-1.88)/vec2(.1,.125); vec2 q=e-uLook*vec2(.34,.36)+vec2(sign(vR.x)*.12,0.); float ew=max(fwidth(e.y),.01);
          a=mix(a,vec3(.028,.032,.085),smoothstep(.56+ew,.56-ew,length(q))); a=mix(a,vec3(1.),smoothstep(.17+ew,.17-ew,length(q-vec2(.19,.23)))+.8*smoothstep(.09+ew,.09-ew,length(q+vec2(.2,.2))));
          float lid=1.05-uLid*2.1-e.x*e.x*.15, low=-1.12+uSquint*1.25-e.x*e.x*.35*uSquint, sk=max(smoothstep(lid-ew,lid+ew,e.y),smoothstep(low+ew,low-ew,e.y));
          vec3 lc=mix(uPal[1]*.94,vec3(.05,.07,.2),smoothstep(.1,.05,min(abs(e.y-lid),abs(e.y-low)))); c=mix(a*(uAmb*.55+uSunCol*.42*max(vis,.45)+uNight*.22),toon(lc,N,vW,V,vis,.08),sk); }
        else c=toon(a,N,vW,V,vis,p==0?.10:.05)+a*(uAmb*.30+uHorizon*.20)*(1.-.65*vis); // a little fill, since he mostly has the sun behind him
        gl_FragColor=vec4(applyFog(c,vW),0.); }`,
  });
  const line = new THREE.ShaderMaterial({
    uniforms: { ...U, ...u }, side: THREE.BackSide,
    vertexShader: `${SKIN} void main(){ vec4 w=skin(); float d=length(cameraPosition-w.xyz); w.xyz+=vN*clamp(d*.0016,.006,.11); vW=w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }`,
    fragmentShader: `${COMMON_GLSL} varying vec3 vW; void main(){ ${NEAR} gl_FragColor=vec4(applyFog(mix(vec3(.006,.014,.055),uAmb*.35,.4),vW),0.); }`,
  });
  const depth = new THREE.ShaderMaterial({ uniforms: u, side: THREE.DoubleSide, vertexShader: `${SKIN} void main(){ vec4 w=skin(); vW=w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }`, fragmentShader: `void main(){ gl_FragColor=vec4(1.); }` });
  return { u, body: bodyM, line, depth };
}
