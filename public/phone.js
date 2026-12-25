// The phone: join, answer, vote, and (for the host) run the game.
// Everything is drawn from the latest snapshot; nodes are updated in place so typing and focus survive.
import { connect, store, COLORS, CLASH, ORDER } from '/net.js';
import { THEME_IDS, THEME_LABEL, tierName, wear } from '/themes.js';

const $ = id => document.getElementById(id);
const app = $('app'), form = $('answerForm'), input = $('answer');
const ROOMS = 'sinkhole.rooms', NAME = 'sinkhole.name', DAY = 864e5;
const CLASH_WHY = {
  fastest: 'First to lock it in scores. Everyone else gets nothing.',
  half: 'Everyone who said it gets half the points.',
  zero: 'Nobody who said it scores.',
  none: 'Everyone keeps full points.',
};
const REPLY_WAIT = 4000;
const IOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (/Mac/.test(navigator.platform) && navigator.maxTouchPoints > 1);

let session = null;      // {room, name, token} once the player asks to be in a room
let awaiting = false;    // a join was sent and not answered yet
let S = null;            // latest snapshot
let roundKey = '';       // room:game:round, changes exactly when the input should be cleared
let online = false, everOnline = false, offlineTimer = 0, joinTimer = 0;
let pending = null;      // {text, timer} answer waiting for a reply
let msg = { kind: '', text: '' };
let guess = {};          // settings changed here but not echoed back yet: {key: {value, until}}
let myVotes = {};        // the same, for votes
let best = null;         // my best answer this game, kept for the final screen
let shownResult = '';    // round whose result has already buzzed
let menuFocus = null, confirmAction = null, lock = null, askedLock = false;

/* ---------- small helpers ---------- */
const txt = (n, s) => { s = String(s ?? ''); if (n.textContent !== s) n.textContent = s; };
const show = (n, on) => { if (n.hidden === !!on) n.hidden = !on; };
const attr = (n, k, v) => { v = String(v); if (n.getAttribute(k) !== v) n.setAttribute(k, v); };
const css = (n, k, v) => { if (n.style.getPropertyValue(k) !== v) n.style.setProperty(k, v); };
const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
const button = (cls, text) => { const b = el('button', cls, text); b.type = 'button'; return b; };
const cut = (s, n = 28) => { const a = [...String(s ?? '')]; return a.length > n ? a.slice(0, n - 1).join('').trimEnd() + '…' : a.join(''); };
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
const metres = score => `${score * 10} m`;
const color = p => COLORS[(p?.color ?? 11) % COLORS.length];
const player = id => S?.players.find(p => p.id === id);
const nameOf = id => player(id)?.name ?? 'Someone';
const send = m => net.send(m);
// Keep one child per item, reusing nodes by key and only moving the ones out of place.
function list(parent, items, key, make, update) {
  const old = new Map([...parent.children].map(n => [n.dataset.key, n]));
  let at = parent.firstElementChild;
  for (const it of items) {
    const k = String(key(it)); let n = old.get(k);
    if (n) old.delete(k); else { n = make(it); n.dataset.key = k; }
    update?.(n, it);
    if (n === at) at = at.nextElementSibling; else parent.insertBefore(n, at);
  }
  for (const n of old.values()) n.remove();
}

/* ---------- saved rooms ---------- */
function rooms() {
  const all = store.get(ROOMS) || {}, out = {};
  for (const [k, v] of Object.entries(all)) if (v && typeof v.token === 'string' && Date.now() - v.ts < DAY) out[k] = v;
  return out;
}
const saveRoom = (room, patch) => { const r = rooms(); r[room] = { ...r[room], ...patch, ts: Date.now() }; store.set(ROOMS, r); };
const forgetRoom = room => { const r = rooms(); delete r[room]; store.set(ROOMS, Object.keys(r).length ? r : null); };
// A phone that was removed shouldn’t walk straight back in when the page reloads. Per tab, so another tab is unaffected.
const out = { get() { try { return sessionStorage.getItem('sinkhole.out'); } catch { return null; } },
  set(v) { try { v ? sessionStorage.setItem('sinkhole.out', v) : sessionStorage.removeItem('sinkhole.out'); } catch {} } };
const cleanCode = s => String(s || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);

/* ---------- clock ---------- */
// Wall clock rather than performance.now(), which can stop while a phone sleeps.
const left = () => S?.durationMs == null ? null : S.paused ? S.remainingMs : Math.max(0, S.until - Date.now());
function resultIsOut() {
  if (S.phase === 'vote') return true;
  if (S.phase !== 'reveal') return false;
  // Same pacing as buildReveal in tv.js; .92 of a step is where the slowest lamp has landed and any clash has been called.
  const res = S.reveal?.results ?? [], i = res.findIndex(r => r.id === S.you.id);
  const step = Math.min(1600, Math.max(500, (S.durationMs - 5100) / Math.max(1, res.length)));
  return i >= 0 && S.durationMs - left() >= 900 + (i + .92) * step;
}

