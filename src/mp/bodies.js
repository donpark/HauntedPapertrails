// Bodies a player can be: the traveller, a ghost, an animal card, a standing piece (tree, house, lamp ...).
//
// A "skin" is what a body looks like: { object, height, update(dt, s), dispose() } where s = { t, moving, phase, dirX,
// talk, rustle, rigQ }. The traveller skin animates its own limbs through the walk cycle; every other skin keeps
// facing the camera (as the game's animals and cut-out cards do) and adds its own small motion.
//
// A "replica" is a body someone else holds, or nobody holds: a traveller-controller (player/traveller.js) in
// kinematic mode, wearing a skin, driven from the network with follow().
import * as THREE from 'three';
import { CONFIG, TILE_SIZE } from '../core/config.js';
import { createTraveller } from '../player/traveller.js';
import { makeGhost } from './ghost.js';

const _q = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _e = new THREE.Euler();
const UP = new THREE.Vector3(0, 1, 0);

/** Readable name of a thing: 'snow_hare' -> 'snow hare', 'house_b_front_1' -> 'house'. */
export function thingName(look) {
  if (!look) return 'something';
  if (look.type === 'traveller') return 'the traveller';
  if (look.type === 'ghost') return 'a ghost';
  if (look.type === 'media') { const n = String(look.name || 'picture'); return /[^s]s$/.test(n) ? 'some ' + n : (/^[aeiou]/.test(n) ? 'an ' : 'a ') + n; }
  const raw = String(look.type === 'animal' ? look.species : look.name || 'thing');
  const n = raw.replace(/(_(\d+|g\d+|x[bf]|[a-c]|front|back|side|rear|roof|left|right|top|base))+$/g, '').replace(/_/g, ' ').trim() || raw;
  if (/[^s]s$/.test(n)) return 'some ' + n; // flowers, crates, reeds
  return (/^[aeiou]/.test(n) ? 'an ' : 'a ') + n;
}

/** Camera-facing skins: undo the body's heading and the rig's lean so the card stays square to the lens. */
function faceCamera(object, rigQ, swayZ = 0, swayX = 0) {
  object.quaternion.copy(rigQ).invert();
  if (swayZ || swayX) { _e.set(swayX, 0, swayZ); _q2.setFromEuler(_e); object.quaternion.multiply(_q2); }
}

/** The world quaternion of a body's rig (group heading x rig lean / roll / twist), without waiting for a render. */
export function rigQuaternion(body, out) {
  _q.setFromAxisAngle(UP, body.heading);
  out.setFromEuler(body.rig.rotation);
  return out.premultiply(_q);
}

/**
 * Build a skin for a look. deps: { world, animals, travellerSource, color }.
 * Returns null when it cannot be built yet (a piece whose tile is not up here).
 */
export function makeSkin(look, deps) {
  if (look.type === 'ghost') {
    const g = makeGhost(deps.color || '#888');
    return { kind: 'ghost', object: g.object, height: g.height, update(dt, s) { faceCamera(g.object, s.rigQ); g.update(dt, s.t, s.dirX, s.talk); }, dispose: g.dispose };
  }
  if (look.type === 'traveller') {
    const model = deps.model || deps.travellerSource.clone(true);
    const lantern = findLantern(model);
    return {
      kind: 'traveller', object: model, height: CONFIG.TRAVELLER_HEIGHT, lantern,
      update(dt, s) { model.position.y = s.talk * 0.035 * Math.abs(Math.sin(s.t * 15)) + (s.rustle > 0 ? Math.abs(Math.sin(s.t * 9)) * 0.06 * s.rustle : 0); },
      setLantern(on) { if (lantern) lantern.visible = on; },
      dispose() {},
    };
  }
  if (look.type === 'animal') {
    const card = deps.animals && deps.animals.makeCard(look.species, look.art);
    if (!card) return null;
    return {
      kind: 'animal', object: card.object, height: card.height,
      update(dt, s) {
        const talkHop = s.talk * 0.04 * Math.abs(Math.sin(s.t * 14)) + (s.rustle > 0 ? Math.abs(Math.sin(s.t * 10)) * 0.08 * s.rustle : 0);
        card.update(s.moving, s.phase, s.dirX, 1);
        faceCamera(card.object, s.rigQ, Math.sin(s.t * 16) * 0.05 * s.talk);
        card.object.position.y = talkHop;
      },
      dispose: card.dispose,
    };
  }
  if (look.type === 'media') {
    // a dropped picture: a paper card that faces the lens, turns round (mirrors) to walk the other way and hops
    const card = deps.media && deps.media.card(look);
    if (!card) return null;
    let left = false;
    return {
      kind: 'media', object: card.object, height: card.height,
      update(dt, s) {
        if (s.dirX < -0.2) left = true; else if (s.dirX > 0.2) left = false;
        faceCamera(card.object, s.rigQ, Math.sin(s.t * 16) * 0.04 * s.talk + (s.rustle > 0 ? Math.sin(s.t * 12) * 0.08 * s.rustle : 0));
        card.object.scale.x = left ? -1 : 1;
        card.card.position.y = (s.moving ? Math.abs(Math.sin(s.phase)) * 0.035 : 0) + s.talk * 0.03 * Math.abs(Math.sin(s.t * 14));
        if (card.video && card.video.paused) card.video.play().catch(() => {});
      },
      dispose() {
        card.object.traverse((o) => { if (o.geometry) o.geometry.dispose(); [].concat(o.material || []).forEach((m) => { if (m.map) m.map.dispose(); m.dispose(); }); });
        if (card.video) card.video.pause();
      },
    };
  }
  if (look.type === 'piece') {
    const rep = deps.world.pieceReplica(look.cx, look.cz, look.flap);
    if (!rep) return null;
    const top = rep.top || 1;
    return {
      kind: 'piece', object: rep.object, height: top,
      update(dt, s) {
        // rooted: it cannot walk, but it rustles when its player talks or presses R, about its foot
        const a = (s.talk * 0.05 + s.rustle * 0.07) / Math.max(0.6, top);
        faceCamera(rep.object, s.rigQ, Math.sin(s.t * 11) * a, Math.sin(s.t * 7.3) * a * 0.4); // the drawn yaw is in its meshes' matrices
      },
      dispose() {},
    };
  }
  return null;
}

