import * as THREE from 'three';
import { U, makeNoiseTexture, makeNoiseSlopes } from './core/shaderlib.js';
import { clamp, damp, lerp, smooth, wrapPi } from './core/math.js';
import { Pipeline } from './core/pipeline.js';
import { ChaseCam } from './core/camera.js';
import { Input } from './core/input.js';
import { Audio } from './core/audio.js';
import { RESORTS } from './world/resorts.js';
import { Terrain } from './world/terrain.js';
import { SnowField } from './world/snow.js';
import { Trails } from './world/trails.js';
import { Props } from './world/props.js';
import { Sky } from './world/sky.js';
import { Spray, Snowfall } from './fx/spray.js';
import { Rider } from './rider/physics.js';
import { RiderRig, GRABS } from './rider/rig.js';
import { Yeti } from './yeti/yeti.js';
import { Hud, fmt } from './ui/hud.js';

const H = 1 / 120;
const DESK = !Input.touchFirst(); // a computer: allow every pixel of a 4K screen, where a phone or tablet would only get hot
const QUALITY = { Low: { grid: 28, samples: 0, px: 1.3e6, spray: 0.45, snow: 1500 }, Medium: { grid: 40, samples: 4, px: DESK ? 3.7e6 : 2.4e6, spray: 0.75, snow: 3000 }, High: { grid: 48, crags: 8, samples: 4, px: DESK ? 8.9e6 : 5e6, spray: 1, snow: 5000 } };
const store = { get(k, d) { try { return JSON.parse(localStorage.getItem('shredgnar.' + k)) ?? d; } catch { return d; } }, set(k, v) { try { localStorage.setItem('shredgnar.' + k, JSON.stringify(v)); } catch { /* private mode */ } } };

const REDO = [0, 'Keep holding R to restart'];
const FIVE = [0, 'Ride close past the yeti for a high five'];