/* ---------- connection ---------- */
const net = connect({
  hello() {
    if (!session) return null;
    awaiting = true;
    return { t: 'join', room: session.room, name: session.name, seen: played(), ...(session.token ? { token: session.token } : {}) };
  },
  onStatus(up) {
    online = up;
    if (up) { clearTimeout(offlineTimer); offlineTimer = 0; everOnline = true; show($('net'), false); if (!session) render(); return; }
    // A blip shorter than this isn’t worth mentioning.
    offlineTimer ||= setTimeout(() => {
      txt($('net'), everOnline ? 'Reconnecting…' : 'Connecting…'); show($('net'), true);
      if (S?.phase === 'answer' && !S.you.locked && (pending || input.value)) setMsg('info', "Reconnecting. What you typed is safe.");
    }, 700);
    if (pending) { clearTimeout(pending.timer); pending.resend = true; }
    render();
  },
  onMessage(m) {
    if (m.t === 'joined') onJoined(m);
    else if (m.t === 'state' && session) onState(m.state);
    else if (m.t === 'result') onResult(m);
    else if (m.t === 'error') onError(m);
  },
});

function join(room, name) {
  const token = rooms()[room]?.token;
  session = { room, name, token };
  out.set(null); setJoinMsg('');
  if (online) { awaiting = true; send({ t: 'join', room, name, seen: played(), ...(token ? { token } : {}) }); }
  clearTimeout(joinTimer);
  joinTimer = setTimeout(() => { if (!S && session) { session.slow = true; render(); } }, 6000);
  render();
}
function onJoined(m) {
  awaiting = false; clearTimeout(joinTimer);
  if (!session) return void send({ t: 'leave' }); // they backed out while the reply was on its way
  session.room = m.room; session.token = m.token;
  saveRoom(m.room, { token: m.token });
  store.set(NAME, session.name);
  best = rooms()[m.room]?.best ?? null;
  try { history.replaceState(null, '', '/?r=' + m.room); } catch {}
  stayAwake();
}
function onState(s) {
  if (!s.you) return;
  const was = S;
  s.until = s.remainingMs == null ? null : Date.now() + s.remainingMs;
  S = s; if (S.prompt) played(S.prompt.id); if (document.documentElement.dataset.theme !== (S.theme || 'cave')) wear(S.theme);
  const key = `${s.room}:${s.gameNo}:${s.round}`;
  if (key !== roundKey) {
    roundKey = key; input.value = ''; stopPending(); setMsg();
    if (was) app.scrollTop = $('main').scrollTop = 0;
  }
  if (was?.phase !== s.phase) {
    myVotes = {};
    if (msg.kind !== 'info') setMsg();
    if (s.phase === 'reveal') stopPending();
    if (was) $('main').scrollTop = 0;
    if (s.phase === 'lobby' || s.phase === 'final') { stopPending(); txt($('footMsg'), ''); }
  }
  if (s.you.locked) { stopPending(); setMsg(); }
  for (const k of Object.keys(guess)) if (Date.now() > guess[k].until || same(guess[k].value, s.settings[k])) delete guess[k];
  noteBest();
  render();
  if (was?.phase !== s.phase && (s.phase === 'intro' || s.phase === 'answer')) readyToType();
  // The connection dropped after they pressed Lock in and before we heard back: finish the job.
  if (pending?.resend) { const t = pending.text; stopPending(); if (canType() && input.value.trim() === t) submitAnswer(); }
  else if (msg.kind === 'info' && online) setMsg();
}
function onError(m) {
  if (awaiting || ['noroom', 'kicked', 'full', 'badname'].includes(m.code)) {
    const room = session?.room;
    if (m.code === 'noroom' && room) forgetRoom(room);
    if (m.code === 'kicked') out.set(room);
    const lost = !!S;
    toJoin(room && m.code !== 'noroom' ? room : lost ? '' : room, {
      noroom: lost ? 'That room has closed.' : "There’s no room with that code. Check the TV and try again.",
      full: 'That room is full. It holds 12 players.',
      kicked: m.msg || 'The host removed you from the room.',
      badname: m.msg || 'That name is taken. Try another.',
      busy: m.msg || 'The server is busy. Try again in a minute.',
    }[m.code] || m.msg || "That didn’t work. Try again.", m.code);
    return;
  }
  const text = { toofew: 'Not enough players yet.', notallowed: 'Only the host can do that.' }[m.code] || '';
  const say = m.msg || text; if (!say) return;
  if (!$('menu').hidden) txt($('menuMsg'), say);
  else if (S && !$('foot').hidden) txt($('footMsg'), say);
  else setMsg('bad', say);
}
function toJoin(room, text, code) {
  session = null; S = null; awaiting = false; roundKey = ''; best = null; guess = {}; clearTimeout(joinTimer);
  stopPending(); setMsg(); input.value = ''; input.blur(); closeMenu(false); letSleep();
  if (room != null) $('code').value = room;
  setJoinMsg(text);
  if (code === 'noroom') try { history.replaceState(null, '', '/'); } catch {}
  render();
  if (code === 'badname') { $('name').focus(); $('name').select(); } else if (code === 'noroom' && !IOS) { $('code').focus(); $('code').select(); }
}
function setJoinMsg(t) { txt($('joinMsg'), t); }

