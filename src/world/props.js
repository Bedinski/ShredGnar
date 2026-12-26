import * as THREE from 'three';
import { U, COMMON_GLSL, TOON_GLSL } from '../core/shaderlib.js';
import { clamp, lerp, rng, smooth } from '../core/math.js';
import { Builder, birchGeometry, pineGeometry, rockGeometry } from './geo.js';
import { INST_GLSL, Scatter } from './scatter.js';

const GRADE = { blue: 0x1f6fd6, black: 0x14161d, double: 0x14161d, park: 0xf28a1c };

function propMaterials() {
  const uni = { ...U, uSnowy: { value: 0.4 }, uTintA: { value: new THREE.Color() }, uTintB: { value: new THREE.Color() }, uWindV: { value: new THREE.Vector3() }, uInst: { value: null } };
  const V = `attribute vec3 aCol; attribute vec2 aSnow; uniform vec3 uWindV;
    #ifdef SCATTER
    ${INST_GLSL}
    #endif
    varying vec3 vN,vW,vC; varying vec2 vS; varying float vV; varying vec3 vL;
    vec4 place(){ vL=position; vV=0.; vec4 w;
      #ifdef SCATTER
        iLoad(); w=vec4(iPos(position),1.); vN=normalize(iDir(normal)); vV=iB.w;
        #ifdef SWAY
          float hh=max(position.y,0.); float ph=uTime*1.7+vV*30.+w.x*.1; w.xyz+=(uWindV*.02+vec3(sin(ph)*.02,0.,cos(ph*.8)*.02))*hh*hh*iA.w*.55;
        #endif
      #else
        #ifdef USE_INSTANCING
          mat4 im=modelMatrix*instanceMatrix;
        #else
          mat4 im=modelMatrix;
        #endif
        w=im*vec4(position,1.); vN=normalize(mat3(im)*normal);
      #endif
      return w; }`;
  const mk = (defs, frag, extra = {}) => new THREE.ShaderMaterial({ uniforms: uni, defines: defs, vertexShader: `uniform float uTime; ${V} void main(){ vC=aCol; vS=aSnow; vec4 w=place(); vW=w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }`, fragmentShader: `${COMMON_GLSL} ${TOON_GLSL} uniform float uSnowy; uniform vec3 uTintA,uTintB; varying vec3 vN,vW,vC; varying vec2 vS; varying float vV; varying vec3 vL; void main(){ { float cd=length(cameraPosition-vW); if(cd<9.&&fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))>smoothstep(2.5,9.,cd)) discard; } vec3 V=normalize(cameraPosition-vW); vec3 N=normalize(vN); ${frag} }`, ...extra });
  const tree = mk({ SCATTER: 1, SWAY: 1 }, `
      float n=texture(uNoise,vec2(vL.x*2.3+vL.z*1.7+vV*3.,vL.y*2.6+vV)).g; float n2=texture(uNoise,vec2(vL.x-vL.z,vL.y)*5.).b;
      vec3 g=mix(uTintA,uTintB,vV)*max(vC.r,0.); vec3 a= vC.r<0.? vec3(.10,.065,.055) : g;
      float sn=0.; if(vS.x>=0.&&vC.r>=0.){ float e=vS.x+(n-.5)*.75+(n2-.5)*.25; float th=1.-uSnowy-(vV-.5)*.18; float w=max(fwidth(e),.03); sn=smoothstep(th-w,th+w,e); }
      a=mix(a,vec3(.93,.95,.985),sn); N=normalize(N+vec3(n-.5,0.,n2-.5)*.5);
      float vis=sunVis(vW,N); vec3 c=toon(a,N,vW,V,vis,.09); gl_FragColor=vec4(applyFog(c,vW),1.);`);
  // three separate materials, one per way of being drawn: sharing one makes three.js re-resolve its program every frame
  const propFs = `vec3 a=vC; float n=texture(uNoise,vW.xz*.35).g; float sn=smoothstep(.52,.60,N.y+(n-.5)*.4)*vS.x; a=mix(a,vec3(.93,.95,.985),sn);
      float vis=sunVis(vW,N); vec3 c=toon(a,N,vW,V,vis,.05); c=mix(c,vC*(1.4+uNight*2.2),vS.y); gl_FragColor=vec4(applyFog(c,vW),1.);`, two = { side: THREE.DoubleSide };
  const prop = mk({}, propFs, two), chair = mk({}, propFs, two), birch = mk({ SCATTER: 1 }, propFs, two);
  const rock = mk({ SCATTER: 1 }, `float n=texture(uNoise,vW.xz*.11+vW.y*.07).g; float n2=texture(uNoise,vec2(vW.x*.2+vW.z*.13,vW.y*.33)).r; vec3 a=mix(uTintA,uTintB,smoothstep(.35,.6,n2));
      float sn=smoothstep(.34,.44,N.y+(n-.5)*.5); a=mix(a,vec3(.93,.95,.985),sn); vec3 c=toon(a,N,vW,V,sunVis(vW,N),.05); gl_FragColor=vec4(applyFog(c,vW),1.);`);
  rock.uniforms = { ...uni, uTintA: { value: new THREE.Color() }, uTintB: { value: new THREE.Color() } };
  const line = new THREE.ShaderMaterial({ uniforms: uni, defines: { SCATTER: 1, SWAY: 1 }, side: THREE.BackSide,
    vertexShader: `uniform float uTime; ${V} void main(){ vC=aCol; vS=aSnow; vec4 w=place(); float d=length(cameraPosition-w.xyz); w.xyz+=vN*min(d*.0011,.045)*step(.0,aCol.r); vW=w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }`,
    fragmentShader: `${COMMON_GLSL} varying vec3 vW; void main(){ float cd=length(cameraPosition-vW); if(cd<9.&&fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))>smoothstep(2.5,9.,cd)) discard; gl_FragColor=vec4(applyFog(mix(vec3(.012,.02,.055),uAmb*.4,.45),vW),1.); }` });
  const depthV = (d) => new THREE.ShaderMaterial({ uniforms: uni, defines: d, side: THREE.DoubleSide, vertexShader: `uniform float uTime; ${V} void main(){ vC=aCol; vS=aSnow; gl_Position=projectionMatrix*viewMatrix*place(); }`, fragmentShader: `void main(){ gl_FragColor=vec4(1.); }` });
  return { uni, tree, prop, chair, birch, rock, line, depthTree: depthV({ SCATTER: 1, SWAY: 1 }), depthScatter: depthV({ SCATTER: 1 }), depth: depthV({}) };
}

