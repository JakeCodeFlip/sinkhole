// The TV screen. Everything visible is derived from the latest state snapshot plus the clock,
// so repeated, skipped or late snapshots all land in the right place.
import { TIER, COLORS, CLASH, store, connect } from '/net.js';

const $ = id => document.getElementById(id);
const TIERS = [10, 15, 30, 60, 85, 100];
const K_ROOM = 'sinkhole.tv', K_SEEN = 'sinkhole.seen', K_MUTE = 'sinkhole.muted';
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const metres = score => (Math.round(score * 10)).toLocaleString('en-US') + ' m';
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const setText = (node, text) => { if (node.textContent !== text) node.textContent = text; };
const listNames = a => a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a.at(-1);

let S = null;            // latest state
let screen = 'wait';     // wait | start | lobby | play | reveal | vote | final
let creating = false, tvToken = null, U = 1, DW = 1920, DH = 1080, MX = 77, MY = 43;

/* ------------------------------------------------------------------ sound */
const snd = (() => {
  let ac, out, noiseBuf, muted = !!store.get(K_MUTE);
  function unlock() {
    const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
    if (!ac) {
      ac = new AC(); const comp = ac.createDynamicsCompressor(); out = ac.createGain();
      out.gain.value = muted ? 0 : .8; out.connect(comp); comp.connect(ac.destination);
      noiseBuf = ac.createBuffer(1, ac.sampleRate, ac.sampleRate); const d = noiseBuf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    if (ac.state === 'suspended') ac.resume().catch(() => {});
  }
  const ready = () => ac && ac.state === 'running' && !muted;
  function env(node, at, peak, attack, decay) {
    const g = ac.createGain(); g.gain.setValueAtTime(.0001, at); g.gain.exponentialRampToValueAtTime(peak, at + attack);
    g.gain.exponentialRampToValueAtTime(.0001, at + attack + decay); node.connect(g); g.connect(out); return g;
  }
  function tone(type, f0, f1, delay, peak, attack, decay) {
    const o = ac.createOscillator(), at = ac.currentTime + delay; o.type = type;
    o.frequency.setValueAtTime(f0, at); if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, at + attack + decay);
    env(o, at, peak, attack, decay); o.start(at); o.stop(at + attack + decay + .05);
  }
  function noise(type, f0, f1, q, delay, peak, attack, decay) {
    const s = ac.createBufferSource(), f = ac.createBiquadFilter(), at = ac.currentTime + delay; s.buffer = noiseBuf; s.loop = true;
    f.type = type; f.Q.value = q; f.frequency.setValueAtTime(f0, at); f.frequency.exponentialRampToValueAtTime(f1, at + attack + decay);
    s.connect(f); env(f, at, peak, attack, decay); s.start(at, Math.random() * .5); s.stop(at + attack + decay + .05);
  }
  const bell = (f, delay, peak, decay) => { tone('sine', f, f, delay, peak, .005, decay); tone('sine', f * 2.76, f * 2.76, delay, peak * .35, .003, decay * .5); };
  const play = fn => (...a) => { if (ready()) fn(...a); };
  return {
    unlock,
    get muted() { return muted; },
    toggle() { muted = !muted; store.set(K_MUTE, muted || null); unlock(); if (out) out.gain.value = muted ? 0 : .8; },
    join: play(() => { tone('triangle', 330, 494, 0, .3, .01, .16); }),
    lock: play(() => { noise('bandpass', 2600, 1800, 3, 0, .5, .002, .04); tone('triangle', 880, 660, .015, .25, .003, .1); }),
    tick: play(left => { tone('square', left === 1 ? 1100 : 820, left === 1 ? 1100 : 820, 0, .13, .002, .07); noise('highpass', 3000, 3000, 1, 0, .16, .001, .03); }),
    ask: play(() => { tone('triangle', 196, 196, 0, .4, .01, .25); tone('triangle', 294, 294, .12, .4, .01, .4); }),
    fall: play(s => { noise('bandpass', 1700, 260, 1.4, 0, .5, s * .7, s * .4); tone('sine', 620, 120, 0, .1, .02, s); }),
    hit: play(tier => {
      const k = TIERS.indexOf(tier);
      tone('sine', 150 - k * 12, 38, 0, .8, .004, .22 + k * .09); noise('lowpass', 900 + k * 260, 120, .7, 0, .6, .002, .12 + k * .05);
      if (k === 1) bell(1250, .02, .1, .2);
      if (k >= 3) [523, 659, 784].slice(0, k - 1).forEach((f, i) => bell(f * (k === 4 ? .75 : 1), .04 + i * .06, .18, .7 + k * .15));
      if (k === 5) [523, 659, 784, 1047, 1319, 1568].forEach((f, i) => bell(f, .12 + i * .085, .24, 1.5));
    }),
    snag: play(() => { tone('sawtooth', 210, 90, 0, .2, .005, .22); tone('sawtooth', 160, 70, .14, .2, .005, .26); }),
    miss: play(() => { tone('triangle', 196, 147, 0, .3, .01, .3); }),
    win: play(() => {
      [[392, 0], [392, .16], [392, .32], [523, .48], [466, .8], [523, 1.02], [659, 1.24], [784, 1.5]].forEach(([f, t]) => {
        const long = t === 1.5 ? 1.4 : .24; tone('sawtooth', f, f, t, .13, .01, long); tone('triangle', f / 2, f / 2, t, .3, .01, long); });
      bell(1568, 1.55, .14, 1.8); bell(2093, 1.7, .1, 1.8);
    }),
  };
})();

