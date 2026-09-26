import {
  Galaxy, FACTIONS, TERRITORIAL, HISTORY, SECTOR, GAL, sectorOf, sectorKey, rng, pick, strHash, clamp,
  UPGRADES, MAX_UP, upgradeCost, ESCORTS, MAX_ESCORTS, PROPS, TORP_PRICE, priceFactor, makePerson, warpSpeed,
} from '/shared/galaxy.js';
import { Renderer } from './render.js';
import { Voice, Sfx, voiceSupported } from './voice.js';
import { parse, normalize } from './parser.js';
import { drawPortrait, randomLook, npcLook, SPECIES, PLAYABLE } from './portrait.js';

const $ = s => document.querySelector(s);
const TAU = Math.PI * 2;
const angDiff = (a, b) => { let d = (b - a) % TAU; if (d > Math.PI) d -= TAU; if (d < -Math.PI) d += TAU; return d; };
const deg = r => ((Math.round(r * 180 / Math.PI) % 360) + 360) % 360;
const pad3 = n => String(n).padStart(3, '0');
const fmtD = d => d >= 1e6 ? (d / 1e6).toFixed(1) + 'M' : d >= 1000 ? (d / 1000).toFixed(1) + 'k' : Math.round(d) + '';
const sayD = d => d >= 1e6 ? `${(d / 1e6).toFixed(1)} million` : d >= 1000 ? `${(d / 1000).toFixed(1)} thousand` : `${Math.round(d)}`;
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const bearingTo = (a, x, z) => Math.atan2(x - a.rx, -(z - a.rz));
const markTo = (a, x, y, z) => Math.atan2(y - a.ry, Math.hypot(x - a.rx, z - a.rz)); // elevation angle
const sgnDeg = r => { const d = Math.round(r * 180 / Math.PI); return (d > 0 ? '+' : '') + d; };

// ============================================================ captain profile (local)
const BACKGROUNDS = {
  Explorer: 'Standard commission. 1,500 starting credits and good standing with the Accord.',
  Veteran: 'Former Accord Navy. Starts with a level 1 phaser upgrade.',
  Trader: 'Former Sarn Compact factor. Starts with 3,500 credits.',
  Diplomat: 'Former consular officer. Better standing with every major power.',
};
let captain = null;
try { captain = JSON.parse(localStorage.getItem('mtrek.captain')); } catch { }
const saveCaptain = () => { try { localStorage.setItem('mtrek.captain', JSON.stringify(captain)); } catch { } };