function textTexture(lines, bg, fg, w = 1024, h = 160) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d'); g.fillStyle = bg; g.fillRect(0, 0, w, h); g.fillStyle = fg; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.font = `900 ${h * 0.74}px "Big Shoulders Display", Impact, sans-serif`; g.fillText(lines, w / 2, h * 0.55, w * 0.92);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}

export class Props {
  constructor() {
    this.group = new THREE.Group();
    this.m = propMaterials();
    const r = rng(5);
    const M = this.m, hi = [pineGeometry(7, 8, r), pineGeometry(6, 9, r)], mid = [pineGeometry(4, 4, r), pineGeometry(4, 5, r)], rocks = [rockGeometry(r), rockGeometry(r), rockGeometry(r)], far = pineGeometry(3, 6, rng(3), true);
    this.scatter = new Scatter([
      ...hi.map((g, i) => ({ hi: g, mid: mid[i], far, mat: M.tree, line: M.line, depth: M.depthTree })),
      { hi: birchGeometry(rng(8), true), mid: birchGeometry(rng(8), false), far: birchGeometry(rng(8), false, true), mat: M.birch, depth: M.depthScatter },
      ...rocks.map((g) => ({ hi: g, mat: M.rock, depth: M.depthScatter })),
    ]);
    M.uni.uInst = this.scatter.uInst; for (const k of ['tree', 'birch', 'rock', 'line', 'depthTree', 'depthScatter']) M[k].uniforms.uInst = this.scatter.uInst;
    this.shadow = new THREE.Group(); // what the shadow map draws
    this.view = new THREE.Frustum(); this.sun = new THREE.Frustum(); this._m = new THREE.Matrix4();
    this.lampTex = null; this.disposables = [];
  }

  clear() {
    for (const o of this.disposables) o.dispose?.();
    this.disposables = [];
    this.chairs?.dispose();
    this.group.clear(); this.shadow.clear();
    this.group.add(this.scatter.group); this.shadow.add(this.scatter.shadow);
  }

