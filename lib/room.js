// One party. Knows the rules and nothing about sockets: callers pass a `send(connection, message)` function.
import crypto from 'node:crypto';
import { match, TIERS } from './match.js';
import { THEME_IDS } from '../public/themes.js';

export const MAX_PLAYERS = 12;
const INTRO = 4500, VOTE = 15000, GRACE = 350, LAST_LOCK_PAUSE = 700, VOTE_POINTS = 30;
const OPTIONS = { clash: ['fastest', 'half', 'zero', 'none'], rounds: [5, 7, 10], seconds: [20, 25, 35, 45], votes: [true, false], order: ['low', 'high', 'random'], theme: [...THEME_IDS, 'shuffle'] };
// How long a dropped phone keeps: the host role, a lobby seat, its seat when a new game starts, and a say in whether the phase ends early.
const HOST_GRACE = 15000, LOBBY_GRACE = 45000, SEAT_GRACE = 5 * 60e3, BLIP = 3000;
const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const token = () => crypto.randomBytes(18).toString('base64url');
export const cleanName = s => [...String(s ?? '').normalize('NFC').replace(/\s+/g, ' ').replace(/[\p{C}\u115f\u1160\u2800\u3164\uffa0]/gu, '').replace(/ +/g, ' ').trim()].slice(0, 12).join('').trim();
const cleanText = s => [...String(s ?? '').replace(/[\p{C}\p{Zl}\p{Zp}]/gu, ' ').replace(/\s+/g, ' ').trim()].slice(0, 60).join('');

export class Room {
  constructor({ code, bank, send, seen = [], log = () => {} }) {
    Object.assign(this, { code, bank, send, log });
    this.tvToken = token(); this.tv = null;
    this.players = []; this.nextId = 1; this.gameNo = 0;
    this.settings = { clash: 'fastest', rounds: 7, seconds: 25, cats: bank.categories.map(c => c.id), votes: true, order: 'low', theme: 'cave' };
    this.theme = 'cave'; this.themeBag = [];
    this.seen = new Map((Array.isArray(seen) ? seen : []).slice(-1000).filter(x => typeof x === 'string').map((id, i) => [id, i]));
    this.touched = Date.now(); this.dirty = false;
    this.phase = 'lobby'; this.resetGame();
  }
  resetGame() {
    clearTimeout(this.timer); this.timer = null;
    Object.assign(this, { round: 0, queue: [], prompt: null, results: null, examples: null, perfect: null, challenges: [], lastVote: null,
      final: null, paused: false, autoPaused: false, duration: null, endsAt: null, left: null, history: [] });
    for (const p of this.players) Object.assign(p, { score: 0, active: true, lock: null, rejected: null, pending: null, challenged: false });
  }