// ============================================================ title screen
function showScreen(id) { for (const s of ['title', 'create', 'bridge']) $('#' + s).classList.toggle('hidden', s !== id); }
function refreshTitle() {
  const has = !!captain;
  $('#captainCard').classList.toggle('hidden', !has); $('#btnEdit').classList.toggle('hidden', !has);
  $('#btnNew').textContent = has ? 'New Captain' : 'Create Your Captain';
  if (has) { $('#cardName').textContent = captain.name; $('#cardInfo').textContent = `${captain.species} ${captain.background}, commanding the ${captain.shipName}`; drawPortrait($('#cardPortrait').getContext('2d'), captain.look); }
  try { $('#joinIp').value = localStorage.getItem('mtrek.lastIp') || ''; } catch { }
}
$('#btnNew').onclick = () => openCreate(null);
$('#btnEdit').onclick = () => openCreate(captain);
$('#btnHost').onclick = () => connect(`ws://${location.host}`);
$('#btnJoin').onclick = () => {
  let ip = $('#joinIp').value.trim(); if (!ip) return $('#netMsg').textContent = 'Enter the host\'s IP address.';
  try { localStorage.setItem('mtrek.lastIp', ip); } catch { }
  ip = ip.replace(/^wss?:\/\//, '').replace(/^https?:\/\//, '');
  if (!ip.includes(':')) ip += ':7777';
  connect(`ws://${ip}`);
};

// ============================================================ character creation
let draft = null;
function openCreate(base) {
  draft = base ? JSON.parse(JSON.stringify(base)) : { name: '', species: 'Human', background: 'Explorer', shipName: '', look: randomLook('Human') };
  showScreen('create');
  $('#cName').value = draft.name; $('#cShip').value = draft.shipName;
  const sp = $('#cSpecies'); sp.innerHTML = '';
  for (const s of PLAYABLE) { const b = document.createElement('button'); b.className = 'key small'; b.textContent = s; b.onclick = () => { draft.species = s; draft.look = randomLook(s); openCreateRefresh(); }; sp.appendChild(b); }
  const bg = $('#cBg'); bg.innerHTML = '';
  for (const s in BACKGROUNDS) { const b = document.createElement('button'); b.className = 'key small amber'; b.textContent = s; b.onclick = () => { draft.background = s; openCreateRefresh(); }; bg.appendChild(b); }
  openCreateRefresh();
}
function openCreateRefresh() {
  for (const b of $('#cSpecies').children) b.classList.toggle('on', b.textContent === draft.species);
  for (const b of $('#cBg').children) b.classList.toggle('on', b.textContent === draft.background);
  $('#cSpeciesDesc').textContent = SPECIES[draft.species].desc; $('#cBgDesc').textContent = BACKGROUNDS[draft.background];
  const sw = (el, list, key) => { el.innerHTML = ''; for (const c of list) { const s = document.createElement('span'); s.style.background = c; if (draft.look[key] === c) s.className = 'on'; s.onclick = () => { draft.look[key] = c; openCreateRefresh(); }; el.appendChild(s); } };
  sw($('#cSkins'), SPECIES[draft.species].skins, 'skin'); sw($('#cHairs'), SPECIES[draft.species].hair, 'hair');
  draft.look.uniform = '#2b5d8a';
  drawPortrait($('#cPortrait').getContext('2d'), draft.look, performance.now() / 1000);
}
$('#cRandom').onclick = () => { draft.look = randomLook(draft.species); openCreateRefresh(); };
$('#cBack').onclick = () => { showScreen('title'); refreshTitle(); };
$('#cDone').onclick = () => {
  draft.name = $('#cName').value.trim() || makePerson(Math.random() * 1e9 >>> 0, 'accord').name;
  draft.shipName = $('#cShip').value.trim() || pick(Math.random, ['Lantern', 'Resolute', 'Far Horizon', 'Kestrel', 'Tenacity', 'Wanderer', 'Peregrine']);
  captain = draft; saveCaptain(); showScreen('title'); refreshTitle();
};

// ============================================================ runtime state
const S = { ws: null, gal: null, you: null, profile: null, ents: new Map(), torps: new Map(), loot: [], me: null, meData: null, credits: 0, comm: null, missions: null, seen: new Map(), cool: {}, region: null, radarRange: 8000, sectorKey: null, dead: false, lastHitMe: 0, lastMiss: -99, missStreak: 0,
  mates: new Set(), aggr: new Map(), teamLeader: null, teamOnline: [], inbox: [], unread: 0, mp: null, offer: null, team: [], lastDM: null, lastWreck: null, wantCache: false };
let R = null;
const sfx = new Sfx();
const voice = new Voice(t => handleOrder(t, 'voice'), t => showInterim(t), on => { $('#btnMic').classList.toggle('live', on); document.body.classList.toggle('listening', on); });
voice.onBargeIn = () => { vestaTalking = npcTalking = false; };

function connect(url) {
  if (!captain) { $('#netMsg').textContent = 'Create your captain first.'; return openCreate(null); }
  sfx.init();
  $('#netMsg').textContent = `Connecting to ${url} ...`;
  const ws = new WebSocket(url);
  S.ws = ws;
  ws.onopen = () => ws.send(JSON.stringify({ t: 'join', profile: { name: captain.name, species: captain.species, background: captain.background, shipName: captain.shipName, portrait: captain.look } }));
  ws.onerror = () => { $('#netMsg').textContent = `Could not reach ${url}. Check the address and make sure the host has port 7777 open.`; };
  ws.onclose = () => { if (!$('#bridge').classList.contains('hidden')) { toast('Connection to the host was lost.'); logLine('sys', 'Connection lost. Reload the page to reconnect.'); } };
  ws.onmessage = m => onMsg(JSON.parse(m.data));
}
const cmd = (c, a) => S.ws?.readyState === 1 && S.ws.send(JSON.stringify({ t: 'cmd', c, a }));

function onMsg(m) {
  switch (m.t) {
    case 'welcome': return startBridge(m);
    case 'error': $('#netMsg').textContent = m.text; break;
    case 's': return snapshot(m);
    case 'say': vesta(m.text, m.pri); break;
    case 'profile': S.profile = m.profile; refreshProfile(); if (!$('#market').classList.contains('hidden')) openMarket(); break;
    case 'missions': S.missions = m; showMissions(m); break;
    case 'dead': {
      S.dead = true; S.lastWreck = m.dropped ? m.at : null; $('#dead').classList.remove('hidden');
      $('#deadText').textContent = `Destroyed by ${m.by}. ` + (m.dropped ? `${m.dropped.toLocaleString()} credits are drifting at the wreck in sector ${m.at.sx}, ${m.at.sy}. Anyone who flies close can claim them for the next 10 minutes, and that includes you: say "recover credits" once the new hull arrives.` : 'There were no credits aboard.') + ' The Admiralty is sending a replacement hull.';
      vesta('Hull breach. Ejecting the command module, Captain.', 2); break;
    }
    case 'mp': S.mp = m; if (S.wantCache) { S.wantCache = false; goToCache(); } renderMP(); break;
    case 'dm': gotDM(m); break;
    case 'dmSent': logLine('chat', `✉ to ${m.to}: ${m.text}${m.offline ? ' (they will get it when they return)' : ''}`); toast(m.offline ? `Message stored for ${m.to}` : `Message sent to ${m.to}`); break;
    case 'teamOffer': gotOffer(m); break;
    case 'teamOfferGone': if (S.offer?.id === m.id) { S.offer.card?.remove(); S.offer = null; } break;
    case 'team': S.team = m.team; S.teamLeader = m.leader; S.teamOnline = m.online; renderMP(); break;
    case 'respawn': S.dead = false; S.you = m.you; $('#dead').classList.add('hidden'); break;
    case 'chat': logLine('chat', `${m.from}: ${m.text}`); if (m.from !== captain.name) sfx.play('chirp'); break;
    case 'log': logLine('sys', m.text); break;
    case 'docked': sfx.play('dock'); onDocked(m.at); break;
    case 'autodef': if (m.id) S.aggr.set(m.id, performance.now() / 1000); sfx.play('alert'); callout('autodef', `Red alert. ${m.by} is attacking. Shields up, target locked.`, 20, 2); flashScreen('red'); break;
    case 'allclear': sfx.play('confirm'); callout('allclear', 'All clear. Standing down.', 10, 0); break;
  }
}

// ============================================================ bridge start
function startBridge(m) {
  S.gal = new Galaxy(m.seed); S.you = m.you; S.profile = m.profile;
  if (m.now) S.gal.tOff = m.now - Date.now() / 1000; // orbits run on the host's clock
  showScreen('bridge');
  R = new Renderer($('#view'), S.gal);
  try { R.post = localStorage.getItem('mtrek.gfx') !== 'low'; } catch { }
  setTimeout(() => R.resize(), 50);
  refreshProfile();
  drawPortrait($('#pCaptain').getContext('2d'), captain.look);
  $('#capName').textContent = captain.name; $('#capSub').textContent = `${captain.species} · ${m.profile.shipName}`;
  $('#tShip').textContent = `AWS ${m.profile.shipName}`.toUpperCase();
  requestAnimationFrame(frame);
  setInterval(hud, 120);
  if (m.isNew) vesta(`Welcome aboard the ${m.profile.shipName}, Captain. I am VESTA, the ship's mind. You command, I fly. Say help for a list of orders.`);
  else vesta(`Welcome back, Captain.`);
  logLine('sys', voiceSupported ? 'Hold V (or the mic button) and speak. Open Mic listens continuously. Chrome or Edge recommended.' : 'Voice recognition needs Chrome or Edge. Typed orders still work.');
}

// ============================================================ snapshot & interpolation
function snapshot(m) {
  const now = performance.now() / 1000, keep = new Set();
  for (const a of m.ents) {
    const [id, kind, faction, cls, name, x, z, h, speed, hull, shield, shUp, warp, tier, size, isPlayer, target, y = 0, pt = 0, purse = 0] = a;
    keep.add(id);
    let e = S.ents.get(id);
    if (!e) { e = { id, rx: x, ry: y, rz: z, rh: h, rp: pt, bank: 0 }; S.ents.set(id, e); }
    Object.assign(e, { kind, faction, cls, name, x, y, z, h, p: pt, purse, speed, hull, shield, shieldsUp: !!shUp, warp, tier, size, isPlayer: !!isPlayer, target, t0: now });
    if (id !== S.you) newContact(e);
  }
  for (const id of [...S.ents.keys()]) if (!keep.has(id)) S.ents.delete(id);
  const tk = new Set();
  for (const [id, x, z, h, f, y = 0, pt = 0] of m.torps) { tk.add(id); let t = S.torps.get(id); if (!t) { t = { id, rx: x, ry: y, rz: z }; S.torps.set(id, t); } Object.assign(t, { x, y, z, h, p: pt, f, t0: now }); }
  for (const id of [...S.torps.keys()]) if (!tk.has(id)) S.torps.delete(id);
  S.loot = m.loot || [];
  S.credits = m.credits;
  if (m.me) { const prev = S.meData; S.meData = m.me; if (prev) watchMe(prev, m.me); }
  S.mates = new Set(m.mates || []);
  for (const ev of m.ev) onEvent(ev);
}
function predict(dt) {
  const now = performance.now() / 1000;
  for (const e of S.ents.values()) {
    const k = Math.min(0.35, now - e.t0), cp = Math.cos(e.p), px = e.x + Math.sin(e.h) * cp * e.speed * k, py = e.y + Math.sin(e.p) * e.speed * k, pz = e.z - Math.cos(e.h) * cp * e.speed * k;
    const dx = px - e.rx, dy = py - e.ry, dz = pz - e.rz;
    if (Math.abs(dx) + Math.abs(dy) + Math.abs(dz) > Math.max(3000, e.speed * 0.6)) { e.rx = px; e.ry = py; e.rz = pz; }
    else { const f = Math.min(1, dt * 14); e.rx += dx * f; e.ry += dy * f; e.rz += dz * f; }
    const dh = angDiff(e.rh, e.h); e.rh += dh * Math.min(1, dt * 10); e.bank += ((-dh * 3) - e.bank) * Math.min(1, dt * 4);
    e.rp += (e.p - e.rp) * Math.min(1, dt * 10);
  }
  for (const t of S.torps.values()) { const k = Math.min(0.3, now - t.t0), cp = Math.cos(t.p); t.rx = t.x + Math.sin(t.h) * cp * 1300 * k; t.ry = t.y + Math.sin(t.p) * 1300 * k; t.rz = t.z - Math.cos(t.h) * cp * 1300 * k; }
}

// ============================================================ events & VESTA callouts
// NPCs by faction and behaviour; other captains only once they have actually fired on us (and never teammates)
const isHostile = e => e && e.id !== S.you && !S.mates.has(e.id) && (e.kind === 'n'
  ? (e.faction === 'corsair' || e.faction === 'hollow' || e.target === S.you || (S.profile?.rep[e.faction] || 0) < -40)
  : e.kind === 'p' && performance.now() / 1000 - (S.aggr.get(e.id) ?? -1e9) < 60);
function callout(key, text, cd = 20, pri = 1) { const now = performance.now() / 1000; if ((S.cool[key] || -1e9) + cd > now) return; S.cool[key] = now; vesta(text, pri); }
function newContact(e) {
  const me = S.ents.get(S.you); if (!me || S.seen.has(e.id)) return;
  const d = Math.hypot(e.x - me.x, (e.y ?? 0) - (me.y ?? 0), e.z - me.z);
  if (isHostile(e) && d < 9000) { S.seen.set(e.id, 1); callout('contact', `Hostile ${e.cls}, bearing ${pad3(deg(Math.atan2(e.x - me.x, -(e.z - me.z))))} mark ${sgnDeg(Math.atan2(e.y - me.y, Math.hypot(e.x - me.x, e.z - me.z)))}.`, 8); sfx.play('warn'); }
  else if (e.kind === 'p') { S.seen.set(e.id, 1); callout('player' + e.id, `Another Wayfarer on sensors: the ${e.name}.`, 60); }
}
function watchMe(p, n) {
  const hp = n.hull / n.maxHull, sp = n.shield / n.maxShield, ep = n.energy / n.maxEnergy;
  if (hp < 0.5 && p.hull / p.maxHull >= 0.5) { vesta('Hull at 50 percent.', 1); sfx.play('warn'); }
  if (hp < 0.25 && p.hull / p.maxHull >= 0.25) { vesta('Hull critical. Recommend we retreat.', 2); sfx.play('warn'); }
  if (n.shieldsUp && sp < 0.2 && p.shield / p.maxShield >= 0.2) { vesta('Shields failing.', 1); sfx.play('warn'); }
  if (ep < 0.15 && p.energy / p.maxEnergy >= 0.15) vesta('Energy low.', 1);
  if (n.warp && !p.warp) { sfx.play('warp'); flashScreen('warp'); }
  if (!n.warp && p.warp) { sfx.play('warpOut'); toast('Dropping out of warp'); }
}
function onEvent(ev) {
  const me = S.ents.get(S.you);
  R.effect(ev, S.ents, id => S.gal.body(id), S.you);
  const d = me ? Math.hypot(ev.x - me.rx, (ev.y ?? 0) - (me.ry ?? 0), ev.z - me.rz) : 0, vol = clamp(1 - d / 20000, 0.06, 1);
  if (ev.e === 'phaser') sfx.play('phaser', vol * (ev.a === S.you ? 1 : 0.7));
  else if (ev.e === 'torp') sfx.play('torp', vol);
  else if (ev.e === 'boom') { sfx.play('boom', vol); if (ev.id === S.meData?.target) toast('Target destroyed'); }
  else if (ev.e === 'tboom') sfx.play('tboom', vol * 0.8);
  else if (ev.e === 'loot') sfx.play('loot', vol);
  else if (ev.e === 'hit' && ev.id === S.you) { sfx.play(ev.s ? 'shieldhit' : 'hit'); flashScreen(ev.s ? 'shield' : 'hull'); S.lastHitMe = performance.now() / 1000; }
}
function flashScreen(kind) { const el = $('#screenFx'); el.className = ''; void el.offsetWidth; el.className = 'fx-' + kind; }

// ============================================================ VESTA & log
let vestaTalking = false, npcTalking = false;
function vesta(text, pri = 1) {
  logLine('vesta', text);
  voice.speak(text, 'computer', () => { vestaTalking = true; $('#vestaState').textContent = 'Speaking'; }, () => { vestaTalking = false; $('#vestaState').textContent = 'Standing by'; }, pri);
}
function logLine(cls, text) {
  const p = document.createElement('p'); p.className = cls;
  p.textContent = (cls === 'cap' ? '▸ ' : cls === 'vesta' ? 'VESTA: ' : '') + text;
  const l = $('#log'); l.appendChild(p); while (l.children.length > 120) l.firstChild.remove(); l.scrollTop = 1e9;
}
let toastT;
function toast(t) { $('#toast').textContent = t; clearTimeout(toastT); toastT = setTimeout(() => $('#toast').textContent = '', 3000); }
let interimT;
function showInterim(t) { const el = $('#interim'); if (!t) return el.classList.add('hidden'); el.textContent = t; el.classList.remove('hidden'); clearTimeout(interimT); interimT = setTimeout(() => el.classList.add('hidden'), 2500); }

// ============================================================ name resolution
const ROMAN = { i: 1, ii: 2, iii: 3, iv: 4, v: 5, vi: 6, vii: 7, viii: 8, ix: 9, x: 10 };
const nameNorm = s => s.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(Boolean).map(w => ROMAN[w] ?? w).join(' ');
function lev(a, b) { const m = a.length, n = b.length; if (!m || !n) return Math.max(m, n); const d = Array.from({ length: n + 1 }, (_, i) => i); for (let i = 1; i <= m; i++) { let p = d[0]; d[0] = i; for (let j = 1; j <= n; j++) { const t = d[j]; d[j] = Math.min(d[j] + 1, d[j - 1] + 1, p + (a[i - 1] === b[j - 1] ? 0 : 1)); p = t; } } return d[n]; }
function sim(q, name) {
  const a = nameNorm(q), b = nameNorm(name); if (!a) return 0;
  if (a === b) return 1; if (b.includes(a) || a.includes(b)) return 0.9;
  const qt = a.split(' '), nt = b.split(' ');
  let tot = 0; for (const t of qt) { let best = 0; for (const u of nt) best = Math.max(best, 1 - lev(t, u) / Math.max(t.length, u.length)); tot += best; }
  return tot / qt.length * 0.85;
}
function myPos() { const me = S.ents.get(S.you); return me ? { x: me.rx, y: me.ry, z: me.rz } : null; }
function places(radius = 2) {
  const me = myPos(), out = []; if (!me) return out;
  const [sx, sy] = sectorOf(me.x, me.z);
  for (let i = -radius; i <= radius; i++) for (let j = -radius; j <= radius; j++) {
    const s = S.gal.sector(sx + i, sy + j); if (!s.star) continue;
    out.push({ kind: 'star', name: s.name, x: s.star.x, y: s.star.y, z: s.star.z, stopD: s.star.radius + 1800, sec: s });
    for (const p of s.planets) out.push({ kind: 'planet', name: p.name, id: p.id, x: p.x, y: p.y, z: p.z, stopD: p.radius + 350, body: p, sec: s, faction: p.faction });
    if (s.base) out.push({ kind: 'base', name: s.base.name, id: s.base.id, x: s.base.x, y: s.base.y, z: s.base.z, stopD: 450, body: s.base, sec: s, faction: s.base.faction });
  }
  for (const pr of S.profile?.props || []) { const b = S.gal.body(pr.at); if (b) out.push({ kind: pr.at[0] === 'b' ? 'base' : 'planet', name: b.name, id: pr.at, x: b.x, y: b.y, z: b.z, stopD: (b.radius || 0) + 400, body: b }); }
  for (const p of out) p.d = Math.hypot(p.x - me.x, (p.y ?? 0) - (me.y ?? 0), p.z - me.z);
  return out;
}
const nearestOf = (list, f) => list.filter(f).sort((a, b) => a.d - b.d)[0];
// search outward ring by ring for the nearest body matching a filter
function searchBodies(kind, filt, maxR = 20) {
  const me = myPos(); if (!me) return null;
  const [sx, sy] = sectorOf(me.x, me.z); let best = null;
  for (let r = 0; r <= maxR; r++) {
    for (let i = -r; i <= r; i++) for (let j = -r; j <= r; j++) {
      if (Math.max(Math.abs(i), Math.abs(j)) !== r) continue;
      const s = S.gal.sector(sx + i, sy + j);
      const cands = kind === 'base' ? (s.base ? [s.base] : []) : kind === 'planet' ? s.planets : s.star ? [{ ...s.star, name: s.name, isStar: true }] : [];
      for (const b of cands) { if (!filt(b)) continue; const d = Math.hypot(b.x - me.x, (b.y ?? 0) - (me.y ?? 0), b.z - me.z); if (!best || d < best.d) best = { b, d }; }
    }
    if (best && best.d < (r + 0.5) * SECTOR) break;
  }
  if (!best) return null;
  const b = best.b;
  if (kind === 'base') return { kind, name: b.name, id: b.id, x: b.x, y: b.y, z: b.z, stopD: 450, then: 'dock', body: b, d: best.d, faction: b.faction };
  if (kind === 'planet') return { kind, name: b.name, id: b.id, x: b.x, y: b.y, z: b.z, stopD: b.radius + 350, then: 'orbit', body: b, d: best.d };
  return { kind, name: `the ${b.name} system`, x: b.x, y: b.y, z: b.z, stopD: b.radius + 1800, d: best.d };
}
const KIND_RE = { base: /\b(starbase|base|station|port|outpost|spire|bastion|beacon|shipyard|repairs?)\b/, planet: /\b(planet|world|colony|moon|settlement)\b/, star: /\b(star|sun|system)\b/, ship: /\b(ship|vessel|contact|hostile|enemy|target|friendly|trader|freighter|pirate|corsair)\b/ };
function resolveDest(q) {
  q = (q || '').toLowerCase().replace(/\b(the|a|an|to|for|of|our|at|course|us|me|please)\b/g, ' ').replace(/\s+/g, ' ').trim();
  const me = myPos(); if (!me) return null;
  let m;
  if ((m = q.match(/(?:sector\s*)?(\d{1,3})\s*(?:,|by|x|and|dash)?\s+(\d{1,3})\b/))) { const sx = +m[1], sy = +m[2]; return systemDest(sx, sy); }
  if (/\b(home|residence|apartment|house|estate)\b/.test(q)) { const b = S.gal.body(S.profile.respawn); if (b) return { name: b.name, x: b.x, y: b.y, z: b.z, stopD: (b.radius || 0) + 450, then: b.radius ? 'orbit' : 'dock', body: S.profile.respawn }; }
  if (/\b(mission|contract|objective|job|delivery|destination|waypoint)\b/.test(q) && S.profile.mission) {
    const t = S.profile.mission.target; if (!t) return null;
    const b = S.gal.body(t.id); if (b) return { name: b.name, x: b.x, y: b.y, z: b.z, stopD: b.radius + 350, then: 'orbit', body: t.id };
    return { name: t.name, x: t.sx * SECTOR + SECTOR / 2 + 2500, z: t.sy * SECTOR + SECTOR / 2 + 2500, stopD: 300 };
  }
  const fac = TERRITORIAL.find(f => q.includes(f) || q.includes(FACTIONS[f].short.toLowerCase()));
  if (fac && /\b(space|territory|capital|homeworld|home world|border)\b/.test(q)) { const [cx, cy] = S.gal.capitals[fac], b = S.gal.sector(cx, cy).base; return { name: b ? b.name : `the ${FACTIONS[fac].name} capital`, x: b ? b.x : cx * SECTOR + 5000, y: b?.y, z: b ? b.z : cy * SECTOR + 5000, stopD: 450, then: b ? 'dock' : null, body: b?.id }; }
  if (/\bpeterson\b/.test(q)) { const b = S.gal.startBase(); return { name: b.name, x: b.x, y: b.y, z: b.z, stopD: 450, then: 'dock', body: b.id }; }
  const tgt = S.ents.get(S.meData?.target);
  if (/^(target|them|it|contact|that ship|him|her)$/.test(q) && tgt) return { name: tgt.name, x: tgt.x, y: tgt.y, z: tgt.z, follow: tgt.id, stopD: 800 };
  // exact-ish names first (planets, stations, stars, ships)
  const pl = places(2);
  let best = null, bs = 0.8;
  for (const p of pl) { const s = sim(q, p.name); if (s > bs) { bs = s; best = p; } }
  for (const e of S.ents.values()) { if (e.id === S.you) continue; const s = sim(q, e.name); if (s > bs) { bs = s; best = { name: e.name, x: e.x, y: e.y, z: e.z, follow: e.id, stopD: 800 }; } }
  if (best) return best;
  // "nearest/closest/next <kind>", optionally with a faction or "settled"
  const other = /\b(next|another|other|different)\b/.test(q), cur = S.meData?.docked || S.meData?.orbit;
  const notHere = b => !other || (b.id !== cur && Math.hypot(b.x - me.x, (b.y ?? 0) - (me.y ?? 0), b.z - me.z) > 2500);
  if (KIND_RE.base.test(q)) { const r = searchBodies('base', b => (!fac || b.faction === fac) && notHere(b)); if (r) return r; }
  if (KIND_RE.planet.test(q)) { const settled = /settled|inhabited|populated|colony|market|trade|settlement/.test(q); const r = searchBodies('planet', b => (!settled || b.inhabited) && (!fac || b.faction === fac) && notHere(b), 8); if (r) return r; }
  if (KIND_RE.star.test(q)) { const r = searchBodies('star', b => !other || Math.hypot(b.x - me.x, (b.y ?? 0) - (me.y ?? 0), b.z - me.z) > 6000, 6); if (r) return r; }
  if (KIND_RE.ship.test(q)) { const t = resolveShip(q); if (t) return { name: t.name, x: t.x, y: t.y, z: t.z, follow: t.id, stopD: 800 }; }
  bs = 0.58;
  for (const p of pl) { const s = sim(q, p.name) - p.d / 1e7; if (s > bs) { bs = s; best = p; } }
  for (const e of S.ents.values()) { if (e.id === S.you) continue; const s = sim(q, e.name); if (s > bs) { bs = s; best = { name: e.name, x: e.x, y: e.y, z: e.z, follow: e.id, stopD: 800 }; } }
  return best;
}
function resolveShip(q) {
  const me = S.ents.get(S.you); if (!me) return null;
  q = (q || '').replace(/\b(the|a|an|on|onto|to|ship|vessel|that|this)\b/g, ' ').replace(/\s+/g, ' ').trim();
  const list = [...S.ents.values()].filter(e => e.id !== S.you && e.warp < 3).map(e => ({ e, d: Math.hypot(e.rx - me.rx, (e.ry ?? 0) - (me.ry ?? 0), e.rz - me.rz) })).sort((a, b) => a.d - b.d);
  if (!list.length) return null;
  if (!q || /\b(hostile|enemy|enemies|bad guy|pirate|attacker|threat)\b/.test(q)) { const h = list.find(x => isHostile(x.e)); if (h || q) return h?.e || null; }
  if (/\bnext\b/.test(q)) { const cands = list.filter(x => x.d < 15000); const i = cands.findIndex(x => x.e.id === S.meData?.target); return (cands[(i + 1) % cands.length] || list[0]).e; }
  if (/\bfriendly|escort|ally|allies\b/.test(q)) return list.find(x => !isHostile(x.e))?.e || null;
  const fac = Object.keys(FACTIONS).find(f => q.includes(f) || q.includes(FACTIONS[f].short.toLowerCase()));
  if (/^(nearest|closest)$/.test(q)) return list[0].e;
  let best = null, bs = 0.55;
  for (const x of list) { let s = Math.max(sim(q.replace(/nearest|closest/g, ''), x.e.name), sim(q.replace(/nearest|closest/g, ''), x.e.cls) * 0.9); if (fac && x.e.faction === fac) s += 0.5; s -= x.d / 1e6; if (s > bs) { bs = s; best = x.e; } }
  return best || (/(nearest|closest)/.test(q) ? list[0].e : null);
}

function systemDest(sx, sy) {
  const s = S.gal.sector(sx, sy), st = s.star;
  if (!st) return { name: `sector ${sx}, ${sy}`, x: sx * SECTOR + SECTOR / 2, z: sy * SECTOR + SECTOR / 2, stopD: 300 };
  const off = st.radius + 2200;
  return { name: `the ${s.name} system`, x: st.x + off * 0.7, y: st.y, z: st.z + off * 0.7, stopD: 300 };
}
function namedPlace(q) {
  if (!q || q.split(' ').length > 5) return null;
  let best = null, bs = 0.82;
  for (const p of places(2)) { const s = sim(q, p.name); if (s > bs) { bs = s; best = p; } }
  return best;
}

// ============================================================ order execution
const MISS_LINES = ['Say again?', 'Unable to comply.', 'Please rephrase.', 'Unclear, Captain.'];
function handleOrder(text, src) {
  if (!text || !S.gal) return;
  voice.hush(); vestaTalking = npcTalking = false; // a new order always cuts off whoever is talking
  logLine('cap', text);
  if (S.comm && commReply(text)) { sfx.play('click'); return; }
  if (mpOrder(text)) { sfx.play('confirm'); return; }
  const intents = parse(text);
  if (!intents.length) {
    const d = namedPlace(normalize(text)); // a bare destination name is an order to go there
    if (d) { sfx.play('confirm'); return goCourse(d); }
    if (src === 'voice' && voice.mode === 'open' && !/^(computer|vesta)/i.test(text)) return; // open-mic chatter
    sfx.play('error'); showInterim(`✕ "${text}"`);
    const now = performance.now() / 1000;
    S.missStreak = now - S.lastMiss < 20 ? S.missStreak + 1 : 0; S.lastMiss = now;
    if (S.missStreak === 0) vesta(MISS_LINES[Math.random() * MISS_LINES.length | 0], 0); // then just the tone
    else if (S.missStreak === 3) logLine('sys', 'Tip: press ? Orders for examples. Short commands work best, like "nearest starbase" or "attack".');
    return;
  }
  S.missStreak = 0;
  sfx.play('confirm');
  for (const i of intents) exec(i);
  hud(); // reflect the order on the consoles right away
}
function goCourse(d, engage = true, verb = 'Course set for') {
  const e = S.ents.get(S.you);
  const then = d.then || (d.kind === 'planet' ? 'orbit' : d.kind === 'base' ? 'dock' : null);
  cmd('course', { x: d.x, y: d.y ?? d.body?.y ?? e.ry, z: d.z, name: d.name, then, body: d.body?.id || d.body || d.id || null, follow: d.follow || null, stopD: d.stopD, engage });
  const dist = Math.hypot(d.x - e.rx, (d.y ?? e.ry) - e.ry, d.z - e.rz);
  vesta(`${verb} ${d.name}, ${sayD(dist)}.${engage ? '' : ' Say engage.'}`);
}
function exec(i) {
  const me = S.meData, e = S.ents.get(S.you);
  if (!me && !['help', 'lore', 'fun', 'say', 'map', 'view', 'mp', 'teamOffer', 'teamReply', 'teamLeave', 'teamDisband', 'block', 'unblock'].includes(i.k)) return vesta('Stand by. We are between hulls.');
  switch (i.k) {
    case 'shields': cmd('shields', i.v); if (!me.docked) me.shieldsUp = i.v; vesta(i.v ? (me.docked ? 'Not while docked.' : 'Shields up.') : 'Shields down.', 0); break;
    case 'alert':
      cmd('alert', i.v); me.alert = i.v; if (i.v === 'red') me.shieldsUp = true;
      if (i.v === 'red') { sfx.play('alert'); vesta('Red alert.', 0); } else if (i.v === 'yellow') vesta('Yellow alert.', 0); else vesta('Standing down.', 0);
      break;
    case 'torp': case 'phaser': {
      if (!me.target || !S.ents.get(me.target)) { const t = resolveShip('hostile'); if (t) { cmd('target', t.id); me.target = t.id; sfx.play('lock'); } else if (i.k === 'phaser') return vesta('No target.', 0); }
      if (i.k === 'phaser') cmd('phaser'); else cmd('torp', i.n);
      break;
    }
    case 'attack': {
      const cur = S.ents.get(me.target), t = !i.q && cur && isHostile(cur) ? cur : resolveShip(i.q || 'hostile');
      if (!t) return vesta('No hostiles on sensors.');
      cmd('target', t.id); me.target = t.id; cmd('alert', 'red'); sfx.play('alert'); sfx.play('lock');
      cmd('course', { x: t.x, y: t.y, z: t.z, name: t.name, follow: t.id, stopD: 1400, engage: true });
      vesta(`Intercepting ${t.name}.`, 0); break;
    }
    case 'follow': {
      const t = resolveShip(i.q) || S.ents.get(me.target); if (!t) return vesta('Follow whom, Captain?');
      cmd('course', { x: t.x, y: t.y, z: t.z, name: t.name, follow: t.id, stopD: 700, engage: true }); vesta(`Following ${t.name}.`, 0); break;
    }
    case 'target': {
      const t = resolveShip(i.q); if (!t) return vesta(/hostile|enemy/.test(i.q) ? 'No hostiles on sensors.' : `No contact matching ${i.q}.`);
      cmd('target', t.id); S.meData.target = t.id; sfx.play('lock');
      vesta(`Locked: ${t.name}, ${sayD(Math.hypot(t.rx - e.rx, (t.ry ?? 0) - (e.ry ?? 0), t.rz - e.rz))}.`, 0); break;
    }
    case 'stop': cmd('stop'); vesta('All stop.', 0); break;
    case 'warp': if (me.course) cmd('engage'); cmd('warp', i.n); break;
    case 'throttle': cmd('throttle', i.v); vesta(i.v >= 1 ? 'Full impulse.' : `${Math.round(i.v * 100)} percent impulse.`, 0); break;
    case 'speed': {
      if (me.warp) { const w = clamp(me.warp + (i.v > 0 ? 1 : -1), 0, me.maxWarp); if (w) cmd('warp', w); else cmd('throttle', 1); break; }
      const v = clamp((me.speed / me.impulse) + i.v, 0, 1); cmd('throttle', v); vesta(`${Math.round(v * 100)} percent.`, 0); break;
    }
    case 'fullspeed': if (me.ap || me.course) { if (me.course) cmd('engage'); cmd('warp', me.maxWarp); } else { cmd('throttle', 1); vesta('Full impulse.', 0); } break;
    case 'heading': cmd('heading', { h: i.v, mark: i.mark }); vesta(`Heading ${pad3(i.v)}${i.mark != null ? ` mark ${i.mark}` : ''}.`, 0); break;
    case 'pitchBy': cmd('pitchBy', i.v); vesta(i.v > 0 ? `Climbing ${i.v} degrees.` : `Diving ${-i.v} degrees.`, 0); break;
    case 'level': cmd('level'); vesta('Leveling off.', 0); break;
    case 'turnBy': cmd('turnBy', i.v); vesta(Math.abs(i.v) === 180 ? 'Coming about.' : `${i.v < 0 ? 'Port' : 'Starboard'} ${Math.abs(i.v)}.`, 0); break;
    case 'course': {
      const d = resolveDest(i.q);
      if (!d) return vesta(`Can't find ${i.q || 'that'}. Try "nearest starbase", a planet name, or sector numbers.`);
      goCourse(d, i.engage !== false);
      break;
    }
    case 'engage': cmd('engage'); break;
    case 'orbit': {
      if (i.q && i.q.trim()) { const d = resolveDest(/planet|world/.test(i.q) ? i.q : i.q + ' planet') || resolveDest(i.q); if (d?.kind === 'planet') return cmd('orbit', d.id) ; if (d?.kind === 'planet' || d?.then === 'orbit') return goCourse(d); }
      cmd('orbit', null); break;
    }
    case 'dock': {
      const b = S.gal.nearestBase(e.rx, e.rz, 1);
      if (!me.docked && !me.orbit && (!b || Math.hypot(b.x - e.rx, (b.y ?? 0) - (e.ry ?? 0), b.z - e.rz) > 20000)) { const d = searchBodies('base', () => true); if (d) return goCourse(d, true, 'No base close by. Heading to'); }
      cmd('dock'); break;
    }
    case 'undock': cmd('undock'); break;
    case 'hail': openComm(resolveComm(i.q)); break;
    case 'closecomm': closeComm(); break;
    case 'scan': scan(i.q); break;
    case 'status': statusReport(); break;
    case 'where': whereAreWe(); break;
    case 'map': toggleMap(); break;
    case 'escorts': if (!S.profile.escorts.length) return vesta('We have no escorts. Commission them at any starbase.'); cmd('escorts', i.v); vesta({ attack: 'Escorts engaging.', hold: 'Escorts holding.', follow: 'Escorts forming up.' }[i.v], 0); break;
    case 'fireAtWill': cmd('fireAtWill', i.v); me.fireAtWill = i.v; vesta(i.v ? 'Weapons free. Firing at will.' : 'Holding fire.', 0); break;
    case 'autoDef': cmd('autoDef', i.v); me.autoDef = i.v; vesta(`Automatic defense ${i.v ? 'on' : 'off'}.`, 0); break;
    case 'power': cmd('power', i.v); me.power = i.v; vesta(i.v === 'balanced' ? 'Power balanced.' : `Power to ${i.v}.`, 0); break;
    case 'retreat': cmd('retreat'); sfx.play('warn'); break;
    case 'evasive': cmd('evasive'); vesta('Evasive maneuvers.', 0); break;
    case 'buy': { const item = matchItem(i.q); if (!item) return vesta(`What should I buy? Torpedoes, repairs, upgrades, escorts, or property.`); cmd('buy', item); break; }
    case 'market': openMarket(); break;
    case 'missions': requestMissions(); break;
    case 'accept': if (!S.missions?.list?.length) return vesta('No contract offers are open. Ask a starbase for work first.'); { const m = S.missions.list[clamp(i.n, 1, S.missions.list.length) - 1]; cmd('accept', { at: S.missions.at, id: m.id }); } break;
    case 'abandon': cmd('abandon'); break;
    case 'residency': cmd('respawnHere'); break;
    case 'lore': lore(i.q); break;
    case 'help': toggleHelp(true); break;
    case 'view': { const v = { top: 'tactical', overhead: 'tactical', tactical: 'tactical', forward: 'chase', chase: 'chase', behind: 'chase', rear: 'rear', cinematic: 'cinematic', free: 'chase', target: 'target' }[i.v] || 'chase'; R.view = v; toast(`View: ${v}`); break; }
    case 'say': if (i.text) cmd('chat', i.text); break;
    case 'mp': toggleMP(true); break;
    case 'teamOffer': { const n = resolveCaptain(i.q); if (!n) return vesta('Offer a team to whom, Captain?'); cmd('teamOffer', n); break; }
    case 'teamReply': if (!S.offer) return vesta('There is no team offer waiting.'); answerOffer(i.v); break;
    case 'teamLeave': cmd('teamLeave'); break;
    case 'teamDisband': cmd('teamDisband'); break;
    case 'block': case 'unblock': {
      const n = /^(the )?(sender|them|him|her|that captain)$/.test(i.q || '') ? S.lastDM?.from : resolveCaptain(i.q);
      if (!n) return vesta(i.k === 'block' ? 'Block whom, Captain?' : 'Unblock whom, Captain?'); cmd(i.k, n); break;
    }
    case 'msgCourse': courseToMessage(S.lastDM); break;
    case 'cache': S.wantCache = true; cmd('mp'); break;
    case 'fun': vesta(i.text); break;
  }
}
function matchItem(q) {
  q = (q || '').toLowerCase();
  const T = [[/torpedo bay|tube|launcher/, 'up_torps'], [/torpedo|ammo|munition|missile/, 'torps'], [/repair|fix/, 'repair'], [/phaser|weapon|beam/, 'up_phasers'], [/shield/, 'up_shields'], [/hull|armou?r|plating/, 'up_hull'],
    [/engine|warp|drive|speed|thruster/, 'up_engines'], [/reactor|power|energy|core/, 'up_reactor'], [/aegis|heavy/, 'escort_aegis'], [/bulwark|frigate/, 'escort_bulwark'], [/sentinel|drone|escort|support|wing/, 'escort_sentinel'],
    [/apartment|quarters|flat|condo|room/, 'apartment'], [/orbital dock|dock|shipyard|drydock/, 'odock'], [/home|house|estate|villa|land|property/, 'home']];
  for (const [re, k] of T) if (re.test(q)) return k;
  return null;
}

// ============================================================ reports
function statusReport() {
  const m = S.meData, pr = S.profile, pc = (a, b) => Math.round(a / b * 100);
  const mv = m.docked ? `Docked at ${S.gal.body(m.docked)?.name}.` : m.orbit ? `Orbiting ${S.gal.body(m.orbit)?.name}.` : m.warp ? `Warp ${m.warp}${m.ap ? ` to ${m.ap.name}` : ''}.` : m.speed > 5 ? `Impulse${m.ap ? ` to ${m.ap.name}` : ''}.` : 'Holding position.';
  vesta(`Hull ${pc(m.hull, m.maxHull)}, shields ${pc(m.shield, m.maxShield)}, energy ${pc(m.energy, m.maxEnergy)} percent. ${m.torps} torpedoes. ${mv} ${Math.floor(S.credits)} credits.`);
}
function whereAreWe() {
  const e = S.ents.get(S.you), [sx, sy] = sectorOf(e.rx, e.rz), s = S.gal.sector(sx, sy), el = Math.round(e.ry / 100) / 10;
  vesta(`Sector ${sx}, ${sy}${s.star ? `, the ${s.name} system` : ''}, in ${s.region}. Elevation ${el > 0 ? 'plus ' : el < 0 ? 'minus ' : ''}${Math.abs(el)} thousand.${s.base ? ` ${s.base.name} is here.` : ''}`);
}
function scan(q) {
  const e = S.ents.get(S.you);
  let t = q && q.trim() ? resolveShip(q) : S.ents.get(S.meData.target);
  if (!t && q) { const d = resolveDest(q); if (d?.body) return scanBody(d.body, d); }
  if (!t) { const p = nearestOf(places(1), p => p.kind !== 'star'); if (p) return scanBody(p.body, p); return vesta('Nothing of interest nearby.'); }
  const d = Math.hypot(t.rx - e.rx, (t.ry ?? 0) - (e.ry ?? 0), t.rz - e.rz), f = FACTIONS[t.faction];
  vesta(`${t.name}. ${f.short} ${t.cls}-class, tier ${t.tier}. Hull ${Math.round(t.hull * 100)}, shields ${Math.round(t.shield * 100)} percent. Range ${sayD(d)}, bearing ${pad3(deg(bearingTo(e, t.rx, t.rz)))} mark ${sgnDeg(markTo(e, t.rx, t.ry, t.rz))}. ${isHostile(t) ? 'Hostile.' : t.kind === 'p' ? 'Another Wayfarer.' : 'Not hostile.'}${t.purse ? ` Carrying about ${Math.round(t.purse / 10) * 10} credits.` : ''}`);
}
function scanBody(b, p) {
  if (b.officer) return vesta(`${b.name}, ${FACTIONS[b.faction].name} starbase. Docking, repairs, upgrades and escorts available.`);
  vesta(`${b.name}, a ${b.type} world. ${b.inhabited ? `Population ${b.pop} billion, ${FACTIONS[b.faction].short}.` : 'Uninhabited.'}${b.ruins ? ' Vael ruins detected.' : ''}`);
}
function lore(q) {
  q = (q || '').toLowerCase();
  if (/peterson|mtrek|chuck/.test(q)) return vesta('Peterson Station is named for Chuck L. Peterson. His MTREK showed that a few captains at a keyboard could fill a galaxy with stories. Every Wayfarer carries his name in its charter.');
  if (/you|vesta|yourself|ship.?s mind/.test(q)) return vesta('I am VESTA, a Wayfarer-class integrated mind. I do the work a crew used to do. Command is yours.');
  if (/histor|war|silence|treaty|galaxy|past/.test(q)) return vesta(HISTORY.join(' '));
  const f = Object.keys(FACTIONS).find(k => q.includes(k) || q.includes(FACTIONS[k].short.toLowerCase()) || FACTIONS[k].name.toLowerCase().split(' ').some(w => w.length > 4 && q.includes(w)));
  if (f) return vesta(FACTIONS[f].lore);
  const sp = Object.keys(SPECIES).find(s => q.includes(s.toLowerCase()));
  if (sp) return vesta(SPECIES[sp].desc);
  if (/wayfarer|initiative|admiralty|mission/.test(q)) return vesta(FACTIONS.accord.lore);
  vesta('No archive entry. Try the Accord, Khoss, Ilithi, Sarn, Vael, Corsairs, Hollow, or our history.');
}

// ============================================================ comms
function resolveComm(q) {
  q = (q || '').replace(/\b(the|a|an|to|with|on)\b/g, ' ').trim();
  const e = S.ents.get(S.you); if (!e) return null;
  const pl = places(1);
  if (KIND_RE.base.test(q)) { const b = nearestOf(pl, p => p.kind === 'base'); if (b) return { type: 'base', body: b.body, d: b.d }; }
  if (/\b(planet|world|surface|governor|colony)\b/.test(q)) { const p = nearestOf(pl, p => p.kind === 'planet' && p.body.inhabited); if (p) return { type: 'planet', body: p.body, d: p.d }; }
  if (q) {
    const t = resolveShip(q); if (t && sim(q, t.name) > 0.55) return { type: 'ship', ent: t };
    const d = resolveDest(q); if (d?.body && (d.kind === 'base' || d.body.inhabited)) return { type: d.kind === 'base' ? 'base' : 'planet', body: d.body, d: d.d };
    if (t) return { type: 'ship', ent: t };
  }
  const tgt = S.ents.get(S.meData?.target); if (tgt) return { type: 'ship', ent: tgt };
  const at = S.meData?.docked || S.meData?.orbit; if (at) { const b = S.gal.body(at); if (b) return { type: at[0] === 'b' ? 'base' : 'planet', body: b }; }
  const b = nearestOf(pl, p => p.kind === 'base' || (p.kind === 'planet' && p.body.inhabited));
  if (b) return { type: b.kind === 'base' ? 'base' : 'planet', body: b.body, d: b.d };
  const s = resolveShip('nearest'); if (s) return { type: 'ship', ent: s };
  return null;
}
const GREET = {
  diplomatic: ['{title} {name}, {place}. Welcome, Captain {cap}. What do you need?', '{place} here. Good to see a Wayfarer, Captain {cap}.'],
  proud: ['{title} {name} of the Hegemony. State your business, softskin.', 'You hail {place}. Speak, and be brief.'],
  serene: ['We are {name}. The Lattice hears you, small captain.', 'The {place} choir greets you. Speak.'],
  mercantile: ['Captain {cap}! {name} of {place}. Today my prices are almost fair!', '{place} here. Buying or selling, Captain?'],
  cryptic: ['...you are early. We are {name}. Ask.', 'The beacon listens. {name} answers.'],
};
// once the clamps engage, the station (or orbital dock's world) opens a channel on its own
const DOCKED = {
  diplomatic: ['Welcome aboard {place}, Captain {cap}. Repair crews are on their way.', 'Clamps secure. {place} is glad to have you, Captain {cap}.'],
  proud: ['You are docked at {place}. Our crews will patch your hull. Do not make trouble.', 'Clamps holding. Mind your manners aboard {place}, softskin.'],
  serene: ['{place} holds you now, small captain. Rest while we mend you.', 'The Lattice embraces your vessel. Be at peace.'],
  mercantile: ['Welcome to {place}, Captain {cap}! Repairs are on the house. Everything else is for sale.', 'Clamps locked! Now, what can {place} sell you today?'],
  cryptic: ['...you are held. Ask what you came to ask.', 'The beacon mends you. {name} is listening.'],
};
const DOCKED_OPTS = [['Market', 'market'], ['Any work?', 'work'], ['News', 'news'], ['Your people', 'people'], ['Undock', 'undock'], ['End transmission', 'bye']];
function onDocked(at) {
  const b = S.gal.body(at); if (!b || !(b.officer || b.authority)) return;
  if (S.comm && S.comm.id === at) { // docked straight out of a hail: keep the channel, switch to docked options
    const c = S.comm; c.docked = true; c.opts = DOCKED_OPTS; renderOpts(); npcSay(dockedLine(c)); return;
  }
  if (S.comm) closeComm();
  openComm({ type: at[0] === 'b' ? 'base' : 'planet', body: b, docked: true });
}
function dockedLine(c) {
  const per = c.person || {}, cap = captain.name.split(' ').slice(-1)[0];
  return pick(Math.random, DOCKED[FACTIONS[c.faction]?.temper] || DOCKED.diplomatic).replace(/\{place\}/g, c.place).replace(/\{name\}/g, per.name || c.place).replace(/\{cap\}/g, cap);
}
const NEWS = [
  'Corsair raiders were seen near {star}.', 'Sarn prices in {star} are up again. Someone is hoarding reactor coils.',
  'A Khoss war-band is drilling near sector {sx}, {sy}. Only an exercise, they say.', 'An Ilithi Lattice sang for three days near {star}. Nobody knows why.',
  'The Hollow took another survey drone near the rim. They are getting closer.', 'Rumor has a Vael signal in sector {sx}, {sy}. Treasure hunters are already moving.',
  'A freighter out of {star} reported a derelict with its lights still on.',
];
function openComm(t) {
  if (!t) return vesta('No one in range to hail.');
  voice.hush(); sfx.play('hail');
  const cap = captain.name.split(' ').slice(-1)[0];
  let c;
  if (t.type === 'ship') {
    const e = t.ent, per = makePerson(strHash(e.name), e.faction === 'hollow' ? 'hollow' : e.faction);
    c = { type: 'ship', id: e.id, faction: e.faction, person: per, place: e.name, look: npcLook(per) };
    if (e.kind === 'p') { c.say = `Channel open to the ${e.name}. Say "tell them" and your message.`; c.look = randomLook('Human', 42); c.person = { name: e.name, title: 'Wayfarer', faction: 'accord' }; }
    else if (e.faction === 'hollow') c.say = '[Grinding harmonic. VESTA is purging the comm buffer.]';
    else if (e.faction === 'corsair') c.say = pick(Math.random, [`Captain ${per.name.split(' ')[0]} of the ${e.name}. Drop your shields and pay up, Wayfarer.`, `One soft pilot in an AI ship? Pay tribute or become scrap.`]);
    else if (isHostile(e)) c.say = `${per.name}. You made an enemy today, Wayfarer.`;
    else c.say = pick(Math.random, [`The ${e.name}. Just passing through, Captain.`, `Fair skies, Wayfarer.`, `Keep your weapons pointed elsewhere, please.`]);
    c.opts = [];
    if (e.faction === 'corsair') c.opts.push(['Pay tribute', 'pay']);
    c.opts.push(['Scan them', 'scan'], ['End transmission', 'bye']);
  } else {
    const b = t.body, isBase = t.type === 'base', per = isBase ? b.officer : b.authority;
    const f = FACTIONS[b.faction], rep = S.profile.rep[b.faction] || 0;
    c = { type: t.type, id: b.id, faction: b.faction, person: per, place: b.name, look: npcLook(per), body: b };
    c.say = rep < -40 ? `Your ship is not welcome at ${b.name}. Leave our space.` : pick(rng(per.seed + Date.now() / 60000 | 0), GREET[f.temper]).replace(/\{title\}/g, per.title).replace(/\{name\}/g, per.name).replace(/\{place\}/g, b.name).replace(/\{cap\}/g, cap);
    c.opts = [[isBase ? 'Request docking' : 'Request orbit', 'dock'], ['Market', 'market'], ['Any work?', 'work'], ['News', 'news'], ['Your people', 'people'], ['End transmission', 'bye']];
    if (t.docked || S.meData?.docked === b.id) { c.docked = true; c.opts = DOCKED_OPTS; if (t.docked) c.say = dockedLine(c); }
  }
  S.comm = c;
  $('#comm').classList.remove('hidden');
  $('#commTitle').textContent = `CHANNEL OPEN: ${c.place.toUpperCase()}`;
  $('#commWho').textContent = c.person ? `${c.person.title || ''} ${c.person.name}`.trim() : c.place;
  $('#commSub').textContent = `${FACTIONS[c.faction]?.name || ''}${c.person?.species ? ' · ' + c.person.species : ''}`;
  renderOpts();
  setTimeout(() => npcSay(c.say), 350);
  if (c.faction === 'hollow') setTimeout(() => { if (S.comm === c) closeComm(); }, 4000);
}
function renderOpts() {
  const o = $('#commOpts'); o.innerHTML = '';
  for (const [label, key] of S.comm.opts) { const b = document.createElement('button'); b.className = 'key small lilac'; b.textContent = label; b.onclick = e => { e.stopPropagation(); voice.hush(); sfx.play('click'); commAction(key); }; o.appendChild(b); }
}
function npcSay(text) {
  const c = S.comm; if (!c) return;
  $('#commSay').textContent = text; logLine('npc', `${c.person?.name || c.place}: ${text}`);
  voice.speak(text, { faction: c.faction, seed: c.person?.seed || 1 }, () => npcTalking = true, () => npcTalking = false, 2);
}
function closeComm() { if (!S.comm) return; S.comm = null; voice.hush(); npcTalking = false; $('#comm').classList.add('hidden'); sfx.play('commClose'); }
function commReply(text) {
  const n = normalize(text);
  if (S.comm.contracts) { // "one", "the second", "number 3", "accept 2"
    const ord = { first: 1, second: 2, third: 3, '1': 1, '2': 2, '3': 3 }, m = n.match(/\b(first|second|third|1|2|3)\b/);
    if (m && !/\b(warp|heading|sector)\b/.test(n)) { const k = ord[m[1]] - 1, c = S.comm.contracts; if (c.list[k]) { cmd('accept', { at: c.at, id: c.list[k].id }); setTimeout(closeComm, 300); return true; } }
  }
  const map = [[/\b(undock|release (the )?clamps|cast off)\b/, 'undock'], [/\b(goodbye|bye|end transmission|close channel|cut|that s all|thank you)\b/, 'bye'], [/\b(pay|tribute|surrender)\b/, 'pay'], [/\b(work|job|missions?|contracts?|bount)/, 'work'], [/\b(news|rumou?rs?|what s happening|gossip)\b/, 'news'],
    [/\b(your people|who are you|tell me about (you|your))\b/, 'people'], [/\b(market|trade|shop|sell|what do you have)\b/, 'market'], [/\b(dock|docking|orbit|permission to (dock|land))\b/, 'dock']];
  if (/\b(tell them|tell him|tell her)\b/.test(n)) { cmd('chat', text.replace(/.*tell (them|him|her)\s*/i, '')); return true; }
  for (const [re, k] of map) if (re.test(n) && S.comm.opts.some(o => o[1] === k)) { commAction(k); return true; }
  return false;
}
function commAction(k) {
  const c = S.comm; if (!c) return;
  const r = rng(Date.now() >>> 0);
  const closeLater = ms => setTimeout(() => { if (S.comm === c) closeComm(); }, ms);
  if (k === 'bye') { npcSay({ khoss: 'Go, then.', ilithi: 'Farewell.', sarn: 'Come back richer!', vael: '...' }[c.faction] || 'Safe travels.'); closeLater(1100); }
  else if (k === 'scan') { const e = S.ents.get(c.id); if (e) { cmd('target', e.id); S.meData.target = e.id; } closeComm(); scan(); }
  else if (k === 'pay') { npcSay('Heh. Smart.'); vesta('Admiralty policy forbids tribute. I sent them an invoice instead. Expect trouble.'); closeLater(1800); }
  else if (k === 'dock') { if (c.type === 'base') { npcSay('Docking granted. Follow the beacon.'); cmd('dock'); } else { npcSay('Cleared for orbit.'); cmd('orbit', c.id); } setTimeout(() => { if (S.comm === c && !c.docked) closeComm(); }, 1500); }
  else if (k === 'undock') { npcSay(pick(Math.random, ['Clamps released. Fair skies, Captain.', 'You are clear of the station.'])); cmd('undock'); closeLater(1500); }
  else if (k === 'market') { if (!c.docked) npcSay(c.type === 'base' ? 'Dock with us to trade.' : 'Enter orbit to trade.'); openMarket(c.body); }
  else if (k === 'work') { npcSay(pick(r, ['Here is what is on the board.', 'Contracts, coming up.'])); cmd('missions', c.id); }
  else if (k === 'news') { const e = S.ents.get(S.you), [sx, sy] = sectorOf(e.rx, e.rz), s2 = S.gal.sector(sx + Math.floor(r() * 10 - 5), sy + Math.floor(r() * 10 - 5)); npcSay(pick(r, NEWS).replace('{star}', s2.name || 'the frontier').replace('{sx}', s2.sx).replace('{sy}', s2.sy)); }
  else if (k === 'people') npcSay(FACTIONS[c.faction].lore);
}
function showMissions(m) {
  if (!m.list.length) return vesta('No contracts right now.');
  m.list.forEach((x, i) => logLine('npc', `Contract ${i + 1}: ${x.text} (${x.reward} cr)`));
  if (S.comm) {
    S.comm.contracts = m;
    $('#commSay').innerHTML = m.list.map((x, i) => `<div class="contract"><b>${i + 1}</b> ${esc(x.text)} <span>${x.reward} cr</span></div>`).join('');
    S.comm.opts = [...m.list.map((x, i) => [`Accept ${i + 1}`, 'acc' + i]), ['End transmission', 'bye']];
    renderOpts();
    [...$('#commOpts').children].forEach((b, i) => { if (i < m.list.length) b.onclick = e => { e.stopPropagation(); voice.hush(); sfx.play('confirm'); cmd('accept', { at: m.at, id: m.list[i].id }); setTimeout(closeComm, 300); }; });
    voice.speak(`${m.list.length} contracts. Pick one.`, { faction: S.comm.faction, seed: S.comm.person?.seed || 1 }, () => npcTalking = true, () => npcTalking = false, 2);
  } else vesta(`${m.list.length} contracts are listed in the log. Say accept contract and a number.`);
}
function requestMissions() {
  if (S.comm && S.comm.type !== 'ship') return commAction('work');
  const c = resolveComm('station') || resolveComm('planet');
  if (!c || c.type === 'ship') return vesta('No one nearby is offering contracts.');
  openComm(c); setTimeout(() => commAction('work'), 1200);
}

// ============================================================ market
function openMarket(bodyHint) {
  const m = S.meData; if (!m) return;
  const at = m.docked || m.orbit, body = at ? S.gal.body(at) : bodyHint;
  const el = $('#marketList'); el.innerHTML = '';
  if (!body) return vesta('Dock at a starbase or orbit a settled world to trade.');
  const isBase = (at || body.id)[0] === 'b';
  if (!isBase && !body.inhabited) return vesta('No market on this world.');
  $('#market').classList.remove('hidden');
  $('#marketTitle').textContent = `MARKET · ${body.name.toUpperCase()}${at ? '' : ' (dock or orbit to buy)'}`;
  const pf = priceFactor(body.id, S.profile.rep[body.faction] || 0), pr = S.profile;
  const row = (icon, name, desc, price, item, disabled, lvl) => {
    const d = document.createElement('div'); d.className = 'mrow';
    d.innerHTML = `<div class="micon">${icon}</div><div><b>${esc(name)}</b><div class="sub">${esc(desc)}</div>${lvl != null ? `<div class="pips">${[...Array(MAX_UP)].map((_, i) => `<i class="${i < lvl ? 'on' : ''}"></i>`).join('')}</div>` : ''}</div><div class="price">${price == null ? '' : Math.round(price).toLocaleString() + ' cr'}</div>`;
    const b = document.createElement('button'); b.className = 'key small amber'; b.textContent = disabled || 'Buy'; b.disabled = !!disabled || !at || (price != null && price > S.credits);
    b.onclick = e => { e.stopPropagation(); sfx.play('click'); cmd('buy', item); }; d.appendChild(b); el.appendChild(d);
  };
  const head = t => { const h = document.createElement('div'); h.className = 'mhead'; h.textContent = t; el.appendChild(h); };
  head('SUPPLIES');
  row('◈', 'Torpedo restock', `${m.maxTorps - m.torps} needed at ${Math.round(TORP_PRICE * pf)} each`, (m.maxTorps - m.torps) * TORP_PRICE * pf, 'torps', m.torps >= m.maxTorps ? 'Full' : '');
  row('✚', 'Hull repair', isBase ? 'Free while docked.' : 'Planetary shipwrights', (m.maxHull - m.hull) * 3 * pf, 'repair', m.hull >= m.maxHull - 1 ? 'Intact' : '');
  if (isBase) {
    head('SHIP UPGRADES');
    const icons = { phasers: '⚡', shields: '⛨', hull: '▣', engines: '➤', torps: '◈', reactor: '✺' };
    for (const k in UPGRADES) { const l = pr.upgrades[k] || 0; row(icons[k], UPGRADES[k].name, UPGRADES[k].desc, l >= MAX_UP ? null : upgradeCost(l) * pf, 'up_' + k, l >= MAX_UP ? 'Max' : '', l); }
    head(`ESCORT VESSELS · ${pr.escorts.length}/${MAX_ESCORTS}`);
    for (const k in ESCORTS) row('△', ESCORTS[k].name, `AI wingman. Follows and fights. Tier ${ESCORTS[k].tier}.`, ESCORTS[k].cost * pf, 'escort_' + k, pr.escorts.length >= MAX_ESCORTS ? 'Full' : '');
  }
  head('PROPERTY');
  for (const k in PROPS) {
    const P = PROPS[k]; if ((P.where === 'base') !== isBase) continue;
    const owned = pr.props.some(x => x.type === k && x.at === body.id);
    row('⌂', P.name, `+${P.income} credits per minute.${k === 'odock' ? ' Dock, repair and rearm here.' : ' Can be your respawn point.'}`, P.cost * pf, k, owned ? 'Owned' : '');
  }
  if (pr.props.some(x => x.at === body.id) && pr.respawn !== body.id) { const d = document.createElement('div'); d.className = 'row'; const b = document.createElement('button'); b.className = 'key small teal'; b.textContent = 'Register residence here (respawn point)'; b.onclick = () => cmd('respawnHere'); d.appendChild(b); el.appendChild(d); }
}
$('#marketClose').onclick = () => $('#market').classList.add('hidden');
$('#commClose').onclick = () => closeComm();

// ============================================================ profile panel
function refreshProfile() {
  const pr = S.profile; if (!pr) return;
  const m = pr.mission;
  $('#missionText').innerHTML = m ? `${esc(m.text)}${m.kind === 'bounty' ? ` <b>${m.got}/${m.n}</b>` : ''}<br><span style="color:var(--amber)">${m.reward} cr</span> · <a href="#" id="goMission">set course</a>` : 'None. Hail a starbase or a settled world for work.';
  const gm = $('#goMission'); if (gm) gm.onclick = e => { e.preventDefault(); handleOrder('set course for our contract', 'button'); };
}

// ============================================================ HUD (text parts, ~8 Hz)
function setHTML(sel, html) { const el = typeof sel === 'string' ? $(sel) : sel; if (el._h !== html) { el.innerHTML = html; el._h = html; } }
function setText(el, t) { if (el.textContent !== t) el.textContent = t; }
function hud() {
  const m = S.meData, e = S.ents.get(S.you); if (!m || !e) return;
  const [sx, sy] = sectorOf(e.rx, e.rz), sec = S.gal.sector(sx, sy), k = sectorKey(sx, sy);
  if (k !== S.sectorKey) { S.sectorKey = k; if (sec.region !== S.region) { if (S.region) callout('region', `Entering ${sec.region}.`, 5, 0); S.region = sec.region; } }
  $('#tLoc').textContent = `SECTOR ${sx}.${sy} · ${sec.name ? sec.name.toUpperCase() : 'DEEP SPACE'}`;
  $('#tRegion').textContent = sec.region.toUpperCase(); $('#tRegion').style.color = FACTIONS[sec.owner]?.color || '#9aa';
  $('#tCredits').textContent = `${Math.floor(S.credits).toLocaleString()} CR`;
  const d = new Date(); $('#tDate').textContent = `SD ${2400 + d.getFullYear() % 100 * 3}.${String(Math.floor((d - new Date(d.getFullYear(), 0, 1)) / 864e5 * 2.74)).padStart(3, '0')}`;
  const al = m.alert || 'green'; const ta = $('#tAlert'); ta.textContent = `CONDITION ${al.toUpperCase()}${m.safe ? ' · ⛨ PROTECTED' : ''}`; ta.className = 'seg alert ' + al + (m.safe ? ' safe' : ''); ta.title = m.safe ? `Under the protection of ${m.safe}. Nothing can attack us here.` : '';
  document.body.classList.toggle('redalert', al === 'red');
  const dest = m.ap || m.course;
  let eta = '';
  if (m.ap) { const dd = Math.hypot(m.ap.x - e.rx, (m.ap.y ?? 0) - (e.ry ?? 0), m.ap.z - e.rz), v = Math.max(m.speed, 50); eta = ` · ETA ${dd / v < 60 ? Math.ceil(dd / v) + 's' : Math.ceil(dd / v / 60) + 'm'}`; }
  setHTML('#hCourse', m.ap ? `<b class="go">▶</b> ${esc(m.ap.name)} <span>${fmtD(Math.hypot(m.ap.x - e.rx, (m.ap.y ?? 0) - (e.ry ?? 0), m.ap.z - e.rz))}${eta}</span>` : m.course ? `<b class="laid">◇</b> ${esc(m.course.name)} <span>say ENGAGE</span>` : m.docked ? `⚓ Docked · ${esc(S.gal.body(m.docked)?.name || '')}` : m.orbit ? `◎ Orbiting ${esc(S.gal.body(m.orbit)?.name || '')}` : '<span>No course · say "nearest starbase"</span>');
  setHTML('#vTorps', [...Array(m.maxTorps)].map((_, i) => `<i class="${i < m.torps ? 'on' : ''}"></i>`).join(''));
  setHTML('#vEsc', S.profile.escorts.map(x => `<i title="${esc(x.name)}">△</i>`).join('') || '<span class="sub">none</span>');
  const bs = $('#btnShields'); bs.classList.toggle('on', m.shieldsUp); bs.dataset.cmd = m.shieldsUp ? 'lower shields' : 'raise shields'; setText(bs, m.shieldsUp ? '⛨ SHIELDS UP' : '⛨ SHIELDS');
  const bd = $('#btnDock'); bd.dataset.cmd = m.docked ? 'undock' : 'dock'; setText(bd, m.docked ? 'UNDOCK' : 'DOCK');
  const fw = $('#btnFAW'); fw.classList.toggle('on', m.fireAtWill); fw.dataset.cmd = m.fireAtWill ? 'hold fire' : 'fire at will';
  const ad = $('#btnAutoDef'); ad.classList.toggle('on', m.autoDef); ad.dataset.cmd = m.autoDef ? 'auto defense off' : 'auto defense on';
  for (const b of document.querySelectorAll('#power button')) b.classList.toggle('on', b.dataset.p === m.power);
  // target card
  const t = S.ents.get(m.target);
  if (t) {
    const dd = Math.hypot(t.rx - e.rx, (t.ry ?? 0) - (e.ry ?? 0), t.rz - e.rz), inR = dd <= m.range;
    setHTML('#tgtInfo', `<div class="v" style="color:${isHostile(t) ? 'var(--coral)' : FACTIONS[t.faction].color}">${esc(t.name)}</div><div class="sub">${FACTIONS[t.faction].short} ${esc(t.cls)}-class · T${t.tier} ${isHostile(t) ? '· <b style="color:var(--coral)">HOSTILE</b>' : ''}</div>
      <div class="tgtrow"><span>RNG <b style="color:${inR ? 'var(--green)' : 'var(--amber)'}">${fmtD(dd)}</b></span><span>BRG <b>${pad3(deg(bearingTo(e, t.rx, t.rz)))}</b></span><span>${inR ? '<b style="color:var(--green)">IN RANGE</b>' : 'OUT OF RANGE'}</span></div>`);
  } else setHTML('#tgtInfo', '<div class="sub">No target · Tab or "target nearest hostile"</div>');
  // contacts
  const list = [...S.ents.values()].filter(x => x.id !== S.you).map(x => ({ x, d: Math.hypot(x.rx - e.rx, (x.ry ?? 0) - (e.ry ?? 0), x.rz - e.rz) })).sort((a, b) => a.d - b.d).slice(0, 14);
  setHTML('#contacts', list.map(({ x, d }) => `<div class="ct ${x.id === m.target ? 'on' : ''} ${isHostile(x) ? 'hos' : ''}" data-id="${x.id}"><i style="background:${FACTIONS[x.faction].color}"></i><span>${esc(x.name)} <small>${esc(x.cls)}${x.kind === 'e' ? ' esc' : ''}</small></span><small>${fmtD(d)}</small><em style="width:${x.hull * 100}%"></em></div>`).join('') || '<div class="sub">No ships on sensors</div>');
}
$('#contacts').addEventListener('pointerdown', ev => { const r = ev.target.closest('.ct'); if (r) { cmd('target', +r.dataset.id); if (S.meData) S.meData.target = +r.dataset.id; sfx.play('lock'); } });

// ============================================================ graphical instruments (per frame)
const G = {};
const sizeCache = new Map(), ro = new ResizeObserver(es => { for (const e of es) sizeCache.set(e.target, { width: e.contentRect.width, height: e.contentRect.height }); });
function ctx(id) { const c = $('#' + id); if (!c) return null; if (!sizeCache.has(c)) { sizeCache.set(c, c.getBoundingClientRect()); ro.observe(c); } const r = sizeCache.get(c), dpr = Math.min(2, devicePixelRatio); const W = Math.round(r.width * dpr), H = Math.round(r.height * dpr); if (c.width !== W || c.height !== H) { c.width = W; c.height = H; } const g = c.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, r.width, r.height); return [g, r.width, r.height]; }
const COL = { teal: '#39d0ff', amber: '#ffb54a', coral: '#ff6b5a', lilac: '#b89cff', green: '#5dff9a', dim: '#3a5470', text: '#cfe6ff' };
function arc(g, x, y, r, a0, a1, col, w) { g.strokeStyle = col; g.lineWidth = w; g.beginPath(); g.arc(x, y, r, a0, a1); g.stroke(); }
function drawCompass(m) { // heading tape along the top of the viewscreen
  const c = ctx('compass'); if (!c) return; const [g, W, H] = c, hd = m.h * 180 / Math.PI, pxPerDeg = W / 120;
  const grd = g.createLinearGradient(0, 0, W, 0); grd.addColorStop(0, 'rgba(57,208,255,0)'); grd.addColorStop(0.5, 'rgba(57,208,255,0.9)'); grd.addColorStop(1, 'rgba(57,208,255,0)');
  g.strokeStyle = grd; g.fillStyle = grd; g.font = '600 11px Oxanium'; g.textAlign = 'center';
  for (let d = Math.floor(hd - 60); d <= hd + 60; d++) {
    if (d % 5) continue; const x = W / 2 + (d - hd) * pxPerDeg, n = ((d % 360) + 360) % 360;
    g.globalAlpha = 1 - Math.abs(x - W / 2) / (W / 2); g.lineWidth = 1; g.beginPath(); g.moveTo(x, H - 4); g.lineTo(x, H - (n % 15 ? 9 : 15)); g.stroke();
    if (n % 15 === 0) { g.fillStyle = COL.teal; g.fillText(n % 90 === 0 ? ['N', 'E', 'S', 'W'][n / 90] : pad3(n), x, H - 18); }
  }
  g.globalAlpha = 1;
  const markers = [];
  const e = S.ents.get(S.you), t = S.ents.get(m.target), dest = m.ap || m.course;
  if (t) markers.push([bearingTo(e, t.rx, t.rz), isHostile(t) ? COL.coral : COL.lilac, '▼']);
  if (dest) markers.push([bearingTo(e, dest.x, dest.z), COL.amber, '◆']);
  for (const [b, col, sym] of markers) { let dd = angDiff(m.h, b) * 180 / Math.PI; const x = W / 2 + clamp(dd, -58, 58) * pxPerDeg; g.fillStyle = col; g.font = '12px sans-serif'; g.fillText(sym, x, 11); }
  g.fillStyle = '#fff'; g.beginPath(); g.moveTo(W / 2 - 6, H); g.lineTo(W / 2 + 6, H); g.lineTo(W / 2, H - 7); g.fill();
  g.font = '700 13px Oxanium'; g.fillText(pad3(deg(m.h)), W / 2, 12);
  g.font = '600 11px Oxanium'; g.textAlign = 'left'; g.fillStyle = COL.teal; g.fillText(`MARK ${sgnDeg(e.rp)}`, W / 2 + 24, 12);
  g.textAlign = 'right'; g.fillText(`ELEV ${fmtD(Math.abs(e.ry))}${e.ry < -0.5 ? '↓' : e.ry > 0.5 ? '↑' : ''}`, W / 2 - 24, 12); g.textAlign = 'center';
}
function drawHelm(m) { // speed arc + warp ladder
  const c = ctx('helmGauge'); if (!c) return; const [g, W, H] = c;
  const cx = 52, cy = H / 2 + 6, r = Math.min(40, H / 2 - 4), a0 = Math.PI * 0.75, span = Math.PI * 1.5;
  arc(g, cx, cy, r, a0, a0 + span, '#12243a', 8);
  const warp = m.warp, frac = warp ? Math.min(1, m.speed / warpSpeed(Math.max(1, m.maxWarp))) ** 0.5 : Math.min(1, m.speed / (m.impulse * 1.35)) * 0.45;
  const col = warp ? COL.lilac : COL.teal;
  arc(g, cx, cy, r, a0, a0 + span * frac, col, 8);
  for (let i = 0; i <= 10; i++) { const a = a0 + span * i / 10; g.strokeStyle = '#2a4460'; g.lineWidth = 1; g.beginPath(); g.moveTo(cx + Math.cos(a) * (r - 8), cy + Math.sin(a) * (r - 8)); g.lineTo(cx + Math.cos(a) * (r - 4), cy + Math.sin(a) * (r - 4)); g.stroke(); }
  g.fillStyle = '#fff'; g.textAlign = 'center'; g.font = '700 16px Oxanium';
  g.fillText(m.docked ? 'DOCK' : m.orbit ? 'ORBIT' : warp ? 'W' + warp : Math.round(m.speed), cx, cy + 4);
  g.font = '9px Oxanium'; g.fillStyle = COL.dim; g.fillText(warp ? 'WARP' : 'U/SEC', cx, cy + 16);
  // warp ladder
  const x0 = 110, bw = (W - x0 - 6) / 9;
  G.warpRects = [];
  for (let w = 1; w <= 9; w++) {
    const x = x0 + (w - 1) * bw, hgt = 10 + w * (H - 26) / 9, y = H - 14 - hgt, avail = w <= m.maxWarp, lit = warp >= w;
    g.fillStyle = lit ? COL.lilac : avail ? '#16304c' : '#0b1522'; g.fillRect(x + 2, y, bw - 4, hgt);
    if (lit) { g.shadowColor = COL.lilac; g.shadowBlur = 8; g.fillRect(x + 2, y, bw - 4, 2); g.shadowBlur = 0; }
    g.fillStyle = avail ? '#8fb0d0' : '#2a3a4c'; g.font = '10px Oxanium'; g.fillText(w, x + bw / 2, H - 2);
    G.warpRects.push([x, 0, bw, H, w]);
  }
}
function drawShieldDisplay(m) { // top-down schematic with shield bubble and hull tint
  const c = ctx('shieldGauge'); if (!c) return; const [g, W, H] = c, cx = W / 2, cy = H / 2, sp = m.shield / m.maxShield, hp = m.hull / m.maxHull, t = performance.now() / 1000;
  const hit = performance.now() / 1000 - S.lastHitMe < 0.4;
  g.save(); g.translate(cx, cy);
  if (m.shieldsUp) {
    const col = sp > 0.5 ? COL.teal : sp > 0.2 ? COL.amber : COL.coral;
    g.strokeStyle = col; g.globalAlpha = 0.25 + sp * 0.6 + (hit ? 0.3 : 0); g.lineWidth = 3 + (hit ? 2 : 0);
    g.beginPath(); g.ellipse(0, 0, W * 0.34, H * 0.44, 0, 0, TAU); g.stroke();
    g.globalAlpha = 0.08 + Math.sin(t * 3) * 0.03; g.fillStyle = col; g.fill(); g.globalAlpha = 1;
  } else { g.setLineDash([3, 5]); g.strokeStyle = COL.dim; g.lineWidth = 1.5; g.beginPath(); g.ellipse(0, 0, W * 0.34, H * 0.44, 0, 0, TAU); g.stroke(); g.setLineDash([]); }
  // ship silhouette (Wayfarer, nose up)
  const hc = hp > 0.6 ? '#cfe6ff' : hp > 0.3 ? COL.amber : COL.coral, s = Math.min(W, H) / 110;
  g.fillStyle = hc; g.beginPath(); g.moveTo(0, -38 * s); g.quadraticCurveTo(9 * s, -10 * s, 8 * s, 22 * s); g.lineTo(-8 * s, 22 * s); g.quadraticCurveTo(-9 * s, -10 * s, 0, -38 * s); g.fill();
  g.beginPath(); g.moveTo(-2 * s, -4 * s); g.lineTo(-24 * s, 8 * s); g.lineTo(-26 * s, 18 * s); g.lineTo(-2 * s, 16 * s); g.moveTo(2 * s, -4 * s); g.lineTo(24 * s, 8 * s); g.lineTo(26 * s, 18 * s); g.lineTo(2 * s, 16 * s); g.fill();
  g.fillStyle = COL.teal; g.fillRect(-27 * s, 2 * s, 3 * s, 18 * s); g.fillRect(24 * s, 2 * s, 3 * s, 18 * s);
  g.restore();
  g.fillStyle = COL.dim; g.font = '9px Oxanium'; g.textAlign = 'center'; g.fillText(m.shieldsUp ? `SHIELD ${Math.round(sp * 100)}%` : 'SHIELDS DOWN', cx, H - 3);
}
function drawRings(m) { // hull / shield / energy ring gauges
  const c = ctx('ringGauge'); if (!c) return; const [g, W, H] = c;
  const items = [['HULL', m.hull / m.maxHull, COL.amber], ['SHLD', m.shield / m.maxShield, m.shieldsUp ? COL.teal : '#35506a'], ['ENRG', m.energy / m.maxEnergy, COL.lilac]];
  const r = Math.min(H / 2 - 8, W / 6 - 6);
  items.forEach(([lab, v, col], i) => {
    const cx = W / 6 + i * W / 3, cy = H / 2 - 4;
    arc(g, cx, cy, r, -Math.PI / 2, Math.PI * 1.5, '#12243a', 6);
    g.shadowColor = col; g.shadowBlur = v < 0.25 ? 12 : 4; arc(g, cx, cy, r, -Math.PI / 2, -Math.PI / 2 + TAU * clamp(v, 0, 1), v < 0.25 && lab !== 'SHLD' ? COL.coral : col, 6); g.shadowBlur = 0;
    g.fillStyle = '#fff'; g.font = '700 13px Oxanium'; g.textAlign = 'center'; g.fillText(Math.round(v * 100), cx, cy + 5);
    g.fillStyle = COL.dim; g.font = '9px Oxanium'; g.fillText(lab, cx, H - 1);
  });
}
function drawTargetGauge(m) {
  const c = ctx('tgtGauge'); if (!c) return; const [g, W, H] = c, t = S.ents.get(m.target), e = S.ents.get(S.you);
  if (!t) { g.fillStyle = COL.dim; g.font = '10px Oxanium'; g.textAlign = 'center'; g.fillText('— NO LOCK —', W / 2, H / 2); return; }
  const cx = H / 2 + 4, cy = H / 2, r = H / 2 - 6, col = isHostile(t) ? COL.coral : FACTIONS[t.faction].color;
  arc(g, cx, cy, r, 0, TAU, '#12243a', 5); arc(g, cx, cy, r, -Math.PI / 2, -Math.PI / 2 + TAU * t.hull, COL.amber, 5);
  arc(g, cx, cy, r - 7, 0, TAU, '#12243a', 3); arc(g, cx, cy, r - 7, -Math.PI / 2, -Math.PI / 2 + TAU * t.shield, t.shieldsUp ? COL.teal : '#35506a', 3);
  // relative bearing arrow
  const rel = angDiff(m.h, bearingTo(e, t.rx, t.rz));
  g.save(); g.translate(cx, cy); g.rotate(rel); g.fillStyle = col; g.beginPath(); g.moveTo(0, -r + 12); g.lineTo(6, 0); g.lineTo(-6, 0); g.fill(); g.restore();
  // range bar vs phaser range
  const dd = Math.hypot(t.rx - e.rx, (t.ry ?? 0) - (e.ry ?? 0), t.rz - e.rz), x0 = H + 16, bw = W - x0 - 8;
  g.fillStyle = '#12243a'; g.fillRect(x0, H / 2 - 4, bw, 8);
  const pr = clamp(m.range / 10000, 0, 1), dr = clamp(dd / 10000, 0, 1);
  g.fillStyle = 'rgba(93,255,154,0.25)'; g.fillRect(x0, H / 2 - 4, bw * pr, 8);
  g.fillStyle = dd <= m.range ? COL.green : COL.amber; g.fillRect(x0 + bw * dr - 2, H / 2 - 8, 4, 16);
  g.fillStyle = COL.dim; g.font = '9px Oxanium'; g.textAlign = 'left'; g.fillText('RANGE 0', x0, H / 2 + 18); g.textAlign = 'right'; g.fillText('10k', x0 + bw, H / 2 + 18);
  g.fillStyle = col; g.textAlign = 'left'; g.fillText(`${pad3(deg(bearingTo(e, t.rx, t.rz)))} MARK ${sgnDeg(markTo(e, t.rx, t.ry, t.rz))}`, x0, H / 2 - 12);
}
function drawMicMeter() {
  const c = ctx('micMeter'); if (!c) return; const [g, W, H] = c, lv = voice.listening ? sfx.level() : 0, t = performance.now() / 1000;
  const n = 14, bw = W / n;
  for (let i = 0; i < n; i++) {
    const k = voice.listening ? Math.max(0.12, Math.min(1, lv * 1.6 * (0.6 + 0.4 * Math.sin(t * 20 + i * 1.3)) + (sfx.analyser ? 0 : 0.3 + 0.3 * Math.sin(t * 9 + i)))) : 0.08;
    const h = k * H; g.fillStyle = voice.listening ? (k > 0.5 ? COL.coral : COL.amber) : '#1d3350'; g.fillRect(i * bw + 1, (H - h) / 2, bw - 2, h);
  }
}
function drawCooldowns(m) {
  $('#btnPhaser').style.setProperty('--cd', clamp(m.phCd, 0, 1));
  $('#btnTorp').style.setProperty('--cd', clamp(m.tpCd / 1.8, 0, 1));
  $('#btnTorpAll').style.setProperty('--cd', clamp(m.tpCd / 1.8, 0, 1));
}
$('#helmGauge').addEventListener('click', ev => { const r = ev.target.getBoundingClientRect(), x = ev.clientX - r.left; const w = (G.warpRects || []).find(([rx, , bw]) => x >= rx && x < rx + bw); if (w) handleOrder(`warp ${w[4]}`, 'button'); });

