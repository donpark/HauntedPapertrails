// What a body carries, drawn as small cut-paper icons floating in a row over its head (game_icons atlas).
import * as THREE from 'three';
import { CONFIG } from '../core/config.js';

export function createEquipmentArt({ scene }) {
  const M = CONFIG.mp;
  const mats = new Map(); // item id -> SpriteMaterial
  const aspect = new Map(); // item id -> width / height of its icon
  let ready = false;
  (async () => {
    try {
      const json = await (await fetch('./textures/art/game_icons.json')).json();
      const base = await new THREE.TextureLoader().loadAsync('./textures/art/game_icons.png');
      base.colorSpace = THREE.SRGBColorSpace;
      const [W, H] = json.size;
      for (const it of M.items) {
        const r = json.icons[it.icon];
        if (!r) continue;
        const t = base.clone();
        t.repeat.set(r.w / W, r.h / H);
        t.offset.set(r.x / W, 1 - (r.y + r.h) / H);
        t.needsUpdate = true;
        mats.set(it.id, new THREE.SpriteMaterial({ map: t, transparent: true, alphaTest: 0.1, depthWrite: false }));
        aspect.set(it.id, r.w / r.h);
      }
      ready = true;
    } catch (err) { console.warn('[mp] no icon sheet:', err.message); }
  })();

  /** A row of icons for one body. set(list) when its equipment changes, place(x, y, z, rightX, rightZ) every frame. */
  function row() {
    const group = new THREE.Group();
    group.name = 'equipment';
    scene.add(group);
    let shown = '';
    let want = [];
    function rebuild() {
      for (const c of [...group.children]) group.remove(c);
      want.forEach((id) => {
        const m = mats.get(id);
        if (!m) return;
        const sp = new THREE.Sprite(m);
        const a = aspect.get(id) || 1; // the longer side is iconSize (the ribbon is wide, the pin tall)
        sp.scale.set(a >= 1 ? M.iconSize : M.iconSize * a, a >= 1 ? M.iconSize / a : M.iconSize, 1);
        sp.renderOrder = 6;
        group.add(sp);
      });
      shown = want.join(',');
    }
    return {
      group,
      set(list) { want = (list || []).slice(); if (ready && want.join(',') !== shown) rebuild(); },
      place(x, y, z, rx, rz, t, visible) {
        if (ready && want.join(',') !== shown) rebuild();
        group.visible = visible && group.children.length > 0;
        if (!group.visible) return;
        group.position.set(x, y, z);
        let w = 0;
        for (const sp of group.children) w += sp.scale.x + M.iconSize * 0.12;
        let o = -w / 2;
        group.children.forEach((sp, i) => {
          const c = o + sp.scale.x / 2 + M.iconSize * 0.06;
          o += sp.scale.x + M.iconSize * 0.12;
          sp.position.set(rx * c, sp.scale.y / 2 + Math.sin(t * 2 + i * 1.7) * 0.012, rz * c);
        });
      },
      dispose() { scene.remove(group); },
    };
  }
  return { row, get ready() { return ready; } };
}