  // ---- connections ----
  attachTv(conn) { if (this.tv && this.tv !== conn) { const old = this.tv; this.tv = null; this.send(old, { t: 'error', code: 'badtv', msg: 'This room is open on another TV screen.' }); }
    this.tv = conn; this.autoResume(); this.push(); }
  // Phones remember what their owner has played, so a new TV or a new room doesn't start the questions over.
  learn(ids) { if (this.phase === 'lobby' && Array.isArray(ids)) for (const [i, id] of ids.slice(-1000).entries()) if (typeof id === 'string' && this.bank.ids.has(id) && !this.seen.has(id)) this.seen.set(id, i); }
  join(conn, rawName, tok) {
    const mine = this.players.find(p => p.conn === conn); // one phone, one seat: joining twice must not leave a ghost
    let p = tok && this.players.find(p => p.token === tok);
    const name = cleanName(rawName);
    if (!p) {
      if (!name) return { error: ['badname', 'Enter a name first.'] };
      const same = this.players.find(q => q !== mine && q.name.toLowerCase() === name.toLowerCase());
      if (same && (same.conn || mine)) return { error: ['badname', 'Someone here already has that name.'] };
      if (mine) mine.name = name;
      p = mine || same; // same name, phone gone: let them take their seat back
    } else if (mine && mine !== p) this.remove(mine.id);
    if (p) { if (p.conn && p.conn !== conn) { const old = p.conn; p.conn = null; this.send(old, { t: 'error', code: 'kicked', msg: 'You opened the game somewhere else.' }); } }
    else {
      if (this.players.length >= MAX_PLAYERS) return { error: ['full', 'This room is full.'] };
      const used = new Set(this.players.map(p => p.color)); let color = 0; while (used.has(color)) color++;
      const between = this.phase === 'lobby' || this.phase === 'final';
      p = { id: 'p' + this.nextId++, name, color, token: token(), score: 0, active: between, lock: null, rejected: null, pending: null, challenged: false };
      this.players.push(p);
    }
    p.conn = conn; p.goneAt = null; clearTimeout(p.goneTimer);
    if (this.ending && this.owes(p)) this.unend();
    const h = this.host(); if (!h || (!h.conn && (!h.goneAt || Date.now() - h.goneAt > HOST_GRACE))) this.hostId = p.id;
    this.autoResume(); this.push();
    return { player: p };
  }
  host() { return this.players.find(p => p.id === this.hostId); }
  drop(conn) {
    if (this.tv === conn) { this.tv = null; this.autoPause(); this.push(); }
    const p = this.players.find(p => p.conn === conn); if (!p) return;
    p.conn = null; p.goneAt = Date.now();
    p.goneTimer = setTimeout(() => {
      this.passHost(); this.expire(p, LOBBY_GRACE - HOST_GRACE); this.push();
    }, HOST_GRACE); p.goneTimer.unref?.();
    if (!this.players.some(p => p.conn)) this.autoPause(); else this.maybeEnd();
    this.push();
  }
  expire(p, ms) { clearTimeout(p.goneTimer); p.goneTimer = setTimeout(() => { if (!p.conn && this.phase === 'lobby') this.remove(p.id); }, ms); p.goneTimer.unref?.(); }
  passHost() { if (!this.host()?.conn) { const n = this.players.find(p => p.conn); if (n) this.hostId = n.id; } }
  remove(id, why) {
    const i = this.players.findIndex(p => p.id === id); if (i < 0) return;
    const [p] = this.players.splice(i, 1); clearTimeout(p.goneTimer);
    if (p.conn && why) this.send(p.conn, { t: 'error', code: 'kicked', msg: why });
    this.challenges = this.challenges.filter(c => c.playerId !== id);
    for (const c of this.challenges) delete c.votes[id];
    this.results = this.results?.filter(r => r.id !== id) ?? null;
    if (this.final) { const left = this.final.standings.filter(s => s.id !== id); this.final.standings = left.map(s => ({ ...s, place: left.filter(q => q.score > s.score).length + 1 })); this.final.awards = this.final.awards.filter(a => a.id !== id); if (this.final.best?.id === id) this.final.best = null; }
    if (this.hostId === id) { this.hostId = null; this.passHost(); if (!this.hostId && this.players[0]) this.hostId = this.players[0].id; }
    if (!this.players.length && this.phase !== 'lobby') { this.phase = 'lobby'; this.resetGame(); }
    if (this.players.some(p => p.conn)) this.maybeEnd(); else this.autoPause();
    this.push();
  }

