// Multiplayer: ghosts, possession, power, equipment and voice. Read live (__atlas.config.mp), so values can be tuned
// from the console.
//
// The world stays a single-player game: there is ONE traveller. The first player in a room walks it; everybody else
// arrives as a paper ghost. A ghost floats through everything, talks (positional voice) and, when it has the power,
// possesses any standing thing near it: the traveller when nobody walks it, an animal, a tree, a house, a lamp post.
// Power refills while you are a ghost and drains while you hold a body; holding a body that walks drains faster.
export const mp = {
  // ---- network ----------------------------------------------------------------------------------------------------
  sendHz: 12, // body updates per second while moving (one a second while still)
  path: '/mp', // websocket path on the page's own host (override the whole URL with ?server=wss://host/mp)

  // ---- reach ------------------------------------------------------------------------------------------------------
  reach: 1.0, // world units (a tile is 2) from your body to a thing you can possess
  pieceBias: 0.15, // a standing piece counts this much farther than an animal or a body (pieces are everywhere)

  // ---- ghosts -----------------------------------------------------------------------------------------------------
  ghost: { speedMul: 1.25, float: 0.12, bob: 0.035, width: 0.42, height: 0.52, opacity: 0.8 },

  // ---- power ------------------------------------------------------------------------------------------------------
  // cost: power spent to step in; hold: power per second while you are in it; walk: extra per second while it walks.
  // The traveller is the protagonist: holding it is free, but a ghost needs `cost` to take it over.
  power: {
    max: 100,
    start: 60,
    regen: 6, // per second while a ghost
    traveller: { cost: 40, hold: 0, walk: 0 },
    animal: { cost: 10, perSpeed: 14, hold: 0.6, walk: 0.9 }, // cost = cost + perSpeed * its speed (x the traveller's): mobility is dear
    piece: { cost: 8, perHeight: 12, hold: 0.4, walk: 0 }, // rooted: trees, houses, rocks ... cost grows with height
    media: { cost: 20, hold: 0.5, walk: 0.7 }, // a dropped picture: it walks like the traveller
  },

  // ---- dropped pictures and clips (drag onto the page, or U) ------------------------------------------------------
  media: {
    height: 0.8, // world units: a little taller than the traveller (0.6)
    maxWidth: 1.3,
    speedMul: 1, // x the traveller's walking speed
    maxPx: 768, // a picture is shrunk to this before upload
    autoCut: true, // cut away a plain background (a studio shot), so the card is die-cut along the subject
    pxPerUnit: 150, // print resolution of the card (in the card's own units: about 660 px tall)
    maxImageMB: 4,
    maxVideoMB: 16,
  },

  // ---- equipment --------------------------------------------------------------------------------------------------
  // Keys 1-9 toggle these on the body you are in. They stay with the body when you leave it: whoever possesses the
  // rabbit next finds the ribbon still on it. icon = name in public/textures/art/game_icons.json.
  maxEquip: 4,
  items: [
    { id: 'lantern', label: 'lantern', icon: 'scrap_star' }, // on the body you hold: lights the night
    { id: 'ribbon', label: 'ribbon', icon: 'ribbon' },
    { id: 'feather', label: 'feather', icon: 'scrap_feather' },
    { id: 'leaf', label: 'leaf', icon: 'scrap_leaf' },
    { id: 'shell', label: 'shell', icon: 'scrap_shell' },
    { id: 'petal', label: 'petal', icon: 'scrap_petal' },
    { id: 'snowflake', label: 'snowflake', icon: 'scrap_snowflake' },
    { id: 'compass', label: 'compass', icon: 'compass_rose' },
    { id: 'pin', label: 'pin', icon: 'pin' },
  ],
  startEquip: { traveller: ['lantern'] },
  iconSize: 0.15,

  // ---- voice ------------------------------------------------------------------------------------------------------
  voice: {
    enabled: true,
    refDistance: 1.2, // full volume inside this many world units
    rolloff: 1.4,
    maxDistance: 40,
    mouth: 0.4, // height of the voice above a body's feet
    talkLevel: 0.02, // RMS above which a voice counts as talking (label dot, the body bobs)
    ice: [{ urls: 'stun:stun.l.google.com:19302' }],
  },

  names: ['Wren', 'Moth', 'Fern', 'Pip', 'Quill', 'Tansy', 'Bramble', 'Lumen', 'Sorrel', 'Thimble', 'Nettle', 'Juniper', 'Clover', 'Ash', 'Linden', 'Marlo'],
  colors: ['#c0504d', '#4f81bd', '#9bbb59', '#8064a2', '#f79646', '#4bacc6', '#d4a017', '#c2649a'],
};
