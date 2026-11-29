// Pictures and clips dropped onto the page become paper bodies anyone can possess: drop a photo of a bear, float
// over to it as a ghost, press E, and walk the bear. (After PopUpRogue's user pop-ups, on xikhar's papercraft kit.)
//
//  - a picture with a transparent background is die-cut along its own outline, with a white border;
//  - a picture on a plain background (a studio shot, a sticker on white) has that background cut away first;
//  - any other picture, and every clip, is a photo print on white card; a clip plays on the card.
// The browser shrinks a picture before it is uploaded to the room server (server/media.js); every player then fetches
// it by id and cuts the same card.
import * as THREE from 'three';
import { CONFIG } from '../core/config.js';
import { makeCard, paperMaterial, paperTextures } from '../vendor/papercraft/paperkit-3d.js';
import { fromDrawing } from '../vendor/papercraft/paperkit-2d.js';

const loadImage = (url) => new Promise((res, rej) => { const i = new Image(); i.crossOrigin = 'anonymous'; i.onload = () => res(i); i.onerror = () => rej(new Error('not a picture this browser can read')); i.src = url; });
const loadVideo = (url) => new Promise((res, rej) => {
  const v = document.createElement('video');
  Object.assign(v, { src: url, muted: true, loop: true, playsInline: true, crossOrigin: 'anonymous', preload: 'auto' });
  v.onloadeddata = () => res(v); v.onerror = () => rej(new Error('not a clip this browser can play')); v.load();
});
const canvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };

/** 'Brown_Bear (2).jpg' -> 'brown bear' */
export function mediaName(file) {
  const n = String(file || '').replace(/\.[a-z0-9]{2,5}$/i, '').replace(/[_\-.()\d]+/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
  return (n || 'picture').slice(0, 24);
}

/** Most of the border see-through: the picture brings its own cut. */
function hasAlpha(c) {
  const N = 64; const t = canvas(N, N); const g = t.getContext('2d', { willReadFrequently: true });
  g.drawImage(c, 0, 0, N, N);
  const d = g.getImageData(0, 0, N, N).data;
  let clear = 0;
  for (let i = 0; i < N; i++) for (const [x, y] of [[i, 0], [i, N - 1], [0, i], [N - 1, i]]) if (d[(y * N + x) * 4 + 3] < 30) clear++;
  return clear > N * 4 * 0.5;
}

/**
 * A plain background (nearly one colour all round the border) is flooded from the border and made see-through.
 * Leaves busy photos alone (a bear in a forest stays a photo print). In place; returns true when it cut.
 */
function cutBackground(c) {
  const w = c.width; const h = c.height;
  const g = c.getContext('2d', { willReadFrequently: true });
  const img = g.getImageData(0, 0, w, h); const d = img.data;
  const border = [];
  for (let x = 0; x < w; x++) border.push(x, (h - 1) * w + x);
  for (let y = 1; y < h - 1; y++) border.push(y * w, y * w + w - 1);
  const med = [0, 1, 2].map((k) => { const v = border.map((p) => d[p * 4 + k]).sort((a, b) => a - b); return v[v.length >> 1]; });
  const dist = (p) => { const r = d[p * 4] - med[0]; const gg = d[p * 4 + 1] - med[1]; const b = d[p * 4 + 2] - med[2]; return Math.sqrt(r * r + gg * gg + b * b); };
  const T = 42;
  let plain = 0;
  for (const p of border) if (dist(p) < T) plain++;
  if (plain < border.length * 0.82) return false; // a busy edge: a real photo, keep it whole
  const bg = new Uint8Array(w * h);
  const stack = [];
  for (const p of border) if (dist(p) < T) { bg[p] = 1; stack.push(p); }
  while (stack.length) {
    const p = stack.pop(); const x = p % w; const y = (p - x) / w;
    if (x > 0 && !bg[p - 1] && dist(p - 1) < T) { bg[p - 1] = 1; stack.push(p - 1); }
    if (x < w - 1 && !bg[p + 1] && dist(p + 1) < T) { bg[p + 1] = 1; stack.push(p + 1); }
    if (y > 0 && !bg[p - w] && dist(p - w) < T) { bg[p - w] = 1; stack.push(p - w); }
    if (y < h - 1 && !bg[p + w] && dist(p + w) < T) { bg[p + w] = 1; stack.push(p + w); }
  }
  let n = 0;
  for (let p = 0; p < w * h; p++) n += bg[p];
  if (n < w * h * 0.12 || n > w * h * 0.94) return false; // nothing to cut, or nothing left
  for (let p = 0; p < w * h; p++) if (bg[p]) d[p * 4 + 3] = 0;
  // soften the cut by one pixel so the outline does not stair-step
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const p = y * w + x;
    if (bg[p] || !(bg[p - 1] || bg[p + 1] || bg[p - w] || bg[p + w])) continue;
    d[p * 4 + 3] = Math.min(d[p * 4 + 3], 150 + Math.min(105, dist(p) * 1.5));
  }
  g.putImageData(img, 0, 0);
  return true;
}