  // ---- clock ----
  setPhase(phase, ms) {
    clearTimeout(this.timer); this.phase = phase; this.phaseAt = Date.now(); this.ending = false; this.duration = ms ?? null; this.left = null;
    if (ms == null) { this.endsAt = null; this.paused = this.autoPaused = false; }
    else if (this.paused) { this.left = ms; this.endsAt = null; }
    else this.run(ms);
    if (ms != null && (!this.tv || !this.players.some(p => p.conn))) this.autoPause();
    this.maybeEnd();
    this.push();
  }
  run(ms) { this.endsAt = Date.now() + ms; clearTimeout(this.timer); this.timer = setTimeout(() => this.advance(), ms + (this.phase === 'answer' ? GRACE : 0)); }
  remaining() { return this.duration == null ? null : this.paused ? this.left : Math.max(0, this.endsAt - Date.now()); }
  pause() { if (this.paused || this.duration == null) return; this.left = this.remaining(); this.paused = true; clearTimeout(this.timer); this.push(); }
  resume() { if (!this.paused) return; this.paused = this.autoPaused = false; const ms = this.left; this.left = null; this.run(ms); this.maybeEnd(); this.push(); }
  autoPause() { if (!this.paused && this.duration != null) { this.pause(); this.autoPaused = true; } }
  autoResume() { if (this.autoPaused && this.tv && this.players.some(p => p.conn)) this.resume(); }
  advance() {
    switch (this.phase) {
      case 'intro': return this.setPhase('answer', this.settings.seconds * 1000);
      case 'answer': return this.reveal();
      case 'reveal': return this.challenges.length ? this.setPhase('vote', VOTE) : this.nextRound();
      case 'vote': this.countVotes(); return this.nextRound();
    }
  }
  // Does this phase still need something from this player?
  owes(p) {
    if (this.phase === 'answer') return p.active && !p.lock;
    return this.phase === 'vote' && p.active && this.challenges.some(c => c.playerId !== p.id && !(p.id in c.votes));
  }
  // End a phase early once nobody is left to wait for. A phone that dropped a moment ago gets a little time to come back.
  maybeEnd() {
    if (this.paused || this.ending || (this.phase !== 'answer' && this.phase !== 'vote')) return;
    if (this.players.some(p => p.conn && this.owes(p))) return;
    if (this.phase === 'answer' && !this.players.some(p => p.conn && p.active)) return;
    const blips = this.players.filter(p => !p.conn && this.owes(p)).map(p => BLIP - (Date.now() - p.goneAt));
    const left = this.remaining(), ms = Math.min(left, Math.max(LAST_LOCK_PAUSE - (this.phase === 'answer' ? GRACE : 0), ...blips));
    this.ending = true; this.cut = left - ms; this.run(ms);
  }
  // Somebody we were about to leave behind is back: give the phase its time again.
  unend() { this.ending = false; if (this.paused) this.left += this.cut; else this.run(this.remaining() + this.cut); }

