// Dev only. A pretend server for the phone page: static files plus a socket that replays scripted states.
//   node test/phone-mock.mjs serve [port]   click around by hand: /?mock=answer (see SCENES), add &host=1&n=12&long=1
//   node test/phone-mock.mjs serve [port]   click around by hand; type a scene name, plus "host" or "long", to switch
//   node test/phone-mock.mjs shots [dir]    screenshot every scene at every size
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import assert from 'node:assert/strict'; import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' };
const NAMES = ['Sam', 'Priya', 'WWWWWWWWWWWW', 'Jo', 'Big Dave', 'Maximilian12', 'Ana', 'Teo', 'Kit', 'Oluwaseun', 'Bea', 'Mr Whiskers'];
const CATS = ['Food & Drink', 'Animals', 'Geography', 'Movies & TV', 'Music', 'Around the House', 'Sports', 'Words', 'Science', 'History'].map((name, i) => ({ id: 'c' + i, name, count: 12 + i }));
const LONG = { text: 'Name something people pretend to understand at a dinner party with their partner’s bosses', note: 'Brand names count, but only if you could plausibly buy one in a shop this week.' };
const TIERS = [10, 10, 15, 30, 30, 60, 60, 85, 85, 100, 100, 100];

export function scene(name, { host = false, n = 5, long = false, me = 1, room = 'BDFG', phase, ...over } = {}) {
  const base = { join: 'lobby', locked: 'answer', late: 'answer', clash: 'reveal', none: 'reveal', watch: 'reveal', paused: 'answer', bigwin: 'reveal' }[name] || name;
  me = Math.min(me, n - 1); if (n === 1) host = true;
  const players = NAMES.slice(0, n).map((name, i) => ({ id: 'p' + i, name: long && i === me ? 'WWWWWWWWWWWW' : name, color: i, connected: i !== 3, isHost: host ? i === me : i === 0, score: base === 'lobby' ? 0 : [210, 135, 340, 90, 60, 415, 30, 180, 270, 100, 150, 25][i], locked: false, active: true }));
  const you = { id: 'p' + me, isHost: players[me].isHost, locked: null, rejected: null, canChallenge: false, challenged: false, votes: {}, active: true };
  const ms = { intro: 4500, answer: 25000, reveal: 24000, vote: 15000 }[base] ?? null;
  const s = { room, phase: base, paused: false, remainingMs: ms, durationMs: ms, round: base === 'lobby' ? 0 : 3, rounds: 7, gameNo: 1,
    settings: { clash: 'fastest', rounds: 7, seconds: 25, cats: CATS.map(c => c.id), votes: true, order: 'low' }, categories: CATS,
    prompt: ['lobby', 'final'].includes(base) ? null : { id: 'q1', ...(long ? LONG : { text: 'Name something you squeeze', note: 'With your hands, in ordinary life.' }), category: 'c5', categoryName: 'Around the House' },
    players, reveal: null, challenges: [], lastVote: null, final: null, you };
  if (base === 'answer' && name !== 'late') { s.remainingMs = 17000; players.forEach((p, i) => { p.locked = i > 2; }); }
  if (name === 'locked') { you.locked = { text: long ? 'The International Space Station toilet handle' : 'Stress ball', ms: 4200 }; players[me].locked = true; }
  if (name === 'late') you.active = players[me].active = false;
  if (name === 'paused') s.paused = true;
  if (base === 'reveal' || base === 'vote') {
    const results = players.map((p, i) => ({ id: p.id, answer: i === me && long ? 'A half-deflated bagpipe of unknown origin' : ['Lemon', 'Accordion', 'Toothpaste', 'Orange', 'Sponge', 'Bagpipes', 'Stress ball', 'Icing bag', 'Bike brake', 'Boa constrictor', 'Play-Doh', 'Hand'][i], tier: TIERS[i], points: TIERS[i], status: 'ok', ms: 3000 + i * 900, taker: null }));
    const mine = results[me];
    if (name === 'clash') Object.assign(mine, { tier: 60, status: 'clash', points: 0, taker: 'p0', answer: 'Lemon' });
    else if (name === 'none' || base === 'vote') Object.assign(mine, { answer: null, tier: 0, points: 0, status: 'none', ms: null });
    else Object.assign(mine, name === 'bigwin' ? { tier: 100, points: 100 } : { tier: 60, points: 60 });
    s.reveal = { results, examples: [{ text: 'Trigger', tier: 60 }], perfect: { text: 'Udder', tier: 100 } };
    s.remainingMs = name === 'watch' ? 24000 : 100;
    if (name === 'none') { you.rejected = long ? 'my sister’s incredibly fluffy ginger cat when nobody is looking' : 'the cat'; you.canChallenge = true; }
  }
  if (base === 'vote') { s.remainingMs = 11000; s.challenges = [{ id: 'cp0', playerId: 'p0', text: 'the cat', yes: 1, no: 0, result: null }, ...(n > 2 ? [{ id: 'cp2', playerId: 'p2', text: long ? 'my sister’s incredibly fluffy ginger cat when nobody is look' : 'a budget', yes: 0, no: 0, result: null }] : []), ...(n > 1 ? [{ id: 'cp' + me, playerId: 'p' + me, text: 'my own hopes', yes: 1, no: 1, result: null }] : [])].filter((c, i, a) => a.findIndex(d => d.id === c.id) === i); you.challenged = true; }
  if (base === 'final') {
    const sorted = [...players].sort((a, b) => b.score - a.score);
    s.final = { standings: sorted.map((p, i) => ({ id: p.id, place: i + 1, score: p.score })), best: { id: 'p' + me, answer: long ? 'A half-deflated bagpipe of unknown origin' : 'Udder', tier: 100, prompt: long ? LONG.text : 'Name something you squeeze' }, awards: [{ id: 'p' + me, title: 'Claim Jumper', detail: 'Beat someone to the same answer 2 times' }, { id: 'p0', title: 'Quick Pick', detail: 'Locked in after 3.1 seconds on average' }] };
  }
  return { ...s, ...over, you: { ...you, ...over.you } };
}
export const SCENES = ['lobby', 'intro', 'answer', 'locked', 'late', 'watch', 'reveal', 'bigwin', 'clash', 'none', 'vote', 'final', 'paused'];