/* ---------- answering ---------- */
const canType = () => !!S && S.you.active && !S.you.locked && (S.phase === 'intro' || S.phase === 'answer');
function setMsg(kind = '', text = '') { msg = { kind, text }; const n = $('answerMsg'); txt(n, text); if (n.dataset.kind !== kind) n.dataset.kind = kind; }
function stopPending() { if (pending) clearTimeout(pending.timer); pending = null; form.classList.remove('busy'); }
function submitAnswer() {
  if (!canType() || pending) return;
  const text = input.value.trim();
  if (S.paused) return setMsg('hold', 'Paused. Your answer is still here.');
  if (S.phase === 'intro') return setMsg('hold', text ? 'Hold that thought. Lock it in when the clock starts.' : 'Get ready. The clock starts in a moment.');
  if (!text) return setMsg('hold', 'Type an answer first.');
  pending = { text, resend: false, timer: 0 };
  if (!online || awaiting || !send({ t: 'answer', text })) { pending.resend = true; return setMsg('info', "Reconnecting. We’ll send it as soon as you’re back."); }
  pending.timer = setTimeout(() => { stopPending(); setMsg('bad', 'No reply yet. Try Lock in again.'); }, REPLY_WAIT);
  form.classList.add('busy');
  if (msg.kind !== 'info') setMsg();
}
function onResult(m) {
  if (!S || S.phase !== 'answer') return;
  const sent = pending?.text ?? m.text, untouched = input.value.trim() === sent || input.value.trim() === m.text;
  stopPending();
  if (m.status === 'locked') { S.you.locked ||= { text: m.text, ms: 0 }; const me = player(S.you.id); if (me) me.locked = true; setMsg(); return render(); }
  if (S.you.locked) return;
  if (m.status === 'confirm' && m.suggestion) {
    if (untouched) input.value = m.suggestion;
    setMsg('good', untouched ? `Spelling fixed. Lock in “${cut(m.suggestion)}”?` : `Did you mean “${cut(m.suggestion)}”?`);
  } else if (m.status === 'reject') {
    setMsg('bad', `“${cut(m.text ?? sent)}” isn’t on our list. Try another.`);
    if (untouched) { if (document.activeElement === input || !IOS) input.focus({ preventScroll: true }); input.setSelectionRange(0, input.value.length); }
    form.classList.remove('shake'); void form.offsetWidth; form.classList.add('shake');
    buzz(60);
  }
}
form.addEventListener('submit', e => { e.preventDefault(); submitAnswer(); });
form.addEventListener('animationend', () => form.classList.remove('shake'));
input.addEventListener('input', () => {
  if (pending?.resend) stopPending(); // they changed their mind while offline
  if (msg.kind === 'bad' || msg.kind === 'hold') setMsg();
});
// Pressing the button must not take focus from the input, or the keyboard would drop.
$('lockBtn').addEventListener('mousedown', e => e.preventDefault());
$('lockBtn').addEventListener('click', () => { if (document.activeElement !== input) input.focus({ preventScroll: true }); });
// Tapping anywhere on the prompt opens the keyboard.
$('play').addEventListener('mousedown', e => { if (canType() && !e.target.closest('button,input,a')) e.preventDefault(); });
$('play').addEventListener('click', e => {
  if (!canType() || e.target.closest('button,input,a')) return;
  if (document.activeElement === input && !keyboardUp()) input.blur(); // focused without a keyboard: only a fresh focus opens it
  input.focus({ preventScroll: true });
});
// iOS opens the keyboard only from a tap, so there we rely on the input having kept its focus, or on the next tap.
function readyToType() { if (canType() && !IOS && $('menu').hidden && document.activeElement !== input) input.focus({ preventScroll: true }); }

/* ---------- screen size, keyboard, wake lock, vibration ---------- */
const vv = window.visualViewport; let tallest = 0, lastWidth = 0;
function measure() {
  if (vv && vv.scale > 1.02) return; // pinch-zoomed: leave the layout alone
  const h = vv ? vv.height : innerHeight, w = innerWidth;
  if (w !== lastWidth) { lastWidth = w; tallest = 0; }
  tallest = Math.max(tallest, h);
  css(app, '--h', `${Math.round(h)}px`); css(app, '--y', `${Math.round(vv ? vv.offsetTop : 0)}px`);
  app.classList.toggle('short', h < 480); app.classList.toggle('tiny', h < 270); app.classList.toggle('tall', h >= 660);
  app.classList.toggle('wide', w >= 560 && w > h * 1.3 && h < 480);
}
const keyboardUp = () => !matchMedia('(pointer: coarse)').matches || (vv ? vv.height : innerHeight) < tallest * 0.8;
vv?.addEventListener('resize', measure); vv?.addEventListener('scroll', measure); addEventListener('resize', measure);
measure();