/* --------------------------------------------------------------- painting */
// All static rock is painted once per window size into canvases; frames only blit.
function rand(seed) { let a = seed >>> 0 || 1; return () => { a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const poly = (c, pts, fill) => { c.beginPath(); pts.forEach((p, i) => i ? c.lineTo(p[0], p[1]) : c.moveTo(p[0], p[1])); c.closePath(); if (fill) { c.fillStyle = fill; c.fill(); } };
const LIGHT = a => `rgba(255,240,214,${a})`, DARK = a => `rgba(20,15,20,${a})`;
function ridge(seed, y, amp, step = 84) { const r = rand(seed), p = []; for (let x = -40; x < DW + step * 2; x += step * (.6 + r() * .8)) p.push([x, y + (r() - .5) * 2 * amp]); return p; }

const art = {
  chips(c, r, x0, y0, w, h, n) { // flat angular facets so the rock doesn't read as a plain fill
    for (let i = 0; i < n; i++) {
      const x = x0 + r() * w, y = y0 + r() * h, s = 14 + r() * 46;
      poly(c, [[x, y], [x + s * (1.2 + r()), y - s * .25 * r()], [x + s * (.9 + r() * .7), y + s * (.3 + r() * .3)], [x + s * .2, y + s * .35]], r() < .5 ? LIGHT(.05 + r() * .06) : DARK(.1 + r() * .14));
    }
  },
  root(c, r, x, y, len) {
    c.strokeStyle = '#C49A6C'; c.lineCap = 'round'; c.lineJoin = 'bevel';
    const grow = (x, y, a, l, w) => { if (w < 2) return; const n = 3; let px = x, py = y; for (let i = 0; i < n; i++) { a += (r() - .5) * .7; const nx = px + Math.cos(a) * l / n, ny = py + Math.sin(a) * l / n; c.lineWidth = w * (1 - i / n * .5); c.beginPath(); c.moveTo(px, py); c.lineTo(nx, ny); c.stroke(); px = nx; py = ny; if (r() < .75) grow(px, py, a + (r() < .5 ? -.7 : .7), l * .55, w * .5); } };
    grow(x, y, Math.PI / 2, len, 13);
  },
  bone(c, r, x, y, s, a) {
    c.save(); c.translate(x, y); c.rotate(a); c.fillStyle = '#EADBC0';
    poly(c, [[-s, -s * .1], [-s * 1.12, -s * .3], [-s * 1.35, -s * .22], [-s * 1.33, 0], [-s * 1.38, s * .2], [-s * 1.12, s * .3], [-s, s * .1], [s, s * .1], [s * 1.12, s * .3], [s * 1.36, s * .22], [s * 1.32, 0], [s * 1.36, -s * .22], [s * 1.12, -s * .3], [s, -s * .1]], '#EADBC0');
    c.restore();
  },
  shell(c, r, x, y, s) { // ammonite: an angular spiral
    c.save(); c.translate(x, y); c.rotate(r() * 6);
    const pts = []; for (let i = 0; i <= 26; i++) { const a = i * .52, q = s * (1 - i / 29); pts.push([Math.cos(a) * q, Math.sin(a) * q]); }
    poly(c, pts.slice(0, 13), '#E4D8BE'); c.strokeStyle = '#7C6D55'; c.lineWidth = s * .09; c.lineJoin = 'bevel'; c.beginPath(); pts.forEach((p, i) => i ? c.lineTo(...p) : c.moveTo(...p)); c.stroke();
    c.lineWidth = s * .05; for (let i = 0; i < 12; i++) { const a = i * .52 + .26, o = s * (1 - i / 29); c.beginPath(); c.moveTo(Math.cos(a) * o * .93, Math.sin(a) * o * .93); c.lineTo(Math.cos(a) * o * .66, Math.sin(a) * o * .66); c.stroke(); }
    c.restore();
  },
  crystals(c, r, x, y, s, a, cols) {
    c.save(); c.translate(x, y); c.rotate(a);
    for (const [k, lean] of [[.62, -.62], [.7, .55], [1, -.14], [.52, .24]]) {
      const h = s * k * (.9 + r() * .3), w = s * .17 * (.8 + r() * .5); c.save(); c.rotate(lean);
      poly(c, [[-w, 0], [-w, -h * .78], [0, -h], [w, -h * .74], [w, 0]], cols[1]); poly(c, [[-w, 0], [-w, -h * .78], [0, -h], [-w * .15, -h * .7], [-w * .15, 0]], cols[0]); poly(c, [[w * .45, 0], [w * .45, -h * .74], [w, -h * .74], [w, 0]], cols[2]); c.restore();
    }
    c.restore();
  },
  cube(c, r, x, y, s) {
    c.save(); c.translate(x, y); c.rotate((r() - .5) * .9);
    poly(c, [[0, -s], [s * .9, -s * .5], [0, 0], [-s * .9, -s * .5]], '#F3CC63'); poly(c, [[-s * .9, -s * .5], [0, 0], [0, s], [-s * .9, s * .5]], '#C8901F'); poly(c, [[s * .9, -s * .5], [0, 0], [0, s], [s * .9, s * .5]], '#8F6313');
    c.restore();
  },
  vein(c, r, x, y, len, cols) {
    let px = x, py = y, w = 9 + r() * 12; const top = [], bot = [];
    for (let d = 0; d < len; d += 60 + r() * 60) { top.push([px, py - w * r()]); bot.unshift([px, py + w * r()]); px += 60 + r() * 60; py += (r() - .5) * 74; }
    top.push([px, py]); poly(c, top.concat(bot), cols[0]);
    c.strokeStyle = cols[1]; c.lineWidth = 3; c.beginPath(); top.forEach((p, i) => i ? c.lineTo(p[0], p[1] + 5) : c.moveTo(p[0], p[1] + 5)); c.stroke();
  },
  nugget(c, r, x, y, s) {
    poly(c, [[x - s, y], [x - s * .5, y - s * .7], [x + s * .4, y - s * .8], [x + s, y - s * .1], [x + s * .6, y + s * .6], [x - s * .4, y + s * .7]], '#E7B33A');
    poly(c, [[x - s * .5, y - s * .7], [x + s * .4, y - s * .8], [x + s * .1, y - s * .1], [x - s * .5, y]], '#FFF0A3');
  },
  star(c, x, y, s, col) { poly(c, [[x, y - s], [x + s * .18, y - s * .18], [x + s, y], [x + s * .18, y + s * .18], [x, y + s], [x - s * .18, y + s * .18], [x - s, y], [x - s * .18, y - s * .18]], col); },
  adit(c, r, x, y, side) { // an old side tunnel with a parked mine cart; x is the shaft wall
    c.save(); c.translate(x, y); c.scale(side, 1);
    poly(c, [[-30, 0], [-30, -190], [40, -214], [300, -206], [420, -150], [420, 0]], '#100B10');
    c.fillStyle = '#8A5E3C'; c.fillRect(-4, -190, 24, 190); c.fillRect(210, -190, 24, 190); c.fillRect(-34, -214, 330, 26); c.fillStyle = '#5E3D27'; c.fillRect(14, -190, 6, 190); c.fillRect(228, -190, 6, 190); c.fillRect(-34, -194, 330, 6);
    c.fillStyle = '#8A5E3C'; for (let i = -20; i < 400; i += 52) c.fillRect(i, 0, 30, 14); c.fillStyle = '#A7A3AB'; c.fillRect(-46, -8, 470, 8);
    poly(c, [[52, -104], [196, -104], [178, -34], [70, -34]], '#7C8794'); poly(c, [[52, -104], [196, -104], [193, -90], [56, -90]], '#B3BDC7');
    art.nugget(c, r, 96, -112, 22); art.nugget(c, r, 140, -116, 26); art.nugget(c, r, 170, -108, 16);
    for (const wx of [92, 156]) { poly(c, Array.from({ length: 8 }, (_, i) => [wx + Math.cos(i * .785 + .4) * 19, -24 + Math.sin(i * .785 + .4) * 19]), '#3A343E'); c.fillStyle = '#A7A3AB'; c.fillRect(wx - 4, -28, 8, 8); }
    c.restore();
  },
};
const TEAL = ['#A6F2E6', '#4FD0C0', '#23877E'], RED = ['#FF6240', '#FFB199'], GOLD = ['#E7B33A', '#FFF0A3'], BLUE = ['#B9CCFF', '#7E97E8', '#42549C'];

// [top (in screen heights), colour, what is buried in it]
const LAYERS = [[.64, '#6E4528', 'root'], [1.12, '#80502D', 'root'], [1.52, '#8A5130', 'bone'], [2.02, '#7A5C28', 'cube'], [2.5, '#776E60', 'shell'], [3.02, '#655F5B', 'bone'], [3.42, '#4A5162', 'adit'],
  [4.0, '#35405A', 'shell'], [4.46, '#1F565E', 'crystal'], [5.02, '#1C4150', 'crystal'], [5.5, '#2B2F5C', 'blue'], [6.0, '#40243A', 'vein'], [6.5, '#321A2C', 'vein'], [7.0, '#4C3416', 'gold'], [7.6, '#5E4218', 'gold'], [9, '#5E4218', '']];
const hash = n => rand(n * 7919 + 13)();
const wallX = (j, side) => 26 + hash(j * 2 + side) * 58;     // jagged shaft wall, stable in world space

function newCanvas() { const c = document.createElement('canvas'); c.width = $('world').width; c.height = $('world').height; const x = c.getContext('2d'); x.scale(c.width / DW, c.height / DH); return [c, x]; }

function bury(c, kind, seed, y0, y1) {
  const r = rand(seed), h = y1 - y0, spots = [];
  // Mostly near the walls, a few faint ones behind the play area.
  for (let i = 0; i < 9; i++) { const near = i < 5; spots.push([near ? (i % 2 ? DW - 10 - r() * 130 : 10 + r() * 130) : 300 + r() * (DW - 600), y0 + 70 + r() * Math.max(20, h - 130)]); }
  spots.forEach(([x, y], i) => {
    if (kind === 'root') { if (i < 7) art.root(c, r, x, y0 + 6, 130 + r() * 190); }
    else if (kind === 'bone') { if (i < 6) art.bone(c, r, x, y, 34 + r() * 30, r() * 3); }
    else if (kind === 'shell') { if (i < 7) art.shell(c, r, x, y, 34 + r() * 40); }
    else if (kind === 'cube') { const s = 14 + r() * 20; art.cube(c, r, x, y, s); art.cube(c, r, x + s * 1.7, y + s * .8, s * .7); }
    else if (kind === 'crystal' || kind === 'blue') art.crystals(c, r, x, y, 80 + r() * 100, (r() - .5) * 1.4, kind === 'blue' ? BLUE : TEAL);
    else if (kind === 'vein') { if (i < 6) art.vein(c, r, x - 200, y, 260 + r() * 360, RED); }
    else if (kind === 'gold') { if (i < 4) art.vein(c, r, x - 200, y, 200 + r() * 300, GOLD); art.nugget(c, r, x, y, 12 + r() * 22); }
  });
}
function shaftPath(c, yTop, yBot) {
  const step = 96, j0 = Math.floor(yTop / step) - 1, j1 = Math.ceil(yBot / step) + 1, L = [], R = [];
  for (let j = j0; j <= j1; j++) { L.push([wallX(j, 0), j * step]); R.unshift([DW - wallX(j, 1), j * step]); }
  return { L, R, all: L.concat(R) };
}
function paintWorld(k) {
  const [cv, c] = newCanvas(), top = k * DH, bot = top + DH; c.translate(0, -top);
  if (k === 0) paintSky(c, LAYERS[0][0] * DH);
  LAYERS.forEach(([t, col, kind], i) => {
    const y0 = t * DH, y1 = (LAYERS[i + 1]?.[0] ?? t + 1) * DH; if (y1 < top - 260 || y0 > bot + 60) return;
    const line = i ? ridge(900 + i, y0, 20) : ridge(900, y0, 5), body = line.concat([[DW + 200, bot + 80], [-60, bot + 80]]);
    poly(c, body, col); c.save(); poly(c, body); c.clip();
    art.chips(c, rand(50 + i), 0, y0, DW, y1 - y0, 46); poly(c, line.concat(line.map(p => [p[0] + 14, p[1] + 15]).reverse()), LIGHT(.13));
    if (kind !== 'adit') bury(c, kind, 300 + i, y0, y1); c.restore();
    if (i === 0) { const r = rand(4); for (let x = 0; x < DW; x += 13) { const h = 8 + r() * 20; poly(c, [[x - 6, y0 + 9], [x + (r() - .5) * 12, y0 - h], [x + 9, y0 + 9]], r() < .5 ? '#6D7A35' : '#4E5C2A'); } }
  });
  // The shaft: everything between the walls falls into shadow.
  const yTop = k === 0 ? LAYERS[0][0] * DH + 26 : top - 100, s = shaftPath(c, yTop, bot + 100);
  if (k === 0) { c.save(); c.beginPath(); c.rect(-50, yTop, DW + 100, DH * 2); c.clip(); }
  poly(c, s.all, DARK(.82));
  for (const [side, sign] of [[s.L, 1], [s.R, -1]]) { const n = side.length; for (let i = 0; i < n - 1; i++) { const a = side[i], b = side[i + 1]; poly(c, [a, b, [b[0] + 30 * sign, b[1]], [a[0] + 30 * sign, a[1]]], DARK(.38)); } }
  if (k === 0) c.restore();
  LAYERS.forEach(([t, , kind]) => { if (kind !== 'adit') return; const y = (t + .36) * DH; if (y + 40 > top && y - 260 < bot) { art.adit(c, rand(77), DW - 290, y, 1); poly(c, [[DW - 340, y - 230], [DW + 200, y - 230], [DW + 200, y + 20], [DW - 340, y + 20]], DARK(.5)); } });
  return cv;
}
function paintSky(c, ground) {
  c.fillStyle = '#1D1620'; c.fillRect(0, 0, DW, ground + 40);
  const band = (y, col, seed, amp) => poly(c, ridge(seed, y, amp, 190).concat([[DW + 300, ground + 40], [-60, ground + 40]]), col);
  c.fillStyle = '#2B1D26'; c.fillRect(0, ground * .62, DW, ground); c.fillStyle = '#45282A'; c.fillRect(0, ground * .78, DW, ground); c.fillStyle = '#6E3B2A'; c.fillRect(0, ground * .89, DW, ground);
  band(ground * .9, '#382127', 21, 34); band(ground * .97, '#24171D', 22, 18);
}
// Start screen: the letters stand on the turf and the O has gone down its own hole.
function paintSurface() {
  const cv = $('surface'), c = cv.getContext('2d'); c.setTransform(cv.width / DW, 0, 0, cv.height / DH, 0, 0);
  const O = $('bigO').getBoundingClientRect(), T = $('title').getBoundingClientRect(), ox = (O.left + O.right) / 2 / U, ow = O.width / U, g = T.bottom / U;
  paintSky(c, g);
  const bands = [[g, '#6E4528'], [g + 150, '#7E4B2C'], [g + 330, '#6A5026'], [g + 470, '#5D564D']];
  bands.forEach(([y, col], i) => { const line = ridge(60 + i, y, i ? 16 : 3), body = line.concat([[DW + 200, DH + 60], [-60, DH + 60]]); poly(c, body, col); c.save(); poly(c, body); c.clip(); art.chips(c, rand(80 + i), 0, y, DW, 170, 34); poly(c, line.concat(line.map(p => [p[0] + 14, p[1] + 13]).reverse()), LIGHT(.12)); c.restore(); });
  const r = rand(5); for (const x of [DW * .565, DW * .76, DW * .93, DW * .985]) art.root(c, r, x, g + 4, 170 + r() * 90);
  art.bone(c, r, DW * .9, g + 262, 52, -.35); art.shell(c, r, DW * .8, g + 405, 50); art.shell(c, r, DW * .965, g + 440, 34); art.cube(c, r, DW * .86, g + 400, 22);
  const L = [], R = []; for (let y = g - 6, i = 0; y < DH + 80; y += 62, i++) { const w = ow * .5 + 16 + (i < 2 ? (2 - i) * 9 : 0); L.push([ox - w - hash(i + 400) * 26, y]); R.unshift([ox + w + hash(i + 500) * 26, y]); }
  poly(c, L.concat(R), '#140F14'); for (let i = 0; i < L.length - 1; i++) poly(c, [L[i], L[i + 1], [L[i + 1][0] + 13, L[i + 1][1]], [L[i][0] + 13, L[i][1]]], DARK(.5)), poly(c, [L[i], L[i + 1], [L[i + 1][0] - 9, L[i + 1][1]], [L[i][0] - 9, L[i][1]]], DARK(.35));
  const s = rand(4); for (let x = 0; x < DW; x += 13) { const h = 8 + s() * 18; if (Math.abs(x - ox) < ow * .5 + 30) continue; poly(c, [[x - 6, g + 8], [x + (s() - .5) * 12, g - h], [x + 9, g + 8]], s() < .5 ? '#6D7A35' : '#4E5C2A'); }
  // Soil goes dark behind the pitch so the words are easy to read.
  poly(c, [[-10, g + 26], [MX + 890, g + 34], [MX + 940, g + 200], [MX + 905, DH + 10], [-10, DH + 10]], DARK(.72));
}
// Reveal: the six tiers as strata, in tier order.
const stage = { top: 322, bot: 896, band: 95.6 };
function paintSection() {
  const cv = $('section'), c = cv.getContext('2d'); c.setTransform(cv.width / DW, 0, 0, cv.height / DH, 0, 0);
  const css = getComputedStyle(document.documentElement), cols = ['#5E4029', '#6A4C1A', '#5F594D', '#1D5552', '#622A20', '#6B5218'];
  c.fillStyle = '#33251F'; c.fillRect(0, 0, DW, DH); art.chips(c, rand(9), 0, 0, DW, stage.top, 40); const rr = rand(12); for (const x of [30, 420, 900, 1300, DW - 70]) art.root(c, rr, x, 130, 180); // below the rail, clear of the header
  TIERS.forEach((t, i) => {
    const y = stage.top + i * stage.band, line = ridge(700 + i, y, 8, 60), body = line.concat([[DW + 200, DH + 60], [-60, DH + 60]]);
    poly(c, body, cols[i]); c.save(); poly(c, body); c.clip(); art.chips(c, rand(720 + i), 0, y, DW, i === 5 ? DH - y : stage.band, 26); const r = rand(740 + i);
    for (let n = 0; n < 11; n++) {
      const x = 340 + (n + r()) * (DW - 380) / 11, v = y + stage.band * (.35 + r() * .4);
      if (i === 0 && n % 2) art.root(c, r, x, y, 70); if (i === 1) art.cube(c, r, x, v, 9 + r() * 11); if (i === 2 && n % 2) art.shell(c, r, x, v, 22 + r() * 12);
      if (i === 3) art.crystals(c, r, x, y + stage.band + 4, 50 + r() * 34, (r() - .5) * .5, TEAL); if (i === 4 && n % 2) art.vein(c, r, x - 90, v, 260, RED); if (i === 5) { art.nugget(c, r, x, v, 9 + r() * 14); if (n % 2) art.vein(c, r, x - 60, v + 14, 180, GOLD); }
    }
    c.restore();
  });
  const s = shaftPath(c, 0, DH); poly(c, s.all, DARK(.6));
  TIERS.forEach((t, i) => { const line = ridge(700 + i, stage.top + i * stage.band, 8, 60); c.strokeStyle = css.getPropertyValue('--t' + t).trim(); c.lineWidth = i === 5 ? 8 : 5; c.lineJoin = 'miter'; c.beginPath(); line.forEach((p, n) => n ? c.lineTo(...p) : c.moveTo(...p)); c.stroke(); });
}

const tiles = new Map(); let cam = 0, camFrom = 0, camTo = 0, camT0 = 0, camDirty = true;
function tile(k) { let t = tiles.get(k); if (!t) { if (tiles.size > 3) { const far = [...tiles.keys()].sort((a, b) => Math.abs(b - k) - Math.abs(a - k))[0]; tiles.delete(far); } tiles.set(k, t = paintWorld(k)); } return t; }
function aim(v, now) { v = Math.round(v * 1000) / 1000; if (v === camTo) return; camTo = v; if (calm.matches || screen === 'wait') { cam = v; camDirty = true; camFrom = v; } else { camFrom = cam; camT0 = now; } }
function drawWorld(now) {
  if (cam !== camTo) { const p = clamp((now - camT0) / 2000, 0, 1); cam = p >= 1 ? camTo : camFrom + (camTo - camFrom) * (p < .5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2); camDirty = true; }
  if (!camDirty || screen === 'start') return; camDirty = false;
  const cv = $('world'), c = cv.getContext('2d'), k = Math.floor(cam), off = Math.round((cam - k) * cv.height);
  c.drawImage(tile(k), 0, -off); if (off) c.drawImage(tile(k + 1), 0, cv.height - off);
}

/* dust and impact debris, half resolution, 30 fps */
const motes = Array.from({ length: 34 }, () => ({ x: Math.random(), y: Math.random(), s: 1.5 + Math.random() * 3, v: .012 + Math.random() * .03, d: Math.random() * 6 }));
let bits = [], dustLast = 0, dustClean = false;
function burst(x, y, col, n) { if (calm.matches) return; for (let i = 0; i < n; i++) { const a = -Math.PI * Math.random(), v = 140 + Math.random() * 480; bits.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, s: 5 + Math.random() * 11, col: Math.random() < .65 ? col : '#8A7565', life: .5 + Math.random() * .5, r: Math.random() * 6 }); } }
function drawDust(now) {
  if (now - dustLast < 32) return; const dt = Math.min(.1, (now - dustLast) / 1000); dustLast = now; const cv = $('dust'), c = cv.getContext('2d');
  if (calm.matches || screen === 'start') { if (!dustClean) { c.clearRect(0, 0, cv.width, cv.height); dustClean = true; } return; }
  dustClean = false; c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, cv.width, cv.height); c.scale(cv.width / DW, cv.height / DH);
  c.fillStyle = 'rgba(232,214,184,.38)'; const floor = screen === 'lobby' ? .68 : 0;
  for (const m of motes) { m.y += m.v * dt * (cam !== camTo ? 5 : 1); if (m.y > 1) { m.y = floor; m.x = Math.random(); } if (m.y < floor) continue; const x = m.x * DW + Math.sin(now / 1900 + m.d) * 14; c.fillRect(x, m.y * DH, m.s, m.s); }
  bits = bits.filter(b => (b.life -= dt) > 0);
  for (const b of bits) { b.vy += 1500 * dt; b.x += b.vx * dt; b.y += b.vy * dt; const s = b.s; poly(c, [[b.x - s, b.y], [b.x, b.y - s * .8], [b.x + s * .8, b.y + s * .2], [b.x, b.y + s * .7]], b.col); }
}