/** Shrink, cut and encode a dropped file for upload: { blob, mime, kind, w, h, cut, name }. */
export async function prepareFile(file) {
  const M = CONFIG.mp.media;
  const kind = file.type.startsWith('video/') ? 'video' : file.type.startsWith('image/') ? 'image' : null;
  if (!kind) throw new Error(`${file.name}: only pictures and clips can pop up`);
  const name = mediaName(file.name);
  const url = URL.createObjectURL(file);
  try {
    if (kind === 'video') {
      if (file.size > M.maxVideoMB * 1048576) throw new Error(`${file.name}: clips up to ${M.maxVideoMB} MB`);
      const v = await loadVideo(url);
      return { blob: file, mime: file.type, kind, w: v.videoWidth, h: v.videoHeight, cut: false, name };
    }
    const img = await loadImage(url);
    const k = Math.min(1, M.maxPx / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.max(1, Math.round(img.naturalWidth * k)); const h = Math.max(1, Math.round(img.naturalHeight * k));
    const c = canvas(w, h);
    c.getContext('2d', { willReadFrequently: true }).drawImage(img, 0, 0, w, h); // the background cut reads it back
    let cut = hasAlpha(c);
    if (!cut && M.autoCut) cut = cutBackground(c);
    let blob = await new Promise((res) => c.toBlob(res, 'image/webp', 0.9));
    if (!blob || blob.type !== 'image/webp') blob = await new Promise((res) => c.toBlob(res, 'image/png'));
    if (blob.size > M.maxImageMB * 1048576) throw new Error(`${file.name}: too big even after shrinking`);
    return { blob, mime: blob.type, kind, w, h, cut, name };
  } finally { URL.revokeObjectURL(url); }
}

const roundRect = (w, h, r, n = 5) => {
  const pts = []; const c = [[w / 2 - r, r, -Math.PI / 2], [w / 2 - r, h - r, 0], [-w / 2 + r, h - r, Math.PI / 2], [-w / 2 + r, r, Math.PI]];
  for (const [cx, cy, a0] of c) for (let i = 0; i <= n; i++) { const a = a0 + (i / n) * (Math.PI / 2); pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]); }
  return pts;
};

/**
 * Upload, fetch and cut. base = the room server's media URL (http(s)://host/mp/media).
 * card(look) -> { object, height, video } once the picture is in (null while it loads; call again next frame).
 */