const buzz = p => { try { if (navigator.vibrate && navigator.userActivation?.hasBeenActive !== false) navigator.vibrate(p); } catch {} };
async function stayAwake() {
  if (!S && !session || document.hidden || lock || askedLock || !navigator.wakeLock) return;
  askedLock = true;
  try { const l = await navigator.wakeLock.request('screen'); if (!session) { l.release(); return; } lock = l; l.addEventListener('release', () => { lock = null; }); } catch {} finally { askedLock = false; }
}
function letSleep() { const l = lock; lock = null; try { l?.release(); } catch {} }
document.addEventListener('visibilitychange', () => { if (!document.hidden && session) stayAwake(); });
document.addEventListener('pointerup', () => { if (session && !lock) stayAwake(); });

/* ---------- drawing ---------- */
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const setting = k => guess[k] && Date.now() < guess[k].until ? guess[k].value : S.settings[k];

function render() {
  const view = !S ? (session?.token || session?.slow ? 'returning' : 'join') : S.phase === 'lobby' ? 'lobby' : S.phase === 'final' ? 'final' : 'play';
  app.classList.remove('priming');
  attr(app, 'data-view', view); attr(app, 'data-phase', S?.phase ?? '');
  for (const v of ['join', 'returning', 'lobby', 'play', 'final']) show($(v), v === view);
  show($('bar'), !!S); show($('foot'), !!S?.you.isHost && (view === 'lobby' || view === 'final'));
  if (!S) { drawJoin(); show($('paused'), false); return; }
  drawBar();
  if (view === 'lobby') drawLobby();
  if (view === 'play') drawPlay();
  if (view === 'final') drawFinal();
  if (view !== 'play') park('off');
  if (S.you.isHost) {
    show($('startBtn'), view === 'lobby'); show($('againBtn'), view === 'final'); show($('lobbyBtn'), view === 'final');
  }
  const paused = S.paused && view === 'play';
  show($('paused'), paused);
  if (paused) {
    show($('resumeBtn'), S.you.isHost);
    txt($('pausedText'), S.you.isHost ? 'The clock has stopped for everyone.' : 'The clock has stopped. The host can start it again.');
  }
  if (!$('menu').hidden) drawMenu();
}
function park(mode) { // '' = visible, 'parked' = unseen but still focused, 'off' = gone
  form.classList.toggle('parked', mode === 'parked'); form.classList.toggle('off', mode === 'off');
  input.tabIndex = $('lockBtn').tabIndex = mode ? -1 : 0;
  if (mode === 'off' && document.activeElement === input) input.blur();
}

function drawJoin() {
  const busy = !!session;
  attr($('joinBtn'), 'aria-disabled', busy); txt($('joinBtn'), busy ? 'Joining…' : 'Join');
  if (session) txt($('returningText'), session.slow ? "The server isn’t answering. Still trying." : `Getting you back into ${session.room}`);
  const [room] = Object.entries(rooms()).filter(([, v]) => Date.now() - v.ts < DAY / 4).sort((a, b) => b[1].ts - a[1].ts)[0] || [];
  const offer = !busy && room && store.get(NAME) && cleanCode($('code').value) !== room && out.get() !== room;
  show($('rejoinBtn'), !!offer);
  if (offer) { txt($('rejoinBtn'), `Get back into ${room}`); $('rejoinBtn').dataset.room = room; }
}

function drawBar() {
  const me = player(S.you.id); if (!me) return;
  css(app, '--me', color(me)); txt($('meName'), me.name);
  const mine = S.phase === 'reveal' && S.reveal?.results.find(r => r.id === me.id);
  const score = me.score - (mine && !resultIsOut() ? mine.points : 0); // the snapshot already counts this round
  show($('meName'), S.phase !== 'lobby');
  txt($('meDepth'), S.phase === 'lobby' ? `Room ${S.room}` : S.phase === 'final' ? '' : metres(Math.max(0, score)));
  txt($('roundNo'), S.phase === 'lobby' || S.phase === 'final' ? '' : `${S.round} of ${S.rounds}`);
  attr(app, 'data-deep', score >= 300 ? 3 : score >= 180 ? 2 : score >= 75 ? 1 : 0);
}

