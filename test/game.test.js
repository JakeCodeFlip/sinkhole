import test from 'node:test'; import assert from 'node:assert/strict'; import WebSocket from 'ws';
import http from 'node:http';
import { createGameServer } from '../server.js'; import { makeBank } from '../lib/bank.js'; import { buildIndex, match } from '../lib/match.js';

const answers = { 10: ['Lemon', 'Sponge'], 15: ['Toothpaste tube|toothpaste'], 30: ['Stress ball', 'Accordion'], 60: ['Bagpipes'], 85: ['Turkey baster'], 100: ['Whoopee cushion'] };
const bank = () => makeBank(Array.from({ length: 12 }, (_, i) => ({ id: 'x-' + i, category: i % 2 ? 'everyday' : 'food', text: 'Name thing ' + i, note: '', index: buildIndex(answers) })));
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function setup(t, n) {
  const g = createGameServer({ bank: bank(), log: () => {} }); await new Promise(r => g.server.listen(0, r)); t.after(() => g.stop());
  const url = `ws://127.0.0.1:${g.server.address().port}/ws`;
  const client = async first => {
    const c = { ws: new WebSocket(url), msgs: [], state: null }; c.send = m => c.ws.send(JSON.stringify(m));
    c.ws.on('message', d => { const m = JSON.parse(d); c.msgs.push(m); if (m.t === 'state') c.state = m.state; });
    c.until = async (f, ms = 4000) => { const end = Date.now() + ms; for (;;) { const v = f(c); if (v) return v; if (Date.now() > end) throw new Error('timed out: ' + f + ' phase=' + c.state?.phase); await sleep(5); } };
    c.got = (k, v) => c.until(() => c.msgs.findLast(m => m.t === k && (!v || m.code === v || m.status === v)));
    await new Promise(r => c.ws.on('open', r)); if (first) c.send(first); return c;
  };
  const tv = await client({ t: 'create' }), made = await tv.got('created'), room = g.rooms.get(made.room), phones = [];
  for (let i = 0; i < n; i++) { const c = await client({ t: 'join', room: made.room, name: 'P' + i }); c.me = await c.got('joined'); phones.push(c); }
  const skip = async phase => { room.phaseAt = 0; tv.send({ t: 'next' }); await tv.until(c => c.state.phase === phase); await Promise.all(phones.filter(p => p.ws.readyState === 1).map(p => p.until(c => c.state?.phase === phase))); };
  return { g, tv, room, phones, client, made, skip };
}
const say = async (c, text, status = 'locked') => { c.msgs = c.msgs.filter(m => m.t !== 'result'); c.send({ t: 'answer', text }); return c.got('result', status); };

for (const [clash, want] of [['fastest', [30, 0, 100]], ['half', [15, 15, 100]], ['zero', [0, 0, 100]], ['none', [30, 30, 100]]])
  test(`same answer rule: ${clash}`, async t => {
    const { tv, phones, skip } = await setup(t, 3); const [a, b, c] = phones;
    assert.equal(tv.state.settings.clash, 'fastest');
    a.send({ t: 'settings', patch: { clash, rounds: 5 } }); await tv.until(x => x.state.settings.clash === clash && x.state.settings.rounds === 5);
    a.send({ t: 'start' }); await tv.until(x => x.state.phase === 'intro'); await skip('answer');
    await say(a, 'stress balls'); await say(b, 'STRESS-BALL'); assert.ok(!JSON.stringify(b.state).includes('Whoopee')); await say(c, 'whoopee cushon', 'confirm'); await say(c, 'Whoopee cushion');
    await tv.until(x => x.state.phase === 'reveal'); assert.deepEqual(tv.state.players.map(p => p.score), want);
    if (clash === 'fastest') assert.equal(tv.state.reveal.results.find(r => r.id === b.me.id).taker, a.me.id);
    assert.equal(tv.state.reveal.results.at(-1).tier, 100);
  });

test('no answers leak before the reveal, and rejects can retry', async t => {
  const { tv, phones, skip } = await setup(t, 2); const [a, b] = phones;
  a.send({ t: 'start' }); await tv.until(x => x.state.phase === 'intro'); a.send({ t: 'answer', text: 'lemon' }); await skip('answer');
  assert.equal(a.state.you.locked, null); await say(a, 'zebra', 'reject'); await say(a, 'bagpipe'); await b.until(x => x.state.players[0].locked);
  for (const s of [b.state, tv.state]) { assert.ok(!/bagpipe|zebra|"token"/i.test(JSON.stringify(s))); assert.equal(s.reveal, null); }
  assert.equal((await say(a, 'lemon')).text, 'Bagpipes');
});

