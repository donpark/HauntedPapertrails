// Room connection: one websocket, JSON frames, automatic reconnect. on(type, fn) for server messages.
// giveUpAfter: failed attempts (never having connected) before giving up and emitting 'alone' - a static host such as
// GitHub Pages has no room server, and the page should then simply be the single-player game. 0 = retry for ever.
export function createNet({ url, hello, giveUpAfter = 0 }) {
  const handlers = new Map();
  let ws = null;
  let open = false;
  let closed = false;
  let retry = 0;
  let timer = 0;
  let ever = false; // connected at least once
  let failed = 0;

  function connect() {
    if (closed) return;
    try { ws = new WebSocket(url); } catch (err) { console.warn('[mp] no room server:', err.message); schedule(); return; }
    ws.onopen = () => { open = true; ever = true; retry = 0; ws.send(JSON.stringify({ t: 'hello', ...hello() })); emit('open', {}); };
    ws.onmessage = (ev) => {
      let m;
      try { m = JSON.parse(ev.data); } catch { return; }
      if (m && typeof m.t === 'string') emit(m.t, m);
    };
    ws.onclose = () => { const was = open; open = false; ws = null; if (was) emit('close', {}); schedule(); };
    ws.onerror = () => {};
  }
  function schedule() {
    if (closed) return;
    if (!ever && giveUpAfter > 0 && ++failed >= giveUpAfter) { closed = true; emit('alone', {}); return; }
    clearTimeout(timer);
    timer = setTimeout(connect, Math.min(8000, 500 * 2 ** retry++));
  }
  function emit(t, m) {
    const set = handlers.get(t);
    if (set) for (const fn of [...set]) { try { fn(m); } catch (err) { console.error('[mp] handler failed for', t, err); } }
  }

  connect();
  return {
    get open() { return open; },
    on(t, fn) { let s = handlers.get(t); if (!s) handlers.set(t, (s = new Set())); s.add(fn); return () => s.delete(fn); },
    send(t, m = {}) { if (open && ws) ws.send(JSON.stringify({ t, ...m })); },
    close() { closed = true; clearTimeout(timer); if (ws) ws.close(); },
  };
}
