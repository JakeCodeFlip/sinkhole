// Dev check: a real TV page and N real phone pages play a whole game. node test/e2e.mjs [players] [shotDir]
import { chromium } from 'playwright-core'; import { createGameServer } from '../server.js';
const N = +process.argv[2] || 8, dir = process.argv[3] || '/tmp/e2e', ROUNDS = 5;
const g = createGameServer({ log: () => {} }); await new Promise(r => g.server.listen(0, r)); const base = 'http://127.0.0.1:' + g.server.address().port;
const br = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] }), problems = [];
const watch = (p, n) => { p.on('pageerror', e => problems.push(n + ': ' + e.message)); p.on('console', m => m.type() === 'error' && problems.push(n + ': ' + m.text())); p.on('requestfailed', r => problems.push(n + ' request: ' + r.url())); };
const tv = await (await br.newContext({ viewport: { width: 1920, height: 1080 } })).newPage(); watch(tv, 'tv'); await tv.goto(base + '/tv'); await tv.waitForTimeout(500); await tv.screenshot({ path: dir + '/01-start.png' });
await tv.keyboard.press('Enter'); while (!g.rooms.size) await tv.waitForTimeout(50); const room = [...g.rooms.values()][0];
const names = ['Sam', 'Priya', 'Maximiliano', 'Jo', 'Big Dave', 'Wilhelmina', 'Zed', 'Ana María', 'Kit', 'Oz', 'Bartholomew', 'Lu'], phones = [];
for (let i = 0; i < N; i++) { const p = await (await br.newContext({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true })).newPage(); watch(p, names[i]); await p.goto(`${base}/?r=${room.code}`);
  const input = p.locator('input:visible'); const n = await input.count(); await input.nth(n - 1).fill(names[i]); if (!i) await p.screenshot({ path: dir + '/02-join.png' }); await p.keyboard.press('Enter'); phones.push(p); }
while (room.players.length < N) await tv.waitForTimeout(50); await tv.waitForTimeout(1200); await tv.screenshot({ path: dir + '/03-lobby.png' }); await phones[0].screenshot({ path: dir + '/04-lobby-host.png', fullPage: true }); await phones[1].screenshot({ path: dir + '/05-lobby-guest.png' });
room.setSettings({ rounds: ROUNDS }); await phones[0].getByRole('button', { name: /start/i }).click();
const until = async f => { const t = Date.now(); while (!f()) { if (Date.now() - t > 60000) throw new Error('stuck in ' + room.phase); await tv.waitForTimeout(30); } };
for (let r = 1; r <= ROUNDS; r++) {
  await until(() => room.phase === 'intro' && room.round === r); await tv.waitForTimeout(1500); if (r === 1) await tv.screenshot({ path: dir + '/06-intro.png' });
  await until(() => room.phase === 'answer'); await tv.waitForTimeout(400); const list = room.prompt.index.list, pick = t => list.filter(a => a.tier === t)[r] || list.find(a => a.tier === t);
  const plan = [pick(10), pick(10), pick(60), pick(100), pick(30), pick(85), null, pick(15), pick(30), pick(60), pick(85), pick(10)];
  await Promise.all(phones.map(async (p, i) => { const box = p.locator('input:visible').first(); await p.waitForTimeout(150 * i); if (!plan[i]) { await box.fill('zzqx nonsense'); await p.keyboard.press('Enter'); await p.waitForTimeout(300); if (r === 1) await p.screenshot({ path: dir + '/08-reject.png' }); return; } await box.fill(plan[i].text); await p.keyboard.press('Enter'); }));
  await tv.waitForTimeout(700); const missed = room.players.filter((p, i) => plan[i] && !p.lock).map(p => p.name); if (missed.length) problems.push(`round ${r} not locked: ${missed} (${room.prompt.id})`);
  if (r === 1) { await tv.screenshot({ path: dir + '/07-answer.png' }); await phones[0].screenshot({ path: dir + '/09-locked.png' }); }
  if (r === 2) { while (room.remaining() > 4000) await tv.waitForTimeout(100); await tv.screenshot({ path: dir + '/10-urgent.png' }); }
  else room.control({ t: 'next' }); await until(() => room.phase === 'reveal');
  if (r === 1) { for (let k = 0; k < 6; k++) { await tv.waitForTimeout(1500); await tv.screenshot({ path: dir + `/11-reveal-${k}.png` }); } await phones[1].screenshot({ path: dir + '/12-phone-reveal.png' }); await phones[6].screenshot({ path: dir + '/13-phone-challenge.png' }); const c = phones[6].getByRole('button', { name: /count/i }); if (await c.count()) { await c.first().click(); await until(() => room.phase === 'vote'); await tv.waitForTimeout(800); await tv.screenshot({ path: dir + '/14-vote.png' }); await phones[0].screenshot({ path: dir + '/15-phone-vote.png' }); for (const [i, p] of phones.entries()) if (i !== 6) await p.getByRole('button', { name: /yes/i }).first().click(); } else problems.push('no challenge button; server allows: ' + room.canChallenge(room.players[6])); }
  else { await tv.waitForTimeout(600); room.control({ t: 'next' }); }
}
await until(() => room.phase === 'final'); await tv.waitForTimeout(6000); await tv.screenshot({ path: dir + '/16-final.png' }); await phones[0].screenshot({ path: dir + '/17-phone-final.png' });
console.log('scores', room.players.map(p => p.name + ' ' + p.score).join(', ')); console.log(problems.length ? 'PROBLEMS\n' + [...new Set(problems)].join('\n') : 'no problems'); await br.close(); await g.stop(); process.exit(0);
