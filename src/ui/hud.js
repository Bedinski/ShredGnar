import './styles.css';

const GLYPH = {
  blue: '<rect x="5" y="5" width="30" height="30" rx="3" fill="#2f7fe6" stroke="#fff" stroke-width="3"/>',
  black: '<path d="M20 2 38 20 20 38 2 20Z" fill="#14161d" stroke="#fff" stroke-width="3"/>',
  double: '<path d="M13 5 26 20 13 35 0 20Z" fill="#14161d" stroke="#fff" stroke-width="2.6"/><path d="M27 5 40 20 27 35 14 20Z" fill="#14161d" stroke="#fff" stroke-width="2.6"/>',
  park: '<path d="M8 4h24a5 5 0 0 1 5 5v22a5 5 0 0 1-5 5H8a5 5 0 0 1-5-5V9a5 5 0 0 1 5-5Z" fill="#f28a1c" stroke="#fff" stroke-width="3"/>',
};
// both sets are in the page; the body's .touch class picks one
const KEYS = '<div class="keys"><b>A D</b><span>carve, or spin in the air</span><b>W S</b><span>tuck for speed, brake</span><b>Space</b><span>hold to load, release to pop</span><b>Q</b><span>back flip, or front flip with W</span><b>E</b><span>hold in the air to grab</span><b>Shift</b><span>spend flow on speed</span><b>R M F Esc</b><span>restart (hold), mute, full screen, pause</span></div>'
  + '<div class="keys pk"><b>Left stick</b><span>carve and tuck, or spin in the air</span><b>A</b><span>hold to load, release to pop</span><b>B</b><span>back flip, or front flip with stick up</span><b>X Y LB</b><span>grabs</span><b>LT RT</b><span>brake, spend flow on speed</span><b>View, Menu</b><span>restart, pause</span></div>'
  + '<div class="keys tk"><b>Drag</b><span>left side: carve, or spin in the air</span><b>Up, down</b><span>tuck and brake</span><b>Pop</b><span>hold to load, release at the lip</span><b>Grab</b><span>hold in the air, new grab each time</span><b>Boost</b><span>spend flow on speed; in the air it is Flip (push up for a front flip)</span></div>';
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
export const fmt = (n) => Math.round(n).toLocaleString('en-US');
export const clock = (t) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}`;

export class Hud {
  constructor(root, resorts, cb) {
    this.cb = cb; this.resorts = resorts;
    root.innerHTML = `
    <div id="hud" class="off">
      <div id="score" class="st"><b>0</b><span></span><div id="chain"><i></i></div></div>
      <div id="clock" class="st"></div>
      <div id="line"><svg viewBox="0 0 46 300" preserveAspectRatio="none" aria-hidden="true"></svg></div>
      <div id="trick" class="gone st"><span class="n"></span><span class="p"></span></div>
      <div id="note" class="st"></div><div id="live" class="st"></div>
      <div id="speed" class="st"><b>0</b><span>km/h</span><div id="flow"><i></i></div></div>
      <div id="hint" style="opacity:0"></div>
      <div id="stick" aria-hidden="true"><i></i></div>
      <div id="pads"><button id="bJ">Pop</button><button id="bG">Grab</button><button id="bB">Boost</button><button id="bP" aria-label="Pause"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14M16 5v14" stroke="currentColor" stroke-width="4.5" stroke-linecap="round"/></svg></button></div>
    </div>
    <div id="menu"><section class="board">
      <h1>Shred<br>Gnar</h1>
      <div class="lodge"><div class="runs">${resorts.map((r, i) => `<button class="run" id="run-${r.id}" data-i="${i}" aria-pressed="false"><svg viewBox="0 0 40 40" aria-hidden="true">${GLYPH[r.grade]}</svg><span><b>${esc(r.name)}</b><small>${esc(r.place)}, ${esc(r.gradeName.toLowerCase())}</small></span><i></i></button>`).join('')}</div>
      <div class="facts"><p></p><dl><div><dt>Vertical</dt><dd id="fV"></dd></div><div><dt>Run</dt><dd id="fL"></dd></div><div><dt>Snow</dt><dd id="fS"></dd></div></dl></div>
      <button class="go" id="go"><span>Drop in</span><svg viewBox="0 0 34 34" aria-hidden="true"><path d="M4 8c9 0 8 18 26 18M21 17l10 9-12 5" fill="none" stroke="currentColor" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
      ${KEYS}
      <div class="opts"><button class="chip" id="oS"></button><button class="chip" id="oQ"></button><button class="chip" id="oF" hidden></button></div></div>
    </section></div><div id="over"></div>`;
    this.menu = $('#menu'); this.hud = $('#hud'); this.over = $('#over');
    this.e = { score: $('#score b'), mult: $('#score span'), chain: $('#chain'), chainI: $('#chain i'), speed: $('#speed b'), flow: $('#flow'), flowI: $('#flow i'), clock: $('#clock'), trick: $('#trick'), tn: $('#trick .n'), tp: $('#trick .p'), live: $('#live'), note: $('#note'), hint: $('#hint'), line: $('#line svg'), pads: $('#pads'), bJ: $('#bJ'), bB: $('#bB') };
    root.querySelectorAll('.run').forEach((b) => b.addEventListener('click', () => cb.pick(+b.dataset.i)));
    $('#go').addEventListener('click', () => cb.start()); $('#oS').addEventListener('click', () => cb.mute()); $('#oQ').addEventListener('click', () => cb.quality());
    $('#bP').addEventListener('click', () => cb.pause());
    if (document.fullscreenEnabled) { // Android and tablets; iPhones get the same from Add to Home Screen
      const f = $('#oF'), lab = () => (f.textContent = document.fullscreenElement ? 'Exit full screen' : 'Full screen'); f.hidden = false; lab(); document.addEventListener('fullscreenchange', lab);
      f.addEventListener('click', () => cb.full());
    }
    this.last = {};
  }
  setOptions(muted, q) { this.sound = muted ? 'Sound off' : 'Sound on'; $('#oS').textContent = this.sound; const p = $('#pS'); if (p) p.textContent = this.sound; $('#oQ').textContent = `Graphics: ${q}`; }
  theme(def) {
    const s = document.documentElement.style, h = (c) => '#' + c.toString(16).padStart(6, '0'), t = { bluebird: ['#143463', '#fbf6ea', '#f2542d'], yukimori: ['#2b2a5e', '#fff1ee', '#e8456b'], colduloup: ['#2a2145', '#fff0dc', '#e2622f'], revontuli: ['#0c1734', '#e9fff8', '#d83c96'] }[def.id];
    s.setProperty('--ink', t[0]); s.setProperty('--paper', t[1]); s.setProperty('--hot', t[2]); $('meta[name=theme-color]')?.setAttribute('content', t[0]);
  }
  /** Instant feedback for a tap; select() fills in the rest once the hill is built. */
  mark(i) { this.theme(this.resorts[i]); document.querySelectorAll('.run').forEach((b, k) => b.setAttribute('aria-pressed', k === i)); }
  select(i, def, stats, best) {
    this.mark(i);
    document.querySelectorAll('.run').forEach((b, k) => { const v = best[this.resorts[k].id]; $('i', b).textContent = v ? fmt(v.score) : ''; });
    $('.facts p').textContent = def.blurb; $('#fV').textContent = `${stats.drop} m`; $('#fL').textContent = `${(def.length / 1000).toFixed(1)} km`;
    $('#fS').textContent = def.snow.powder > 0.8 ? 'Deep powder' : def.snow.powder > 0.3 ? 'Wind-buffed' : 'Corduroy';
    const N = 40, pts = Array.from({ length: N + 1 }, (_, k) => stats.path(k / N)), mx = Math.max(...pts.map(Math.abs), 20); this.pathPts = pts.map((p) => 23 + (p / mx) * 17);
    const d = 'M' + this.pathPts.map((x, k) => `${x.toFixed(1)} ${((k / N) * 300).toFixed(1)}`).join('L');
    this.e.line.innerHTML = `<path d="${d}" fill="none" stroke="${getComputedStyle(document.documentElement).getPropertyValue('--ink')}" stroke-width="11" stroke-linecap="round"/><path d="${d}" fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round"/><circle r="9" fill="var(--hot)" stroke="var(--ink)" stroke-width="4"/>`;
    this.dot = $('circle', this.e.line); this.last.dt = null;
  }
  mode(m) { this.hud.classList.remove('still'); this.menu.classList.toggle('off', m !== 'menu'); this.menu.inert = m !== 'menu'; this.hud.classList.toggle('off', m === 'menu' || m === 'done'); if (m !== 'pause' && m !== 'done') this.over.innerHTML = ''; if (m === 'menu') { this.e.trick.className = 'gone st'; } }
  set(k, v, fn) { if (this.last[k] !== v) { this.last[k] = v; fn(v); } }
  update(g) {
    const e = this.e;
    this.set('sp', Math.round(g.speed * 3.6), (v) => (e.speed.textContent = v)); this.set('sc', Math.round(g.shown), (v) => (e.score.textContent = fmt(v)));
    this.set('mu', g.mult, (v) => { e.mult.textContent = v > 1 ? `×${v}` : ''; if (v > 1) e.mult.animate?.([{ transform: 'scale(1.7)' }, { transform: 'scale(1)' }], { duration: 260, easing: 'ease-out' }); });
    const on = g.chain > 0 && g.mult > 1; this.set('co', on, (v) => (e.chain.style.opacity = v ? 1 : 0)); if (on) this.set('cv', Math.round(g.chain * 200), (v) => (e.chainI.style.transform = `scaleX(${v / 200})`));
    this.set('fw', Math.round(g.flow * 250), (v) => (e.flowI.style.transform = `scaleX(${v / 250})`)); this.set('ff', g.flow > 0.97, (v) => e.flow.classList.toggle('full', v)); this.set('fo', g.boost, (v) => e.flow.classList.toggle('on', v));
    this.set('ch', Math.round(g.charge * 40), (v) => e.bJ.style.setProperty('--v', v / 40)); this.set('fl', Math.round(g.flow * 60), (v) => e.bB.style.setProperty('--v', v / 60));
    this.set('pc', (g.air ? 1 : 0) + (g.flow > 0.97 ? 2 : 0) + (g.flow < 0.06 ? 4 : 0), (v) => (e.pads.className = `${v & 1 ? 'air' : ''} ${v & 2 ? 'full' : ''} ${v & 4 ? 'dry' : ''}`)); this.set('fb', !!g.air, (v) => (e.bB.textContent = v ? 'Flip' : 'Boost'));
    this.set('ck', Math.floor(g.time * 10), () => (e.clock.textContent = clock(g.time)));
    this.set('lv', g.live, (v) => { e.live.textContent = v || e.live.textContent; e.live.style.opacity = v ? 1 : 0; });
    if (this.dot) this.set('dt', Math.round(g.prog * 600), () => { const k = Math.min(1, Math.max(0, g.prog)) * 40, i = Math.min(39, Math.floor(k)), x = this.pathPts[i] + (this.pathPts[i + 1] - this.pathPts[i]) * (k - i); this.dot.setAttribute('cx', x.toFixed(1)); this.dot.setAttribute('cy', (k * 7.5).toFixed(1)); });
  }
  trick(name, pts, bad) { const t = this.e.trick; this.e.tn.textContent = name; this.e.tp.textContent = pts || ''; t.className = 'st'; void t.offsetWidth; t.className = 'st pop' + (bad ? ' bad' : ''); clearTimeout(this.tt); this.tt = setTimeout(() => t.classList.add('gone'), 1500); }
  note(s) { const n = this.e.note; n.textContent = s; n.style.opacity = 1; clearTimeout(this.nt); this.nt = setTimeout(() => (n.style.opacity = 0), 750); }
  hint(s) { const h = this.e.hint; if (s) h.textContent = s; h.style.opacity = s ? 1 : 0; this.hud.classList.toggle('tip', !!s); }
  pause() {
    this.hud.classList.add('still');
    this.over.innerHTML = `<div class="sheet"><div class="ticket paused" role="dialog" aria-label="Paused"><h2>Paused</h2><p>The mountain can wait.</p>${KEYS}<div class="acts"><button class="go" id="pR">Keep riding</button><div class="row"><button class="chip" id="pA">Restart run</button><button class="chip" id="pM">Resorts</button><button class="chip" id="pS">${this.sound}</button></div></div></div></div>`;
    $('#pR').onclick = () => this.cb.pause(); $('#pA').onclick = () => this.cb.start(); $('#pM').onclick = () => this.cb.menu(); $('#pS').onclick = () => this.cb.mute(); $('#pR').focus({ preventScroll: true });
  }
  results(def, r) {
    const M = { Gold: ['#ffc933', '#c98a00'], Silver: ['#d5dfec', '#8696ad'], Bronze: ['#e39a62', '#9c5a2b'] }[r.medal];
    this.over.innerHTML = `<div class="sheet"><div class="ticket done" role="dialog" aria-label="Run complete">
      <div class="top">${M ? `<svg class="medal" viewBox="0 0 92 92" role="img" aria-label="${r.medal} medal"><path d="M26 2h16l8 34H36ZM66 2H50l-8 34h14Z" fill="var(--hot)"/><circle cx="46" cy="60" r="29" fill="${M[0]}" stroke="${M[1]}" stroke-width="4"/><path d="M29 70 41 50l6 9 5-7 12 18Z" fill="${M[1]}"/></svg>` : ''}<h2>${esc(def.name)}</h2><p>${r.record ? 'New best run.' : r.best ? `Best so far ${fmt(r.best)}.` : 'Run complete.'}</p><div class="big">${fmt(r.score)}</div></div>
      <table><tbody>${[['Time', clock(r.time)], ['Top speed', `${Math.round(r.top * 3.6)} km/h`], ['Best trick', r.bestTrick ? `${r.bestTrick.name}, ${fmt(r.bestTrick.pts)}` : 'None landed'], ['Longest air', `${r.air.toFixed(1)} s`], [r.next ? `Next medal` : 'Medal', r.next || 'Gold, nothing left to prove']].map((q) => `<tr><td>${q[0]}</td><td>${esc(q[1])}</td></tr>`).join('')}</tbody></table>
      <div class="acts"><button class="go" id="rA">Ride again</button><div class="row"><button class="chip" id="rM">Resorts</button><button class="chip" id="rN">Next resort</button></div></div></div></div>`;
    $('#rA').onclick = () => this.cb.start(); $('#rM').onclick = () => this.cb.menu(); $('#rN').onclick = () => this.cb.nextResort(); $('#rA').focus({ preventScroll: true });
  }
}