function drawLobby() {
  const me = player(S.you.id), host = S.players.find(p => p.isHost);
  txt($('lobbyName'), me?.name); attr($('lobbyName'), 'data-long', (me?.name.length ?? 0) > 8);
  txt($('lobbyWait'), S.you.isHost ? "You’re the host. Start when everyone is in." : `${host?.name ?? 'The host'} starts the game when everyone is in.`);
  txt($('hereTitle'), S.players.length === 1 ? 'Just you so far' : `${S.players.length} players`);
  list($('here'), S.players, p => p.id, () => {
    const li = el('li'); li.append(el('i', 'chip'), el('span', 'who'), el('span', 'state')); return li;
  }, (li, p) => {
    css(li, '--c', color(p)); txt(li.children[1], p.name);
    txt(li.children[2], [p.id === S.you.id && 'you', p.isHost && 'host', !p.connected && 'phone asleep'].filter(Boolean).join(', '));
    li.classList.toggle('away', !p.connected); kickButton(li, p, S.you.isHost && p.id !== S.you.id);
  });
  show($('settings'), S.you.isHost); show($('summary'), !S.you.isHost);
  const n = S.settings, all = n.cats.length >= S.categories.length;
  if (!S.you.isHost) {
    const topics = all ? 'all topics' : n.cats.length <= 3 ? S.categories.filter(c => n.cats.includes(c.id)).map(c => c.name).join(', ') : `${n.cats.length} of ${S.categories.length} topics`;
    txt($('summary'), `${n.rounds} prompts, ${n.seconds} seconds each, ${topics}. Same answer: ${CLASH[n.clash].toLowerCase()}. ${n.votes ? 'You can vote on rejected answers.' : 'No voting.'}`);
  } else drawSettings();
}
// Remove button that asks once, in place, before it does anything.
function kickButton(li, p, on) {
  let b = li.querySelector('.kick');
  if (!on) { b?.remove(); return; }
  if (!b) {
    b = button('kick', 'Remove');
    b.addEventListener('click', () => {
      if (b.dataset.sure) { send({ t: 'kick', id: p.id }); return; }
      b.dataset.sure = '1'; txt(b, 'Tap again'); attr(b, 'aria-label', `Tap again to remove ${p.name}`);
      const undo = () => { delete b.dataset.sure; txt(b, 'Remove'); attr(b, 'aria-label', `Remove ${p.name}`); };
      setTimeout(undo, 3500);
    });
    attr(b, 'aria-label', `Remove ${p.name}`); li.append(b);
  }
}

/* settings */
// Prompts this person has already played, so the next room can avoid them.
function played(id) { const s = store.get('sinkhole.played') || []; if (id && s.at(-1) !== id) store.set('sinkhole.played', s.filter(x => x !== id).concat(id).slice(-1000)); return s; }
const change = (k, v) => { guess[k] = { value: v, until: Date.now() + 2500 }; if (!send({ t: 'settings', patch: { [k]: v } })) delete guess[k]; render(); };
const ORDER_WHY = { low: 'Builds up to the best answer.', high: 'The best answer comes first.', random: 'Nobody can tell from the order who won.' };
function option(name, value, title, why) {
  const l = el('label', 'opt'), i = el('input'), t = el('span', 'optText');
  i.type = 'radio'; i.name = name; i.value = value; t.append(el('b', '', title)); if (why) t.append(el('small', '', why)); l.append(i, t); return l;
}
function buildSettings() {
  for (const k of ['fastest', 'half', 'zero', 'none']) $('setClash').append(option('clash', k, CLASH[k], CLASH_WHY[k]));
  const looks = el('div'); $('setTheme').append(looks); for (const k of [...THEME_IDS, 'shuffle']) looks.append(option('theme', k, THEME_LABEL(k)));
  for (const k of ['low', 'high', 'random']) $('setOrder').append(option('order', k, ORDER[k], ORDER_WHY[k]));
  for (const n of [5, 7, 10]) $('setRounds').append(option('rounds', n, n));
  for (const n of [20, 25, 35, 45]) $('setSeconds').append(option('seconds', n, n));
  $('setVotes').append(option('votes', 'true', 'Vote on them', 'Players can argue for an answer. If the room agrees, it scores 30 points.'), option('votes', 'false', 'No voting', "If it isn’t on the list, it doesn’t count."));
  $('settings').addEventListener('submit', e => e.preventDefault());
  $('settings').addEventListener('change', e => {
    const { name, value, checked } = e.target;
    if (name === 'clash' || name === 'order' || name === 'theme') change(name, value);
    else if (name === 'rounds' || name === 'seconds') change(name, Number(value));
    else if (name === 'votes') change('votes', value === 'true');
    else if (name === 'cat') {
      const next = setting('cats').filter(c => c !== value); if (checked) next.push(value);
      if (!next.length) { e.target.checked = true; txt($('catsNote'), 'Keep at least one topic.'); return; }
      txt($('catsNote'), ''); change('cats', S.categories.map(c => c.id).filter(c => next.includes(c)));
    }
  });
}
function drawSettings() {
  for (const k of ['theme', 'clash', 'order', 'rounds', 'seconds', 'votes']) for (const i of $('settings').elements[k]) { const on = i.value === String(setting(k)); if (i.checked !== on) i.checked = on; }
  const cats = setting('cats');
  let box = $('setCats').querySelector('div'); if (!box) $('setCats').append(box = el('div'));
  list(box, S.categories, c => c.id, c => {
    const l = el('label', 'opt'), i = el('input'); i.type = 'checkbox'; i.name = 'cat'; i.value = c.id; l.append(i, el('span', 'optText')); return l;
  }, (l, c) => { txt(l.lastChild, c.name); const on = cats.includes(c.id); if (l.firstChild.checked !== on) l.firstChild.checked = on; });
}

