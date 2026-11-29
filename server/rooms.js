// Papertrails room server: who is in the world, which body each player holds, and the shared state of every body
// that a player has ever stepped into (where it stands, what it carries). Also relays WebRTC signalling for voice.
//
// One room per (room name, world seed): everyone in it generates the same world from the seed, so the land itself is
// never sent. Only bodies are: the traveller, plus every animal / tree / house a ghost has possessed. A body nobody
// holds stays where it was left, with what it carries, for whoever comes next (saved to disk when a data dir is given).
//
// Protocol: JSON text frames { t: type, ... }. See handle() for client -> server, the broadcasts for server -> client.
import { WebSocketServer } from 'ws';
import fs from 'node:fs';
import path from 'node:path';

const num = (v, lo = -1e6, hi = 1e6) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : 0);
const str = (v, max = 64) => (typeof v === 'string' ? v.slice(0, max) : '');
const ID_RX = /^(traveller|a:-?\d+|p:-?\d+,-?\d+:\d+|m:[a-z0-9]{12})$/; // the traveller, an animal (spawn key), a piece (cell + flap), a dropped picture

/** Plain view of a body, as sent to clients. */
const charView = (c) => ({ id: c.id, kind: c.kind, look: c.look, x: c.x, z: c.z, h: c.h, by: c.by, equip: c.equip });
const userView = (u) => ({ uid: u.uid, name: u.name, color: u.color, body: u.body, at: u.at, power: u.power });

export class Room {
  /** @param {{ key: string, file?: string|null, log?: (...a) => void }} opts */
  constructor({ key, file = null, log = () => {} }) {
    this.key = key;
    this.file = file;
    this.log = log;
    this.users = new Map(); // uid -> { uid, name, color, body, at, power, send }
    this.chars = new Map(); // id -> { id, kind, look, x, z, h, by, equip }
    this.progress = { scraps: {}, lanterns: {} };
    this.saveTimer = null;
    this.load();
  }

  load() {
    if (!this.file) return;
    try {
      const data = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      for (const c of data.chars || []) if (ID_RX.test(c.id)) this.chars.set(c.id, { ...c, by: null });
      if (data.progress) this.progress = { scraps: data.progress.scraps || {}, lanterns: data.progress.lanterns || {} };
    } catch { /* new room */ }
  }

