# Papertrails

[Play Papertrails](https://xikhar.github.io/papertrails/)

<img src="screenshots/hero.png" alt="Papertrails — a traveller exploring the paper world" width="100%">

<img src="screenshots/village.png" alt="Papertrails — the paper village by day" width="100%">

<img src="screenshots/village-night.png" alt="Papertrails — the village illuminated at night" width="100%">

## Multiplayer fork: ghosts that possess anything

This fork turns the walking toy into a world you share. It stays a single-player game at heart: there is **one
traveller**. The first person in a room walks it. Everyone else arrives as a **paper ghost** that floats through
everything and talks with **positional voice**. A ghost with enough **power** can possess any standing thing near it:
the traveller (when nobody walks it), a rabbit, a cat, a sheep, a tree, a house wall, a lamp post. Most people pick
something that walks. Trees and houses are rooted, but they rustle when their player talks.

```bash
npm install
npm run dev          # http://127.0.0.1:5273/ - open it in two windows (rooms run inside Vite's server)
```

`?room=name` keeps a group apart, `?seed=N` picks the world (each seed has its own rooms), `?name=you` sets your
name, `?mp=0` plays alone. Without a room server the game plays exactly as before.

| Key | |
|---|---|
| WASD / click | walk or float |
| **E** | possess the ringed thing (ghosts only) |
| **F** | ring the next thing in reach |
| **Q** | leave your body (it stays where you left it) |
| **1–9** | toggle what your body carries: lantern, ribbon, feather, leaf, shell, petal, snowflake, compass, pin |
| **R** | rustle / hop (seen by everyone) |
| **T** | mute or unmute your microphone (the first click or key asks for it) |
| **H** | hide the overlay |
| Tab | the atlas map (E no longer opens it) |

**Power** (overlay bar): it refills while you are a ghost and drains while you hold a body. Walking drains it faster.
Holding the traveller is free, but taking it over costs 40. An animal costs more the faster it moves: a cow 16,
a hen 22, a rabbit 27, a cat 30. A rooted thing costs more the taller it is: a bush 14, a tall pine 24. When power
runs out you slip out as a ghost.
Every number is in `src/core/config/mp.js`.

**What is shared** (`server/rooms.js`): who is here and what they are; every body anyone has ever stepped into
(where it stands, what it carries, who holds it); and the traveller's finds (scraps and lit lamps). Leave a ribbon
on a rabbit and whoever possesses that rabbit next finds it still wearing the ribbon. The land itself is never sent.
Every client grows the same world from the seed, so a body is named by its cell and spawn key (`a:<spawn key>` for
an animal, `p:<cx>,<cz>:<flap>` for a piece, `traveller`).

**Voice**: one WebRTC audio connection per pair of players, with signalling through the room server. Each remote
voice goes through a Web Audio HRTF panner placed at the speaker's body every frame. You listen from your own body,
facing into the screen. Use headphones: browsers do not reliably cancel echo for audio played through Web Audio.

### Deploying

```bash
npm run build && npm start      # serves dist/ and the rooms on /mp; PORT, HOST, DATA (save dir) env vars
```

Rooms are saved to `server/data/` by `npm start`, and kept in memory under `npm run dev`.

**GitHub Pages** serves only static files, so it cannot run the room server. The Pages build (`.github/workflows/pages.yml`)
is the single-player game. It tries its own host three times, finds no room server, and plays alone without the overlay.
For multiplayer on Pages, run the room server anywhere that accepts WebSockets (`npm start` on a VPS, Fly.io, Render ...)
and then do either of these:

- set the repository variable `MP_SERVER` to `wss://your-host/mp` (Settings → Secrets and variables → Actions →
  Variables) and re-run the Pages workflow, so every visitor joins it;
- or add `?server=wss://your-host/mp` to the Pages URL, which works with no rebuild.

Voice uses a public STUN server only. Players behind strict NATs need a TURN server added to `CONFIG.mp.voice.ice`.

### Tests

```bash
npm test                   # room server rules (node:test)
npm run test:e2e           # with `npm run dev` running: two headless Chrome players with fake microphones
```

The end-to-end check covers the following: the first player gets the traveller and the second is a ghost; a ghost
possesses a bush, gives it a ribbon and leaves it there; the traveller changes hands; a ghost possesses a cat,
walks it, and the other player sees it move; the wild copy disappears; the second player takes over the same cat,
ribbon included. It also checks that voice connects both ways and comes from the speaker's current body.

### How it is built

| | |
|---|---|
| `src/mp/index.js` | the layer: room state, your body, possession, power, equipment, replicas, labels |
| `src/mp/bodies.js` | skins (traveller, ghost, animal card, piece copy) and replicas of other players' bodies |
| `src/mp/voice.js` | WebRTC mesh plus HRTF spatial audio |
| `src/mp/ghost.js`, `hud.js`, `equipment.js`, `net.js` | the ghost cut-out, the overlay, the icons over heads, the socket |
| `server/rooms.js` | rooms, holds, persistence, signalling relay; `server/index.js` is the stand-alone server |

Your own body is always the game's own traveller controller, so the camera, tile streaming, animals and pickups all
follow it. Possessing something changes what that controller looks like (`traveller.rig` wears the skin) and how it
moves (`traveller.tuning`: speed, rooted, ghost). Other bodies are kinematic traveller controllers driven from the
network (`traveller.follow`). Changes to the original engine are kept small: per-body tuning and `follow()` in
`player/traveller.js`; hiding, finding and copying one standing piece in `world/world.js`; hiding, finding and
carding one animal in `life/animals.js`; only the traveller collects scraps and lamps (`game.canCollect`).

**Not done yet:** touch controls for E/Q; remote players do not scare animals; a moved animal stands still once
its player leaves (no AI of its own any more); voice is a mesh (past ~6 people use an SFU such as LiveKit); no
accounts or auth (anyone with the URL can join a room).