// got = everything phones sent; push(state) sends a snapshot; onAnswer/onJoin decide replies.
export async function startMock(port = 4200) {
  const mock = { got: [], clients: new Set(), state: null, onAnswer: null, onJoin: null, deaf: false };
  const server = http.createServer((q, r) => {
    const p = new URL(q.url, 'http://x').pathname, f = path.join(PUBLIC, path.normalize(p === '/' ? '/index.html' : p === '/tv' ? '/tv.html' : p));
    fs.readFile(f, (e, b) => { r.writeHead(e ? 404 : 200, { 'content-type': TYPES[path.extname(f)] || 'text/plain' }); r.end(e ? '' : b); });
  });
  const wss = new WebSocketServer({ server, path: '/ws', verifyClient: () => !mock.deaf });
  const send = (ws, m) => ws.send(JSON.stringify(m));
  mock.send = m => { for (const c of mock.clients) send(c, m); };
  mock.push = s => { mock.state = s; mock.send({ t: 'state', state: s }); };
  mock.drop = () => { for (const c of mock.clients) c.terminate(); };
  wss.on('connection', ws => {
    mock.clients.add(ws); ws.on('close', () => mock.clients.delete(ws));
    ws.on('message', raw => {
      const m = JSON.parse(raw); if (m.t === 'ping') return send(ws, { t: 'pong' });
      mock.got.push(m);
      if (m.t === 'join') { const e = mock.onJoin?.(m); if (e) return send(ws, { t: 'error', ...e }); send(ws, { t: 'joined', room: m.room, id: 'p1', token: 'tok-1' }); if (mock.state) send(ws, { t: 'state', state: { ...mock.state, room: m.room } }); }
      if (m.t === 'answer') { const r = mock.onAnswer?.(m); if (r) send(ws, { t: 'result', text: m.text, ...r }); }
      if (m.t === 'pause' && mock.state) mock.push({ ...mock.state, paused: !mock.state.paused });
      if (m.t === 'settings') mock.push({ ...mock.state, settings: { ...mock.state.settings, ...m.patch } });
    });
  });
  await new Promise((ok, no) => server.once('error', no).listen(port, '127.0.0.1', ok));
  mock.url = `http://127.0.0.1:${port}`;
  mock.stop = () => new Promise(r => { mock.drop(); wss.close(); server.close(r); server.closeAllConnections(); });
  return mock;
}