function drawPlay() {
  const { phase, you } = S, typing = canType(), p = S.prompt;
  txt($('prompt'), p?.text); txt($('note'), p?.note); show($('note'), !!p?.note);
  const n = (p?.text ?? '').length; attr($('prompt'), 'data-size', n > 62 ? 's' : n > 34 ? 'm' : 'l');
  park(typing ? '' : 'parked');
  show($('answerMsg'), typing); app.classList.toggle('done', !typing);
  if (phase === 'intro' && !msg.text && S.lastVote?.length && typing) {
    const v = S.lastVote.find(v => v.playerId === you.id) || S.lastVote[0], who = v.playerId === you.id ? 'You get' : `${nameOf(v.playerId)} gets`;
    setMsg('vote', v.result ? `“${cut(v.text, 20)}” counts. ${who} ${v.points} points.` : `“${cut(v.text, 20)}” was voted down.`);
  }
  show($('late'), !you.active);
  const locked = you.active && !!you.locked && phase === 'answer';
  show($('locked'), locked);
  if (locked) {
    txt($('lockedText'), you.locked.text); attr($('lockedText'), 'data-long', you.locked.text.length > 16);
    const wait = S.players.filter(q => q.active && q.connected && !q.locked).length;
    txt($('live'), `Locked in: ${you.locked.text}`);
    txt($('waiting'), wait ? `Waiting for ${wait} more` : "That’s everyone.");
  }
  show($('reveal'), phase === 'reveal' && you.active);
  if (phase === 'reveal') drawReveal();
  show($('vote'), phase === 'vote');
  if (phase === 'vote') { show($('late'), false); drawVotes(); }
}

function whyClash(r) {
  if (r.status !== 'clash') return '';
  if (r.taker) return `${nameOf(r.taker)} got there first.`;
  const others = S.reveal.results.filter(o => o.id !== r.id && o.answer === r.answer && o.tier === r.tier).map(o => nameOf(o.id));
  const who = others.length === 1 ? others[0] : others.length ? `${others.length} other people` : 'Someone else';
  return r.points ? `${who} said it too. Half points each.` : `${who} said it too, so it cancels out.`;
}
function drawReveal() {
  const r = S.reveal?.results.find(r => r.id === S.you.id), open = !!r && resultIsOut();
  show($('watch'), !open); show($('mine'), open);
  if (open) {
    const none = r.status === 'none', why = none ? 'No answer locked in.' : whyClash(r);
    attr($('mine'), 'data-tier', none ? 0 : r.tier); $('mine').classList.toggle('dead', !r.points);
    txt($('mineTier'), none ? 'Nothing' : tierName(S.theme, r.tier));
    txt($('mineAnswer'), none ? '' : r.answer); show($('mineAnswer'), !none);
    txt($('minePoints'), r.points ? `+${r.points} points, ${metres(r.points)} deeper` : '0 points');
    txt($('mineWhy'), why); show($('mineWhy'), !!why);
    if (shownResult !== roundKey) {
      shownResult = roundKey;
      txt($('live'), none ? 'No answer locked in. 0 points.' : `${tierName(S.theme, r.tier)}. ${r.answer}. ${r.points} points. ${why}`);
      buzz(r.tier >= 85 && r.points ? [40, 60, 40, 60, 120] : r.points ? 40 : [20, 40, 20]);
    }
  } else show($('mineWhy'), false);
  show($('challengeBtn'), S.you.canChallenge && !S.you.challenged);
  if (S.you.canChallenge) txt($('challengeBtn'), `“${cut(S.you.rejected, 34)}” should count`);
  show($('challenged'), S.you.challenged);
}
function noteBest() {
  if (S.phase !== 'reveal' && S.phase !== 'vote') return;
  const r = S.reveal?.results.find(r => r.id === S.you.id); if (!r?.points) return;
  if (best?.game === S.gameNo && best.points >= r.points) return;
  best = { game: S.gameNo, points: r.points, tier: r.tier, answer: r.answer, prompt: S.prompt?.text ?? '' };
  if (session?.token) saveRoom(session.room, { token: session.token, best });
}

function drawVotes() {
  list($('votes'), S.challenges, c => c.id, c => {
    const li = el('li'), q = el('p', 'ballot'), row = el('div', 'yesno'), yes = button('', 'Yes'), no = button('', 'No');
    for (const [b, ok] of [[yes, true], [no, false]]) b.addEventListener('click', () => { if (send({ t: 'vote', id: c.id, ok })) { myVotes[c.id] = ok; render(); } });
    q.append(el('b'), el('span')); row.append(yes, no); li.append(q, row, el('p', 'dim')); return li;
  }, (li, c) => {
    const [q, row, note] = li.children, own = c.playerId === S.you.id, can = !own && S.you.active, v = S.you.votes?.[c.id] ?? myVotes[c.id];
    txt(q.children[0], `“${c.text}”`); txt(q.children[1], own ? '' : `from ${nameOf(c.playerId)}`);
    show(row, can);
    row.children[0].setAttribute('aria-label', `Yes, ${c.text} should count`); row.children[1].setAttribute('aria-label', `No, ${c.text} should not count`);
    attr(row.children[0], 'aria-pressed', v === true); attr(row.children[1], 'aria-pressed', v === false);
    const text = own ? "That’s yours, so you don’t get a vote. Waiting for the others." : !S.you.active ? "You’re in from the next prompt." : '';
    txt(note, text); show(note, !!text);
  });
}

