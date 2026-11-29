import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createMediaHandler } from './media.js';

test('pictures go up and come back by id; wrong types and oversize files are refused', async () => {
  const handler = createMediaHandler({ maxImage: 1024 });
  const server = http.createServer((req, res) => handler(req, res, () => { res.writeHead(404); res.end(); }));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}/mp/media`;
  try {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);
    const up = await fetch(base, { method: 'POST', headers: { 'content-type': 'image/png' }, body: png });
    assert.equal(up.status, 200);
    assert.equal(up.headers.get('access-control-allow-origin'), '*');
    const { id } = await up.json();
    assert.match(id, /^[a-z0-9]{12}$/);
    const down = await fetch(`${base}/${id}`);
    assert.equal(down.headers.get('content-type'), 'image/png');
    assert.deepEqual(Buffer.from(await down.arrayBuffer()), png);
    assert.equal((await fetch(base, { method: 'POST', headers: { 'content-type': 'text/html' }, body: '<p>' })).status, 415);
    assert.equal((await fetch(base, { method: 'POST', headers: { 'content-type': 'image/png' }, body: Buffer.alloc(4096) })).status, 413);
    assert.equal((await fetch(`${base}/nope`)).status, 404);
    assert.equal((await fetch(base, { method: 'OPTIONS' })).status, 204);
  } finally { server.close(); }
});