const SIZES = { phone: [390, 844], small: [320, 568], keys: [390, 330], wide: [844, 390] };
const launch = async () => (await import('playwright-core')).chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
async function open(browser, mock, { size = SIZES.phone, query = '?r=BDFG', token = true, touch = true, ...ctxOpts } = {}) {
  const ctx = await browser.newContext({ viewport: { width: size[0], height: size[1] }, hasTouch: touch, isMobile: touch, deviceScaleFactor: 2, ...ctxOpts });
  if (token) await ctx.addInitScript(() => { if (!sessionStorage.seeded) { sessionStorage.seeded = 1; localStorage['sinkhole.name'] = '"Priya"'; localStorage['sinkhole.rooms'] = JSON.stringify({ BDFG: { token: 'tok-1', ts: Date.now() }, OLDD: { token: 'x', ts: 5 } }); } });
  const page = await ctx.newPage(), errors = [];
  page.on('console', m => { if (['error', 'warning'].includes(m.type()) && !/WebSocket connection/.test(m.text())) errors.push(m.text()); });
  page.on('pageerror', e => errors.push(String(e)));
  page.setDefaultTimeout(8000); await page.goto(mock.url + '/' + query); await page.evaluate(() => document.fonts.ready);
  return { page, errors, ctx };
}
const settle = p => p.waitForTimeout(350);

async function shots(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const mock = await startMock(4201), browser = await launch(); let bad = 0;
  const jobs = [];
  for (const [sz, size] of Object.entries(SIZES)) {
    jobs.push({ sz, size, name: 'join', o: null });
    for (const name of SCENES) for (const [tag, o] of Object.entries({ guest: { n: 8 }, host: { n: 12, host: true, long: true }, solo: { n: 1 } })) jobs.push({ sz, size, name, tag, o });
    jobs.push({ sz, size, name: 'answer', tag: 'reject', o: { n: 8, long: true }, act: async p => { mock.onAnswer = () => ({ status: 'reject' }); await p.fill('#answer', 'my sister’s incredibly fluffy cat'); await p.press('#answer', 'Enter'); } });
    jobs.push({ sz, size, name: 'answer', tag: 'menu', o: { n: 8, host: true }, act: async p => { await p.click('#menuBtn'); await p.click('#mKick'); } });
    jobs.push({ sz, size, name: 'answer', tag: 'end', o: { n: 8, host: true }, act: async p => { await p.click('#menuBtn'); await p.click('#mEnd'); } });
    jobs.push({ sz, size, name: 'answer', tag: 'offline', o: { n: 8 }, act: async p => { await p.fill('#answer', 'lemon'); mock.deaf = true; mock.drop(); await p.waitForTimeout(900); } });
  }
  for (const { sz, size, name, tag, o, act } of jobs) {
    mock.state = o && scene(name, o);
    const { page, errors, ctx } = await open(browser, mock, { size, token: !!o, query: o ? '?r=BDFG' : '' });
    await settle(page); if (act) { await act(page); await settle(page); }
    const over = await page.evaluate(() => [...document.querySelectorAll('#app *')].filter(n => { if (!n.offsetParent || n.closest('.sr,.parked,#menu[hidden],#ground,#gameTitle')) return false; const r = n.getBoundingClientRect(); return r.width && (r.right > innerWidth + 1 || r.left < -1); }).map(n => n.id || n.className));
    if (over.length) { bad++; console.log('too wide:', sz, name, tag, over.slice(0, 5)); }
    if (errors.length) { bad++; console.log('console:', sz, name, tag, errors); }
    await page.screenshot({ path: path.join(dir, `${sz}-${name}${tag ? '-' + tag : ''}.png`) }); await ctx.close(); mock.deaf = false;
  }
  await browser.close(); await mock.stop(); console.log(`${jobs.length} screenshots in ${dir}, ${bad} with problems`);
}