/* -------------------------------------------------------------- text fitting */
// Largest size (design units) at which the text fits its box; remembered per text and window.
function fit(node, max, min) {
  const key = node.textContent + '|' + max + '|' + node.clientWidth + '|' + node.clientHeight + '|' + fontsIn; if (node._fit === key) return; node._fit = key;
  let lo = min, hi = max; const ok = s => { node.style.fontSize = s / 10 + 'rem'; return node.scrollWidth <= node.clientWidth + 1 && node.scrollHeight <= node.clientHeight + 1; };
  if (ok(max)) return; while (hi - lo > 1) { const m = (lo + hi) >> 1; ok(m) ? lo = m : hi = m; } ok(lo);
}
// Same, for a node that has to fit inside its parent alongside others.
function fitIn(node, box, max, min, h) { const key = node.textContent + max + '|' + box.clientWidth + '|' + h + fontsIn; if (node._fit === key) return; node._fit = key; let s = max; for (; s >= min; s -= 2) { node.style.fontSize = s / 10 + 'rem'; if (node.scrollHeight <= h * U && node.scrollWidth <= node.clientWidth + 1) break; } }
let fontsIn = 0;
// Player names shrink, then condense, so nobody is cut down to three dots.
function fitName(n, w) { const key = n.textContent + w + fontsIn; if (n._fit === key) return; n._fit = key; n.style.transform = ''; let s = 32; for (; s >= 24; s -= 2) { n.style.fontSize = s / 10 + 'rem'; if (n.offsetWidth <= w) return; } n.style.transform = `translateX(${Math.min(0, (w - n.offsetWidth) / 2)}px) scaleX(${w / n.offsetWidth})`; }

