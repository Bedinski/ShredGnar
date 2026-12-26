import * as THREE from 'three';
import { U, COMMON_GLSL, TOON_GLSL } from '../core/shaderlib.js';
import { smooth, clamp } from '../core/math.js';

// The rider is sculpted from signed distance fields (one per garment), meshed
// once with surface nets and skinned to 15 bones. Overlapping garments give
// crisp seams for free, with no imported assets.
export const B = { pelvis: 0, chest: 1, head: 2, uaF: 3, faF: 4, haF: 5, uaB: 6, faB: 7, haB: 8, thF: 9, shF: 10, ftF: 11, thB: 12, shB: 13, ftB: 14 };
export const REST = {
  pelvis: [0, 0.95, 0], chest: [0, 1.28, 0], neck: [0, 1.5, 0], head: [0, 1.64, 0.01],
  hip: [0.1, 0.9, 0], knee: [0.19, 0.53, 0.02], ank: [0.26, 0.13, 0],
  sho: [0.19, 1.42, 0], elb: [0.46, 1.42, 0], han: [0.71, 1.42, 0],
};
const PART = { pants: 0, jacket: 1, glove: 2, boot: 3, helmet: 4, face: 5, lens: 6, strap: 7, hood: 8 };

const len3 = (x, y, z) => Math.sqrt(x * x + y * y + z * z);
const cone = (a, b, r1, r2) => {
  const bx = b[0] - a[0], by = b[1] - a[1], bz = b[2] - a[2], L = bx * bx + by * by + bz * bz;
  return (x, y, z) => {
    const px = x - a[0], py = y - a[1], pz = z - a[2], t = clamp((px * bx + py * by + pz * bz) / L);
    return len3(px - bx * t, py - by * t, pz - bz * t) - (r1 + (r2 - r1) * t);
  };
};
const ell = (c, r) => {
  const m = Math.min(...r);
  return (x, y, z) => {
    const k = len3((x - c[0]) / r[0], (y - c[1]) / r[1], (z - c[2]) / r[2]);
    return (k - 1) * m;
  };
};
const smin = (k, ...f) => (x, y, z) => {
  let d = f[0](x, y, z);
  for (let i = 1; i < f.length; i++) {
    const e = f[i](x, y, z), h = Math.max(k - Math.abs(d - e), 0) / k;
    d = Math.min(d, e) - h * h * k * 0.25;
  }
  return d;
};
const mirror = (f) => (x, y, z) => f(Math.abs(x), y, z);
const flat = (f, c, s) => (x, y, z) => f(x, y, (z - c) / s + c) * Math.min(1, s);

function surfaceNets(f, lo, hi, cell) {
  const nx = Math.ceil((hi[0] - lo[0]) / cell) + 1, ny = Math.ceil((hi[1] - lo[1]) / cell) + 1, nz = Math.ceil((hi[2] - lo[2]) / cell) + 1;
  const v = new Float32Array(nx * ny * nz), id = new Int32Array(nx * ny * nz).fill(-1), at = (i, j, k) => i + nx * (j + ny * k);
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) v[at(i, j, k)] = f(lo[0] + i * cell, lo[1] + j * cell, lo[2] + k * cell);
  const pos = [], nor = [], idx = [];
  const E = [[0, 1], [0, 2], [0, 4], [1, 3], [1, 5], [2, 3], [2, 6], [3, 7], [4, 5], [4, 6], [5, 7], [6, 7]];
  const c = new Float32Array(8);
  for (let k = 0; k < nz - 1; k++) for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
    let mask = 0;
    for (let q = 0; q < 8; q++) { c[q] = v[at(i + (q & 1), j + ((q >> 1) & 1), k + (q >> 2))]; if (c[q] < 0) mask |= 1 << q; }
    if (mask === 0 || mask === 255) continue;
    let x = 0, y = 0, z = 0, n = 0;
    for (const [a, b] of E) if (((mask >> a) & 1) !== ((mask >> b) & 1)) {
      const t = c[a] / (c[a] - c[b]);
      x += (a & 1) + t * ((b & 1) - (a & 1)); y += ((a >> 1) & 1) + t * (((b >> 1) & 1) - ((a >> 1) & 1)); z += (a >> 2) + t * ((b >> 2) - (a >> 2)); n++;
    }
    const px = lo[0] + (i + x / n) * cell, py = lo[1] + (j + y / n) * cell, pz = lo[2] + (k + z / n) * cell, e = 0.004;
    const gx = f(px + e, py, pz) - f(px - e, py, pz), gy = f(px, py + e, pz) - f(px, py - e, pz), gz = f(px, py, pz + e) - f(px, py, pz - e), gl = len3(gx, gy, gz) || 1;
    id[at(i, j, k)] = pos.length / 3;
    pos.push(px, py, pz); nor.push(gx / gl, gy / gl, gz / gl);
  }
  const quad = (a, b, c2, d, flip) => { if (a < 0 || b < 0 || c2 < 0 || d < 0) return; if (flip) idx.push(a, c2, b, a, d, c2); else idx.push(a, b, c2, a, c2, d); };
  for (let k = 1; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
    const s = v[at(i, j, k)] < 0;
    if (s !== v[at(i + 1, j, k)] < 0) quad(id[at(i, j - 1, k - 1)], id[at(i, j, k - 1)], id[at(i, j, k)], id[at(i, j - 1, k)], !s);
    if (s !== v[at(i, j + 1, k)] < 0) quad(id[at(i - 1, j, k - 1)], id[at(i, j, k - 1)], id[at(i, j, k)], id[at(i - 1, j, k)], s);
    if (s !== v[at(i, j, k + 1)] < 0) quad(id[at(i - 1, j - 1, k)], id[at(i, j - 1, k)], id[at(i, j, k)], id[at(i - 1, j, k)], !s);
  }
  return { pos, nor, idx };
}

