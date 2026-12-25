// Dev only. Scripted stand-in for the real server, for working on the TV screen.
//   node test/tv-mock.mjs 4120            serve; open http://localhost:4120/tv
//   GET /mock?phase=reveal&n=8&at=5000    force a scene (phase, n, at = ms into it, round, paused, long, freeze)
//   node test/tv-mock.mjs 4120 --shots /tmp/shots [filter]   screenshot every scene, then exit
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import { WebSocketServer } from 'ws'; import qrcode from 'qrcode-generator';
if (process.env.NODE_TEST_CONTEXT) process.exit(0);
const port = +process.argv[2] || 4120, pub = path.resolve(import.meta.dirname, '../public');
const NAMES = ['Peggy', 'Bartholomew1', 'Theo', 'WWWWWWWWWWWW', 'Priya K', 'Jo', 'Christopher', 'Sam', 'Alexandrina', 'Old Greg', 'Zed', 'Marguerite J'];
const LONG = ['The last bit of toothpaste in the tube', 'Accordion', 'A pufferfish that is already quite upset', 'Lemon', 'Antidisestablishmentarian pamphlet stack', 'Stress ball', 'Your little brother', 'Bagpipes', 'Trigger', 'Lemon', 'Sponge', 'Hot water bottle'];
const CATS = ['Everyday life', 'Food and drink', 'Animals', 'Film and TV', 'Music', 'Places', 'Science', 'Sport and games', 'History', 'Words', 'Brands', 'Books and myths'].map((name, i) => ({ id: 'c' + i, name, count: 20 + i }));
const scene = { phase: 'lobby', n: 8, at: 0, round: 3, paused: 0, clash: 'fastest', prompt: 0, lock: 3, vote: 2, last: 0, freeze: 0, off: 0 };
const PROMPTS = [{ id: 'p1', text: 'Name something you squeeze', note: 'Objects, not people.', category: 'c0', categoryName: 'Everyday life' }, { id: 'p2', text: 'Name a thing in a kitchen that would be alarming to hear moving around at three in the morning', note: 'It has to normally live in a kitchen, and it cannot be a person or a pet you already know about.', category: 'c1', categoryName: 'Food and drink' }];
let settings = { clash: 'fastest', rounds: 7, seconds: 25, cats: CATS.map(c => c.id), votes: true, order: 'low' }, t0 = Date.now();
const durations = n => ({ lobby: null, intro: 4500, answer: settings.seconds * 1000, reveal: Math.min(20000, 5000 + 1600 * n), vote: 15000, final: null });
function state() {
  const { phase, n } = scene, dur = durations(n)[phase], tiers = [10, 10, 15, 30, 30, 60, 60, 85, 85, 85, 100, 100];
  const pick = n === 1 ? [100] : n <= 8 ? [10, 10, 15, 30, 60, 60, 85, 100].slice(-n) : tiers.slice(0, n);
  const order = Array.from({ length: n }, (_, i) => (i * 5 + 2) % n).filter((v, i, a) => a.indexOf(v) === i); for (let i = 0; i < n; i++) if (!order.includes(i)) order.push(i);
  let results = order.map((id, i) => ({ id: 'u' + id, answer: LONG[(i * 5 + 4) % 12], tier: pick[i], points: pick[i], status: 'ok', ms: 5000 + i, taker: null }));
  if (n > 1) results[0] = { ...results[0], answer: null, tier: 0, points: 0, status: 'none' };
  if (n > 5) { const a = results[5], b = results[4]; Object.assign(b, { answer: a.answer, tier: a.tier, status: 'clash', points: { fastest: 0, zero: 0, half: a.tier / 2, none: a.tier }[scene.clash], taker: scene.clash === 'fastest' ? a.id : null }); if (scene.clash === 'zero') Object.assign(a, { status: 'clash', points: 0 }); }
  const gain = Object.fromEntries(results.map(r => [r.id, r.points])), after = ['reveal', 'vote', 'final'].includes(phase);
  const players = Array.from({ length: n }, (_, i) => ({ id: 'u' + i, name: NAMES[i], color: i, connected: !(scene.off && i === 2), isHost: !i, score: phase === 'lobby' || scene.round < 2 && !after ? 0 : (scene.round - 1) * (12 + (i * 37 % 50)) * (phase === 'final' ? 2 : 1) + (after ? gain['u' + i] : 0), locked: phase === 'answer' && i % 2 === 0 && i / 2 < scene.lock, active: !(scene.off && i === 4) }));
  const st = [...players].sort((a, b) => b.score - a.score), rem = dur == null ? null : Math.max(0, dur - (scene.freeze ? scene.at : Date.now() - t0));
  const lv = [{ playerId: 'u1', text: 'A very tired octopus', result: true, points: 30 }, { playerId: 'u2', text: 'Tuesday', result: false, points: 0 }].slice(0, n);
  return { room: 'WKMD', phase, paused: !!scene.paused, remainingMs: rem, durationMs: dur, round: phase === 'lobby' ? 0 : scene.round, rounds: settings.rounds, gameNo: 1, settings, categories: CATS, prompt: ['lobby', 'final'].includes(phase) ? null : PROMPTS[scene.prompt], players,
    reveal: ['reveal', 'vote'].includes(phase) ? { results, examples: [{ text: 'Orange', tier: 10 }, { text: 'Icing bag', tier: 30 }, { text: 'Blood pressure cuff', tier: 60 }, { text: 'Concertina', tier: 85 }, { text: 'Boa constrictor, if it lets you go first', tier: 100 }], perfect: { text: 'Boa constrictor, if it lets you go first', tier: 100 } } : null,
    challenges: phase === 'vote' ? Array.from({ length: scene.vote }, (_, i) => ({ id: 'ch' + i, playerId: 'u' + i % n, text: LONG[(i * 7 + 2) % 12], yes: i + 2, no: i % 3, result: scene.at > 14000 ? i % 2 === 0 : null })) : [],
    lastVote: scene.last ? lv : null, final: phase === 'final' ? { standings: st.map(p => ({ id: p.id, place: 1 + st.filter(q => q.score > p.score).length, score: p.score })), awards: [{ id: 'u0', title: 'Fastest fingers', detail: 'locked in after 3.2 s on average' }, { id: st[0].id, title: 'Crowd pleaser', detail: 'gave the most Topsoil answers, four of them' }, { id: st.at(-1).id, title: 'Copycat', detail: 'matched somebody else 3 times' }, { id: st[1 % n].id, title: 'Deepest single drop', detail: 'fell 1,000 m in one go' }], best: { id: st[0].id, answer: LONG[2], tier: 100, prompt: PROMPTS[0].text } } : null };
}
const types = { html: 'text/html', js: 'text/javascript', css: 'text/css', woff2: 'font/woff2', svg: 'image/svg+xml' };
const server = http.createServer((q, r) => {
  const u = new URL(q.url, 'http://x');
  if (u.pathname === '/healthz') return r.end('ok');
  if (u.pathname === '/qr.svg') { const c = qrcode(0, 'M'); c.addData(`http://${q.headers.host}/?r=${u.searchParams.get('r')}`); c.make(); r.setHeader('content-type', 'image/svg+xml'); return r.end(c.createSvgTag({ cellSize: 8, margin: 0, scalable: true })); }
  if (u.pathname === '/mock') { for (const [k, v] of u.searchParams) if (k in scene) scene[k] = isNaN(v) ? v : +v; if (u.searchParams.has('clash')) settings.clash = scene.clash; t0 = Date.now() - scene.at; push(); return r.end('ok'); }
  const f = path.join(pub, u.pathname === '/tv' ? 'tv.html' : u.pathname); if (!f.startsWith(pub) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.statusCode = 404; return r.end(); }
  r.setHeader('content-type', types[f.split('.').pop()] || 'application/octet-stream'); r.end(fs.readFileSync(f));
});
const wss = new WebSocketServer({ server, path: '/ws' }), push = () => { const m = JSON.stringify({ t: 'state', state: state() }); for (const c of wss.clients) if (c.tv) c.send(m); };
const go = p => { scene.phase = p; scene.at = 0; scene.paused = 0; t0 = Date.now(); push(); };
wss.on('connection', c => c.on('message', d => {
  const m = JSON.parse(d), say = x => c.send(JSON.stringify(x)); (globalThis.log ||= []).push(m);
  if (m.t === 'ping') say({ t: 'pong' }); else if (m.t === 'create') { say({ t: 'created', room: 'WKMD', tvToken: 'tok' }); c.tv = 1; push(); } else if (m.t === 'tv') { if (m.tvToken !== 'tok') return say({ t: 'error', code: 'badtv', msg: 'x' }); c.tv = 1; push(); }
  else if (m.t === 'settings') { Object.assign(settings, m.patch); push(); } else if (m.t === 'start' || m.t === 'again') { if (!scene.n) return say({ t: 'error', code: 'toofew', msg: 'You need two players.' }); scene.round = 1; go('intro'); } else if (m.t === 'lobby') go('lobby'); else if (m.t === 'next') advance();
  else if (m.t === 'pause') { const s = Date.now(); if (scene.paused) { t0 = s - scene.at; scene.paused = scene.freeze = 0; } else { scene.at = s - t0; scene.paused = scene.freeze = 1; } push(); }
}));
function advance() { const p = scene.phase; if (p === 'vote') { if (scene.round >= settings.rounds) go('final'); else { scene.round++; go('intro'); } } else go({ intro: 'answer', answer: 'reveal', reveal: 'vote' }[p] || p); }
setInterval(() => { const d = durations(scene.n)[scene.phase]; if (d && !scene.freeze && Date.now() - t0 > d) advance(); }, 100);
await new Promise(r => server.listen(port, r));

