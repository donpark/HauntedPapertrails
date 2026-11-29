// Stand-alone HauntedPapertrails server: the built game (dist/), the multiplayer rooms on /mp, dropped pictures on /mp/media.
//   npm run build && npm start          (PORT=8080 HOST=0.0.0.0 DATA=server/data by default)
// During development `npm run dev` serves the rooms from Vite's own server instead (vite.config.js).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { attachRooms } from './rooms.js';
import { createMediaHandler } from './media.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', 'dist');
const PORT = parseInt(process.env.PORT || '8080', 10);
const HOST = process.env.HOST || '0.0.0.0';
const DATA = process.env.DATA || path.join(here, 'data');

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.glb': 'model/gltf-binary', '.svg': 'image/svg+xml',
  '.wasm': 'application/wasm', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg',
};

const media = createMediaHandler({ dataDir: DATA });
const server = http.createServer((req, res) => media(req, res, () => serveStatic(req, res)));

function serveStatic(req, res) {
  let file;
  try { file = decodeURIComponent(new URL(req.url, 'http://localhost').pathname); } catch { res.writeHead(400).end(); return; }
  if (file.endsWith('/')) file += 'index.html';
  const full = path.join(root, path.normalize(file).replace(/^(\.\.[/\\])+/, ''));
  if (!full.startsWith(root)) { res.writeHead(403).end(); return; }
  fs.stat(full, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404).end('not found'); return; }
    res.writeHead(200, { 'content-type': TYPES[path.extname(full)] || 'application/octet-stream', 'content-length': st.size });
    fs.createReadStream(full).pipe(res);
  });
}

attachRooms(server, { dataDir: DATA });
server.listen(PORT, HOST, () => console.log(`[haunted-papertrails] http://${HOST}:${PORT}  (rooms on /mp, saved in ${DATA})`));