  save() {
    if (!this.file || this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      const data = { chars: [...this.chars.values()].map((c) => ({ ...charView(c), by: null })), progress: this.progress };
      try { fs.mkdirSync(path.dirname(this.file), { recursive: true }); fs.writeFileSync(this.file, JSON.stringify(data)); } catch (err) { this.log('save failed', err.message); }
    }, 1000);
  }

  broadcast(msg, except = null) {
    const s = JSON.stringify(msg);
    for (const u of this.users.values()) if (u.uid !== except) u.send(s);
  }

  /** A new socket said hello. Returns the user record (or null when the hello is malformed). */
  join(hello, send) {
    const uid = str(hello.uid, 40);
    if (!uid) return null;
    const old = this.users.get(uid);
    if (old) this.leave(uid); // the same tab reconnecting: drop the stale socket's hold first
    const at = hello.at || {};
    const u = {
      uid, name: str(hello.name, 24) || 'Ghost', color: str(hello.color, 16) || '#888888', body: null,
      at: { x: num(at.x), z: num(at.z), h: num(at.h, -10, 10), m: 0 }, power: num(hello.power, 0, 1000), send,
    };
    this.users.set(uid, u);
    // the protagonist needs a player: whoever arrives while nobody walks the traveller becomes it, for free
    const tr = this.chars.get('traveller');
    if (!tr || tr.by === null) {
      if (!tr) this.chars.set('traveller', this.newChar('traveller', { kind: 'traveller', look: { type: 'traveller' }, x: u.at.x, z: u.at.z, h: u.at.h }));
      this.hold(u, 'traveller', false);
    }
    send(JSON.stringify({ t: 'welcome', you: uid, users: [...this.users.values()].map(userView), chars: [...this.chars.values()].map(charView), progress: this.progress }));
    this.broadcast({ t: 'user', user: userView(u) }, uid);
    this.log(`${this.key}: + ${u.name} (${this.users.size} here)`);
    return u;
  }

  leave(uid) {
    const u = this.users.get(uid);
    if (!u) return;
    this.users.delete(uid);
    const c = u.body ? this.chars.get(u.body) : null;
    if (c && c.by === uid) { c.by = null; this.broadcast({ t: 'char', char: charView(c) }); this.save(); }
    this.broadcast({ t: 'bye', uid });
    this.log(`${this.key}: - ${u.name} (${this.users.size} here)`);
  }

  newChar(id, def) {
    const kind = def.kind === 'animal' || def.kind === 'piece' || def.kind === 'media' ? def.kind : 'traveller';
    // a look is a handful of plain fields (species and coat, or the piece's cell and flap): nothing nested is kept
    const look = { type: kind };
    if (def.look && typeof def.look === 'object') {
      for (const [k, v] of Object.entries(def.look).slice(0, 10)) {
        if (typeof v === 'number') look[str(k, 16)] = num(v, -Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER); // spawn keys are large
        else if (typeof v === 'string') look[str(k, 16)] = str(v, 40);
      }
      look.type = kind;
    }
    return { id, kind, look, x: num(def.x), z: num(def.z), h: num(def.h, -10, 10), by: null, equip: kind === 'traveller' ? ['lantern'] : [] };
  }

  /** Put user u into body id (already validated / created). broadcast: also tell u itself. */
  hold(u, id, announce = true) {
    const prev = u.body ? this.chars.get(u.body) : null;
    if (prev && prev.by === u.uid && prev.id !== id) { prev.by = null; if (announce) this.broadcast({ t: 'char', char: charView(prev) }); }
    const c = this.chars.get(id);
    c.by = u.uid;
    u.body = id;
    u.at = { x: c.x, z: c.z, h: c.h, m: 0 };
    if (announce) { this.broadcast({ t: 'char', char: charView(c) }); this.broadcast({ t: 'user', user: userView(u) }); }
    this.save();
  }

  handle(uid, m) {
    const u = this.users.get(uid);
    if (!u || !m || typeof m.t !== 'string') return;
    switch (m.t) {
      case 'move': { // where my body (or my ghost) is: x, z, heading, moving speed
        const a = m.at || {};
        u.at = { x: num(a.x), z: num(a.z), h: num(a.h, -10, 10), m: num(a.m, 0, 20) };
        const c = u.body ? this.chars.get(u.body) : null;
        if (c && c.by === uid && c.kind !== 'piece') { c.x = u.at.x; c.z = u.at.z; c.h = u.at.h; this.save(); }
        this.broadcast({ t: 'move', uid, at: u.at }, uid);
        break;
      }
      case 'claim': { // step into a body: an existing one nobody holds, or a new one described by def
        const id = str(m.id, 40);
        if (!ID_RX.test(id)) { u.send(JSON.stringify({ t: 'deny', id, reason: 'unknown' })); break; }
        let c = this.chars.get(id);
        if (c && c.by !== null && c.by !== uid) {
          const holder = this.users.get(c.by);
          u.send(JSON.stringify({ t: 'deny', id, reason: 'taken', by: holder ? holder.name : '?' }));
          break;
        }
        if (!c) {
          if (this.chars.size >= 4000) { u.send(JSON.stringify({ t: 'deny', id, reason: 'full' })); break; }
          c = this.newChar(id, m.def || {}); this.chars.set(id, c);
        }
        if (typeof m.power === 'number') u.power = num(m.power, 0, 1000);
        this.hold(u, id);
        break;
      }
      case 'drop': { // a picture someone dropped on the page stands up there as a new body nobody holds yet
        const id = str(m.id, 40);
        const def = m.def || {};
        if (!/^m:[a-z0-9]{12}$/.test(id) || this.chars.has(id) || !def.look || def.look.media !== id.slice(2)) break;
        if (this.chars.size >= 4000) { u.send(JSON.stringify({ t: 'deny', id, reason: 'full' })); break; }
        const c = this.newChar(id, { ...def, kind: 'media' });
        this.chars.set(id, c);
        this.broadcast({ t: 'char', char: charView(c) });
        this.save();
        break;
      }
      case 'leave': { // out of the body, back to a ghost
        const c = u.body ? this.chars.get(u.body) : null;
        if (c && c.by === uid) { c.by = null; this.broadcast({ t: 'char', char: charView(c) }); this.save(); }
        u.body = null;
        const a = m.at || {};
        u.at = { x: num(a.x, -1e6, 1e6) || u.at.x, z: num(a.z) || u.at.z, h: u.at.h, m: 0 };
        this.broadcast({ t: 'user', user: userView(u) });
        break;
      }
      case 'equip': { // what the body I hold carries
        const c = this.chars.get(str(m.id, 40));
        if (!c || c.by !== uid || !Array.isArray(m.equip)) break;
        c.equip = [...new Set(m.equip.map((e) => str(e, 24)).filter(Boolean))].slice(0, 9);
        this.broadcast({ t: 'char', char: charView(c) });
        this.save();
        break;
      }
      case 'power': u.power = num(m.power, 0, 1000); this.broadcast({ t: 'power', uid, power: u.power }, uid); break;
      case 'act': this.broadcast({ t: 'act', uid, kind: str(m.kind, 16) }, uid); break;
      case 'rtc': { // voice signalling, passed through untouched
        const to = this.users.get(str(m.to, 40));
        if (to) to.send(JSON.stringify({ t: 'rtc', from: uid, data: m.data }));
        break;
      }
      case 'progress': { // the traveller picked up a scrap / lit a lamp: shared by the room
        const key = str(m.key, 40);
        if (!key) break;
        const lamp = m.kind === 'lantern';
        const bag = lamp ? this.progress.lanterns : this.progress.scraps;
        if (bag[key]) break;
        bag[key] = lamp ? [num(m.x), num(m.z)] : [str(m.scrap, 24) || 'leaf', num(m.x), num(m.z)]; // [x, z] / [kind, x, z]
        this.broadcast({ t: 'progress', kind: lamp ? 'lantern' : 'scrap', key, scrap: lamp ? null : bag[key][0], x: num(m.x), z: num(m.z) }, uid);
        this.save();
        break;
      }
      default: break;
    }
  }
}