function findLantern(model) {
  let hit = null;
  model.traverse((o) => { if (!hit && /(^|_)lantern$/i.test(String(o.name || '').replace(/^.*__/, ''))) hit = o; });
  return hit;
}

/** Is the tile under world (x, z) standing (so a body there is drawn, like the game's animals)? */
export function standingAt(world, x, z) {
  const r = world.tileRecord(Math.round(x / TILE_SIZE), Math.round(z / TILE_SIZE));
  return r !== null && r.shown && r.fold.target === 1;
}

/**
 * A body someone else holds (or nobody does). update(dt, t, target, want, talk, rustle, equip) every frame.
 * id: char id or 'g:<uid>' for a ghost.
 */
export function createReplica({ id, look, deps, scene, assets, world, materials }) {
  let skin = null;
  let body = null;
  let s = 0; // pop-up progress 0..1, like the animals' cards springing up
  let retry = 0;
  let dirX = 1;
  const state = { t: 0, moving: false, phase: 0, dirX: 1, talk: 0, rustle: 0, rigQ: new THREE.Quaternion() };
  let placed = false;

  function build(target) {
    skin = makeSkin(look, deps);
    if (!skin) return false;
    const holder = skin.kind === 'traveller' ? skin.object : new THREE.Group().add(skin.object);
    body = createTraveller({ scene, assets, world, materials, model: holder, collide: false, localSpeed: false, name: 'replica:' + id });
    body.teleport(target.x, target.z);
    body.setHeading(target.h || 0);
    body.group.visible = false;
    body.group.scale.setScalar(0.001);
    if (skin.kind === 'ghost') { body.group.traverse((o) => { o.castShadow = false; }); body.tuning.steps = false; }
    placed = true;
    return true;
  }

  return {
    id,
    look,
    get body() { return body; },
    get skin() { return skin; },
    get height() { return skin ? skin.height : 0.5; },
    get position() { return body ? body.position : null; },
    get shown() { return !!body && body.group.visible; },
    update(dt, t, target, want, talk, rustle) {
      if (!body) {
        retry -= dt;
        if (retry > 0 || !want) return;
        retry = 0.5;
        if (!build(target)) return;
      }
      if (look.type === 'piece') { body.teleport(target.x, target.z); } // rooted
      else body.follow(dt, target.x, target.z, target.h || 0);
      const k = want ? Math.min(1, s + dt * 4) : Math.max(0, s - dt * 5);
      s = k;
      const u = s - 1;
      body.group.scale.setScalar(Math.max(0.001, s >= 1 ? 1 : 1 + 2.4 * u * u * u + 1.4 * u * u));
      body.group.visible = s > 0.01;
      const moving = body.speed > 0.12;
      if (moving && Math.abs(body.moveDir.x) > 0.2) dirX = body.moveDir.x;
      state.t = t; state.moving = moving; state.phase = body.gait.phase; state.dirX = dirX; state.talk = talk; state.rustle = rustle;
      rigQuaternion(body, state.rigQ);
      skin.update(dt, state);
    },
    setLantern(on) { if (skin && skin.setLantern) skin.setLantern(on); },
    dispose() {
      if (body) body.dispose();
      if (skin) skin.dispose();
      body = null; skin = null; placed = false;
    },
    get placed() { return placed; },
  };
}