// ============================================================ labels, markers, radar, portraits
const labelPool = new Map();
function labels() {
  const e = S.ents.get(S.you); if (!e) return;
  const used = new Set(), W = $('#view').clientWidth, H = $('#view').clientHeight;
  const put = (key, x, z, y, html, cls, onclick) => { // y is absolute height
    const p = R.project(x, z, y); if (p.behind || p.x < -50 || p.y < -50 || p.x > W + 50 || p.y > H + 50) return;
    let el = labelPool.get(key);
    if (!el) { el = document.createElement('div'); $('#labels').appendChild(el); labelPool.set(key, el); if (onclick) el.onclick = onclick; }
    el.className = 'lbl ' + cls; el.style.transform = `translate(${p.x}px, ${p.y}px)`;
    if (el._h !== html) { el.innerHTML = html; el._h = html; }
    used.add(key);
  };
  for (const x of S.ents.values()) {
    if (x.id === S.you || x.warp > 2) continue;
    const d = Math.hypot(x.rx - e.rx, (x.ry ?? 0) - (e.ry ?? 0), x.rz - e.rz); if (d > 30000) continue;
    const mate = S.mates.has(x.id), hos = isHostile(x), col = mate ? 'var(--green)' : hos ? 'var(--coral)' : FACTIONS[x.faction].color, isT = x.id === S.meData?.target;
    const bars = isT || hos ? `<div class="lbars"><i style="width:${x.hull * 100}%;background:var(--amber)"></i><i style="width:${x.shield * 100}%;background:${x.shieldsUp ? 'var(--teal)' : '#335'}"></i></div>` : '';
    put('s' + x.id, x.rx, x.rz, x.ry + x.size * 1.2, `<div class="lname" style="color:${col}">${hos ? '⚠ ' : mate ? '◆ ' : ''}${esc(x.name)} <small>${fmtD(d)}${Math.abs(x.ry - e.ry) > 250 ? (x.ry > e.ry ? ' ▲' : ' ▼') : ''}${x.purse && (isT || hos) ? ` <span style="color:var(--amber)">₵${x.purse}</span>` : ''}</small></div>${bars}`, (isT ? 'tgt ' : '') + (hos ? 'hos' : mate ? 'mate' : ''), () => { cmd('target', x.id); S.meData.target = x.id; sfx.play('lock'); });
  }
  for (const b of R.bodies.values()) {
    const obj = b.p || b.base; if (!obj) continue;
    const d = Math.hypot(b.x - e.rx, (b.y ?? 0) - (e.ry ?? 0), b.z - e.rz); if (d > 14000) continue;
    put('b' + obj.id, b.x, b.z, b.y + (obj.radius || 180) * 1.15, `<div class="lname">${b.base ? '⬡ ' : obj.inhabited ? '◉ ' : '○ '}${esc(obj.name)} <small>${fmtD(d)}</small></div>`, 'body');
  }
  for (const [id, x, z, y = 0, amt] of S.loot) if (amt) { const d = Math.hypot(x - e.rx, y - e.ry, z - e.rz); if (d < 20000) put('c' + id, x, z, y + 70, `<div class="lname" style="color:var(--amber)">₵ ${amt.toLocaleString()} <small>${fmtD(d)}</small></div>`, 'body'); }
  for (const [k, el] of labelPool) if (!used.has(k)) { el.remove(); labelPool.delete(k); }
  // edge arrows for the target and the course waypoint when they are off-screen
  const m = S.meData, arrows = [];
  const t = S.ents.get(m?.target); if (t) arrows.push(['#arrowTgt', t.rx, t.rz, isHostile(t) ? 'var(--coral)' : 'var(--lilac)', t.name, t.ry]);
  const dest = m?.ap || m?.course; if (dest) arrows.push(['#arrowNav', dest.x, dest.z, 'var(--amber)', dest.name, dest.y ?? e.ry]);
  for (const id of ['#arrowTgt', '#arrowNav']) $(id).style.display = 'none';
  for (const [id, x, z, col, name, y] of arrows) {
    const p = R.project(x, z, y), el = $(id), mg = 40;
    let px = p.x, py = p.y; const off = p.behind || px < mg || py < mg || px > W - mg || py > H - mg;
    if (p.behind) { px = W - px; py = H - py; }
    const cx = W / 2, cy = H / 2, dx = px - cx, dy = py - cy, k = Math.min((W / 2 - mg) / Math.abs(dx || 1e-6), (H / 2 - mg) / Math.abs(dy || 1e-6));
    if (off) { px = cx + dx * Math.min(1, k); py = cy + dy * Math.min(1, k); }
    el.style.display = 'block'; el.style.color = col; el.style.transform = `translate(${px}px, ${py}px)`;
    el.querySelector('i').style.transform = off ? `rotate(${Math.atan2(dy, dx) + Math.PI / 2}rad)` : 'none';
    el.querySelector('i').textContent = off ? '▲' : (id === '#arrowNav' ? '◆' : '');
    el.querySelector('span').textContent = id === '#arrowNav' ? `${name} · ${fmtD(Math.hypot(x - e.rx, y - e.ry, z - e.rz))}` : off ? name : '';
  }
}
function radar() {
  const c = ctx('radar'); if (!c) return; const [g, W] = c, e = S.ents.get(S.you); if (!e) return;
  const rr = S.radarRange, sc = W / 2 / rr, cx = W / 2, t = performance.now() / 1000;
  const bg = g.createRadialGradient(cx, cx, 0, cx, cx, cx); bg.addColorStop(0, '#07182a'); bg.addColorStop(1, '#030912');
  g.fillStyle = bg; g.beginPath(); g.arc(cx, cx, cx - 1, 0, TAU); g.fill();
  g.save(); g.beginPath(); g.arc(cx, cx, cx - 1, 0, TAU); g.clip();
  // rotating sweep
  const sw = (t * 1.4) % TAU, grd = g.createConicGradient ? g.createConicGradient(sw - 0.6, cx, cx) : null;
  if (grd) { grd.addColorStop(0, 'rgba(57,208,255,0)'); grd.addColorStop(0.09, 'rgba(57,208,255,0.16)'); grd.addColorStop(0.1, 'rgba(57,208,255,0)'); g.fillStyle = grd; g.fillRect(0, 0, W, W); }
  g.strokeStyle = '#16304a'; g.lineWidth = 1;
  for (let i = 1; i <= 3; i++) { g.beginPath(); g.arc(cx, cx, cx * i / 3, 0, TAU); g.stroke(); }
  g.beginPath(); g.moveTo(cx, 0); g.lineTo(cx, W); g.moveTo(0, cx); g.lineTo(W, cx); g.stroke();
  if (S.meData) { g.strokeStyle = 'rgba(255,107,90,0.35)'; g.setLineDash([4, 4]); g.beginPath(); g.arc(cx, cx, S.meData.range * sc, 0, TAU); g.stroke(); g.setLineDash([]); }
  for (const b of R.bodies.values()) {
    const x = cx + (b.x - e.rx) * sc, y = cx + (b.z - e.rz) * sc; if (x < -40 || y < -40 || x > W + 40 || y > W + 40) continue;
    if (b.star) { g.fillStyle = '#ffd86a'; g.shadowColor = '#ffd86a'; g.shadowBlur = 8; g.beginPath(); g.arc(x, y, 4, 0, TAU); g.fill(); g.shadowBlur = 0; }
    else if (b.p) { g.strokeStyle = b.p.inhabited ? '#7ab8ff' : '#445566'; g.beginPath(); g.arc(x, y, Math.max(2.5, b.p.radius * sc), 0, TAU); g.stroke(); }
    else if (b.base) { g.strokeStyle = FACTIONS[b.base.faction].color; g.lineWidth = 1.5; g.beginPath(); for (let k = 0; k < 6; k++) { const a = k * Math.PI / 3; g.lineTo(x + Math.cos(a) * 5, y + Math.sin(a) * 5); } g.closePath(); g.stroke(); g.lineWidth = 1; }
  }
  const dest = S.meData?.ap || S.meData?.course;
  if (dest) { const x = cx + (dest.x - e.rx) * sc, y = cx + (dest.z - e.rz) * sc; g.strokeStyle = COL.amber; g.setLineDash([2, 4]); g.beginPath(); g.moveTo(cx, cx); g.lineTo(x, y); g.stroke(); g.setLineDash([]); }
  g.fillStyle = COL.amber; for (const [, x, z] of S.loot) g.fillRect(cx + (x - e.rx) * sc - 2, cx + (z - e.rz) * sc - 2, 4, 4);
  for (const x of S.ents.values()) {
    const px = cx + (x.rx - e.rx) * sc, py = cx + (x.rz - e.rz) * sc; if (px < 0 || py < 0 || px > W || py > W) continue;
    const col = x.id === S.you ? '#fff' : S.mates.has(x.id) ? COL.green : isHostile(x) ? COL.coral : FACTIONS[x.faction].color;
    const stalk = clamp((x.ry - e.ry) * sc * 0.6, -24, 24); // above us: line rises from its plot point; below: hangs down
    if (Math.abs(stalk) > 1.5) { g.strokeStyle = col; g.globalAlpha = 0.6; g.beginPath(); g.moveTo(px, py); g.lineTo(px, py - stalk); g.stroke(); g.fillStyle = col; g.fillRect(px - 2, py - 1, 4, 2); g.globalAlpha = 1; }
    g.save(); g.translate(px, py - (x.id === S.you ? 0 : clamp((x.ry - e.ry) * sc * 0.6, -24, 24))); g.rotate(x.rh); g.fillStyle = col; g.shadowColor = col; g.shadowBlur = 6;
    g.beginPath(); g.moveTo(0, -6); g.lineTo(4.5, 5); g.lineTo(0, 2.5); g.lineTo(-4.5, 5); g.fill(); g.restore();
    if (x.id === S.meData?.target) { g.strokeStyle = COL.coral; g.lineWidth = 1.5; const s = 9 + Math.sin(t * 6) * 1.5; g.strokeRect(px - s, py - s, s * 2, s * 2); g.lineWidth = 1; }
  }
  g.fillStyle = COL.amber; for (const tp of S.torps.values()) { g.beginPath(); g.arc(cx + (tp.rx - e.rx) * sc, cx + (tp.rz - e.rz) * sc, 1.8, 0, TAU); g.fill(); }
  g.restore();
  g.fillStyle = '#4a6a8a'; g.font = '10px Oxanium'; g.textAlign = 'center'; g.fillText('N', cx, 11); g.fillText('S', cx, W - 3); g.fillText('E', W - 7, cx + 3); g.fillText('W', 7, cx + 3);
  $('#radarRange').textContent = `${fmtD(rr)}`;
}
$('#radar').onclick = () => { const r = [2500, 5000, 8000, 15000, 30000]; S.radarRange = r[(r.indexOf(S.radarRange) + 1) % r.length]; sfx.play('click'); };
function vestaAvatar(t) {
  const c = ctx('pVesta'); if (!c) return; const [g, W, H] = c;
  const amp = vestaTalking ? 1 : voice.listening ? 0.35 + sfx.level() * 0.8 : 0.12, col = voice.listening && !vestaTalking ? COL.amber : COL.teal;
  g.strokeStyle = col; g.lineWidth = 2; g.shadowColor = col; g.shadowBlur = 8;
  for (let k = 0; k < 3; k++) {
    g.globalAlpha = 1 - k * 0.3; g.beginPath();
    for (let x = 0; x <= W; x += 3) { const y = H / 2 + Math.sin(x * 0.08 + t * (6 + k * 2)) * Math.sin(x / W * Math.PI) * (H * 0.38) * amp * (0.6 + 0.4 * Math.sin(t * 13 + k)); x ? g.lineTo(x, y) : g.moveTo(x, y); }
    g.stroke();
  }
  g.globalAlpha = 1; g.shadowBlur = 0;
}