/* --------------------------------------------------------------------- rig */
const NS = 'http://www.w3.org/2000/svg';
function helmet() { // a hard hat with someone nervous underneath
  const s = document.createElementNS(NS, 'svg'); s.setAttribute('viewBox', '0 0 100 92');
  const p = (pts, fill, cls) => { const e = document.createElementNS(NS, 'polygon'); e.setAttribute('points', pts); if (fill) e.setAttribute('fill', fill); if (cls) e.setAttribute('class', cls); s.append(e); };
  p('19,56 81,56 78,78 64,91 36,91 22,78', '#4A3634'); p('31,66 45,66 45,78 31,78', '#F6EEDF'); p('55,66 69,66 69,78 55,78', '#F6EEDF'); p('36,70 43,70 43,78 36,78', '#140F14'); p('57,70 64,70 64,78 57,78', '#140F14');
  p('29,64 47,64 47,72 29,72', '#4A3634', 'lid'); p('53,64 71,64 71,72 53,72', '#4A3634', 'lid');
  p('12,54 16,30 30,13 50,7 70,13 84,30 88,54', 'var(--c)'); p('70,13 84,30 88,54 72,54 70,32 60,10', 'rgba(20,15,20,.22)'); p('44,8 56,8 58,24 42,24', 'rgba(255,255,255,.35)');
  p('3,52 97,52 99,63 1,63', 'var(--c)'); p('3,57 97,57 99,63 1,63', 'rgba(20,15,20,.35)');
  p('42,22 58,22 67,31 67,44 58,53 42,53 33,44 33,31', '#2B2024', 'rim'); p('44,27 56,27 62,33 62,42 56,48 44,48 38,42 38,33', null, 'lens');
  p('46,0 54,0 54,9 46,9', '#B8A998'); return s;
}
function lampNode() { const l = el('div', 'lamp'), cone = el('div', 'cone'); l.append(cone, helmet()); return l; }
function sizeLamp(l, w, coneH) { l.querySelector('svg').style.cssText = `width:${w}px;height:${w * .92}px;left:${-w / 2}px;top:0`; const cw = coneH * .8; l.firstChild.style.cssText = `width:${cw}px;height:${coneH}px;left:${-cw / 2}px;top:${w * .42}px`; }

