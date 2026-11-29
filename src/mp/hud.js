// The multiplayer overlay, kept as quiet as the game's own hint: a small paper card in the corner (who is here and
// what they are, your power, your microphone, what your body carries), name labels over bodies, and one prompt line.
import { CONFIG } from '../core/config.js';

const STYLE = `
#mp-hud { position: fixed; left: 14px; top: 12px; min-width: 210px; max-width: 280px; padding: 10px 12px 9px;
  font: 500 12px/1.45 Georgia, 'Times New Roman', serif; color: #3a2618; letter-spacing: 0.02em;
  background: rgba(246, 239, 226, 0.88); border: 1px solid rgba(90, 58, 40, 0.35); border-radius: 3px;
  box-shadow: 0 2px 10px rgba(30, 15, 0, 0.25); pointer-events: none; user-select: none; z-index: 5; }
#mp-hud.off { display: none; }
#mp-hud .row { display: flex; align-items: center; gap: 6px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
#mp-hud .title { font-size: 10.5px; letter-spacing: 0.1em; text-transform: uppercase; opacity: 0.7; margin-bottom: 4px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
#mp-hud .dot { width: 8px; height: 8px; border-radius: 50%; flex: none; }
#mp-hud .talk { width: 6px; height: 6px; border-radius: 50%; background: #3a8a3a; flex: none; opacity: 0; transition: opacity 0.12s; }
#mp-hud .me { font-weight: 700; }
#mp-hud .what { opacity: 0.7; font-style: italic; }
#mp-hud .bar { height: 5px; background: rgba(90, 58, 40, 0.18); border-radius: 3px; overflow: hidden; margin: 5px 0 6px; }
#mp-hud .bar > i { display: block; height: 100%; background: #8064a2; transition: width 0.2s; }
#mp-hud .sep { border-top: 1px dashed rgba(90, 58, 40, 0.3); margin: 6px 0 5px; }
#mp-hud .items { display: flex; flex-wrap: wrap; gap: 2px 8px; font-size: 11px; }
#mp-hud .items span { opacity: 0.45; }
#mp-hud .items span.on { opacity: 1; font-weight: 700; }
#mp-hud .keys { font-size: 10.5px; opacity: 0.6; margin-top: 6px; white-space: normal; }
#mp-prompt { position: fixed; left: 0; right: 0; bottom: 9.5vh; text-align: center; pointer-events: none; user-select: none;
  font: 500 14px/1 Georgia, 'Times New Roman', serif; letter-spacing: 0.08em; color: rgba(255, 240, 214, 0.95);
  text-shadow: 0 1px 6px rgba(20, 10, 0, 0.7); opacity: 0; transition: opacity 0.25s; z-index: 5; }
#mp-prompt.on { opacity: 1; }
#mp-prompt.warn { color: #ffd2b0; }
.mp-label { position: fixed; left: 0; top: 0; transform: translate(-50%, -100%); pointer-events: none; user-select: none;
  font: 600 11px/1 Georgia, serif; letter-spacing: 0.06em; color: #fff7ea; padding: 2px 6px 3px; border-radius: 8px;
  background: rgba(40, 24, 12, 0.55); white-space: nowrap; z-index: 4; display: flex; align-items: center; gap: 4px; }
.mp-label .talk { width: 6px; height: 6px; border-radius: 50%; background: #7fe07f; opacity: 0; transition: opacity 0.12s; }
`;