// ============================================================ galaxy map
const map = { zoom: 5, cx: null, cy: null, img: null, drag: null };
function toggleMap(force) {
  const el = $('#map'), show = force ?? el.classList.contains('hidden');
  el.classList.toggle('hidden', !show);
  if (show) {
    const e = S.ents.get(S.you); if (e) { map.cx = e.rx / SECTOR; map.cy = e.rz / SECTOR; }
    if (!map.img) buildMapImage();
    $('#mapLegend').innerHTML = Object.entries(FACTIONS).filter(([k]) => k !== 'corsair').map(([k, f]) => `<div><i style="background:${f.color}"></i>${f.name}</div>`).join('') + '<div><i style="background:#a0a6ad"></i>Frontier / Ashen Reach</div>';
    drawMap();
  }
}
function buildMapImage() {
  const c = document.createElement('canvas'); c.width = c.height = GAL; const g = c.getContext('2d'), img = g.createImageData(GAL, GAL);
  for (let y = 0; y < GAL; y++) for (let x = 0; x < GAL; x++) {
    const ct = S.gal.control(x, y), i = (y * GAL + x) * 4;
    if (ct.region === 'Intergalactic Void') { img.data[i + 3] = 255; continue; }
    const col = ct.owner ? FACTIONS[ct.owner].color : ct.region === 'the Ashen Reach' ? '#5a4040' : '#303a44';
    const n = parseInt(col.slice(1), 16), a = ct.owner ? 0.25 + ct.control * 0.45 : 0.5;
    img.data[i] = (n >> 16) * a; img.data[i + 1] = ((n >> 8) & 255) * a; img.data[i + 2] = (n & 255) * a; img.data[i + 3] = 255;
  }
  g.putImageData(img, 0, 0); map.img = c;
}
function drawMap() {
  const c = $('#mapCanvas'); c.width = c.clientWidth; c.height = c.clientHeight;
  const g = c.getContext('2d'), W = c.width, H = c.height, z = map.zoom;
  const toX = sx => W / 2 + (sx - map.cx) * z, toY = sy => H / 2 + (sy - map.cy) * z;
  g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
  g.imageSmoothingEnabled = false; g.drawImage(map.img, toX(0), toY(0), GAL * z, GAL * z);
  const x0 = Math.max(0, Math.floor(map.cx - W / 2 / z)), x1 = Math.min(GAL - 1, Math.ceil(map.cx + W / 2 / z)), y0 = Math.max(0, Math.floor(map.cy - H / 2 / z)), y1 = Math.min(GAL - 1, Math.ceil(map.cy + H / 2 / z));
  if (z >= 5 && (x1 - x0) * (y1 - y0) < 12000) {
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const s = S.gal.sector(x, y); if (!s.star) continue;
      const px = toX(s.star.x / SECTOR), py = toY(s.star.z / SECTOR);
      g.fillStyle = s.star.color; g.globalAlpha = 0.8; g.fillRect(px - 1, py - 1, z > 12 ? 3 : 2, z > 12 ? 3 : 2); g.globalAlpha = 1;
      if (s.base) { g.strokeStyle = FACTIONS[s.base.faction].color; g.lineWidth = 1.5; g.strokeRect(px - 4, py - 4, 8, 8); if (z > 14) { g.fillStyle = '#cde'; g.font = '11px Rajdhani'; g.fillText(s.base.name, px + 7, py + 4); } }
      if (z > 22) { g.fillStyle = '#789'; g.font = '10px Rajdhani'; g.fillText(s.name, px + 4, py - 4); }
    }
    if (z > 18) { g.strokeStyle = '#ffffff10'; for (let x = x0; x <= x1 + 1; x++) { g.beginPath(); g.moveTo(toX(x), 0); g.lineTo(toX(x), H); g.stroke(); } for (let y = y0; y <= y1 + 1; y++) { g.beginPath(); g.moveTo(0, toY(y)); g.lineTo(W, toY(y)); g.stroke(); } }
  }
  for (const [f, [x, y]] of Object.entries(S.gal.capitals)) { g.fillStyle = FACTIONS[f].color; g.font = 'bold 13px Oxanium'; g.fillText('★ ' + FACTIONS[f].short.toUpperCase(), toX(x + 0.5) - 20, toY(y + 0.5) - 8); }
  for (const p of S.profile.props) { const [, x, y] = p.at.split(':').map(Number); g.fillStyle = '#ffb54a'; g.font = '14px sans-serif'; g.fillText('⌂', toX(x + 0.5) - 5, toY(y + 0.5) + 16); }
  const e = S.ents.get(S.you), m = S.meData;
  if (e) {
    const px = toX(e.rx / SECTOR), py = toY(e.rz / SECTOR), dest = m?.ap || m?.course;
    if (dest) { g.strokeStyle = '#ffb54a'; g.setLineDash([6, 4]); g.beginPath(); g.moveTo(px, py); g.lineTo(toX(dest.x / SECTOR), toY(dest.z / SECTOR)); g.stroke(); g.setLineDash([]); }
    const mt = S.profile.mission?.target; if (mt) { g.strokeStyle = '#b89cff'; g.beginPath(); g.arc(toX(mt.sx + 0.5), toY(mt.sy + 0.5), 9, 0, TAU); g.stroke(); }
    g.save(); g.translate(px, py); g.rotate(m?.h || 0); g.fillStyle = '#fff'; g.beginPath(); g.moveTo(0, -9); g.lineTo(6, 7); g.lineTo(-6, 7); g.fill(); g.restore();
  }
  if (map.hover) { const [hx, hy] = map.hover, s = S.gal.sector(hx, hy); g.strokeStyle = '#fff'; g.strokeRect(toX(hx), toY(hy), z, z); g.fillStyle = '#000c'; g.fillRect(10, H - 70, 380, 56); g.fillStyle = '#cde'; g.font = '14px Rajdhani'; g.fillText(`Sector ${hx}, ${hy} · ${s.name || 'empty'} ${s.star ? '(' + s.star.type + ')' : ''}`, 18, H - 50); g.fillText(`${s.region}${s.base ? ' · ' + s.base.name : ''} · ${s.planets.length} planets · danger ${Math.round(s.danger * 100)}%`, 18, H - 30); }
}
{
  const c = $('#mapCanvas');
  c.addEventListener('wheel', e => { map.zoom = clamp(map.zoom * (e.deltaY > 0 ? 0.85 : 1.18), 2, 60); drawMap(); e.preventDefault(); }, { passive: false });
  c.addEventListener('pointerdown', e => map.drag = { x: e.clientX, y: e.clientY, moved: 0 });
  c.addEventListener('pointermove', e => {
    const r = c.getBoundingClientRect(); map.hover = [Math.floor(map.cx + (e.clientX - r.left - c.width / 2) / map.zoom), Math.floor(map.cy + (e.clientY - r.top - c.height / 2) / map.zoom)];
    if (map.drag) { const dx = e.clientX - map.drag.x, dy = e.clientY - map.drag.y; map.drag.moved += Math.abs(dx) + Math.abs(dy); map.cx -= dx / map.zoom; map.cy -= dy / map.zoom; map.drag.x = e.clientX; map.drag.y = e.clientY; }
    drawMap();
  });
  c.addEventListener('pointerup', () => {
    if (map.drag && map.drag.moved < 5 && map.hover) {
      const [x, y] = map.hover, s = S.gal.sector(x, y);
      const d = s.base ? { x: s.base.x, z: s.base.z, name: s.base.name, then: 'dock', body: s.base.id, stopD: 450 } : systemDest(x, y);
      voice.hush(); sfx.play('confirm'); goCourse(d, false, 'Course laid in for');
      setTimeout(drawMap, 200);
    }
    map.drag = null;
  });
}