  build(def, terrain) {
    this.clear();
    const R = rng(def.seed * 977 + 3), T = terrain, L = def.length, ld = def.light;
    this.def = def; this.colliders = new Map(); this.rails = [];
    const stamps = [];
    const u = this.m.uni; u.uSnowy.value = def.trees.snowy; u.uTintA.value.set(def.trees.tint[0]); u.uTintB.value.set(def.trees.tint[1]);
    this.m.rock.uniforms.uTintA.value.set(ld.rock); this.m.rock.uniforms.uTintB.value.set(ld.rockLit);
    const collide = (x, s, r, top, kind) => { const k = Math.floor(s / 8) * 4096 + Math.floor(x / 8) + 2048; if (!this.colliders.has(k)) this.colliders.set(k, []); this.colliders.get(k).push({ x, s, r, top, kind }); };
    const blocked = (x, s, pad) => {
      for (const f of T.features) {
        const dx = x - f.x, ds = s - f.s, dl = dx * f.dx + ds * f.ds, dc = Math.abs(dx * f.ds - ds * f.dx);
        if (f.t === 'dome') { if (Math.hypot(dl, dc) < f.w * 0.9 + pad) return true; continue; }
        const w = (f.t === 'drop' ? 6 : f.t === 'rail' ? 2 : f.t === 'roller' ? 0 : f.w) + pad, run = (f.len || 10) + (f.deck || 0) + (f.land || 0);
        if (dl > -16 && dl < run + 26 && dc < w) return true;
      }
      return false;
    };

    this.blocked = blocked;

    // --- floodlights ------------------------------------------------------
    const B0 = new Builder(); // static scenery, merged
    if (ld.night) {
      const sp = 40, s0 = -6, n = Math.ceil((L + 90) / sp), data = new Float32Array(n * 2 * 4);
      for (let i = 0; i < n; i++) {
        const s = s0 + i * sp, a = T.at(s), sd = i & 1 ? 1 : -1, x = a.c + sd * (a.w + 3.4), y = T.height(x, s), H = 11.5;
        data.set([x - sd * 0.7, y + H, -s, 0], i * 4);
        const ax = a.c - sd * a.w * 0.12, as = s + 9; data.set([ax, T.height(ax, as), -as, 0], (n + i) * 4);
        const yaw = Math.atan2(ax - x, -as + s);
        B0.paint(0x3b4664).at(x, y - 1, -s).cyl(0.13, 0.08, H + 1, 7);
        B0.paint(0x2a3350).at(x, y + H, -s, yaw).box(1.5, 0.1, 0.12, 0, 0, 0.15);
        for (const k of [-0.5, 0, 0.5]) { B0.paint(0x232b45).at(x, y + H, -s, yaw, 0.6).box(0.42, 0.34, 0.16, k, 0, 0.34); B0.paint(ld.lamp, 0, 1).at(x, y + H, -s, yaw, 0.6).box(0.35, 0.27, 0.02, k, 0, 0.43); }
        B0.paint(0xf28a1c).at(x, y, -s).cyl(0.26, 0.26, 1.5, 8);
        collide(x, s, 0.22, y + H, 'pole');
      }
      this.lampTex?.dispose();
      const t = (this.lampTex = new THREE.DataTexture(data, n, 2, THREE.RGBAFormat, THREE.FloatType)); t.needsUpdate = true;
      U.uLampTex.value = t; U.uLampInfo.value.set(sp, s0, n, 0); U.uLampCol.value.set(ld.lamp);
      this._lampCones(data, n, ld);
    }

    // --- forest -----------------------------------------------------------
    const pines = [[], []], birch = [], rocks = [[], [], []], cell = 4.3, tr = def.trees;
    const nz = (x, s) => Math.sin(x * 0.043 + def.seed) * Math.cos(s * 0.037 - def.seed) + 0.6 * Math.sin(x * 0.11 + s * 0.083) + 0.35 * Math.sin(s * 0.19 - x * 0.07);
    const g = {};
    for (let s = -60; s < L + 170; s += cell) {
      const a = T.at(s);
      for (let x = -226; x < 226; x += cell) {
        const px = x + R() * cell * 0.95, ps = s + R() * cell * 0.95, d = Math.abs(px - a.c), q = d - a.w, pick = R(), kind = R(), sz = R();
        if (q < tr.gladeFrom) { if (!(tr.gladeFrom < 0) || true) continue; }
        if (s > L + 10 && q < 34) continue;
        let den = 0.40 * tr.density * smooth(-1.1, 0.7, nz(px, ps)) * lerp(0.45, 1, smooth(0, 16, q)) * (1 - 0.72 * smooth(60, 190, q));
        if (q < 0) den = 0.055 * tr.density * smooth(5, 11, d); // glades inside the run
        else if (q < 4 && tr.gladeFrom >= 0) den *= 0.5;
        if (pick > den) { if (pick > 0.9955 - (tr.density < 0.3 ? 0.006 : 0) && q > 3) { T.sample(px, ps, g); if (!blocked(px, ps, 3)) { const r = 0.5 + sz * sz * 2.4; rocks[Math.floor(kind * 3)].push([px, g.h - r * 0.22, ps, r, kind * 6.28]); collide(px, ps, r * 0.8, g.h + r * 0.55, 'rock'); stamps.push({ x: px, s: ps, h: r * 0.8, r: r * 0.95, kind: 1 }); } } continue; }
        T.sample(px, ps, g);
        if (g.y < 0.66 || blocked(px, ps, 3.2)) continue;
        const isB = kind < tr.birch, H = isB ? 6.5 + sz * 4.5 : (5.2 + sz * 7.5) * (tr.density < 0.3 ? 0.72 : 1) * (q < 0 ? 0.85 : 1), rot = R() * 6.28, vr = R();
        (isB ? birch : pines[vr < 0.5 ? 0 : 1]).push([px, g.h - 0.1, ps, H, rot, R()]);
        collide(px, ps, (isB ? 0.017 : 0.026) * H + 0.05, g.h + H * 0.9, 'tree');
        stamps.push(isB ? { x: px, s: ps, h: H, r: 0.16, kind: 2 } : { x: px, s: ps, h: H, r: H * 0.225, kind: 0 });
      }
    }
    this.treeCount = pines[0].length + pines[1].length + birch.length;
    const wood = (l) => l.map((t) => [t[0], t[1], t[2], t[3], t[4], 0.86 + t[5] * 0.34, t[5]]);
    this.scatter.build([...[...pines, birch].map(wood), ...rocks.map((l) => l.map((t) => [t[0], t[1], t[2], t[3], t[4], 1, 0.5]))]);

    // --- rails, boxes, logs ----------------------------------------------
    for (const f of T.features.filter((q) => q.t === 'rail')) {
      const n = 12, h0 = 0.72; let A = T.height(f.x, f.s) + h0, E = T.height(f.x + f.dx * f.len, f.s + f.ds * f.len) + h0, add = 0;
      for (let i = 0; i <= n; i++) { const k = i / n; add = Math.max(add, T.height(f.x + f.dx * f.len * k, f.s + f.ds * f.len * k) + 0.45 - lerp(A, E, k)); }
      A += add; E += add;
      const a = new THREE.Vector3(f.x, A, -f.s), b = new THREE.Vector3(f.x + f.dx * f.len, E, -(f.s + f.ds * f.len)), d = b.clone().sub(a), len = d.length(); d.normalize();
      this.rails.push({ ax: a.x, ay: a.y, az: a.z, dx: d.x, dy: d.y, dz: d.z, len, kind: f.kind });
      const m = new THREE.Matrix4().lookAt(b, a, new THREE.Vector3(0, 1, 0)).setPosition(a), o = def.outfit;
      if (f.kind === 'log') {
        B0.paint(0x6b4a3a, 0.9).mat(m); const lg = new THREE.CylinderGeometry(0.24, 0.30, len + 1, 9, 6); lg.rotateX(Math.PI / 2); lg.translate(0, -0.27, len / 2); B0.add(lg);
        B0.paint(0xd9b48c); const cap = new THREE.CylinderGeometry(0.25, 0.25, 0.04, 9); cap.rotateX(Math.PI / 2); cap.translate(0, -0.27, len + 0.51); B0.add(cap); cap.translate(0, 0, -len - 1.02); B0.add(cap);
        for (let i = 0; i < 3; i++) B0.paint(0x5a3d32, 0.7).mat(m).bar([0.1, -0.3, len * (0.3 + 0.25 * i)], [(i & 1 ? -1 : 1) * 0.7, 0.0 - 0.35, len * (0.36 + 0.25 * i)], 0.05, 5);
      } else {
        const box = f.kind === 'box', w = box ? 0.62 : 0.1;
        B0.paint(box ? o.boardA : 0xd4dbea, 0).mat(m).box(w, box ? 0.16 : 0.1, len, 0, box ? -0.08 : -0.05, len / 2);
        if (box) { B0.paint(o.boardB).box(0.05, 0.03, len, 0.31, 0, len / 2); B0.box(0.05, 0.03, len, -0.31, 0, len / 2); }
        else { B0.paint(o.boardA); for (const e of [0.5, len - 0.5]) B0.box(0.12, 0.12, 0.7, 0, -0.05, e); }
        for (let i = 0; i <= 3; i++) { const k = (i + 0.35) / 3.7, p = a.clone().addScaledVector(d, len * k), y = T.height(p.x, -p.z) - 0.3; B0.paint(0x4a5570).at().bar([p.x, y, p.z], [p.x, p.y - 0.1, p.z], 0.05, 6); }
      }
    }
    // --- kicker dye lines & flags ----------------------------------------
    const D = new Builder(), dye = ld.night ? 0xff4fae : 0x1c6fe0;
    for (const f of T.features) {
      if (f.t === 'kicker') {
        const pt = (dl, dc, up = 0.03) => { const x = f.x + f.dx * dl + f.ds * dc, s = f.s + f.ds * dl - f.dx * dc; return [x, T.height(x, s) + up, -s]; };
        const strip = (fn, n) => { for (let i = 0; i < n; i++) { const [a, b] = fn(i / n), [c, d] = fn((i + 1) / n); D.quad(a, b, d, c); } };
        D.paint(dye).at();
        strip((k) => { const c = lerp(-f.w, f.w, k); return [pt(f.len - 1.05, c), pt(f.len - 0.72, c)]; }, 12);
        for (const sd of [-1, 1]) strip((k) => { const l = lerp(f.len * 0.25, f.len - 0.72, k); return [pt(l, sd * f.w - 0.11), pt(l, sd * f.w + 0.11)]; }, 14);
        for (const sd of [-1, 1]) { const p = pt(f.len - 0.4, sd * (f.w + 1.2), 0); B0.paint(0xe8ecf5).at(p[0], p[1] - 0.3, p[2]).cyl(0.03, 0.02, 2.1, 5); B0.paint(def.outfit.jacket).at(p[0], p[1] + 1.42, p[2], Math.atan2(f.dx, f.ds) * -1).box(0.02, 0.34, 0.55, 0, 0, 0.29); }
      } else if (f.t === 'drop') {
        for (const sd of [-1, 1]) for (const k of [0, 1]) { const dc = sd * f.w * (0.28 + 0.2 * k), x = f.x + f.dx * (f.len - 9) + f.ds * dc, s = f.s + f.ds * (f.len - 9) - f.dx * dc, y = T.height(x, s); B0.paint(0x1a1c26).at(x, y - 0.3, -s).cyl(0.035, 0.035, 1.9, 5); B0.paint(k ? 0xffd23d : 0x14161d).at(x, y + 1.45, -s).box(0.5, 0.34, 0.03); }
      }
    }
    if (D.P.length) { const dg = D.build(), dm = this.m.prop; const me = new THREE.Mesh(dg, this._decal || (this._decal = Object.assign(dm.clone(), { uniforms: dm.uniforms, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -6 }))); me.frustumCulled = false; me.renderOrder = 4; this.group.add(me); this.disposables.push(dg); }

    // --- piste markers ----------------------------------------------------
    if (def.snow.groom > 0.2) for (let s = 40; s < L - 20; s += 44) for (const sd of [-1, 1]) {
      const a = T.at(s), x = a.c + sd * (a.w + 1.6); if (blocked(x, s, 2)) continue; const y = T.height(x, s);
      B0.paint(sd > 0 ? 0xff7a2f : 0xf4f6fb).at(x, y - 0.3, -s).cyl(0.035, 0.035, 2.1, 6); B0.paint(GRADE[def.grade]).at(x, y + 1.62, -s).box(0.34, 0.34, 0.03, 0, 0, 0);
    }
    this._lift(B0, def, T, collide);
    this._landmarks(B0, def, T, collide, stamps);
    this._statics(B0.build());
    terrain.stampShadows(stamps);
  }