const cols = new Map(); // player id -> {root, ...}
const rig = { w: 150, lampW: 90, railY: 0 };
function column(p) {
  let c = cols.get(p.id); if (c) return c;
  const root = el('div', 'col new'), plate = el('div', 'plate'), name = el('p', 'pname'), nm = el('span'), depth = el('p', 'pdepth'), hang = el('div', 'hang'), rope = el('div', 'rope'), lamp = lampNode(), tag = el('div', 'tag'), inner = el('div'), tick = el('div', 'tick', 'Locked in');
  name.append(nm); plate.append(name, depth); hang.append(rope, lamp); tag.append(inner); root.append(hang, plate, tag, tick); $('rig').append(root);
  c = { root, plate, name: nm, depth, hang, rope, lamp, tag, inner, tick, y: null, fresh: true }; hang.style.animationDelay = -Math.random() * 5 + 's'; cols.set(p.id, c); return c;
}
function hangAt(c, y) { // y: lamp top below the plate, in units
  y = Math.round(y * 10) / 10; if (c.y === y && c.yu === U) return; c.y = y; c.yu = U;
  c.rope.style.transform = `scaleY(${(y + 6) * U})`; c.lamp.style.transform = `translateY(${y * U}px)`;
}
const PLATE = 78;
function layoutRig(order, depthOf) {
  const n = order.length || 1, reveal = screen === 'reveal', left = MX + (reveal ? 240 : 0), avail = DW - MX - left;
  rig.w = Math.min(avail / n, reveal ? 250 : 240); rig.railY = screen === 'lobby' ? DH - 352 : reveal ? 128 : 576;
  rig.lampW = Math.min(reveal ? 84 : 104, rig.w * .74); rig.x0 = left + (avail - rig.w * n) / 2;
  $('rig').style.transform = `translateY(${rig.railY * U}px)`; $('rig').classList.toggle('sway', !reveal); $('rig').classList.toggle('ease', !reveal); $('rig').classList.toggle('many', n > 9);
  const coneH = reveal ? 120 : 210, ids = new Set(order.map(p => p.id));
  for (const [id, c] of cols) if (!ids.has(id)) { c.root.remove(); cols.delete(id); }
  order.forEach((p, i) => {
    const c = column(p), W = Math.floor(rig.w * U); c.root.style.setProperty('--c', COLORS[p.color] || COLORS[0]);
    if (c.w !== W || c.lw !== rig.lampW * U || c.ch !== coneH * U) { c.w = W; c.lw = rig.lampW * U; c.ch = coneH * U; c.root.style.width = W + 'px'; sizeLamp(c.lamp, c.lw, c.ch); }
    const x = Math.round((rig.x0 + i * rig.w) * U); if (c.x !== x) { c.x = x; c.root.style.transform = `translateX(${x}px)`; }
    setText(c.name, p.name); fitName(c.name, W - 10 * U);
    c.root.classList.toggle('off', !p.connected || (!p.active && screen !== 'lobby'));
    if (!reveal) {
      c.tag.className = 'tag'; const sub = !p.connected ? 'Signal lost' : !p.active && screen === 'play' ? 'In next round' : screen === 'lobby' ? (p.isHost ? 'Host' : 'Ready') : metres(p.score); setText(c.depth, sub); c.depth.className = 'pdepth';
      hangAt(c, depthOf(p, i)); c.hang.classList.remove('sulk');
      const lit = p.connected && (screen === 'lobby' || p.locked); c.lamp.classList.toggle('lit', !!lit);
    }
    c.tick.style.display = screen === 'play' && p.locked ? 'block' : 'none'; c.tick.style.top = `${(PLATE + (c.y || 0) + rig.lampW * .92 + 10) * U}px`;
    if (c.fresh) { c.fresh = false; void c.root.offsetWidth; c.root.classList.remove('new'); }
  });
}
const byDepth = (list, score = p => p.score) => list.map((p, i) => [p, i]).sort((a, b) => score(b[0]) - score(a[0]) || a[1] - b[1]).map(a => a[0]);

/* ----------------------------------------------------------------- screens */
const phaseScreen = { lobby: 'lobby', intro: 'play', answer: 'play', reveal: 'reveal', vote: 'vote', final: 'final' };
let phaseKey = '', prevLocked = new Set(), prevIds = null;
function show(name) { if (screen === name) return; screen = name; document.body.dataset.screen = name; camDirty = true; }

function render() {
  if (!S) return;
  const key = [S.phase, S.gameNo, S.round, S.room].join('/'), entered = key !== phaseKey; phaseKey = key;
  const was = screen; show(phaseScreen[S.phase] || 'lobby');
  if (entered) { document.body.classList.remove('urgent'); lastLeft = null; }
  const now = performance.now(), on = S.players.filter(p => p.active), avg = on.length ? on.reduce((a, p) => a + p.score, 0) / on.length : 0, best = Math.max(0, ...S.players.map(p => p.score));
  const deep = s => 1 + 6.3 * (1 - Math.exp(-s / 210));
  aim(S.phase === 'lobby' ? 0 : S.phase === 'final' ? Math.max(1.2, deep(best)) : deep(avg), now);

  // header
  setText($('where'), S.phase === 'reveal' || S.phase === 'vote' ? S.prompt?.text || '' : S.phase === 'final' ? '' : `Prompt ${S.round} of ${S.rounds}` + (S.prompt?.categoryName ? `: ${S.prompt.categoryName}` : '')); fit($('where'), screen === 'play' ? 40 : 46, 24);
  setText($('room').firstChild, 'Join at ' + location.host); setText($('room').lastChild, S.room);
  if (S.prompt) remember(S.prompt.id);

  ({ lobby: renderLobby, play: renderPlay, reveal: renderReveal, vote: renderVote, final: renderFinal })[screen](entered);
  const cover = !!S.paused && screen !== 'lobby' && screen !== 'final'; $('paused').hidden = !cover;
  prevLocked = new Set(S.players.filter(p => p.locked).map(p => p.id)); prevIds = new Set(S.players.map(p => p.id));
  focusHome(was !== screen);
}

const CYCLE = { clash: Object.keys(CLASH), rounds: [5, 7, 10], seconds: [20, 25, 35, 45], votes: [true, false] };
const LABEL = { clash: v => CLASH[v], rounds: v => String(v), seconds: v => v + ' seconds', votes: v => v ? 'On' : 'Off' };
function renderLobby() {
  const src = '/qr.svg?r=' + encodeURIComponent(S.room); if ($('qr').getAttribute('src') !== src) $('qr').src = src;
  setText($('url'), location.host); fit($('url'), 60, 26); setText($('code'), S.room); fitIn($('code'), $('code').parentNode, 240, 120, 400);
  renderSettings();
  if (prevIds && S.players.some(p => !prevIds.has(p.id))) snd.join();
  $('empty').hidden = !!S.players.length;
  layoutRig(S.players, (p, i) => 22 + (i * 37 % 60));
  const start = $('startgame'), n = S.players.length; setText(start, n === 1 ? 'Practise alone' : 'Start the descent'); start.setAttribute('aria-disabled', String(!n));
}
function renderSettings() {
  for (const b of document.querySelectorAll('.set')) setText(b.lastChild, LABEL[b.dataset.set](S.settings[b.dataset.set]) ?? '');
  const box = $('cats'), list = S.categories || [];
  if (box.dataset.ids !== list.map(c => c.id).join()) { box.dataset.ids = list.map(c => c.id).join(); box.replaceChildren(...list.map(c => { const b = el('button', 'cat', c.name); b.dataset.cat = c.id; return b; })); }
  const on = activeCats(); setText($('topics'), on.length >= list.length ? `All ${list.length} topics are in` : `${on.length} of ${list.length} topics are in`); for (const b of box.children) b.setAttribute('aria-pressed', String(on.includes(b.dataset.cat)));
}
const activeCats = () => { const all = S.categories.map(c => String(c.id)), sel = (S.settings.cats || []).map(String); return sel.length ? sel : all; };
function patch(p) { S.settings = { ...S.settings, ...p }; renderSettings(); net.send({ t: 'settings', patch: p }); }

function renderPlay(entered) {
  const intro = S.phase === 'intro', act = S.players.filter(p => p.active && p.connected), locked = act.filter(p => p.locked).length;
  setText($('prompt'), S.prompt?.text || ''); setText($('note'), S.prompt?.note || '');
  const ask = $('prompt').parentNode, pk = $('prompt').textContent + $('note').textContent + ask.clientWidth + '/' + ask.clientHeight + fontsIn;
  if (ask._fit !== pk) { ask._fit = pk; for (let s = 170; s >= 60; s -= 4) { $('prompt').style.fontSize = s / 10 + 'rem'; if (ask.scrollHeight <= ask.clientHeight + 1 && $('prompt').scrollWidth <= ask.clientWidth + 1) break; } }
  const notes = intro && S.lastVote || []; $('play').querySelector('.clock').hidden = notes.length > 0; $('notice').hidden = !notes.length;
  if (notes.length) $('notice').replaceChildren(...verdictLines(notes, 3).map(l => { const p = el('p'); p.append(...l); return p; }));
  $('play').classList.toggle('idle', intro); allIn = !intro && act.length > 0 && locked === act.length; if (allIn) document.body.classList.remove('urgent');
  setText($('numsub'), intro ? 'seconds, once this starts' : locked === act.length && locked ? 'Everyone is in' : `${locked} of ${act.length} locked in`);
  if (entered && intro) snd.ask();
  if (!intro && !entered && S.players.some(p => p.locked && !prevLocked.has(p.id))) snd.lock();
  const max = Math.max(1, ...S.players.map(p => p.score)), room = DH - MY - rig0() - PLATE - 104 - 58;
  layoutRig(byDepth(S.players), p => 14 + (room - 14) * (p.score / max));
}
const rig0 = () => 576;
const nameOf = id => S.players.find(p => p.id === id)?.name || 'Someone';
function verdictLines(v, max) {
  const out = v.slice(0, max).map(x => x.result ? [el('b', '', `${nameOf(x.playerId)} gets ${x.points || 30} points.`), ` “${x.text}” counts.`] : [`“${x.text}” from ${nameOf(x.playerId)} doesn’t count.`]);
  if (v.length > max) out.push([`${v.length - max} more voted on.`]); return out;
}