// ============================================================ wayfarers: leaderboards, captains, messages, teams
const MP = { tab: 'leaders', timer: null, built: false };
const fmtDur = s => s < 60 ? `${Math.round(s)}s` : s < 3600 ? `${Math.floor(s / 60)}m` : s < 86400 ? `${Math.floor(s / 3600)}h ${Math.floor(s % 3600 / 60)}m` : `${Math.floor(s / 86400)}d ${Math.floor(s % 86400 / 3600)}h`;
const knownCaptains = () => [...new Set([...(S.mp?.active || []).map(x => x.name), ...(S.mp?.recent || []).map(x => x.name), ...Object.values(S.mp?.boards || {}).flat().map(x => x.name), ...S.inbox.map(m => m.from), ...S.team])].filter(n => n !== captain?.name);
// "bob", "Bob Smith", "captain bob" -> the captain's full name when we know it; otherwise pass the words through
function resolveCaptain(q) {
  q = (q || '').replace(/^\s*(captain|the)\s+/i, '').trim(); if (!q) return null;
  const names = knownCaptains(), lq = q.toLowerCase();
  const hit = names.find(n => n.toLowerCase() === lq) || names.find(n => n.toLowerCase().split(' ')[0] === lq);
  if (hit) return hit;
  let best = null, bs = 0.7; for (const n of names) { const v = Math.max(sim(q, n), sim(q, n.split(' ')[0])); if (v > bs) { bs = v; best = n; } }
  return best || q;
}
// split "Bob Smith see you at the station" into recipient and body, preferring the longest known name
function splitRecipient(rest) {
  const lr = rest.toLowerCase();
  for (const n of knownCaptains().sort((a, b) => b.length - a.length)) for (const k of [n, n.split(' ')[0]]) {
    const lk = k.toLowerCase(); if (lr.startsWith(lk + ' ') || lr.startsWith(lk + ',') || lr.startsWith(lk + ':')) return [n, rest.slice(k.length)];
  }
  const m = rest.match(/^(\S+)(.*)$/); return m ? [resolveCaptain(m[1].replace(/[,:]$/, '')), m[2]] : [null, ''];
}
const DM_RE = /^\s*(?:(?:computer|vesta)[,\s]+)?(?:send (?:a )?message to|message|msg|whisper(?: to)?|tell)\s+(?:captain\s+)?(?!(?:all|everyone|every one|me|us|them|him|her|about|all ships)\b)(.+)$/i;
function mpOrder(text) {
  if (S.offer && /^\s*(?:(?:computer|vesta)[,\s]+)?(accept|yes|agreed?|join them)\b/i.test(text)) { answerOffer(true); return true; }
  if (S.offer && /^\s*(?:(?:computer|vesta)[,\s]+)?(reject|decline|refuse|no)\b/i.test(text)) { answerOffer(false); return true; }
  let m = text.match(/^\s*(?:(?:computer|vesta)[,\s]+)?reply\s+(?:saying\s+|with\s+)?(.+)$/i);
  if (m) { if (!S.lastDM) { vesta('There is no message to reply to.'); return true; } sendDM(S.lastDM.from, m[1]); return true; }
  m = text.match(DM_RE);
  if (m) { const [to, body] = splitRecipient(m[1]); const t = (body || '').replace(/^\s*[,:]?\s*(saying|that)?\s*/i, '').trim(); if (!to || !t) return false; sendDM(to, t); return true; }
  return false;
}
function sendDM(to, text) { cmd('dm', { to, text: text.trim() }); }
function courseToMessage(dm) {
  if (!dm?.pos) return vesta('That message carried no coordinates.');
  const p = dm.pos; goCourse({ name: `${dm.from}'s position`, x: p.x, y: p.y, z: p.z, stopD: 600 });
}
function goToCache() {
  const e = S.ents.get(S.you), list = S.mp?.caches || [];
  if (!e || !list.length) return vesta('No drifting credits on record.');
  const own = list.filter(c => c.owner === captain.name), pool = own.length ? own : list;
  const c = pool.map(c => ({ c, d: Math.hypot(c.x - e.rx, c.y - e.ry, c.z - e.rz) })).sort((a, b) => a.d - b.d)[0].c;
  goCourse({ name: `${c.owner}'s wreck`, x: c.x, y: c.y, z: c.z, stopD: 300 });
}
// small cards stacked in the corner of the viewscreen
function note({ color = 'var(--lilac)', head, text, acts = [], ttl = 25 }) {
  const el = document.createElement('div'); el.className = 'note'; el.style.setProperty('--c', color);
  el.innerHTML = `<div class="hd"><span>${head}</span><button title="Dismiss">✕</button></div>${text ? `<div class="txt">${esc(text)}</div>` : ''}<div class="acts"></div>`;
  el.querySelector('.hd button').onclick = () => el.remove();
  for (const [label, fn, cls = ''] of acts) { const b = document.createElement('button'); b.className = 'key small ' + cls; b.textContent = label; b.onclick = e => { e.stopPropagation(); sfx.play('click'); voice.hush(); fn(el); }; el.querySelector('.acts').appendChild(b); }
  $('#notes').appendChild(el); while ($('#notes').children.length > 4) $('#notes').firstChild.remove();
  if (ttl) setTimeout(() => el.remove(), ttl * 1000);
  return el;
}
function gotDM(m) {
  S.inbox.unshift(m); S.inbox.length = Math.min(S.inbox.length, 50); S.lastDM = m;
  if ($('#mp').classList.contains('hidden')) { S.unread++; updateBadge(); } else renderMP();
  logLine('chat', `✉ ${m.from}: ${m.text}`); sfx.play('chirp');
  const where = m.pos ? ` · SECTOR ${m.pos.sx}.${m.pos.sy}` : '';
  note({
    head: `✉ ${esc(m.from.toUpperCase())}${where}${m.offline ? ' · WHILE YOU WERE AWAY' : ''}`, text: m.text, ttl: 40, acts: [
      ...(m.pos ? [['Set course', el => { courseToMessage(m); el.remove(); }, 'amber']] : []),
      ['Reply', el => { toggleMP(true); showTab('msgs', m.from); el.remove(); }],
      ['Block', el => { cmd('block', m.from); S.inbox = S.inbox.filter(x => x.from !== m.from); el.remove(); renderMP(); }, 'coral'],
    ],
  });
  vesta(m.text.length <= 120 ? `Message from ${m.from}. ${m.text}` : `Message from ${m.from}.`, 0);
}
function gotOffer(m) {
  if (S.offer) S.offer.card?.remove();
  const card = note({ color: 'var(--green)', head: `⚑ TEAM OFFER · ${esc(m.from.toUpperCase())}`, text: `Captain ${m.from} of the ${m.ship} proposes forming a team. Teammates cannot harm each other.`, ttl: m.secs, acts: [
    ['Accept', () => answerOffer(true), 'teal'], ['Reject', () => answerOffer(false), 'coral']] });
  const bar = document.createElement('div'); bar.className = 'timer'; bar.style.width = '100%'; card.appendChild(bar);
  requestAnimationFrame(() => { bar.style.transition = `width ${m.secs}s linear`; bar.style.width = '0%'; });
  S.offer = { id: m.id, from: m.from, card };
  sfx.play('hail'); vesta(`Captain ${m.from} proposes a team. Accept or reject?`, 1);
}
function answerOffer(accept) {
  const o = S.offer; if (!o) return; S.offer = null; o.card?.remove();
  cmd('teamReply', { id: o.id, accept }); if (!accept) vesta('Offer declined.', 0);
}
function updateBadge() { const b = $('#mpBadge'); b.textContent = S.unread; b.classList.toggle('hidden', !S.unread); }
function toggleMP(force) {
  const el = $('#mp'), show = force ?? el.classList.contains('hidden');
  el.classList.toggle('hidden', !show); clearInterval(MP.timer);
  if (!show) return;
  buildMP(); cmd('mp'); MP.timer = setInterval(() => cmd('mp'), 5000); // keep the lists fresh while the menu is open
  if (MP.tab === 'msgs') { S.unread = 0; updateBadge(); }
  renderMP();
}
function showTab(tab, to) {
  MP.tab = tab; for (const b of $('#mp').querySelectorAll('[data-tab]')) b.classList.toggle('on', b.dataset.tab === tab);
  for (const sec of $('#mp').querySelectorAll('.mpsec')) sec.classList.toggle('hidden', sec.id !== 'mp-' + tab);
  if (tab === 'msgs') { S.unread = 0; updateBadge(); if (to != null) { $('#dmTo').value = to; $('#dmText').focus(); } }
}
function buildMP() {
  if (MP.built) return; MP.built = true;
  const el = $('#mp');
  el.innerHTML = `<div class="comm-head"><span>WAYFARERS</span><button class="key small" data-act="close">Close</button></div>
    <div class="tabs"><button class="key small lilac" data-tab="leaders">Leaderboards</button><button class="key small lilac" data-tab="people">Wayfarers</button><button class="key small lilac" data-tab="msgs">Messages</button><button class="key small lilac" data-tab="team">Team</button></div>
    <div class="mpsec" id="mp-leaders"></div><div class="mpsec" id="mp-people"></div>
    <div class="mpsec" id="mp-msgs"><h4>Send a message</h4><div class="compose"><input id="dmTo" list="dmNames" placeholder="Captain"><input id="dmText" maxlength="300" placeholder="Message (your coordinates are attached)"><button class="key small amber" data-act="send">Send</button></div><datalist id="dmNames"></datalist><div id="mpInbox"></div></div>
    <div class="mpsec" id="mp-team"></div>`;
  el.addEventListener('click', e => {
    const b = e.target.closest('[data-act],[data-tab]'); if (!b) return; e.stopPropagation(); sfx.play('click'); voice.hush();
    if (b.dataset.tab) return showTab(b.dataset.tab);
    const n = b.dataset.name, act = b.dataset.act;
    if (act === 'close') toggleMP(false);
    else if (act === 'send') { const to = resolveCaptain($('#dmTo').value), t = $('#dmText').value.trim(); if (to && t) { sendDM(to, t); $('#dmText').value = ''; } }
    else if (act === 'dm') showTab('msgs', n);
    else if (act === 'team') cmd('teamOffer', n);
    else if (act === 'block' || act === 'unblock') { cmd(act, n); if (act === 'block') S.inbox = S.inbox.filter(x => x.from !== n); setTimeout(() => cmd('mp'), 150); }
    else if (act === 'go') { const a = S.mp?.active.find(x => x.name === n); if (a?.pos) goCourse({ name: `${n}'s ${a.ship}`, x: a.pos.x, y: a.pos.y, z: a.pos.z, stopD: 800 }); }
    else if (act === 'msgcourse') courseToMessage(S.inbox[+b.dataset.i]);
    else if (act === 'cache') { const c = S.mp?.caches.find(x => x.id === +b.dataset.id); if (c) goCourse({ name: `${c.owner}'s wreck`, x: c.x, y: c.y, z: c.z, stopD: 300 }); }
    else if (act === 'leave') cmd('teamLeave');
    else if (act === 'disband') cmd('teamDisband');
  });
  $('#dmText').addEventListener('keydown', e => { if (e.key === 'Enter') el.querySelector('[data-act="send"]').click(); e.stopPropagation(); });
  $('#dmTo').addEventListener('keydown', e => e.stopPropagation());
  showTab(MP.tab);
}
function renderMP() {
  if (!MP.built || $('#mp').classList.contains('hidden')) return;
  const d = S.mp, me = captain?.name, btn = (act, label, n, cls = '') => `<button class="key small ${cls}" data-act="${act}" data-name="${esc(n)}">${label}</button>`;
  const blocked = new Set((d?.blocked || S.profile?.blocked || []).map(x => x.toLowerCase())), isB = n => blocked.has(n.toLowerCase());
  // leaderboards
  const board = (title, key, color, fmt) => `<div class="board" style="--c:${color}"><h4 style="color:${color};margin-top:0">${title}</h4>${d?.boards[key].length ? `<ol>${d.boards[key].map(x => `<li class="${x.name === me ? 'me' : ''}">${esc(x.name)}${x.online ? '<span class="on">●</span>' : ''}<b>${fmt(x.v)}</b></li>`).join('')}</ol>` : '<div class="empty">No entries yet.</div>'}</div>`;
  setHTML('#mp-leaders', `<div class="boards">${board('Most credits', 'credits', 'var(--amber)', v => v.toLocaleString())}${board('Most kills', 'kills', 'var(--coral)', v => v)}${board('Longest survival', 'best', 'var(--teal)', fmtDur)}</div><p class="sub">Survival counts time aboard without losing the ship. ● means online now.</p>`);
  // captains
  const act = (d?.active || []).map(x => `<div class="prow"><div class="who"><b>${esc(x.name)}</b>${x.you ? ' <span class="sub">(you)</span>' : ''}${x.mate ? '<span class="tagm">◆ TEAM</span>' : ''}<div class="sub">${esc(x.ship)} · ${x.alive ? x.pos ? `sector ${x.pos.sx}.${x.pos.sy}` : '' : 'awaiting a new hull'}${isB(x.name) ? ' · blocked' : ''}</div></div>
    <div class="acts">${x.you ? '' : btn('dm', '✉ Message', x.name) + (x.mate ? '' : btn('team', '⚑ Team up', x.name, 'teal')) + (x.pos ? btn('go', 'Go', x.name, 'amber') : '') + (isB(x.name) ? btn('unblock', 'Unblock', x.name) : btn('block', 'Block', x.name, 'coral'))}</div></div>`).join('');
  const rec = (d?.recent || []).map(x => `<div class="prow"><div class="who"><b>${esc(x.name)}</b><div class="sub">${esc(x.ship)} · last seen ${fmtDur(x.ago)} ago${isB(x.name) ? ' · blocked' : ''}</div></div><div class="acts">${btn('dm', '✉ Message', x.name)}${isB(x.name) ? btn('unblock', 'Unblock', x.name) : btn('block', 'Block', x.name, 'coral')}</div></div>`).join('');
  setHTML('#mp-people', `<h4>Active now</h4>${act || '<div class="empty">Just you.</div>'}<h4>Recently active</h4>${rec || '<div class="empty">No one else in the last week.</div>'}`);
  // messages
  setHTML('#dmNames', knownCaptains().map(n => `<option value="${esc(n)}">`).join(''));
  const inbox = S.inbox.map((m, i) => `<div class="msg"><div class="sub"><b style="color:var(--lilac)">${esc(m.from)}</b> · ${fmtDur((Date.now() - m.ts) / 1000)} ago${m.pos ? ` · sector ${m.pos.sx}.${m.pos.sy}` : ''}</div><div class="txt">${esc(m.text)}</div>
    <div class="acts" style="display:flex;gap:4px">${m.pos ? `<button class="key small amber" data-act="msgcourse" data-i="${i}">Set course</button>` : ''}${btn('dm', 'Reply', m.from)}${isB(m.from) ? '' : btn('block', 'Block sender', m.from, 'coral')}</div></div>`).join('');
  const bl = [...(d?.blocked || S.profile?.blocked || [])].map(n => `<div class="prow"><div class="who">${esc(n)}</div><div class="acts">${btn('unblock', 'Unblock', n)}</div></div>`).join('');
  setHTML('#mpInbox', `<h4>Inbox</h4>${inbox || '<div class="empty">No messages yet.</div>'}<h4>Blocked captains</h4>${bl || '<div class="empty">Nobody is blocked.</div>'}`);
  // team & wreck credits
  const team = d ? d.team : S.team, leader = d ? d.leader : S.teamLeader, online = new Set((d ? d.online : S.teamOnline).map(n => n.toLowerCase()));
  const caches = (d?.caches || []).map(c => `<div class="prow"><div class="who"><b style="color:var(--amber)">₵ ${c.credits.toLocaleString()}</b> · ${esc(c.owner)}'s wreck<div class="sub">sector ${c.sx}.${c.sy} · ${fmtDur(c.life)} left</div></div><div class="acts"><button class="key small amber" data-act="cache" data-id="${c.id}">Set course</button></div></div>`).join('');
  setHTML('#mp-team', `<h4>Your team</h4>${team.length ? team.map(n => `<div class="prow"><div class="who"><b>${esc(n)}</b>${n === leader ? ' <span class="tagm">★ LEADER</span>' : ''}${n === me ? ' <span class="sub">(you)</span>' : ''}<div class="sub">${online.has(n.toLowerCase()) ? '<span style="color:var(--green)">● online</span>' : 'offline'}</div></div><div class="acts">${n === me ? '' : btn('dm', '✉ Message', n)}</div></div>`).join('')
      + `<div class="row"><button class="key small coral" data-act="leave">Leave team</button>${leader === me ? '<button class="key small coral" data-act="disband">Disband team</button>' : ''}</div><p class="sub">The team lasts until the leader disbands it or members leave. It stays together while captains are offline.</p>` : '<div class="empty">Not on a team. Use ⚑ Team up on the Wayfarers tab. Teammates cannot damage each other; everyone else can.</div>'}
    <h4>Drifting credits</h4>${caches || '<div class="empty">No wrecks are carrying credits right now.</div>'}<p class="sub">When a ship is destroyed, every credit aboard drifts at the wreck for 10 minutes. Any captain who flies within 800 can claim it. Keep your credits safe by staying docked at, or close to, a starbase: nothing can attack you there.</p>`);
}