test('a correction left hanging at the buzzer counts', async t => {
  const { tv, phones, skip } = await setup(t, 2); phones[0].send({ t: 'start' }); await tv.until(x => x.state.phase === 'intro'); await skip('answer');
  await say(phones[0], 'acordion', 'confirm'); await skip('reveal'); assert.equal(tv.state.players[0].score, 30);
});

test('challenge and vote', async t => {
  const { tv, phones, skip } = await setup(t, 3); const [a, b, c] = phones;
  a.send({ t: 'start' }); await tv.until(x => x.state.phase === 'intro'); await skip('answer'); await say(a, 'wet towel', 'reject'); await say(b, 'lemon'); await say(c, 'sponge'); await skip('reveal');
  await a.until(x => x.state.you.canChallenge); assert.ok(!b.state.you.canChallenge); a.send({ t: 'challenge' }); await a.until(x => x.state.you.challenged); await skip('vote');
  const id = tv.state.challenges[0].id; a.send({ t: 'vote', id, ok: true }); b.send({ t: 'vote', id, ok: true }); await tv.until(x => x.state.challenges[0]?.yes === 1); assert.equal(tv.state.phase, 'vote'); c.send({ t: 'vote', id, ok: true });
  await tv.until(x => x.state.phase === 'intro'); assert.equal(tv.state.players[0].score, 30); assert.equal(tv.state.lastVote[0].result, true);
});

test('drops, rejoins, late joins, host handover and pausing', async t => {
  const { tv, room, phones, client, made, skip, g } = await setup(t, 3); const [a, b, c] = phones;
  a.send({ t: 'start' }); await tv.until(x => x.state.phase === 'intro'); await skip('answer');
  const late = await client({ t: 'join', room: made.room.toLowerCase(), name: 'Late' }); await late.until(x => x.state); assert.equal(late.state.you.active, false);
  late.send({ t: 'answer', text: 'lemon' });
  await say(a, 'bagpipes'); b.ws.close(); await tv.until(x => !x.state.players[1].connected); await say(c, 'lemon'); await tv.until(x => x.state.phase === 'reveal');
  assert.equal(tv.state.reveal.results.length, 3);
  const b2 = await client({ t: 'join', room: made.room, name: '', token: b.me.token }); assert.equal((await b2.got('joined')).id, b.me.id);
  tv.ws.close(); await a.until(x => x.state.paused); const tv2 = await client({ t: 'tv', room: made.room, tvToken: made.tvToken }); await a.until(x => !x.state.paused); await tv2.until(x => x.state);
  a.send({ t: 'pause' }); await tv2.until(x => x.state.paused); const left = tv2.state.remainingMs; await sleep(60); a.send({ t: 'pause' }); await tv2.until(x => !x.state.paused); assert.ok(Math.abs(tv2.state.remainingMs - left) < 40);
  b2.send({ t: 'next' }); await b2.got('error', 'notallowed'); a.send({ t: 'leave' }); await tv2.until(x => x.state.players.length === 3 && x.state.players.some(p => p.isHost));
  const bad = await client({ t: 'tv', room: made.room, tvToken: 'nope' }); await bad.got('error', 'badtv'); bad.send({ t: 'join', room: 'ZZZZ', name: 'x' }); await bad.got('error', 'noroom');
  assert.equal(g.rooms.size, 1); assert.ok(room);
});

test('full game: no repeats, final standings, play again', async t => {
  const { tv, phones, skip } = await setup(t, 8); phones[0].send({ t: 'settings', patch: { rounds: 5, clash: 'none', __proto__: { x: 1 }, seconds: 999 } }); await tv.until(x => x.state.settings.rounds === 5); assert.equal(tv.state.settings.seconds, 25);
  phones[0].send({ t: 'start' }); const seen = [];
  for (let r = 1; r <= 5; r++) { await tv.until(x => x.state.phase === 'intro' && x.state.round === r); seen.push(tv.state.prompt.id); await skip('answer'); await Promise.all(phones.map((p, i) => say(p, ['lemon', 'sponge', 'toothpaste', 'accordion', 'bagpipes', 'turkey baster', 'whoopee cushion', 'stress ball'][i])));
    await tv.until(x => x.state.phase === 'reveal'); await skip(r < 5 ? 'intro' : 'final'); }
  assert.equal(new Set(seen).size, 5); assert.equal(tv.state.final.standings[0].score, 500); assert.equal(tv.state.final.best.answer, 'Whoopee cushion'); assert.equal(tv.state.remainingMs, null);
  phones[0].send({ t: 'again' }); await tv.until(x => x.state.phase === 'intro' && x.state.gameNo === 2); assert.ok(tv.state.players.every(p => p.score === 0)); assert.ok(!seen.includes(tv.state.prompt.id));
});