export function createHud() {
  const style = document.createElement('style');
  style.textContent = STYLE;
  document.head.appendChild(style);
  const box = document.createElement('div');
  box.id = 'mp-hud';
  document.body.appendChild(box);
  const prompt = document.createElement('div');
  prompt.id = 'mp-prompt';
  document.body.appendChild(prompt);
  const labels = new Map(); // key -> element
  let flashUntil = 0;
  let lastHtml = '';

  function esc(s) { return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]); }

  return {
    toggle() { box.classList.toggle('off'); },
    hide() { box.classList.add('off'); },
    show() { box.classList.remove('off'); },
    /** view = { room, me, users: [{ uid, name, color, what, talk, power }], power, max, micState, micOn, equip: [ids] | null, bodyName } */
    render(view) {
      const items = CONFIG.mp.items;
      const mic = view.micState === 'on' ? (view.micOn ? 'mic on' : 'mic muted') : view.micState === 'denied' ? 'mic blocked' : view.micState === 'asking' ? 'asking for the mic' : 'click to start voice';
      let h = `<div class="title">${esc(view.room)} · ${view.users.length} here · ${view.connected ? esc(mic) : 'offline'}</div>`;
      for (const u of view.users) {
        h += `<div class="row"><span class="dot" style="background:${esc(u.color)}"></span><span class="${u.uid === view.me ? 'me' : ''}">${esc(u.name)}</span>`
          + `<span class="what">${esc(u.what)}</span><span class="talk" data-talk="${esc(u.uid)}"></span></div>`;
      }
      h += `<div class="row" style="margin-top:4px">power <b data-pnum>${Math.floor(view.power)}</b></div><div class="bar"><i data-power style="width:${Math.round((100 * view.power) / view.max)}%"></i></div>`;
      if (view.equip) {
        h += `<div class="items">${items.map((it, i) => `<span class="${view.equip.includes(it.id) ? 'on' : ''}">${i + 1} ${esc(it.label)}</span>`).join('')}</div>`;
      }
      h += `<div class="keys">E possess · F next · Q leave · 1–9 carry · R rustle · U or drop a picture · T mic · H hide</div>`;
      const key = h.replace(/<b data-pnum>\d+<\/b>/, '').replace(/width:\d+%/, '');
      if (key !== lastHtml) { box.innerHTML = h; lastHtml = key; }
      // fast-changing bits without rebuilding the card
      const bar = box.querySelector('[data-power]');
      if (bar) bar.style.width = Math.round((100 * view.power) / view.max) + '%';
      const pn = box.querySelector('[data-pnum]');
      if (pn) pn.textContent = Math.floor(view.power);
      for (const u of view.users) { const d = box.querySelector(`[data-talk="${CSS.escape ? CSS.escape(u.uid) : u.uid}"]`); if (d) d.style.opacity = u.talk > 0.1 ? Math.min(1, u.talk * 2) : 0; }
    },
    /** The prompt line: a standing hint (text) or a short warning (flash). */
    prompt(text) {
      if (performance.now() < flashUntil) return;
      prompt.classList.remove('warn');
      prompt.textContent = text || '';
      prompt.classList.toggle('on', !!text);
    },
    flash(text) {
      flashUntil = performance.now() + 2200;
      prompt.textContent = text;
      prompt.classList.add('on', 'warn');
    },
    /** Name labels: place(key, name, color, x, y, talk) for the visible ones this frame, then sweep(). */
    place(key, name, color, sx, sy, talk) {
      let el = labels.get(key);
      if (!el) {
        el = document.createElement('div');
        el.className = 'mp-label';
        el.innerHTML = '<span class="talk"></span><span class="n"></span>';
        document.body.appendChild(el);
        labels.set(key, el);
      }
      el.dataset.seen = '1';
      const n = el.querySelector('.n');
      if (n.textContent !== name) n.textContent = name;
      el.style.borderBottom = `2px solid ${color}`;
      el.style.transform = `translate(${sx.toFixed(1)}px, ${sy.toFixed(1)}px) translate(-50%, -100%)`;
      el.querySelector('.talk').style.opacity = talk > 0.1 ? Math.min(1, talk * 2) : 0;
      el.style.display = '';
    },
    sweep() {
      for (const [k, el] of labels) {
        if (el.dataset.seen === '1') { el.dataset.seen = ''; continue; }
        el.remove(); labels.delete(k);
      }
    },
  };
}
