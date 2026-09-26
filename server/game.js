import fs from 'fs';
import path from 'path';
import {
  Galaxy, SECTOR, GAL, DISK_H, FACTIONS, TERRITORIAL, classStats, playerStats, warpSpeed, sectorOf, sectorKey, hash3, rng, pick, clamp,
  UPGRADES, MAX_UP, upgradeCost, ESCORTS, MAX_ESCORTS, PROPS, TORP_PRICE, missionsAt, priceFactor, makeName,
} from '../shared/galaxy.js';

const DT = 0.05, D2R = Math.PI / 180, TAU = Math.PI * 2;
const angDiff = (a, b) => { let d = (b - a) % TAU; if (d > Math.PI) d -= TAU; if (d < -Math.PI) d += TAU; return d; };
// Space is 3D: y is up. h is heading (yaw, 0 = north/-z, clockwise), p is pitch (nose up positive).
const bearing = (s, x, z) => Math.atan2(x - s.x, -(z - s.z));
const elev = (s, x, y, z) => Math.atan2(y - s.y, Math.hypot(x - s.x, z - s.z));
const dist = (a, b) => Math.hypot(a.x - b.x, (a.y || 0) - (b.y || 0), a.z - b.z);
const MAXP = 1.35; // pitch limit, just shy of straight up or down
// what an NPC hull carries, per faction: merchants are rich, raiders carry plunder, the Hollow carry almost nothing
const PURSE = { sarn: 1.7, corsair: 1.3, khoss: 1.1, accord: 1, ilithi: 1, vael: 1.5, hollow: 0.35 };
const SAFE_R = 2500; // a starbase protects captains docked there or this close to it
const norm = a => ((a % TAU) + TAU) % TAU;
// power distribution presets
const POWER = {
  balanced: { dmg: 1, shield: 1, impulse: 1, turn: 1, warp: 1 },
  shields: { dmg: 0.8, shield: 2.5, impulse: 1, turn: 1, warp: 1 },
  weapons: { dmg: 1.3, shield: 0.6, impulse: 1, turn: 1, warp: 1 },
  engines: { dmg: 0.85, shield: 0.8, impulse: 1.35, turn: 1.3, warp: 0.7 },
};
const PREFIX = { accord: 'AMS', khoss: 'KHV', ilithi: 'Lattice', sarn: 'SFC', vael: 'Vael', corsair: 'Corsair', hollow: 'Hollow' };

export class Game {
  constructor(seed, dataDir) {
    this.gal = new Galaxy(seed);
    this.seed = seed;
    this.dataDir = dataDir;
    fs.mkdirSync(path.join(dataDir, 'players'), { recursive: true });
    this.ships = new Map();
    this.torps = [];
    this.loot = [];
    this.players = new Map(); // connId -> session
    this.populated = new Map();
    this.events = [];
    this.time = 0; this.nextId = 1; this.tickN = 0;
    this.lastIncome = 0; this.lastSave = 0; this.lastSpawn = 0; this.lastBase = 0;
    // Teams are kept by captain name and saved to disk, so they outlast disconnects and restarts.
    // They end only when the leader disbands them or they drop to a single member.
    this.teamsFile = path.join(dataDir, 'teams.json');
    this.teams = new Map(); this.nextTeam = 1; // id -> { id, leader, members: [names] }
    try { for (const t of JSON.parse(fs.readFileSync(this.teamsFile, 'utf8'))) { this.teams.set(t.id, t); this.nextTeam = Math.max(this.nextTeam, t.id + 1); } } catch { }
    this.offers = new Map(); this.nextOffer = 1; // pending team offers, expire unanswered
    this.roster = new Map(); // lowercase name -> leaderboard summary, for every captain who has ever played here
    for (const f of fs.readdirSync(path.join(dataDir, 'players'))) {
      try { const pr = JSON.parse(fs.readFileSync(path.join(dataDir, 'players', f), 'utf8')); if (pr?.name) this.roster.set(pr.name.toLowerCase(), this.summary(pr)); } catch { }
    }
  }

