import {
  Galaxy, FACTIONS, TERRITORIAL, HISTORY, SECTOR, GAL, sectorOf, sectorKey, rng, pick, hash3, strHash, clamp,
  UPGRADES, MAX_UP, upgradeCost, ESCORTS, MAX_ESCORTS, PROPS, TORP_PRICE, priceFactor, makePerson,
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
  if (!ip.includes(':')) ip += ':7777';
  connect(`ws://${ip.replace(/^wss?:\/\//, '').replace(/^https?:\/\//, '')}`);
};

// ============================================================ character creation
let draft = null;
function openCreate(base) {
  draft = base ? JSON.parse(JSON.stringify(base)) : { name: '', species: 'Human', background: 'Explorer', shipName: '', look: randomLook('Human') };
  showScreen('create');
  $('#cName').value = draft.name; $('#cShip').value = draft.shipName;
  const sp = $('#cSpecies'); sp.innerHTML = '';
  for (const s of PLAYABLE) { const b = document.createElement('button'); b.className = 'key small' + (s === draft.species ? ' on' : ''); b.textContent = s; b.onclick = () => { draft.species = s; draft.look = randomLook(s); openCreateRefresh(); }; sp.appendChild(b); }
  const bg = $('#cBg'); bg.innerHTML = '';
  for (const s in BACKGROUNDS) { const b = document.createElement('button'); b.className = 'key small amber' + (s === draft.background ? ' on' : ''); b.textContent = s; b.onclick = () => { draft.background = s; openCreateRefresh(); }; bg.appendChild(b); }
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
const S = { ws: null, gal: null, you: null, profile: null, ents: new Map(), torps: new Map(), me: null, meData: null, credits: 0, comm: null, missions: null, seen: new Map(), cool: {}, region: null, lastSnap: 0, radarRange: 8000, sectorKey: null, dead: false, lastHitMe: 0, alertShown: 'green' };
let R = null;
const sfx = new Sfx();
const voice = new Voice(t => handleOrder(t, 'voice'), t => showInterim(t), on => { $('#btnMic').classList.toggle('live', on); });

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
    case 'dead': S.dead = true; $('#dead').classList.remove('hidden'); $('#deadText').textContent = `Destroyed by ${m.by}. The Admiralty is sending a replacement hull. Insurance fee: ${m.fee} credits.`; vesta('Hull breach. Core containment failing. Ejecting the command module, Captain.', 2); break;
    case 'respawn': S.dead = false; S.you = m.you; $('#dead').classList.add('hidden'); break;
    case 'chat': logLine('chat', `${m.from}: ${m.text}`); if (m.from !== captain.name) sfx.play('chirp'); break;
    case 'log': logLine('sys', m.text); break;
    case 'docked': sfx.play('chirp'); break;
  }
}

// ============================================================ bridge start
function startBridge(m) {
  S.gal = new Galaxy(m.seed); S.you = m.you; S.profile = m.profile;
  showScreen('bridge');
  R = new Renderer($('#view'), S.gal);
  setTimeout(() => R.resize(), 50);
  refreshProfile();
  drawPortrait($('#pCaptain').getContext('2d'), captain.look);
  $('#capName').textContent = captain.name; $('#capSub').textContent = `${captain.species} · ${m.profile.shipName}`;
  $('#tShip').textContent = `AWS ${m.profile.shipName}`.toUpperCase();
  requestAnimationFrame(frame);
  setInterval(hud, 120);
  if (m.isNew) {
    vesta(`Welcome aboard the ${m.profile.shipName}, Captain ${captain.name}. I am VESTA, the ship's mind. Under the Wayfarer Initiative I run the ship, and you command it. You can speak your orders or type them. Try, raise shields, or set course for the nearest starbase. Say help at any time.`);
  } else vesta(`Welcome back, Captain ${captain.name}. All systems are ready.`);
  logLine('sys', voiceSupported ? 'Voice orders are available. Hold V or click the mic button, then speak. Chrome or Edge is recommended.' : 'Voice recognition is not supported in this browser. Use Chrome or Edge for voice orders. Typed orders still work.');
}

// ============================================================ snapshot & interpolation
function snapshot(m) {
  const now = performance.now() / 1000, keep = new Set();
  for (const a of m.ents) {
    const [id, kind, faction, cls, name, x, z, h, speed, hull, shield, shUp, warp, tier, size, isPlayer, target] = a;
    keep.add(id);
    let e = S.ents.get(id);
    if (!e) { e = { id, rx: x, rz: z, rh: h, bank: 0 }; S.ents.set(id, e); }
    Object.assign(e, { kind, faction, cls, name, x, z, h, speed, hull, shield, shieldsUp: !!shUp, warp, tier, size, isPlayer: !!isPlayer, target, t0: now });
    if (id !== S.you) newContact(e);
  }
  for (const id of [...S.ents.keys()]) if (!keep.has(id)) S.ents.delete(id);
  const tk = new Set();
  for (const [id, x, z, h, f] of m.torps) { tk.add(id); let t = S.torps.get(id); if (!t) { t = { id, rx: x, rz: z }; S.torps.set(id, t); } Object.assign(t, { x, z, h, f, t0: now }); }
  for (const id of [...S.torps.keys()]) if (!tk.has(id)) S.torps.delete(id);
  S.credits = m.credits;
  if (m.me) {
    const prev = S.meData; S.meData = m.me;
    if (prev) watchMe(prev, m.me);
  }
  for (const ev of m.ev) onEvent(ev);
}
function predict(dt) {
  const now = performance.now() / 1000;
  for (const e of S.ents.values()) {
    const k = Math.min(0.35, now - e.t0), px = e.x + Math.sin(e.h) * e.speed * k, pz = e.z - Math.cos(e.h) * e.speed * k;
    const dx = px - e.rx, dz = pz - e.rz;
    if (Math.abs(dx) + Math.abs(dz) > Math.max(3000, e.speed * 0.6)) { e.rx = px; e.rz = pz; }
    else { const f = Math.min(1, dt * 14); e.rx += dx * f; e.rz += dz * f; }
    const dh = angDiff(e.rh, e.h); e.rh += dh * Math.min(1, dt * 10); e.bank += ((-dh * 3) - e.bank) * Math.min(1, dt * 4);
  }
  for (const t of S.torps.values()) { const k = Math.min(0.3, now - t.t0); t.rx = t.x + Math.sin(t.h) * 1300 * k; t.rz = t.z - Math.cos(t.h) * 1300 * k; }
}

// ============================================================ events & VESTA callouts
const isHostile = e => e && e.id !== S.you && e.kind === 'n' && (e.faction === 'corsair' || e.faction === 'hollow' || e.target === S.you || (S.profile?.rep[e.faction] || 0) < -40);
function callout(key, text, cd = 20, pri = 1) { const now = performance.now() / 1000; if ((S.cool[key] || -1e9) + cd > now) return; S.cool[key] = now; vesta(text, pri); }
function newContact(e) {
  const me = S.ents.get(S.you); if (!me) return;
  const d = Math.hypot(e.x - me.x, e.z - me.z);
  const was = S.seen.get(e.id);
  if (isHostile(e) && d < 9000 && !was) {
    S.seen.set(e.id, 1);
    callout('contact', `Hostile contact. ${FACTIONS[e.faction].short} ${e.cls}-class, bearing ${pad3(deg(Math.atan2(e.x - me.x, -(e.z - me.z))))}, range ${sayD(d)}.`, 8);
    sfx.play('beep');
  }
  if (e.kind === 'p' && !was && e.id !== S.you) { S.seen.set(e.id, 1); callout('player' + e.id, `Captain, another Wayfarer is on sensors. It is the ${e.name}.`, 60); }
}
function watchMe(p, n) {
  const hp = n.hull / n.maxHull, sp = n.shield / n.maxShield, ep = n.energy / n.maxEnergy;
  if (hp < 0.5 && p.hull / p.maxHull >= 0.5) vesta('Hull integrity is below 50 percent.', 1);
  if (hp < 0.25 && p.hull / p.maxHull >= 0.25) vesta('Warning. Hull integrity is critical. Recommend we disengage.', 2);
  if (n.shieldsUp && sp < 0.2 && p.shield / p.maxShield >= 0.2) vesta('Shields are failing.', 1);
  if (ep < 0.15 && p.energy / p.maxEnergy >= 0.15) vesta('Energy reserves are low.', 1);
  if (n.warp && !p.warp) sfx.play('warp');
  if (!n.warp && p.warp) toast('Dropping out of warp');
}
function onEvent(ev) {
  const me = S.ents.get(S.you);
  R.effect(ev, S.ents, id => S.gal.body(id));
  const d = me ? Math.hypot(ev.x - me.rx, ev.z - me.rz) : 0, vol = clamp(1 - d / 20000, 0.08, 1);
  if (ev.e === 'phaser') sfx.play('phaser', vol);
  else if (ev.e === 'torp') sfx.play('torp', vol);
  else if (ev.e === 'boom') { sfx.play('boom', vol); if (ev.id === S.meData?.target) toast('Target destroyed'); }
  else if (ev.e === 'tboom') sfx.play('hit', vol * 0.8);
  else if (ev.e === 'hit' && ev.id === S.you) {
    sfx.play(ev.s ? 'shieldhit' : 'hit');
    R.cam.position.x += (Math.random() - 0.5) * 30; R.cam.position.y += (Math.random() - 0.5) * 30;
    const now = performance.now() / 1000;
    if (now - S.lastHitMe > 25) callout('attack', S.meData?.shieldsUp ? 'We are under attack, Captain.' : 'We are taking fire, and our shields are down.', 25, 2);
    S.lastHitMe = now;
  }
}