class Game {
  constructor() {
    const canvas = (this.canvas = document.getElementById('view'));
    const r = (this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', alpha: false, stencil: false }));
    r.info.autoReset = false; r.setPixelRatio(1);
    if (!r.getContext().getExtension('EXT_color_buffer_float')) throw new Error('This game needs floating-point render targets, which this device does not support.');
    this.camera = new THREE.PerspectiveCamera(62, 1, 0.25, 9000);
    this.scene = new THREE.Scene(); this.scene.matrixWorldAutoUpdate = true;
    U.uNoise.value = makeNoiseTexture(); U.uNoiseG.value = makeNoiseSlopes(U.uNoise.value);
    this.qName = store.get('quality', store.get('autoQuality', Input.touchFirst() ? 'Medium' : 'High')); if (!QUALITY[this.qName]) this.qName = 'High'; const Q = QUALITY[this.qName];
    this.pipe = new Pipeline(r); this.pipe.samples = Q.samples;
    this.terrain = new Terrain(r); this.trails = new Trails(r); this.snow = new SnowField(Q.grid, Q.crags); this.sky = new Sky(); this.props = new Props();
    this.spray = new Spray(Q.spray); this.flakes = new Snowfall(6000); this.rig = new RiderRig(); this.rider = new Rider(this.terrain); this.yeti = new Yeti(); this.rig.reach = this.yeti.reach;
    this.scene.add(this.snow.group, this.sky.mesh, this.props.group, this.spray.group, this.flakes.mesh, this.rig.group, this.yeti.group);
    this.pipe.shadowScene.add(this.rig.shadow, this.props.shadow, this.yeti.shadow);
    this.chase = new ChaseCam(this.camera); this.audio = new Audio(); this.input = new Input(canvas);
    this.inp = { steer: 0, up: 0, down: 0, jump: false, boost: false, flip: 0, grab: null };
    this.best = store.get('best', {}); this.fived = store.get('five', false); this.audio.muted = store.get('muted', false); this.idx = clamp(store.get('resort', 0), 0, RESORTS.length - 1);
    this.hud = new Hud(document.getElementById('ui'), RESORTS, { pick: (i) => { this.audio.start(); this.audio.play('ui'); this.pickSoon(i); }, start: () => this.start(), pause: () => this.togglePause(), menu: () => this.toMenu(), mute: () => this.toggleMute(), quality: () => this.cycleQuality(), full: () => this.fullscreen(), nextResort: () => { this.toMenu((this.idx + 1) % RESORTS.length); } });
    this.input.bindButton(document.getElementById('bJ'), 'jump'); this.input.bindButton(document.getElementById('bG'), 'grab', () => this.input.nextGrab()); this.input.bindButton(document.getElementById('bB'), () => (this.input.air ? 'flip' : 'boost')); // boost only works on snow, so in the air the same button flips
    this.input.on.key = (c, e) => this.key(c, e); this.input.on.blur = () => { if (this.state === 'play') this.togglePause(); }; this.input.stick = document.getElementById('stick');
    this.input.on.visible = (v) => { const c = this.audio.ctx; if (!v) c?.suspend?.(); else if (this.state !== 'pause') c?.resume?.(); this.lastT = performance.now(); };
    document.addEventListener('fullscreenchange', () => { if (document.fullscreenElement) return; navigator.keyboard?.unlock?.(); if (!this.leaving && this.state === 'play') this.togglePause(); this.leaving = false; }); // where Esc is taken by the browser, it still pauses
    canvas.addEventListener('webglcontextrestored', () => location.reload()); // phones drop the GPU context in the background; the hill lives there
    this.hud.setOptions(this.audio.muted, this.qName);
    this.state = 'menu'; this.acc = 0; this.time = 0; this.white = 1; this.wind = new THREE.Vector3(); this.rp = new THREE.Vector3(); this.rq = new THREE.Quaternion(); this.camV = new THREE.Vector3(); this.lastCam = new THREE.Vector3();
    this.scale = 1; this.slow = 0; this.score = this.newScore();
    this.load(this.idx); new ResizeObserver(() => { const wide = canvas.clientWidth > canvas.clientHeight; if (this.wide !== undefined && this.wide !== wide) this.input.release(); this.wide = wide; this.resize(); this.frameView(); }).observe(canvas); this.resize(); this.toMenu();
    this.warm(); document.getElementById('boot')?.remove();
    this.lastT = performance.now(); r.setAnimationLoop((t) => this.frame(t));
  }

  /** Draw one of everything behind the loading text. Drivers compile a shader the first time it is used, and
   *  most things here are only drawn once they are needed: without this the first spray or birch stalls the run. */
  warm() {
    const undo = []; for (const root of [this.scene, this.pipe.shadowScene]) root.traverse((o) => {
      const g = o.geometry, was = [o.visible, o.frustumCulled, o.count, g?.instanceCount, g?.drawRange.start, g?.drawRange.count]; o.visible = true; o.frustumCulled = false;
      if (g) { if (o.isInstancedMesh) o.count = Math.max(1, o.count); if (g.isInstancedBufferGeometry) g.instanceCount = Math.max(1, Math.min(g.instanceCount, 1e5)); if (g.drawRange.count === 0) g.setDrawRange(0, 3); }
      undo.push(() => { [o.visible, o.frustumCulled] = was; if (o.isInstancedMesh) o.count = was[2]; if (g?.isInstancedBufferGeometry) g.instanceCount = was[3]; if (g) g.setDrawRange(was[4], was[5]); });
    });
    this.pipe.aim(this.rp); this.pipe.shadows(); this.pipe.render(this.scene, this.camera, 0.016, { blur: 0.62, exposure: 1, rush: 0, white: 1, bloom: 0.5, cut: true });
    for (let i = undo.length - 1; i >= 0; i--) undo[i]();
  }

  newScore() { return { total: 0, shown: 0, mult: 1, chain: 0, best: null, top: 0, air: 0, time: 0, live: '' }; }

  // --- flow ---------------------------------------------------------------
  load(i) {
    const def = RESORTS[i], l = def.light; this.idx = i; this.def = def; store.set('resort', i);
    const az = (l.az * Math.PI) / 180, el = (l.el * Math.PI) / 180; U.uSunDir.value.set(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el));
    U.uSunCol.value.set(l.sun).multiplyScalar(l.sunI); { const c = U.uSunCol.value, m = Math.max(c.r, c.g, c.b), k = l.snowPale ?? 0.2; U.uSnowSun.value.setRGB(lerp(c.r, m, k), lerp(c.g, m * 0.965, k), lerp(c.b, m * 0.93, k)); }
    for (const [k, v] of [['uAmb', l.amb], ['uBounce', l.bounce], ['uZenith', l.zenith], ['uSky', l.sky], ['uHorizon', l.horizon], ['uFogCol', l.fog], ['uFogSun', l.fogSun], ['uCloud', l.cloud], ['uCloudShade', l.cloudShade]]) U[k].value.set(v);
    U.uFogDen.value = l.fogDen; U.uCloudAmt.value = l.cloudAmt; U.uNight.value = l.night ? 1 : 0; this.exposure = l.exposure;
    this.terrain.build(def); this.props.build(def, this.terrain); this.snow.setResort(def, this.terrain); this.rig.setOutfit(def.outfit);
    const yEnd = this.terrain.at(def.length).y; U.uSea.value.set(yEnd - 70, 70, def.weather.sea, 0);
    const w = def.weather.wind; this.wind.set(Math.sin(az + 2.2) * w * 9, 0, Math.cos(az + 2.2) * w * 5); this.spray.uWind.value.copy(this.wind).multiplyScalar(0.35);
    this.rider.def = def; this.rider.rails = this.props.rails; this.rider.colliders = this.props.colliders; this.yeti.build(def, this.terrain, this.props);
    this.audio.setTrack(def.music);
    const T = this.terrain; this.hud.select(i, def, { drop: Math.round(T.at(0).y - T.at(def.length).y), path: (k) => T.at(k * def.length).c }, this.best);
    this.trails.reset(); this.spray.reset();
  }
  /** Highlight the tapped resort now, build it a frame later: on a phone the build takes a moment. */
  pickSoon(i) { this.hud.mark(i); this.pending = i; requestAnimationFrame(() => setTimeout(() => this.flushPick())); }
  flushPick() { const i = this.pending; this.pending = null; if (i != null && this.state === 'menu') this.pick(i); }
  /** Slide the picture so the rider clears whatever covers it: the resort sheet in the menu, thumbs on an upright phone. */
  frameView() {
    const c = this.camera, w = this.canvas.clientWidth, h = this.canvas.clientHeight, b = document.querySelector('.lodge')?.getBoundingClientRect(), t = document.querySelector('.board h1')?.getBoundingClientRect();
    if (this.state === 'menu' && b?.height && b.width > w * 0.9 && b.top > 40) c.setViewOffset(w, h, 0, h / 2 - (Math.min(t.bottom, b.top - 60) + b.top) / 2, w, h);
    else if (this.state === 'menu' && w <= 900 && h > 500) c.setViewOffset(w, h, -document.querySelector('.board').clientWidth / 2, 0, w, h); // small tablets: the board covers the left half
    else if (h > w && this.state !== 'menu') c.setViewOffset(w, h, 0, h * 0.07, w, h); else if (c.view) c.clearViewOffset();
  }
  pick(i) { if (i === this.idx && this.state === 'menu') { this.hud.select(i, this.def, { drop: Math.round(this.terrain.at(0).y - this.terrain.at(this.def.length).y), path: (k) => this.terrain.at(k * this.def.length).c }, this.best); return; } this.white = 1; this.load(i); this.attract(); }
  attract() { this.placeRider(60 + this.def.length * 0.05, 14); this.auto = { phase: 0, cut: 0, shot: 0 }; }
  toMenu(i = this.idx) { this.state = 'menu'; this.audio.ctx?.resume?.(); this.input.release(); this.hud.mode('menu'); this.hud.hint(''); this.white = 1; if (i !== this.idx) this.load(i); else this.pick(i); this.attract(); this.frameView(); }
  placeRider(s, v) { const r = this.rider; r.reset(s, v); r.lastRail = null; r.events.length = 0; this.trails.reset(); this.spray.reset(); this.rig.snap(); this.acc = 0; this.rp.copy(r.pos); this.rq.copy(r.q); this.chase.snap(r, r.pos); this.yeti.reset(s); this.cut = true; }
  start() {
    this.flushPick(); this.input.release('jump'); this.audio.start(); this.audio.play('go'); this.auto = null; this.state = 'play'; this.hud.mode('play'); this.frameView(); this.score = this.newScore(); this.placeRider(9, 9); this.white = 0.9; this.runT = 0; this.redo = -1; this.doneT = 0; this.canvas.focus?.();
    const seen = store.get('rides', 0); store.set('rides', seen + 1); this.tips = seen < 3 ? (this.input.device === 'touch' ? [[1, 'Drag left and right to carve'], [7, 'Hold Pop, let go at the lip of a jump'], [14, 'In the air: drag to spin, tap Flip, hold Grab'], [22, 'Hold Boost to burn flow for speed']] : this.input.device === 'pad' ? [[1, 'Left stick to carve. Hold the edge, then switch.'], [8, 'Hold A to load up, let go at the lip of a jump'], [15, 'In the air: stick to spin, B to flip, X or Y to grab'], [23, 'Right trigger burns flow for speed']] : [[1, 'A and D to carve. Hold the edge, then switch.'], [8, 'Hold Space to load up, let go at the lip of a jump'], [15, 'In the air: A D to spin, Q to flip, hold E to grab'], [23, 'Hold Shift to burn flow for speed']]) : [];
  }
  togglePause() { if (this.state === 'play') { this.state = 'pause'; this.input.release('jump'); this.hud.pause(); this.audio.ctx?.suspend?.(); } else if (this.state === 'pause') { this.state = 'play'; this.input.release('jump'); this.hud.mode('play'); this.audio.ctx?.resume?.(); this.lastT = performance.now(); } }
  toggleMute() { this.audio.start(); this.audio.setMuted(!this.audio.muted); store.set('muted', this.audio.muted); this.hud.setOptions(this.audio.muted, this.qName); }
  cycleQuality() { const k = Object.keys(QUALITY); this.setQuality(k[(k.indexOf(this.qName) + 1) % k.length]); }
  setQuality(n, auto) { this.qName = n; const Q = QUALITY[n]; store.set(auto ? 'autoQuality' : 'quality', n); this.snow.setGrid(Q.grid, Q.crags); this.pipe.samples = Q.samples; this.spray.scale = Q.spray; this.scale = auto && !DESK ? 0.7 : 1; this.fn = 0; this.probe = null; this.resize(true); this.hud.setOptions(this.audio.muted, n); }
  /** Esc keeps pausing in full screen where the browser lets us have it; holding it still leaves. */
  fullscreen() { const d = document; if (d.fullscreenElement) { this.leaving = true; d.exitFullscreen?.(); } else d.documentElement.requestFullscreen?.({ navigationUI: 'hide' })?.then(() => navigator.keyboard?.lock?.(['Escape'])).catch(() => {}); }
  key(c, e) {
    if (c === 'KeyM') this.toggleMute(); if (c === 'KeyF') this.fullscreen();
    if (this.state === 'menu') { const d = c === 'ArrowDown' || c === 'KeyS' || c === 'PadR' ? 1 : c === 'ArrowUp' || c === 'KeyW' || c === 'PadL' ? -1 : 0; if (d) { this.audio.play('ui'); this.pick((this.idx + d + RESORTS.length) % RESORTS.length); } const f = document.activeElement, on = f instanceof HTMLButtonElement, picked = f?.classList.contains('run') && +f.dataset.i === this.idx; if (c === 'PadA' || ((c === 'Enter' || c === 'Space') && (!on || picked))) { e?.preventDefault(); this.start(); } return; }
    if (c === 'Escape') { if (this.state === 'done') this.toMenu(); else this.togglePause(); }
    if (c === 'KeyR') { if (e && this.state === 'play') this.redo = this.runT; else this.start(); } // R is next to E: mid-run it takes a hold
    if (c === 'PadA') { if (this.state === 'done') this.start(); else if (this.state === 'pause') this.togglePause(); } if (c === 'PadB' && this.state !== 'play') this.toMenu();
  }