// ============================================================ help & settings
function toggleHelp(force) {
  const el = $('#help'), show = force ?? el.classList.contains('hidden');
  el.classList.toggle('hidden', !show);
  if (!show) return;
  el.innerHTML = `<div class="comm-head"><span>CAPTAIN'S ORDERS</span><button class="key small" onclick="this.closest('.overlay').classList.add('hidden')">Close</button></div>
  <p class="sub">Hold <b>V</b> and speak, or turn on Open Mic, or type. "Computer" is optional. Chain orders with "and". Any new order interrupts whoever is talking.</p>
  <div class="cols">
  <h3>NAVIGATE</h3><code>nearest starbase</code> <code>closest planet</code> <code>take me to the nearest settled world</code> <code>next star system</code> <code>nearest Sarn port</code> <code>take us to Tessary four</code> <code>sector 104 88</code> <code>go home</code> <code>set course for our contract</code> <code>warp 6</code> <code>full speed</code> <code>speed up</code> <code>slow down</code> <code>all stop</code> <code>heading 270</code> <code>turn left 45</code> <code>come about</code> <code>orbit</code> <code>dock</code> <code>undock</code> <code>follow the target</code>
  <h3>FIGHT</h3><code>attack</code> <code>intercept the Reaver</code> <code>fire at will</code> <code>hold fire</code> <code>fire phasers</code> <code>launch all torpedoes</code> <code>target nearest hostile</code> <code>target next</code> <code>raise shields</code> <code>red alert</code> <code>evasive maneuvers</code> <code>retreat</code> <code>divert power to shields</code> <code>all power to weapons</code> <code>power to engines</code> <code>balance power</code> <code>escorts attack</code> <code>auto defense off</code>
  <h3>TALK</h3><code>hail the starbase</code> <code>hail the planet</code> <code>hail the target</code> then <code>request docking</code> <code>any work?</code> <code>the second one</code> <code>news</code> <code>tell me about your people</code> <code>goodbye</code> · <code>broadcast message hello captains</code>
  <h3>OPERATIONS</h3><code>status report</code> <code>where are we</code> <code>scan</code> <code>market</code> <code>buy torpedoes</code> <code>buy shield upgrade</code> <code>buy an escort</code> <code>purchase an apartment</code> <code>buy an orbital dock</code> <code>register residence here</code> <code>galaxy map</code> <code>tell me about the Khoss</code>
  <h3>WAYFARERS</h3><code>wayfarers</code> <code>leaderboard</code> <code>message Bob meet me at Peterson</code> <code>reply on my way</code> <code>set course for the message</code> <code>block the sender</code> <code>offer team to Bob</code> <code>accept</code> / <code>reject</code> <code>leave team</code> <code>disband team</code> <code>recover credits</code>
  <h3>KEYBOARD</h3>P wayfarers · W/S throttle · A/D or ←/→ turn · ↑/↓ (or Q/Z) climb and dive · L level off · 1–9 warp · 0 stop · Space phasers · T torpedo · Shift+T all · F fire at will · Tab target · R shields · H hail · O orbit · K dock · E engage · M map · C camera · V hold to talk · Enter type · Esc close
  <h3>SHIP SYSTEMS</h3><b>Auto-defense</b> raises shields, goes to red alert and locks your attacker the moment you're targeted, then stands down when it's over. <b>Fire at will</b> keeps phasers firing at hostile targets in range. <b>Power</b> trades between shields, weapons and engines. Out of combat, damage control slowly repairs the hull. Wrecks drop <b>salvage pods</b>; fly close to tractor them in.
  </div>`;
}
function toggleSettings() {
  const el = $('#settings'), show = el.classList.contains('hidden'); el.classList.toggle('hidden', !show); if (!show) return;
  el.innerHTML = `<div class="comm-head"><span>SETTINGS</span><button class="key small" onclick="this.closest('.overlay').classList.add('hidden')">Close</button></div>
  <div class="row"><button class="key small" id="sTts">Voice output: ${voice.ttsOn ? 'ON' : 'OFF'}</button><button class="key small" id="sGfx">Graphics: ${R.post ? 'High (bloom)' : 'Low'}</button><button class="key small" id="sMode">Voice input: ${voice.mode === 'ptt' ? 'Push-to-talk' : 'Open mic'}</button></div>
  <div class="row">Sound volume <input type="range" id="sVol" min="0" max="1" step="0.05" value="${sfx.vol}"></div>
  <div class="row">Camera: ${['chase', 'cinematic', 'tactical', 'rear', 'target'].map(v => `<button class="key small" data-v="${v}">${v}</button>`).join('')}</div>
  <p class="sub">Voice recognition uses your browser's speech service (Chrome or Edge), which needs the page opened from localhost for microphone access.</p>`;
  $('#sTts').onclick = () => { voice.ttsOn = !voice.ttsOn; if (!voice.ttsOn) voice.hush(); toggleSettings(); toggleSettings(); };
  $('#sGfx').onclick = () => { R.post = !R.post; try { localStorage.setItem('mtrek.gfx', R.post ? 'high' : 'low'); } catch { } toggleSettings(); toggleSettings(); };
  $('#sMode').onclick = () => { setOpenMic(voice.mode === 'ptt'); toggleSettings(); toggleSettings(); };
  $('#sVol').oninput = e => { sfx.vol = +e.target.value; if (sfx.master) sfx.master.gain.value = sfx.vol; };
  for (const b of el.querySelectorAll('[data-v]')) b.onclick = () => { R.view = b.dataset.v; };
}
$('#btnHelp').onclick = () => toggleHelp();
$('#btnMP').onclick = () => toggleMP();
$('#btnSettings').onclick = () => toggleSettings();