// ============================================================ VESTA & log
let vestaTalking = false;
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
function showInterim(t) { const el = $('#interim'); if (!t) return el.classList.add('hidden'); el.textContent = '🎙 ' + t; el.classList.remove('hidden'); clearTimeout(interimT); interimT = setTimeout(() => el.classList.add('hidden'), 2500); }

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
function myPos() { const me = S.ents.get(S.you); return me ? { x: me.rx, z: me.rz } : null; }
function places(radius = 2) {
  const me = myPos(), out = []; if (!me) return out;
  const [sx, sy] = sectorOf(me.x, me.z);
  for (let i = -radius; i <= radius; i++) for (let j = -radius; j <= radius; j++) {
    const s = S.gal.sector(sx + i, sy + j); if (!s.star) continue;
    out.push({ kind: 'star', name: s.name, x: s.star.x, z: s.star.z, stopD: s.star.radius + 1800, sec: s });
    for (const p of s.planets) out.push({ kind: 'planet', name: p.name, id: p.id, x: p.x, z: p.z, stopD: p.radius + 350, body: p, sec: s });
    if (s.base) out.push({ kind: 'base', name: s.base.name, id: s.base.id, x: s.base.x, z: s.base.z, stopD: 450, body: s.base, sec: s });
  }
  for (const pr of S.profile?.props || []) { const b = S.gal.body(pr.at); if (b) out.push({ kind: pr.at[0] === 'b' ? 'base' : 'planet', name: b.name, id: pr.at, x: b.x, z: b.z, stopD: (b.radius || 0) + 400, body: b }); }
  for (const p of out) p.d = Math.hypot(p.x - me.x, p.z - me.z);
  return out;
}
const nearestOf = (list, f) => list.filter(f).sort((a, b) => a.d - b.d)[0];
function resolveDest(q) {
  q = (q || '').replace(/\b(the|a|an|to|for|of|our|at|course)\b/g, ' ').replace(/\s+/g, ' ').trim();
  const me = myPos(); if (!me) return null;
  let m;
  if ((m = q.match(/(?:sector\s*)?(\d{1,3})\s*(?:,|by|x|and)?\s+(\d{1,3})\b/))) { const sx = +m[1], sy = +m[2]; return { name: `sector ${sx}, ${sy}`, x: sx * SECTOR + SECTOR / 2 + 2500, z: sy * SECTOR + SECTOR / 2 + 2500, stopD: 300 }; }
  if (/\b(home|residence|apartment|house|estate)\b/.test(q)) { const b = S.gal.body(S.profile.respawn); if (b) return { name: b.name, x: b.x, z: b.z, stopD: (b.radius || 0) + 450, then: b.radius ? 'orbit' : 'dock', body: S.profile.respawn }; }
  if (/\b(mission|contract|objective|job|delivery|destination)\b/.test(q) && S.profile.mission) {
    const t = S.profile.mission.target; if (!t) return null;
    const b = S.gal.body(t.id); if (b) return { name: b.name, x: b.x, z: b.z, stopD: b.radius + 350, then: 'orbit', body: t.id };
    return { name: t.name, x: t.sx * SECTOR + SECTOR / 2 + 2500, z: t.sy * SECTOR + SECTOR / 2 + 2500, stopD: 300 };
  }
  const fac = TERRITORIAL.find(f => q.includes(f) || q.includes(FACTIONS[f].short.toLowerCase()));
  if (fac && /\b(space|territory|capital|homeworld|home world|border)\b/.test(q)) { const [cx, cy] = S.gal.capitals[fac], b = S.gal.sector(cx, cy).base; return { name: b ? b.name : `the ${FACTIONS[fac].name} capital`, x: b ? b.x : cx * SECTOR + 5000, z: b ? b.z : cy * SECTOR + 5000, stopD: 450, then: b ? 'dock' : null, body: b?.id }; }
  if (/\b(peterson)\b/.test(q)) { const b = S.gal.startBase(); return { name: b.name, x: b.x, z: b.z, stopD: 450, then: 'dock', body: b.id }; }
  if (/\b(starbase|base|station|port|spire|bastion)\b/.test(q) && q.split(' ').length <= 3) {
    const b = S.gal.nearestBase(me.x, me.z, 15); if (b) return { name: b.name, x: b.x, z: b.z, stopD: 450, then: 'dock', body: b.id };
  }
  const tgt = S.ents.get(S.meData?.target);
  if (/\b(target|them|it|contact)\b/.test(q) && tgt) return { name: tgt.name, x: tgt.x, z: tgt.z, follow: tgt.id, stopD: 800 };
  const pl = places(2);
  if (/\bplanet|world\b/.test(q) && q.split(' ').length <= 3) { const p = nearestOf(pl, p => p.kind === 'planet' && (!/settled|inhabited|populated/.test(q) || p.body.inhabited)); if (p) return p; }
  if (/\b(star|sun)\b/.test(q) && q.split(' ').length <= 2) { const p = nearestOf(pl, p => p.kind === 'star'); if (p) return p; }
  // fuzzy against places and ships
  let best = null, bs = 0.58;
  for (const p of pl) { const s = sim(q, p.name) - p.d / 1e7; if (s > bs) { bs = s; best = p; } }
  for (const e of S.ents.values()) { if (e.id === S.you) continue; const s = sim(q, e.name); if (s > bs) { bs = s; best = { name: e.name, x: e.x, z: e.z, follow: e.id, stopD: 800 }; } }
  return best;
}
function resolveShip(q) {
  const me = S.ents.get(S.you); if (!me) return null;
  q = (q || '').replace(/\b(the|a|an|on|onto|to|ship|vessel)\b/g, ' ').replace(/\s+/g, ' ').trim();
  const list = [...S.ents.values()].filter(e => e.id !== S.you && e.warp < 3).map(e => ({ e, d: Math.hypot(e.rx - me.rx, e.rz - me.rz) })).sort((a, b) => a.d - b.d);
  if (!list.length) return null;
  if (!q || /\b(nearest|closest)?\s*(hostile|enemy|enemies|bad guy|pirate|attacker|threat)\b/.test(q)) {
    const h = list.find(x => isHostile(x.e)); if (h || /hostile|enemy|pirate|threat|attacker/.test(q)) return h?.e || null;
  }
  if (/\bnext\b/.test(q)) { const cands = list.filter(x => x.d < 15000); const i = cands.findIndex(x => x.e.id === S.meData?.target); return (cands[(i + 1) % cands.length] || list[0]).e; }
  if (/\b(nearest|closest)\b/.test(q) || !q) return list[0].e;
  const fac = Object.keys(FACTIONS).find(f => q.includes(f) || q.includes(FACTIONS[f].short.toLowerCase()));
  let best = null, bs = 0.55;
  for (const x of list) { let s = Math.max(sim(q, x.e.name), sim(q, x.e.cls) * 0.9); if (fac && x.e.faction === fac) s += 0.5; s -= x.d / 1e6; if (s > bs) { bs = s; best = x.e; } }
  return best;
}