const si = process.argv.indexOf('--shots');
if (si < 0) console.log(`TV mock on http://localhost:${port}/tv`);
else {
  const out = process.argv[si + 1], only = process.argv[si + 2], { chromium } = await import('playwright-core'); fs.mkdirSync(out, { recursive: true });
  const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox', '--host-resolver-rules=MAP sinkhole-a1b2.onrender.com 127.0.0.1', ...(process.env.LONGHOST ? ['--no-proxy-server'] : []), '--autoplay-policy=no-user-gesture-required'] }), bad = [];
  const scenes = []; for (const n of [1, 8, 12]) { scenes.push([`lobby-${n}`, { phase: 'lobby', n }], [`intro-${n}`, { phase: 'intro', n, at: 2000, last: n === 8 ? 1 : 0 }], [`answer-${n}`, { phase: 'answer', n, at: 9000, off: n === 12 ? 1 : 0 }], [`urgent-${n}`, { phase: 'answer', n, at: 22300, prompt: n === 8 ? 1 : 0, lock: 6 }]);
    const d = durations(n).reveal, per = Math.min(1600, (d - 5100) / n); for (const [k, f] of [['a', .62], ['b', Math.min(n - 1, 4) + .75], ['c', n - .55]]) scenes.push([`reveal-${n}${k}`, { phase: 'reveal', n, at: Math.round(900 + per * f) }]); scenes.push([`reveal-${n}d`, { phase: 'reveal', n, at: d - 1500 }], [`vote-${n}`, { phase: 'vote', n, at: n === 8 ? 14500 : 4000, vote: { 1: 1, 8: 3, 12: 10 }[n] }], [`final-${n}`, { phase: 'final', n, round: 7, last: n === 8 ? 1 : 0 }]); }
  scenes.push(['paused', { phase: 'answer', n: 8, at: 9000, paused: 1 }], ['half', { phase: 'reveal', n: 8, at: 16000, clash: 'half' }], ['zero', { phase: 'reveal', n: 8, at: 11000, clash: 'zero' }], ['empty', { phase: 'lobby', n: 0 }]);
  for (const [w, h] of [[1920, 1080], [1280, 720], [1920, 940]]) {
    const p = await b.newPage({ viewport: { width: w, height: h } }); p.on('console', m => ['error', 'warning'].includes(m.type()) && bad.push(m.text())); p.on('pageerror', e => bad.push(e.stack)); p.on('response', r => r.status() >= 400 && bad.push(r.url()));
    await p.goto(`http://${process.env.LONGHOST ? 'sinkhole-a1b2.onrender.com' : 'localhost'}:${port}/tv`); await p.waitForTimeout(700); if (!only || 'start'.match(only)) await p.screenshot({ path: `${out}/start-${w}x${h}.png` }); await p.keyboard.press('Enter'); await p.waitForTimeout(500);
    for (const [name, q] of scenes) { if (only && !name.match(only)) continue; await fetch(`http://localhost:${port}/mock?` + new URLSearchParams({ round: 3, paused: 0, clash: 'fastest', prompt: 0, lock: 3, last: 0, off: 0, vote: 2, freeze: 1, ...q })); await p.waitForTimeout(name.startsWith('final') ? 2400 : 1500);
      await p.screenshot({ path: `${out}/${name}-${w}x${h}.png` });
      const over = await p.evaluate(() => { const o = []; for (const e of document.querySelectorAll('p,button,li,h1,h2,.card,.tag.on>div')) { if (e.closest('#title') || e.closest('#champ')) continue; const r = e.getBoundingClientRect(); if (!r.width || getComputedStyle(e).visibility === 'hidden') continue; const name = (e.id || e.className || e.tagName) + ':' + e.textContent.slice(0, 24); if (r.left < innerWidth * .038 || r.right > innerWidth * .962 || r.top < innerHeight * .038 || r.bottom > innerHeight * .962) o.push('unsafe ' + name); if (e.scrollWidth > e.clientWidth + 3 && !e.matches('.btn')) o.push('overflow ' + name); const u = Math.min(innerWidth / 1920, innerHeight / 1080), fs = parseFloat(getComputedStyle(e).fontSize) / u; if (fs < 21.9 && e.textContent) o.push('tiny ' + fs.toFixed(0) + ' ' + name); } return o; });
      if (over.length) console.log(w + 'x' + h, name, over); }
    await p.close();
  }
  console.log('console problems:', bad); await b.close(); process.exit(0);
}