  // ---------------------------------------------------------------- players
  loadProfile(name) {
    const f = path.join(this.dataDir, 'players', name.replace(/[^a-z0-9_-]/gi, '_').toLowerCase() + '.json');
    try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; }
  }
  saveProfile(p) {
    const pr = p.profile;
    if (p.ship) pr.pos = { x: p.ship.x, y: p.ship.y, z: p.ship.z };
    pr.lastSeen = Date.now();
    this.writeProfile(pr);
  }
  writeProfile(pr) {
    const f = path.join(this.dataDir, 'players', pr.name.replace(/[^a-z0-9_-]/gi, '_').toLowerCase() + '.json');
    fs.writeFileSync(f, JSON.stringify(pr, null, 1));
    this.roster.set(pr.name.toLowerCase(), this.summary(pr));
  }
  summary(pr) {
    const st = pr.stats || {};
    return { name: pr.name, ship: pr.shipName, credits: Math.floor(pr.credits || 0), kills: st.kills || 0, best: Math.max(st.bestLife || 0, st.life || 0), lastSeen: pr.lastSeen || pr.created || 0 };
  }
  join(connId, ws, data) {
    const name = String(data.name || 'Captain').slice(0, 24).trim() || 'Captain';
    // same captain reconnecting (page refresh, dropped link): the new session takes over
    for (const o of [...this.players.values()]) if (o.profile.name.toLowerCase() === name.toLowerCase()) { this.leave(o.id); try { o.ws.close(); } catch { } }
    let prof = this.loadProfile(name);
    const isNew = !prof;
    if (!prof) {
      const start = this.gal.startBase();
      prof = {
        name, species: data.species || 'Human', portrait: data.portrait || {}, background: data.background || 'Explorer', shipName: String(data.shipName || 'Wayfarer').slice(0, 24),
        credits: data.background === 'Trader' ? 3500 : 1500, rep: { accord: 10, khoss: 0, ilithi: 0, sarn: 5, vael: 0 }, upgrades: data.background === 'Veteran' ? { phasers: 1 } : {},
        props: [], escorts: [], mission: null, stats: { kills: 0, deaths: 0, missions: 0 }, respawn: start.id, pos: null, created: Date.now(),
      };
      if (data.background === 'Diplomat') for (const f of TERRITORIAL) prof.rep[f] += 15;
    }
    const p = { id: connId, ws, profile: prof, ship: null, dead: 0, course: null };
    this.players.set(connId, p);
    this.spawnPlayer(p, !isNew && prof.pos);
    prof.blocked ||= []; prof.stats.life ||= 0; prof.stats.bestLife ||= 0; prof.stats.pvpKills ||= 0;
    p.team = this.teamOfName(name)?.id || null;
    this.send(p, { t: 'welcome', seed: this.seed, now: this.gal.now(), you: p.ship.id, profile: prof, isNew });
    this.broadcast({ t: 'chat', from: 'SUBSPACE', text: `Captain ${name} has come aboard the ${prof.shipName}.` });
    for (const m of prof.inbox || []) this.send(p, { ...m, offline: true }); // messages that arrived while we were away
    if (prof.inbox?.length) { prof.inbox = []; this.writeProfile(prof); }
    if (p.team) { this.notifyTeam(p.team); for (const m of this.teamPlayers(p.team)) if (m !== p) this.say(m, `${name} is back online.`, 0); }
    return { ok: true };
  }
  leave(connId) {
    const p = this.players.get(connId); if (!p) return;
    if (p.team) for (const m of this.teamPlayers(p.team)) if (m !== p) this.send(m, { t: 'team', ...this.teamInfo(p.team, p) }); // still on the team, just offline
    for (const [id, o] of this.offers) if (o.from === p.id || o.to === p.id) { this.offers.delete(id); const other = this.players.get(o.from === p.id ? o.to : o.from); if (other) this.send(other, { t: 'teamOfferGone', id }); }
    this.saveProfile(p);
    if (p.ship) this.removeShip(p.ship);
    for (const s of [...this.ships.values()]) if (s.kind === 'escort' && s.pid === p.id) this.removeShip(s);
    this.players.delete(connId);
    this.broadcast({ t: 'chat', from: 'SUBSPACE', text: `Captain ${p.profile.name} has left the sector.` });
  }
  send(p, msg) { if (p.ws.readyState === 1) p.ws.send(JSON.stringify(msg)); }
  broadcast(msg) { for (const p of this.players.values()) this.send(p, msg); }
  say(p, text, pri = 1) { this.send(p, { t: 'say', text, pri }); }
  sendProfile(p) { this.send(p, { t: 'profile', profile: p.profile }); }

  spawnPlayer(p, pos) {
    const st = playerStats(p.profile.upgrades);
    let x, y, z;
    if (pos) { x = pos.x; y = pos.y || 0; z = pos.z; }
    else {
      const b = this.gal.body(p.profile.respawn) || this.gal.startBase();
      const a = Math.random() * TAU, r = (b.radius || 0) + 450;
      x = b.x + Math.cos(a) * r; y = b.y; z = b.z + Math.sin(a) * r;
    }
    const s = this.makeShip('player', 'accord', st, x, y, z, p.profile.shipName);
    s.pid = p.id; s.regen = st.regen;
    Object.assign(s, p.profile.prefs || {}); // captain's standing orders survive reconnects and new hulls
    p.ship = s; p.dead = 0; p.lastSector = null;
    // spawn escorts
    p.profile.escorts.forEach((e, i) => this.spawnEscort(p, e, i));
  }
  spawnEscort(p, e, slot) {
    const st = classStats('accord', ESCORTS[e.type].tier);
    st.impulse = Math.max(st.impulse, 360); st.maxWarp = 9;
    const s = this.makeShip('escort', 'accord', st, p.ship.x + (slot - 1) * 150, p.ship.y, p.ship.z + 200, e.name);
    s.cls = e.type[0].toUpperCase() + e.type.slice(1); s.pid = p.id; s.eid = e.id; s.slot = slot; s.mode = 'follow'; s.ai = { t: 0 };
  }
  makeShip(kind, faction, st, x, y, z, name) {
    const s = {
      id: this.nextId++, kind, faction, name, cls: st.cls, tier: st.tier, x, y, z, h: Math.random() * TAU, p: 0, pitchTo: null, pitchDir: 0, speed: 0, throttle: 0, warp: 0,
      maxHull: st.hull, hull: st.hull, maxShield: st.shield, shield: st.shield, shieldsUp: false, maxEnergy: st.energy, energy: st.energy,
      regen: st.regen || st.energy * 0.03, maxTorps: st.torps, torps: st.torps, tubes: st.tubes, dmg: st.dmg, range: st.range,
      impulse: st.impulse, turn: st.turn * D2R, maxWarp: st.maxWarp, size: st.size, target: null, turnTo: null, turnDir: 0,
      ap: null, orbit: null, docked: null, phCd: 0, tpCd: 0, lastHitBy: null, lastHitT: -99, alert: 'green', torpAcc: 0,
      power: 'balanced', fireAtWill: false, autoDef: true, autoRaised: false, lastCombat: -99, evasive: 0,
    };
    this.ships.set(s.id, s);
    return s;
  }
  removeShip(s) { s.dead = true; this.ships.delete(s.id); }
  ownerOf(s) { return s.pid ? this.players.get(s.pid) : null; }
  savePrefs(p) { const s = p.ship; p.profile.prefs = { power: s.power, fireAtWill: s.fireAtWill, autoDef: s.autoDef }; }
  refit(p) {
    const s = p.ship; if (!s) return;
    const st = playerStats(p.profile.upgrades), fr = k => s[k] / s['max' + k[0].toUpperCase() + k.slice(1)];
    const hf = fr('hull'), sf = fr('shield'), ef = fr('energy');
    Object.assign(s, { maxHull: st.hull, maxShield: st.shield, maxEnergy: st.energy, maxTorps: st.torps, tubes: st.tubes, dmg: st.dmg, impulse: st.impulse, maxWarp: st.maxWarp, regen: st.regen, range: st.range });
    s.hull = st.hull * hf; s.shield = st.shield * sf; s.energy = st.energy * ef;
  }

  // ---------------------------------------------------------------- commands
  command(connId, c, a) {
    const p = this.players.get(connId); if (!p) return;
    this.commandInner(p, c, a);
    this.snapFor(p); // instant feedback: the client sees the new state without waiting for the next tick
  }
  commandInner(p, c, a) {
    const s = p.ship;
    if (c === 'chat') { for (const o of this.players.values()) if (!this.blocks(o, p)) this.send(o, { t: 'chat', from: p.profile.name, text: String(a).slice(0, 200) }); return; }
    if (c === 'mp') return this.send(p, this.mpInfo(p));
    if (c === 'dm') return this.directMessage(p, a || {});
    if (c === 'block' || c === 'unblock') return this.setBlock(p, String(a || ''), c === 'block');
    if (c === 'teamOffer') return this.teamOffer(p, String(a || ''));
    if (c === 'teamReply') return this.teamReply(p, a || {});
    if (c === 'teamLeave') { if (!p.team) return this.say(p, 'We are not part of a team.'); this.leaveTeam(p); return this.say(p, 'We have left the team.'); }
    if (c === 'teamDisband') return this.disbandTeam(p);
    if (!s) return this.say(p, 'We are awaiting a replacement hull, Captain.');
    const clearNav = () => { s.ap = null; s.orbit = null; };
    const deg = v => clamp(+v || 0, -80, 80) * D2R;
    const undockCheck = () => { if (s.docked) { s.docked = null; this.say(p, 'Releasing docking clamps.', 0); } return false; };
    switch (c) {
      case 'throttle': if (undockCheck()) return; clearNav(); s.warp = 0; if (s.speed > s.impulse) s.speed = s.impulse; s.throttle = clamp(+a || 0, 0, 1); break;
      case 'warp': {
        if (undockCheck()) return; const w = clamp(Math.round(+a || 1), 1, 9);
        if (w > s.maxWarp) return this.say(p, `Our engines are rated for warp ${s.maxWarp} at most, Captain.`);
        if (s.energy < 50) return this.say(p, 'We do not have enough energy for warp.');
        s.orbit = null; if (s.ap) s.ap.manualWarp = true; s.warp = w; this.say(p, `Warp ${w}.`, 0); break;
      }
      case 'stop': clearNav(); s.warp = 0; s.throttle = 0; s.turnDir = 0; s.turnTo = null; s.pitchDir = 0; s.pitchTo = null; if (s.speed > s.impulse) s.speed = s.impulse; break;
      case 'turn': s.orbit = null; s.ap = null; s.turnTo = null; s.turnDir = clamp(+a || 0, -1, 1); break;
      case 'pitch': if (undockCheck()) return; s.orbit = null; s.ap = null; s.pitchTo = null; s.pitchDir = clamp(+a || 0, -1, 1); break;
      case 'pitchBy': if (undockCheck()) return; clearNav(); s.pitchDir = 0; s.pitchTo = clamp(s.p + deg(a), -MAXP, MAXP); if (!s.throttle && !s.warp) s.throttle = 0.5; break;
      case 'level': clearNav(); s.pitchDir = 0; s.pitchTo = 0; break;
      case 'heading': { // a: degrees, or {h, mark} where mark is elevation in degrees ("heading 270 mark 30")
        if (undockCheck()) return; clearNav(); const o = typeof a === 'object' && a ? a : { h: a };
        s.turnDir = 0; s.turnTo = norm((+o.h || 0) * D2R); if (o.mark != null) { s.pitchDir = 0; s.pitchTo = deg(o.mark); }
        if (!s.throttle && !s.warp) s.throttle = 0.5; break;
      }
      case 'turnBy': if (undockCheck()) return; clearNav(); s.turnDir = 0; s.turnTo = norm(s.h + (+a || 0) * D2R); if (!s.throttle && !s.warp) s.throttle = 0.5; break;
      case 'shields': s.shieldsUp = !!a; if (s.docked && a) s.shieldsUp = false; break;
      case 'alert': s.alert = a; if (a === 'red') s.shieldsUp = true; if (a === 'green') s.shieldsUp = false; break;
      case 'target': { const t = this.ships.get(+a); if (t && t !== s) s.target = t.id; else s.target = null; break; }
      case 'phaser': this.firePhaser(s, p); break;
      case 'torp': this.fireTorps(s, a === 'all' ? s.tubes : clamp(+a || 1, 1, s.tubes), p); break;
      case 'course': { // a: {x,z,name,then,body,follow,engage}
        if (!a || !isFinite(a.x) || !isFinite(a.z)) return;
        s.orbit = null;
        p.course = { x: +a.x, y: isFinite(+a.y) && a.y !== null ? +a.y : s.y, z: +a.z, name: String(a.name || 'destination').slice(0, 60), then: a.then || null, body: a.body || null, follow: a.follow || null, stopD: +a.stopD || 400 };
        if (a.engage) { if (undockCheck()) { p.course = null; return; } s.ap = p.course; p.course = null; }
        break;
      }
      case 'engage': if (!p.course) return this.say(p, 'No course is laid in, Captain.'); if (undockCheck()) return; s.ap = p.course; p.course = null; s.orbit = null; this.say(p, 'Engaging.', 0); break;
      case 'orbit': this.doOrbit(s, p, a); break;
      case 'dock': this.doDock(s, p); break;
      case 'undock':
        if (!s.docked) return this.say(p, 'We are not docked.');
        s.docked = null; s.throttle = 0.2; this.say(p, 'Clamps released.'); break;
      case 'escorts': for (const e of this.ships.values()) if (e.kind === 'escort' && e.pid === p.id) e.mode = a; break;
      case 'buy': this.buy(p, a); break;
      case 'missions': {
        const b = this.gal.body(a); if (!b || dist(b, s) > 25000) return this.say(p, 'They are out of comm range.');
        this.send(p, { t: 'missions', at: a, list: missionsAt(this.gal, a, Math.floor(Date.now() / 1800000)) }); break;
      }
      case 'accept': {
        const b = this.gal.body(a.at); if (!b || dist(b, s) > 25000) return;
        const m = missionsAt(this.gal, a.at, Math.floor(Date.now() / 1800000)).find(m => m.id === a.id);
        if (!m) return this.say(p, 'That contract is no longer available.');
        if (p.profile.mission) this.say(p, 'Our previous contract has been cancelled.', 0);
        m.from = b.name; p.profile.mission = m; this.sendProfile(p);
        this.say(p, `Contract accepted.`); break;
      }
      case 'abandon': p.profile.mission = null; this.sendProfile(p); this.say(p, 'Contract abandoned.'); break;
      case 'power': if (['balanced', 'shields', 'weapons', 'engines'].includes(a)) s.power = a; this.savePrefs(p); break;
      case 'fireAtWill': s.fireAtWill = !!a; this.savePrefs(p); break;
      case 'autoDef': s.autoDef = !!a; this.savePrefs(p); break;
      case 'evasive': if (undockCheck()) return; s.orbit = null; s.ap = null; s.warp = 0; s.evasive = this.time + 10; s.throttle = 1; break;
      case 'retreat': {
        if (undockCheck()) return;
        let th = null, bd = 15000;
        for (const o of this.ships.values()) { const d = dist(s, o); if (d < bd && (this.hostile(s, o) || o.target === s.id)) { bd = d; th = o; } }
        const away = th ? bearing(th, s.x, s.z) : s.h + Math.PI;
        s.orbit = null; s.shieldsUp = true; p.course = null;
        s.ap = { x: s.x + Math.sin(away) * 60000, y: s.y, z: s.z - Math.cos(away) * 60000, name: 'a safe distance', stopD: 500 };
        this.say(p, th ? `Breaking away from ${th.name}. Shields up.` : 'Moving to a safe distance.'); break;
      }
      case 'respawnHere': {
        const at = s.docked || s.orbit?.pid; const pr = p.profile;
        if (!at || !pr.props.some(x => x.at === at)) return this.say(p, 'We need to be docked or orbiting at one of your properties to register residency.');
        pr.respawn = at; this.sendProfile(p); this.say(p, 'Residency updated. If the ship is lost, a replacement will be delivered here.'); break;
      }
    }
  }

  doOrbit(s, p, pid) {
    let best = null, bd = 1e9;
    const [sx, sy] = sectorOf(s.x, s.z);
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const pl of this.gal.sector(sx + i, sy + j).planets) {
      if (pid && pl.id !== pid) continue;
      const d = dist(s, pl) - pl.radius; if (d < bd) { bd = d; best = pl; }
    }
    if (!best) return this.say(p, 'No planets in range.');
    if (bd > 1400) {
      p.course = null;
      s.ap = { x: best.x, y: best.y, z: best.z, name: best.name, then: 'orbit', body: best.id, stopD: best.radius + 350 };
      return this.say(p, `Heading to orbit ${best.name}.`);
    }
    s.warp = 0; s.ap = null; s.turnTo = null; s.turnDir = 0; s.pitchTo = null; s.pitchDir = 0; s.p = 0;
    const r = clamp(Math.hypot(s.x - best.x, s.z - best.z), best.radius + 140, best.radius + 500);
    s.orbit = { pid: best.id, cx: best.x, cz: best.z, r, ang: Math.atan2(s.z - best.z, s.x - best.x) };
    this.say(p, `Orbiting ${best.name}.`);
    this.checkMission(p);
  }
  doDock(s, p) {
    if (s.docked) return this.say(p, 'We are already docked.');
    let b = this.gal.nearestBase(s.x, s.z, 1);
    // orbital docks owned by the player count as docking points
    if (s.orbit && p.profile.props.some(x => x.type === 'odock' && x.at === s.orbit.pid)) b = { ...this.gal.body(s.orbit.pid), id: s.orbit.pid, odock: true };
    if (!b) return this.say(p, 'There is no starbase in this area, Captain.');
    const d = dist(s, b);
    const rep = p.profile.rep[b.faction] || 0;
    if (rep < -30 && !b.odock) return this.say(p, `${b.name} has refused our docking request. Our standing with the ${FACTIONS[b.faction].name} is too low.`);
    if (d > 900 && !b.odock) {
      p.course = null; s.orbit = null;
      s.ap = { x: b.x, y: b.y, z: b.z, name: b.name, then: 'dock', body: b.id, stopD: 450 };
      return this.say(p, `Approaching ${b.name} to dock.`);
    }
    s.docked = b.id; s.orbit = null; s.ap = null; s.warp = 0; s.throttle = 0; s.speed = 0; s.shieldsUp = false; s.turnDir = 0; s.turnTo = null; s.pitchTo = null; s.pitchDir = 0; s.p = 0;
    if (!b.odock) { const a = Math.atan2(s.z - b.z, s.x - b.x); s.x = b.x + Math.cos(a) * 260; s.y = b.y; s.z = b.z + Math.sin(a) * 260; s.h = norm(bearing(s, b.x, b.z)); }
    s.dockOff = { dx: s.x - b.x, dy: s.y - b.y, dz: s.z - b.z }; // stations orbit, so the clamps carry us along
    this.say(p, `Docked at ${b.name}. Repairs under way.`);
    this.send(p, { t: 'docked', at: b.id });
  }

  buy(p, item) {
    const s = p.ship, pr = p.profile;
    const at = s.docked || s.orbit?.pid;
    if (!at) return this.say(p, 'We need to be docked at a starbase, or in orbit of a settled world, to make purchases.');
    const body = this.gal.body(at); if (!body) return;
    const isBase = at[0] === 'b' && !s.docked?.startsWith?.('p');
    if (!isBase && !body.inhabited) return this.say(p, 'There is no market on this world.');
    const pf = priceFactor(at, pr.rep[body.faction] || 0);
    const pay = (cost, what) => {
      cost = Math.round(cost);
      if (pr.credits < cost) { this.say(p, `We cannot afford ${what}. It costs ${cost} credits and we have ${Math.floor(pr.credits)}.`); return false; }
      pr.credits -= cost; this.say(p, `Purchased ${what} for ${cost} credits.`); return true;
    };
    if (item === 'torps') {
      const need = s.maxTorps - s.torps; if (!need) return this.say(p, 'Our torpedo magazine is already full.');
      if (pay(need * TORP_PRICE * pf, `${need} torpedoes`)) s.torps = s.maxTorps;
    } else if (item === 'repair') {
      const cost = (s.maxHull - s.hull) * 3 * pf; if (cost < 1) return this.say(p, 'The hull is intact, Captain.');
      if (pay(cost, 'hull repairs')) s.hull = s.maxHull;
    } else if (item.startsWith('up_')) {
      const k = item.slice(3); if (!UPGRADES[k]) return;
      if (!isBase) return this.say(p, 'Upgrades are only available at starbases.');
      const lvl = pr.upgrades[k] || 0; if (lvl >= MAX_UP) return this.say(p, `The ${UPGRADES[k].name} is already at maximum.`);
      if (pay(upgradeCost(lvl) * pf, `${UPGRADES[k].name}, level ${lvl + 1}`)) { pr.upgrades[k] = lvl + 1; this.refit(p); }
    } else if (item.startsWith('escort_')) {
      const k = item.slice(7); if (!ESCORTS[k]) return;
      if (!isBase) return this.say(p, 'Escort vessels are commissioned at starbases.');
      if (pr.escorts.length >= MAX_ESCORTS) return this.say(p, `Wayfarer command authority is limited to ${MAX_ESCORTS} escorts.`);
      if (pay(ESCORTS[k].cost * pf, `a ${ESCORTS[k].name}`)) {
        const e = { id: 'e' + Date.now().toString(36), type: k, name: `${pr.shipName} Escort ${'ABC'[pr.escorts.length]}` };
        pr.escorts.push(e); this.spawnEscort(p, e, pr.escorts.length - 1);
      }
    } else if (PROPS[item]) {
      const P = PROPS[item];
      if ((P.where === 'base') !== isBase) return this.say(p, `A ${P.name} must be bought ${P.where === 'base' ? 'at a starbase' : 'while orbiting a settled world'}.`);
      if (pr.props.some(x => x.type === item && x.at === at)) return this.say(p, `We already own a ${P.name} here.`);
      if (pay(P.cost * pf, `a ${P.name} at ${body.name}`)) { pr.props.push({ type: item, at, name: body.name }); if (!pr.props.some(x => x.at === pr.respawn)) pr.respawn = at; }
    } else return this.say(p, 'That item is not available here.');
    this.sendProfile(p); this.saveProfile(p);
  }

  // ---------------------------------------------------------------- multiplayer
  byName(name) { const n = name.trim().toLowerCase(); return [...this.players.values()].find(o => o.profile.name.toLowerCase() === n) || [...this.players.values()].find(o => o.profile.name.toLowerCase().split(' ')[0] === n); }
  blocks(o, p) { return (o.profile.blocked || []).some(b => b.toLowerCase() === p.profile.name.toLowerCase()); } // o has blocked p
  posOf(p) { const s = p.ship, pos = s ? { x: s.x, y: s.y, z: s.z } : p.profile.pos; if (!pos) return null; const [sx, sy] = sectorOf(pos.x, pos.z); return { x: Math.round(pos.x), y: Math.round(pos.y || 0), z: Math.round(pos.z), sx, sy }; }
  mpInfo(p) {
    const now = Date.now();
    for (const o of this.players.values()) this.roster.set(o.profile.name.toLowerCase(), this.summary(o.profile)); // live numbers
    const online = new Set([...this.players.values()].map(o => o.profile.name.toLowerCase())), all = [...this.roster.values()];
    const top = k => all.filter(x => x[k] > 0).sort((a, b) => b[k] - a[k]).slice(0, 10).map(x => ({ name: x.name, ship: x.ship, v: Math.floor(x[k]), online: online.has(x.name.toLowerCase()) }));
    return {
      t: 'mp', you: p.profile.name, boards: { credits: top('credits'), kills: top('kills'), best: top('best') },
      active: [...this.players.values()].map(o => ({ name: o.profile.name, ship: o.profile.shipName, pos: this.posOf(o), alive: !!o.ship, mate: !!p.team && o.team === p.team, you: o === p })),
      recent: all.filter(x => !online.has(x.name.toLowerCase()) && now - x.lastSeen < 7 * 864e5).sort((a, b) => b.lastSeen - a.lastSeen).slice(0, 25).map(x => ({ name: x.name, ship: x.ship, ago: Math.round((now - x.lastSeen) / 1000) })),
      ...this.teamInfo(p.team),
      blocked: p.profile.blocked || [],
      caches: this.loot.filter(l => l.cache && !l.npc && l.life > 0).map(l => { const [sx, sy] = sectorOf(l.x, l.z); return { id: l.id, owner: l.owner, credits: l.credits, x: Math.round(l.x), y: Math.round(l.y), z: Math.round(l.z), sx, sy, life: Math.round(l.life) }; }),
    };
  }
  directMessage(p, a) {
    const text = String(a.text || '').trim().slice(0, 300), to = String(a.to || '').trim();
    if (!text || !to) return;
    const msg = { t: 'dm', from: p.profile.name, ship: p.profile.shipName, text, pos: this.posOf(p), ts: Date.now() };
    const q = this.byName(to);
    if (q) {
      if (q === p) return this.say(p, 'Talking to yourself, Captain?');
      if (!this.blocks(q, p)) this.send(q, msg); // a blocked sender is never told
      return this.send(p, { t: 'dmSent', to: q.profile.name, text });
    }
    const r = this.roster.get(to.toLowerCase()) || [...this.roster.values()].find(x => x.name.toLowerCase().split(' ')[0] === to.toLowerCase());
    if (!r) return this.say(p, `No Wayfarer named ${to} is on record.`);
    const pr = this.loadProfile(r.name); if (!pr) return;
    if (!(pr.blocked || []).some(b => b.toLowerCase() === p.profile.name.toLowerCase())) { pr.inbox = [...(pr.inbox || []), msg].slice(-30); this.writeProfile(pr); }
    this.send(p, { t: 'dmSent', to: r.name, text, offline: true });
  }
  setBlock(p, name, on) {
    const pr = p.profile, n = name.trim(); if (!n) return;
    const known = this.byName(n)?.profile.name || this.roster.get(n.toLowerCase())?.name || n;
    if (known.toLowerCase() === pr.name.toLowerCase()) return this.say(p, 'We cannot block ourselves, Captain.');
    pr.blocked = (pr.blocked || []).filter(b => b.toLowerCase() !== known.toLowerCase());
    if (on) pr.blocked.push(known);
    this.saveProfile(p); this.sendProfile(p);
    this.say(p, on ? `Blocking all messages from ${known}.` : `${known} is no longer blocked.`, 0);
  }
  teamOffer(p, name) {
    const q = this.byName(name);
    if (!q) return this.say(p, `${name || 'That captain'} is not online.`);
    if (q === p) return this.say(p, 'We are already on our own side, Captain.');
    if (p.team && p.team === q.team) return this.say(p, `${q.profile.name} is already on our team.`);
    if (p.team && this.teams.get(p.team).members.length >= 6) return this.say(p, 'Our team is full. Six ships at most.');
    if ([...this.offers.values()].some(o => o.from === p.id && o.to === q.id)) return this.say(p, `We are still waiting for ${q.profile.name} to answer.`);
    const id = this.nextOffer++;
    this.offers.set(id, { id, from: p.id, to: q.id, exp: this.time + 30 });
    if (!this.blocks(q, p)) this.send(q, { t: 'teamOffer', id, from: p.profile.name, ship: p.profile.shipName, secs: 30 }); // blocked: it just times out
    this.say(p, `Team offer sent to ${q.profile.name}.`, 0);
  }
  teamReply(p, a) {
    const o = this.offers.get(+a.id); if (!o || o.to !== p.id) return;
    this.offers.delete(o.id);
    const from = this.players.get(o.from); if (!from) return this.say(p, 'That captain has left.');
    if (!a.accept) { this.say(from, `${p.profile.name} declined our team offer.`); return; }
    if (from.team && this.teams.get(from.team).members.length >= 6) return this.say(p, 'Their team is already full.');
    if (p.team) this.leaveTeam(p);
    let t = from.team && this.teams.get(from.team);
    if (!t) { t = { id: this.nextTeam++, leader: from.profile.name, members: [from.profile.name] }; this.teams.set(t.id, t); from.team = t.id; }
    t.members.push(p.profile.name); p.team = t.id; this.saveTeams();
    for (const m of this.teamPlayers(t.id)) this.say(m, m === p ? `We have joined ${t.leader}'s team.` : `${p.profile.name} has joined our team.`);
    this.notifyTeam(t.id);
  }
  teamOfName(name) { const n = name.toLowerCase(); return [...this.teams.values()].find(t => t.members.some(m => m.toLowerCase() === n)) || null; }
  teamPlayers(tid) { const t = this.teams.get(tid); if (!t) return []; const names = new Set(t.members.map(m => m.toLowerCase())); return [...this.players.values()].filter(o => names.has(o.profile.name.toLowerCase())); }
  teamInfo(tid, gone = null) {
    const t = tid && this.teams.get(tid); if (!t) return { team: [], leader: null, online: [] };
    const on = new Set(this.teamPlayers(tid).filter(o => o !== gone).map(o => o.profile.name.toLowerCase()));
    return { team: t.members, leader: t.leader, online: t.members.filter(m => on.has(m.toLowerCase())) };
  }
  saveTeams() { try { fs.writeFileSync(this.teamsFile, JSON.stringify([...this.teams.values()], null, 1)); } catch (e) { console.error('[game] could not save teams', e.message); } }
  leaveTeam(p) {
    const t = p.team && this.teams.get(p.team); p.team = null; this.send(p, { t: 'team', ...this.teamInfo(null) });
    if (!t) return;
    t.members = t.members.filter(m => m.toLowerCase() !== p.profile.name.toLowerCase());
    if (t.members.length < 2) return this.endTeam(t, 'The team has disbanded.'); // a team of one is no team
    if (t.leader.toLowerCase() === p.profile.name.toLowerCase()) t.leader = t.members[0];
    this.saveTeams();
    for (const m of this.teamPlayers(t.id)) this.say(m, `${p.profile.name} has left the team.${t.leader === m.profile.name ? ' We are now the team leader.' : ''}`, 0);
    this.notifyTeam(t.id);
  }
  disbandTeam(p) {
    const t = p.team && this.teams.get(p.team);
    if (!t) return this.say(p, 'We are not part of a team.');
    if (t.leader.toLowerCase() !== p.profile.name.toLowerCase()) return this.say(p, `Only the team leader, ${t.leader}, can disband the team. We can leave it instead.`);
    this.endTeam(t, `${p.profile.name} has disbanded the team.`);
  }
  endTeam(t, why) {
    const members = this.teamPlayers(t.id);
    this.teams.delete(t.id); this.saveTeams();
    for (const m of members) { m.team = null; this.send(m, { t: 'team', ...this.teamInfo(null) }); this.say(m, why, 0); }
  }
  notifyTeam(tid) { const info = this.teamInfo(tid); for (const m of this.teamPlayers(tid)) this.send(m, { t: 'team', ...info }); }
  // same captain, or captains on the same team (escorts count as their captain's)
  sameTeam(a, b) {
    const pa = a && (a.pid ? this.players.get(a.pid) : null), pb = b && (b.pid ? this.players.get(b.pid) : null);
    return !!(pa && pb && (pa === pb || (pa.team && pa.team === pb.team)));
  }

  // ---------------------------------------------------------------- combat
  // captains may not fight each other into or out of a starbase's protection
  protectedFrom(s, t, p) {
    if (t.safe) { if (p) this.say(p, `${t.name} is under the protection of ${t.safe}.`); return true; }
    if (s.safe && t.pid) { if (p) this.say(p, `Station law, Captain. ${s.safe} forbids firing on other captains from here.`); return true; }
    return false;
  }
  firePhaser(s, p) {
    const t = this.ships.get(s.target);
    if (!t) return p && this.say(p, 'No target selected.');
    if (this.protectedFrom(s, t, p)) return;
    if (s.warp > 0) return p && this.say(p, 'Not at warp, Captain.');
    if (s.docked) return p && this.say(p, 'Weapons locked while docked.');
    if (this.sameTeam(s, t)) return p && this.say(p, `${t.name} is on our team, Captain.`);
    const d = dist(s, t);
    if (d > s.range) return p && this.say(p, `Out of range. ${(d / 1000).toFixed(1)} thousand.`);
    if (s.phCd > 0) return;
    const cost = 25 + s.dmg * 0.8;
    if (s.energy < cost) return p && this.say(p, 'Not enough energy.');
    s.energy -= cost; s.phCd = 1.0 * (s.power === 'weapons' ? 0.75 : 1);
    // evasive targets at range shrug off some beams
    const miss = t.evasive > this.time && d > 900 && Math.random() < 0.3;
    this.events.push({ e: 'phaser', a: s.id, b: t.id, f: s.faction, x: s.x, y: s.y, z: s.z, miss });
    if (!miss) this.damage(t, s.dmg * POWER[s.power].dmg * (1 - 0.45 * d / s.range) * (0.9 + Math.random() * 0.2), s);
  }
  // player ship reflexes: raise shields, red alert, lock the attacker (toggle: autoDef)
  autoDefend(s, src) {
    s.lastCombat = this.time;
    const p = this.ownerOf(s); if (!p || !s.autoDef || s.docked) return;
    let changed = false;
    if (!s.shieldsUp) { s.shieldsUp = true; changed = true; }
    if (s.alert !== 'red') { s.alert = 'red'; s.autoRaised = true; changed = true; }
    const cur = this.ships.get(s.target);
    if (src && this.ships.has(src.id) && src.pid !== s.pid && (!cur || !(this.hostile(s, cur) || cur.target === s.id))) { s.target = src.id; changed = true; }
    if (changed) this.send(p, { t: 'autodef', by: src?.name || 'unknown', id: src?.id });
  }
  fireTorps(s, n, p) {
    if (s.warp > 0) return p && this.say(p, 'Not at warp, Captain.');
    if (s.docked) return p && this.say(p, 'Weapons locked while docked.');
    if (s.torps <= 0) return p && this.say(p, 'Torpedoes depleted.');
    if (s.tpCd > 0) return p && this.say(p, 'Torpedo tubes are reloading.', 0);
    n = Math.min(n, s.torps, s.tubes);
    const t = this.ships.get(s.target);
    if (t && this.protectedFrom(s, t, p)) return;
    for (let i = 0; i < n; i++) {
      const spread = n > 1 ? (i / (n - 1) - 0.5) * 0.5 : 0;
      this.torps.push({ id: this.nextId++, x: s.x, y: s.y, z: s.z, h: norm((t ? bearing(s, t.x, t.z) : s.h) + spread), p: t ? elev(s, t.x, t.y, t.z) : s.p, v: 1300, owner: s.id, pid: s.pid, f: s.faction, target: t?.id, life: 7, dmg: 40 + s.tier * 12 + (s.kind === 'player' ? 15 : 0) });
    }
    s.torps -= n; s.tpCd = 1.8;
    this.events.push({ e: 'torp', a: s.id, n, x: s.x, y: s.y, z: s.z });
    if (p && n > 1) this.say(p, `${n} torpedoes away.`, 0);
  }
  damage(t, dmg, src) {
    if (t.dead || this.sameTeam(t, src) || t.safe) return; // no friendly fire; nothing touches a ship under station protection
    if (t.docked) dmg *= 0.25; // an orbital dock gives some cover, not immunity
    let shield = false;
    if (t.shieldsUp && t.shield > 0) { const a = Math.min(t.shield, dmg); t.shield -= a; dmg -= a; shield = true; }
    t.hull -= dmg;
    t.lastHitBy = src.id; t.lastHitT = this.time;
    this.events.push({ e: 'hit', id: t.id, s: shield, x: t.x, y: t.y, z: t.z, fx: src.x, fy: src.y ?? t.y, fz: src.z });
    if (t.kind === 'player') this.autoDefend(t, src);
    if (t.kind === 'npc' || t.kind === 'escort') t.lastCombat = this.time;
    const sp = this.ownerOf(src);
    if (t.kind === 'npc') {
      t.ai.aggro.add(src.id);
      if (sp && sp.ship) t.ai.aggro.add(sp.ship.id);
      if (sp && TERRITORIAL.includes(t.faction) && !t.ai.wasHostile) sp.profile.rep[t.faction] = (sp.profile.rep[t.faction] || 0) - 1;
      for (const o of this.ships.values()) if (o.kind === 'npc' && o.faction === t.faction && o !== t && dist(o, t) < 6000) o.ai.aggro.add(src.id);
    }
    if (t.hull <= 0) this.kill(t, src);
  }
  kill(t, src) {
    this.events.push({ e: 'boom', id: t.id, x: t.x, y: t.y, z: t.z, size: t.size });
    this.removeShip(t);
    const sp = this.ownerOf(src);
    if (t.kind === 'npc' && sp) {
      const pr = sp.profile; pr.stats.kills++;
      let bounty = 0;
      if (t.faction === 'corsair' || t.faction === 'hollow') { bounty = t.tier * (t.faction === 'hollow' ? 160 : 120); for (const f of ['accord', 'sarn', 'ilithi']) pr.rep[f] = Math.min(100, (pr.rep[f] || 0) + 1); }
      else { if (t.ai.wasHostile) bounty = t.tier * 40; else pr.rep[t.faction] = (pr.rep[t.faction] || 0) - 12; }
      const m = pr.mission;
      if (m && m.kind === 'bounty' && m.foe === t.faction) {
        m.got++;
        if (m.got >= m.n) this.completeMission(sp); else this.say(sp, `Contract progress: ${m.got} of ${m.n}.`, 0);
      }
      if (bounty) { pr.credits += bounty; this.say(sp, `Target destroyed. Bounty ${bounty} credits.${t.credits ? ` Their hold is adrift: ${t.credits} credits.` : ''}`); }
      else this.say(sp, `Target destroyed.${t.credits ? ` Their hold is adrift: ${t.credits} credits.` : ''}`);
      this.sendProfile(sp);
    }
    // whatever killed it, an NPC's credits spill out of the wreck for anyone to scoop up
    if (t.kind === 'npc' && t.credits > 0) {
      const a = Math.random() * TAU;
      this.loot.push({ id: this.nextId++, x: t.x, y: t.y, z: t.z, vx: Math.cos(a) * 25, vz: Math.sin(a) * 25, credits: t.credits, torps: Math.random() < 0.4 ? 2 : 0, life: 300, cache: true, npc: true, owner: t.name });
    }
    if (t.kind === 'escort') {
      const op = this.players.get(t.pid);
      if (op) { op.profile.escorts = op.profile.escorts.filter(e => e.id !== t.eid); this.say(op, `We have lost ${t.name}.`); this.sendProfile(op); }
    }
    if (t.kind === 'player') {
      const op = this.players.get(t.pid); if (!op) return;
      const st = op.profile.stats;
      op.ship = null; op.dead = this.time; st.deaths++;
      st.bestLife = Math.max(st.bestLife || 0, st.life || 0); st.life = 0; // survival streak ends here
      // every credit aboard drifts at the wreck for a while; anyone who flies close enough can claim it
      const amt = Math.floor(op.profile.credits), [sx, sy] = sectorOf(t.x, t.z);
      op.profile.credits -= amt;
      if (amt > 0) this.loot.push({ id: this.nextId++, x: t.x, y: t.y, z: t.z, vx: 0, vz: 0, credits: amt, torps: 0, life: 600, cache: true, owner: op.profile.name });
      op.profile.pos = null;
      for (const e of [...this.ships.values()]) if (e.kind === 'escort' && e.pid === op.id) this.removeShip(e);
      this.send(op, { t: 'dead', by: src.name, dropped: amt, at: { x: Math.round(t.x), y: Math.round(t.y), z: Math.round(t.z), sx, sy } });
      if (sp && sp !== op) { sp.profile.stats.kills++; sp.profile.stats.pvpKills = (sp.profile.stats.pvpKills || 0) + 1; this.sendProfile(sp); }
      this.broadcast({ t: 'chat', from: 'SUBSPACE', text: `${op.profile.shipName} was destroyed by ${src.name}.${amt ? ` ${amt.toLocaleString()} credits are adrift in sector ${sx}, ${sy}.` : ''}` });
      this.saveProfile(op);
    }
  }
  completeMission(p) {
    const m = p.profile.mission; if (!m) return;
    p.profile.credits += m.reward; p.profile.stats.missions++;
    const b = this.gal.body(m.id.split('#')[0]);
    if (b?.faction) p.profile.rep[b.faction] = Math.min(100, (p.profile.rep[b.faction] || 0) + 4);
    p.profile.mission = null;
    this.say(p, `Contract complete. ${m.reward} credits.`);
    this.sendProfile(p); this.saveProfile(p);
  }
  checkMission(p) {
    const m = p.profile.mission, s = p.ship; if (!m || !s) return;
    if (m.kind === 'courier' && s.orbit?.pid === m.target.id) this.completeMission(p);
    if (m.kind === 'survey') { const [sx, sy] = sectorOf(s.x, s.z); if (sectorKey(sx, sy) === m.target.id && s.warp === 0) this.completeMission(p); }
  }
  hostile(a, b) {
    if (a === b || a.dead || b.dead) return false;
    if (a.kind === 'npc' && a.ai.aggro.has(b.id)) return true;
    if (b.kind === 'npc' && b.ai.aggro.has(a.id)) return true;
    const pa = this.ownerOf(a), pb = this.ownerOf(b);
    if (pa && pb) {
      if (this.sameTeam(a, b)) return false;
      return (a.lastHitBy === b.id || b.lastHitBy === a.id) && this.time - Math.max(a.lastHitT, b.lastHitT) < 30;
    }
    const hA = a.faction === 'corsair' || a.faction === 'hollow', hB = b.faction === 'corsair' || b.faction === 'hollow';
    if (a.kind === 'npc' && b.kind === 'npc') return (hA || hB) && a.faction !== b.faction;
    const npc = a.kind === 'npc' ? a : b, pl = pa || pb;
    if (npc.faction === 'corsair' || npc.faction === 'hollow') return true;
    return pl ? (pl.profile.rep[npc.faction] || 0) < -40 : false;
  }

  // ---------------------------------------------------------------- AI
  npcAI(s) {
    const ai = s.ai; ai.t -= DT; if (ai.t > 0) return; ai.t = 0.4;
    let tgt = s.target && this.ships.get(s.target);
    if (tgt && (dist(s, tgt) > 9000 || !this.hostile(s, tgt) || tgt.warp > 3 || tgt.safe)) tgt = null;
    if (!tgt) {
      let bd = 7000;
      for (const o of this.ships.values()) { if (o.warp > 3 || o.safe) continue; const d = dist(s, o); if (d < bd && this.hostile(s, o)) { bd = d; tgt = o; } }
    }
    s.target = tgt ? tgt.id : null;
    if (tgt) {
      if (this.ownerOf(tgt)) { ai.wasHostile = true; if (tgt.kind === 'player' && dist(s, tgt) < 7000) this.autoDefend(tgt, s); }
      s.shieldsUp = true; s.warp = 0;
      const d = dist(s, tgt), b = bearing(s, tgt.x, tgt.z);
      if (s.hull < s.maxHull * 0.2 && s.faction !== 'hollow' && !ai.brave) {
        s.turnTo = norm(b + Math.PI); s.pitchTo = -elev(s, tgt.x, tgt.y, tgt.z) * 0.5; s.throttle = 1; if (d > 2500) { s.warp = 4; ai.fled = true; } return;
      }
      s.turnTo = norm(d > 1700 ? b : d < 700 ? b + Math.PI * 0.65 * ai.side : b + Math.PI * 0.42 * ai.side);
      s.pitchTo = clamp(elev(s, tgt.x, tgt.y, tgt.z) + (d < 1700 ? 0.35 * (ai.vside || 1) : 0), -1, 1); // strafing runs climb or dive past
      s.throttle = 1;
      if (d < s.range * 0.95 && Math.random() < 0.75) this.firePhaser(s);
      if (s.torps > 0 && d < 4500 && s.tpCd <= 0 && Math.random() < 0.15) this.fireTorps(s, 1 + (Math.random() < 0.3 ? 1 : 0));
      if (Math.random() < 0.03) ai.side *= -1;
      if (Math.random() < 0.04) ai.vside = -(ai.vside || 1);
    } else {
      s.shieldsUp = false; s.warp = 0;
      if (!ai.pt || dist(s, ai.pt) < 500) { const sy = this.gal.sector(ai.home[0], ai.home[1]).star?.y || 0; ai.pt = { x: ai.home[0] * SECTOR + 1000 + Math.random() * (SECTOR - 2000), y: sy + (Math.random() - 0.5) * 2400, z: ai.home[1] * SECTOR + 1000 + Math.random() * (SECTOR - 2000) }; }
      s.turnTo = bearing(s, ai.pt.x, ai.pt.z); s.pitchTo = clamp(elev(s, ai.pt.x, ai.pt.y, ai.pt.z), -0.5, 0.5); s.throttle = 0.35;
    }
  }
  escortAI(s) {
    const ai = s.ai; ai.t -= DT; if (ai.t > 0) return; ai.t = 0.3;
    const p = this.players.get(s.pid), own = p?.ship;
    if (!own) { s.throttle = 0; s.warp = 0; return; }
    let tgt = null;
    if (s.mode !== 'hold' && own.warp === 0 && !own.docked) {
      const ot = own.target && this.ships.get(own.target);
      if (ot && s.mode === 'attack') tgt = ot;
      else if (own.lastHitBy && this.time - own.lastHitT < 10) tgt = this.ships.get(own.lastHitBy);
      if (!tgt) { let bd = 4500; for (const o of this.ships.values()) { if (o.kind !== 'npc') continue; const d = dist(own, o); if (d < bd && this.hostile(own, o)) { bd = d; tgt = o; } } }
      if (tgt && (dist(own, tgt) > 9000 || tgt.pid === s.pid || tgt.safe || (tgt.pid && own.safe))) tgt = null;
    }
    s.target = tgt ? tgt.id : null;
    if (tgt) {
      s.shieldsUp = true; s.warp = 0; own.lastCombat = Math.max(own.lastCombat, this.time - 10);
      const d = dist(s, tgt), b = bearing(s, tgt.x, tgt.z);
      s.turnTo = norm(d > 1500 ? b : b + Math.PI * 0.45 * (s.slot % 2 ? 1 : -1)); s.pitchTo = clamp(elev(s, tgt.x, tgt.y, tgt.z), -1, 1); s.throttle = 1;
      if (d < s.range * 0.95) this.firePhaser(s);
      if (s.torps > 0 && d < 4000 && Math.random() < 0.15) this.fireTorps(s, 1);
      return;
    }
    s.shieldsUp = own.shieldsUp;
    const off = [[-1, -1.3], [1, -1.3], [0, -2.4]][s.slot] || [0, -3];
    const k = Math.max(own.size, 40) * 3, fx = Math.sin(own.h), fz = -Math.cos(own.h);
    const px = own.x + (-fz) * off[0] * k + fx * off[1] * k, pz = own.z + fx * off[0] * k + fz * off[1] * k, py = own.y - Math.sin(own.p) * off[1] * k;
    const d = Math.hypot(px - s.x, py - s.y, pz - s.z);
    if (d > 40000) { s.x = px; s.y = py; s.z = pz; s.h = own.h; s.p = own.p; s.speed = own.speed; s.warp = own.warp; return; }
    s.turnTo = d > 120 ? Math.atan2(px - s.x, -(pz - s.z)) : own.h;
    s.pitchTo = d > 120 ? clamp(elev(s, px, py, pz), -MAXP, MAXP) : own.p;
    if (own.warp > 0) { s.warp = own.warp; }
    else if (d > 6000) { s.warp = 3; }
    else { s.warp = 0; if (s.speed > s.impulse) s.speed = s.impulse; s.throttle = clamp(own.speed / s.impulse + d / 900, 0, 1); }
  }
  autopilot(s, p) {
    const a = s.ap; let tx = a.x, ty = a.y ?? s.y, tz = a.z;
    const body = !a.follow && this.gal.body(a.body); if (body) { tx = a.x = body.x; ty = a.y = body.y; tz = a.z = body.z; } // lead moving planets and stations
    if (a.follow) { const t = this.ships.get(a.follow); if (!t || t.warp > 2) { s.ap = null; s.throttle = 0.3; if (p) this.say(p, t ? `${t.name} has gone to warp. Pursuit broken off.` : `We have lost track of ${a.name}.`); return; } tx = t.x; ty = t.y; tz = t.z; }
    const d = Math.hypot(tx - s.x, ty - s.y, tz - s.z);
    s.turnTo = Math.atan2(tx - s.x, -(tz - s.z)); s.turnDir = 0;
    s.pitchTo = clamp(elev(s, tx, ty, tz), -MAXP, MAXP); s.pitchDir = 0;
    const facing = Math.abs(angDiff(s.h, s.turnTo)) < 0.3 && Math.abs(s.p - s.pitchTo) < 0.3;
    if (d > (a.follow ? 15000 : 2500)) {
      // warp factor tapers as we close in, so arrival is quick but doesn't overshoot
      const w = Math.min(s.maxWarp, Math.max(1, Math.floor(Math.sqrt(d / 2000))));
      if (!facing) { s.warp = 0; if (s.speed > s.impulse) s.speed = s.impulse; s.throttle = 0.3; }
      else s.warp = a.manualWarp && s.warp ? Math.min(s.warp, w) : w;
      if (s.warp && d < s.speed * 0.5 + 1500) { s.warp = 0; s.speed = s.impulse; }
      if (s.energy < 30) { s.warp = 0; }
    } else {
      if (s.warp) { s.warp = 0; s.speed = Math.min(s.speed, s.impulse); }
      s.throttle = clamp((d - a.stopD) / 1200, 0.35, 1); // brisk approach, gentle final brake
      if (a.follow ? d < a.stopD : d < a.stopD + 150) {
        s.ap = null;
        if (a.follow) { s.throttle = 0.3; return; }
        s.throttle = 0; s.turnTo = null; s.pitchTo = 0; // level off on arrival
        if (p) {
          if (a.then === 'orbit') this.doOrbit(s, p, a.body);
          else if (a.then === 'dock') this.doDock(s, p);
          else this.say(p, `Arrived at ${a.name}.`);
        }
      }
    }
  }

  // ---------------------------------------------------------------- world
  populate() {
    for (const p of this.players.values()) {
      const s = p.ship; if (!s || s.warp > 2) continue;
      const [sx, sy] = sectorOf(s.x, s.z), key = sectorKey(sx, sy);
      const since = this.time - (this.populated.get(key) ?? -1e9);
      if (since < 30) continue; // repopulate a sector whose ships have all gone (despawned, destroyed, or we left and came back)
      if (since < 240 && [...this.ships.values()].some(o => o.kind === 'npc' && o.ai.home[0] === sx && o.ai.home[1] === sy)) continue;
      this.populated.set(key, this.time);
      const sec = this.gal.sector(sx, sy); if (!sec.star) continue;
      const r = rng(hash3(sx, sy, Math.floor(Date.now() / 240000)) ^ this.seed);
      const n = Math.round(sec.danger * 3.5 + r() * 2 + (sec.base ? 1 : 0));
      for (let i = 0; i < n; i++) {
        let f;
        if (r() < sec.danger * 0.8) f = sec.owner === 'hollow' ? 'hollow' : (sec.owner === 'vael' && r() < 0.5 ? 'hollow' : 'corsair');
        else f = sec.owner && sec.owner !== 'hollow' ? (r() < 0.7 ? sec.owner : pick(r, ['sarn', 'accord', 'khoss', 'ilithi'])) : 'sarn';
        const tier = clamp(1 + Math.floor(r() * r() * 3.2 + sec.danger * r() * 1.6), 1, Math.min(4, 1 + Math.ceil(sec.danger * 4)));
        let x, z, tries = 0;
        do { x = sx * SECTOR + 500 + r() * (SECTOR - 1000); z = sy * SECTOR + 500 + r() * (SECTOR - 1000); } while (Math.hypot(x - s.x, z - s.z) < 3500 && ++tries < 10);
        const y = sec.star.y + (r() - 0.5) * 2400;
        const st = classStats(f, tier);
        const nm = f === 'hollow' ? `Hollow ${st.cls}-${Math.floor(r() * 900 + 100)}` : `${PREFIX[f]} ${makeName(r, f)}`;
        const npc = this.makeShip('npc', f, st, x, y, z, nm);
        npc.ai = { t: r(), aggro: new Set(), home: [sx, sy], side: r() < 0.5 ? 1 : -1, brave: f === 'khoss' || tier === 4 };
        npc.credits = Math.round(tier * tier * 70 * (PURSE[f] || 1) * (0.6 + Math.random() * 0.8)); // ~40-100 for a skiff, ~700-1600 for a capital ship
      }
    }
    // despawn
    for (const s of [...this.ships.values()]) {
      if (s.kind !== 'npc') continue;
      let near = 1e18; for (const p of this.players.values()) if (p.ship) near = Math.min(near, dist(p.ship, s));
      if (near > SECTOR * 2.5 || (s.ai.fled && near > 12000)) this.removeShip(s);
    }
  }
  baseDefense() {
    const seen = new Set();
    for (const p of this.players.values()) {
      if (!p.ship) continue;
      const b = this.gal.nearestBase(p.ship.x, p.ship.z, 1);
      if (!b || seen.has(b.id)) continue; seen.add(b.id);
      let shots = 2;
      for (const o of this.ships.values()) {
        if (shots <= 0) break;
        if (dist(o, b) > 3800) continue;
        const pl = this.ownerOf(o);
        const bad = o.kind === 'npc' ? (o.faction === 'corsair' || o.faction === 'hollow' || o.ai.aggro.size > 0 && [...o.ai.aggro].some(id => this.ships.get(id)?.pid)) : pl ? (pl.profile.rep[b.faction] || 0) < -40 : false;
        if (!bad) continue;
        shots--;
        this.events.push({ e: 'phaser', a: b.id, b: o.id, f: b.faction, x: b.x, y: b.y, z: b.z });
        this.damage(o, 35, { id: -1, name: b.name, x: b.x, y: b.y, z: b.z, kind: 'base' });
      }
    }
  }
  updateShip(s) {
    const p = s.kind === 'player' ? this.ownerOf(s) : null;
    if (s.pid) this.checkProtection(s, p);
    if (s.kind === 'npc') this.npcAI(s); else if (s.kind === 'escort') this.escortAI(s); else if (s.ap) this.autopilot(s, p);
    s.phCd -= DT; s.tpCd -= DT;
    s.energy = Math.min(s.maxEnergy, s.energy + s.regen * DT);
    if (s.shieldsUp) {
      s.energy -= 2.5 * DT;
      if (s.shield < s.maxShield && s.energy > 20) { const add = Math.min(s.maxShield - s.shield, s.maxShield * 0.035 * POWER[s.power].shield * DT); s.shield += add; s.energy -= add * 1.2; }
    } else s.shield = Math.min(s.maxShield, s.shield + s.maxShield * 0.012 * DT);
    if (s.docked) {
      s.speed = 0; s.warp = 0;
      const b = s.dockOff && this.gal.body(s.docked); if (b) { s.x = b.x + s.dockOff.dx; s.y = b.y + (s.dockOff.dy || 0); s.z = b.z + s.dockOff.dz; }
      s.hull = Math.min(s.maxHull, s.hull + s.maxHull * 0.06 * DT);
      s.energy = Math.min(s.maxEnergy, s.energy + s.maxEnergy * 0.1 * DT);
      s.torpAcc += DT; if (s.torpAcc > 1 && s.torps < s.maxTorps) { s.torps++; s.torpAcc = 0; }
      return;
    }
    if (s.orbit) {
      const o = s.orbit, v = 60, pl = this.gal.body(o.pid); o.ang += v / o.r * DT;
      if (pl) { o.cx = pl.x; o.cy = pl.y; o.cz = pl.z; } // the planet is itself moving around its star
      s.x = o.cx + Math.cos(o.ang) * o.r; s.z = o.cz + Math.sin(o.ang) * o.r; if (o.cy != null) s.y = o.cy; s.p = 0;
      s.h = norm(Math.atan2(-Math.sin(o.ang), -Math.cos(o.ang))); // tangent (-sin, cos) -> heading
      s.speed = v; s.warp = 0; return;
    }
    if (s.turnTo != null) {
      const d = angDiff(s.h, s.turnTo), m = s.turn * POWER[s.power].turn * DT * (s.warp ? 0.6 : 1);
      if (Math.abs(d) <= m) { s.h = s.turnTo; if (s.kind === 'player') s.turnTo = null; } else s.h += Math.sign(d) * m;
    } else if (s.evasive > this.time) { s.h += Math.sin(this.time * 2.3 + s.id) * s.turn * 1.1 * DT; s.throttle = 1; }
    else if (s.turnDir) s.h += s.turnDir * s.turn * POWER[s.power].turn * DT;
    s.h = norm(s.h);
    const pm = s.turn * POWER[s.power].turn * DT * (s.warp ? 0.6 : 1) * 0.8;
    if (s.pitchTo != null) { const d = s.pitchTo - s.p; if (Math.abs(d) <= pm) { s.p = s.pitchTo; if (s.kind === 'player') s.pitchTo = null; } else s.p += Math.sign(d) * pm; }
    else if (s.evasive > this.time) s.p = Math.sin(this.time * 1.7 + s.id * 3) * 0.5;
    else if (s.pitchDir) s.p += s.pitchDir * pm;
    s.p = clamp(s.p, -MAXP, MAXP);
    if (s.warp > 0) {
      if (s.energy <= 5) { s.warp = 0; if (p) this.say(p, 'Warp drive disengaged. Energy is depleted.'); }
      s.energy -= s.warp * s.warp * 0.45 * POWER[s.power].warp * DT;
      const tv = warpSpeed(s.warp); s.speed += (tv - s.speed) * Math.min(1, 2.2 * DT);
    } else {
      const tv = s.throttle * s.impulse * POWER[s.power].impulse;
      if (s.speed > tv) s.speed = Math.max(tv, s.speed - Math.max(s.impulse * 0.8, s.speed * 3) * DT);
      else s.speed = Math.min(tv, s.speed + s.impulse * 0.45 * DT);
    }
    const cp = Math.cos(s.p);
    s.x += Math.sin(s.h) * cp * s.speed * DT; s.y += Math.sin(s.p) * s.speed * DT; s.z -= Math.cos(s.h) * cp * s.speed * DT;
    if (!s.warp) { // stellar corona: sublight ships are pushed clear of stars
      const [ssx, ssy] = sectorOf(s.x, s.z), st = this.gal.sector(ssx, ssy).star;
      if (st) { const dx = s.x - st.x, dy = s.y - st.y, dz = s.z - st.z, d = Math.hypot(dx, dy, dz) || 1, r = st.radius + 250; if (d < r) { s.x = st.x + dx / d * r; s.y = st.y + dy / d * r; s.z = st.z + dz / d * r; } }
    }
    if (Math.abs(s.y) > DISK_H) { s.y = clamp(s.y, -DISK_H, DISK_H); s.pitchTo = 0; if (s.warp && p) { s.warp = 0; this.say(p, 'We have reached the edge of the galactic disk.'); } }
    const M = GAL * SECTOR;
    if (s.x < 0 || s.z < 0 || s.x > M || s.z > M) { s.x = clamp(s.x, 0, M); s.z = clamp(s.z, 0, M); s.warp = 0; s.ap = null; if (p) this.say(p, 'We have reached the edge of charted space.'); }
    if (p) {
      const [sx, sy] = sectorOf(s.x, s.z), k = sectorKey(sx, sy);
      if (k !== p.lastSector) { p.lastSector = k; this.checkMission(p); }
      this.playerSystems(s, p);
    }
  }
  // docked at, or close to, a starbase that will still have us: nothing can harm the ship there
  checkProtection(s, p) {
    if (this.tickN % 5 && s.safe !== undefined) return; // four times a second is plenty
    const owner = this.ownerOf(s), dockedBase = s.docked?.startsWith('b:') ? this.gal.body(s.docked) : null;
    const b = dockedBase || this.gal.nearestBase(s.x, s.z, 1);
    const ok = b && (owner?.profile.rep[b.faction] ?? 0) >= -30 && (dockedBase || dist(s, b) < SAFE_R);
    const now = ok ? b.name : null;
    if (p && now !== s.safe && s.safe !== undefined) this.say(p, now ? `We are under the protection of ${now}.` : 'Leaving station protection.', 0);
    s.safe = now;
  }
  playerSystems(s, p) {
    // weapons free: phasers fire on their own at a hostile target in range
    if (s.fireAtWill && !s.warp && !s.docked && s.phCd <= 0) {
      let t = this.ships.get(s.target);
      // another captain merely locking on to us is not a reason to open fire; an attack is
      const threat = o => !o.safe && !(s.safe && o.pid) && (this.hostile(s, o) || (o.target === s.id && !o.pid));
      if (!t || this.sameTeam(s, t) || !(threat(t) || t.lastHitBy === s.id || s.lastHitBy === t.id)) {
        t = null; let bd = s.range;
        for (const o of this.ships.values()) { const d = dist(s, o); if (d < bd && threat(o)) { bd = d; t = o; } }
        if (t) s.target = t.id;
      }
      if (t && dist(s, t) <= s.range && s.energy > 80) this.firePhaser(s, null);
    }
    // damage control: slow hull repair out of combat
    if (this.time - s.lastCombat > 12 && s.hull < s.maxHull) s.hull = Math.min(s.maxHull, s.hull + s.maxHull * 0.004 * DT);
    // automatic stand-down once the fight is over
    if (s.autoRaised && this.tickN % 20 === 0 && this.time - s.lastCombat > 15) {
      let threat = false;
      for (const o of this.ships.values()) if (o.kind === 'npc' && dist(s, o) < 9000 && (this.hostile(s, o) && o.target === s.id)) { threat = true; break; }
      if (!threat) { s.autoRaised = false; s.alert = 'green'; s.shieldsUp = false; this.send(p, { t: 'allclear' }); }
    }
    // salvage: tractor nearby pods and collect them
    for (const l of this.loot) {
      const d = dist(l, s);
      if (d < 900 && s.speed < 400 && !s.warp) { const k = Math.min(1, 1.5 * DT); l.x += (s.x - l.x) * k; l.y += (s.y - l.y) * k; l.z += (s.z - l.z) * k; }
      if (d < (l.cache ? 800 : s.size + 60) && l.life > 0 && !(l.cache && s.warp)) {
        l.life = 0; p.profile.credits += l.credits; s.torps = Math.min(s.maxTorps, s.torps + l.torps);
        if (l.npc) this.say(p, `Recovered ${l.credits.toLocaleString()} credits${l.torps ? ' and two torpedoes' : ''} from the wreck of ${l.owner}.`, 0);
        else if (l.cache) this.broadcast({ t: 'chat', from: 'SUBSPACE', text: l.owner === p.profile.name ? `${p.profile.name} recovered their own ${l.credits.toLocaleString()} credits from the wreck.` : `${p.profile.name} claimed ${l.credits.toLocaleString()} credits from ${l.owner}'s wreck.` });
        else this.say(p, `Salvage recovered. ${l.credits} credits${l.torps ? ' and two torpedoes' : ''}.`, 0);
        this.events.push({ e: 'loot', x: l.x, y: l.y, z: l.z });
        this.sendProfile(p);
      }
    }
  }
  updateTorps() {
    for (const t of this.torps) {
      t.life -= DT;
      const tg = t.target && this.ships.get(t.target);
      if (tg) { const d = angDiff(t.h, bearing(t, tg.x, tg.z)), dp = elev(t, tg.x, tg.y, tg.z) - t.p; t.h = norm(t.h + clamp(d, -2.4 * DT, 2.4 * DT)); t.p += clamp(dp, -2.4 * DT, 2.4 * DT); }
      const cp = Math.cos(t.p); t.x += Math.sin(t.h) * cp * t.v * DT; t.y += Math.sin(t.p) * t.v * DT; t.z -= Math.cos(t.h) * cp * t.v * DT;
      for (const s of this.ships.values()) {
        if (s.id === t.owner || s.safe || (t.pid && this.sameTeam(s, { pid: t.pid })) || s.warp > 2) continue; // torpedoes pass through teammates and protected ships
        if (Math.abs(s.x - t.x) > 200 || Math.abs(s.z - t.z) > 200 || Math.abs(s.y - t.y) > 200) continue;
        if (dist(s, t) < s.size * 0.8 + 45) {
          t.life = 0; this.events.push({ e: 'tboom', x: t.x, y: t.y, z: t.z });
          const src = this.ships.get(t.owner) || { id: t.owner, pid: t.pid, name: 'a torpedo', x: t.x, y: t.y, z: t.z };
          this.damage(s, t.dmg, src); break;
        }
      }
    }
    this.torps = this.torps.filter(t => t.life > 0);
  }
  tick() {
    this.time += DT; this.tickN++;
    for (const p of this.players.values()) if (p.ship) p.profile.stats.life = (p.profile.stats.life || 0) + DT;
    if (this.tickN % 10 === 0) for (const [id, o] of this.offers) if (this.time > o.exp) { // an unanswered offer counts as a no
      this.offers.delete(id);
      const from = this.players.get(o.from), to = this.players.get(o.to);
      if (from) this.say(from, `${to?.profile.name || 'They'} did not answer. Team offer rejected.`);
      if (to) this.send(to, { t: 'teamOfferGone', id });
    }
    for (const p of this.players.values()) if (!p.ship && p.dead && this.time - p.dead > 6) { this.spawnPlayer(p, null); this.send(p, { t: 'respawn', you: p.ship.id }); this.say(p, `Replacement hull delivered, Captain. Welcome back aboard the ${p.profile.shipName}.`); }
    for (const s of [...this.ships.values()]) if (!s.dead) this.updateShip(s);
    this.updateTorps();
    for (const l of this.loot) { l.life -= DT; l.x += l.vx * DT; l.z += l.vz * DT; l.vx *= 0.995; l.vz *= 0.995; }
    if (this.tickN % 20 === 0) this.loot = this.loot.filter(l => l.life > 0);
    if (this.time - this.lastSpawn > 2) { this.lastSpawn = this.time; this.populate(); }
    if (this.time - this.lastBase > 1) { this.lastBase = this.time; this.baseDefense(); }
    if (this.time - this.lastIncome > 60) {
      this.lastIncome = this.time;
      for (const p of this.players.values()) {
        const inc = p.profile.props.reduce((a, x) => a + (PROPS[x.type]?.income || 0), 0);
        if (inc) { p.profile.credits += inc; this.send(p, { t: 'log', text: `Property income: +${inc} credits` }); this.sendProfile(p); }
      }
    }
    if (this.time - this.lastSave > 30) { this.lastSave = this.time; for (const p of this.players.values()) this.saveProfile(p); }
    this.snapshot(); // 20 Hz
  }
  snapshot() {
    const evs = this.events; this.events = [];
    for (const p of this.players.values()) this.snapFor(p, evs);
  }
  // one player's view; also sent right after their commands (events wait for the regular tick)
  snapFor(p, evs = []) {
    {
      const me = p.ship, cx = me ? me.x : p.profile.pos?.x ?? 0, cz = me ? me.z : p.profile.pos?.z ?? 0;
      const R = 70000, ents = [], torps = [];
      for (const s of this.ships.values()) {
        if (Math.abs(s.x - cx) > R || Math.abs(s.z - cz) > R) continue;
        ents.push([s.id, s.kind[0], s.faction, s.cls, s.name, Math.round(s.x), Math.round(s.z), +s.h.toFixed(3), Math.round(s.speed), +(s.hull / s.maxHull).toFixed(3), +(s.shield / s.maxShield).toFixed(3), s.shieldsUp ? 1 : 0, s.warp, s.tier, s.size, s.pid && s.kind === 'player' ? 1 : 0, s.target || 0, Math.round(s.y), +s.p.toFixed(3), s.kind === 'npc' ? s.credits || 0 : 0]);
      }
      for (const t of this.torps) if (Math.abs(t.x - cx) < 30000 && Math.abs(t.z - cz) < 30000) torps.push([t.id, Math.round(t.x), Math.round(t.z), +t.h.toFixed(2), t.f, Math.round(t.y), +t.p.toFixed(2)]);
      const ev = evs.filter(e => Math.abs(e.x - cx) < 40000 && Math.abs(e.z - cz) < 40000);
      const loot = this.loot.filter(l => l.life > 0 && Math.abs(l.x - cx) < 30000 && Math.abs(l.z - cz) < 30000).map(l => [l.id, Math.round(l.x), Math.round(l.z), Math.round(l.y), l.cache ? l.credits : 0]);
      const msg = { t: 's', ents, torps, loot, ev, credits: Math.floor(p.profile.credits) };
      if (p.team) msg.mates = ents.filter(e => { const o = this.ships.get(e[0]); return o && o.pid !== p.id && this.sameTeam(o, { pid: p.id }); }).map(e => e[0]);
      if (me) msg.me = {
        id: me.id, hull: me.hull, maxHull: me.maxHull, shield: me.shield, maxShield: me.maxShield, energy: me.energy, maxEnergy: me.maxEnergy,
        torps: me.torps, maxTorps: me.maxTorps, tubes: me.tubes, throttle: me.throttle, warp: me.warp, maxWarp: me.maxWarp, speed: me.speed, impulse: me.impulse,
        docked: me.docked, orbit: me.orbit?.pid || null, target: me.target, ap: me.ap ? { name: me.ap.name, x: me.ap.x, y: me.ap.y ?? me.y, z: me.ap.z } : null, y: me.y, p: me.p,
        course: p.course ? { name: p.course.name, x: p.course.x, y: p.course.y, z: p.course.z } : null, shieldsUp: me.shieldsUp, safe: me.safe || null, phCd: me.phCd, tpCd: me.tpCd, alert: me.alert, range: me.range, h: me.h, power: me.power, fireAtWill: me.fireAtWill, autoDef: me.autoDef, evasive: me.evasive > this.time, x: me.x, z: me.z,
      };
      this.send(p, msg);
    }
  }
}