test('junk input is survivable', async t => {
  const { tv, phones, client, made } = await setup(t, 1); const c = await client();
  for (const x of ['', '[]', 'null', '{"t":"join"}', '{"t":"answer"}', '{"t":{}}', '{"t":"create","seen":{"a":1}}']) c.ws.send(x);
  for (const m of [{ t: 'answer', text: { a: 1 } }, { t: 'settings', patch: { cats: [] } }, { t: 'kick', id: null }, { t: 'vote', id: 'constructor', ok: true }]) phones[0].send(m);
  const names = ['  ', '\u202e\u0000', 'P0', '<b>x</b>aaaaaaaaaaaa']; for (const name of names) c.send({ t: 'join', room: made.room, name }); await c.got('joined'); assert.equal(c.state?.players?.[1]?.name ?? (await c.until(x => x.state.players?.[1])).name, '<b>x</b>aaaa'); assert.ok(tv.state.settings.cats.length);
});

test('matching', () => { const i = buildIndex(answers);
  assert.equal(match(i, 'The Lemons!').status, 'locked'); assert.equal(match(i, 'lemno').status, 'confirm'); assert.equal(match(i, 'melon').status, 'reject'); assert.equal(match(i, '???').status, 'reject'); });

// ---- regressions ----
test('one phone never holds two seats, and leaves none behind when it drops', async t => {
  const { tv, room, client, made } = await setup(t, 1); const c = await client();
  c.send({ t: 'join', room: made.room, name: 'Ann' }); c.send({ t: 'join', room: made.room, name: 'Anna' }); await tv.until(x => x.state.players.some(p => p.name === 'Anna')); assert.equal(tv.state.players.length, 2);
  c.ws.terminate(); await tv.until(x => !x.state.players[1].connected);
  tv.send({ t: 'join', room: made.room, name: 'Telly' }); await tv.got('joined'); tv.ws.terminate(); await sleep(50); assert.equal(room.tv, null); assert.ok(!room.players.find(p => p.name === 'Telly').conn);
});

test('a short dropout does not cost a player the round', async t => {
  const { tv, room, phones, client, made, skip } = await setup(t, 2); const [a, b] = phones;
  a.send({ t: 'start' }); await tv.until(x => x.state.phase === 'intro'); await skip('answer'); await say(a, 'lemon'); b.ws.terminate(); await tv.until(x => !x.state.players[1].connected); await sleep(1000);
  const b2 = await client({ t: 'join', room: made.room, name: '', token: b.me.token }); await b2.until(x => x.state?.phase === 'answer'); await sleep(900);
  assert.equal(room.phase, 'answer'); assert.ok(room.remaining() > 18000); await say(b2, 'bagpipes'); assert.ok(room.players[1].lock.ms > 1500 && room.players[1].lock.ms < 6000);
  await tv.until(x => x.state.phase === 'reveal'); assert.deepEqual(tv.state.players.map(p => p.score), [10, 60]);
});

test('a dropout in the closing moments survives a pause too', async t => {
  const { tv, room, phones, client, made, skip } = await setup(t, 2); const [a, b] = phones;
  a.send({ t: 'start' }); await tv.until(x => x.state.phase === 'intro'); await skip('answer'); await say(a, 'lemon'); b.ws.terminate(); await tv.until(x => !x.state.players[1].connected); a.send({ t: 'pause' }); await tv.until(x => x.state.paused); assert.ok(room.left <= 3000);
  const b2 = await client({ t: 'join', room: made.room, name: '', token: b.me.token }); await b2.until(x => x.state); assert.ok(room.paused && room.left > 18000); a.send({ t: 'pause' }); await tv.until(x => !x.state.paused); assert.ok(tv.state.remainingMs > 18000);
});

