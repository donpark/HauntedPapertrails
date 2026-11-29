// Multiplayer layer: a single-player world you share with ghosts.
//
// There is one traveller. The first player in a room walks it; everyone else arrives as a paper ghost that floats
// through everything and talks with positional voice. A ghost with enough power possesses any standing thing near it
// (E): the traveller when nobody walks it, an animal, a tree, a house, a lamp post. Q leaves the body (it stays where
// you left it, with whatever it carries, for the next ghost). 1-9 change what the body you hold carries.
//
// What is shared (server/rooms.js): who is here and what they are; every body anyone has stepped into (where it
// stands, what it carries, who holds it); the traveller's finds (scraps, lamps). The land never is: every client grows
// the same world from the seed, so a body only needs its cell / spawn key to be found again.
//
// Locally, YOUR body is always the game's own traveller-controller (camera, streaming, animals, pickups all follow
// it); possessing something changes what that controller looks like and how it moves. Every other body is a replica.
import * as THREE from 'three';
import { CONFIG } from '../core/config.js';
import { state } from '../core/state.js';
import { bus } from '../core/events.js';
import { createNet } from './net.js';
import { createVoice } from './voice.js';
import { createHud } from './hud.js';
import { createEquipmentArt } from './equipment.js';
import { makeSkin, createReplica, thingName, rigQuaternion, standingAt } from './bodies.js';
import { createMediaLibrary, prepareFile } from './media.js';

const hypot2 = (a, b) => Math.sqrt(a * a + b * b);
const kindOf = (look) => (look.type === 'animal' || look.type === 'piece' || look.type === 'media' ? look.type : 'traveller');

function identity(params) {
  const M = CONFIG.mp;
  let uid = '';
  try { uid = sessionStorage.getItem('papertrails:mp:uid') || ''; } catch { /* private mode */ }
  if (!uid) {
    uid = Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
    try { sessionStorage.setItem('papertrails:mp:uid', uid); } catch { /* private mode */ }
  }
  let h = 0;
  for (let i = 0; i < uid.length; i++) h = (h * 31 + uid.charCodeAt(i)) >>> 0;
  let name = params.get('name') || '';
  if (!name) { try { name = localStorage.getItem('papertrails:mp:name') || ''; } catch { /* private mode */ } }
  if (!name) name = M.names[h % M.names.length];
  try { localStorage.setItem('papertrails:mp:name', name); } catch { /* private mode */ }
  return { uid, name: name.slice(0, 24), color: M.colors[(h >>> 4) % M.colors.length] };
}

