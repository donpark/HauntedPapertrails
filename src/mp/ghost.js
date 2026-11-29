// A player's ghost: a cut-paper sheet ghost, drawn once on a canvas, its rim inked in the player's colour.
// It floats a little above the page, bobs, never casts a shadow and always faces the camera.
import * as THREE from 'three';
import { CONFIG } from '../core/config.js';

function drawGhost(color) {
  const W = 128; const H = 160;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d');
  const shape = () => {
    g.beginPath();
    g.moveTo(14, 150);
    g.lineTo(14, 62);
    g.bezierCurveTo(14, 18, 114, 18, 114, 62);
    g.lineTo(114, 150);
    // a scalloped hem, like scissors went round three coins
    for (let i = 0; i < 4; i++) { const x0 = 114 - i * 25; g.quadraticCurveTo(x0 - 12.5, 132, x0 - 25, 150); }
    g.closePath();
  };
  shape();
  g.fillStyle = '#f6efe2';
  g.fill();
  // paper fibre: a few faint strokes
  g.save(); g.clip();
  g.globalAlpha = 0.08; g.strokeStyle = '#7a6040';
  for (let i = 0; i < 40; i++) { const y = (i * 37) % H; g.beginPath(); g.moveTo(0, y); g.lineTo(W, y + ((i * 13) % 9) - 4); g.stroke(); }
  g.restore();
  shape();
  g.lineWidth = 6; g.strokeStyle = color; g.stroke();
  // eyes and a small mouth
  g.fillStyle = '#3a2618';
  g.beginPath(); g.ellipse(48, 70, 8, 12, 0, 0, Math.PI * 2); g.fill();
  g.beginPath(); g.ellipse(80, 70, 8, 12, 0, 0, Math.PI * 2); g.fill();
  g.beginPath(); g.ellipse(64, 98, 7, 5, 0, 0, Math.PI * 2); g.fill();
  g.globalAlpha = 0.25; g.fillStyle = color;
  g.beginPath(); g.ellipse(36, 88, 8, 5, 0, 0, Math.PI * 2); g.fill();
  g.beginPath(); g.ellipse(92, 88, 8, 5, 0, 0, Math.PI * 2); g.fill();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** { object, height, update(dt, t, dirX, talk) } */
export function makeGhost(color) {
  const G = CONFIG.mp.ghost;
  const tex = drawGhost(color);
  const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: G.opacity, alphaTest: 0.02, side: THREE.DoubleSide, depthWrite: false });
  const geo = new THREE.PlaneGeometry(G.width, G.height);
  geo.translate(0, G.height / 2, 0);
  const card = new THREE.Mesh(geo, mat);
  card.name = 'ghost-card';
  card.renderOrder = 5;
  const root = new THREE.Group();
  root.name = 'ghost';
  root.add(card);
  let left = false;
  return {
    object: root,
    height: G.height + G.float,
    update(dt, t, dirX, talk = 0) {
      if (dirX < -0.2) left = true; else if (dirX > 0.2) left = false;
      card.position.y = G.float + Math.sin(t * 2.1) * G.bob + talk * 0.05 * Math.abs(Math.sin(t * 16));
      card.rotation.z = Math.sin(t * 1.3) * 0.06;
      card.scale.x = left ? -1 : 1;
    },
    dispose() { geo.dispose(); mat.dispose(); tex.dispose(); },
  };
}