// ============================================================ order execution
function handleOrder(text, src) {
  if (!text || !S.gal) return;
  if (src === 'voice' && voice.speaking && voice.mode === 'open') return; // ignore our own TTS echo on open mic
  logLine('cap', text);
  if (S.comm && commReply(text)) return;
  const intents = parse(text);
  if (!intents.length) { if (src !== 'voice' || voice.mode === 'ptt' || /^(computer|vesta)/i.test(text)) vesta("I'm sorry, Captain, I did not understand that order. Say help for a list of orders."); return; }
  sfx.play('chirp');
  for (const i of intents) exec(i);
}
function exec(i) {
  const me = S.meData, e = S.ents.get(S.you);
  if (!me && !['help', 'lore', 'fun', 'say', 'map', 'view'].includes(i.k)) return vesta('Stand by, Captain. We are between hulls.');
  switch (i.k) {
    case 'shields': cmd('shields', i.v); vesta(i.v ? (me.docked ? 'We cannot raise shields while docked.' : 'Shields up.') : 'Shields lowered.'); break;
    case 'alert':
      cmd('alert', i.v); document.body.classList.toggle('redalert', i.v === 'red'); S.alertShown = i.v;
      if (i.v === 'red') { sfx.play('alert'); vesta('Red alert. Shields are up and weapons are ready.'); } else if (i.v === 'yellow') vesta('Yellow alert.'); else vesta('Standing down from alert.');
      break;
    case 'torp': case 'phaser': {
      if (!me.target || !S.ents.get(me.target)) { const t = resolveShip('nearest hostile'); if (t) { cmd('target', t.id); me.target = t.id; vesta(`Targeting ${t.name}.`, 0); } else if (i.k === 'phaser') return vesta('No target, Captain.'); }
      if (i.k === 'phaser') cmd('phaser'); else cmd('torp', i.n);
      break;
    }
    case 'target': {
      const t = resolveShip(i.q); if (!t) return vesta(/hostile|enemy/.test(i.q) ? 'No hostile contacts on sensors.' : `I could not find a contact matching ${i.q}.`);
      cmd('target', t.id); S.meData.target = t.id;
      const d = Math.hypot(t.rx - e.rx, t.rz - e.rz);
      vesta(`Target locked. ${t.name}, ${FACTIONS[t.faction].short} ${t.cls}-class, range ${sayD(d)}.`); break;
    }
    case 'attack': {
      const cur = S.ents.get(me.target), t = !i.q && cur ? cur : resolveShip(i.q || 'nearest hostile');
      if (!t) return vesta('No hostile contacts on sensors, Captain.');
      cmd('target', t.id); me.target = t.id; cmd('alert', 'red'); S.alertShown = 'red'; sfx.play('alert');
      cmd('course', { x: t.x, z: t.z, name: t.name, follow: t.id, stopD: 1400, engage: true });
      vesta(`Red alert. Intercepting ${t.name}.`); break;
    }
    case 'stop': cmd('stop'); vesta('All stop.'); break;
    case 'warp':
      if (me.docked) return vesta('We are still docked, Captain.');
      if (me.course) cmd('engage');
      cmd('warp', i.n); break;
    case 'throttle': cmd('throttle', i.v); vesta(i.v >= 1 ? 'Full impulse.' : `Impulse at ${Math.round(i.v * 100)} percent.`); break;
    case 'heading': cmd('heading', i.v); vesta(`Coming to heading ${pad3(i.v)}.`); break;
    case 'turnBy': cmd('turnBy', i.v); vesta(Math.abs(i.v) === 180 ? 'Coming about.' : `Turning ${i.v < 0 ? 'to port' : 'to starboard'} ${Math.abs(i.v)} degrees.`); break;
    case 'course': {
      const d = resolveDest(i.q);
      if (!d) return vesta(`I could not find ${i.q || 'that destination'} in our charts, Captain. Try a nearby planet or starbase, sector coordinates, or the word home.`);
      cmd('course', { x: d.x, z: d.z, name: d.name, then: d.then || (d.kind === 'planet' ? 'orbit' : d.kind === 'base' ? 'dock' : null), body: d.body?.id || d.body || d.id || null, follow: d.follow || null, stopD: d.stopD, engage: i.engage });
      const dist = Math.hypot(d.x - e.rx, d.z - e.rz), [sx, sy] = sectorOf(d.x, d.z);
      vesta(i.engage ? `Setting course for ${d.name}. Engaging.` : `Course laid in for ${d.name}${/^sector/.test(d.name) ? '' : `, sector ${sx}, ${sy}`}, distance ${sayD(dist)}. Say engage when ready.`);
      break;
    }
    case 'engage': cmd('engage'); break;
    case 'orbit': { let pid = null; if (i.q && i.q.trim()) { const d = resolveDest(i.q); if (d?.kind === 'planet') pid = d.id; } cmd('orbit', pid); break; }
    case 'dock': cmd('dock'); break;
    case 'undock': cmd('undock'); break;
    case 'hail': openComm(resolveComm(i.q)); break;
    case 'closecomm': closeComm(); break;
    case 'scan': scan(i.q); break;
    case 'status': statusReport(); break;
    case 'where': whereAreWe(); break;
    case 'map': toggleMap(); break;
    case 'escorts': if (!S.profile.escorts.length) return vesta('We have no escorts, Captain. They can be commissioned at any starbase.'); cmd('escorts', i.v); vesta({ attack: 'Escorts are engaging your target.', hold: 'Escorts are holding position.', follow: 'Escorts are forming up on us.' }[i.v]); break;
    case 'buy': { const item = matchItem(i.q); if (!item) return vesta(`I am not sure what ${i.q} is, Captain. Try torpedoes, repairs, a shield upgrade, an escort, an apartment, a planetary estate, or an orbital dock.`); cmd('buy', item); break; }
    case 'market': openMarket(); break;
    case 'missions': requestMissions(); break;
    case 'accept': if (!S.missions?.list?.length) return vesta('No contract offers are open. Ask a starbase or a settled world for work first.'); { const m = S.missions.list[clamp(i.n, 1, S.missions.list.length) - 1]; cmd('accept', { at: S.missions.at, id: m.id }); } break;
    case 'abandon': cmd('abandon'); break;
    case 'residency': cmd('respawnHere'); break;
    case 'lore': lore(i.q); break;
    case 'help': toggleHelp(true); vesta('Showing the orders reference. You can combine orders, for example, red alert and target the nearest hostile.'); break;
    case 'view': { const v = { top: 'tactical', overhead: 'tactical', tactical: 'tactical', forward: 'chase', chase: 'chase', behind: 'chase', rear: 'rear', cinematic: 'cinematic', free: 'chase', target: 'target' }[i.v] || 'chase'; R.view = v; toast(`View: ${v}`); break; }
    case 'say': if (i.text) { cmd('chat', i.text); } break;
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
  const mv = m.docked ? `We are docked at ${S.gal.body(m.docked)?.name}.` : m.orbit ? `We are in orbit of ${S.gal.body(m.orbit)?.name}.` : m.warp ? `We are at warp ${m.warp}${m.ap ? `, en route to ${m.ap.name}` : ''}.` : m.speed > 5 ? `We are at ${Math.round(m.throttle * 100)} percent impulse${m.ap ? `, en route to ${m.ap.name}` : ''}.` : 'We are holding position.';
  vesta(`Hull at ${pc(m.hull, m.maxHull)} percent. Shields at ${pc(m.shield, m.maxShield)} percent, ${m.shieldsUp ? 'raised' : 'lowered'}. Energy at ${pc(m.energy, m.maxEnergy)} percent. ${m.torps} torpedoes in the magazine. ${mv} ${pr.escorts.length ? `${pr.escorts.length} escorts in formation.` : ''} We have ${Math.floor(S.credits)} credits.`);
}
function whereAreWe() {
  const e = S.ents.get(S.you), [sx, sy] = sectorOf(e.rx, e.rz), s = S.gal.sector(sx, sy);
  vesta(`We are in sector ${sx}, ${sy}${s.star ? `, the ${s.name} system, which has a ${s.star.type}` : ', in empty space'}. This is ${s.region}.${s.base ? ` ${s.base.name} is in this system.` : ''}`);
}
function scan(q) {
  const e = S.ents.get(S.you);
  let t = q && q.trim() ? resolveShip(q) : S.ents.get(S.meData.target);
  if (!t && q) { const d = resolveDest(q); if (d?.body) return scanBody(d.body, d); }
  if (!t) { const p = nearestOf(places(1), p => p.kind !== 'star'); if (p) return scanBody(p.body, p); return vesta('Sensors show nothing of interest nearby.'); }
  const d = Math.hypot(t.rx - e.rx, t.rz - e.rz), b = pad3(deg(Math.atan2(t.rx - e.rx, -(t.rz - e.rz))));
  const f = FACTIONS[t.faction];
  vesta(`${t.name}. ${f.name} ${t.cls}-class${t.kind === 'e' ? ' escort' : ''}, tier ${t.tier}. Hull ${Math.round(t.hull * 100)} percent. Shields ${Math.round(t.shield * 100)} percent and ${t.shieldsUp ? 'raised' : 'down'}. Bearing ${b}, range ${sayD(d)}. ${isHostile(t) ? 'Assessment: hostile.' : t.kind === 'p' ? 'That ship is commanded by another Wayfarer captain.' : 'Assessment: not hostile.'}`);
}
function scanBody(b, p) {
  if (b.officer) return vesta(`${b.name}. A ${FACTIONS[b.faction].name} starbase under ${b.officer.title} ${b.officer.name}. It offers docking, repairs, upgrades and escort commissions. Range ${sayD(p.d)}.`);
  vesta(`${b.name}. A ${b.type} world${b.rings ? ' with rings' : ''}. ${b.inhabited ? `Population ${b.pop} billion, governed by the ${FACTIONS[b.faction].name} through ${b.authority.title} ${b.authority.name}.` : 'No settlements detected.'}${b.ruins ? ' Sensors are picking up Vael ruins on the surface.' : ''} Range ${sayD(p.d)}.`);
}
function lore(q) {
  q = (q || '').toLowerCase();
  if (/peterson|mtrek|chuck/.test(q)) return vesta('Peterson Station is named for Chuck L. Peterson. Long before the Initiative, his MTREK showed that a few captains at a keyboard could fill a galaxy with stories. Every Wayfarer ship carries his name in its founding charter.');
  if (/you|vesta|yourself|ship.?s mind/.test(q)) return vesta('I am VESTA, a Wayfarer-class integrated mind. I handle the thousand small jobs a crew used to do. The one thing the Admiralty would not let me do was command. That part is yours.');
  if (/histor|war|silence|treaty|galaxy|past/.test(q)) return vesta(HISTORY.join(' '));
  const f = Object.keys(FACTIONS).find(k => q.includes(k) || q.includes(FACTIONS[k].short.toLowerCase()) || FACTIONS[k].name.toLowerCase().split(' ').some(w => w.length > 4 && q.includes(w)));
  if (f) return vesta(FACTIONS[f].lore);
  const sp = Object.keys(SPECIES).find(s => q.includes(s.toLowerCase()));
  if (sp) return vesta(SPECIES[sp].desc);
  if (/wayfarer|initiative|admiralty|mission/.test(q)) return vesta(FACTIONS.accord.lore);
  vesta('My archives have nothing on that, Captain. Ask about the Accord, the Khoss, the Ilithi, the Sarn, the Vael, the Corsairs, the Hollow, or our history.');
}

// ============================================================ comms
function resolveComm(q) {
  q = (q || '').replace(/\b(the|a|an|to|with|on)\b/g, ' ').trim();
  const e = S.ents.get(S.you); if (!e) return null;
  const pl = places(1);
  if (/\b(starbase|base|station|port|spire|bastion|beacon)\b/.test(q)) { const b = nearestOf(pl, p => p.kind === 'base'); if (b) return { type: 'base', body: b.body, d: b.d }; }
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
  diplomatic: ['This is {title} {name} of {place}. Good to see a Wayfarer out here, Captain {cap}. How can we help?', '{place} here, {title} {name} speaking. Welcome, Captain {cap}. What do you need?'],
  proud: ['{title} {name} of the Hegemony speaks. State your business, softskin, and be brief.', 'You hail {place}. I am {title} {name}. Speak, and speak like a warrior.'],
  serene: ['We are {name}. The Lattice hears you, small captain. Speak, and we will resonate.', 'The {place} choir greets you. This voice is {name}. What harmony do you bring?'],
  mercantile: ['Ah, Captain {cap}! {title} {name} of {place}. Everything has a price, and today my prices are almost fair!', '{place}, {title} {name} here. Buying, selling, or just admiring my fur, Captain?'],
  cryptic: ['...you are early. We are {name}. We remember a captain before you. Ask.', 'The beacon is listening. {name} answers. Your ship\'s mind is young.'],
};
const NEWS = [
  'Corsair raiders were seen near {star}. Keep your shields charged if you pass through.',
  'Sarn prices in the {star} system are up again. Someone is hoarding reactor coils.',
  'A Khoss war-band was spotted drilling near sector {sx}, {sy}. They say it is only an exercise.',
  'An Ilithi Lattice sang for three days straight near {star}. Nobody knows why.',
  'The Hollow took another survey drone near the rim. Whatever they are, they are getting closer.',
  'There are rumors of a Vael signal in sector {sx}, {sy}. Treasure hunters are already on their way.',
  'The Admiralty says the Wayfarer Initiative is a success. The old crews on the docks are less sure.',
  'A freighter out of {star} reported a derelict drifting with its lights still on.',
];
function openComm(t) {
  if (!t) return vesta('There is no one in range to hail, Captain.');
  sfx.play('hail');
  const cap = captain.name.split(' ').slice(-1)[0];
  let c;
  if (t.type === 'ship') {
    const e = t.ent, per = makePerson(strHash(e.name), e.faction === 'hollow' ? 'hollow' : e.faction);
    c = { type: 'ship', id: e.id, faction: e.faction, person: per, place: e.name, look: npcLook(per) };
    if (e.kind === 'p') { c.say = `Channel open to the ${e.name}. Anything you type or say starting with "tell them" goes to all captains on subspace.`; c.look = { species: 'Human', skin: '#c9a080', hair: '#222', eye: '#333', style: 2, face: 1, jaw: 0.5, brow: 0.5, mark: -1, uniform: '#2b5d8a' }; c.person = { name: e.name, title: 'Wayfarer', faction: 'accord' }; }
    else if (e.faction === 'hollow') c.say = '[The channel fills with a grinding harmonic. VESTA is purging the comm buffer.]';
    else if (e.faction === 'corsair') c.say = pick(Math.random, [`This is Captain ${per.name} of the ${e.name}. Drop your shields and send over your credits, Wayfarer, or we will cut them out of your hull.`, `Ha! An AI ship with one soft pilot. ${per.name} here. Pay tribute or become scrap.`]);
    else if (isHostile(e)) c.say = `${per.name} of the ${e.name}. You have made an enemy today, Wayfarer.`;
    else c.say = pick(Math.random, [`${per.name} of the ${e.name}. We are just passing through, Captain.`, `This is the ${e.name}. Fair skies, Wayfarer.`, `The ${e.name} acknowledges. Please keep your weapons pointed elsewhere.`]);
    c.opts = [];
    if (e.faction === 'corsair') c.opts.push(['Pay tribute', 'pay']);
    c.opts.push(['Scan them', 'scan'], ['End transmission', 'bye']);
  } else {
    const b = t.body, isBase = t.type === 'base', per = isBase ? b.officer : b.authority;
    const f = FACTIONS[b.faction], rep = S.profile.rep[b.faction] || 0;
    c = { type: t.type, id: b.id, faction: b.faction, person: per, place: b.name, look: npcLook(per), body: b };
    c.say = rep < -40 ? `${per.title} ${per.name} here. Your ship is not welcome at ${b.name}, Captain. Leave our space.` : pick(rng(per.seed + Date.now() / 60000 | 0), GREET[f.temper]).replace(/\{title\}/g, per.title).replace(/\{name\}/g, per.name).replace(/\{place\}/g, b.name).replace(/\{cap\}/g, cap);
    c.opts = [[isBase ? 'Request docking' : 'Request orbit', 'dock'], ['Market', 'market'], ['Any work?', 'work'], ['News', 'news'], ['Your people', 'people'], ['End transmission', 'bye']];
  }
  S.comm = c;
  $('#comm').classList.remove('hidden');
  $('#commTitle').textContent = `CHANNEL OPEN: ${c.place.toUpperCase()}`;
  $('#commWho').textContent = c.person ? `${c.person.title || ''} ${c.person.name}`.trim() : c.place;
  $('#commSub').textContent = `${FACTIONS[c.faction]?.name || ''}${c.person?.species ? ' · ' + c.person.species : ''}`;
  renderOpts();
  setTimeout(() => npcSay(c.say), 500);
  if (c.faction === 'hollow') setTimeout(() => { if (S.comm === c) closeComm(); }, 4500);
}
function renderOpts() {
  const o = $('#commOpts'); o.innerHTML = '';
  for (const [label, key] of S.comm.opts) { const b = document.createElement('button'); b.className = 'key small lilac'; b.textContent = label; b.onclick = () => commAction(key); o.appendChild(b); }
}
let npcTalking = false;
function npcSay(text) {
  const c = S.comm; if (!c) return;
  $('#commSay').textContent = text; logLine('npc', `${c.person?.name || c.place}: ${text}`);
  voice.speak(text, { faction: c.faction, seed: c.person?.seed || 1 }, () => npcTalking = true, () => npcTalking = false, 2);
}
function closeComm() { if (!S.comm) return; S.comm = null; $('#comm').classList.add('hidden'); npcTalking = false; sfx.play('chirp'); }
function commReply(text) {
  const n = normalize(text);
  const map = [[/\b(goodbye|bye|end transmission|close channel|cut)\b/, 'bye'], [/\b(pay|tribute|surrender)\b/, 'pay'], [/\b(work|job|missions?|contracts?|bount)/, 'work'], [/\b(news|rumou?rs?|what s happening|gossip)\b/, 'news'],
    [/\b(your people|who are you|tell me about (you|your))\b/, 'people'], [/\b(market|trade|shop|sell|what do you have)\b/, 'market'], [/\b(dock|docking|orbit|permission to (dock|land))\b/, 'dock']];
  if (/\baccept|take (the )?(first|second|third|contract|job|mission)/.test(n)) return false; // let the main parser handle it
  if (/\b(tell them|tell him|tell her)\b/.test(n)) { cmd('chat', text.replace(/.*tell (them|him|her)\s*/i, '')); return true; }
  for (const [re, k] of map) if (re.test(n) && S.comm.opts.some(o => o[1] === k)) { commAction(k); return true; }
  return false;
}
function commAction(k) {
  const c = S.comm; if (!c) return;
  const r = rng(Date.now() >>> 0);
  if (k === 'bye') { const bye = { khoss: 'Go, then.', ilithi: 'The resonance fades. Farewell.', sarn: 'Come back with more credits!', vael: '...' }[c.faction] || 'Safe travels, Captain.'; npcSay(bye); setTimeout(closeComm, 1400); }
  else if (k === 'scan') { const e = S.ents.get(c.id); if (e) { cmd('target', e.id); S.meData.target = e.id; } closeComm(); scan(); }
  else if (k === 'pay') { npcSay('Heh. Smart. We will be watching you, Wayfarer.'); vesta('Transferring tribute is against Admiralty policy, Captain. I have sent them a very small amount and a very long invoice. Expect them to be angry.'); setTimeout(closeComm, 2500); }
  else if (k === 'dock') {
    if (c.type === 'base') { npcSay('Docking request granted. Follow the beacon in.'); cmd('dock'); }
    else { npcSay('You are cleared for standard orbit.'); cmd('orbit', c.id); }
  }
  else if (k === 'market') { npcSay(c.type === 'base' ? 'Dock with us and our quartermaster will see you.' : 'Enter orbit and our brokers will send their catalogue.'); openMarket(c.body); }
  else if (k === 'work') { npcSay(pick(r, ['Work? We always have work.', 'I have contracts for someone with a fast ship.', 'Here is what is on the board today.'])); cmd('missions', c.id); }
  else if (k === 'news') {
    const e = S.ents.get(S.you), [sx, sy] = sectorOf(e.rx, e.rz), s2 = S.gal.sector(sx + Math.floor(r() * 10 - 5), sy + Math.floor(r() * 10 - 5));
    npcSay(pick(r, NEWS).replace('{star}', s2.name || 'the frontier').replace('{sx}', s2.sx).replace('{sy}', s2.sy));
  }
  else if (k === 'people') npcSay(FACTIONS[c.faction].lore);
}
function showMissions(m) {
  if (!m.list.length) return vesta('They have no contracts for us right now.');
  m.list.forEach((x, i) => logLine('npc', `Contract ${i + 1}: ${x.text} (${x.reward} cr)`));
  const text = m.list.map((x, i) => `Contract ${i + 1}: ${x.text} Pays ${x.reward} credits.`).join(' ');
  if (S.comm) {
    $('#commSay').innerHTML = m.list.map((x, i) => `<div><b>${i + 1}.</b> ${esc(x.text)} <span style="color:var(--amber)">${x.reward} cr</span></div>`).join('');
    S.comm.opts = [...m.list.map((x, i) => [`Accept ${i + 1}`, 'acc' + i]), ['End transmission', 'bye']];
    renderOpts();
    for (const [i, b] of [...$('#commOpts').children].entries()) if (i < m.list.length) b.onclick = () => { cmd('accept', { at: m.at, id: m.list[i].id }); };
    voice.speak(text + ' Say accept contract and a number.', { faction: S.comm.faction, seed: S.comm.person?.seed || 1 }, () => npcTalking = true, () => npcTalking = false, 2);
  } else vesta(text + ' Say accept contract and a number.');
}
function requestMissions() {
  if (S.comm && S.comm.type !== 'ship') return commAction('work');
  const c = resolveComm('station') || resolveComm('planet');
  if (!c || c.type === 'ship') return vesta('There is no one nearby offering contracts.');
  openComm(c); setTimeout(() => commAction('work'), 1800);
}

// ============================================================ market
function openMarket(bodyHint) {
  const m = S.meData; if (!m) return;
  const at = m.docked || m.orbit;
  const body = at ? S.gal.body(at) : bodyHint;
  const el = $('#marketList'); el.innerHTML = '';
  if (!body) return vesta('We need to dock at a starbase, or orbit a settled world, to trade.');
  const isBase = (at || body.id)[0] === 'b';
  if (!isBase && !body.inhabited) return vesta('There is no market on this world.');
  $('#market').classList.remove('hidden');
  $('#marketTitle').textContent = `MARKET: ${body.name.toUpperCase()}${at ? '' : ' (dock or orbit to buy)'}`;
  const pf = priceFactor(body.id, S.profile.rep[body.faction] || 0), pr = S.profile;
  const row = (name, desc, price, item, disabled) => {
    const d = document.createElement('div'); d.className = 'mrow';
    d.innerHTML = `<div><b>${esc(name)}</b><div class="sub">${esc(desc)}</div></div><div class="price">${price == null ? '' : Math.round(price) + ' cr'}</div>`;
    const b = document.createElement('button'); b.className = 'key small amber'; b.textContent = disabled || 'Buy'; b.disabled = !!disabled || !at; if (b.disabled) b.style.opacity = 0.5;
    b.onclick = () => cmd('buy', item); d.appendChild(b); el.appendChild(d);
  };
  const head = t => { const h = document.createElement('div'); h.className = 'mhead'; h.textContent = t; el.appendChild(h); };
  head('SUPPLIES');
  row('Torpedo restock', `${m.maxTorps - m.torps} needed at ${Math.round(TORP_PRICE * pf)} each`, (m.maxTorps - m.torps) * TORP_PRICE * pf, 'torps', m.torps >= m.maxTorps ? 'Full' : '');
  row('Hull repair', isBase ? 'Free while docked. Crews work automatically.' : 'Planetary shipwrights', (m.maxHull - m.hull) * 3 * pf, 'repair', m.hull >= m.maxHull - 1 ? 'Intact' : '');
  if (isBase) {
    head('SHIP UPGRADES');
    for (const k in UPGRADES) { const l = pr.upgrades[k] || 0; row(`${UPGRADES[k].name} (level ${l} → ${l + 1})`, UPGRADES[k].desc, l >= MAX_UP ? null : upgradeCost(l) * pf, 'up_' + k, l >= MAX_UP ? 'Max' : ''); }
    head(`ESCORT VESSELS (${pr.escorts.length}/${MAX_ESCORTS})`);
    for (const k in ESCORTS) row(ESCORTS[k].name, `AI-piloted and follows your ship. Tier ${ESCORTS[k].tier}.`, ESCORTS[k].cost * pf, 'escort_' + k, pr.escorts.length >= MAX_ESCORTS ? 'Full' : '');
  }
  head('PROPERTY');
  for (const k in PROPS) {
    const P = PROPS[k]; if ((P.where === 'base') !== isBase) continue;
    const owned = pr.props.some(x => x.type === k && x.at === body.id);
    row(P.name, `Earns ${P.income} credits per minute.${k === 'odock' ? ' Lets you dock, repair and rearm at this world.' : ' You can register it as your residence and respawn point.'}`, P.cost * pf, k, owned ? 'Owned' : '');
  }
  if (pr.props.some(x => x.at === body.id) && pr.respawn !== body.id) { const d = document.createElement('div'); d.className = 'row'; const b = document.createElement('button'); b.className = 'key small teal'; b.textContent = 'Register residence here (respawn point)'; b.onclick = () => cmd('respawnHere'); d.appendChild(b); el.appendChild(d); }
}
$('#marketClose').onclick = () => $('#market').classList.add('hidden');
$('#commClose').onclick = () => closeComm();

// ============================================================ profile panel
function refreshProfile() {
  const pr = S.profile; if (!pr) return;
  const m = pr.mission;
  $('#missionText').innerHTML = m ? `${esc(m.text)}${m.kind === 'bounty' ? ` (${m.got}/${m.n})` : ''}<br><span style="color:var(--amber)">${m.reward} cr</span> · from ${esc(m.from || '')}` : 'None. Hail a starbase or a settled world to ask for work.';
  $('#vEsc').textContent = pr.escorts.length;
}

// ============================================================ HUD
function hud() {
  const m = S.meData, e = S.ents.get(S.you); if (!m || !e) return;
  const [sx, sy] = sectorOf(e.rx, e.rz), sec = S.gal.sector(sx, sy), k = sectorKey(sx, sy);
  if (k !== S.sectorKey) {
    S.sectorKey = k;
    if (sec.region !== S.region) { if (S.region) callout('region', `Entering ${sec.region}.`, 5, 0); S.region = sec.region; }
  }
  $('#tLoc').textContent = `SECTOR ${sx}.${sy} · ${sec.name ? sec.name.toUpperCase() : 'DEEP SPACE'}`;
  $('#tRegion').textContent = sec.region.toUpperCase(); $('#tRegion').style.color = FACTIONS[sec.owner]?.color || '#9aa';
  $('#tCredits').textContent = `${Math.floor(S.credits).toLocaleString()} CR`;
  const d = new Date(); $('#tDate').textContent = `SD ${2400 + d.getFullYear() % 100 * 3}.${String(Math.floor((d - new Date(d.getFullYear(), 0, 1)) / 864e5 * 2.74)).padStart(3, '0')}`;
  const al = m.alert || 'green'; const ta = $('#tAlert'); ta.textContent = `CONDITION ${al.toUpperCase()}`; ta.className = 'seg alert ' + al;
  document.body.classList.toggle('redalert', al === 'red');
  $('#hHeading').textContent = pad3(deg(m.h));
  $('#hSpeed').textContent = m.docked ? 'DOCKED' : m.orbit ? 'ORBIT' : m.warp ? `WARP ${m.warp}` : m.speed < 2 ? 'STOP' : `${Math.round(m.speed / m.impulse * 100)}% IMP`;
  $('#hCourse').innerHTML = m.ap ? `▶ En route: <b>${esc(m.ap.name)}</b> (${fmtD(Math.hypot(m.ap.x - e.rx, m.ap.z - e.rz))})` : m.course ? `◇ Laid in: <b>${esc(m.course.name)}</b>. Say ENGAGE.` : m.docked ? `Docked at ${esc(S.gal.body(m.docked)?.name || '')}` : m.orbit ? `Orbiting ${esc(S.gal.body(m.orbit)?.name || '')}` : 'No course set';
  const bar = (id, v, max) => { $('#b' + id).style.width = clamp(v / max * 100, 0, 100) + '%'; $('#v' + id).textContent = Math.round(v / max * 100) + '%'; };
  bar('Hull', m.hull, m.maxHull); bar('Shield', m.shield, m.maxShield); bar('Energy', m.energy, m.maxEnergy);
  $('#bShield').style.background = m.shieldsUp ? 'var(--teal)' : '#335';
  $('#vTorps').textContent = `${m.torps}/${m.maxTorps}`;
  const bs = $('#btnShields'); bs.classList.toggle('on', m.shieldsUp); bs.dataset.cmd = m.shieldsUp ? 'lower shields' : 'raise shields'; bs.textContent = m.shieldsUp ? 'SHIELDS UP' : 'SHIELDS DOWN';
  const bd = $('#btnDock'); bd.dataset.cmd = m.docked ? 'undock' : 'dock'; bd.textContent = m.docked ? 'UNDOCK' : 'DOCK';
  $('#speedLine').textContent = `HDG ${pad3(deg(m.h))} · ${m.warp ? 'WARP ' + m.warp : Math.round(m.speed) + ' u/s'} · ${sx}.${sy}`;
  // target
  const t = S.ents.get(m.target);
  if (t) {
    const dd = Math.hypot(t.rx - e.rx, t.rz - e.rz), inR = dd <= m.range;
    $('#tgtInfo').innerHTML = `<div class="v" style="color:${FACTIONS[t.faction].color}">${esc(t.name)}</div><div>${FACTIONS[t.faction].short} ${esc(t.cls)}-class · T${t.tier}</div>
      <div>RNG <b style="color:${inR ? 'var(--green)' : 'var(--amber)'}">${fmtD(dd)}</b> · BRG ${pad3(deg(Math.atan2(t.rx - e.rx, -(t.rz - e.rz))))} ${isHostile(t) ? '· <b style="color:var(--coral)">HOSTILE</b>' : ''}</div>
      <div class="hbar"><i style="width:${t.hull * 100}%;background:var(--amber)"></i></div><div class="hbar"><i style="width:${t.shield * 100}%;background:${t.shieldsUp ? 'var(--teal)' : '#335'}"></i></div>`;
  } else $('#tgtInfo').textContent = 'No target';
  // contacts
  const list = [...S.ents.values()].filter(x => x.id !== S.you).map(x => ({ x, d: Math.hypot(x.rx - e.rx, x.rz - e.rz) })).sort((a, b) => a.d - b.d).slice(0, 14);
  $('#contacts').innerHTML = list.map(({ x, d }) => `<div class="ct ${x.id === m.target ? 'on' : ''}" data-id="${x.id}"><i style="background:${FACTIONS[x.faction].color}"></i><span>${esc(x.name)} <small>${esc(x.cls)}${x.kind === 'e' ? ' esc' : ''}</small></span><small>${fmtD(d)}${isHostile(x) ? ' ⚠' : ''}</small></div>`).join('') || '<div class="sub">No ships on sensors</div>';
}
$('#contacts').addEventListener('click', ev => { const r = ev.target.closest('.ct'); if (r) { cmd('target', +r.dataset.id); if (S.meData) S.meData.target = +r.dataset.id; sfx.play('beep'); } });

// ============================================================ labels / radar / portraits (per frame)
const labelPool = new Map();
function labels() {
  const e = S.ents.get(S.you); if (!e) return;
  const used = new Set(), W = $('#view').clientWidth, H = $('#view').clientHeight;
  const put = (key, x, z, y, html, cls, onclick) => {
    const p = R.project(x, z, y); if (!p || p.x < -50 || p.y < -50 || p.x > W + 50 || p.y > H + 50) return;
    let el = labelPool.get(key);
    if (!el) { el = document.createElement('div'); $('#labels').appendChild(el); labelPool.set(key, el); if (onclick) el.onclick = onclick; }
    el.className = 'lbl ' + cls; el.style.left = p.x + 'px'; el.style.top = p.y + 'px';
    if (el._h !== html) { el.innerHTML = html; el._h = html; }
    used.add(key);
  };
  for (const x of S.ents.values()) {
    if (x.id === S.you || (x.warp > 2)) continue;
    const d = Math.hypot(x.rx - e.rx, x.rz - e.rz); if (d > 30000) continue;
    const col = isHostile(x) ? 'var(--coral)' : FACTIONS[x.faction].color;
    put('s' + x.id, x.rx, x.rz, x.size * 1.4, `<span style="color:${col}">${esc(x.name)}</span><small>${fmtD(d)}</small>`, x.id === S.meData?.target ? 'tgt' : '', () => { cmd('target', x.id); S.meData.target = x.id; sfx.play('beep'); });
  }
  for (const b of R.bodies.values()) {
    const obj = b.p || b.base; if (!obj) continue;
    const d = Math.hypot(b.x - e.rx, b.z - e.rz); if (d > 14000) continue;
    put('b' + obj.id, b.x, b.z, (obj.radius || 150) * 1.1, `${esc(obj.name)}${obj.inhabited ? ' ◉' : ''}<small>${fmtD(d)}</small>`, 'body');
  }
  for (const [k, el] of labelPool) if (!used.has(k)) { el.remove(); labelPool.delete(k); }
}
function radar() {
  const c = $('#radar'), g = c.getContext('2d'), W = c.width, e = S.ents.get(S.you); if (!e) return;
  const rr = S.radarRange, sc = W / 2 / rr, cx = W / 2;
  g.fillStyle = '#040a14'; g.fillRect(0, 0, W, W);
  g.strokeStyle = '#1d3350'; g.lineWidth = 1;
  for (let i = 1; i <= 3; i++) { g.beginPath(); g.arc(cx, cx, cx * i / 3, 0, TAU); g.stroke(); }
  g.beginPath(); g.moveTo(cx, 0); g.lineTo(cx, W); g.moveTo(0, cx); g.lineTo(W, cx); g.stroke();
  g.fillStyle = '#4a6a8a'; g.font = '10px Oxanium'; g.fillText('000', cx - 8, 10); g.fillText('090', W - 20, cx - 3); g.fillText('180', cx - 8, W - 3); g.fillText('270', 2, cx - 3);
  // phaser range
  if (S.meData) { g.strokeStyle = '#ff6b5a33'; g.beginPath(); g.arc(cx, cx, S.meData.range * sc, 0, TAU); g.stroke(); }
  for (const b of R.bodies.values()) {
    const x = cx + (b.x - e.rx) * sc, y = cx + (b.z - e.rz) * sc;
    if (x < -40 || y < -40 || x > W + 40 || y > W + 40) continue;
    if (b.star) { g.fillStyle = '#ffd86a'; g.beginPath(); g.arc(x, y, 4, 0, TAU); g.fill(); }
    else if (b.p) { g.strokeStyle = b.p.inhabited ? '#7ab8ff' : '#556'; g.beginPath(); g.arc(x, y, Math.max(2.5, b.p.radius * sc), 0, TAU); g.stroke(); }
    else if (b.base) { g.strokeStyle = FACTIONS[b.base.faction].color; g.strokeRect(x - 4, y - 4, 8, 8); }
  }
  for (const x of S.ents.values()) {
    const px = cx + (x.rx - e.rx) * sc, py = cx + (x.rz - e.rz) * sc;
    if (px < 0 || py < 0 || px > W || py > W) continue;
    g.save(); g.translate(px, py); g.rotate(x.rh);
    g.fillStyle = x.id === S.you ? '#fff' : isHostile(x) ? '#ff6b5a' : FACTIONS[x.faction].color;
    g.beginPath(); g.moveTo(0, -6); g.lineTo(4, 5); g.lineTo(-4, 5); g.fill(); g.restore();
    if (x.id === S.meData?.target) { g.strokeStyle = '#ff6b5a'; g.strokeRect(px - 8, py - 8, 16, 16); }
  }
  g.fillStyle = '#ffb54a';
  for (const t of S.torps.values()) { const px = cx + (t.rx - e.rx) * sc, py = cx + (t.rz - e.rz) * sc; g.fillRect(px - 1.5, py - 1.5, 3, 3); }
  $('#radarRange').textContent = `· ${fmtD(rr)} (click to zoom)`;
}
$('#radar').onclick = () => { const r = [2500, 5000, 8000, 15000, 30000]; S.radarRange = r[(r.indexOf(S.radarRange) + 1) % r.length]; };
function vestaAvatar(t) {
  const c = $('#pVesta'), g = c.getContext('2d'), W = c.width, H = c.height;
  g.fillStyle = '#040a14'; g.fillRect(0, 0, W, H);
  const amp = vestaTalking ? 1 : 0.15;
  g.strokeStyle = '#39d0ff'; g.lineWidth = 2; g.shadowColor = '#39d0ff'; g.shadowBlur = 8;
  for (let k = 0; k < 3; k++) {
    g.globalAlpha = 1 - k * 0.3; g.beginPath();
    for (let x = 0; x <= W; x += 3) { const y = H / 2 + Math.sin(x * 0.08 + t * (6 + k * 2)) * Math.sin(x / W * Math.PI) * (H * 0.35) * amp * (0.6 + 0.4 * Math.sin(t * 13 + k)); x ? g.lineTo(x, y) : g.moveTo(x, y); }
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
      g.fillStyle = s.star.color; g.globalAlpha = 0.8; g.fillRect(toX(x + 0.5) - 1, toY(y + 0.5) - 1, z > 12 ? 3 : 2, z > 12 ? 3 : 2); g.globalAlpha = 1;
      if (s.base) { g.strokeStyle = FACTIONS[s.base.faction].color; g.lineWidth = 1.5; g.strokeRect(toX(x + 0.5) - 4, toY(y + 0.5) - 4, 8, 8); if (z > 14) { g.fillStyle = '#cde'; g.font = '11px Rajdhani'; g.fillText(s.base.name, toX(x + 0.5) + 7, toY(y + 0.5) + 4); } }
      if (z > 22) { g.fillStyle = '#789'; g.font = '10px Rajdhani'; g.fillText(s.name, toX(x + 0.5) + 4, toY(y + 0.5) - 4); }
    }
    if (z > 18) { g.strokeStyle = '#ffffff10'; for (let x = x0; x <= x1 + 1; x++) { g.beginPath(); g.moveTo(toX(x), 0); g.lineTo(toX(x), H); g.stroke(); } for (let y = y0; y <= y1 + 1; y++) { g.beginPath(); g.moveTo(0, toY(y)); g.lineTo(W, toY(y)); g.stroke(); } }
  }
  for (const [f, [x, y]] of Object.entries(S.gal.capitals)) { g.fillStyle = FACTIONS[f].color; g.font = 'bold 13px Oxanium'; g.fillText('★ ' + FACTIONS[f].short.toUpperCase(), toX(x + 0.5) - 20, toY(y + 0.5) - 8); }
  for (const p of S.profile.props) { const [, x, y] = p.at.split(':').map(Number); g.fillStyle = '#ffb54a'; g.font = '14px sans-serif'; g.fillText('⌂', toX(x + 0.5) - 5, toY(y + 0.5) + 16); }
  const e = S.ents.get(S.you), m = S.meData;
  if (e) {
    const px = toX(e.rx / SECTOR), py = toY(e.rz / SECTOR);
    const dest = m?.ap || m?.course;
    if (dest) { g.strokeStyle = '#ffb54a'; g.setLineDash([6, 4]); g.beginPath(); g.moveTo(px, py); g.lineTo(toX(dest.x / SECTOR), toY(dest.z / SECTOR)); g.stroke(); g.setLineDash([]); }
    const mt = S.profile.mission?.target; if (mt) { g.strokeStyle = '#b89cff'; g.beginPath(); g.arc(toX(mt.sx + 0.5), toY(mt.sy + 0.5), 9, 0, TAU); g.stroke(); }
    g.save(); g.translate(px, py); g.rotate(m?.h || 0); g.fillStyle = '#fff'; g.beginPath(); g.moveTo(0, -9); g.lineTo(6, 7); g.lineTo(-6, 7); g.fill(); g.restore();
  }
  if (map.hover) { const [hx, hy] = map.hover, s = S.gal.sector(hx, hy); g.strokeStyle = '#fff'; g.strokeRect(toX(hx), toY(hy), z, z); g.fillStyle = '#000c'; g.fillRect(10, H - 70, 360, 56); g.fillStyle = '#cde'; g.font = '14px Rajdhani'; g.fillText(`Sector ${hx}, ${hy} · ${s.name || 'empty'} ${s.star ? '(' + s.star.type + ')' : ''}`, 18, H - 50); g.fillText(`${s.region}${s.base ? ' · ' + s.base.name : ''} · ${s.planets.length} planets · danger ${Math.round(s.danger * 100)}%`, 18, H - 30); }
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
      const d = s.base ? { x: s.base.x, z: s.base.z, name: s.base.name, then: 'dock', body: s.base.id, stopD: 450 } : { x: x * SECTOR + SECTOR / 2 + 2500, z: y * SECTOR + SECTOR / 2 + 2500, name: s.star ? `the ${s.name} system` : `sector ${x}, ${y}`, stopD: 300 };
      cmd('course', { ...d, engage: false }); vesta(`Course laid in for ${d.name}. Say engage when ready.`);
      setTimeout(drawMap, 200);
    }
    map.drag = null;
  });
}