  resize(force) {
    const w = this.canvas.clientWidth || innerWidth || 1280, h = this.canvas.clientHeight || innerHeight || 720, dpr = (this.dpr = devicePixelRatio || 1), k = Math.min(dpr, DESK ? 4 : 2, Math.sqrt(QUALITY[this.qName].px / (w * h))) * this.scale;
    this.floor = clamp(Math.sqrt(9e5 * this.scale * this.scale / (w * h * k * k)), 0.3, 0.5); // never below about 720p
    document.documentElement.style.setProperty('--ui', clamp(Math.min(w / 1920, h / 1080), 1, 4).toFixed(3)); // lettering keeps its share of a big screen
    const W = Math.max(320, Math.round(w * k)), Hh = Math.max(200, Math.round(h * k)); this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
    if (!force && this.pipe.w === W && this.pipe.h === Hh) return; this.renderer.setSize(W, Hh, false); this.pipe.resize(W, Hh);
  }

  // --- autopilot (menu backdrop, and a repeatable test rider) ------------
  drive(inp) {
    const r = this.rider, T = this.terrain, s = r.s, a = this.auto, sp = Math.max(8, r.speed), la = 7 + sp * 0.62, p = T.at(s + la), L = this.def.length; inp.steer = 0; inp.up = inp.down = 0; inp.jump = false; inp.boost = false; inp.flip = 0; inp.grab = null;
    if (r.mode === 'air') { const k = a.trick; if (k && r.airFull > 0.8) { if (r.tLand > 0.42 && r.airTime > 0.05) { inp.steer = k.spin * (Math.abs(r.spin) < k.turns * Math.PI - 0.9 ? 1 : 0); if (k.flip && Math.abs(r.flip) < 4.4) inp.flip = 1; } if (r.airTime > 0.22 && r.tLand > 0.3) inp.grab = k.grab; } return; }
    let jump = null; for (const f of T.features) if (f.t === 'kicker' && f.s + f.len > s + 1 && f.s - s < la * 2.4 && Math.abs(f.x - r.pos.x) < 17 && (!jump || Math.abs(f.x - r.pos.x) < Math.abs(jump.x - r.pos.x))) jump = f;
    const amp = p.w * 0.44, wave = amp * Math.sin((s + la) / 15.5 + a.phase); let tx = p.c + wave;
    if (jump) { const lip = jump.s + jump.len, m = smooth(la * 2.2, la * 0.9, jump.s - s); tx = lerp(tx, jump.x + jump.dx * (s + la - jump.s), m); const left = lip - s; inp.jump = left < sp * 0.5 && left > sp * 0.02 + 0.35; if (left < 6 && !a.armed) { a.armed = true; const n = (a.n = (a.n || 0) + 1), G = ['indy', 'method', 'melon', 'stale', 'mute']; a.trick = { spin: n % 2 ? -1 : 1, turns: 1 + (n % 3), grab: G[n % 5], flip: n % 4 === 3 }; } } else a.armed = false;
    for (let k = 1; k < 5; k++) { const q = s + k * 5, cs = Math.floor(q / 8), cx = Math.floor(r.pos.x / 8); for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) for (const c of this.props.colliders.get((cs + j) * 4096 + cx + i + 2048) || []) { const dx = r.pos.x + (tx - r.pos.x) * ((c.s - s) / la) - c.x; if (c.s > s + 1 && Math.abs(dx) < 2.4) tx += (dx >= 0 ? 1 : -1) * (3.4 - Math.abs(dx)); } }
    const want = Math.atan2(tx - r.pos.x, la); inp.steer = clamp(wrapPi(want - r.yaw) * 2.6, -1, 1); if (s > L * 0.9 && this.state === 'menu') this.attract();
  }

  // --- simulation → effects ----------------------------------------------
  contact(dt) {
    const r = this.rider; if (r.mode !== 'ground') { this.trails.lift(); return; }
    const sp = r.speed, e = r.edge, ae = Math.abs(e), pw = r.powder, h = Math.atan2(r.vel.x, -r.vel.z), beta = Math.abs(wrapPi(r.yaw - h)) + r.brake * 1.28 * smooth(1, 6, sp), sb = Math.min(1, Math.abs(Math.sin(beta)));
    const am = (this.amount = (Math.abs(r.vR) * 0.13 + ae * ae * sp * 0.036 + r.brake * sp * 0.058) * lerp(0.82, 1.3, pw) * smooth(1.5, 8, sp) * lerp(0.6, 1, clamp(r.load)));
    const side = r.brake > 0.3 ? -r.brakeSide : -Math.sign(e || 1), hw = sb * 0.70 + (1 - sb) * (0.155 - 0.065 * ae);
    this.trails.draw(r.pos.x + Math.cos(h) * e * 0.09, r.s - Math.sin(h) * e * 0.09, Math.cos(h), -Math.sin(h), { hw, depth: lerp(0.026 + 0.055 * ae + 0.03 * r.brake, 0.12 + 0.12 * ae + 0.05 * r.brake, pw) * lerp(0.7, 1.15, clamp(r.load / 1.6)), berm: lerp(0.022, 0.085, pw) + clamp(am) * lerp(0.075, 0.13, pw), side, crumbs: clamp(0.12 + am * 0.9), tilt: ae * (1 - r.brake) });
  }
  spraying(dt) {
    const r = this.rider, S = this.spray; if (r.mode === 'ground') {
      const sp = r.speed, br = r.brake * smooth(1.5, 6, sp), dir = br > 0.3 ? 0 : -Math.sign(r.edge || 1), vd = this._v || (this._v = new THREE.Vector3()); vd.copy(r.vel).normalize();
      const out = (this._o || (this._o = new THREE.Vector3())).copy(r.r).multiplyScalar(-Math.sign(Math.abs(r.edge) > 0.05 ? r.edge : -r.vR || 1)).lerp(vd, br).normalize();
      const a = -br * 1.28 * r.brakeSide, f = (this._f || (this._f = new THREE.Vector3())).copy(r.t).applyAxisAngle(r.n, a), p = this.rp;
      S.emitBoard(dt, { amount: this.amount || 0, out, up: r.n, vel: r.vel, fwd: f, x: p.x + r.r.x * r.edge * 0.1, y: p.y, z: p.z + r.r.z * r.edge * 0.1, speed: sp, slide: br, puff: lerp(0.9, 1.25, r.powder), wake: r.powder * smooth(6, 20, sp) * 0.9 + 0.06 * smooth(10, 24, sp) });
      if (this.rig.handDrag > 0.5) { const q = this.rig.handPos, g = this.terrain.height(q.x, -q.z); if (q.y - g < 0.22) for (let i = 0; i < 2; i++) S.add(q.x, g + 0.04, q.z, r.vel.x * 0.55 + (Math.random() - 0.5) * 2, r.vel.y * 0.5 + 1 + Math.random() * 1.6, r.vel.z * 0.55 + (Math.random() - 0.5) * 2, i ? 0.02 : 0.22, 0.5 + Math.random() * 0.4, i, 0.8); }
    } else {
      this.amount = 0; S.emitBoard(dt, { amount: 0, out: r.r, up: r.n, vel: r.vel, fwd: r.t, x: 0, y: 0, z: 0, speed: 0, slide: 0, puff: 1, wake: 0 });
      if (r.mode === 'air' && r.airTime < 0.5) for (let i = 0; i < 3; i++) S.add(this.rp.x + (Math.random() - 0.5) * 0.9, this.rp.y, this.rp.z + (Math.random() - 0.5) * 0.9, r.vel.x * 0.8, r.vel.y * 0.7, r.vel.z * 0.8, i ? 0.018 : 0.2, 0.7, i ? 1 : 0, 0.7 * (1 - r.airTime * 2));
      if (r.mode === 'rail') for (let i = 0; i < 2; i++) S.add(this.rp.x, this.rp.y, this.rp.z, r.vel.x * 0.5 + (Math.random() - 0.5) * 2.5, 1 + Math.random() * 2, r.vel.z * 0.5 + (Math.random() - 0.5) * 2.5, 0.022, 0.6, i ? 1 : 2, 1);
      if (r.mode === 'crash' && r.pos.y - this.terrain.height(r.pos.x, r.s) < 0.4 && r.speed > 2) { this.trails.splat(r.pos.x, r.s, 0.55, 0.12, 0.1, 0.8); if (Math.random() < dt * 40) S.burst(r.pos.x, r.pos.y, r.pos.z, r.vel, 0.28); }
    }
  }

  trickName(i) {
    const n = Math.abs(i.spin), fs = (i.spin < 0) !== i.wasSwitch, side = fs ? 'Frontside' : 'Backside', g = Object.entries(i.grabs || {}).sort((a, b) => b[1] - a[1]).filter((q) => q[1] > 0.16).map((q) => GRABS[q[0]].name), f = Math.abs(i.flips), dbl = f > 1 ? (f > 2 ? 'Triple ' : 'Double ') : ''; let base = '';
    if (f && n >= 360) base = `${dbl}${i.flips > 0 ? 'Cork' : 'Misty'} ${n}`; else if (f) base = `${dbl}${i.flips > 0 ? 'Backflip' : 'Frontflip'}${n ? ' ' + n : ''}`; else if (n) base = `${n >= 540 ? '' : side + ' '}${n}`;
    const nm = [i.wasSwitch && (n || f) ? 'Switch' : '', base, g[0] || ''].filter(Boolean).join(' '); const pts = 170 * Math.pow(n / 180, 1.45) + 620 * Math.pow(f, 1.5) + Object.values(i.grabs || {}).reduce((a, b) => a + (b > 0.16 ? 130 + 330 * Math.min(b, 1.6) : 0), 0) + (i.wasSwitch && (n || f) ? 90 : 0); return { nm, pts };
  }
  award(name, pts, clean) {
    const S = this.score, r = this.rider; const got = Math.round((pts * S.mult * (clean ? 1.2 : 1)) / 10) * 10; S.total += got; if (!S.best || got > S.best.pts) S.best = { name, pts: got };
    this.hud.trick(name, `${fmt(got)}${S.mult > 1 ? `  ×${S.mult}` : ''}${clean ? '  Stomped' : ''}`); this.audio.play('trick', clamp(pts / 1500)); S.mult = Math.min(8, S.mult + 1); S.chain = 1; r.flow = Math.min(1, r.flow + 0.1 + pts / 5200);
  }
  events() {
    const r = this.rider, S = this.score, play = this.state === 'play', A = this.audio, snd = play;
    for (const e of r.events) {
      this.yeti.react(e, r);
      if (e.type === 'land') {
        const p = clamp(e.impact / 9, 0, 1.6); if (e.air > 0.18) { this.spray.burst(r.pos.x, r.pos.y, r.pos.z, r.vel, lerp(0.25, 1.25, clamp(p)) * lerp(0.85, 1.3, r.powder)); this.trails.splat(r.pos.x, r.s, 0.5 + p * 0.3, 0.05 + 0.1 * p * lerp(0.6, 1.3, r.powder), 0.05 + 0.09 * p, 0.9); this.rig.impact(3 + e.impact * 0.62); this.chase.shake(clamp(e.impact / 15) * 0.75); if (snd) A.play('land', clamp(p)); }
        if (!play) continue; S.air = Math.max(S.air, e.air); let { nm, pts } = this.trickName(e); if (e.rail) { nm = [e.rail.name, nm && 'to ' + nm].filter(Boolean).join(' '); pts += 160 + e.rail.t * 230; } if (!nm && e.air > 1.15) nm = e.dist > 38 ? 'Huge air' : 'Air'; if (nm) this.award(nm, pts + e.air * 90, e.clean); else if (e.air > 0.7) { S.total += 50; }
      } else if (e.type === 'ollie') { if (snd) A.play('pop'); this.rig.sLand.v -= 2.5; this.spray.burst(r.pos.x, r.pos.y, r.pos.z, r.vel, 0.14 + e.power * 0.2); }
      else if (e.type === 'carve') this.rig.sLand.v -= 1.1 * e.power;
      else if (e.type === 'crash') { this.spray.burst(r.pos.x, r.pos.y, r.pos.z, r.vel, 2); this.chase.shake(0.95); if (snd) A.play('crash'); if (play) { S.mult = 1; S.chain = 0; r.flow *= 0.5; this.hud.trick(e.why === 'tree' ? 'Tree hug' : e.why === 'rock' ? 'Found a rock' : e.why === 'bail' ? 'Bail' : 'Wrecked', '', true); } }
      else if (e.type === 'near' && play) { S.total += 60 * S.mult; if (S.mult > 1) S.chain = 1; this.hud.note(`Near miss +${60 * S.mult}`); A.play('near'); }
      else if (e.type === 'railOn') { if (snd) A.play('clink'); if (play && e.pre) { const t = this.trickName({ ...e.pre, wasSwitch: false }); if (t.nm) this.award(`${t.nm} on`, t.pts, false); } }
      else if (e.type === 'recover') { this.rig.snap(); this.trails.lift(); this.cut = true; this.chase.snap(r, r.pos); this.white = Math.max(this.white, 0.55); }
    }
    r.events.length = 0;
  }
  /** What the yeti got up to, and what it is worth. */
  yetiEvents() {
    const y = this.yeti, r = this.rider, S = this.score, A = this.audio, play = this.state === 'play'; for (const e of y.events) {
      if (e.type === 'voice') { if (play) { const c = this.camera, d = c.position.distanceTo(y.pos), m = c.matrixWorldInverse.elements; A.voice(e.kind, 0.5 * clamp(16 / (d + 6)), ((y.pos.x - c.position.x) * m[0] + (y.pos.z - c.position.z) * m[8]) / Math.max(8, d) * 0.9); } continue; }
      if (e.type === 'five') { this.spray.burst(e.x, e.y, e.z, r.vel, 0.3); this.chase.shake(0.32); if (play) { A.play('slap'); this.award(e.air ? 'Flying five' : 'High five', e.air ? 700 : 400, false); r.flow = Math.min(1, r.flow + 0.12); store.set('five', this.fived = true); } }
      else if (e.type === 'bounce') { // off the belly and into the air
        this.spray.burst(e.x, e.y, e.z, r.vel, 0.8); this.chase.shake(0.5); this.rig.impact(4); r.vel.x = r.vel.x * 0.85 + e.side * 3; r.vel.z *= 0.92; r.vel.y = Math.max(r.vel.y, 0) * 0.4 + 6.2; if (r.mode === 'ground') r.launch(false); if (play) { A.play('boing'); this.award('Belly bounce', 250, false); }
      } else if (e.type === 'bump') { r.vel.x += e.side * 2.6; this.rig.impact(2.5); this.chase.shake(0.3); this.spray.burst(e.x, e.y, e.z, r.vel, 0.3); if (play) { A.play('boing'); this.hud.note('Yeti bump'); } }
      else if (e.type === 'over') { if (play) this.award('Over the yeti', 500, false); }
      else if (e.type === 'hit') { r.vel.multiplyScalar(0.95); this.spray.burst(e.x, e.y, e.z, r.vel, 0.55); this.rig.impact(3.5); this.chase.shake(0.45); if (play) { A.play('land', 0.35); this.hud.trick('Snowballed', '', true); } }
      else if (e.type === 'dodge' && play) { const n = 80 * S.mult; S.total += n; if (S.mult > 1) S.chain = 1; this.hud.note(`Dodged +${n}`); A.play('near'); }
    }
    y.events.length = 0;
  }
  live() { const r = this.rider; if (r.mode === 'rail') return `${r.railMax > 0.9 ? 'Boardslide' : '50-50'}  ${Math.round((160 + r.railT * 230) / 10) * 10}`; if (r.mode !== 'air' || r.airTime < 0.3) return ''; const d = Math.round(Math.abs(r.spin) / Math.PI) * 180, f = Math.round(Math.abs(r.flip) / 6.283 - 0.15); return [f ? (r.flip > 0 ? 'Backflip' : 'Frontflip') : '', d ? `${d}` : '', r.grab ? GRABS[r.grab].name : ''].filter(Boolean).join(' '); }

  simulate(dt) {
    const r = this.rider, play = this.state === 'play'; if (play && this.redo >= 0) { if (!this.input.keys.has('KeyR')) this.redo = -1; else if (this.runT - this.redo > 0.45) this.start(); }
    if (this.auto) this.drive(this.inp); else { this.input.air = r.mode === 'air'; this.input.read(this.inp); }
    if (r.finished) Object.assign(this.inp, { steer: 0, up: 0, down: this.doneT > 0.35 ? 1 : 0, jump: false, boost: false, flip: 0, grab: null });
    if (this.testInput) Object.assign(this.inp, this.testInput(this) || {});
    this.acc += dt; let n = 0; while (this.acc >= H && n < 12) { r.step(H, this.inp); this.acc -= H; n++; this.contact(H); } if (n === 12) this.acc = 0; if (n) this.input.taps.clear();
    const a = this.acc / H; this.rp.copy(r.prevPos).lerp(r.pos, a); this.rq.copy(r.prevQ).slerp(r.q, a);
    this.events(); this.yeti.update(dt, this); this.yetiEvents(); this.spray.uRiderP.value.copy(this.rp).addScaledVector(r.n, 0.75); this.spraying(dt);
    if (play) {
      const S = this.score; if (!r.finished) S.time += dt; this.runT += dt; S.top = Math.max(S.top, r.speed); if (r.mode === 'ground' && S.chain > 0) { S.chain = Math.max(0, S.chain - dt / 6); if (S.chain === 0) S.mult = 1; }
      S.shown = Math.abs(S.total - S.shown) < 1 ? S.total : damp(S.shown, S.total, 9, dt);
      const Y = this.yeti, tip = this.redo >= 0 ? REDO : !this.fived && Y.on && Y.act === 'five' && Y.ds > 6 && Y.ds < 85 && !r.finished ? FIVE : this.tips.filter((q) => this.runT > q[0] && this.runT < q[0] + 5.2)[0]; if (tip !== this.tip) { this.tip = tip; this.hud.hint(tip ? tip[1] : ''); }
      if (!r.finished && r.s > this.def.length) { r.finished = true; this.doneT = 0; this.audio.play('go'); } if (r.finished) { this.doneT += dt; if (this.doneT > 2.4) this.finish(); }
    }
  }
  finish() {
    this.state = 'done'; const S = this.score, id = this.def.id, k = this.def.length / 1000, tiers = [['Gold', 11000], ['Silver', 5500], ['Bronze', 2000]].map(([n, v]) => [n, Math.round((v * k) / 500) * 500]), m = tiers.find((t) => S.total >= t[1]), up = tiers[(m ? tiers.indexOf(m) : 3) - 1], prev = this.best[id]?.score || 0, rec = S.total > prev;
    if (rec) { this.best[id] = { score: S.total, time: S.time }; store.set('best', this.best); }
    this.hud.mode('done'); this.hud.hint(''); this.hud.results(this.def, { score: S.total, time: S.time, top: S.top, bestTrick: S.best, air: S.air, medal: m?.[0], next: up ? `${up[0]} at ${fmt(up[1])}` : '', record: rec && S.total > 0, best: prev });
  }

  menuCam(dt) { // a slow follow from the flanks, cutting between angles
    const a = this.auto, r = this.rider, c = this.chase, p = this.rp; a.cut -= dt; if (a.cut <= 0) { a.shot++; a.cut = 9; c.y.set(p.y); this.cut = true; a.k = 0; } a.k += dt;
    const sh = [[-0.95, 9.5, 1.7, 52], [0.55, 12, 4.2, 50], [2.5, 8, 1.4, 56], [-0.3, 10.5, 3.2, 60]][a.shot % 4], h = Math.atan2(r.vel.x, -r.vel.z); a.h = a.k < dt * 1.5 ? h : a.h + wrapPi(h - a.h) * (1 - Math.exp(-1.6 * dt));
    c.y.x += r.vel.y * dt; c.y.step(p.y, dt); const y = a.h + Math.PI + sh[0] + a.k * 0.035 * (a.shot & 1 ? 1 : -1), P = c.pos.set(p.x + Math.sin(y) * sh[1], 0, p.z - Math.cos(y) * sh[1]); P.y = Math.max(c.y.x + sh[2] + (Math.abs(sh[0]) < 1 ? sh[1] * 0.3 : 0), this.terrain.height(clamp(P.x, -250, 250), -P.z) + 1.1);
    const w = innerWidth > 900 ? 1.9 : 0, sx = Math.cos(y), sz = Math.sin(y); c.look.set(p.x - sx * -w, c.y.x + 1.1, p.z - sz * -w); c.roll = 0; c.fov = sh[3]; c.apply();
  }

  frame(t) { let dt = (t - this.lastT) / 1000; this.lastT = t; if (!(dt > 0)) return; this.tick(Math.min(dt, 0.05), dt); }
  tick(dt, raw = dt) {
    const r = this.rider, paused = this.state === 'pause', play = this.state === 'play'; if (this.input.playing !== play) this.input.setPlaying(play); if (this.state === 'menu') { this.input.taps.clear(); this.input.read(this.idle || (this.idle = {})); } // a pad has no key events: ask it
    if (paused) { if (this.pipe.stale || this.time !== this.stillT || !(++this.stillN % 15)) { this.stillT = this.time; this.stillN = 0; this.pipe.stale = false; this.draw(0.016, true); } this.audio.update(r, false); this.input.taps.clear(); this.input.read(this.inp); return; }
    this.time += dt; U.uTime.value = this.time; this.spray.update(this.time);
    this.simulate(dt); this.white = Math.max(0, this.white - dt * 2.2);
    this.rig.update(dt, r, this.rp, this.rq, this.wind); if (this.auto && this.state === 'menu') this.menuCam(dt); else this.chase.update(dt, r, this.rp, this.terrain);
    this.audio.update(r, this.state === 'play'); if (this.state === 'play') this.hud.update({ speed: r.speed, shown: this.score.shown, mult: this.score.mult, chain: this.score.chain, flow: r.flow, boost: r.boosting, charge: r.charge, air: r.mode === 'air', time: this.score.time, live: this.live(), prog: r.s / this.def.length });
    this.draw(dt, false); this.adapt(raw);
  }
  draw(dt, still) {
    const c = this.camera, r = this.rider, p = this.rp; this.renderer.info.reset();
    if (!still) { this.camV.copy(c.position).sub(this.lastCam).divideScalar(Math.max(dt, 1e-3)); if (this.cut || this.camV.length() > 90) this.camV.copy(r.vel); this.lastCam.copy(c.position); this.trails.update(p.x, -p.z); this.flakes.update(dt, this.wind, Math.max(this.def.weather.snow * QUALITY[this.qName].snow / 6000, smooth(20, 34, r.speed) * 0.10), this.camV); }
    this.spray.update(this.time); const f = this.camera.position, fx = lerp(p.x, f.x, 0.25), fs = -lerp(p.z, f.z, 0.25); this.snow.update(c, fx, fs, this.terrain, this.trails); this.pipe.aim(p); this.props.update(c, this.pipe.shadowCam, this.time, this.wind); this.yeti.cull(c, this.props.view, this.props.sun, this.pipe.h);
    this.pipe.shadows();
    this.pipe.render(this.scene, c, dt, { blur: still ? 0 : 0.62, exposure: this.exposure, rush: this.state === 'play' ? smooth(22, 40, r.speed) * 0.7 + (r.boosting ? 0.6 : 0) : 0, white: this.white * this.white, bloom: this.def.light.night ? 0.8 : 0.5, cut: this.cut }); this.cut = false;
  }
  lowable() { return this.qName !== 'Low' && !store.get('quality', null); } // only step in where nobody has picked a setting
  adapt(raw) { // drop internal resolution if the GPU can't hold ~50 fps
    if (document.hidden || raw > 0.4) { this.fn = 0; return; } if (devicePixelRatio !== this.dpr) this.resize(); // dragged to a monitor with other scaling
    if (!this.fn) this.span = 0; this.fn++; this.span += raw; this.ft = this.fn === 1 ? raw : lerp(this.ft, raw, Math.max(0.04, 1 / this.fn)); if (this.fn < 100 && (this.span < 1.4 || this.fn < 10)) return;
    const set = (v) => { this.scale = v; this.fn = 0; this.resize(); };
    // a drop that bought nothing means the frame rate is capped elsewhere (browser, battery saver): undo it and leave it
    if (this.probe) { const { ft, scale } = this.probe; this.probe = null; if (this.ft > ft * 0.94) { if (this.ft > 1 / 27 && this.lowable()) { this.setQuality('Low', true); return; } this.capped = this.time + 45; set(scale); return; } }
    if (this.ft > 1 / 48 && this.scale > this.floor + 0.005 && this.time > (this.capped || 0)) { this.probe = { ft: this.ft, scale: this.scale }; set(Math.max(this.floor, this.scale * clamp(Math.sqrt(1 / 58 / this.ft), 0.4, 0.85))); }
    else if (this.ft > 1 / 40 && this.scale <= this.floor + 0.005 && this.lowable()) this.setQuality('Low', true);
    else if (this.ft < 1 / 58 && this.scale < 1 && this.fn > 900) set(Math.min(1, this.scale * 1.12));
  }
}

const boot = () => { try { window.game = new Game(); } catch (e) { console.error(e); const b = document.getElementById('boot'); if (b) b.textContent = `Could not start: ${e.message}`; } };
(document.fonts?.load ? Promise.race([Promise.all([document.fonts.load('900 40px "Big Shoulders Display"'), document.fonts.load('500 16px "Familjen Grotesk"')]), new Promise((r) => setTimeout(r, 1500))]) : Promise.resolve()).then(boot, boot);