export function createMediaLibrary({ renderer, base }) {
  const M = CONFIG.mp.media;
  let paper = null; // papercraft paper textures, made on first use
  const cache = new Map(); // media id -> { state: 'loading' | 'ready' | 'failed', media, kind }

  function fetchMedia(look) {
    const e = { state: 'loading', media: null, kind: look.video ? 'video' : 'image' };
    cache.set(look.media, e);
    (async () => {
      const res = await fetch(`${base}/${look.media}`);
      if (!res.ok) throw new Error('missing ' + look.media);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      e.media = e.kind === 'video' ? await loadVideo(url) : await loadImage(url);
      e.state = 'ready';
    })().catch((err) => { e.state = 'failed'; console.warn('[mp] picture', look.media, err.message); });
    return e;
  }

  /** The card, cut the way PopUpRogue cuts its pop-ups (in its units: a 2-unit cell), then scaled into this world. */
  function cut(e, look) {
    if (!paper) paper = paperTextures(renderer, { unitsPerTile: 12 });
    const C = 2; const media = e.media;
    const w0 = e.kind === 'video' ? media.videoWidth : media.naturalWidth;
    const h0 = e.kind === 'video' ? media.videoHeight : media.naturalHeight;
    const aspect = w0 / Math.max(1, h0);
    let h = 2.2 * C; let w = h * aspect;
    if (w > 2.6 * C) { w = 2.6 * C; h = w / aspect; }
    let mesh; let H; let W;
    if (e.kind === 'image' && look.cut) {
      const border = 0.08 * C; const tab = 0.12 * C;
      const draw = (g) => { g.save(); g.translate(-w / 2, tab + h); g.scale(1, -1); g.drawImage(media, 0, 0, w, h); g.restore(); };
      const pts = fromDrawing((g) => {
        for (let a = 0; a < 16; a++) { g.save(); g.translate(Math.cos((a / 16) * Math.PI * 2) * border, Math.sin((a / 16) * Math.PI * 2) * border); draw(g); g.restore(); }
        g.fillRect(-0.2 * w, 0, 0.4 * w, tab + border);
      }, { w: w + 4 * border, h: h + tab + 3 * border, res: 40, simplify: 0.9, name: look.name });
      if (!pts.length) throw new Error('nothing to cut');
      mesh = makeCard(pts, { paper, thickness: 0.07, edgeWidth: 0.05, pxPerUnit: M.pxPerUnit, back: 'kraft', paint: (P) => { P.fill('#fbf8f1'); P.draw((g) => draw(g)); } });
      H = h + tab + border; W = w + 2 * border;
    } else {
      const b = 0.1 * C; const foot = 0.22 * C; W = w + 2 * b; H = h + b + foot;
      mesh = makeCard(roundRect(W, H, 0.06 * C), {
        paper, thickness: 0.08, edgeWidth: 0.05, pxPerUnit: M.pxPerUnit, back: 'kraft',
        paint: (P) => {
          P.fill('#fbf8f1');
          if (e.kind === 'image') P.draw((g) => { g.translate(-w / 2, foot + h); g.scale(1, -1); g.drawImage(media, 0, 0, w, h); });
          else P.draw((g) => { g.fillStyle = '#1d1a17'; g.fillRect(-w / 2, foot, w, h); });
          P.innerShade('#5a3a20', { alpha: 0.12, blurPx: 6 });
        },
      });
      if (e.kind === 'video') {
        const tex = new THREE.VideoTexture(media); tex.colorSpace = THREE.SRGBColorSpace;
        const screen = new THREE.Mesh(new THREE.PlaneGeometry(w, h), paperMaterial({ map: tex, normalMap: paper.normalMap, normalScale: 0.25 }));
        screen.position.set(0, foot + h / 2, 0.08 / 2 + 0.004);
        screen.receiveShadow = true;
        mesh.add(screen);
      }
    }
    const k = Math.min(M.height / H, M.maxWidth / W);
    mesh.scale.setScalar(k);
    const root = new THREE.Group();
    root.name = 'media:' + look.media;
    root.add(mesh);
    return { object: root, card: mesh, height: H * k, video: e.kind === 'video' ? media : null };
  }

  return {
    card(look) {
      const e = cache.get(look.media) || fetchMedia(look);
      if (e.state !== 'ready') return null;
      try { return cut(e, look); } catch (err) { e.state = 'failed'; console.warn('[mp] could not cut', look.name, err.message); return null; }
    },
    failed(look) { const e = cache.get(look.media); return !!e && e.state === 'failed'; },
    /** Send a prepared file to the room server; resolves to its id. */
    async upload(prep) {
      const res = await fetch(base, { method: 'POST', headers: { 'content-type': prep.mime }, body: prep.blob });
      const out = await res.json().catch(() => ({}));
      if (!res.ok || !out.id) throw new Error(out.error || `upload failed (${res.status})`);
      return out.id;
    },
  };
}