// ============================================================ help & settings
function toggleHelp(force) {
  const el = $('#help'), show = force ?? el.classList.contains('hidden');
  el.classList.toggle('hidden', !show);
  if (!show) return;
  el.innerHTML = `<div class="comm-head"><span>CAPTAIN'S ORDERS REFERENCE</span><button class="key small" onclick="this.closest('.overlay').classList.add('hidden')">Close</button></div>
  <p class="sub">Speak (hold <b>V</b>, or turn on open mic) or type orders in plain language. Starting with "Computer" is optional. You can chain orders with "and".</p>
  <div class="cols">
  <h3>HELM</h3><code>set course for the nearest starbase</code> · <code>engage</code> · <code>take us to Tessary IV</code> · <code>set course for sector 104 88</code> · <code>go home</code> · <code>set course for our contract</code> · <code>warp 6</code> · <code>full impulse</code> · <code>half impulse</code> · <code>all stop</code> · <code>heading 270</code> · <code>turn left 45</code> · <code>come about</code> · <code>orbit</code> · <code>standard orbit around Kelmer II</code> · <code>dock</code> · <code>undock</code>
  <h3>TACTICAL</h3><code>attack</code> · <code>intercept the Reaver</code> · <code>red alert</code> · <code>raise shields</code> · <code>lower shields</code> · <code>target nearest hostile</code> · <code>target next</code> · <code>lock onto the Khoss ship</code> · <code>fire phasers</code> · <code>fire torpedo</code> · <code>launch all torpedoes</code> · <code>scan</code> · <code>escorts attack</code> · <code>escorts form up</code> · <code>stand down</code>
  <h3>COMMS</h3><code>hail the starbase</code> · <code>hail the planet</code> · <code>open a channel to the target</code> · then: <code>request docking</code>, <code>any work?</code>, <code>news</code>, <code>tell me about your people</code> · <code>accept contract 2</code> · <code>end transmission</code> · <code>broadcast message hello captains</code>
  <h3>OPERATIONS</h3><code>status report</code> · <code>where are we</code> · <code>market</code> · <code>buy torpedoes</code> · <code>buy shield upgrade</code> · <code>buy an escort</code> · <code>purchase an apartment</code> · <code>buy a planetary estate</code> · <code>buy an orbital dock</code> · <code>register residence here</code> · <code>galaxy map</code> · <code>tell me about the Khoss</code> · <code>tell me about Peterson</code>
  <h3>KEYBOARD</h3>W/S throttle · A/D turn · 1–9 warp · 0 stop · Space phasers · T torpedo · Shift+T all torpedoes · Tab next target · R shields · H hail · O orbit · K dock/undock · E engage · M map · C camera · V hold to talk · Enter type an order · Esc close windows · Drag the viewscreen to look around, scroll to zoom.
  <h3>HOW TO PLAY</h3>Earn credits from bounties on Corsairs and the Hollow, and from contracts offered by starbases and settled worlds. Spend them on upgrades, escorts and property. Property pays income every minute, and a property registered as your residence becomes your respawn point. Dock at a starbase to repair and rearm for free. Your standing with each power changes with how you treat its ships.
  </div>`;
}
function toggleSettings() {
  const el = $('#settings'), show = el.classList.contains('hidden'); el.classList.toggle('hidden', !show); if (!show) return;
  el.innerHTML = `<div class="comm-head"><span>SETTINGS</span><button class="key small" onclick="this.closest('.overlay').classList.add('hidden')">Close</button></div>
  <div class="row"><button class="key small" id="sTts">Voice output: ${voice.ttsOn ? 'ON' : 'OFF'}</button><button class="key small" id="sMode">Voice input mode: ${voice.mode === 'ptt' ? 'Push-to-talk' : 'Open mic'}</button></div>
  <div class="row">SFX volume <input type="range" id="sVol" min="0" max="1" step="0.05" value="${sfx.vol}"></div>
  <div class="row">Camera: <button class="key small" data-v="chase">Chase</button><button class="key small" data-v="cinematic">Cinematic</button><button class="key small" data-v="tactical">Tactical</button><button class="key small" data-v="rear">Rear</button><button class="key small" data-v="target">Target</button></div>
  <p class="sub">Voice recognition uses your browser's speech service (Chrome or Edge). The page must be opened from localhost for microphone access, which is why every player runs their own copy of the server and joins the host by IP.</p>`;
  $('#sTts').onclick = () => { voice.ttsOn = !voice.ttsOn; if (!voice.ttsOn) voice.hush(); toggleSettings(); toggleSettings(); };
  $('#sMode').onclick = () => { setOpenMic(voice.mode === 'ptt'); toggleSettings(); toggleSettings(); };
  $('#sVol').oninput = e => { sfx.vol = +e.target.value; if (sfx.master) sfx.master.gain.value = sfx.vol; };
  for (const b of el.querySelectorAll('[data-v]')) b.onclick = () => { R.view = b.dataset.v; };
}
$('#btnHelp').onclick = () => toggleHelp();
$('#btnSettings').onclick = () => toggleSettings();

