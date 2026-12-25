// Dev check: how hard does the TV page work? Plays whole games with 8 fake phones on a throttled CPU and reports
// canvases created, the longest freeze in each phase, and renderer memory. node test/tv-load.mjs [games] [ua]
import { chromium } from 'playwright-core'; import WebSocket from 'ws'; import fs from 'node:fs'; import { execSync } from 'node:child_process'; import { createGameServer } from '../server.js';
const GAMES = +process.argv[2] || 2, XBOX = process.argv[3] === 'xbox', g = createGameServer({ log: m => console.log('server:', m) }); await new Promise(r => g.server.listen(0, r)); const port = g.server.address().port, sleep = ms => new Promise(r => setTimeout(r, ms));
const br = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox', '--disable-gpu-compositing'] });
const cx = await br.newContext({ viewport: { width: 1920, height: 1080 }, ...(XBOX ? { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; Xbox; Xbox Series X) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0' } : {}) }), tv = await cx.newPage();
tv.on('pageerror', e => console.log('PAGE ERROR', e.message));
await tv.addInitScript(() => { window.__c = 0; window.__long = []; const o = document.createElement.bind(document); document.createElement = (t, ...a) => { if (t === 'canvas') window.__c++; return o(t, ...a); };
  new PerformanceObserver(l => l.getEntries().forEach(e => window.__long.push([document.body?.dataset.screen, Math.round(e.duration)]))).observe({ type: 'longtask', buffered: true }); });
await tv.goto(`http://127.0.0.1:${port}/tv`); await sleep(500); const cdp = await cx.newCDPSession(tv); await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
await tv.keyboard.press('Enter'); while (!g.rooms.size) await sleep(50); const room = [...g.rooms.values()][0];
const phones = await Promise.all(Array.from({ length: 8 }, (_, i) => new Promise(r => { const w = new WebSocket(`ws://127.0.0.1:${port}/ws`); w.on('open', () => { w.send(JSON.stringify({ t: 'join', room: room.code, name: 'Player' + i })); r(w); }); })));
room.setSettings({ theme: 'shuffle' }); await sleep(1500); const until = async p => { while (room.phase !== p) await sleep(20); };
const pss = () => { let kb = 0; for (const p of execSync('pgrep -f "type=renderer" || true').toString().split('\n').filter(Boolean)) try { if (fs.readFileSync(`/proc/${p}/cmdline`, 'utf8').includes('type=renderer')) { const s = fs.readFileSync(`/proc/${p}/smaps_rollup`, 'utf8'); if (+/VmPeak|Pss:\s+(\d+)/.exec(s)[1] > kb) kb = +/Pss:\s+(\d+)/.exec(s)[1]; } } catch {} return kb / 1024 | 0; };
const out = [];
for (let n = 1; n <= GAMES; n++) { room.control({ t: n === 1 ? 'start' : 'again' });
  for (let r = 1; r <= 7; r++) { while (room.round !== r || room.phase !== 'intro') await sleep(20); await sleep(2600); room.phaseAt = 0; room.control({ t: 'next' }); await until('answer'); await sleep(700);
    const c0 = await tv.evaluate(() => { window.__long.length = 0; return window.__c; }), L = room.prompt.index.list; phones.forEach((w, i) => w.send(JSON.stringify({ t: 'answer', text: L[(i * 37 + r * 11) % L.length].text })));
    await until('reveal'); await sleep(3500); const m = await tv.evaluate(() => ({ c: window.__c, long: window.__long.slice() })); out.push({ game: n, round: r, canvasesAtReveal: m.c - c0, longestFreezeMs: Math.max(0, ...m.long.map(x => x[1])), rendererMB: pss() }); room.phaseAt = 0; room.control({ t: 'next' }); }
  await until('final'); await sleep(1200); }
console.table(out); await br.close(); for (const p of phones) p.close(); await g.stop(); process.exit(0);