function weights(part, x, y) {
  const F = x >= 0, ax = Math.abs(x);
  if (part === PART.pants) {
    const th = smooth(0.96, 0.8, y), sh = smooth(0.6, 0.46, y), sF = smooth(-0.035, 0.035, x);
    if (sh > 0) return [F ? B.thF : B.thB, 1 - sh, F ? B.shF : B.shB, sh, 0, 0];
    return [B.pelvis, 1 - th, B.thF, th * sF, B.thB, th * (1 - sF)];
  }
  if (part === PART.jacket) {
    const arm = smooth(0.13, 0.25, ax) * smooth(1.24, 1.34, y);
    if (arm > 0.001) {
      const e = smooth(0.4, 0.52, ax);
      if (e > 0) return [F ? B.uaF : B.uaB, 1 - e, F ? B.faF : B.faB, e, 0, 0];
      return [B.chest, 1 - arm, F ? B.uaF : B.uaB, arm, 0, 0];
    }
    const c = smooth(0.96, 1.22, y);
    return [B.pelvis, 1 - c, B.chest, c, 0, 0];
  }
  if (part === PART.glove) return [F ? B.haF : B.haB, 1, 0, 0, 0, 0];
  if (part === PART.boot) { const s = smooth(0.2, 0.3, y); return [F ? B.ftF : B.ftB, 1 - s, F ? B.shF : B.shB, s, 0, 0]; }
  if (part === PART.hood) { const h = smooth(1.46, 1.58, y); return [B.chest, 1 - h * 0.6, B.head, h * 0.6, 0, 0]; }
  if (part === PART.face) { const h = smooth(1.46, 1.56, y); return [B.chest, 1 - h, B.head, h, 0, 0]; }
  return [B.head, 1, 0, 0, 0, 0];
}

