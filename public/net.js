// Shared by phone and TV. Reconnects by itself and keeps clocks honest.
export const TIER = { 10: 'Topsoil', 15: "Fool's Gold", 30: 'Limestone', 60: 'Crystal', 85: 'Deep Vein', 100: 'Motherlode' };
export const COLORS = ['#FFC93C', '#5CC8FF', '#FF7A6B', '#8EE06B', '#D59BFF', '#FF9F40', '#4FE0C2', '#FF8FCB', '#C9D94A', '#9DB2FF', '#E8C9A0', '#F2F2F2'];
export const CLASH = { fastest: 'Fastest gets it all', half: 'Split: half each', zero: 'Everyone cancels out', none: 'No penalty' };
export const store = {
  get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
  set(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};
// connect({hello, onMessage, onStatus}): hello() returns the first message to send on every (re)connect, or null.
export function connect({ hello, onMessage, onStatus = () => {} }) {
  let ws, tries = 0, timer, lastSeen = 0, stopped = false;
  const open = () => {
    clearTimeout(timer); if (stopped) return;
    const s = ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws');
    lastSeen = Date.now();
    s.onopen = () => { tries = 0; lastSeen = Date.now(); onStatus(true); const h = hello(); if (h) s.send(JSON.stringify(h)); };
    s.onmessage = e => { if (s !== ws) return; lastSeen = Date.now(); let m; try { m = JSON.parse(e.data); } catch { return; }
      if (m.t === 'state') m.state.deadline = m.state.remainingMs == null ? null : performance.now() + m.state.remainingMs;
      if (m.t !== 'pong') onMessage(m); };
    s.onclose = () => { if (s !== ws || stopped) return; onStatus(false); timer = setTimeout(open, Math.min(4000, 300 * 2 ** tries++)); };
  };
  const revive = force => { if (stopped) return; if (force || !ws || ws.readyState > 1 || Date.now() - lastSeen > 20000) { const old = ws; ws = null; try { old?.close(); } catch {} onStatus(false); open(); } };
  // After sleep or a change of network a socket can look open and be dead. Ask, and don't wait long for an answer.
  const probe = () => { const s = ws, asked = Date.now(); if (s?.readyState !== 1) return revive(s?.readyState === 0 && asked - lastSeen > 4000);
    s.send('{"t":"ping"}'); setTimeout(() => { if (s === ws && lastSeen < asked) revive(true); }, 3000); };
  const beat = setInterval(() => { if (ws?.readyState === 1) ws.send('{"t":"ping"}'); if (Date.now() - lastSeen > 20000) revive(); }, 7000);
  addEventListener('online', probe); document.addEventListener('visibilitychange', () => { if (!document.hidden) probe(); });
  open();
  return { send(m) { if (ws?.readyState === 1) { ws.send(JSON.stringify(m)); probe(); return true; } return false; }, stop() { stopped = true; clearInterval(beat); ws?.close(); } };
}