/**
 * Serve rooms on `path` of an existing HTTP server (Vite's dev / preview server, or server/index.js).
 * @param {import('node:http').Server} httpServer
 */
export function attachRooms(httpServer, { path: wsPath = '/mp', dataDir = null, log = (...a) => console.log('[mp]', ...a) } = {}) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
  const rooms = new Map();
  const roomFor = (name, seed) => {
    const key = `${name}:${seed}`;
    let r = rooms.get(key);
    if (!r) {
      const file = dataDir ? path.join(dataDir, `room-${key.replace(/[^a-z0-9_:-]/gi, '_').replace(/:/g, '-')}.json`) : null;
      rooms.set(key, (r = new Room({ key, file, log })));
    }
    return r;
  };
  httpServer.on('upgrade', (req, socket, head) => {
    let url;
    try { url = new URL(req.url, 'http://localhost'); } catch { return; }
    if (url.pathname !== wsPath) return; // not ours (Vite's HMR socket, ...)
    wss.handleUpgrade(req, socket, head, (ws) => {
      const room = roomFor(str(url.searchParams.get('room'), 32) || 'main', parseInt(url.searchParams.get('seed') || '0', 10) || 0);
      let uid = null;
      const send = (s) => { if (ws.readyState === 1) ws.send(s); };
      ws.on('message', (data) => {
        let m;
        try { m = JSON.parse(data.toString()); } catch { return; }
        if (uid === null) {
          if (m && m.t === 'hello') { const u = room.join(m, send); if (u) uid = u.uid; }
          return;
        }
        room.handle(uid, m);
      });
      ws.on('close', () => { if (uid !== null && room.users.get(uid)?.send === send) room.leave(uid); });
      ws.on('error', () => {});
    });
  });
  return { wss, rooms };
}