// ============================================================ input
function micOn() { if (!voiceSupported) return vesta('Voice recognition needs Chrome or Edge.'); vestaTalking = npcTalking = false; sfx.play('micOn'); sfx.startMicMeter(); voice.pttDown(); }
function micOff() { if (!voice.pttHeld) return; sfx.play('micOff'); voice.pttUp(); }
function setOpenMic(on) {
  voice.mode = on ? 'open' : 'ptt'; $('#btnOpenMic').textContent = `OPEN MIC ${on ? 'ON' : 'OFF'}`; $('#btnOpenMic').classList.toggle('on', on);
  if (on) { voice.hush(); vestaTalking = npcTalking = false; sfx.play('micOn'); sfx.startMicMeter(); voice.start(); } else { sfx.play('micOff'); voice.stop(); }
}
$('#btnOpenMic').onclick = e => { e.stopPropagation(); if (!voiceSupported) return vesta('Voice recognition needs Chrome or Edge.'); setOpenMic(voice.mode !== 'open'); };
$('#btnMic').onpointerdown = e => { e.preventDefault(); micOn(); };
$('#btnMic').onpointerup = micOff;
$('#btnMic').onpointerleave = micOff;
document.addEventListener('click', e => { const b = e.target.closest('[data-cmd]'); if (b) { sfx.play('click'); handleOrder(b.dataset.cmd, 'button'); } });
for (const b of document.querySelectorAll('#power button')) b.addEventListener('click', e => { e.stopPropagation(); sfx.play('click'); voice.hush(); cmd('power', b.dataset.p); if (S.meData) S.meData.power = b.dataset.p; hud(); });
$('#cmdLine').addEventListener('keydown', e => { if (e.key === 'Enter') { const v = e.target.value.trim(); e.target.value = ''; if (v) handleOrder(v, 'typed'); e.target.blur(); } if (e.key === 'Escape') e.target.blur(); e.stopPropagation(); });
const held = {};
addEventListener('keydown', e => {
  if ($('#bridge').classList.contains('hidden') || e.target.tagName === 'INPUT') return;
  if (held[e.code]) return; held[e.code] = true;
  const m = S.meData;
  if (e.code !== 'KeyV') voice.hush();
  switch (e.code) {
    case 'KeyV': micOn(); break;
    case 'KeyW': cmd('throttle', clamp((m?.warp ? 0 : m?.throttle || 0) + 0.25, 0, 1)); sfx.play('click'); break;
    case 'KeyS': cmd('throttle', clamp((m?.throttle || 0) - 0.25, 0, 1)); sfx.play('click'); break;
    case 'KeyA': case 'ArrowLeft': cmd('turn', -1); e.preventDefault(); break;
    case 'KeyD': case 'ArrowRight': cmd('turn', 1); e.preventDefault(); break;
    case 'ArrowUp': case 'KeyQ': cmd('pitch', 1); e.preventDefault(); break;
    case 'ArrowDown': case 'KeyZ': cmd('pitch', -1); e.preventDefault(); break;
    case 'KeyL': exec({ k: 'level' }); break;
    case 'Space': exec({ k: 'phaser' }); e.preventDefault(); break;
    case 'KeyT': exec({ k: 'torp', n: e.shiftKey ? 'all' : 1 }); break;
    case 'KeyF': exec({ k: 'fireAtWill', v: !m?.fireAtWill }); break;
    case 'Tab': { const t = resolveShip('next'); if (t) { cmd('target', t.id); S.meData.target = t.id; sfx.play('lock'); } e.preventDefault(); break; }
    case 'KeyR': exec({ k: 'shields', v: !m?.shieldsUp }); break;
    case 'KeyH': if (S.comm) closeComm(); else openComm(resolveComm('')); break;
    case 'KeyO': cmd('orbit', null); break;
    case 'KeyK': cmd(m?.docked ? 'undock' : 'dock'); break;
    case 'KeyE': cmd('engage'); break;
    case 'KeyM': toggleMap(); sfx.play('click'); break;
    case 'KeyP': toggleMP(); sfx.play('click'); break;
    case 'KeyC': { const v = ['chase', 'cinematic', 'tactical', 'rear', 'target']; R.view = v[(v.indexOf(R.view) + 1) % v.length]; toast(`View: ${R.view}`); break; }
    case 'Enter': $('#cmdLine').focus(); e.preventDefault(); break;
    case 'Escape': closeComm(); for (const id of ['#market', '#help', '#settings']) $(id).classList.add('hidden'); toggleMap(false); toggleMP(false); break;
    case 'Digit0': exec({ k: 'stop' }); break;
    default: if (/^Digit[1-9]$/.test(e.code)) exec({ k: 'warp', n: +e.code.slice(5) });
  }
});
addEventListener('keyup', e => {
  held[e.code] = false;
  if ($('#bridge').classList.contains('hidden') || e.target.tagName === 'INPUT') return;
  if (['KeyA', 'KeyD', 'ArrowLeft', 'ArrowRight'].includes(e.code)) cmd('turn', 0);
  if (['ArrowUp', 'ArrowDown', 'KeyQ', 'KeyZ'].includes(e.code)) cmd('pitch', 0);
  if (e.code === 'KeyV') micOff();
});