  /** All fixed scenery is one mesh. Triangles are sorted down the hill, so both passes can draw just the stretch they need. */
  _statics(g) {
    const P = g.attributes.position.array, I = g.index.array, n = I.length / 3, s = new Float32Array(n), order = new Uint32Array(n), out = new Uint32Array(I.length);
    for (let i = 0; i < n; i++) { s[i] = -(P[I[i * 3] * 3 + 2] + P[I[i * 3 + 1] * 3 + 2] + P[I[i * 3 + 2] * 3 + 2]) / 3; order[i] = i; }
    order.sort((a, b) => s[a] - s[b]);
    order.forEach((t, i) => { for (let k = 0; k < 3; k++) out[i * 3 + k] = I[t * 3 + k]; });
    g.setIndex(new THREE.BufferAttribute(out, 1)); this.sortS = Float32Array.from(order, (t) => s[t]);
    const c = new THREE.BufferGeometry(); c.setAttribute('position', g.attributes.position); c.setAttribute('normal', g.attributes.normal); c.setAttribute('aCol', g.attributes.aCol); c.setAttribute('aSnow', g.attributes.aSnow); c.setIndex(g.index);
    this.gStatic = g; this.gCast = c;
    for (const [geo, mat, to] of [[g, this.m.prop, this.group], [c, this.m.depth, this.shadow]]) { const m = new THREE.Mesh(geo, mat); m.frustumCulled = false; m.renderOrder = 1; to.add(m); }
    this.disposables.push(g, c);
  }
  _stretch(g, from, to) { const S = this.sortS, find = (v) => { let a = 0, b = S.length; while (a < b) { const m = (a + b) >> 1; if (S[m] < v) a = m + 1; else b = m; } return a; }, a = find(from), b = find(to); g.setDrawRange(a * 3, (b - a) * 3); }

