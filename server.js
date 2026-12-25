// SINKHOLE server: static files plus one WebSocket endpoint. Rooms live in memory.
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto'; import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws'; import qrcode from 'qrcode-generator';
import { loadBank } from './lib/bank.js'; import { Room } from './lib/room.js';

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), 'public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json', '.png': 'image/png' };
const LETTERS = 'BCDFGHJKLMNPQRSTVWXZ', MAX_ROOMS = 300, IDLE = 30 * 60e3;

export function createGameServer({ bank = loadBank(), log = console.log } = {}) {
  const rooms = new Map();
  const send = (ws, m) => { if (ws.readyState === 1) ws.send(JSON.stringify(m)); };

  const server = http.createServer((req, res) => {
    let url; try { url = new URL(req.url, 'http://x'); } catch { res.writeHead(400).end(); return; }
    const end = (code, type, body, extra) => { res.writeHead(code, { 'content-type': type, 'x-content-type-options': 'nosniff', 'referrer-policy': 'same-origin', ...extra }); res.end(req.method === 'HEAD' ? undefined : body); };
    if (req.method !== 'GET' && req.method !== 'HEAD') return end(405, 'text/plain', 'Method not allowed');
    if (url.pathname === '/healthz') return end(200, 'text/plain', 'ok', { 'cache-control': 'no-store' });
    if (url.pathname === '/qr.svg') {
      const code = (url.searchParams.get('r') || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
      const proto = String(req.headers['x-forwarded-proto'] || 'http').split(',')[0].trim() === 'https' ? 'https' : 'http', host = String(req.headers.host || '').replace(/[^\w.:[\]-]/g, '').slice(0, 255);
      const q = qrcode(0, 'M'); q.addData(`${proto}://${host}/?r=${code}`); q.make();
      return end(200, TYPES['.svg'], q.createSvgTag({ cellSize: 8, margin: 16, scalable: true }), { 'cache-control': 'no-store' });
    }
    let name; try { name = decodeURIComponent(url.pathname); } catch { return end(400, 'text/plain', 'Bad request'); }
    name = name === '/' ? '/index.html' : /^\/tv\/?$/.test(name) ? '/tv.html' : name;
    const file = path.join(PUBLIC, path.normalize(name));
    if (!file.startsWith(PUBLIC + path.sep) || name.includes('\0')) return end(404, 'text/plain', 'Not found');
    fs.readFile(file, (e, body) => {
      if (e) return end(404, 'text/plain', 'Not found');
      const etag = '"' + crypto.createHash('sha1').update(body).digest('base64url') + '"', cache = { etag, 'cache-control': file.endsWith('.woff2') ? 'public, max-age=604800' : 'no-cache' };
      if (req.headers['if-none-match'] === etag) { res.writeHead(304, cache).end(); return; }
      end(200, TYPES[path.extname(file)] || 'application/octet-stream', body, cache);
    });
  });

  const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 64 * 1024 });
  wss.on('connection', ws => {
    let room = null, tokens = 40, last = Date.now(); ws.alive = true;
    const fail = (code, msg) => send(ws, { t: 'error', code, msg });
    ws.on('pong', () => { ws.alive = true; }); ws.on('error', () => {});
    ws.on('close', () => { room?.drop(ws); room = null; });
    ws.on('message', raw => {
      ws.alive = true; const now = Date.now(); tokens = Math.min(40, tokens + (now - last) / 50); last = now; if (tokens < 1) return; tokens--;
      let m; try { m = JSON.parse(raw); } catch { return; } if (!m || typeof m !== 'object') return;
      try {
        const enter = r => { if (room && room !== r) { room.drop(ws); if (!room.tv && !room.players.length) { room.close(); rooms.delete(room.code); } } room = r; r.touched = Date.now(); };
        const find = () => rooms.get(String(m.room || '').toUpperCase().trim());
        switch (m.t) {
          case 'ping': return send(ws, { t: 'pong' });
          case 'create': {
            if (rooms.size >= MAX_ROOMS) return fail('busy', 'Too many rooms are open right now. Try again soon.');
            let code; do code = Array.from({ length: 4 }, () => LETTERS[crypto.randomInt(LETTERS.length)]).join(''); while (rooms.has(code));
            const r = new Room({ code, bank, send, seen: m.seen, log }); rooms.set(code, r); enter(r);
            send(ws, { t: 'created', room: code, tvToken: r.tvToken }); return r.attachTv(ws);
          }
          case 'tv': { const r = find(); if (!r || r.tvToken !== m.tvToken) return fail('badtv', 'That room has closed.'); enter(r); return r.attachTv(ws); }
          case 'join': {
            const r = find(); if (!r) return fail('noroom', 'No room has that code. Check the TV.');
            const got = r.join(ws, m.name, typeof m.token === 'string' ? m.token : null); if (got.error) return fail(...got.error);
            r.learn(m.seen);
            enter(r); return send(ws, { t: 'joined', room: r.code, id: got.player.id, token: got.player.token });
          }
          default: { const e = room?.handle(ws, m); if (Array.isArray(e)) fail(...e); }
        }
      } catch (e) { log('message failed', m.t, e.stack); }
    });
  });
  const beat = setInterval(() => {
    for (const ws of wss.clients) { if (!ws.alive) { ws.terminate(); continue; } ws.alive = false; ws.ping(); }
    for (const [code, r] of rooms) { if (r.tv || r.players.some(p => p.conn)) { r.touched = Math.max(r.touched, Date.now() - IDLE / 2); continue; } if (Date.now() - r.touched > IDLE) { r.close(); rooms.delete(code); } }
  }, 15000);
  server.on('close', () => { clearInterval(beat); for (const r of rooms.values()) r.close(); });
  return { server, rooms, bank, wss, stop: () => new Promise(done => { for (const c of wss.clients) c.terminate(); wss.close(); server.close(done); }) };
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT) || 3000, { server, bank } = createGameServer();
  server.listen(port, '0.0.0.0', () => console.log(`SINKHOLE is open: ${bank.prompts.length} prompts. TV: http://localhost:${port}/tv  Phones: http://localhost:${port}/`));
}