// ============================================================ main loop
let lastT = performance.now(), frameN = 0;
function frame(now) {
  requestAnimationFrame(frame);
  try { drawFrame(now); } catch (err) { console.error('frame error', err); }
}
function drawFrame(now) {
  const dt = Math.min(0.1, (now - lastT) / 1000); lastT = now; frameN++;
  predict(dt);
  const me = S.ents.get(S.you), m = S.meData;
  R.render(dt, S.ents, me, [...S.torps.values()], m?.target, S.loot);
  labels();
  const t = now / 1000;
  radar(); vestaAvatar(t); drawMicMeter();
  if (m) {
    drawCompass(m); drawCooldowns(m);
    if (frameN % 2 === 0) { drawHelm(m); drawShieldDisplay(m); drawRings(m); drawTargetGauge(m); }
    if (frameN % 6 === 0) sfx.setEngine(m.warp ? 1 : Math.min(1, m.speed / m.impulse), m.warp, m.alert === 'red');
  }
  if (frameN % 6 === 0) drawPortrait($('#pCaptain').getContext('2d'), captain.look, t, 0);
  if (S.comm) drawPortrait($('#pComm').getContext('2d'), S.comm.look, t, npcTalking ? 0.5 + 0.5 * Math.sin(t * 22) : 0);
  if (!$('#map').classList.contains('hidden') && Math.floor(t * 4) !== map.lastT) { map.lastT = Math.floor(t * 4); drawMap(); }
}

refreshTitle();
