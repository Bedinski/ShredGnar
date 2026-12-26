import * as THREE from 'three';
import { U } from './shaderlib.js';

const VS = `varying vec2 vUv; void main(){ vUv=position.xy*.5+.5; gl_Position=vec4(position.xy,0.,1.); }`;

/** Shadow map → MSAA HDR scene → camera motion blur → bloom → grade. */
export class Pipeline {
  constructor(renderer) {
    this.r = renderer;
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2)); this.quad.frustumCulled = false;
    this.qs = new THREE.Scene(); this.qs.add(this.quad);
    this.qc = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const mk = (fs, uniforms, o = {}) => new THREE.ShaderMaterial({ vertexShader: VS, fragmentShader: fs, uniforms, depthTest: false, depthWrite: false, blending: THREE.NoBlending, ...o });

    const S = 2048, dt = new THREE.DepthTexture(S, S, THREE.UnsignedIntType);
    dt.compareFunction = THREE.LessEqualCompare; dt.minFilter = dt.magFilter = THREE.LinearFilter;
    this.shadowRT = new THREE.WebGLRenderTarget(S, S, { depthTexture: dt, depthBuffer: true, generateMipmaps: false });
    this.shadowCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 260);
    U.uShadowMap.value = dt;
    this.shadowScene = new THREE.Scene(); this.shadowScene.matrixWorldAutoUpdate = false;

    this.u = {
      tC: { value: null }, tD: { value: null }, tB: { value: null }, uInv: { value: new THREE.Matrix4() }, uPrev: { value: new THREE.Matrix4() }, uMove: { value: new THREE.Vector3() },
      uBlur: { value: 0.5 }, uPx: { value: new THREE.Vector2() }, uExp: { value: 1 }, uBloom: { value: 0.55 }, uTime: U.uTime, uRush: { value: 0 }, uWhite: { value: 0 }, uFade: { value: new THREE.Color(1, 1, 1) }, uThr: { value: 1.02 }, uVig: { value: 0.2 },
    };
    // Reproject each pixel to last frame. Alpha 0 marks the rider, who stays crisp.
    this.mBlur = mk(`varying vec2 vUv; uniform sampler2D tC,tD; uniform mat4 uInv,uPrev; uniform vec3 uMove; uniform float uBlur; uniform vec2 uPx;
      void main(){ vec4 c=texture(tC,vUv); if(uBlur<=0.){ gl_FragColor=c; return; } float d=texture(tD,vUv).r; vec4 p=uInv*vec4(vUv*2.-1.,d*2.-1.,1.); p.xyz/=p.w; 
        vec4 q=uPrev*vec4(p.xyz+uMove,1.); vec2 v=(vUv-(q.xy/q.w*.5+.5))*uBlur; if(q.w<.05) v=vec2(0.); float l=length(v*vec2(uPx.y/uPx.x,1.)); float mx=.045; if(l>mx) v*=mx/l;
        if(c.a<.5){ gl_FragColor=c; return; } if(l*uPx.x<.0||l/uPx.y<.8){ gl_FragColor=c; return; }
        float j=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))-.5; vec3 s=c.rgb; float w=1.;
        for(int i=0;i<11;i++){ float t=(float(i)+.5+j)/11.-.5; vec4 k=texture(tC,vUv+v*t); float a=step(.5,k.a); s+=k.rgb*a; w+=a; }
        gl_FragColor=vec4(s/w,c.a); }`, this.u);
    this.mDown = mk(`varying vec2 vUv; uniform sampler2D tC; uniform vec2 uPx; uniform float uThr; vec3 k(vec2 o){ vec3 c=texture(tC,vUv+o*uPx).rgb; if(!(c.r+c.g+c.b<1e4)) c=vec3(0.); c=min(c,vec3(12.)); if(uThr>0.){ float l=max(c.r,max(c.g,c.b)); c*=smoothstep(uThr,uThr+.9,l); } return c; }
      void main(){ vec3 c=k(vec2(0.))*4.+k(vec2(-1.))+k(vec2(1.))+k(vec2(1.,-1.))+k(vec2(-1.,1.)); gl_FragColor=vec4(c/8.,1.); }`, { tC: { value: null }, uPx: { value: new THREE.Vector2() }, uThr: { value: 0 } });
    this.mUp = mk(`varying vec2 vUv; uniform sampler2D tC; uniform vec2 uPx; void main(){ vec3 c=vec3(0.); for(int i=0;i<8;i++){ float a=float(i)*.7854; c+=texture(tC,vUv+vec2(cos(a),sin(a))*uPx*1.6).rgb; } gl_FragColor=vec4(c/8.*.92,1.); }`, { tC: { value: null }, uPx: { value: new THREE.Vector2() } }, { blending: THREE.AdditiveBlending, transparent: true });
    this.mFinal = mk(`varying vec2 vUv; uniform sampler2D tC,tB; uniform vec2 uPx; uniform float uExp,uBloom,uTime,uRush,uWhite,uVig; uniform vec3 uFade;
      vec3 shoulder(vec3 x){ const float a=.66; return mix(x,a+(1.-a)*(1.-exp(-(x-a)/(1.-a))),step(a,x)); }
      void main(){ vec2 q=vUv-.5; vec3 c=texture(tC,vUv).rgb; 
        if(uRush>.01){ float r=dot(q,q); vec2 o=q*r*.05*uRush; c.r=texture(tC,vUv-o).r; c.b=texture(tC,vUv+o).b; }
        c+=texture(tB,vUv).rgb*uBloom; c*=uExp; c=shoulder(c); float l=dot(c,vec3(.2126,.7152,.0722)); c=max(mix(vec3(l),c,1.12),0.);
        c=mix(c,c*c*(3.-2.*c),.16); c*=1.-uVig*smoothstep(.18,.62,dot(q,q)*1.5); c=mix(c,uFade,uWhite);
        c=mix(c*12.92,1.055*pow(c,vec3(1./2.4))-.055,step(.0031308,c)); c+=(fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))-.5)/255.; gl_FragColor=vec4(c,1.); }`, this.u);
    this.prevVP = new THREE.Matrix4(); this.prevPos = new THREE.Vector3(); this.hasPrev = false; this._m = new THREE.Matrix4(); this._v = new THREE.Matrix4();
    this.samples = 4; this.levels = [];
  }

  resize(w, h) {
    const o = { type: THREE.HalfFloatType, format: THREE.RGBAFormat, depthBuffer: false };
    this.scene?.dispose(); this.blurRT?.dispose(); this.levels.forEach((l) => l.dispose());
    const depthTexture = new THREE.DepthTexture(w, h, THREE.UnsignedIntType);
    this.scene = new THREE.WebGLRenderTarget(w, h, { ...o, depthBuffer: true, samples: this.samples, depthTexture });
    this.blurRT = new THREE.WebGLRenderTarget(w, h, o);
    this.levels = []; let a = w >> 1, b = h >> 1;
    for (let i = 0; i < 6 && b > 8; i++) { this.levels.push(new THREE.WebGLRenderTarget(a, b, o)); a = Math.max(2, a >> 1); b = Math.max(2, b >> 1); }
    this.w = w; this.h = h; this.hasPrev = false;
  }

  _pass(mat, rt) { this.quad.material = mat; this.r.setRenderTarget(rt); this.r.render(this.qs, this.qc); }

  shadows(casters, focus) {
    const R = 38, c = this.shadowCam, sun = U.uSunDir.value, tx = (2 * R) / 2048;
    c.left = -R; c.right = R; c.top = R; c.bottom = -R;
    // snap to texels so shadow edges don't crawl
    c.position.copy(sun).multiplyScalar(130); c.lookAt(0, 0, 0); c.updateMatrixWorld();
    const l = focus.clone().applyQuaternion(c.quaternion.clone().invert()); l.x = Math.round(l.x / tx) * tx; l.y = Math.round(l.y / tx) * tx; l.applyQuaternion(c.quaternion);
    c.position.copy(l).addScaledVector(sun, 130); c.updateMatrixWorld(); c.updateProjectionMatrix();
    U.uShadowMat.value.multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse); U.uShadowC.value.set(focus.x, focus.y, focus.z, 35);
    const s = this.shadowScene, back = []; s.children.length = 0;
    for (const m of casters) { if (!m.userData.depth || m.userData.near === false) continue; back.push([m, m.material, m.visible]); m.material = m.userData.depth; m.visible = true; s.children.push(m); }
    const auto = this.r.autoClear; this.r.autoClear = true; this.r.setRenderTarget(this.shadowRT); this.r.render(s, c); this.r.autoClear = auto;
    for (const [m, mt, v] of back) { m.material = mt; m.visible = v; } s.children.length = 0;
  }

  render(scene, camera, dt, p) {
    const r = this.r, u = this.u;
    r.setRenderTarget(this.scene); r.setClearColor(0x000000, 1); r.clear(); r.render(scene, camera);
    // camera-relative matrices keep full precision kilometres down the hill
    const v = this._v.copy(camera.matrixWorldInverse); v.setPosition(0, 0, 0); const vp = this._m.multiplyMatrices(camera.projectionMatrix, v);
    u.uInv.value.copy(vp).invert(); if (!this.hasPrev || p.cut) { this.prevVP.copy(vp); this.prevPos.copy(camera.position); }
    u.uPrev.value.copy(this.prevVP); u.uMove.value.subVectors(camera.position, this.prevPos);
    u.uBlur.value = p.blur * Math.min(1.6, 1 / 60 / Math.max(dt, 1 / 400)); u.uPx.value.set(1 / this.w, 1 / this.h); u.tC.value = this.scene.texture; u.tD.value = this.scene.depthTexture;
    this._pass(this.mBlur, this.blurRT); this.prevVP.copy(vp); this.prevPos.copy(camera.position); this.hasPrev = true;
    let src = this.blurRT;
    this.levels.forEach((l, i) => { const m = this.mDown.uniforms; m.tC.value = src.texture; m.uPx.value.set(1 / src.width, 1 / src.height); m.uThr.value = i === 0 ? u.uThr.value : 0; this._pass(this.mDown, l); src = l; });
    const auto = r.autoClear; r.autoClear = false;
    for (let i = this.levels.length - 1; i > 0; i--) { const m = this.mUp.uniforms; m.tC.value = this.levels[i].texture; m.uPx.value.set(1 / this.levels[i].width, 1 / this.levels[i].height); this._pass(this.mUp, this.levels[i - 1]); }
    r.autoClear = auto;
    u.tC.value = this.blurRT.texture; u.tB.value = this.levels[0].texture; u.uExp.value = p.exposure; u.uRush.value = p.rush; u.uWhite.value = p.white; u.uBloom.value = p.bloom;
    this._pass(this.mFinal, null);
  }
}