async function check() {
  const mock = await startMock(4202), browser = await launch(); let ran = 0; const failed = [];
  const test = async (name, opts, f) => {
    if (process.argv[3] && !name.includes(process.argv[3])) return;
    Object.assign(mock, { got: [], state: null, onAnswer: null, onJoin: null, deaf: false }); if (opts.state) mock.state = opts.state;
    const t = await open(browser, mock, opts); const { page } = t;
    const h = { ...t, val: () => page.inputValue('#answer'), focused: () => page.evaluate(() => document.activeElement?.id), text: s => page.innerText(s), sent: k => mock.got.filter(m => m.t === k), vis: s => page.isVisible(s) };
    try { await f(h); assert.deepEqual(t.errors, [], 'console errors'); ran++; console.log('ok  ', name); } catch (e) { failed.push(name); console.log('FAIL', name, '\n    ', String(e.message).split('\n').slice(0, 6).join('\n     ')); }
    await t.ctx.close();
  };
  const until = async (f, why = 'timed out', ms = 6000) => { const end = Date.now() + ms; for (;;) { if (await f()) return; if (Date.now() > end) assert.fail(why); await new Promise(r => setTimeout(r, 25)); } };

  await test('join: validation, uppercase, token saved, url updated', { token: false, query: '' }, async h => {
    const p = h.page; mock.state = scene('lobby');
    await p.click('#joinBtn'); assert.match(await h.text('#joinMsg'), /4 letters/);
    await p.fill('#code', 'bdfg'); await p.click('#joinBtn'); assert.match(await h.text('#joinMsg'), /name/i);
    await p.fill('#name', '  Priya '); await p.press('#name', 'Enter'); await p.waitForSelector('#lobby:visible');
    assert.deepEqual(h.sent('join'), [{ t: 'join', room: 'BDFG', name: 'Priya', seen: [] }]);
    assert.equal(await p.evaluate(() => JSON.parse(localStorage['sinkhole.rooms']).BDFG.token), 'tok-1'); assert.match(p.url(), /\?r=BDFG$/);
  });
  for (const [code, msg, want] of [['noroom', 'x', /no room/i], ['full', 'x', /full/], ['badname', 'Someone here already has that name.', /already has/], ['busy', '', /busy/]])
    await test(`join error: ${code}`, { token: false, query: '?r=bdfg' }, async h => {
      mock.onJoin = () => ({ code, msg }); assert.equal(await h.page.inputValue('#code'), 'BDFG');
      await h.page.fill('#name', 'Jo'); await h.page.click('#joinBtn'); await until(async () => want.test(await h.text('#joinMsg')), 'no error shown');
      mock.onJoin = null; mock.state = scene('lobby'); await h.page.fill('#code', 'BDFG'); await h.page.click('#joinBtn'); await h.page.waitForSelector('#lobby:visible');
    });
  await test('rejoins by itself with the saved token and prunes old rooms', { state: scene('answer') }, async h => {
    await h.page.waitForSelector('#answer:visible'); assert.equal(h.sent('join')[0].token, 'tok-1');
    assert.deepEqual(await h.page.evaluate(() => Object.keys(JSON.parse(localStorage['sinkhole.rooms']))), ['BDFG']);
  });
  await test('kicked: says so, and a reload does not walk back in', { state: scene('answer') }, async h => {
    await h.page.waitForSelector('#answer:visible'); mock.send({ t: 'error', code: 'kicked', msg: 'The host removed you from the room.' });
    await until(async () => /removed you/.test(await h.text('#joinMsg'))); mock.got = []; await h.page.reload(); await settle(h.page);
    assert.equal(h.sent('join').length, 0); assert.ok(await h.vis('#joinForm'));
  });
  await test('intro holds the answer back, then text and focus survive into the answer phase', { state: scene('intro') }, async h => {
    const p = h.page; await p.waitForSelector('#answer:visible'); await until(async () => await h.focused() === 'answer');
    await p.keyboard.type('lem'); await p.keyboard.press('Enter'); assert.match(await h.text('#answerMsg'), /Hold that thought/); assert.equal(h.sent('answer').length, 0);
    await p.evaluate(() => { window.same = document.getElementById('answer'); });
    mock.push(scene('answer')); await settle(p); assert.equal(await h.val(), 'lem'); assert.equal(await h.focused(), 'answer');
    await p.keyboard.type('on');
    for (let i = 0; i < 10; i++) { const s = scene('answer'); s.players[i % 5].locked = true; mock.push(s); }
    await p.keyboard.type('ade'); await settle(p); assert.equal(await h.val(), 'lemonade'); assert.equal(await h.focused(), 'answer');
    assert.ok(await p.evaluate(() => window.same === document.getElementById('answer')));
  });
  await test('reject: message, text selected, typing replaces it, focus kept', { state: scene('answer') }, async h => {
    const p = h.page; await p.waitForSelector('#answer:visible'); mock.onAnswer = () => ({ status: 'reject' });
    await p.fill('#answer', 'my cat'); await p.click('#lockBtn'); await until(async () => (await h.text('#answerMsg')) === `“my cat” isn’t on our list. Try another.`);
    assert.equal(await h.focused(), 'answer'); mock.push(scene('answer', { you: { rejected: 'my cat' } })); await settle(p);
    assert.equal(await p.evaluate(() => { const i = document.getElementById('answer'); return i.selectionEnd - i.selectionStart; }), 6);
    await p.keyboard.type('sponge'); assert.equal(await h.val(), 'sponge');
  });
  await test('confirm then lock', { state: scene('answer') }, async h => {
    const p = h.page; await p.waitForSelector('#answer:visible'); mock.onAnswer = m => m.text === 'Accordion' ? { status: 'locked' } : { status: 'confirm', suggestion: 'Accordion' };
    await p.fill('#answer', 'acordian'); await p.press('#answer', 'Enter'); await until(async () => await h.val() === 'Accordion'); assert.match(await h.text('#answerMsg'), /Spelling fixed/);
    await p.keyboard.press('Enter'); await p.waitForSelector('#locked:visible'); assert.equal(await h.text('#lockedText'), 'Accordion'); assert.match(await h.text('#waiting'), /Waiting for \d more/);
    assert.equal(await h.focused(), 'answer', 'keyboard stays up after locking'); assert.deepEqual(h.sent('answer').map(m => m.text), ['acordian', 'Accordion']);
  });
  await test('focus survives lock, reveal, vote and the next round; input clears only then', { state: scene('answer') }, async h => {
    const p = h.page; await p.waitForSelector('#answer:visible'); await p.tap('#answer'); await p.keyboard.type('lemon');
    for (const n of ['locked', 'reveal', 'vote']) { mock.push(scene(n)); await settle(p); assert.equal(await h.focused(), 'answer', n); assert.equal(await h.val(), 'lemon', n); assert.ok(await p.evaluate(() => getComputedStyle(document.getElementById('answerForm')).opacity === '0'), n); }
    mock.push(scene('intro', { round: 4 })); await settle(p); assert.equal(await h.val(), ''); assert.equal(await h.focused(), 'answer'); await p.keyboard.type('x'); assert.equal(await h.val(), 'x');
  });
  await test('double submit sends once; a slow reply can be retried', { state: scene('answer') }, async h => {
    const p = h.page; await p.waitForSelector('#answer:visible'); await p.fill('#answer', 'lemon'); await p.press('#answer', 'Enter'); await p.press('#answer', 'Enter'); await p.click('#lockBtn'); await settle(p);
    assert.equal(h.sent('answer').length, 1); await until(async () => /No reply yet/.test(await h.text('#answerMsg'))); assert.equal(await h.val(), 'lemon'); await p.press('#answer', 'Enter'); await until(() => h.sent('answer').length === 2);
  });
  await test('a late reject does not disturb newer typing', { state: scene('answer') }, async h => {
    const p = h.page; await p.waitForSelector('#answer:visible'); await p.fill('#answer', 'lemon'); await p.press('#answer', 'Enter'); await p.keyboard.type('ade'); mock.send({ t: 'result', status: 'reject', text: 'lemon' }); await settle(p);
    await p.keyboard.type('s'); assert.equal(await h.val(), 'lemonades');
  });
  await test('offline: banner without layout shift, text kept, sent on return', { state: scene('answer') }, async h => {
    const p = h.page; await p.waitForSelector('#answer:visible'); await p.fill('#answer', 'lemon'); const box = await p.locator('#answer').boundingBox();
    mock.deaf = true; mock.drop(); await until(() => h.vis('#net')); assert.match(await h.text('#net'), /Reconnecting/); assert.deepEqual(await p.locator('#answer').boundingBox(), box);
    await p.press('#answer', 'Enter'); assert.match(await h.text('#answerMsg'), /Reconnecting/); assert.equal(await h.val(), 'lemon');
    mock.onAnswer = () => ({ status: 'locked' }); mock.deaf = false; await p.waitForSelector('#locked:visible'); assert.equal(h.sent('answer').length, 1); assert.equal(await h.vis('#net'), false); assert.equal(h.sent('join').at(-1).token, 'tok-1');
  });
  await test('reveal waits for its turn, header depth does not spoil it', { state: scene('watch', { me: 1 }) }, async h => {
    const p = h.page; await p.waitForSelector('#watch:visible'); assert.equal(await h.vis('#mine'), false); const before = await h.text('#meDepth');
    await p.waitForSelector('#mine:visible', { timeout: 4500 }); assert.match(await h.text('#mine'), /Crystal/); assert.notEqual(await h.text('#meDepth'), before); assert.equal(await h.vis('#watch'), false);
  });
  await test('clash names the faster player; challenge is labelled and sent', { state: scene('clash') }, async h => {
    const p = h.page; await p.waitForSelector('#mine:visible'); assert.match(await h.text('#mineWhy'), /Sam got there first/);
    mock.push(scene('none')); await p.click('#challengeBtn'); assert.match(await h.text('#challengeBtn'), /the cat/); await until(() => h.sent('challenge').length === 1);
    mock.push(scene('none', { you: { canChallenge: false, challenged: true } })); await p.waitForSelector('#challenged:visible'); assert.equal(await h.vis('#challengeBtn'), false);
  });
  await test('vote: yes/no sent, own answer has no buttons', { state: scene('vote') }, async h => {
    const p = h.page; await p.waitForSelector('#votes li'); assert.equal(await p.locator('#votes .yesno:visible').count(), 2);
    await p.locator('#votes button', { hasText: 'Yes' }).first().click(); await until(() => h.sent('vote').length === 1); assert.deepEqual(h.sent('vote')[0], { t: 'vote', id: 'cp0', ok: true });
    assert.equal(await p.locator('#votes button[aria-pressed=true]').count(), 1);
  });
  await test('host settings: quick taps add up, last topic stays, guests read only', { state: scene('lobby', { host: true }) }, async h => {
    const p = h.page; await p.waitForSelector('#settings:visible'); await p.locator('#setCats .opt').nth(0).click(); await p.locator('#setCats .opt').nth(1).click(); await until(() => h.sent('settings').length === 2);
    assert.equal(h.sent('settings')[1].patch.cats.length, 8); await p.locator('#setClash .opt').nth(2).click(); await p.locator('#setRounds .opt').nth(2).click(); await p.locator('#setSeconds .opt').nth(3).click(); await p.locator('#setVotes .opt').nth(1).click(); await until(() => h.sent('settings').length === 6);
    assert.deepEqual(Object.assign({}, ...h.sent('settings').slice(2).map(m => m.patch)), { clash: 'zero', rounds: 10, seconds: 45, votes: false });
    const s = scene('lobby', { host: true }); s.settings.cats = ['c4']; mock.push(s); await p.waitForTimeout(2700); mock.push(s); await p.locator('#setCats .opt').nth(4).click(); assert.match(await h.text('#catsNote'), /at least one/); assert.ok(await p.locator('#setCats input').nth(4).isChecked());
    mock.push(scene('lobby')); await p.waitForSelector('#summary:visible'); assert.equal(await h.vis('#settings'), false); assert.equal(await h.vis('#foot'), false);
  });
  await test('host starts: keyboard target is focused from the tap', { state: scene('lobby', { host: true }) }, async h => {
    const p = h.page; await p.waitForSelector('#startBtn:visible'); await p.tap('#startBtn'); assert.equal(await h.focused(), 'answer'); await until(() => h.sent('start').length === 1); mock.push(scene('intro', { host: true })); await settle(p); assert.equal(await h.focused(), 'answer'); assert.ok(await h.vis('#lockBtn'));
  });
  await test('host menu: pause, resume, skip, remove, end', { state: scene('answer', { host: true }) }, async h => {
    const p = h.page; await p.waitForSelector('#answer:visible'); await p.fill('#answer', 'lem'); await p.click('#menuBtn'); assert.ok(await h.vis('#mSkip')); await p.click('#mPause'); await p.waitForSelector('#paused:visible'); assert.equal(await h.focused(), 'answer');
    await p.press('#answer', 'Enter'); assert.equal(h.sent('answer').length, 0); await p.click('#resumeBtn'); await until(async () => !(await h.vis('#paused'))); assert.equal(await h.val(), 'lem'); assert.equal(h.sent('pause').length, 2);
    await p.click('#menuBtn'); await p.click('#mSkip'); await until(() => h.sent('next').length === 1);
    await p.click('#menuBtn'); await p.click('#mKick'); const k = p.locator('#kickList .kick').first(); await k.click(); assert.equal(h.sent('kick').length, 0); await k.click(); await until(() => h.sent('kick').length === 1); assert.equal(h.sent('kick')[0].id, 'p0');
    await p.click('#mEnd'); assert.equal(h.sent('lobby').length, 0); await p.keyboard.press('Escape'); assert.ok(await h.vis('#menuList')); await p.click('#mEnd'); await p.click('#confirmYes'); await until(() => h.sent('lobby').length === 1);
  });
  await test('leave: guest menu has no host tools, token forgotten', { state: scene('answer') }, async h => {
    const p = h.page; await p.waitForSelector('#answer:visible'); await p.click('#menuBtn'); assert.equal(await h.vis('#mPause'), false); assert.equal(await h.vis('#mEnd'), false); await p.click('#mLeave'); await p.click('#confirmYes'); await p.waitForSelector('#joinForm:visible');
    assert.equal(h.sent('leave').length, 1); assert.equal(await p.evaluate(() => localStorage['sinkhole.rooms'] ?? null), null); mock.push(scene('answer')); await settle(p); assert.ok(await h.vis('#joinForm'));
  });
  await test('late joiner and final', { state: scene('late') }, async h => {
    const p = h.page; await p.waitForSelector('#late:visible'); assert.equal(await p.evaluate(() => getComputedStyle(document.getElementById('answerForm')).opacity), '0');
    mock.push(scene('final', { host: true })); await p.waitForSelector('#final:visible'); assert.match(await h.text('#moments'), /Udder/); await p.click('#lobbyBtn'); await p.click('#againBtn'); await until(() => h.sent('again').length === 1); assert.equal(h.sent('lobby').length, 1);
  });
  await test('names and answers are never treated as HTML', { state: (() => { const s = scene('locked'); s.players[1].name = '<img src=x>'; s.you.locked.text = '<b onclick=1>hi</b>'; return s; })() }, async h => { await h.page.waitForSelector('#locked:visible'); assert.equal(await h.text('#lockedText'), '<b onclick=1>hi</b>'); assert.equal(await h.page.locator('#app img').count(), 0); });
  for (const [w, hgt] of [[390, 330], [390, 300], [320, 300], [360, 300], [430, 300], [844, 190], [568, 160]]) for (const st of ['intro', 'answer'])
    await test(`fits ${w}x${hgt} ${st} with the longest prompt and a rejection`, { size: [w, hgt], state: scene(st, { long: true, n: 12 }) }, async h => {
      const p = h.page; await p.waitForSelector('#answer:visible'); if (st === 'answer') { mock.onAnswer = () => ({ status: 'reject' }); await p.fill('#answer', 'my sister’s fluffy ginger cat'); await p.press('#answer', 'Enter'); await until(async () => /isn’t on/.test(await h.text('#answerMsg'))); }
      const bottoms = await p.evaluate(() => { document.getElementById('main').scrollTop = 0; return Object.fromEntries(['prompt', 'note', 'clock', 'answer', 'lockBtn', 'answerMsg'].map(i => [i, Math.round(document.getElementById(i).getBoundingClientRect().bottom)])); });
      const need = hgt < 250 ? ['clock', 'answer', 'lockBtn', 'prompt'] : Object.keys(bottoms);
      for (const k of need) assert.ok(bottoms[k] <= hgt, `${k} ends at ${bottoms[k]} of ${hgt}: ${JSON.stringify(bottoms)}`);
    });
  await browser.close(); await mock.stop(); console.log(`${ran} passed, ${failed.length} failed`); process.exitCode = failed.length ? 1 : 0;
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [cmd, arg] = process.argv.slice(2);
  if (cmd === 'shots') await shots(arg || 'test/shots');
  else if (cmd === 'check') await check();
  else if (cmd === 'serve') { const m = await startMock(Number(arg) || 4200); m.state = scene('lobby', { host: true }); console.log(m.url + '/?r=BDFG  (type a scene name and Enter to switch: ' + SCENES.join(', ') + ')'); process.stdin.on('data', d => { const [n, ...f] = String(d).trim().split(' '); if (SCENES.includes(n)) m.push(scene(n, { host: f.includes('host'), long: f.includes('long') })); }); }
}