/* reveal: a pure function of elapsed time, so pausing, refreshing and repeats are free */
let RV = null;
function renderReveal(entered) {
  const res = S.reveal?.results || [], ids = JSON.stringify(res) + S.durationMs;
  if (entered || !RV || RV.ids !== ids) buildReveal(res, ids);
  revealFrame(performance.now(), true);
}
function buildReveal(res, ids) {
  const dur = S.durationMs || 5000 + 1600 * res.length, lead = 900, per = Math.min(1600, Math.max(500, (dur - lead - 4200) / Math.max(1, res.length)));
  const pts = Object.fromEntries(res.map(r => [r.id, r.points || 0])), maxOld = Math.max(1, ...S.players.map(p => p.score - (pts[p.id] || 0)));
  const steps = res.map((r, i) => {
    const at = lead + i * per, k = Math.max(0, TIERS.indexOf(r.tier)), none = r.status === 'none' || !r.answer, fall = per * (.24 + .05 * k), go = at + per * .16, hit = none ? at + per * .3 : go + fall;
    const clash = r.status === 'clash', back = hit + per * .1, done = clash ? back + per * .16 : hit, twins = clash ? res.filter(o => o !== r && o.answer === r.answer && o.status !== 'none').map(o => nameOf(o.id)) : [];
    return { r, at, go, fall, hit, back, done, none, clash, k, who: r.taker != null ? nameOf(r.taker) : null, twins };
  });
  RV = { ids, dur, steps, end: lead + res.length * per + 250, pts, maxOld, last: null, cur: null, order: null };
  const said = new Set(res.map(r => r.answer)), miss = []; const perfect = S.reveal?.perfect;
  if (perfect && !said.has(perfect.text)) miss.push(perfect);
  for (const e of S.reveal?.examples || []) if (!said.has(e.text) && !miss.some(m => m.text === e.text)) miss.push(e);
  const items = miss.slice(0, 5).sort((a, b) => a.tier - b.tier);
  $('missed').querySelector('ul').replaceChildren(...items.map(e => { const li = el('li'); li.style.setProperty('--t', `var(--t${e.tier})`); li.append(el('b', '', String(e.tier)), el('span', '', e.text)); return li; }));
  $('missed').firstElementChild.textContent = items.length ? 'Nobody said' : 'You got them all';
}
function bandY(points, rest) { // lamp top for a points value, in rig units below the plate
  const mid = i => stage.top + (i + .5) * stage.band - rig.lampW * .46 - 128 - PLATE + 2; let x0 = 0, y0 = rest;
  for (let i = 0; i < TIERS.length; i++) { if (points <= TIERS[i]) return y0 + (mid(i) - y0) * (points - x0) / (TIERS[i] - x0); x0 = TIERS[i]; y0 = mid(i); } return mid(5);
}
function elapsed(now) { const rem = S.paused || S.deadline == null ? S.remainingMs ?? 0 : Math.max(0, S.deadline - now); return (S.durationMs || RV?.dur || 0) - rem; }
function revealFrame(now, force) {
  const R = RV, t = elapsed(now), over = t >= R.end;
  const quiet = R.last == null || t - R.last > 500 || t < R.last - 500, crossed = e => !quiet && R.last < e && t >= e;
  const before = p => p.score - (R.pts[p.id] || 0);
  const okey = over + S.players.map(p => p.id + p.name + p.connected + p.active + p.score).join() + U + DW;
  if (R.order !== okey) { // columns stand in the old order, then slide into the new one
    R.order = okey; const old = byDepth(S.players, before); R.list = over ? byDepth(old) : old; layoutRig(R.list); force = true;
    const place = (list, f) => new Map(list.map(p => [p.id, 1 + S.players.filter(q => f(q) > f(p)).length])); R.places = place(R.list, over ? p => p.score : before);
  }
  const step = new Map(R.steps.map(s => [s.r.id, s]));
  for (const p of S.players) {
    const c = cols.get(p.id), s = step.get(p.id); if (!c) continue;
    const rest = 8 + 22 * (before(p) / R.maxOld); let y = rest, stat = 'wait';
    if (s && !s.none && t >= s.go) {
      const deep = bandY(s.r.tier, rest);
      if (t < s.hit) { const q = (t - s.go) / s.fall; y = calm.matches ? deep : rest + (deep - rest) * q * q; stat = 'fall'; }
      else if (s.clash && t >= s.back) { const q = clamp((t - s.back) / (s.done - s.back), 0, 1), to = bandY(s.r.points, rest); y = deep + (to - deep) * (calm.matches ? 1 : 1 - (1 - q) ** 3); stat = q < 1 ? 'fall' : 'done'; }
      else { const q = t - s.hit; y = deep - (q < 220 && !calm.matches ? Math.sin(q / 220 * Math.PI) * 13 : 0); stat = s.clash ? 'fall' : 'done'; }
    } else if (s && s.none && t >= s.hit) stat = 'done';
    hangAt(c, y);
    const mode = stat + over + (R.cur === s && !!s) ; if (c.mode !== mode || force) {
      c.mode = mode; c.lamp.classList.toggle('lit', !!s && !s.none && !(s.clash && stat === 'done' && !s.r.points)); c.hang.classList.toggle('sulk', !!s && stat === 'done' && !s.r.points);
      const total = stat === 'done' ? p.score : before(p); setText(c.depth, !p.connected ? 'Signal lost' : !s && !p.active ? 'In next round' : (S.players.length > 1 && S.players.length < 10 && (over || S.round > 1) ? ordinal(R.places.get(p.id)) + '\u2002' : '') + metres(total)); c.depth.className = 'pdepth' + (stat === 'done' && s.r.points ? ' bump' : '');
      c.root.style.zIndex = stat === 'fall' ? 3 : ''; tagFor(c, s, stat === 'done', y);
    }
  }
  // the big caption for whoever is being revealed
  const cur = over ? null : R.steps.findLast(s => t >= s.at) || null;
  if (force || R.cur !== cur || R.over !== over) {
    R.cur = cur; R.over = over; $('callout').classList.toggle('done', over); $('callout').style.visibility = cur || over ? '' : 'hidden'; R.worth = null;
    if (cur) {
      const p = S.players.find(p => p.id === cur.r.id), b = el('b', '', nameOf(cur.r.id)); $('callout').style.setProperty('--t', 'var(--line)'); $('callout').style.setProperty('--c', COLORS[p?.color] || COLORS[0]);
      $('who').replaceChildren(b, cur.none ? '' : ' said'); setText($('answer'), cur.none ? 'Nothing locked in' : cur.r.answer);
    } else if (over) $('callout').style.setProperty('--t', 'var(--line)');
  }
  if (cur) {
    const w = t >= cur.done ? 2 : t >= cur.hit && !cur.none ? 1 : 0;
    if (R.worth !== w) {
      R.worth = w; $('callout').querySelector('.worth').classList.toggle('on', w > 0);
      if (w) { $('callout').style.setProperty('--t', cur.none ? 'var(--dim)' : `var(--t${cur.r.tier})`); setText($('pts'), cur.none ? '0' : gain(w === 2 ? cur.r.points : cur.r.tier)); setText($('tier'), cur.none ? 'Stays put' : TIER[cur.r.tier]); $('pts').style.textDecoration = ''; $('pts').style.color = '';
        if (w === 2 && cur.clash) { setText($('tier'), clashLine(cur)); if (!cur.r.points) $('pts').style.color = 'var(--dim)'; } }
      $('answer')._fit = null; fit($('answer'), 80, 34);
    }
  }
  for (const s of R.steps) {
    if (!s.none && crossed(s.go)) snd.fall(s.fall / 1000);
    if (crossed(s.hit)) { if (s.none) snd.miss(); else { snd.hit(s.r.tier); impact(s); } }
    if (s.clash && crossed(s.back)) snd.snag();
  }
  R.last = t;
}
const gain = n => n ? '+' + n : '0';
const ordinal = n => n + (['th', 'st', 'nd', 'rd'][n % 100 > 10 && n % 100 < 14 ? 0 : n % 10] || 'th');
const clashLine = s => s.who ? `${s.who} got there first` : s.twins.length ? (s.r.points ? 'Shared with ' : 'Cancelled by ') + (s.twins.length > 2 ? `${s.twins.length} others` : listNames(s.twins)) : 'Same answer';
function tagFor(c, s, on, y) {
  c.tag.className = 'tag' + (on ? ' on' : ''); if (!on) return; const box = c.inner; const up = !s.none && y > bandY(30, 0) + 20; c.tag.classList.add(up ? 'up' : 'down');
  c.tag.style.setProperty('--t', s.none || !s.r.points ? 'var(--dim)' : `var(--t${s.r.tier})`);
  c.tag.style.transform = `translateY(${(PLATE + (up ? y - 8 : y + rig.lampW * .92 + 8)) * U}px)`;
  const parts = [el('b', '', gain(s.r.points))];
  if (s.none) parts.push(el('span', '', 'No answer')); else { parts.push(el(s.clash && !s.r.points ? 's' : 'span', '', s.r.answer)); if (s.clash) parts.push(el('em', '', s.who ? `${s.who} was first` : s.r.points ? 'Shared' : 'Cancelled out')); }
  box.replaceChildren(...parts);
}
function impact(s) {
  const c = cols.get(s.r.id), band = $('bands').children[s.k]; if (!c || !band) return;
  const x = c.x / U + rig.w / 2, y = stage.top + (s.k + .5) * stage.band + 34; burst(x, y, getComputedStyle(document.documentElement).getPropertyValue('--t' + s.r.tier).trim(), 8 + s.k * 7);
  if (s.k >= 3) { band.classList.remove('flash'); void band.offsetWidth; band.classList.add('flash'); }
  if (s.k >= 4 && !calm.matches) $('section').animate([{ transform: 'none' }, { transform: `translateY(${7 * U}px)` }, { transform: `translateY(${-4 * U}px)` }, { transform: 'none' }], { duration: 240 });
}