test('a phone asleep when the next game starts keeps its seat; one gone for good does not', async t => {
  const { tv, room, phones, client, made } = await setup(t, 3); const [a, b, c] = phones;
  a.send({ t: 'start' }); await tv.until(x => x.state.phase === 'intro'); room.finish(); b.ws.terminate(); c.ws.terminate(); await tv.until(x => x.state.phase === 'final' && !x.state.players[1].connected && !x.state.players[2].connected);
  room.players[2].goneAt -= 6 * 60e3; tv.send({ t: 'again' }); await tv.until(x => x.state.gameNo === 2); assert.deepEqual(tv.state.players.map(p => p.id), [a.me.id, b.me.id]);
  const b2 = await client({ t: 'join', room: made.room, name: 'P1', token: b.me.token }); assert.equal((await b2.got('joined')).id, b.me.id); await b2.until(x => x.state?.you?.active);
});

test('phones that are long gone are cleared after returning to the lobby', async t => {
  const { tv, room, phones } = await setup(t, 2); phones[0].send({ t: 'start' }); await tv.until(x => x.state.phase === 'intro'); phones[1].ws.terminate(); await tv.until(x => !x.state.players[1].connected);
  const p = room.players[1]; clearTimeout(p.goneTimer); p.goneAt -= 60e3; p.goneTimer = null; tv.send({ t: 'lobby' }); await tv.until(x => x.state.phase === 'lobby'); assert.ok(p.goneTimer); room.expire(p, 10); await tv.until(x => x.state.players.length === 1);
});

test('a vote nobody can cast does not run its full time', async t => {
  const { tv, phones, skip } = await setup(t, 2); const [a, b] = phones; a.send({ t: 'start' }); await tv.until(x => x.state.phase === 'intro'); await skip('answer'); await say(a, 'wet towel', 'reject'); await say(b, 'lemon'); await skip('reveal');
  a.send({ t: 'challenge' }); await a.until(x => x.state.you.challenged); b.ws.terminate(); await tv.until(x => !x.state.players[1].connected); await skip('vote');
  await tv.until(x => x.state.phase === 'intro' && x.state.round === 2, 5000); assert.equal(tv.state.lastVote[0].result, false);
});

test('the clock stops when the last connected player leaves', async t => {
  const { tv, room, phones, skip } = await setup(t, 2); phones[0].send({ t: 'start' }); await tv.until(x => x.state.phase === 'intro'); await skip('answer'); phones[1].ws.terminate(); await tv.until(x => !x.state.players[1].connected);
  phones[0].send({ t: 'leave' }); await tv.until(x => x.state.players.length === 1); assert.ok(room.paused);
});

test('somebody still wins after the winner leaves the final', async t => {
  const { tv, room, phones } = await setup(t, 3); phones[0].send({ t: 'start' }); await tv.until(x => x.state.phase === 'intro'); room.finish(); room.final.standings = room.players.map((p, i) => ({ id: p.id, score: 30 - i * 10, place: i + 1 }));
  phones[0].send({ t: 'leave' }); await tv.until(x => x.state.players.length === 2); assert.deepEqual(tv.state.final.standings.map(s => s.place), [1, 2]);
});

test('names must be visible', async t => {
  const { client, made, tv } = await setup(t, 0); const c = await client(); for (const name of ['\u3164', '\u2800\u2800', '\u200b']) { c.msgs = []; c.send({ t: 'join', room: made.room, name }); await c.got('error', 'badname'); }
  c.send({ t: 'join', room: made.room, name: 'Zoe\u0308\tK' }); await tv.until(x => x.state.players[0]?.name === 'Zoë K');
});

test('an overlong Host header cannot take the server down', async t => {
  const { g } = await setup(t, 0); const code = await new Promise((r, no) => http.get({ port: g.server.address().port, path: '/qr.svg?r=ABCD', headers: { host: 'a'.repeat(4000) } }, s => { s.resume(); r(s.statusCode); }).on('error', no)); assert.equal(code, 200);
});

test('opening another room closes the empty one it replaces', async t => {
  const { g, client } = await setup(t, 1); const c = await client(); for (let i = 0; i < 5; i++) c.send({ t: 'create' }); await c.until(x => x.msgs.filter(m => m.t === 'created').length === 5); assert.equal(g.rooms.size, 2);
});