  // ---- game ----
  start() {
    if (!this.players.some(p => p.conn)) return ['toofew', 'Somebody needs to join on a phone first.'];
    // Sleeping phones keep their seat; only people who are long gone lose it.
    for (const p of this.players.filter(p => !p.conn && Date.now() - p.goneAt > SEAT_GRACE)) this.remove(p.id);
    this.resetGame(); this.gameNo++; this.queue = this.pickPrompts(); this.nextRound();
  }
  pickPrompts() {
    // Nothing repeats until every prompt in the chosen topics has been played; after that, the longest unseen come back first.
    const all = shuffle(this.bank.prompts.filter(p => this.settings.cats.includes(p.category))), fresh = all.filter(p => !this.seen.has(p.id));
    const old = all.filter(p => this.seen.has(p.id)).sort((a, b) => this.seen.get(a.id) - this.seen.get(b.id)), want = Math.min(this.settings.rounds, all.length), out = [];
    // Topics with the most prompts left go first, so small topics last as long as big ones and a game still feels mixed.
    while (out.length < want && fresh.length) {
      const left = {}, used = {}; for (const p of fresh) left[p.category] = (left[p.category] || 0) + 1; for (const p of out) used[p.category] = (used[p.category] || 0) + 1;
      const cat = Object.keys(left).map(c => [c, (left[c] / (1 + 2 * (used[c] || 0))) * (.6 + Math.random() * .8)]).sort((a, b) => b[1] - a[1])[0][0];
      out.push(fresh.splice(fresh.findIndex(p => p.category === cat), 1)[0]);
    }
    return shuffle(out.concat(old.slice(0, want - out.length)));
  }
  // Shuffle deals every theme once before any comes back, and never the same one twice running.
  nextTheme() {
    if (this.settings.theme !== 'shuffle') return this.settings.theme;
    if (!this.themeBag.length) { this.themeBag = shuffle([...THEME_IDS]); if (this.themeBag.at(-1) === this.theme) this.themeBag.unshift(this.themeBag.pop()); }
    return this.themeBag.pop();
  }
  nextRound() {
    if (this.round >= this.queue.length) return this.finish();
    this.theme = this.nextTheme();
    const vote = this.phase === 'vote' ? this.lastVote : null;
    this.prompt = this.queue[this.round++]; this.seen.delete(this.prompt.id); this.seen.set(this.prompt.id, 1e9 + this.gameNo * 100 + this.round);
    Object.assign(this, { results: null, examples: null, perfect: null, challenges: [], lastVote: vote });
    for (const p of this.players) Object.assign(p, { active: true, lock: null, rejected: null, pending: null, challenged: false });
    this.setPhase('intro', INTRO);
  }
  lock(p, answer) { p.lock = { answer, ms: Math.max(0, this.settings.seconds * 1000 - this.remaining()), order: (this.lockNo = (this.lockNo || 0) + 1) }; p.pending = null; p.rejected = null; }
  answer(p, raw) {
    const text = cleanText(raw), reply = (status, extra) => this.send(p.conn, { t: 'result', status, text, ...extra });
    if (this.phase !== 'answer' || this.paused || !p.active || !text) return;
    if (p.lock) return reply('locked', { text: p.lock.answer.text });
    const m = match(this.prompt.index, text, this.bank.known);
    if (m.status === 'locked') { this.lock(p, m.answer); reply('locked', { text: m.answer.text }); this.maybeEnd(); return this.push(); }
    if (m.status === 'confirm') { p.pending = m.answer; return reply('confirm', { suggestion: m.answer.text }); }
    p.pending = null; p.rejected = text; reply('reject'); this.push();
  }
  reveal() {
    // A correction left unconfirmed at the buzzer still counts.
    for (const p of this.players) if (p.active && !p.lock && p.pending) this.lock(p, p.pending);
    const inRound = this.players.filter(p => p.active), by = new Map();
    for (const p of inRound.filter(p => p.lock).sort((a, b) => a.lock.order - b.lock.order)) { const k = p.lock.answer.id; by.has(k) ? by.get(k).push(p) : by.set(k, [p]); }
    this.results = inRound.map(p => {
      if (!p.lock) return { id: p.id, answer: null, tier: 0, points: 0, status: 'none', ms: null, taker: null, order: 0 };
      const { answer, ms, order } = p.lock, group = by.get(answer.id), first = group[0] === p; let points = answer.tier, status = 'ok', taker = null;
      if (group.length > 1 && this.settings.clash !== 'none') {
        if (this.settings.clash === 'half') { points = Math.round(points / 2); status = 'clash'; }
        else if (this.settings.clash === 'zero') { points = 0; status = 'clash'; }
        else if (!first) { points = 0; status = 'clash'; taker = group[0].id; }
      }
      return { id: p.id, answer: answer.text, tier: answer.tier, points, status, ms, taker, order, answerId: answer.id, beat: first && group.length > 1 };
    });
    // Players with the same answer stay together, fastest first. The setting decides which answers come up when.
    const rank = new Map(shuffle([...new Set(this.results.map(r => r.answerId ?? r.id))]).map((k, i) => [k, i])), way = { low: 1, high: -1, random: 0 }[this.settings.order];
    this.results.sort((a, b) => way * (a.tier - b.tier) || rank.get(a.answerId ?? a.id) - rank.get(b.answerId ?? b.id) || a.order - b.order);
    for (const r of this.results) { this.players.find(p => p.id === r.id).score += r.points; this.history.push({ ...r, prompt: this.prompt.text }); }
    const given = new Set(by.keys()), left = shuffle(this.prompt.index.list.filter(a => !given.has(a.id)));
    this.examples = [15, 30, 60, 85, 100].map(t => left.find(a => a.tier === t)).filter(Boolean).map(a => ({ text: a.text, tier: a.tier }));
    const top = this.prompt.index.list.find(a => a.tier === 100); this.perfect = top ? { text: top.text, tier: 100 } : null;
    this.lastVote = null;
    this.setPhase('reveal', Math.min(24000, 5000 + 1600 * this.results.length));
  }
  voters(c) { return this.players.filter(p => p.conn && p.active && p.id !== c.playerId); }
  canChallenge(p) { return this.phase === 'reveal' && this.settings.votes && p.active && !p.lock && !!p.rejected && !p.challenged && this.players.some(q => q !== p && q.conn && q.active); }
  challenge(p) { if (!this.canChallenge(p)) return; p.challenged = true; this.challenges.push({ id: 'c' + p.id, playerId: p.id, text: p.rejected, votes: {}, result: null }); this.push(); }
  vote(p, id, ok) { const c = this.challenges.find(c => c.id === id); if (this.phase !== 'vote' || this.paused || !c || typeof ok !== 'boolean' || !this.voters(c).includes(p)) return; c.votes[p.id] = ok; this.maybeEnd(); this.push(); }
  countVotes() {
    this.lastVote = this.challenges.map(c => {
      const v = Object.values(c.votes), yes = v.filter(Boolean).length; c.result = yes > v.length - yes;
      const p = this.players.find(p => p.id === c.playerId); if (c.result && p) { p.score += VOTE_POINTS; this.history.push({ id: p.id, answer: c.text, tier: VOTE_POINTS, points: VOTE_POINTS, status: 'vote', prompt: this.prompt.text }); }
      this.log(`vote ${c.result ? 'accepted' : 'refused'}: "${c.text}" for "${this.prompt.text}"`);
      return { playerId: c.playerId, text: c.text, result: c.result, points: c.result ? VOTE_POINTS : 0 };
    });
  }
  finish() {
    const vote = this.phase === 'vote' ? this.lastVote : null;
    const ranked = [...this.players].sort((a, b) => b.score - a.score);
    const standings = ranked.map(p => ({ id: p.id, score: p.score, place: ranked.filter(q => q.score > p.score).length + 1 }));
    const real = this.history.filter(h => h.status !== 'none' && this.players.some(p => p.id === h.id));
    const best = real.filter(h => h.points > 0).sort((a, b) => b.points - a.points || b.tier - a.tier || (a.ms ?? 1e9) - (b.ms ?? 1e9))[0];
    this.final = { standings, awards: this.awards(), best: best ? { id: best.id, answer: best.answer, tier: best.tier, prompt: best.prompt } : null };
    Object.assign(this, { prompt: null, results: null, examples: null, perfect: null, challenges: [], lastVote: vote });
    this.setPhase('final');
  }
  awards() {
    if (this.players.length < 2) return [];
    const count = f => this.players.map(p => ({ id: p.id, n: this.history.filter(h => h.id === p.id && f(h)).length })).sort((a, b) => b.n - a.n);
    const times = this.players.map(p => { const t = this.history.filter(h => h.id === p.id && h.ms != null).map(h => h.ms); return { id: p.id, n: t.length >= 3 ? t.reduce((a, b) => a + b, 0) / t.length : Infinity }; }).sort((a, b) => a.n - b.n);
    const s = n => (n === 1 ? '' : 's');
    const options = [
      ['Claim Jumper', count(h => h.beat), 2, n => `Beat someone to the same answer ${n} time${s(n)}`],
      ['Always Second', count(h => h.status === 'clash' && h.taker), 1, n => `Lost ${n} answer${s(n)} to a faster thumb`],
      ['Nearly Original', count(h => h.tier === 15), 2, n => `Gave ${n} answers that only felt clever`],
      ['Quick Pick', times, 0, n => `Locked in after ${(n / 1000).toFixed(1)} seconds on average`],
      ['Deep Thinker', count(h => h.tier >= 85), 1, n => `Found ${n} answer${s(n)} worth 85 or more`],
      ['Surface Dweller', count(h => h.tier === 10), 2, n => `Said the obvious thing ${n} times`],
      ['Strong Silent Type', count(h => h.status === 'none'), 2, n => `Came up empty ${n} times`],
    ];
    const taken = new Set(), out = [];
    for (const [title, rows, min, detail] of options) {
      const top = rows[0]; if (!top || !Number.isFinite(top.n) || top.n < min || taken.has(top.id) || rows[1]?.n === top.n) continue;
      taken.add(top.id); out.push({ id: top.id, title, detail: detail(top.n) }); if (out.length === 4) break;
    }
    return out;
  }
  setSettings(patch) {
    if (this.phase !== 'lobby' || !patch || typeof patch !== 'object') return;
    for (const k of Object.keys(OPTIONS)) if (Object.hasOwn(patch, k) && OPTIONS[k].includes(patch[k])) this.settings[k] = patch[k];
    if (this.settings.theme !== 'shuffle') this.theme = this.settings.theme;
    if (Array.isArray(patch.cats)) { const cats = this.bank.categories.map(c => c.id).filter(c => patch.cats.includes(c)); if (cats.length) this.settings.cats = cats; }
    this.push();
  }