function renderVote() {
  const list = S.challenges || [], n = list.length, box = $('cards'), eligible = S.players.filter(p => p.connected).length;
  setText($('vote').querySelector('h2'), n > 1 ? 'Should these count?' : 'Should this count?');
  const perCol = n <= 3 ? 1 : n <= 8 ? 2 : 3; box.className = n === 1 ? 'solo' : n <= 3 ? '' : n <= 6 ? 'mid' : 'small'; box.style.gridTemplateColumns = `repeat(${perCol},minmax(0,1fr))`;
  const have = new Map([...box.children].map(c => [c.dataset.id, c])), keep = new Set(list.map(c => String(c.id))); for (const [id, c] of have) if (!keep.has(id)) c.remove();
  for (const ch of list) {
    let card = have.get(String(ch.id));
    if (!card) { card = el('div', 'card'); card.dataset.id = ch.id; const txt = el('div', 'txt'); txt.append(el('p', 'by'), el('p', 'what')); const y = el('div', 'count y'), no = el('div', 'count n'); y.append(el('b'), 'yes'); no.append(el('b'), 'no'); card.append(txt, y, no, el('p', 'verdict')); box.append(card); }
    const p = S.players.find(p => p.id === ch.playerId); card.style.setProperty('--c', COLORS[p?.color] || COLORS[0]);
    setText(card.querySelector('.by'), nameOf(ch.playerId) + ' says'); setText(card.querySelector('.what'), ch.text); setText(card.querySelector('.y b'), String(ch.yes)); setText(card.querySelector('.n b'), String(ch.no));
    const v = card.lastChild; v.hidden = ch.result == null; v.className = 'verdict ' + (ch.result ? 'y' : 'n'); setText(v, ch.result ? 'It counts' : 'No good');
  }
  box.dataset.n = n; box.dataset.eligible = eligible;
}

let finalKey = '', countFrom = 0;
function renderFinal(entered) {
  const F = S.final || { standings: [], awards: [], best: null }, st = F.standings.length ? F.standings : byDepth(S.players).map((p, i) => ({ id: p.id, place: i + 1, score: p.score }));
  const first = st.filter(x => x.place === 1), key = S.room + S.gameNo + JSON.stringify(F) + S.players.map(p => p.name).join() + JSON.stringify(S.lastVote);
  if (key === finalKey) return; finalKey = key;
  const names = first.map(x => nameOf(x.id)); setText($('winner'), st.length < 2 ? 'End of the rope' : first.length === 1 ? `${names[0]} wins` : first.length < 4 ? `${listNames(names)} tie` : `${first.length}-way tie`); fit($('winner'), 170, 60);
  $('windepth').dataset.score = first[0]?.score || 0; if (entered) { countFrom = performance.now(); snd.win(); }
  const champ = $('champ'), cp = S.players.find(p => p.id === first[0]?.id); if (!champ.children.length) { champ.append(el('div', 'rope'), lampNode()); champ.lastChild.classList.add('lit'); } champ.style.setProperty('--c', COLORS[cp?.color] || COLORS[0]); sizeLamp(champ.lastChild, 210 * U, 250 * U);
  const n = st.length, list = $('ranks'), h = Math.min(74, (DH - 2 * MY - 330 - 128) / Math.max(1, n) - 6); list.style.setProperty('--rh', h / 10 + 'rem'); list.style.setProperty('--rf', Math.min(44, h * .74) / 10 + 'rem');
  list.replaceChildren(...st.map(x => { const li = el('li', x.place === 1 && n > 1 ? 'first' : ''), p = S.players.find(p => p.id === x.id); li.style.setProperty('--c', COLORS[p?.color] || COLORS[0]); li.append(el('span', 'pl', String(x.place)), el('span', 'nm', nameOf(x.id)), el('span', 'dp', metres(x.score))); return li; }));
  const b = F.best, box = $('best'); box.hidden = !b;
  if (b) { box.style.setProperty('--t', `var(--t${b.tier})`); box.replaceChildren(el('p', 'q', b.prompt), el('p', 'a', b.answer), el('p', 'w', `Best answer of the game, from ${nameOf(b.id)}. ${TIER[b.tier]}, ${b.tier} points.`)); fit(box.children[1], 64, 34); }
  const aw = $('awards'), room = DH - 2 * MY - 330 - 128 - (b ? box.offsetHeight / U + 20 : 0); aw.hidden = !F.awards.length;
  aw.replaceChildren(...F.awards.map(a => { const li = el('li'), d = el('p', 'd'); d.append(el('b', '', nameOf(a.id)), a.detail ? ' ' + a.detail[0].toLowerCase() + a.detail.slice(1) : ''); li.append(el('p', 't', a.title), d); return li; }));
  while (aw.children.length > 1 && aw.offsetHeight > room * U) aw.lastChild.remove();
  const fn = $('fnotice'); fn.replaceChildren(...(S.lastVote?.length ? verdictLines(S.lastVote, 2).flatMap(l => [...l, ' ']) : []));
}

/* ------------------------------------------------------------------- frame */
let lastLeft = null, allIn = false; // once everyone has locked, the clock stops instead of racing to zero
function frame(now) {
  requestAnimationFrame(frame); drawWorld(now); drawDust(now); if (!S) return;
  const rem = S.paused || S.deadline == null ? S.remainingMs ?? 0 : Math.max(0, S.deadline - now), left = Math.ceil(rem / 1000);
  if (screen === 'play' && !(allIn && lastLeft != null)) {
    const intro = S.phase === 'intro', shown = intro ? S.settings.seconds : left; setText($('num'), String(shown));
    const f = intro ? 1 : clamp(rem / (S.durationMs || 1), 0, 1); $('fuse').firstChild.style.transform = `scaleX(${f})`; $('fuse').lastChild.style.transform = `translateX(${f * (DW - 2 * MX) * U}px) rotate(${calm.matches || S.paused ? 0 : Math.floor(now / 70) * 47}deg)`;
    const urgent = !intro && !allIn && left <= 5; document.body.classList.toggle('urgent', urgent);
    if (urgent && !S.paused && left !== lastLeft && left > 0 && lastLeft != null) { snd.tick(left); $('num').classList.remove('beat'); void $('num').offsetWidth; $('num').classList.add('beat'); }
    lastLeft = left;
  } else if (screen === 'reveal' && RV) revealFrame(now);
  else if (screen === 'vote') { const done = (S.challenges || []).every(c => c.result != null); setText($('votesub'), done ? 'The jury has spoken.' : `Vote on your phones. ${left} second${left === 1 ? '' : 's'} left.`); }
  else if (screen === 'final') { const p = calm.matches ? 1 : clamp((now - countFrom) / 1800, 0, 1); setText($('windepth'), metres(Math.round(+$('windepth').dataset.score * (1 - (1 - p) ** 3))) + ' down'); }
}