  _lampCones(data, n, ld) {
    const g = new THREE.BufferGeometry(), P = [], K = [], seg = 14;
    for (let i = 0; i < n; i++) {
      const a = new THREE.Vector3().fromArray(data, i * 4), b = new THREE.Vector3().fromArray(data, (n + i) * 4), d = b.clone().sub(a), len = d.length() * 0.94; d.normalize();
      const x = new THREE.Vector3(0, 1, 0).cross(d).normalize(), y = d.clone().cross(x), rr = len * 0.52, c = a.clone().addScaledVector(d, len);
      for (let j = 0; j < seg; j++) { const t0 = (j / seg) * 6.2832, t1 = ((j + 1) / seg) * 6.2832; const p = (t) => c.clone().addScaledVector(x, Math.cos(t) * rr).addScaledVector(y, Math.sin(t) * rr); for (const [q, k] of [[a, 0], [p(t0), 1], [p(t1), 1]]) { P.push(q.x, q.y, q.z); K.push(k); } }
    }
    g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('aK', new THREE.Float32BufferAttribute(K, 1)); g.computeVertexNormals();
    const m = this.coneMat || (this.coneMat = new THREE.ShaderMaterial({ uniforms: U, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
      vertexShader: `attribute float aK; varying float vK; varying vec3 vW,vN; void main(){ vK=aK; vW=position; vN=normal; gl_Position=projectionMatrix*viewMatrix*vec4(position,1.); }`,
      fragmentShader: `${COMMON_GLSL} varying float vK; varying vec3 vW,vN; void main(){ vec3 V=normalize(cameraPosition-vW); float d=length(cameraPosition-vW); float f=abs(dot(V,normalize(vN))); float a=pow(max(0.,1.-vK),1.7)*smoothstep(.0,.7,f)*.075*smoothstep(3.,14.,d)*exp(-d*.004); a*=.7+.6*texture(uNoise,vW.xy*.05+uTime*.01).g; gl_FragColor=vec4(uLampCol*a,0.); }` }));
    const me = new THREE.Mesh(g, m); me.frustumCulled = false; me.renderOrder = 9; this.group.add(me); this.disposables.push(g);
  }