test('plurals match both ways, and a misspelling listed elsewhere is still corrected', () => {
  const i = buildIndex({ 10: ['Cookies', 'Shoes', 'Hoodie', 'Oboe', 'Knife', 'Fisherman', 'Potatoes', 'Berry', 'Prizes', 'Bus', 'CD', 'Goose'] });
  for (const [typed, want] of [['cookie', 'Cookies'], ['shoe', 'Shoes'], ['hoodies', 'Hoodie'], ['oboes', 'Oboe'], ['knives', 'Knife'], ['fishermen', 'Fisherman'], ['potato', 'Potatoes'], ['berries', 'Berry'], ['prize', 'Prizes'], ['buses', 'Bus'], ['cds', 'CD'], ['geese', 'Goose']]) { const m = match(i, typed); assert.equal(m.status, 'locked', typed); assert.equal(m.answer.text, want); }
  const P = (id, row) => ({ id, category: 'food', text: id, note: '', index: buildIndex({ 10: row }) }), b = makeBank([P('a', ['Raccoon|racoon', 'Austria']), P('b', ['Raccoon', 'Austria'])], ['Australia']);
  assert.equal(match(b.prompts[1].index, 'racoon', b.known).answer?.text, 'Raccoon'); assert.equal(match(b.prompts[1].index, 'australia', b.known).status, 'reject');
});

test('net.js notices a dead socket quickly after waking or sending', async t => {
  const socks = [], wake = [], real = {}; let alive = true;
  class Fake { constructor() { this.readyState = 0; this.sent = []; socks.push(this); setTimeout(() => { this.readyState = 1; this.onopen(); }, 5); }
    send(m) { this.sent.push(m); if (alive && m.includes('ping')) setTimeout(() => this.onmessage({ data: '{"t":"pong"}' }), 5); } close() { this.readyState = 2; } }
  const fakes = { WebSocket: Fake, location: { protocol: 'http:', host: 'x' }, document: { hidden: false, addEventListener: (_, f) => wake.push(f) }, addEventListener: () => {} };
  for (const k of Object.keys(fakes)) { real[k] = Object.getOwnPropertyDescriptor(globalThis, k); Object.defineProperty(globalThis, k, { value: fakes[k], configurable: true, writable: true }); }
  t.after(() => { for (const k of Object.keys(fakes)) real[k] ? Object.defineProperty(globalThis, k, real[k]) : delete globalThis[k]; });
  const { connect } = await import('../public/net.js'), up = [], net = connect({ hello: () => ({ t: 'join' }), onMessage() {}, onStatus: v => up.push(v) }); t.after(() => net.stop());
  await sleep(20); wake[0](); await sleep(3200); assert.equal(socks.length, 1, 'a healthy socket is kept');
  alive = false; wake[0](); await sleep(3200); assert.equal(socks.length, 2); assert.deepEqual(up, [true, false, true]); assert.match(socks[1].sent[0], /join/);
  net.send({ t: 'answer', text: 'x' }); await sleep(3200); assert.equal(socks.length, 3);
});

for (const [order, check] of [['low', s => assert.deepEqual(s, [0, 10, 30, 100])], ['high', s => assert.deepEqual(s, [100, 30, 10, 0])], ['random', s => assert.deepEqual([...s].sort((a, b) => a - b), [0, 10, 30, 100])]])
  test(`reveal order: ${order}`, async t => {
    const { tv, phones, skip } = await setup(t, 4); assert.equal(tv.state.settings.order, 'low');
    phones[0].send({ t: 'settings', patch: { order } }); await tv.until(x => x.state.settings.order === order); phones[0].send({ t: 'start' }); await tv.until(x => x.state.phase === 'intro'); await skip('answer');
    await say(phones[0], 'accordion'); await say(phones[1], 'whoopee cushion'); await say(phones[2], 'lemon'); await skip('reveal'); check(tv.state.reveal.results.map(r => r.tier));
  });

test('no prompt repeats until all have been played, and phones carry that to a new room', async t => {
  const { g, room, client } = await setup(t, 1), all = room.bank.prompts.length, asked = []; room.settings.rounds = 5;
  for (let i = 0; i < 2; i++) { const q = room.pickPrompts(); assert.equal(q.length, 5); for (const p of q) { asked.push(p.id); room.seen.set(p.id, 1e9 + asked.length); } }
  assert.equal(new Set(asked).size, 10); const third = room.pickPrompts().map(p => p.id); assert.equal(third.filter(id => !asked.includes(id)).length, all - 10); assert.ok(third.includes(asked[0]));
  const tv2 = await client({ t: 'create' }), made = await tv2.got('created'), long = Array.from({ length: 1000 }, (_, i) => 'some-long-prompt-id-' + i); const p = await client({ t: 'join', room: made.room, name: 'Al', seen: long.concat(asked) }); await p.got('joined');
  const next = g.rooms.get(made.room).pickPrompts().map(p => p.id); assert.equal(next.filter(id => !asked.includes(id)).length, all - 10);
});