/* ------------------------------------------------------------------- focus */
const HOME = { start: 'go', lobby: 'startgame', play: 'pause', reveal: 'pause', vote: 'pause', final: 'again' };
const scope = () => $('paused').hidden ? document : $('paused');
const live = b => b.getClientRects().length && getComputedStyle(b).visibility !== 'hidden';
function focusHome(force) {
  const a = document.activeElement, open = !$('paused').hidden;
  if (!force && a?.matches?.('button') && live(a) && scope().contains(a)) return;
  (open ? $('resume') : $(HOME[screen]))?.focus({ preventScroll: true });
}
function move(dx, dy) {
  const from = document.activeElement?.matches?.('button') ? document.activeElement : null; if (!from) return focusHome(true);
  const a = from.getBoundingClientRect(), ax = (a.left + a.right) / 2, ay = (a.top + a.bottom) / 2; let best, score = Infinity;
  for (const b of scope().querySelectorAll('button')) {
    if (b === from || !live(b)) continue; const r = b.getBoundingClientRect();
    const main = dx ? (dx > 0 ? r.left - a.right : a.left - r.right) : (dy > 0 ? r.top - a.bottom : a.top - r.bottom); if (main < -4) continue;
    // Prefer buttons that overlap on the other axis; otherwise pay for the sideways gap.
    const side = dx ? Math.max(0, r.top - a.bottom, a.top - r.bottom) : Math.max(0, r.left - a.right, a.left - r.right), centre = dx ? Math.abs((r.top + r.bottom) / 2 - ay) : Math.abs((r.left + r.right) / 2 - ax);
    if (dx && side > 0) continue; const s = main + side * 3 + centre * .3; if (s < score) { score = s; best = b; }
  }
  best?.focus({ preventScroll: true });
}
// Mid-game the ring is hidden, so the first press only brings it back: nobody pauses by leaning on the controller.
let ringT; function ring() { const was = document.body.classList.contains('keys'); document.body.classList.add('keys'); clearTimeout(ringT); ringT = setTimeout(() => document.body.classList.remove('keys'), 5000); return was; }
addEventListener('keydown', e => {
  const awakeRing = ring() || !$('paused').hidden || !['play', 'reveal', 'vote'].includes(screen); if (e.repeat && e.key === 'Enter') return e.preventDefault();
  snd.unlock(); const d = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[e.key] || { 203: [0, -1], 204: [0, 1], 205: [-1, 0], 206: [1, 0] }[e.keyCode];
  if (!awakeRing && (d || e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); return focusHome(); }
  if (d) { e.preventDefault(); move(...d); } else if ((e.key === 'Enter' || e.key === ' ') && !document.activeElement?.matches('button')) { e.preventDefault(); focusHome(true); }
});
addEventListener('pointerdown', () => snd.unlock());

/* ----------------------------------------------------------------- buttons */
let toastT; function toast(m) { const t = $('toast'); t.textContent = m; t.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), 4000); }
const send = m => { if (!net.send(m)) toast('Not connected. Try again in a moment.'); };
const seen = () => (store.get(K_SEEN) || []).slice(-400);
function remember(id) { const s = seen(); if (id == null || s.at(-1) === id) return; store.set(K_SEEN, s.filter(x => x !== id).concat(id).slice(-400)); }
document.addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return; snd.unlock();
  if (b.dataset.set && S) { const k = b.dataset.set, list = CYCLE[k]; patch({ [k]: list[(list.indexOf(S.settings[k]) + 1) % list.length] }); }
  else if (b.dataset.cat && S) { const on = activeCats(), id = b.dataset.cat, next = on.includes(id) ? on.filter(c => c !== id) : on.concat(id); if (!next.length) return toast('Keep at least one topic.'); patch({ cats: S.categories.map(c => c.id).filter(c => next.includes(String(c))) }); }
  else if (b.id === 'go') { creating = true; b.setAttribute('aria-busy', 'true'); setText(b, 'Opening'); if (!net.send({ t: 'create', seen: seen() })) toast('Still connecting. It will open by itself.'); awake(); }
  else if (b.id === 'startgame') { if (!S?.players.length) toast('Someone has to join first.'); else send({ t: 'start' }); }
  else if (b.id === 'skip') send({ t: 'next' });
  else if (b.id === 'pause') send({ t: 'pause' });
  else if (b.id === 'resume') send({ t: 'pause' });
  else if (b.id === 'quit' || b.id === 'tolobby') send({ t: 'lobby' });
  else if (b.id === 'again') send({ t: 'again' });
  else if (b.id === 'mute') { snd.toggle(); muteLabel(); }
});
const muteLabel = () => setText($('mute'), snd.muted ? 'Sound off' : 'Sound on');

/* -------------------------------------------------------------- connection */
let saved = store.get(K_ROOM), lostT;
if (saved?.room && saved?.tvToken) tvToken = saved.tvToken; else saved = null;
function toStart() { saved = null; store.set(K_ROOM, null); S = null; phaseKey = ''; prevIds = null; creating = false; show('start'); $('paused').hidden = true; $('go').removeAttribute('aria-busy'); setText($('go'), 'Open a room'); paintSurface(); focusHome(true); }
const net = connect({
  hello: () => saved ? { t: 'tv', room: saved.room, tvToken: saved.tvToken } : creating ? { t: 'create', seen: seen() } : null,
  onStatus(ok) { if (ok) { clearTimeout(lostT); lostT = null; $('lost').hidden = true; } else lostT ??= setTimeout(() => { $('lost').hidden = false; }, 900); },
  onMessage(m) {
    if (m.t === 'created') { creating = false; saved = { room: m.room, tvToken: m.tvToken }; store.set(K_ROOM, saved); }
    else if (m.t === 'state') { if (!saved || (m.state.room && m.state.room !== saved.room)) return; S = m.state; render(); }
    else if (m.t === 'error') {
      if (m.code === 'badtv' || (m.code === 'noroom' && saved)) { const had = !!S, moved = /another TV/.test(m.msg || ''), keep = moved && store.get(K_ROOM); toStart(); if (keep) store.set(K_ROOM, keep); /* the other tab still needs it */ if (had) toast(moved ? m.msg : 'That room has closed. Open a new one.'); }
      else { if (creating) { creating = false; $('go').removeAttribute('aria-busy'); setText($('go'), 'Open a room'); } toast(m.msg || 'That didn’t work.'); }
    }
  },
});
let lock; async function awake() { try { if (navigator.wakeLock && document.visibilityState === 'visible' && (!lock || lock.released)) lock = await navigator.wakeLock.request('screen'); } catch {} }
document.addEventListener('visibilitychange', () => { if (!document.hidden && saved) awake(); });
setInterval(() => { if (saved) { fetch('/healthz').catch(() => {}); awake(); } }, 240000);

/* ----------------------------------------------------------------- startup */
function resize() {
  U = Math.min(innerWidth / 1920, innerHeight / 1080); DW = innerWidth / U; DH = innerHeight / U; MX = DW * .04; MY = DH * .04;
  const s = Math.min(devicePixelRatio || 1, 1920 / innerWidth, 1080 / innerHeight) || 1, w = Math.round(innerWidth * Math.max(s, .5)), h = Math.round(innerHeight * Math.max(s, .5));
  for (const id of ['world', 'surface', 'section']) { $(id).width = w; $(id).height = h; } $('dust').width = w >> 1; $('dust').height = h >> 1;
  stage.top = 322; stage.bot = DH - MY - 130 - 14; stage.band = (stage.bot - stage.top) / 6; tiles.clear(); camDirty = true; dustClean = false;
  placeBands(); paintSection(); if (screen === 'start') paintSurface(); finalKey = ''; if (S) render(); drawWorld(performance.now());
}
function placeBands() { if (!$('bands').children.length) for (const t of TIERS) { const b = el('div', 'band'), p = el('p'); p.append(el('span', '', TIER[t]), el('span', '', String(t))); b.append(p, el('i')); b.style.setProperty('--t', `var(--t${t})`); $('bands').append(b); }
  [...$('bands').children].forEach((b, i) => { b.style.top = (stage.top + i * stage.band - MY) / 10 + 'rem'; b.style.height = stage.band / 10 + 'rem'; }); }
let rz; addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(resize, 120); });
muteLabel(); resize(); if (saved) awake(); else toStart();
Promise.all(['800 40px "Barlow Condensed"', '600 40px "Barlow Condensed"', '500 20px Barlow', '700 20px Barlow'].map(f => document.fonts.load(f))).finally(() => { fontsIn = 1; finalKey = ''; if (screen === 'start') paintSurface(); if (S) render(); });
requestAnimationFrame(frame);