  // ---- messages ----
  control(m) {
    switch (m.t) {
      case 'settings': return this.setSettings(m.patch);
      case 'start': return this.phase === 'lobby' ? this.start() : undefined;
      case 'again': return this.phase === 'final' ? this.start() : undefined;
      case 'lobby': if (this.phase !== 'lobby') { this.phase = 'lobby'; this.resetGame(); this.phaseAt = Date.now();
        for (const p of this.players) if (!p.conn && Date.now() - p.goneAt > HOST_GRACE) this.expire(p, LOBBY_GRACE);
        this.push(); } return;
      case 'pause': return this.paused ? this.resume() : this.pause();
      case 'next': // ignore double taps from the TV and a phone at once
        if (this.duration == null || Date.now() - this.phaseAt < 500) return;
        if (this.paused) { this.paused = this.autoPaused = false; this.endsAt = Date.now() + (this.left ?? 0); this.left = null; }
        clearTimeout(this.timer); return this.advance();
      case 'report': return this.log(`TV page came back after stopping in "${String(m.was).slice(0, 12)}"; graphics level ${Number(m.gfx) || 0}`);
      case 'kick': return this.remove(m.id, 'The host removed you from the room.');
    }
  }
  handle(conn, m) {
    this.touched = Date.now();
    const isTv = conn === this.tv, p = isTv ? null : this.players.find(p => p.conn === conn);
    if (!isTv && !p) return;
    if (p) switch (m.t) {
      case 'answer': return this.answer(p, m.text);
      case 'challenge': return this.challenge(p);
      case 'vote': return this.vote(p, m.id, m.ok);
      case 'leave': { p.conn = null; return this.remove(p.id); }
    }
    if (!isTv && p.id !== this.hostId) return ['notallowed', 'Only the host can do that.'];
    return this.control(m);
  }