  _lift(B0, def, T, collide) {
    const L = def.length, pts = [], sp = 92;
    for (let s = 30; s <= L + 40; s += sp) { const a = T.at(s), x = a.c + (a.w + 21), y = T.height(x, s); pts.push(new THREE.Vector3(x, y + 9.4, -s)); collide(x, s, 0.42, y + 10, 'pole'); }
    pts.forEach((p, i) => {
      const y = p.y - 9.4; B0.paint(0x56627e).at(p.x, y - 1.5, p.z).cyl(0.36, 0.22, 11, 9); B0.paint(0x3f4964, 0.6).at(p.x, p.y, p.z).box(4.6, 0.26, 0.34);
      for (const sd of [-1, 1]) B0.paint(0x2c3348).at(p.x + sd * 2.1, p.y - 0.06, p.z).box(0.16, 0.26, 1.9);
      B0.paint(0xff8a2f).at(p.x, y, p.z).cyl(0.52, 0.52, 1.7, 9);
    });
    this.liftPts = pts;
    const seg = []; for (let i = 0; i < pts.length - 1; i++) for (const sd of [-1, 1]) { const N = 7; for (let j = 0; j < N; j++) for (const k of [j / N, (j + 1) / N]) { const p = pts[i].clone().lerp(pts[i + 1], k); p.x += sd * 2.1; p.y -= Math.sin(k * Math.PI) * 1.7; seg.push(p.x, p.y + 0.1, p.z); } }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(seg, 3));
    const lm = this.lineMat || (this.lineMat = new THREE.ShaderMaterial({ uniforms: U, vertexShader: `varying vec3 vW; void main(){ vW=position; gl_Position=projectionMatrix*viewMatrix*vec4(position,1.); }`, fragmentShader: `${COMMON_GLSL} varying vec3 vW; void main(){ gl_FragColor=vec4(applyFog(vec3(.03,.04,.07)+uAmb*.1,vW),1.); }` }));
    const me = new THREE.LineSegments(g, lm); me.frustumCulled = false; me.renderOrder = 1; this.group.add(me); this.disposables.push(g);
    const c = new Builder(), col = def.outfit.jacket;
    c.paint(0x2e3650).at().bar([0, 0.1, 0], [0, -2.0, 0.12], 0.04, 5); c.paint(0x2e3650).box(1.9, 0.07, 0.07, 0, -2.0, 0.12); for (const x of [-0.95, 0.95]) c.bar([x, -2.0, 0.12], [x, -2.75, 0.1], 0.035, 5);
    c.paint(col, 0.8).box(1.9, 0.09, 0.55, 0, -2.75, -0.12); c.paint(col).box(1.9, 0.55, 0.07, 0, -2.42, 0.16); c.paint(0x2e3650).box(1.7, 0.05, 0.05, 0, -3.15, -0.62);
    const cg = c.build(); this.disposables.push(cg);
    this.nCh = Math.min(230, Math.floor((L * 2) / 26)); const im = (this.chairs = new THREE.InstancedMesh(cg, this.m.chair, this.nCh)); im.instanceMatrix.setUsage(THREE.DynamicDrawUsage); im.frustumCulled = false; im.renderOrder = 1; this.group.add(im);
  }

  _banner(text, bg, fg, w, h, m) {
    const t = textTexture(text, bg, fg, 1024, Math.round((1024 * h) / w)), g = new THREE.PlaneGeometry(w, h);
    const mt = new THREE.ShaderMaterial({ uniforms: { ...U, uT: { value: t } }, side: THREE.DoubleSide, vertexShader: `varying vec2 vU; varying vec3 vW,vN; void main(){ vU=uv; vec4 w=modelMatrix*vec4(position,1.); vW=w.xyz; vN=mat3(modelMatrix)*normal; gl_Position=projectionMatrix*viewMatrix*w; }`,
      fragmentShader: `${COMMON_GLSL} ${TOON_GLSL} uniform sampler2D uT; varying vec2 vU; varying vec3 vW,vN; void main(){ vec2 u=vU; if(!gl_FrontFacing) u.x=1.-u.x; vec3 a=texture(uT,u).rgb; vec3 c=a*(uAmb*.75+uSunCol*.62)+a*uNight*.9; gl_FragColor=vec4(applyFog(c,vW),1.); }` });
    const me = new THREE.Mesh(g, mt); me.applyMatrix4(m); me.renderOrder = 1; this.group.add(me); this.disposables.push(t, g, mt);
  }

  _landmarks(B, def, T, collide, stamps) {
    const L = def.length, o = def.outfit, hex = (c) => '#' + new THREE.Color(c).getHexString();
    const yawAt = (s) => -Math.atan(T.at(s).tan);
    // start hut + gate
    { const s = 7, a = T.at(s), y = T.height(a.c, s), yw = yawAt(s), w = 6.2;
      for (const sd of [-1, 1]) { const x = a.c + sd * w, h = T.height(x, s); B.paint(o.pants).at(x, h - 0.6, -s).cyl(0.17, 0.15, y + 5.9 - h, 8); collide(x, s, 0.18, h + 6, 'pole'); }
      B.paint(o.jacket2, 0.9).at(a.c, y + 5.3, -s, yw).box(w * 2 + 0.6, 0.16, 0.3, 0, 0.66, 0);
      this._banner(def.name.toUpperCase(), hex(o.jacket), hex(o.jacket2), w * 2 - 0.4, 1.25, new THREE.Matrix4().makeRotationY(yw).setPosition(a.c, y + 5.2, -s)); }
    // finish arch
    { const s = L, a = T.at(s), y = T.height(a.c, s), yw = yawAt(s), w = 11;
      for (const sd of [-1, 1]) { const x = a.c + sd * w, h = T.height(x, s); B.paint(o.jacket).at(x, h - 0.5, -s, yw).box(1.3, y + 7.4 - h, 1.1, 0, (y + 7.4 - h) / 2, 0); collide(x, s, 0.8, h + 7, 'pole'); }
      B.paint(o.jacket, 1).at(a.c, y + 6.4, -s, yw).box(w * 2 + 1.3, 1.7, 1.1);
      this._banner('FINISH', hex(o.jacket2), hex(o.pants), 9, 1.35, new THREE.Matrix4().makeRotationY(yw).multiply(new THREE.Matrix4().makeTranslation(0, 0, 0.62)).premultiply(new THREE.Matrix4().makeTranslation(a.c, y + 6.4, -s))); }
    // chalets in the run-out
    const chalet = (x, s, yaw, sc, wood) => {
      const y = T.height(x, s) - 0.4; const at = () => B.at(x, y, -s, yaw, 0, 0, sc);
      B.paint(0x8c8794, 0.4); at().box(9, 2.4, 7, 0, 0.6, 0); B.paint(wood); at().box(8.6, 3.4, 6.6, 0, 3.4, 0); B.paint(new THREE.Color(wood).multiplyScalar(0.72)); at().box(9.6, 0.18, 1.5, 0, 2.0, 4.0); at().box(9.6, 0.7, 0.08, 0, 2.6, 4.7);
      const roof = (yy, th, c, sn, ov) => { const g = new THREE.BufferGeometry(), W = 5.6 + ov, D = 5 + ov, H = 3.3; const P = [[-W, yy, -D], [W, yy, -D], [W, yy, D], [-W, yy, D], [0, yy + H, -D], [0, yy + H, D]].map((p) => p); const q = (a, b, c2, d) => { B.paint(c, sn); at().quad(a, b, c2, d); }; const up = (p) => [p[0], p[1] + th, p[2]];
        q(up(P[3]), up(P[5]), up(P[4]), up(P[0])); q(up(P[2]), up(P[1]), up(P[4]), up(P[5])); q(P[3], up(P[3]), up(P[0]), P[0]); q(P[1], up(P[1]), up(P[2]), P[2]); q(P[3], P[5], up(P[5]), up(P[3])); q(P[5], P[2], up(P[2]), up(P[5])); q(P[0], up(P[0]), up(P[4]), P[4]); q(P[4], up(P[4]), up(P[1]), P[1]); g.dispose(); };
      roof(4.9, 0.25, 0x4a2f2a, 0, 0); roof(5.15, 0.62, 0xf3f6fd, 1, 0.12);
      B.paint(wood); at().quad([-4.3, 5.1, 3.3], [4.3, 5.1, 3.3], [0, 7.7, 3.3], [0, 7.7, 3.3]); at().quad([-4.3, 5.1, -3.3], [4.3, 5.1, -3.3], [0, 7.7, -3.3], [0, 7.7, -3.3]);
      B.paint(0xffc463, 0, 1); for (const wx of [-2.9, -0.95, 0.95, 2.9]) { at().box(1.05, 1.15, 0.06, wx, 3.6, 3.32); at().box(1.05, 1.15, 0.06, wx, 3.6, -3.32); } at().box(1.2, 1.0, 0.06, 0, 5.9, 3.34);
      B.paint(0x7d7684, 0.9); at().box(0.8, 2.2, 0.8, 2.3, 7.4, -1); collide(x, s, 4.6 * sc, y + 7, 'hut'); stamps.push({ x, s, h: 6 * sc, r: 4.6 * sc, kind: 1 });
    };
    const e = T.at(L + 40), wood = { bluebird: 0x9a5b3a, yukimori: 0x5b4650, colduloup: 0x7a4a34, revontuli: 0x7d3b3b }[def.id];
    chalet(e.c - 30, L + 52, 0.5, 1.15, wood); chalet(e.c + 34, L + 62, -0.55, 1.35, wood); chalet(e.c + 6, L + 104, 0.05, 1.6, wood); chalet(e.c - 52, L + 88, 0.7, 1.1, wood);

    if (def.id === 'yukimori') {
      const torii = (s, k) => { const a = T.at(s), y = T.height(a.c, s), yw = yawAt(s), R = 0xd8412f, w = 5.4 * k; 
        for (const sd of [-1, 1]) { const x = a.c + sd * w * Math.cos(yw), zz = -s - sd * w * Math.sin(yw), h = T.height(x, -zz); B.paint(R).at(x, h - 0.6, zz).cyl(0.36 * k, 0.29 * k, y + 7 * k - h + 0.6, 12); B.paint(0x1c1722).at(x, h - 0.6, zz).cyl(0.44 * k, 0.42 * k, 1.5, 12); collide(x, -zz, 0.42 * k, h + 7 * k, 'pole'); }
        B.paint(R).at(a.c, y, -s, yw).box(w * 2 + 1.6 * k, 0.5 * k, 0.42 * k, 0, 5.5 * k, 0); B.box(0.5 * k, 1.1 * k, 0.3 * k, 0, 6.3 * k, 0); B.paint(R); B.box(w * 2 + 3 * k, 0.5 * k, 0.6 * k, 0, 7.05 * k, 0); B.paint(0x1c1722, 1).box(w * 2 + 3.8 * k, 0.34 * k, 0.85 * k, 0, 7.45 * k, 0); for (const sd of [-1, 1]) B.paint(0x1c1722, 1).at(a.c, y, -s, yw).box(1.2 * k, 0.3 * k, 0.85 * k, sd * (w + 2.2 * k), 7.6 * k, 0); };
      torii(170, 1.1); torii(690, 1.35); torii(1262, 1.2); torii(1960, 1.4);
      for (let s = 60; s < L; s += 118) for (const sd of [-1, 1]) { const a = T.at(s), x = a.c + sd * (a.w + 1.2), y = T.height(x, s); B.paint(0x8d8aa0, 0.8).at(x, y - 0.3, -s).cyl(0.17, 0.14, 1.3, 6); B.paint(0x8d8aa0, 1).cyl(0.36, 0.3, 0.14, 6, 0, 1.3, 0); B.paint(0xffc27a, 0, 1).cyl(0.2, 0.2, 0.42, 6, 0, 1.44, 0); B.paint(0x8d8aa0, 1).cyl(0.52, 0.1, 0.4, 6, 0, 1.86, 0); collide(x, s, 0.24, y + 2, 'pole'); }
    }
    if (def.id === 'colduloup') {
      const s = -34, a = T.at(s), x = a.c + 8, y = T.height(x, s); B.paint(0x5b3a2c, 0.8).at(x, y - 0.5, -s, 0.2).box(0.34, 6.4, 0.34, 0, 3.2, 0); B.box(3, 0.32, 0.3, 0, 4.7, 0); chalet(a.c - 15, -10, 0.4, 0.62, 0x7a4a34);
      for (const [q, sd] of [[610, 1], [1430, -1], [2050, 1]]) { const p = T.at(q); chalet(p.c + sd * (p.w + 15), q, -sd * 1.1, 0.7, 0x7a4a34); }
    }
    if (def.id === 'revontuli') for (const [q, sd] of [[95, 1], [560, -1], [980, 1], [1440, -1], [L + 30, 1]]) { // kota tents
      const p = T.at(q), x = p.c + sd * (p.w + 9), y = T.height(x, q) - 0.2; B.paint(0xb06a48, 0.55).at(x, y, -q).cyl(2.5, 0.35, 4.6, 9); B.paint(0x4a3028).at(x, y, -q); for (let i = 0; i < 5; i++) { const g = i * 1.257; B.bar([Math.cos(g) * 0.4, 4.2, Math.sin(g) * 0.4], [Math.cos(g) * -0.55, 5.7, Math.sin(g) * -0.55], 0.05, 5); } B.paint(0xffb45a, 0, 1).at(x, y, -q, sd > 0 ? -1.2 : 1.2).box(0.9, 1.5, 0.1, 0, 0.85, 2.12); collide(x, q, 2.1, y + 4, 'hut'); }
    if (def.id === 'bluebird') for (const [q, sd] of [[300, 1], [1040, -1], [1700, 1]]) { const p = T.at(q); chalet(p.c + sd * (p.w + 40), q, -sd * 0.9, 0.9, 0x9a5b3a); }
  }

  /** cam: the game camera, sunCam: the shadow map's, already aimed */
  update(cam, sunCam, time, wind) {
    const E = cam.position, camS = -E.z, U1 = this.m.uni;
    this.view.setFromProjectionMatrix(this._m.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
    this.sun.setFromProjectionMatrix(this._m.multiplyMatrices(sunCam.projectionMatrix, sunCam.matrixWorldInverse));
    U1.uWindV.value.copy(wind); this.scatter.update(E, this.view, this.sun);
    const e = cam.matrixWorldInverse.elements, down = e[10] > 0.8; // looking down the hill: nothing behind us can show
    this._stretch(this.gStatic, down ? camS - 40 : -1e9, 1e9); this._stretch(this.gCast, camS - 95, camS + 95);
    const im = this.chairs, p = this.liftPts; if (!im) return;
    const n = this.nCh, span = p.length - 1, A = im.instanceMatrix.array; let c = 0;
    for (let i = 0; i < n; i++) {
      const up = i & 1, k = (((i / n) * span + time * 0.026) % span), t = up ? span - k : k, j = Math.min(span - 1, Math.floor(t)), f = t - j, a = p[j], b = p[j + 1], z = a.z + (b.z - a.z) * f;
      if (z > E.z + 40 && down) continue; if (E.z - z > 1300) continue;
      const w = Math.sin(time * 0.9 + i) * 0.03, cw = Math.cos(w), sw = Math.sin(w), o = c++ * 16;
      A[o] = cw; A[o + 1] = sw; A[o + 4] = -sw; A[o + 5] = cw; A[o + 10] = A[o + 15] = 1; A[o + 12] = a.x + (b.x - a.x) * f + (up ? -2.1 : 2.1); A[o + 13] = a.y + (b.y - a.y) * f - Math.sin(f * Math.PI) * 1.7; A[o + 14] = z;
    }
    im.count = c; im.visible = c > 0; if (!c) return;
    im.instanceMatrix.clearUpdateRanges(); im.instanceMatrix.addUpdateRange(0, c * 16); im.instanceMatrix.needsUpdate = true;
  }
}
