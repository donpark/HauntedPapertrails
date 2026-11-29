// node --test server/   (npm test)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Room } from './rooms.js';

function client(room, uid, extra = {}) {
  const inbox = [];
  const send = (s) => inbox.push(JSON.parse(s));
  room.join({ uid, name: uid.toUpperCase(), color: '#123456', at: { x: 1, z: 2, h: 0 }, power: 60, ...extra }, send);
  return { inbox, last: (t) => [...inbox].reverse().find((m) => m.t === t), all: (t) => inbox.filter((m) => m.t === t), send: (m) => room.handle(uid, m) };
}

test('the first player walks the traveller, the next one is a ghost', () => {
  const room = new Room({ key: 'main:1' });
  const a = client(room, 'a');
  const b = client(room, 'b');
  assert.equal(a.last('welcome').users.find((u) => u.uid === 'a').body, 'traveller');
  const w = b.last('welcome');
  assert.equal(w.users.find((u) => u.uid === 'b').body, null);
  assert.equal(w.chars.find((c) => c.id === 'traveller').by, 'a');
  assert.equal(a.last('user').user.uid, 'b'); // a hears about b
});

test('possessing: a new animal body, held by one ghost at a time, keeps its place and what it carries', () => {
  const room = new Room({ key: 'main:2' });
  const a = client(room, 'a');
  const b = client(room, 'b');
  const c = client(room, 'c');
  const def = { kind: 'animal', look: { type: 'animal', species: 'rabbit', art: 'rabbit', key: 68720525312, nested: { no: 1 } }, x: 3, z: 4, h: 1 };
  b.send({ t: 'claim', id: 'a:1234', def, power: 40 });
  const ch = a.last('char').char;
  assert.equal(ch.id, 'a:1234');
  assert.equal(ch.by, 'b');
  assert.equal(ch.look.species, 'rabbit');
  assert.equal(ch.look.nested, undefined); // nothing nested is kept
  assert.equal(ch.look.key, 68720525312); // spawn keys are large: not clamped
  assert.equal(a.last('user').user.body, 'a:1234');
  // c cannot take it while b holds it
  c.send({ t: 'claim', id: 'a:1234' });
  assert.equal(c.last('deny').reason, 'taken');
  // b moves it and gives it a ribbon, then leaves it
  b.send({ t: 'move', at: { x: 5, z: 6, h: 2, m: 1 } });
  assert.deepEqual(a.last('move').at, { x: 5, z: 6, h: 2, m: 1 });
  b.send({ t: 'equip', id: 'a:1234', equip: ['ribbon', 'ribbon', 'feather'] });
  assert.deepEqual(a.last('char').char.equip, ['ribbon', 'feather']);
  b.send({ t: 'leave', at: { x: 5, z: 6 } });
  const left = a.last('char').char;
  assert.equal(left.by, null);
  assert.equal(left.x, 5);
  // now c can step in and finds the ribbon
  c.send({ t: 'claim', id: 'a:1234' });
  const got = a.last('char').char;
  assert.equal(got.by, 'c');
  assert.deepEqual(got.equip, ['ribbon', 'feather']);
  // only the holder may change what it carries
  b.send({ t: 'equip', id: 'a:1234', equip: [] });
  assert.deepEqual(room.chars.get('a:1234').equip, ['ribbon', 'feather']);
});

test('trees do not walk, unknown ids are refused, disconnect frees the body', () => {
  const room = new Room({ key: 'main:3' });
  const a = client(room, 'a');
  const b = client(room, 'b');
  b.send({ t: 'claim', id: 'p:3,-2:5', def: { kind: 'piece', look: { type: 'piece', cx: 3, cz: -2, flap: 5, name: 'tree' }, x: 6, z: -4 } });
  b.send({ t: 'move', at: { x: 50, z: 50, h: 0 } });
  assert.equal(room.chars.get('p:3,-2:5').x, 6); // rooted
  b.send({ t: 'claim', id: '../../etc' });
  assert.equal(b.last('deny').reason, 'unknown');
  room.leave('b');
  assert.equal(room.chars.get('p:3,-2:5').by, null);
  assert.equal(a.last('bye').uid, 'b');
});

test('the traveller passes to whoever arrives while nobody walks it; progress is shared once', () => {
  const room = new Room({ key: 'main:4' });
  const a = client(room, 'a');
  room.leave('a');
  const b = client(room, 'b');
  assert.equal(b.last('welcome').users.find((u) => u.uid === 'b').body, 'traveller');
  const c = client(room, 'c');
  c.send({ t: 'progress', kind: 'scrap', key: '3,4', scrap: 'leaf', x: 6, z: 8 });
  c.send({ t: 'progress', kind: 'scrap', key: '3,4', scrap: 'leaf', x: 6, z: 8 });
  assert.equal(b.all('progress').length, 1);
  assert.deepEqual(room.progress.scraps['3,4'], ['leaf', 6, 8]);
  assert.equal(a.inbox.length > 0, true);
});

test('rooms persist bodies (not who holds them) to disk', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pt-rooms-'));
  const file = path.join(dir, 'room.json');
  const room = new Room({ key: 'main:5', file });
  const a = client(room, 'a');
  a.send({ t: 'equip', id: 'traveller', equip: ['lantern', 'compass'] });
  await new Promise((r) => setTimeout(r, 1200));
  const again = new Room({ key: 'main:5', file });
  assert.deepEqual(again.chars.get('traveller').equip, ['lantern', 'compass']);
  assert.equal(again.chars.get('traveller').by, null);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a dropped picture becomes a body nobody holds; then a ghost can possess and walk it', () => {
  const room = new Room({ key: 'main:6' });
  const a = client(room, 'a');
  const b = client(room, 'b');
  const look = { type: 'media', media: 'abcdefghijk1', name: 'brown bear', w: 600, h: 400, cut: 1, video: 0 };
  b.send({ t: 'drop', id: 'm:abcdefghijk1', def: { kind: 'media', look, x: 2, z: 3, h: 0 } });
  const ch = a.last('char').char;
  assert.equal(ch.kind, 'media');
  assert.equal(ch.by, null);
  assert.equal(ch.look.name, 'brown bear');
  // a drop whose id does not match its picture, or a second drop of the same id, is ignored
  const before = a.all('char').length;
  b.send({ t: 'drop', id: 'm:zzzzzzzzzzzz', def: { kind: 'media', look } });
  b.send({ t: 'drop', id: 'm:abcdefghijk1', def: { kind: 'media', look, x: 9, z: 9 } });
  assert.equal(a.all('char').length, before);
  b.send({ t: 'claim', id: 'm:abcdefghijk1' });
  assert.equal(a.last('char').char.by, 'b');
  b.send({ t: 'move', at: { x: 4, z: 5, h: 1 } });
  assert.equal(room.chars.get('m:abcdefghijk1').x, 4); // pictures walk
});