  // ---- snapshots ----
  push() { if (this.dirty) return; this.dirty = true; queueMicrotask(() => { this.dirty = false; this.flush(); }); }
  flush() {
    const base = this.snapshot();
    if (this.tv) this.send(this.tv, { t: 'state', state: base });
    for (const p of this.players) if (p.conn) this.send(p.conn, { t: 'state', state: { ...base, you: this.you(p) } });
  }
  you(p) {
    return { id: p.id, isHost: p.id === this.hostId, locked: p.lock ? { text: p.lock.answer.text, ms: p.lock.ms } : null, rejected: p.rejected, active: p.active,
      canChallenge: this.canChallenge(p), challenged: p.challenged, votes: Object.fromEntries(this.challenges.filter(c => p.id in c.votes).map(c => [c.id, c.votes[p.id]])) };
  }
  snapshot() {
    const showing = this.phase === 'reveal' || this.phase === 'vote', q = this.prompt;
    return {
      room: this.code, phase: this.phase, paused: this.paused, remainingMs: this.remaining(), durationMs: this.duration, round: this.round, rounds: this.queue.length || this.settings.rounds, gameNo: this.gameNo,
      theme: this.theme, settings: this.settings, categories: this.bank.categories,
      prompt: q && { id: q.id, text: q.text, note: q.note, category: q.category, categoryName: this.bank.categories.find(c => c.id === q.category)?.name ?? '' },
      players: this.players.map(p => ({ id: p.id, name: p.name, color: p.color, connected: !!p.conn, isHost: p.id === this.hostId, score: p.score, locked: !!p.lock, active: p.active })),
      reveal: showing ? { results: this.results.map(({ id, answer, tier, points, status, ms, taker }) => ({ id, answer, tier, points, status, ms, taker })), examples: this.examples, perfect: this.perfect } : null,
      challenges: this.phase === 'vote' ? this.challenges.map(c => { const v = Object.values(c.votes); return { id: c.id, playerId: c.playerId, text: c.text, yes: v.filter(Boolean).length, no: v.filter(x => !x).length, result: c.result }; }) : [],
      lastVote: this.lastVote, final: this.final,
    };
  }
  close() { clearTimeout(this.timer); for (const p of this.players) clearTimeout(p.goneTimer); }
}