function drawFinal() {
  const f = S.final, me = f?.standings.find(s => s.id === S.you.id);
  const many = f?.standings.filter(s => s.place === me?.place).length > 1, ord = n => n + (n % 100 > 10 && n % 100 < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th');
  txt($('placeNo'), !me ? 'Next time' : me.place === 1 ? (many ? 'Joint deepest' : 'Deepest of all') : `${many ? 'Joint ' : ''}${ord(me.place)}`);
  txt($('placeDepth'), me ? `${metres(me.score)} down` : 'You joined after the last prompt.');
  $('place').classList.toggle('won', me?.place === 1);
  const lv = S.lastVote?.find(v => v.playerId === S.you.id) || S.lastVote?.[0];
  show($('finalNote'), !!lv); if (lv) txt($('finalNote'), lv.result ? `Last vote: “${cut(lv.text)}” counted.` : `Last vote: “${cut(lv.text)}” was voted down.`);
  const moments = (f?.awards ?? []).filter(a => a.id === S.you.id).map(a => ({ k: 'a' + a.title, title: a.title, detail: a.detail }));
  const top = f?.best?.id === S.you.id ? f.best : null, own = best?.game === S.gameNo ? best : null;
  if (top) moments.unshift({ k: 'top', title: `Best answer of the game: ${top.answer}`, detail: top.prompt, tier: top.tier });
  else if (own) moments.unshift({ k: 'own', title: `Your best answer: ${own.answer}`, detail: own.prompt, tier: own.tier });
  list($('moments'), moments, m => m.k, () => { const li = el('li'); li.append(el('b'), el('span')); return li; },
    (li, m) => { txt(li.children[0], m.title); txt(li.children[1], m.detail); attr(li, 'data-tier', m.tier ?? 0); });
  list($('standings'), f?.standings ?? [], s => s.id, () => { const li = el('li'); li.append(el('b'), el('i', 'chip'), el('span', 'who'), el('span', 'state')); return li; },
    (li, s) => { txt(li.children[0], s.place); css(li, '--c', color(player(s.id))); txt(li.children[2], nameOf(s.id)); txt(li.children[3], metres(s.score)); li.classList.toggle('you', s.id === S.you.id); });
}

/* ---------- menu ---------- */
const inGame = () => !!S && !['lobby', 'final'].includes(S.phase);
function drawMenu() {
  const host = S.you.isHost, game = inGame(), others = S.players.filter(p => p.id !== S.you.id);
  txt($('menuTitle'), `Room ${S.room}`);
  show($('mPause'), host && game); txt($('mPause'), S.paused ? 'Resume' : 'Pause');
  show($('mSkip'), host && game); txt($('mSkip'), { intro: 'Skip the countdown', answer: 'Stop the clock and reveal', reveal: "Skip to what’s next", vote: 'Close the vote' }[S.phase] || 'Skip');
  show($('mKick'), host && others.length > 0); show($('mEnd'), host && game);
  if (!host || !others.length) kicks(false);
  if (!$('kickList').hidden) list($('kickList'), others, p => p.id, () => { const li = el('li'); li.append(el('i', 'chip'), el('span', 'who')); return li; },
    (li, p) => { css(li, '--c', color(p)); txt(li.children[1], p.name); kickButton(li, p, true); });
  if (confirmAction === 'end' && (!host || !game)) ask(null);
}
const kicks = on => { show($('kickList'), on); attr($('mKick'), 'aria-expanded', on); };
function openMenu() {
  menuFocus = document.activeElement === input ? input : $('menuBtn');
  ask(null); kicks(false); txt($('menuMsg'), ''); show($('menu'), true); attr($('menuBtn'), 'aria-expanded', true); drawMenu();
  $('menuTitle').focus({ preventScroll: true });
}
function closeMenu(refocus = true) {
  if ($('menu').hidden) return;
  show($('menu'), false); attr($('menuBtn'), 'aria-expanded', false); confirmAction = null;
  if (refocus) (menuFocus === input && !form.classList.contains('off') ? input : $('menuBtn')).focus({ preventScroll: true });
}
function ask(what) {
  confirmAction = what; show($('confirm'), !!what); show($('menuList'), !what);
  if (!what) return;
  const end = what === 'end';
  txt($('confirmText'), end ? 'End this game? Everyone goes back to the lobby and the depths are cleared.' : S.you.isHost && S.players.length > 1 ? 'Leave the room? Someone else becomes the host.' : 'Leave the room? Your depth is lost.');
  txt($('confirmYes'), end ? 'End game' : 'Leave'); txt($('confirmNo'), end ? 'Keep playing' : 'Stay');
  $('confirmNo').focus();
}
const tell = m => { if (send(m)) return true; txt($('menuMsg'), 'No connection right now. Try again in a moment.'); return false; };
$('menuBtn').addEventListener('mousedown', e => e.preventDefault());
$('menuBtn').addEventListener('click', openMenu);
$('menuClose').addEventListener('click', () => closeMenu());
$('mPause').addEventListener('click', () => { if (tell({ t: 'pause' })) closeMenu(); });
$('mSkip').addEventListener('click', () => { if (tell({ t: 'next' })) closeMenu(); });
$('mKick').addEventListener('click', () => { kicks($('kickList').hidden); drawMenu(); });
$('mEnd').addEventListener('click', () => ask('end'));
$('mLeave').addEventListener('click', () => ask('leave'));
$('confirmNo').addEventListener('click', () => { const b = confirmAction === 'end' ? $('mEnd') : $('mLeave'); ask(null); b.focus(); });
$('confirmYes').addEventListener('click', () => {
  if (confirmAction === 'end') { if (tell({ t: 'lobby' })) closeMenu(false); return; }
  if (!tell({ t: 'leave' })) return;
  const room = session.room; forgetRoom(room); toJoin('', `You left room ${room}.`); try { history.replaceState(null, '', '/'); } catch {}
});
$('menu').addEventListener('keydown', e => {
  if (e.key === 'Escape') { e.preventDefault(); return confirmAction ? $('confirmNo').click() : closeMenu(); }
  if (e.key !== 'Tab') return;
  const f = [...$('menu').querySelectorAll('button')].filter(b => b.offsetParent); const a = f[0], z = f[f.length - 1];
  if (e.shiftKey ? document.activeElement === a || document.activeElement === $('menuTitle') : document.activeElement === z) { e.preventDefault(); (e.shiftKey ? z : a).focus(); }
});

/* ---------- remaining buttons ---------- */
// Starting is a tap, so it can also bring the host’s keyboard up for the first prompt.
let primeTimer = 0;
const begin = t => () => {
  if (!send({ t })) return txt($('footMsg'), 'No connection right now. Try again in a moment.');
  txt($('footMsg'), '');
  if (t === 'lobby') return;
  app.classList.add('priming'); show($('play'), true); park('parked'); input.focus({ preventScroll: true });
  clearTimeout(primeTimer); primeTimer = setTimeout(render, 2000);
};
$('startBtn').addEventListener('click', begin('start'));
$('againBtn').addEventListener('click', begin('again'));
$('lobbyBtn').addEventListener('click', begin('lobby'));
$('resumeBtn').addEventListener('mousedown', e => e.preventDefault());
$('resumeBtn').addEventListener('click', () => { if (S?.paused) send({ t: 'pause' }); if (canType()) input.focus({ preventScroll: true }); });
$('challengeBtn').addEventListener('click', () => { if (send({ t: 'challenge' })) $('challengeBtn').disabled = true; setTimeout(() => { $('challengeBtn').disabled = false; }, 1500); });
$('returningCancel').addEventListener('click', () => toJoin('', ''));
$('rejoinBtn').addEventListener('click', () => join($('rejoinBtn').dataset.room, store.get(NAME)));
$('code').addEventListener('input', () => { setJoinMsg(''); if (!session) drawJoin(); });
$('code').addEventListener('keydown', e => { if (e.key === 'Enter' && !$('name').value.trim()) { e.preventDefault(); $('name').focus(); } });
$('name').addEventListener('input', () => setJoinMsg(''));
$('joinForm').addEventListener('submit', e => {
  e.preventDefault(); if (session) return;
  const room = cleanCode($('code').value), name = $('name').value.replace(/\s+/g, ' ').trim();
  if (room.length !== 4) { setJoinMsg('The room code is the 4 letters on the TV.'); return $('code').focus(); }
  if (!name) { setJoinMsg('Enter your name so people know who to blame.'); return $('name').focus(); }
  store.set(NAME, name); document.activeElement?.blur(); join(room, name);
});

/* ---------- every frame ---------- */
let lastSecs = '', wasOut = false;
function tick() {
  requestAnimationFrame(tick);
  if (!S || !inGame()) return;
  const ms = left(), run = S.phase === 'answer' || S.phase === 'vote', whole = S.durationMs || 1;
  app.classList.toggle('timed', run);
  const f = S.phase === 'intro' ? 1 : run ? Math.min(1, ms / whole) : 0;
  $('fill').style.transform = `scaleX(${f.toFixed(4)})`;
  const secs = S.phase === 'intro' ? String(S.settings.seconds) : run ? String(Math.ceil(ms / 1000)) : '';
  if (secs !== lastSecs) { lastSecs = secs; txt($('secs'), secs); }
  $('clock').classList.toggle('low', S.phase === 'answer' && ms <= 5000);
  const out = resultIsOut(); if (out !== wasOut) { wasOut = out; if (S.phase === 'reveal') render(); }
}

buildSettings();
{ // First screen: a room in the link that this phone was already in goes straight back.
  const r = cleanCode(new URLSearchParams(location.search).get('r')), name = store.get(NAME) || '';
  $('code').value = r; $('name').value = name;
  if (r.length === 4 && name && rooms()[r] && out.get() !== r) join(r, name); else render();
}
requestAnimationFrame(tick);