// ============================================================ input
function setOpenMic(on) { voice.mode = on ? 'open' : 'ptt'; $('#btnOpenMic').textContent = `OPEN MIC: ${on ? 'ON' : 'OFF'}`; $('#btnOpenMic').classList.toggle('on', on); if (on) voice.start(); else voice.stop(); }
$('#btnOpenMic').onclick = () => { if (!voiceSupported) return vesta('Voice recognition is not available in this browser, Captain.'); setOpenMic(voice.mode !== 'open'); };
$('#btnMic').onpointerdown = () => { if (!voiceSupported) return vesta('Voice recognition is not available in this browser. Try Chrome or Edge.'); voice.start(); };
$('#btnMic').onpointerup = () => voice.pttUp();
$('#btnMic').onpointerleave = () => voice.pttUp();
document.addEventListener('click', e => { const b = e.target.closest('[data-cmd]'); if (b) handleOrder(b.dataset.cmd, 'button'); });
$('#cmdLine').addEventListener('keydown', e => { if (e.key === 'Enter') { const v = e.target.value.trim(); e.target.value = ''; if (v) handleOrder(v, 'typed'); e.target.blur(); } if (e.key === 'Escape') e.target.blur(); e.stopPropagation(); });
const held = {};
addEventListener('keydown', e => {
  if ($('#bridge').classList.contains('hidden') || e.target.tagName === 'INPUT') return;
  if (held[e.code]) return; held[e.code] = true;
  const m = S.meData;
  switch (e.code) {
    case 'KeyV': if (voiceSupported) voice.start(); break;
    case 'KeyW': cmd('throttle', clamp((m?.warp ? 0 : m?.throttle || 0) + 0.25, 0, 1)); break;
    case 'KeyS': cmd('throttle', clamp((m?.throttle || 0) - 0.25, 0, 1)); break;
    case 'KeyA': cmd('turn', -1); break;
    case 'KeyD': cmd('turn', 1); break;
    case 'Space': exec({ k: 'phaser' }); e.preventDefault(); break;
    case 'KeyT': exec({ k: 'torp', n: e.shiftKey ? 'all' : 1 }); break;
    case 'Tab': { const t = resolveShip('next'); if (t) { cmd('target', t.id); S.meData.target = t.id; sfx.play('beep'); } e.preventDefault(); break; }
    case 'KeyR': exec({ k: 'shields', v: !m?.shieldsUp }); break;
    case 'KeyH': if (S.comm) closeComm(); else openComm(resolveComm('')); break;
    case 'KeyO': cmd('orbit', null); break;
    case 'KeyK': cmd(m?.docked ? 'undock' : 'dock'); break;
    case 'KeyE': cmd('engage'); break;
    case 'KeyM': toggleMap(); break;
    case 'KeyC': { const v = ['chase', 'cinematic', 'tactical', 'rear', 'target']; R.view = v[(v.indexOf(R.view) + 1) % v.length]; toast(`View: ${R.view}`); break; }
    case 'Enter': $('#cmdLine').focus(); e.preventDefault(); break;
    case 'Escape': closeComm(); for (const id of ['#market', '#help', '#settings']) $(id).classList.add('hidden'); toggleMap(false); break;
    case 'Digit0': exec({ k: 'stop' }); break;
    default: if (/^Digit[1-9]$/.test(e.code)) exec({ k: 'warp', n: +e.code.slice(5) });
  }
});
addEventListener('keyup', e => {
  held[e.code] = false;
  if ($('#bridge').classList.contains('hidden') || e.target.tagName === 'INPUT') return;
  if (e.code === 'KeyA' || e.code === 'KeyD') cmd('turn', 0);
  if (e.code === 'KeyV') voice.pttUp();
});

// ============================================================ main loop
let lastT = performance.now();
function frame(now) {
  requestAnimationFrame(frame);
  try { drawFrame(now); } catch (err) { console.error('frame error', err); }
}
function drawFrame(now) {
  const dt = Math.min(0.1, (now - lastT) / 1000); lastT = now;
  predict(dt);
  const me = S.ents.get(S.you);
  R.render(dt, S.ents, me, [...S.torps.values()], S.meData?.target);
  labels();
  const t = now / 1000;
  radar();
  vestaAvatar(t);
  drawPortrait($('#pCaptain').getContext('2d'), captain.look, t, 0);
  if (S.comm) drawPortrait($('#pComm').getContext('2d'), S.comm.look, t, npcTalking ? 0.5 + 0.5 * Math.sin(t * 22) : 0);
  if (!$('#map').classList.contains('hidden') && Math.floor(t * 4) !== map.lastT) { map.lastT = Math.floor(t * 4); drawMap(); }
}

refreshTitle();