export function createMultiplayer({ scene, renderer, world, traveller, travellerSource, animals, follow, controls, assets, materials, lights, game, seed }) {
  const M = CONFIG.mp;
  const P = M.power;
  const params = new URLSearchParams(location.search);
  const me = identity(params);
  const uid = me.uid;
  const roomName = (params.get('room') || 'main').slice(0, 32);
  // the room server: ?server=, else one baked in at build time (VITE_MP_SERVER, e.g. for a GitHub Pages build), else
  // the page's own host (npm run dev / npm start). Only that last guess is given up on when nothing answers.
  const configured = params.get('server') || import.meta.env.VITE_MP_SERVER || '';
  const base = configured || `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${M.path}`;
  const url = `${base}${base.includes('?') ? '&' : '?'}room=${encodeURIComponent(roomName)}&seed=${seed}`;
  const mediaBase = base.split('?')[0].replace(/^ws/, 'http').replace(/\/$/, '') + '/media'; // dropped pictures, same server

  const users = new Map(); // uid -> { uid, name, color, body, at, power }
  const chars = new Map(); // id -> { id, kind, look, x, z, h, by, equip }
  const replicas = new Map(); // id (char id or 'g:<uid>') -> replica
  const rows = new Map(); // id -> equipment row
  const rustles = new Map(); // uid -> 0..1
  let myBody; // undefined: not in a room (plain single player) / null: a ghost / char id
  let power = P.start;
  let pending = null; // { id, cost } while a claim is in flight
  let dirty = true; // replicas need a re-sync
  let candidates = [];
  let pick = 0; // which of the things in reach is targeted (F cycles)
  let pickId = null;
  let candT = 0;
  let hudT = 0;
  let sendT = 0;
  let powerSentAt = 0;
  let powerSent = power;
  let t = 0;
  let applying = false;
  const lastSent = { x: NaN, z: NaN, h: NaN };

  const here = () => ({ x: +traveller.position.x.toFixed(3), z: +traveller.position.z.toFixed(3), h: +traveller.heading.toFixed(3), m: +traveller.speed.toFixed(2) });
  const net = createNet({ url, hello: () => ({ uid, name: me.name, color: me.color, power, at: here() }), giveUpAfter: configured ? 0 : 3 });
  let alone = false; // no room server here: the plain single-player game, no overlay
  const voice = createVoice({ net, myUid: () => uid });
  const hud = createHud();
  const equipArt = createEquipmentArt({ scene });
  const media = createMediaLibrary({ renderer, base: mediaBase });
  const deps = { world, animals, travellerSource, media };

  // ---- your own body ------------------------------------------------------------------------------------------------
  const local = {
    look: { type: 'traveller' },
    skin: null, // the skin worn instead of the traveller cut-out (null = the traveller itself)
    travellerSkin: makeSkin({ type: 'traveller' }, { model: traveller.model }),
    row: equipArt.row(),
    rustle: 0,
    dirX: 1,
    rigQ: new THREE.Quaternion(),
  };

  function setLocalLook(look) {
    let skin = null;
    if (look.type !== 'traveller') {
      skin = makeSkin(look, { ...deps, color: me.color });
      if (!skin) return false;
    }
    if (local.skin) { traveller.rig.remove(local.skin.object); local.skin.dispose(); }
    local.skin = skin;
    traveller.model.visible = look.type === 'traveller';
    const tu = traveller.tuning;
    tu.ghost = look.type === 'ghost';
    tu.steps = look.type !== 'ghost' && look.type !== 'piece';
    tu.rooted = look.type === 'piece';
    tu.speedMul = look.type === 'ghost' ? M.ghost.speedMul : look.type === 'animal' && animals ? animals.speedFor(look.species) : look.type === 'media' ? M.media.speedMul : 1;
    if (skin) {
      if (skin.kind === 'ghost') skin.object.traverse((o) => { o.castShadow = false; });
      traveller.rig.add(skin.object);
    }
    local.look = look;
    game.canCollect = look.type === 'traveller'; // only the traveller picks up scraps and lights lamps
    controls.clearTarget();
    return true;
  }

  /** The server says my body is now `id` (null = a ghost): put the controller there and dress it. */
  function applyMyBody(id) {
    if (id === myBody) return;
    if (id === null) {
      myBody = null;
      setLocalLook({ type: 'ghost' });
    } else {
      const c = chars.get(id);
      if (!c) return;
      const rep = replicas.get(id);
      let x = c.x; let z = c.z; let h = c.h;
      if (rep && rep.position && c.kind !== 'piece') { x = rep.position.x; z = rep.position.z; h = rep.body.heading; } // where it is drawn here
      if (!setLocalLook(c.kind === 'traveller' ? { type: 'traveller' } : c.look)) {
        hud.flash('That is too far away to reach');
        net.send('leave', { at: here() });
        myBody = null;
        setLocalLook({ type: 'ghost' });
        return;
      }
      if (rep) { rep.dispose(); replicas.delete(id); }
      myBody = id;
      const far = hypot2(x - traveller.position.x, z - traveller.position.z) > 3;
      traveller.teleport(x, z);
      traveller.setHeading(h || 0);
      if (far) follow.snap(traveller);
    }
    if (pending && pending.id === id) { power = Math.max(0, power - pending.cost); pending = null; sendPower(true); }
    dirty = true;
  }

  // ---- costs ---------------------------------------------------------------------------------------------------------
  function costOf(look) {
    if (look.type === 'traveller') return P.traveller.cost;
    if (look.type === 'animal') return Math.round(P.animal.cost + P.animal.perSpeed * (animals ? animals.speedFor(look.species) : 1));
    if (look.type === 'piece') return Math.round(P.piece.cost + P.piece.perHeight * Math.min(3, look.top || 1));
    if (look.type === 'media') return P.media.cost;
    return 0;
  }
  function drainOf(c, moving) {
    const k = P[c.kind === 'traveller' ? 'traveller' : c.kind];
    return k.hold + (moving ? k.walk : 0);
  }

  // ---- shared bodies ---------------------------------------------------------------------------------------------------
  /** A body someone has stepped into is no longer the game's own: hide the wild animal / the standing piece. */
  function displace(c) {
    if (c.kind === 'animal' && animals) animals.suppress(Number(c.id.slice(2)), true); // the id carries the spawn key
    if (c.kind === 'piece') world.setPieceHidden(c.look.cx, c.look.cz, c.look.flap, true);
  }

  function syncReplicas() {
    dirty = false;
    const want = new Set();
    for (const c of chars.values()) if (c.id !== myBody) want.add(c.id);
    for (const u of users.values()) if (u.uid !== uid && !u.body) want.add('g:' + u.uid);
    for (const [id, r] of replicas) {
      if (want.has(id)) continue;
      r.dispose(); replicas.delete(id);
      const row = rows.get(id); if (row) { row.dispose(); rows.delete(id); }
    }
    for (const id of want) {
      if (replicas.has(id)) continue;
      const ghost = id.startsWith('g:');
      const c = ghost ? null : chars.get(id);
      const u = ghost ? users.get(id.slice(2)) : null;
      const look = ghost ? { type: 'ghost' } : c.kind === 'traveller' ? { type: 'traveller' } : c.look;
      replicas.set(id, createReplica({ id, look, deps: { ...deps, color: u ? u.color : '#888' }, scene, assets, world, materials }));
      if (!ghost) rows.set(id, equipArt.row());
    }
  }

  /** Where a replica should be: its holder's live position, or where it was left. */
  function targetOf(id) {
    if (id.startsWith('g:')) { const u = users.get(id.slice(2)); return u ? { at: u.at, holder: u } : null; }
    const c = chars.get(id);
    if (!c) return null;
    const holder = c.by ? users.get(c.by) : null;
    if (c.kind === 'piece') return { at: c, holder, c };
    return { at: holder && holder.at ? holder.at : c, holder, c };
  }

  // ---- possession ------------------------------------------------------------------------------------------------------
  function findCandidates() {
    const p = traveller.position; const R = M.reach;
    const out = [];
    for (const c of chars.values()) {
      if (c.id === myBody) continue;
      const r = replicas.get(c.id);
      if (!r || !r.shown) continue; // not drawn here (its tile is down)
      const pos = r.position;
      const d = hypot2(pos.x - p.x, pos.z - p.z) - (c.kind === 'piece' ? Math.min(0.5, (c.look.w || 0.3) / 2) - M.pieceBias : 0);
      if (d <= R) out.push({ id: c.id, d, look: c.kind === 'traveller' ? { type: 'traveller' } : c.look, by: c.by, x: pos.x, z: pos.z, w: c.kind === 'piece' ? c.look.w || 0.4 : 0.3, y: pos.y });
    }
    if (animals) {
      for (const a of animals.near(p.x, p.z, R)) {
        const id = 'a:' + a.key;
        if (chars.has(id)) continue;
        out.push({ id, d: a.d, look: { type: 'animal', species: a.species, art: a.art, key: a.key }, x: a.x, z: a.z, h: a.face < 0 ? -Math.PI / 2 : Math.PI / 2, w: 0.3, y: a.y });
      }
    }
    for (const pc of world.piecesNear(p.x, p.z, R)) {
      const id = `p:${pc.cx},${pc.cz}:${pc.flap}`;
      if (chars.has(id)) continue;
      out.push({ id, d: pc.d + M.pieceBias, look: { type: 'piece', cx: pc.cx, cz: pc.cz, flap: pc.flap, name: pc.name, model: pc.model, top: +pc.top.toFixed(2), w: +pc.w.toFixed(2) }, x: pc.x, z: pc.z, h: 0, w: pc.w, y: pc.y });
    }
    out.sort((a, b) => a.d - b.d);
    return out;
  }

  function possess() {
    if (myBody === undefined) { hud.flash('Not connected to a room'); return; }
    if (myBody !== null) { hud.flash('Only a ghost can possess: press Q to leave your body first'); return; }
    if (pending) return;
    const c = candidates[pick];
    if (!c) { hud.flash('Nothing within reach: float closer to something'); return; }
    if (c.by && c.by !== uid) { const u = users.get(c.by); hud.flash(`${u ? u.name : 'Someone'} is already in ${thingName(c.look)}`); return; }
    const cost = costOf(c.look);
    if (power < cost) { hud.flash(`${thingName(c.look)} needs ${cost} power (you have ${Math.floor(power)})`); return; }
    pending = { id: c.id, cost };
    setTimeout(() => { if (pending && pending.id === c.id) pending = null; }, 4000);
    net.send('claim', { id: c.id, power: Math.max(0, power - cost), def: chars.has(c.id) ? undefined : { kind: kindOf(c.look), look: c.look, x: c.x, z: c.z, h: c.h || 0 } });
  }

  function leaveBody(reason) {
    if (!myBody) return;
    const c = chars.get(myBody);
    sendMove(true);
    net.send('leave', { at: here() });
    if (c) { c.by = null; if (c.kind !== 'piece') { c.x = traveller.position.x; c.z = traveller.position.z; c.h = traveller.heading; } }
    applyMyBody(null);
    if (reason) hud.flash(reason);
  }

  function toggleItem(i) {
    const it = M.items[i];
    if (!it) return;
    if (!myBody) { hud.flash('A ghost carries nothing: possess something first'); return; }
    const c = chars.get(myBody);
    if (!c) return;
    const has = c.equip.includes(it.id);
    if (!has && c.equip.length >= M.maxEquip) { hud.flash(`${thingName(c.kind === 'traveller' ? { type: 'traveller' } : c.look)} can carry ${M.maxEquip} things at most`); return; }
    c.equip = has ? c.equip.filter((e) => e !== it.id) : [...c.equip, it.id];
    net.send('equip', { id: c.id, equip: c.equip });
  }

  function rustle() {
    local.rustle = 1;
    net.send('act', { kind: 'rustle' });
  }

  // ---- network --------------------------------------------------------------------------------------------------------
  function sendMove(force = false) {
    if (!net.open || myBody === undefined) return;
    const p = traveller.position; const h = traveller.heading;
    const moved = !(hypot2(p.x - lastSent.x, p.z - lastSent.z) < 0.005) || Math.abs(h - lastSent.h) > 0.02;
    if (!force && !(moved && sendT <= 0) && sendT > -1) return;
    lastSent.x = p.x; lastSent.z = p.z; lastSent.h = h;
    sendT = 1 / M.sendHz;
    net.send('move', { at: here() });
  }
  function sendPower(force = false) {
    if (!force && (Math.abs(power - powerSent) < 2 || t - powerSentAt < 2)) return;
    powerSent = power; powerSentAt = t;
    net.send('power', { power: Math.round(power) });
  }

  function applyProgress(kind, key, v) {
    applying = true;
    try {
      if (kind === 'lantern') game.progress.light(key, v[0] || 0, v[1] || 0);
      else game.progress.collect(key, v[0], v[1] || 0, v[2] || 0);
    } finally { applying = false; }
  }
  bus.on('game:collect', (e) => { if (!applying) net.send('progress', { kind: 'scrap', key: e.key, scrap: e.kind, x: e.x, z: e.z }); });
  bus.on('game:lantern', (e) => { if (!applying) net.send('progress', { kind: 'lantern', key: e.key, x: e.x, z: e.z }); });

  net.on('alone', () => {
    alone = true;
    hud.hide();
    hud.flash('Playing alone: no room server here (add ?server=wss://host/mp)');
  });
  net.on('welcome', (m) => {
    if (alone) { alone = false; hud.show(); }
    for (const r of replicas.values()) r.dispose();
    for (const row of rows.values()) row.dispose();
    replicas.clear(); rows.clear(); users.clear(); chars.clear();
    for (const u of m.users) users.set(u.uid, u);
    for (const c of m.chars) { chars.set(c.id, c); displace(c); }
    for (const [k, v] of Object.entries(m.progress.scraps || {})) if (Array.isArray(v)) applyProgress('scrap', k, v);
    for (const [k, v] of Object.entries(m.progress.lanterns || {})) if (Array.isArray(v)) applyProgress('lantern', k, v);
    const mine = users.get(uid);
    const body = mine ? mine.body : null;
    myBody = undefined;
    if (body) applyMyBody(body);
    else {
      // a ghost: appear a step away from the traveller, wherever it is
      const tr = chars.get('traveller');
      myBody = null;
      setLocalLook({ type: 'ghost' });
      if (tr) { traveller.teleport(tr.x + 0.7, tr.z + 0.5); follow.snap(traveller); }
      hud.flash(tr && tr.by ? `You are a ghost. ${users.get(tr.by)?.name || 'Someone'} walks the traveller.` : 'You are a ghost.');
    }
    for (const u of users.values()) if (u.uid !== uid) voice.connect(u.uid);
    dirty = true;
  });
  net.on('user', ({ user }) => {
    const prev = users.get(user.uid);
    users.set(user.uid, { ...(prev || {}), ...user });
    if (user.uid === uid) applyMyBody(user.body);
    else if (!prev) { voice.connect(user.uid); hud.flash(`${user.name} arrived as ${user.body ? thingName({ type: 'traveller' }) : 'a ghost'}`); }
    dirty = true;
  });
  net.on('bye', ({ uid: who }) => {
    const u = users.get(who);
    users.delete(who);
    voice.drop(who);
    if (u) hud.flash(`${u.name} left`);
    dirty = true;
  });
  net.on('move', ({ uid: who, at }) => {
    const u = users.get(who);
    if (!u) return;
    u.at = at;
    const c = u.body ? chars.get(u.body) : null;
    if (c && c.by === who && c.kind !== 'piece') { c.x = at.x; c.z = at.z; c.h = at.h; }
  });
  net.on('char', ({ char }) => {
    const prev = chars.get(char.id);
    chars.set(char.id, char);
    if (!prev) displace(char);
    if (char.id === myBody && char.by !== uid) applyMyBody(null); // lost it (should not happen: the server keeps holds)
    dirty = true;
  });
  net.on('deny', ({ id, reason, by }) => {
    if (pending && pending.id === id) pending = null;
    hud.flash(reason === 'taken' ? `${by || 'Someone'} is already in it` : reason === 'full' ? 'This world holds no more possessed things' : 'That cannot be possessed');
  });
  net.on('power', ({ uid: who, power: pw }) => { const u = users.get(who); if (u) u.power = pw; });
  net.on('act', ({ uid: who, kind }) => { if (kind === 'rustle') rustles.set(who, 1); });
  net.on('progress', (m) => applyProgress(m.kind, m.key, m.kind === 'lantern' ? [m.x, m.z] : [m.scrap, m.x, m.z]));

  // ---- input -----------------------------------------------------------------------------------------------------------
  const start = () => voice.start(); // audio may only start on a gesture: the first click / key also asks for the mic
  window.addEventListener('pointerdown', start, { passive: true });
  window.addEventListener('keydown', (e) => {
    start();
    if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || (game.modal && game.modal())) return;
    if (e.code === 'KeyE') possess();
    else if (e.code === 'KeyQ') { if (myBody) leaveBody(); else if (myBody === null) hud.flash('You are already a ghost'); }
    else if (e.code === 'KeyR') rustle();
    else if (e.code === 'KeyU') picker.click();
    else if (e.code === 'KeyF') { if (candidates.length > 1) { pick = (pick + 1) % candidates.length; pickId = candidates[pick].id; } }
    else if (e.code === 'KeyT') { const on = voice.toggleMic(); hud.flash(voice.micState === 'on' ? (on ? 'Microphone on' : 'Microphone muted') : 'Asking for the microphone'); }
    else if (e.code === 'KeyH') hud.toggle();
    else if (/^Digit[1-9]$/.test(e.code)) toggleItem(+e.code.slice(5) - 1);
  });

  // ---- dropping pictures and clips: drag files onto the page, or U for a file picker ---------------------------------
  const picker = document.createElement('input');
  picker.type = 'file'; picker.accept = 'image/*,video/*'; picker.multiple = true; picker.style.display = 'none';
  document.body.appendChild(picker);
  picker.onchange = () => { addFiles([...picker.files], null); picker.value = ''; };
  const hasFiles = (e) => e.dataTransfer && [...(e.dataTransfer.types || [])].includes('Files');
  window.addEventListener('dragover', (e) => { if (hasFiles(e)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } });
  window.addEventListener('drop', (e) => { if (!hasFiles(e)) return; e.preventDefault(); addFiles([...e.dataTransfer.files], e); });
  const _ray = new THREE.Raycaster();
  const _ndc = new THREE.Vector2();
  const _ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const _hit = new THREE.Vector3();
  /** Where a dropped file stands: the page under the pointer (when it is near you), else a step in front of you. */
  function dropPoint(ev, i) {
    const p = traveller.position;
    if (ev) {
      _ndc.set((ev.clientX / window.innerWidth) * 2 - 1, -(ev.clientY / window.innerHeight) * 2 + 1);
      _ray.setFromCamera(_ndc, follow.camera);
      if (_ray.ray.intersectPlane(_ground, _hit) && Math.hypot(_hit.x - p.x, _hit.z - p.z) < 8) return { x: _hit.x + i * 0.5, z: _hit.z };
    }
    const md = traveller.moveDir;
    return { x: p.x + md.x * 0.7 + i * 0.5, z: p.z + md.z * 0.7 };
  }
  async function addFiles(files, ev) {
    if (!net.open || myBody === undefined) { hud.flash('Dropping pictures needs a room server'); return; }
    let i = 0;
    for (const f of files) {
      try {
        hud.flash(`Cutting out ${f.name} …`);
        const prep = await prepareFile(f);
        const id = await media.upload(prep);
        const at = dropPoint(ev, i++);
        const look = { type: 'media', media: id, name: prep.name, w: prep.w, h: prep.h, cut: prep.cut ? 1 : 0, video: prep.kind === 'video' ? 1 : 0 };
        net.send('drop', { id: 'm:' + id, def: { kind: 'media', look, x: at.x, z: at.z, h: 0 } });
        hud.flash(`${thingName(look)} popped up${myBody === null ? ' — E to possess it' : ' — leave your body (Q) to possess it'}`);
      } catch (err) { hud.flash(err.message || String(err)); }
    }
  }

  // ---- candidate ring -------------------------------------------------------------------------------------------------
  const ringGeo = new THREE.RingGeometry(0.86, 1, 48);
  ringGeo.rotateX(-Math.PI / 2);
  const ring = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: me.color, transparent: true, opacity: 0.7, depthWrite: false }));
  ring.name = 'mp-target';
  ring.renderOrder = 3;
  ring.visible = false;
  scene.add(ring);

  // ---- per frame ----------------------------------------------------------------------------------------------------------
  const _v = new THREE.Vector3();
  const skinState = { t: 0, moving: false, phase: 0, dirX: 1, talk: 0, rustle: 0, rigQ: local.rigQ };
  function project(x, y, z) {
    _v.set(x, y, z).project(follow.camera);
    if (_v.z > 1 || _v.x < -1.1 || _v.x > 1.1 || _v.y < -1.1 || _v.y > 1.1) return null;
    return [((_v.x + 1) / 2) * window.innerWidth, ((1 - _v.y) / 2) * window.innerHeight];
  }
  function whatIs(u) {
    if (!u.body) return 'a ghost';
    const c = chars.get(u.body);
    return c ? thingName(c.kind === 'traveller' ? { type: 'traveller' } : c.look) : '…';
  }

  function update(dt) {
    t += dt;
    const p = traveller.position;
    const myChar = myBody ? chars.get(myBody) : null;

    // power: refills as a ghost, drains in a body (the traveller is free to hold)
    if (myBody === null) power = Math.min(P.max, power + P.regen * dt);
    else if (myChar) {
      power = Math.max(0, power - drainOf(myChar, traveller.speed > 0.12) * dt);
      if (power <= 0 && myChar.kind !== 'traveller') leaveBody(`Out of power: you slip out of ${thingName(myChar.look)}`);
    }
    sendPower();

    // your body: dress, animate, lantern, equipment
    const moving = traveller.speed > 0.12;
    if (moving && Math.abs(traveller.moveDir.x) > 0.2) local.dirX = traveller.moveDir.x;
    skinState.t = t; skinState.moving = moving; skinState.phase = traveller.gait.phase; skinState.dirX = local.dirX;
    skinState.talk = voice.levelFor(uid); skinState.rustle = local.rustle;
    rigQuaternion(traveller, local.rigQ);
    (local.skin || local.travellerSkin).update(dt, skinState);
    local.rustle = Math.max(0, local.rustle - dt / 1.2);
    const equip = myChar ? myChar.equip : null;
    const lantern = myBody === undefined ? true : !!(equip && equip.includes('lantern'));
    local.travellerSkin.setLantern(lantern);
    if (!lantern) lights.lantern.intensity = 0;
    const myH = local.skin ? local.skin.height : CONFIG.TRAVELLER_HEIGHT;
    local.row.set(equip || []);
    local.row.place(p.x, p.y + myH + 0.12, p.z, state.listener.rightX, state.listener.rightZ, t, !!equip);
    if (myChar && myChar.kind !== 'piece') { myChar.x = p.x; myChar.z = p.z; myChar.h = traveller.heading; }

    sendT -= dt;
    sendMove();

    // what a ghost could possess
    candT -= dt;
    if (candT <= 0) {
      candT = 0.12;
      candidates = myBody === null ? findCandidates() : [];
      pick = pickId ? Math.max(0, candidates.findIndex((c) => c.id === pickId)) : 0;
      if (!candidates[pick] || candidates[pick].id !== pickId) { pick = 0; pickId = null; }
    }
    const cand = candidates[pick];
    if (cand && myBody === null) {
      const r = Math.max(0.14, Math.min(0.7, cand.w / 2 + 0.08));
      ring.visible = true;
      ring.position.set(cand.x, (world.heightAt(cand.x, cand.z) || 0) + 0.012, cand.z);
      ring.scale.setScalar(r * (1 + 0.06 * Math.sin(t * 5)));
      const cost = costOf(cand.look);
      const holder = cand.by && cand.by !== uid ? users.get(cand.by) : null;
      const more = candidates.length > 1 ? `   (F: next of ${candidates.length})` : '';
      hud.prompt((holder ? `${holder.name} is in ${thingName(cand.look)}` : power >= cost ? `E — possess ${thingName(cand.look)} · ${cost} power` : `${thingName(cand.look)} needs ${cost} power`) + more);
    } else {
      ring.visible = false;
      if (myChar && myChar.kind !== 'traveller') hud.prompt(`Q — leave ${thingName(myChar.look)}`);
      else hud.prompt(myBody === null ? 'drift close to something to possess it' : '');
    }

    // everyone else
    if (dirty) syncReplicas();
    for (const [uidR, v] of rustles) { const n = v - dt / 1.2; if (n <= 0) rustles.delete(uidR); else rustles.set(uidR, n); }
    for (const [id, r] of replicas) {
      const tg = targetOf(id);
      if (!tg || !tg.at) continue;
      const ghost = id.startsWith('g:');
      const d = hypot2(tg.at.x - p.x, tg.at.z - p.z);
      const want = d < 18 && (ghost || standingAt(world, tg.at.x, tg.at.z));
      const talk = tg.holder ? voice.levelFor(tg.holder.uid) : 0;
      const rs = tg.holder ? rustles.get(tg.holder.uid) || 0 : 0;
      r.update(dt, t, tg.at, want, talk, rs);
      const pos = r.position;
      if (!pos) continue;
      if (tg.c) {
        r.setLantern(tg.c.equip.includes('lantern'));
        const row = rows.get(id);
        if (row) { row.set(tg.c.equip); row.place(pos.x, pos.y + r.height + 0.12, pos.z, state.listener.rightX, state.listener.rightZ, t, r.shown); }
      }
      if (tg.holder && r.shown) {
        const s = project(pos.x, pos.y + r.height + (tg.c && tg.c.equip.length ? 0.32 : 0.16), pos.z);
        if (s) hud.place(id, tg.holder.name, tg.holder.color, s[0], s[1], talk);
      }
    }
    hud.sweep();

    // voices: each remote player speaks from their body (or ghost); you listen from yours
    const mouth = M.voice.mouth;
    voice.update(dt, { x: p.x, y: p.y + mouth, z: p.z, rightX: state.listener.rightX, rightZ: state.listener.rightZ }, (who) => {
      const u = users.get(who);
      if (!u) return null;
      const r = replicas.get(u.body ? u.body : 'g:' + who);
      const q = r && r.position ? r.position : u.at;
      return q ? { x: q.x, y: (q.y || 0) + mouth, z: q.z } : null;
    });

    hudT -= dt;
    if (hudT <= 0 && !alone) {
      hudT = 0.12;
      const list = [...users.values()].sort((a, b) => (a.uid === uid ? -1 : b.uid === uid ? 1 : a.name.localeCompare(b.name)));
      hud.render({
        room: `${roomName} · seed ${seed}`, me: uid, connected: net.open, power, max: P.max, micState: voice.micState, micOn: voice.micOn,
        equip, users: (list.length ? list : [{ uid, name: me.name, color: me.color, body: 'traveller' }]).map((u) => ({ uid: u.uid, name: u.name, color: u.color, what: users.size ? whatIs(u) : 'the traveller (offline)', talk: voice.levelFor(u.uid) })),
      });
    }
  }

  const api = {
    update,
    // checks / console
    get uid() { return uid; },
    get name() { return me.name; },
    get body() { return myBody; },
    get power() { return power; },
    set power(v) { power = Math.max(0, Math.min(P.max, v)); },
    get connected() { return net.open; },
    get alone() { return alone; },
    users: () => [...users.values()].map(({ uid: u, name, color, body, at, power: pw }) => ({ uid: u, name, color, body, at, power: pw })),
    chars: () => [...chars.values()].map((c) => ({ ...c })),
    candidates: () => candidates.map((c) => ({ id: c.id, what: thingName(c.look), d: +c.d.toFixed(2), cost: costOf(c.look) })),
    get target() { return candidates[pick] ? candidates[pick].id : null; },
    /** checks: aim at a thing in reach by id (what F does, without cycling). */
    aim(id) { const i = candidates.findIndex((c) => c.id === id); if (i >= 0) { pick = i; pickId = id; } return i >= 0; },
    replicas: () => [...replicas.values()].map((r) => ({ id: r.id, type: r.look.type, shown: r.shown, at: r.position ? [+r.position.x.toFixed(2), +r.position.z.toFixed(2)] : null })),
    voice: () => voice.stats(),
    _replicas: replicas, // console debugging
    possess, leave: () => leaveBody(), toggleItem, rustle,
    dispose() { net.close(); voice.dispose(); },
  };
  return api;
}
