import test from 'node:test'; import assert from 'node:assert/strict'; import WebSocket from 'ws';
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
