// Pictures and clips players drop into the world. The browser shrinks a picture before it is sent (src/mp/media.js);
// a clip is sent as it is, up to a size limit. Every client fetches it by id to cut its own paper card.
//   POST /mp/media              body = the file (Content-Type image/* or video/*)  ->  { id }
//   GET  /mp/media/<id>         the file (immutable: ids are never reused)
// CORS is open so a static page (GitHub Pages) can use a room server on another host.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const ID_RX = /^[a-z0-9]{12}$/;
const TYPES = /^(image\/(png|jpeg|webp|gif)|video\/(mp4|webm|quicktime))$/;

export function createMediaHandler({ path: base = '/mp/media', dataDir = null, maxImage = 4 << 20, maxVideo = 16 << 20, maxTotal = 512 << 20 } = {}) {
  const mem = new Map(); // id -> { type, buf }
  let total = 0;
  const dir = dataDir ? path.join(dataDir, 'media') : null;
  if (dir) fs.mkdirSync(dir, { recursive: true });

  const cors = (res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  };
  const fail = (res, code, msg) => { cors(res); res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: msg })); };

  function load(id) {
    let m = mem.get(id);
    if (m || !dir) return m || null;
    try {
      const type = fs.readFileSync(path.join(dir, id + '.type'), 'utf8');
      m = { type, buf: fs.readFileSync(path.join(dir, id)) };
      mem.set(id, m); total += m.buf.length;
    } catch { return null; }
    return m;
  }

  /** Connect-style middleware: (req, res, next). */
  return function media(req, res, next) {
    let url;
    try { url = new URL(req.url, 'http://localhost'); } catch { return next && next(); }
    if (url.pathname !== base && !url.pathname.startsWith(base + '/')) return next && next();
    if (req.method === 'OPTIONS') { cors(res); res.writeHead(204); res.end(); return; }
    if (req.method === 'GET') {
      const id = url.pathname.slice(base.length + 1);
      const m = ID_RX.test(id) ? load(id) : null;
      if (!m) { fail(res, 404, 'no such picture'); return; }
      cors(res);
      res.writeHead(200, { 'content-type': m.type, 'content-length': m.buf.length, 'cache-control': 'public, max-age=31536000, immutable' });
      res.end(m.buf);
      return;
    }
    if (req.method === 'POST' && url.pathname === base) {
      const type = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
      if (!TYPES.test(type)) { fail(res, 415, 'only pictures (png, jpeg, webp, gif) and clips (mp4, webm, mov)'); return; }
      const limit = type.startsWith('video/') ? maxVideo : maxImage;
      const chunks = []; let n = 0; let over = false;
      req.on('data', (c) => {
        if (over) return;
        n += c.length;
        if (n <= limit) { chunks.push(c); return; }
        over = true; chunks.length = 0;
        res.setHeader('connection', 'close');
        fail(res, 413, `too big (limit ${Math.round(limit / 1048576)} MB)`);
        res.on('finish', () => req.destroy());
      });
      req.on('end', () => {
        if (over) return;
        if (total + n > maxTotal) { fail(res, 507, 'the room server is full of pictures'); return; }
        const id = crypto.randomBytes(9).toString('base64url').toLowerCase().replace(/[^a-z0-9]/g, 'x').slice(0, 12);
        const buf = Buffer.concat(chunks);
        mem.set(id, { type, buf }); total += buf.length;
        if (dir) { try { fs.writeFileSync(path.join(dir, id), buf); fs.writeFileSync(path.join(dir, id + '.type'), type); } catch { /* memory only */ } }
        cors(res);
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ id }));
      });
      return;
    }
    fail(res, 405, 'GET or POST');
  };
}
