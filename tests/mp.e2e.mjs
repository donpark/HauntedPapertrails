// Two players in one room, in headless Chrome with fake microphones: ghosts, possession (a piece, the traveller, an
// animal, a dropped picture), walking, equipment that stays with a body, and positional voice both ways.
//   npm run dev            (or: npm run build && npm start, then pass http://127.0.0.1:8080/)
//   npm run test:e2e [-- baseUrl [screenshotDir]]      CHROME=/path/to/chrome when not on macOS
import fs from 'node:fs';
import { chromium } from 'playwright-core';

const BASE = process.argv[2] || 'http://127.0.0.1:5273/';
const OUT = process.argv[3] || 'tests/out';
fs.mkdirSync(OUT, { recursive: true });
const ROOM = 'e2e' + Date.now().toString(36);
const q = (name) => `${BASE}?seed=7&room=${ROOM}&name=${name}&mute=1&hint=0&quality=low`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log('·', ...a);

const browser = await chromium.launch({
  executablePath: process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true,
  args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
const errors = [];
async function open(name) {
  const ctx = await browser.newContext({ viewport: { width: 1100, height: 700 } });
  await ctx.grantPermissions(['microphone']);
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(`[${name}] ${m.type()}: ${m.text()}`); });
  page.on('pageerror', (e) => errors.push(`[${name}] pageerror: ${e.message}`));
  await page.goto(q(name));
  await page.waitForFunction(() => window.__atlas && window.__atlas.mp && window.__atlas.mp.connected && window.__atlas.mp.body !== undefined, null, { timeout: 60000 });
  return page;
}
const mp = (page, fn, arg) => page.evaluate(new Function('arg', `const mp = window.__atlas.mp; const A = window.__atlas; return (${fn})(arg);`), arg);
let failed = 0;
function check(ok, what, extra = '') { console.log(ok ? '✔' : '✘', what, extra); if (!ok) failed++; }