/** k scales the sculpting cell: 1.3 is still finer than a pixel in play, 2.6 is one shadow-map texel. */
export function buildRiderGeometry(k = 1.3) {
  const R = REST, C = 0.0165;
  const pants = smin(0.07, ell([0, 0.93, -0.005], [0.17, 0.12, 0.135]), mirror(cone([0.095, 0.88, 0], [0.185, 0.54, 0.02], 0.112, 0.094)), mirror(cone([0.185, 0.54, 0.02], [0.255, 0.23, 0], 0.092, 0.098)), mirror(cone([0.25, 0.24, 0.0], [0.257, 0.2, 0.005], 0.102, 0.108)));
  const torso = flat(cone([0, 0.99, 0], [0, 1.34, 0], 0.172, 0.182), 0, 0.8);
  const hem = flat(cone([0, 0.9, 0], [0, 0.97, 0], 0.196, 0.186), 0, 0.84);
  const jacket = smin(0.055, torso, hem, mirror(cone([0.05, 1.41, -0.005], [0.18, 1.415, 0], 0.1, 0.088)), mirror(cone([0.18, 1.42, 0], [0.45, 1.42, 0], 0.086, 0.073)), mirror(cone([0.45, 1.42, 0], [0.64, 1.42, 0], 0.074, 0.066)), mirror(cone([0.62, 1.42, 0], [0.645, 1.42, 0], 0.07, 0.074)));
  const glove = smin(0.03, mirror(ell([0.735, 1.42, 0], [0.085, 0.05, 0.062])), mirror(cone([0.69, 1.42, 0.045], [0.735, 1.425, 0.085], 0.026, 0.023)));
  const duck = (f, a) => (x, y, z) => { const dx = x - 0.26, c = Math.cos(a), s = Math.sin(a); return f(0.26 + dx * c - z * s, y, dx * s + z * c); };
  const bootOne = smin(0.05, cone([0.26, 0.075, -0.07], [0.26, 0.062, 0.13], 0.072, 0.06), cone([0.26, 0.1, -0.03], [0.255, 0.27, -0.01], 0.078, 0.084));
  const boot = (x, y, z) => Math.max(x >= 0 ? duck(bootOne, 0.24)(x, y, z) : duck(bootOne, -0.14)(-x, y, z), 0.004 - y);
  const hc = [0, 1.71, -0.008];
  const helmet = smin(0.03, (x, y, z) => Math.max(len3(x * 1.02, (y - hc[1]) * 0.98, (z - hc[2]) * 0.93) - 0.158, -((y - 1.672) * 0.86 - (z - 0.02) * 0.52)), mirror(ell([0.132, 1.645, -0.012], [0.032, 0.066, 0.058])));
  const face = smin(0.05, ell([0, 1.64, 0.018], [0.112, 0.13, 0.118]), cone([0, 1.44, -0.005], [0, 1.54, 0], 0.092, 0.082));
  const lens = (x, y, z) => Math.max(ell([0, 1.678, 0.06], [0.122, 0.053, 0.092])(x, y, z), 0.05 - z);
  const strap = (x, y, z) => Math.max(len3(x * 1.02, (y - hc[1]) * 0.98, (z - hc[2]) * 0.93) - 0.1645, Math.abs(y - 1.69 + z * 0.12) - 0.02, z - 0.1);
  const hood = smin(0.05, ell([0, 1.475, -0.098], [0.135, 0.075, 0.075]), ell([0, 1.51, -0.02], [0.128, 0.045, 0.105]));
  const list = [
    [PART.pants, pants, [-0.42, 0.06, -0.2], [0.42, 1.1, 0.2], C], [PART.jacket, jacket, [-0.76, 0.66, -0.24], [0.76, 1.56, 0.24], C],
    [PART.glove, glove, [-0.86, 1.33, -0.1], [0.86, 1.51, 0.15], 0.013], [PART.boot, boot, [-0.42, -0.03, -0.2], [0.42, 0.4, 0.26], C],
    [PART.helmet, helmet, [-0.2, 1.52, -0.22], [0.2, 1.92, 0.2], 0.0125], [PART.face, face, [-0.16, 1.32, -0.14], [0.16, 1.81, 0.17], 0.0135],
    [PART.lens, lens, [-0.15, 1.6, 0.01], [0.15, 1.76, 0.18], 0.0095], [PART.strap, strap, [-0.2, 1.63, -0.21], [0.2, 1.76, 0.14], 0.0095],
    [PART.hood, hood, [-0.19, 1.36, -0.21], [0.19, 1.6, 0.13], 0.014],
  ];
  const P = [], N = [], I = [], W = [], K = [], X = [];
  for (const [part, f, lo, hi, cell] of list) {
    const m = surfaceNets(f, lo, hi, cell * k), o = P.length / 3;
    for (let i = 0; i < m.pos.length; i += 3) {
      P.push(m.pos[i], m.pos[i + 1], m.pos[i + 2]); N.push(m.nor[i], m.nor[i + 1], m.nor[i + 2]);
      const w = weights(part, m.pos[i], m.pos[i + 1]);
      I.push(w[0], w[2], w[4]); W.push(w[1], w[3], w[5]); K.push(part);
    }
    for (const q of m.idx) X.push(q + o);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
  g.setAttribute('aBi', new THREE.Float32BufferAttribute(I, 3));
  g.setAttribute('aBw', new THREE.Float32BufferAttribute(W, 3));
  g.setAttribute('aPart', new THREE.Float32BufferAttribute(K, 1));
  g.setIndex(X);
  return g;
}

export function buildBoardGeometry() {
  const P = [], N = [], U2 = [], X = [], HL = 0.81, n = 56, m = 8;
  const wid = (x) => { const a = Math.abs(x); const side = 0.124 + 0.024 * Math.pow(a / 0.62, 2); if (a < 0.6) return side; const t = (a - 0.6) / (HL - 0.6); return side * Math.sqrt(Math.max(0, 1 - Math.pow(t, 2.4))); };
  const lift = (x) => { const a = Math.abs(x); return (a > 0.56 ? 0.105 * Math.pow((a - 0.56) / (HL - 0.56), 1.8) : 0) + 0.004 * Math.max(0, 1 - a / 0.5); };
  for (const top of [1, 0]) {
    const o = P.length / 3;
    for (let i = 0; i <= n; i++) for (let j = 0; j <= m; j++) {
      const u = Math.sin(((i / n) * 2 - 1) * Math.PI / 2 * 0.999), x = (0.45 * ((i / n) * 2 - 1) + 0.55 * u) * HL, z = ((j / m) * 2 - 1) * wid(x);
      const sl = (lift(x + 0.01) - lift(x - 0.01)) / 0.02, l = Math.hypot(sl, 1);
      P.push(x, lift(x) + (top ? 0.022 : 0), z); N.push(((top ? -1 : 1) * sl) / l, (top ? 1 : -1) / l, 0); U2.push(x, z / 0.15, top);
    }
    for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) {
      const a = o + i * (m + 1) + j, b = a + m + 1;
      if (top) X.push(a, a + 1, b, a + 1, b + 1, b); else X.push(a, b, a + 1, a + 1, b, b + 1);
    }
  }
  // side wall
  for (const sgn of [1, -1]) {
    const o = P.length / 3;
    for (let i = 0; i <= n; i++) {
      const u = Math.sin(((i / n) * 2 - 1) * Math.PI / 2 * 0.999), x = (0.45 * ((i / n) * 2 - 1) + 0.55 * u) * HL, z = sgn * wid(x);
      for (const h of [0, 0.022]) { P.push(x, lift(x) + h, z); N.push(Math.pow(Math.abs(x) / HL, 8) * Math.sign(x), 0, sgn); U2.push(x, sgn, 2); }
    }
    for (let i = 0; i < n; i++) { const a = o + i * 2; if (sgn > 0) X.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); else X.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  }
  const box = (c, h, rot, tilt) => {
    const q = new THREE.BoxGeometry(h[0] * 2, h[1] * 2, h[2] * 2); q.rotateX(tilt || 0); q.rotateY(rot); q.translate(...c);
    const o = P.length / 3, a = q.attributes;
    for (let i = 0; i < a.position.count; i++) { P.push(a.position.getX(i), a.position.getY(i), a.position.getZ(i)); N.push(a.normal.getX(i), a.normal.getY(i), a.normal.getZ(i)); U2.push(0, 0, 3); }
    for (const k of q.index.array) X.push(k + o);
  };
  for (const [x, a] of [[0.26, 0.24], [-0.26, -0.14]]) {
    box([x, 0.034, 0], [0.066, 0.012, 0.125], a); box([x - Math.sin(a) * 0.115, 0.13, -0.115], [0.062, 0.1, 0.012], a, -0.14);
    box([x + Math.sin(a) * 0.05, 0.135, 0.055], [0.082, 0.02, 0.03], a, 0.5);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
  g.setAttribute('aUv', new THREE.Float32BufferAttribute(U2, 3));
  g.setIndex(X);
  return g;
}

const SKIN = `attribute vec3 aBi, aBw; attribute float aPart; uniform mat4 uBones[15]; varying vec3 vN, vW, vR; varying float vP;
  mat4 skin(){ return uBones[int(aBi.x)]*aBw.x+uBones[int(aBi.y)]*aBw.y+uBones[int(aBi.z)]*aBw.z; }`;

export function makeRiderMaterials() {
  const bones = { value: Array.from({ length: 15 }, () => new THREE.Matrix4()) };
  const pal = { value: Array.from({ length: 10 }, () => new THREE.Color()) };
  const uOut = { value: new THREE.Color(0x0d1530) }, uFade = { value: 0 };
  const body = new THREE.ShaderMaterial({
    uniforms: { ...U, uBones: bones, uPal: pal, uFade },
    vertexShader: `${SKIN} void main(){ mat4 m=skin(); vec4 w=m*vec4(position,1.); vW=w.xyz; vN=mat3(m)*normal; vR=position; vP=aPart; gl_Position=projectionMatrix*viewMatrix*w; }`,
    fragmentShader: `${COMMON_GLSL} ${TOON_GLSL} uniform vec3 uPal[10]; uniform float uFade; varying vec3 vN,vW,vR; varying float vP;
      void main(){ int p=int(vP+.5); vec3 a=uPal[p]; vec3 N=normalize(vN); vec3 V=normalize(cameraPosition-vW);
        if(uFade>0.&&fract(gl_FragCoord.x*.5+gl_FragCoord.y*.25)<uFade*.6) discard;
        float aw=max(fwidth(vR.y),.002)*.7;
        if(p==1){ float ax=abs(vR.x); float yk=vR.y-1.19-.10*ax; float band=smoothstep(-aw,aw,yk)*(1.-smoothstep(-aw,aw,yk-.135))*step(ax,.235); a=mix(a,uPal[9],band);
          float sl=smoothstep(.505,.505+aw,ax)*(1.-smoothstep(.565,.565+aw,ax)); a=mix(a,uPal[9],sl); 
          a*=1.-.16*smoothstep(.006,.003,abs(vR.x))*step(0.,vR.z)*step(ax,.2); a*=1.-.10*(1.-smoothstep(.0,.012,abs(vR.y-.93))); }
        if(p==0) a*=1.-.18*(1.-smoothstep(.0,.010,abs(vR.y-.33)))-.10*(1.-smoothstep(.0,.008,abs(vR.y-.72)));
        if(p==4){ float st=smoothstep(.024+aw,.024,abs(vR.x))*step(1.72,vR.y); a=mix(a,uPal[1],st); }
        float vis=sunVis(vW,N); vec3 c=toon(a,N,vW,V,vis,.05);
        if(p==6){ vec3 r=reflect(-V,N); vec3 sk=mix(uHorizon,uZenith,smoothstep(-.1,.6,r.y)); float s=pow(sat(dot(r,uSunDir)),40.); 
          float st=softBand(fract(vR.x*4.+vR.y*5.+.1),.5,.03)*.25; c=a*(.30+.55*sk+st)+sk*.18+uSunCol*s*2.*vis; }
        gl_FragColor=vec4(applyFog(c,vW),0.); }`,
  });
  const line = new THREE.ShaderMaterial({
    uniforms: { ...U, uBones: bones, uOut, uFade }, side: THREE.BackSide,
    vertexShader: `${SKIN} void main(){ mat4 m=skin(); vec4 w=m*vec4(position,1.); vec3 n=normalize(mat3(m)*normal); float d=length(cameraPosition-w.xyz); w.xyz+=n*clamp(d*.00115,.004,.022); vW=w.xyz; vN=n; vR=position; vP=aPart; gl_Position=projectionMatrix*viewMatrix*w; }`,
    fragmentShader: `${COMMON_GLSL} uniform vec3 uOut; uniform float uFade; varying vec3 vW; void main(){ if(uFade>0.&&fract(gl_FragCoord.x*.5+gl_FragCoord.y*.25)<uFade*.6) discard; gl_FragColor=vec4(applyFog(mix(uOut,uAmb*.35,.4),vW),0.); }`,
  });
  const depth = new THREE.ShaderMaterial({ uniforms: { uBones: bones }, vertexShader: `${SKIN} void main(){ gl_Position=projectionMatrix*viewMatrix*(skin()*vec4(position,1.)); }`, fragmentShader: `void main(){ gl_FragColor=vec4(1.); }`, side: THREE.DoubleSide });

  const bu = { uA: { value: new THREE.Color() }, uB: { value: new THREE.Color() }, uFlex: { value: 0 }, uFade };
  const BV = `attribute vec3 aUv; uniform float uFlex; varying vec3 vU, vN, vW; vec3 bend(vec3 p){ p.y+=uFlex*(p.x*p.x-.07); return p; }`;
  const board = new THREE.ShaderMaterial({
    uniforms: { ...U, ...bu },
    vertexShader: `${BV} void main(){ vU=aUv; vec4 w=modelMatrix*vec4(bend(position),1.); vW=w.xyz; vN=mat3(modelMatrix)*normal; gl_Position=projectionMatrix*viewMatrix*w; }`,
    fragmentShader: `${COMMON_GLSL} ${TOON_GLSL} uniform vec3 uA,uB; varying vec3 vU,vN,vW;
      void main(){ vec3 a; float x=vU.x,z=vU.y; float aw=max(fwidth(x),.001);
        if(vU.z>2.5) a=vec3(.045,.05,.075);
        else if(vU.z>1.5) a=vec3(.05,.055,.09);
        else if(vU.z>.5){ float d=x+z*.09; float k=smoothstep(-aw,aw,sin(d*13.+.6)-.1+abs(x)*.6); a=mix(uA,uB,k); float c=length(vec2(x,z*.15)); a=mix(a,uB,smoothstep(.075+aw,.075,c)); a=mix(a,uA,smoothstep(.045+aw,.045,c)); }
        else { float k=smoothstep(-aw,aw,sin((abs(x)-abs(z)*.07)*24.)); a=mix(uB,uA,k*step(.30,abs(x))); float l=smoothstep(.17+aw,.17,abs(x))*smoothstep(.55,.5,abs(z)); a=mix(a,uA,l); }
        vec3 N=normalize(vN); vec3 V=normalize(cameraPosition-vW); vec3 c=toon(a,N,vW,V,sunVis(vW,N),.05);
        vec3 r=reflect(-V,N); c+=uSunCol*pow(sat(dot(r,uSunDir)),50.)*.5; gl_FragColor=vec4(applyFog(c,vW),0.); }`,
  });
  const boardLine = new THREE.ShaderMaterial({
    uniforms: { ...U, ...bu, uOut }, side: THREE.BackSide,
    vertexShader: `${BV} void main(){ vec4 w=modelMatrix*vec4(bend(position),1.); vec3 n=normalize(mat3(modelMatrix)*(normal+vec3(sign(position.x)*.4*smoothstep(.6,.8,abs(position.x)),0.,sign(position.z)*.5))); float d=length(cameraPosition-w.xyz); w.xyz+=n*clamp(d*.0011,.004,.02); vW=w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }`,
    fragmentShader: `${COMMON_GLSL} uniform vec3 uOut; varying vec3 vW; void main(){ gl_FragColor=vec4(applyFog(mix(uOut,uAmb*.35,.4),vW),0.); }`,
  });
  const boardDepth = new THREE.ShaderMaterial({ uniforms: bu, vertexShader: `${BV} void main(){ gl_Position=projectionMatrix*viewMatrix*modelMatrix*vec4(bend(position),1.); }`, fragmentShader: `void main(){ gl_FragColor=vec4(1.); }`, side: THREE.DoubleSide });
  const scarf = new THREE.ShaderMaterial({
    uniforms: { ...U, uCol: { value: new THREE.Color() } }, side: THREE.DoubleSide,
    vertexShader: `varying vec3 vW; varying vec2 vU; attribute vec2 aUv; void main(){ vU=aUv; vW=position; gl_Position=projectionMatrix*viewMatrix*vec4(position,1.); }`,
    fragmentShader: `${COMMON_GLSL} ${TOON_GLSL} uniform vec3 uCol; varying vec3 vW; varying vec2 vU; void main(){ vec3 V=normalize(cameraPosition-vW); vec3 N=normalize(cross(dFdx(vW),dFdy(vW))); if(dot(N,V)<0.) N=-N;
      vec3 a=uCol*(1.-.22*step(.5,fract(vU.x*4.5))*step(.35,vU.x)); gl_FragColor=vec4(applyFog(toon(a,N,vW,V,sunVis(vW,N),.10),vW),0.); }`,
  });
  return { bones, pal, uFade, body, line, depth, board, boardLine, boardDepth, bu, scarf };
}
export { PART };
