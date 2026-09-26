// Shared procedural universe. Runs identically on server and client:
// everything static (stars, planets, starbases, names, lore) comes from (seed, coords) -> hash.
export const SECTOR = 10000;          // world units per sector
export const GAL = 200;               // sectors per side
export const GAL_R = 96;              // galactic disk radius in sectors
export const DISK_H = 24000;          // the disk is this many units thick either side of the galactic plane

export function hash3(a, b, c = 0) {
  let h = Math.imul(a | 0, 0x27d4eb2d) ^ Math.imul(b | 0, 0x165667b1) ^ Math.imul(c | 0, 0x9e3779b1);
  h ^= h >>> 15; h = Math.imul(h, 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 16;
  return h >>> 0;
}
export function strHash(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
export function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
export const pick = (r, arr) => arr[Math.floor(r() * arr.length)];
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const roman = n => ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'][n - 1] || String(n);
export const sectorOf = (x, z) => [Math.floor(x / SECTOR), Math.floor(z / SECTOR)];
export const sectorKey = (sx, sy) => sx + ',' + sy;

// ---------------------------------------------------------------- Factions & lore
export const FACTIONS = {
  accord: {
    name: 'Meridian Accord', short: 'Accord', color: '#4fc3ff', species: ['Human', 'Tiravi'], power: 1.25, temper: 'diplomatic',
    syl: ['an', 'ber', 'cal', 'dor', 'el', 'fen', 'gar', 'hal', 'is', 'jor', 'kel', 'lan', 'mer', 'nor', 'or', 'pel', 'quin', 'ros', 'sol', 'tar', 'ul', 'ven', 'wes', 'yor', 'zan'],
    classes: ['Lark', 'Wayfarer', 'Meridian', 'Paragon'],
    lore: 'The Meridian Accord is a republic of thirty worlds founded by humans and the avian Tiravi after the Long Silence. Its Admiralty is chronically short of crews, which is why it started the Wayfarer Initiative: AI-run starships with a single human captain. That captain is you.',
  },
  khoss: {
    name: 'Khoss Hegemony', short: 'Khoss', color: '#ff5a36', species: ['Khoss'], power: 1.1, temper: 'proud',
    syl: ['kh', 'ra', 'gor', 'zz', 'ash', 'tak', 'vor', 'ruk', 'ssa', 'kar', 'thok', 'gra', 'dak', 'kesh', 'ull'],
    classes: ['Fang', 'Talon', 'Maw', 'Scourge'],
    lore: 'The Khoss are a reptilian clan-empire that measures honor in scars and conquered orbits. They fought the Accord in the Sundering War, which ended forty years ago with the Treaty of Cinder Gate. They keep the treaty, but only barely, and a captain who is rude to them will find out how thin it is.',
  },
  ilithi: {
    name: 'Ilithi Lattice', short: 'Ilithi', color: '#b48cff', species: ['Ilithi'], power: 1.0, temper: 'serene',
    syl: ['li', 'thi', 'ae', 'iel', 'sy', 'ra', 'vi', 'ss', 'no', 'ei', 'lu', 'qir'],
    classes: ['Shard', 'Prism', 'Choir', 'Cathedral'],
    lore: 'The Ilithi are crystalline beings who think in harmonics. A thousand of them together make one mind, called a Lattice. They guard their borders with a patience that has outlasted empires, and they talk of the Vael the way children talk of absent parents.',
  },
  sarn: {
    name: 'Sarn Free Compact', short: 'Sarn', color: '#ffc94a', species: ['Sarn'], power: 0.9, temper: 'mercantile',
    syl: ['sar', 'mo', 'bel', 'tu', 'dro', 'ka', 'zen', 'po', 'lix', 'ma', 'ro', 'vex'],
    classes: ['Skiff', 'Barque', 'Galleon', 'Argosy'],
    lore: 'The Sarn are furred, sharp-eared merchant princes whose Free Compact is a guild more than a nation. They run the free ports of the frontier, and a Sarn contract is the one thing in the galaxy that is honored more reliably than a Khoss oath.',
  },
  vael: {
    name: 'Vael Remnant', short: 'Vael', color: '#e8e8ff', species: ['Vael'], power: 0.55, temper: 'cryptic',
    syl: ['vae', 'ora', 'tien', 'ys', 'mael', 'eth', 'ar', 'lune'],
    classes: ['Whisper', 'Echo', 'Veil', 'Eternity'],
    lore: 'The Vael built the jump beacons, the ring worlds and perhaps the Ilithi too. Three centuries ago they went silent. A few of their ships still drift through one quiet corner of the galaxy, and no one who has hailed them has ever described the conversation the same way twice.',
  },
  corsair: {
    name: 'Ashen Reach Corsairs', short: 'Corsair', color: '#a0a6ad', species: ['Human', 'Khoss', 'Sarn'], power: 0, temper: 'hostile',
    syl: ['rust', 'ash', 'black', 'grim', 'red', 'bone', 'scar', 'widow', 'jack', 'knife'],
    classes: ['Jackal', 'Reaver', 'Marauder', 'Dreadhulk'],
    lore: 'The Corsairs are exiles, deserters and debtors who came together in the lawless Ashen Reach. They raid anything slower than they are and sell whatever survives to anyone who asks no questions. Every legitimate power pays a bounty on them.',
  },
  hollow: {
    name: 'The Hollow', short: 'Hollow', color: '#3dffb0', species: [], power: 0, temper: 'void',
    syl: ['null', 'node', 'husk', 'void'],
    classes: ['Mote', 'Husk', 'Swarmheart', 'Nullmaw'],
    lore: 'The Hollow are machine-organic swarms waking up along the galactic rim. They do not answer hails, and they take apart everything they touch. Some say the Vael fell silent while hiding from them. Others say the Vael are what the Hollow became.',
  },
};
export const TERRITORIAL = ['accord', 'khoss', 'ilithi', 'sarn', 'vael'];

export const HISTORY = [
  'Some three hundred years ago the Vael, builders of the jump beacons, went silent. Historians call what followed the Long Silence.',
  'From 120 to 80 years ago the Accord and the Khoss Hegemony fought the Sundering War over the Cinder Gate nebula.',
  'Forty years ago the Treaty of Cinder Gate ended that war. Most of the peace has held since.',
  'Ten years ago Hollow swarms were first seen on the galactic rim.',
  'This year the Accord Admiralty launched the Wayfarer Initiative. Its AI-driven ships are commanded from Peterson Station, which is named for the engineer who first proved that one captain and one mind could fly a warship together.',
];

// -------------------------------------------------------------------- ship classes
const TIER = [
  null,
  { hull: 90, shield: 70, dmg: 11, torps: 2, tubes: 1, impulse: 320, turn: 95, maxWarp: 6, size: 28, energy: 600 },
  { hull: 170, shield: 130, dmg: 16, torps: 6, tubes: 2, impulse: 270, turn: 72, maxWarp: 8, size: 46, energy: 900 },
  { hull: 300, shield: 230, dmg: 24, torps: 10, tubes: 3, impulse: 220, turn: 52, maxWarp: 8, size: 75, energy: 1300 },
  { hull: 520, shield: 400, dmg: 36, torps: 16, tubes: 4, impulse: 180, turn: 36, maxWarp: 9, size: 120, energy: 2000 },
];
const FMOD = {
  accord: { shield: 1.1 }, khoss: { dmg: 1.2, shield: 0.9 }, ilithi: { shield: 1.35, hull: 0.85 }, sarn: { impulse: 1.2, dmg: 0.8 },
  vael: { shield: 1.4, dmg: 1.3 }, corsair: { hull: 1.1, shield: 0.8 }, hollow: { hull: 1.6, shield: 0.4, impulse: 1.1 },
};
export function classStats(faction, tier) {
  const b = TIER[tier], m = FMOD[faction] || {};
  const o = {}; for (const k in b) o[k] = b[k] * (m[k] || 1);
  o.tier = tier; o.cls = FACTIONS[faction].classes[tier - 1]; o.faction = faction; o.range = 2600;
  return o;
}

// ------------------------------------------------------------------- player ship
export const UPGRADES = {
  phasers: { name: 'Phaser Array Upgrade', desc: '+15% phaser damage' },
  shields: { name: 'Shield Emitter Upgrade', desc: '+22% shield capacity' },
  hull: { name: 'Hull Reinforcement', desc: '+22% hull integrity' },
  engines: { name: 'Engine Upgrade', desc: '+10% impulse and a higher warp ceiling' },
  torps: { name: 'Torpedo Bay Expansion', desc: '+4 torpedo capacity, extra tube on even levels' },
  reactor: { name: 'Reactor Upgrade', desc: '+20% energy capacity and regeneration' },
};
export const MAX_UP = 5;
export const upgradeCost = lvl => Math.round(600 * Math.pow(lvl + 1, 1.6) / 10) * 10;
export function playerStats(up = {}) {
  const b = classStats('accord', 2), L = k => up[k] || 0;
  return {
    cls: 'Wayfarer', tier: 2, faction: 'accord', range: 2800,
    hull: 200 * (1 + 0.22 * L('hull')), shield: 160 * (1 + 0.22 * L('shields')), dmg: 18 * (1 + 0.15 * L('phasers')),
    torps: 8 + 4 * L('torps'), tubes: 2 + Math.floor(L('torps') / 2), impulse: 300 * (1 + 0.1 * L('engines')),
    turn: 75, maxWarp: Math.min(9, 7 + Math.ceil(L('engines') / 2)), size: b.size, energy: 1000 * (1 + 0.2 * L('reactor')),
    regen: 28 * (1 + 0.2 * L('reactor')),
  };
}
export const ESCORTS = {
  sentinel: { name: 'Sentinel-class escort drone', cost: 3500, tier: 1 },
  bulwark: { name: 'Bulwark-class escort frigate', cost: 9000, tier: 2 },
  aegis: { name: 'Aegis-class heavy escort', cost: 22000, tier: 3 },
};
export const MAX_ESCORTS = 3;
export const PROPS = {
  apartment: { name: 'Starbase Apartment', cost: 2500, income: 15, where: 'base' },
  home: { name: 'Planetary Estate', cost: 7000, income: 45, where: 'planet' },
  odock: { name: 'Orbital Dock', cost: 22000, income: 140, where: 'planet' },
};
export const TORP_PRICE = 25;
export const warpSpeed = w => 600 * w * w;

// ---------------------------------------------------------------------- names
export function makeName(r, faction, min = 2, max = 3) {
  const syl = FACTIONS[faction]?.syl || FACTIONS.accord.syl;
  const n = min + Math.floor(r() * (max - min + 1));
  let s = ''; for (let i = 0; i < n; i++) s += pick(r, syl);
  return s[0].toUpperCase() + s.slice(1);
}
const TITLES = { accord: ['Governor', 'Commissioner', 'Administrator'], khoss: ['Warlord', 'Clan-Mother', 'Satrap'], ilithi: ['Resonant', 'Voice', 'Chord-Keeper'], sarn: ['Factor', 'Guildmaster', 'Harbormaster'], vael: ['Custodian', 'Echo'], corsair: ['Captain'], hollow: [''] };
export function makePerson(seed, faction) {
  const r = rng(seed); const f = FACTIONS[faction];
  const species = f.species.length ? pick(r, f.species) : 'Unknown';
  return { name: makeName(r, faction, 1, 2) + ' ' + makeName(r, faction, 2, 2), title: pick(r, TITLES[faction] || ['Official']), species, faction, seed };
}

// ------------------------------------------------------------------ galaxy
const STAR_TYPES = [
  { t: 'red dwarf', c: '#ff7a4a', r: 380, w: 30 }, { t: 'orange star', c: '#ffae5a', r: 520, w: 22 }, { t: 'yellow star', c: '#fff1a8', r: 620, w: 20 },
  { t: 'white star', c: '#f4f6ff', r: 700, w: 12 }, { t: 'blue giant', c: '#9cc4ff', r: 950, w: 7 }, { t: 'neutron star', c: '#d8f0ff', r: 160, w: 3 },
  { t: 'red giant', c: '#ff5e3a', r: 1200, w: 6 },
];
const PTYPES_IN = ['lava', 'desert', 'barren'], PTYPES_MID = ['terran', 'ocean', 'desert', 'jungle', 'barren'], PTYPES_OUT = ['gas', 'ice', 'gas', 'ice', 'barren'];
export const LIVABLE = { terran: 1, ocean: 0.8, jungle: 0.8, desert: 0.5, ice: 0.25, barren: 0.1, lava: 0.02, gas: 0 };

// Low-frequency value noise for organic borders
function vnoise(x, y, seed) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const h = (a, b) => hash3(a, b, seed) / 4294967296;
  const s = t => t * t * (3 - 2 * t), u = s(xf), v = s(yf);
  return (h(xi, yi) * (1 - u) + h(xi + 1, yi) * u) * (1 - v) + (h(xi, yi + 1) * (1 - u) + h(xi + 1, yi + 1) * u) * v;
}

export class Galaxy {
  constructor(seed) {
    this.seed = seed >>> 0;
    this.cache = new Map();
    const r = rng(this.seed ^ 0xabcdef);
    const C = GAL / 2;
    this.capitals = { accord: [C + Math.floor(r() * 8 - 4), C + Math.floor(r() * 8 - 4)] };
    const a0 = r() * Math.PI * 2;
    ['khoss', 'ilithi', 'sarn', 'vael'].forEach((f, i) => {
      const a = a0 + i * (Math.PI * 2 / 4) + (r() - 0.5) * 0.6, d = (f === 'vael' ? 70 : 42) + r() * 12;
      this.capitals[f] = [Math.round(C + Math.cos(a) * d), Math.round(C + Math.sin(a) * d)];
    });
    this.radii = { accord: 30, khoss: 30, ilithi: 26, sarn: 22, vael: 12 };
    this.tOff = 0; // clients set this so their orbits line up with the host's clock
  }
  now() { return Date.now() / 1000 + this.tOff; }
  // Planets and stations orbit their star on tilted circular Keplerian-ish paths (inner bodies move faster),
  // so x/y/z are live getters driven by the shared clock rather than stored numbers.
  orbiter(o, c, rad, incl, node) {
    const w = 22 * Math.sqrt(1500 / rad) / rad, a0 = o.a0, gal = this; // ~20 units/s near the star, slower further out
    o.path = { cx: c.x, cy: c.y, cz: c.z, r: rad, w, incl, node };
    const at = () => orbitPoint(o.path, a0 + w * gal.now());
    Object.defineProperties(o, {
      x: { get: () => at()[0], enumerable: true },
      y: { get: () => at()[1], enumerable: true },
      z: { get: () => at()[2], enumerable: true },
    });
  }
  // territorial control: {owner, control 0..1}
  control(sx, sy) {
    const C = GAL / 2, dc = Math.hypot(sx - C, sy - C);
    if (dc > GAL_R) return { owner: null, control: 0, region: 'Intergalactic Void' };
    let best = null, bd = 1e9;
    const n = (vnoise(sx / 9, sy / 9, this.seed) - 0.5) * 14;
    for (const f of TERRITORIAL) {
      const [cx, cy] = this.capitals[f];
      const d = (Math.hypot(sx - cx, sy - cy) + n) / this.radii[f];
      if (d < bd) { bd = d; best = f; }
    }
    if (dc > GAL_R - 16 + n * 0.5) return { owner: 'hollow', control: clamp((dc - (GAL_R - 16)) / 16, 0.2, 1), region: 'the Hollow Rim' };
    if (bd > 1) return { owner: null, control: 0, region: (vnoise(sx / 20, sy / 20, this.seed + 7) > 0.55 ? 'the Ashen Reach' : 'the Frontier') };
    return { owner: best, control: clamp(1 - bd, 0, 1), region: FACTIONS[best].name };
  }
  sector(sx, sy) {
    const key = sectorKey(sx, sy);
    let s = this.cache.get(key); if (s) return s;
    const r = rng(hash3(sx, sy, this.seed));
    const ctl = this.control(sx, sy);
    // stars wander well off the sector centre (separate stream, so names/types stay stable), which hides the grid
    const rj = rng(hash3(sx, sy, this.seed ^ 0x5eed)), ox = sx * SECTOR, oz = sy * SECTOR;
    const cx = ox + SECTOR / 2 + (rj() + rj() - 1) * SECTOR * 0.36, cz = oz + SECTOR / 2 + (rj() + rj() - 1) * SECTOR * 0.36;
    const cy = (rj() + rj() - 1) * 2200; // systems sit above and below the galactic plane
    s = { sx, sy, key, ...ctl, planets: [], base: null, star: null, danger: 0 };
    if (ctl.region === 'Intergalactic Void' || sx < 0 || sy < 0 || sx >= GAL || sy >= GAL) { this.cache.set(key, s); s.danger = 0; return s; }
    const nameFaction = ctl.owner && ctl.owner !== 'hollow' ? ctl.owner : pick(r, ['accord', 'sarn', 'khoss']);
    // star
    let tot = STAR_TYPES.reduce((a, b) => a + b.w, 0), q = r() * tot, st = STAR_TYPES[0];
    for (const t of STAR_TYPES) { q -= t.w; if (q <= 0) { st = t; break; } }
    const starName = makeName(r, nameFaction, 2, 3);
    s.star = { name: starName, type: st.t, color: st.c, radius: st.r * (0.85 + r() * 0.3), x: cx, y: cy, z: cz };
    s.name = starName;
    const sr = s.star.radius, np = Math.floor(r() * 7), jit = [];
    for (let i = 0; i < np; i++) {
      jit.push(r()); const ang = r() * Math.PI * 2; // radial layout happens below, once the base is known
      const type = pick(r, i < 1 ? PTYPES_IN : i < 4 ? PTYPES_MID : PTYPES_OUT);
      const radius = type === 'gas' ? 260 + r() * 180 : 70 + r() * 110;
      const livable = LIVABLE[type];
      const inhabited = ctl.owner && ctl.owner !== 'hollow' ? r() < livable * (0.4 + ctl.control) : r() < livable * 0.15;
      const pf = inhabited ? (ctl.owner && ctl.owner !== 'hollow' ? ctl.owner : 'sarn') : null;
      const p = {
        id: `p:${sx}:${sy}:${i}`, name: starName + ' ' + roman(i + 1), type, radius, a0: ang,
        inhabited, faction: pf, pop: inhabited ? Math.round((0.1 + r() * 9.9) * livable * 10) / 10 : 0, seed: hash3(sx, sy, 1000 + i),
        ruins: !inhabited && r() < (ctl.owner === 'vael' ? 0.5 : 0.04), rings: type === 'gas' && r() < 0.5, tint: r(),
      };
      if (inhabited) p.authority = makePerson(p.seed, pf);
      s.planets.push(p);
    }
    const isCap = Object.entries(this.capitals).find(([f, c]) => c[0] === sx && c[1] === sy);
    let baseChance = ctl.owner && ctl.owner !== 'hollow' ? 0.05 + 0.28 * ctl.control : (ctl.owner === 'hollow' ? 0.0 : 0.06);
    if (isCap || r() < baseChance) {
      const bf = isCap ? isCap[0] : (ctl.owner && ctl.owner !== 'hollow' ? ctl.owner : 'sarn');
      const ang = r() * Math.PI * 2, laneJit = r();
      const id = `b:${sx}:${sy}`;
      const nm = isCap && bf === 'accord' ? 'Peterson Station'
        : bf === 'sarn' ? `${makeName(r, 'sarn')} Free Port` : bf === 'khoss' ? `Bastion ${makeName(r, 'khoss')}` : bf === 'ilithi' ? `Spire of ${makeName(r, 'ilithi')}`
        : bf === 'vael' ? `Vael Beacon ${roman(1 + Math.floor(r() * 9))}` : `Starbase ${makeName(r, 'accord', 1, 1)}-${100 + Math.floor(r() * 900)}`;
      s.base = { id, name: nm, faction: bf, a0: ang, laneJit, capital: !!isCap, officer: makePerson(hash3(sx, sy, 77), bf) };
    }
    // Orbital lanes: each body gets its own annulus, so nothing ever passes through anything else.
    // The station sits just outside the most populous world (or innermost, if the system is empty).
    let edge = sr + 600, busiest = -1;
    s.planets.forEach((p, i) => { if (p.pop > (s.planets[busiest]?.pop ?? 0)) busiest = i; });
    // Tilts come from their own stream too. Orbits of different radii can't meet whatever their tilt.
    const ri = rng(hash3(sx, sy, this.seed ^ 0x0b17)), sysNode = ri() * Math.PI * 2, sysIncl = (ri() - 0.5) * 0.3;
    const lane = (o, half, j, spread) => { const rad = edge + half + j * 220; edge = rad + half; this.orbiter(o, s.star, rad, sysIncl + (ri() - 0.5) * spread, sysNode + (ri() - 0.5) * 1.2); };
    if (s.base && busiest < 0) lane(s.base, 420, s.base.laneJit, 0.1);
    s.planets.forEach((p, i) => { lane(p, p.radius + 200, jit[i], 0.35); if (s.base && i === busiest) lane(s.base, 420, s.base.laneJit, 0.1); });
    s.danger = ctl.owner === 'hollow' ? 0.6 + ctl.control * 0.4 : !ctl.owner ? (s.region === 'the Ashen Reach' ? 0.75 : 0.45)
      : { accord: 0.12, khoss: 0.3, ilithi: 0.15, sarn: 0.25, vael: 0.2 }[ctl.owner] * (1.3 - ctl.control);
    this.cache.set(key, s);
    return s;
  }
  body(id) {
    if (typeof id !== 'string' || !/^[bp]:/.test(id)) return null;
    const p = id.split(':'), s = this.sector(+p[1], +p[2]);
    return p[0] === 'b' ? s.base : s.planets[+p[3]] || null;
  }
  startBase() { const [x, y] = this.capitals.accord; return this.sector(x, y).base; }
  // nearest starbase within a radius (sectors), searching outward
  nearestBase(x, z, maxR = 12) {
    const [sx, sy] = sectorOf(x, z); let best = null, bd = 1e18;
    for (let r = 0; r <= maxR; r++) {
      for (let i = -r; i <= r; i++) for (let j = -r; j <= r; j++) {
        if (Math.max(Math.abs(i), Math.abs(j)) !== r) continue;
        const b = this.sector(sx + i, sy + j).base;
        if (b) { const d = Math.hypot(b.x - x, b.z - z); if (d < bd) { bd = d; best = b; } }
      }
      if (best && r >= 1) break;
    }
    return best;
  }
}

// ------------------------------------------------------------------- missions
export function missionsAt(gal, locId, timeBucket) {
  const body = gal.body(locId); if (!body) return [];
  const [, sx, sy] = locId.split(':').map(Number);
  const out = [];
  for (let i = 0; i < 3; i++) {
    const r = rng(hash3(strHash(locId), timeBucket, i));
    const kind = pick(r, ['bounty', 'courier', 'survey', 'bounty']);
    const id = `${locId}#${timeBucket}#${i}`;
    if (kind === 'bounty') {
      const foe = r() < 0.6 ? 'corsair' : 'hollow', n = 2 + Math.floor(r() * 4);
      out.push({ id, kind, foe, n, got: 0, reward: n * (foe === 'hollow' ? 450 : 300), text: `Destroy ${n} ${FACTIONS[foe].name} vessels.` });
    } else {
      let tgt = null;
      for (let k = 0; k < 30 && !tgt; k++) {
        const dx = Math.round((r() - 0.5) * 30), dy = Math.round((r() - 0.5) * 30), s = gal.sector(sx + dx, sy + dy);
        if (kind === 'courier') { const p = s.planets.find(p => p.inhabited); if (p && p.id !== locId) tgt = { id: p.id, name: p.name, sx: s.sx, sy: s.sy }; }
        else if (s.star && (dx || dy)) tgt = { id: s.key, name: `the ${s.name} system`, sx: s.sx, sy: s.sy };
      }
      if (!tgt) continue;
      const dist = Math.hypot(tgt.sx - sx, tgt.sy - sy);
      out.push({ id, kind, target: tgt, reward: Math.round(150 + dist * 55), text: kind === 'courier' ? `Deliver sealed cargo to ${tgt.name} in sector ${tgt.sx}, ${tgt.sy}.` : `Survey ${tgt.name} in sector ${tgt.sx}, ${tgt.sy}.` });
    }
  }
  return out;
}

// point on a tilted circular orbit at angle a: [x, y, z]
export function orbitPoint(o, a) {
  const c = Math.cos(a) * o.r, sn = Math.sin(a) * o.r, ci = Math.cos(o.incl), cn = Math.cos(o.node), sg = Math.sin(o.node);
  return [o.cx + c * cn - sn * ci * sg, o.cy + sn * Math.sin(o.incl), o.cz + c * sg + sn * ci * cn];
}

// price factor by location & reputation
export function priceFactor(locId, rep = 0) { return (0.85 + (strHash(locId) % 1000) / 1000 * 0.3) * clamp(1.15 - rep / 200, 0.7, 1.4); }