try {
  const a = await open('Ana');
  const b = await open('Ben');
  await sleep(1500);
  check(await mp(a, () => mp.body) === 'traveller', 'first player walks the traveller');
  check(await mp(b, () => mp.body) === null, 'second player is a ghost');
  check((await mp(a, () => mp.replicas())).some((r) => r.type === 'ghost'), 'Ana sees a ghost replica', JSON.stringify(await mp(a, () => mp.replicas())));
  check((await mp(b, () => mp.replicas())).some((r) => r.id === 'traveller'), 'Ben sees the traveller replica');

  // voice: a key press starts audio + mic (fake device beeps)
  await a.keyboard.press('KeyX'); await b.keyboard.press('KeyX');
  let v = null;
  for (let i = 0; i < 40; i++) { v = await mp(a, () => mp.voice()); if (v.peers[0] && v.peers[0].conn === 'connected' && v.peers[0].level > 0.05) break; await sleep(250); }
  check(v.peers[0] && v.peers[0].conn === 'connected', 'voice: WebRTC connected', JSON.stringify(v));
  check(v.peers[0] && v.peers[0].wired && v.peers[0].level > 0.05, 'voice: Ana hears Ben through the HRTF panner', `level=${v.peers[0] && v.peers[0].level}`);
  let vb = null; let maxB = 0;
  for (let i = 0; i < 40; i++) { vb = await mp(b, () => mp.voice()); maxB = Math.max(maxB, (vb.peers[0] && vb.peers[0].level) || 0); if (maxB > 0.05) break; await sleep(250); } // the fake mic beeps once a second
  check(maxB > 0.05, 'voice: Ben hears Ana', `level=${maxB}`);

  await a.screenshot({ path: `${OUT}/1-ana-traveller.png` });
  await b.screenshot({ path: `${OUT}/1-ben-ghost.png` });

  // Ben floats around until something possessable is in reach, then possesses it
  await mp(b, () => { mp.power = 100; });
  let cands = [];
  for (let i = 0; i < 30 && !cands.length; i++) { cands = await mp(b, () => mp.candidates()); if (!cands.length) { await b.keyboard.down('KeyD'); await sleep(300); await b.keyboard.up('KeyD'); await sleep(200); } }
  log('Ben can reach:', JSON.stringify(cands.slice(0, 4)));
  check(cands.length > 0, 'ghost finds something to possess');
  await b.keyboard.press('KeyE');
  await sleep(800);
  const bb = await mp(b, () => mp.body);
  check(typeof bb === 'string' && bb !== 'traveller', 'Ben possessed ' + bb);
  const seen = await mp(a, (id) => mp.chars().find((c) => c.id === id), bb);
  check(seen && seen.by === (await mp(b, () => mp.uid)), 'Ana sees Ben holding it', JSON.stringify(seen));
  await b.screenshot({ path: `${OUT}/2-ben-possessed.png` });

  // equipment: Ben gives his body a ribbon (key 2) and a feather (key 3)
  await b.keyboard.press('Digit2'); await b.keyboard.press('Digit3');
  await sleep(500);
  check(JSON.stringify((await mp(a, (id) => mp.chars().find((c) => c.id === id), bb)).equip) === '["ribbon","feather"]', 'Ana sees what Ben\'s body carries');

  // a walking body: if it can walk, walk it and watch Ana's replica follow
  const kind = (await mp(b, (id) => mp.chars().find((c) => c.id === id), bb)).kind;
  if (kind !== 'piece') {
    const before = await mp(a, (id) => mp.replicas().find((r) => r.id === id), bb);
    await b.keyboard.down('KeyA'); await sleep(1200); await b.keyboard.up('KeyA'); await sleep(600);
    const after = await mp(a, (id) => mp.replicas().find((r) => r.id === id), bb);
    check(before && after && Math.hypot(after.at[0] - before.at[0], after.at[1] - before.at[1]) > 0.3, 'Ana sees Ben\'s ' + kind + ' walk', JSON.stringify({ before, after }));
  }
  // Ben leaves it; it stays, with the ribbon
  await b.keyboard.press('KeyQ');
  await sleep(600);
  check(await mp(b, () => mp.body) === null, 'Ben is a ghost again');
  const left = await mp(a, (id) => mp.chars().find((c) => c.id === id), bb);
  check(left.by === null && left.equip.includes('ribbon'), 'the body stays, keeping the ribbon', JSON.stringify(left));

  // Ana steps out of the traveller; Ben (enough power) takes it over
  await a.keyboard.press('KeyQ');
  await sleep(600);
  check(await mp(a, () => mp.body) === null, 'Ana left the traveller (now a ghost)');
  const tr = await mp(b, () => mp.chars().find((c) => c.id === 'traveller'));
  await mp(b, (p) => { A.traveller.teleport(p.x, p.z); mp.power = 100; }, tr);
  await sleep(500);
  const c2 = await mp(b, () => mp.candidates());
  log('Ben can reach:', JSON.stringify(c2.slice(0, 3)));
  await b.keyboard.press('KeyE');
  await sleep(800);
  check(await mp(b, () => mp.body) === 'traveller', 'Ben possessed the traveller');
  check(await mp(b, () => A.game.canCollect) === true && await mp(a, () => A.game.canCollect) === false, 'only the traveller picks up scraps');
  // voice now comes from the traveller for Ana
  await sleep(500);
  const va = await mp(a, () => mp.voice());
  const trA = await mp(a, () => mp.replicas().find((r) => r.id === 'traveller'));
  check(va.peers[0].pos && trA && Math.hypot(va.peers[0].pos[0] - trA.at[0], va.peers[0].pos[2] - trA.at[1]) < 0.3, 'Ben\'s voice comes from the traveller', JSON.stringify({ pos: va.peers[0].pos, tr: trA }));
  await a.screenshot({ path: `${OUT}/3-ana-ghost.png` });
  await b.screenshot({ path: `${OUT}/3-ben-traveller.png` });

  // animals: Ben leaves the traveller and possesses the nearest animal (both ghosts go there); he walks it
  await b.keyboard.press('KeyQ');
  await sleep(400);
  const beast = await mp(b, () => { const p = A.traveller.position; const list = A.animals.near(p.x, p.z, 60).filter((x) => x.species !== 'owl'); return list[0] || null; });
  log('nearest animal:', JSON.stringify(beast));
  check(!!beast, 'there is an animal to possess');
  if (beast) {
    await mp(b, (x) => { A.traveller.teleport(x.x + 0.05, x.z + 0.05); A.follow.snap(A.traveller); mp.power = 100; }, beast);
    await mp(a, (x) => { A.traveller.teleport(x.x - 0.6, x.z + 0.6); A.follow.snap(A.traveller); }, beast);
    await sleep(2500); // tiles rise round the new place
    const c3 = await mp(b, () => mp.candidates());
    log('Ben can reach:', JSON.stringify(c3.slice(0, 3)));
    const target = c3.find((c) => c.id.startsWith('a:'));
    check(!!target && c3[0].id === target.id, 'the animal ranks first (pieces count a little farther)', JSON.stringify(target));
    // F cycles the target; aim back at the animal and possess it
    await b.keyboard.press('KeyF'); await sleep(150);
    check((await mp(b, () => mp.target)) !== (target && target.id) || c3.length < 2, 'F moves the target on');
    if (target) await mp(b, (id) => mp.aim(id), target.id);
    await b.keyboard.press('KeyE');
    await sleep(800);
    const body3 = await mp(b, () => mp.body);
    check(body3 && body3.startsWith('a:'), 'Ben became ' + (target && target.what), body3);
    check(await mp(b, () => A.traveller.tuning.speedMul) !== 1.25, 'an animal walks at its own speed', String(await mp(b, () => A.traveller.tuning.speedMul)));
    await b.keyboard.press('Digit2');
    await sleep(300);
    const r0 = await mp(a, (id) => mp.replicas().find((r) => r.id === id), body3);
    await b.keyboard.down('KeyS'); await sleep(1000); await b.keyboard.up('KeyS'); await sleep(700);
    const r1 = await mp(a, (id) => mp.replicas().find((r) => r.id === id), body3);
    check(r0 && r1 && r1.shown && Math.hypot(r1.at[0] - r0.at[0], r1.at[1] - r0.at[1]) > 0.3, 'Ana sees Ben\'s animal walk', JSON.stringify({ r0, r1 }));
    check(await mp(a, (k) => A.animals.near(0, 0, 1e9).every((x) => 'a:' + x.key !== k), body3), 'the wild copy of that animal is gone for Ana');
    await a.screenshot({ path: `${OUT}/4-ana-sees-ben-animal.png` });
    await b.screenshot({ path: `${OUT}/4-ben-animal.png` });
    // Ben leaves; Ana takes over the same animal and finds the ribbon on it
    await b.keyboard.press('KeyQ');
    await sleep(500);
    const at = await mp(a, (id) => mp.replicas().find((r) => r.id === id), body3);
    await mp(a, (x) => { A.traveller.teleport(x.at[0] + 0.1, x.at[1] + 0.05); mp.power = 100; }, at);
    await sleep(500);
    await a.keyboard.press('KeyE');
    await sleep(800);
    check(await mp(a, () => mp.body) === body3, 'Ana possessed the animal Ben left');
    check((await mp(a, (id) => mp.chars().find((c) => c.id === id), body3)).equip.includes('ribbon'), 'it still wears Ben\'s ribbon');
    await a.screenshot({ path: `${OUT}/5-ana-animal.png` });
  }

  // a dropped picture: Ben (a ghost) drops a bear drawn on white; its background is cut away; he possesses and walks it
  await mp(b, () => { mp.power = 100; });
  await b.evaluate(async () => {
    const c = document.createElement('canvas'); c.width = 360; c.height = 420;
    const g = c.getContext('2d');
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, 360, 420);
    g.fillStyle = '#7a4a26';
    for (const [x, y, r] of [[120, 70, 34], [240, 70, 34], [180, 130, 80], [180, 290, 115]]) { g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill(); }
    g.fillStyle = '#2a1608'; g.beginPath(); g.arc(150, 120, 9, 0, 7); g.arc(210, 120, 9, 0, 7); g.fill();
    const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
    const dt = new DataTransfer();
    dt.items.add(new File([blob], 'brown_bear.png', { type: 'image/png' }));
    const cv = document.querySelector('canvas');
    cv.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, clientX: innerWidth / 2 + 60, clientY: innerHeight / 2, bubbles: true, cancelable: true }));
  });
  let pic = null;
  for (let i = 0; i < 40 && !pic; i++) { await sleep(250); pic = (await mp(a, () => mp.chars())).find((c) => c.kind === 'media'); }
  check(!!pic && pic.look.cut === 1 && pic.look.name === 'brown bear', 'a dropped picture stands up for everyone, die-cut from its white background', JSON.stringify(pic && pic.look));
  if (pic) {
    let rp = null;
    for (let i = 0; i < 30; i++) { rp = (await mp(b, () => mp.replicas())).find((r) => r.id === pic.id); if (rp && rp.shown) break; await sleep(250); }
    await mp(b, (r) => { A.traveller.teleport(r.at[0] + 0.05, r.at[1] + 0.05); }, rp);
    await sleep(400);
    await mp(b, (id) => mp.aim(id), pic.id);
    await b.keyboard.press('KeyE');
    await sleep(800);
    check(await mp(b, () => mp.body) === pic.id, 'Ben possessed the bear picture');
    await mp(a, (r) => { A.traveller.teleport(r.at[0] - 0.8, r.at[1] + 0.6); A.follow.snap(A.traveller); }, rp);
    await sleep(1500);
    const q0 = (await mp(a, () => mp.replicas())).find((r) => r.id === pic.id);
    await b.keyboard.down('KeyD'); await sleep(1000); await b.keyboard.up('KeyD'); await sleep(700);
    const q1 = (await mp(a, () => mp.replicas())).find((r) => r.id === pic.id);
    check(q0 && q1 && q1.shown && Math.hypot(q1.at[0] - q0.at[0], q1.at[1] - q0.at[1]) > 0.3, 'Ana sees the bear walk', JSON.stringify({ q0, q1 }));
    await a.screenshot({ path: `${OUT}/6-ana-sees-ben-bear.png` });
  }
} catch (err) {
  console.error('E2E error:', err);
  failed++;
} finally {
  const relevant = errors.filter((e) => !/GPU stall|WebGL|ReadPixels|swiftshader|Automatic fallback/i.test(e));
  console.log(`\nconsole errors/warnings (${relevant.length}):\n` + relevant.slice(0, 30).join('\n'));
  await browser.close();
  console.log(failed ? `\n${failed} check(s) FAILED` : '\nall checks passed');
  process.exit(failed ? 1 : 0);
}
