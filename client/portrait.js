// Procedural 2D portraits: every captain, governor and pirate is drawn from a small parameter set.
import { rng, pick, FACTIONS } from '/shared/galaxy.js';

export const SPECIES = {
  Human: { skins: ['#f1c7a4', '#e0ac85', '#c68863', '#9a6341', '#6b4128', '#f5d6c6'], hair: ['#1d1611', '#3b2618', '#6d4527', '#b88a4a', '#d9c07a', '#8a2d1a', '#c9ccd6', '#5a64d8'], desc: 'Adaptable and stubborn, humans founded the Accord.' },
  Tiravi: { skins: ['#dfe8f5', '#f2e2c0', '#b9d3e8', '#e8c9a8'], hair: ['#3aa0ff', '#ff9f2e', '#e8e8e8', '#6fdc8c', '#c05cff'], desc: 'Avian and quick-witted, with crest plumage that gives away their mood.' },
  Khoss: { skins: ['#5b7a3a', '#7c6a38', '#3e6a55', '#8b4a2f', '#556b2f'], hair: ['#2a2a1a', '#401f10'], desc: 'Reptilian warrior clans who carry their honor in their scars.' },
  Ilithi: { skins: ['#b48cff', '#7fe0ff', '#ff9ce6', '#9dffcf'], hair: ['#ffffff'], desc: 'Crystalline beings who share one mind across a Lattice.' },
  Sarn: { skins: ['#c9853f', '#8c7a6a', '#d8b27a', '#5d4a3a', '#e6e0d6'], hair: ['#2b1d12', '#f0e6d8'], desc: 'Furred, long-eared traders who know the price of everything.' },
  Vael: { skins: ['#e9ecff', '#dfe7ff', '#f5f0ff'], hair: ['#c9d2ff'], desc: 'Precursors, pale and ageless, who have not spoken in three centuries.' },
};
export const PLAYABLE = ['Human', 'Tiravi', 'Khoss', 'Ilithi', 'Sarn'];
const EYES = ['#3d6bd8', '#3c8a4a', '#6b4128', '#222', '#8a5cc9', '#d8a23d'];

export function randomLook(species, seed = Math.random() * 1e9) {
  const r = rng(seed >>> 0), S = SPECIES[species] || SPECIES.Human;
  return { species, skin: pick(r, S.skins), hair: pick(r, S.hair), eye: pick(r, EYES), style: Math.floor(r() * 6), face: 0.85 + r() * 0.3, jaw: r(), brow: r(), mark: r() < 0.3 ? Math.floor(r() * 3) : -1, uniform: '#2b5d8a', seed: seed >>> 0 };
}
export function npcLook(person) {
  const fac = FACTIONS[person.faction];
  const L = randomLook(person.species in SPECIES ? person.species : 'Human', person.seed);
  L.uniform = fac?.color || '#555';
  if (person.faction === 'corsair') L.mark = 3; // eyepatch
  if (person.faction === 'hollow') L.species = 'Hollow';
  return L;
}

function shade(hex, f) {
  const n = parseInt(hex.slice(1), 16); let r = n >> 16, g = (n >> 8) & 255, b = n & 255;
  r = Math.min(255, Math.max(0, r * f)); g = Math.min(255, Math.max(0, g * f)); b = Math.min(255, Math.max(0, b * f));
  return `rgb(${r | 0},${g | 0},${b | 0})`;
}

// t = time in seconds (for blinking), talk = 0..1 mouth open
export function drawPortrait(ctx, L, t = 0, talk = 0) {
  const W = ctx.canvas.width, H = ctx.canvas.height;
  ctx.save(); ctx.clearRect(0, 0, W, H); ctx.scale(W / 256, H / 256);
  const bg = ctx.createLinearGradient(0, 0, 0, 256);
  bg.addColorStop(0, '#0d1a2b'); bg.addColorStop(1, shade(L.uniform, 0.35));
  ctx.fillStyle = bg; ctx.fillRect(0, 0, 256, 256);
  // subtle scanlines
  ctx.globalAlpha = 0.08; ctx.fillStyle = '#9cf'; for (let y = 0; y < 256; y += 4) ctx.fillRect(0, y, 256, 1); ctx.globalAlpha = 1;

  if (L.species === 'Hollow') { drawHollow(ctx, t); ctx.restore(); return; }
  const cx = 128, fw = 62 * L.face, blink = (t % 4.3) < 0.12;
  // shoulders / uniform
  ctx.fillStyle = shade(L.uniform, 0.8);
  ctx.beginPath(); ctx.moveTo(20, 256); ctx.quadraticCurveTo(30, 200, cx - 20, 196); ctx.lineTo(cx + 20, 196); ctx.quadraticCurveTo(226, 200, 236, 256); ctx.fill();
  ctx.fillStyle = L.uniform; ctx.fillRect(cx - 70, 222, 140, 6);
  ctx.fillStyle = '#ffd35a'; ctx.beginPath(); ctx.arc(cx - 48, 236, 5, 0, 7); ctx.fill();
  // neck
  ctx.fillStyle = shade(L.skin, 0.8); ctx.fillRect(cx - 18, 160, 36, 42);

  const sp = L.species;
  // back hair / ears / crest
  if (sp === 'Human' && [1, 3].includes(L.style)) { ctx.fillStyle = L.hair; ctx.beginPath(); ctx.ellipse(cx, 120, fw + 14, 88, 0, 0, 7); ctx.fill(); }
  if (sp === 'Sarn') { ctx.fillStyle = L.skin; for (const s of [-1, 1]) { ctx.beginPath(); ctx.moveTo(cx + s * 30, 70); ctx.lineTo(cx + s * (70 + L.jaw * 20), 8); ctx.lineTo(cx + s * 60, 90); ctx.fill(); ctx.fillStyle = '#e7a6a0'; ctx.beginPath(); ctx.moveTo(cx + s * 38, 70); ctx.lineTo(cx + s * (66 + L.jaw * 20), 20); ctx.lineTo(cx + s * 55, 84); ctx.fill(); ctx.fillStyle = L.skin; } }
  if (sp === 'Tiravi') { ctx.fillStyle = L.hair; for (let i = 0; i < 7; i++) { const a = -1.2 + i * 0.4; ctx.beginPath(); ctx.moveTo(cx + Math.sin(a) * 30, 70); ctx.lineTo(cx + Math.sin(a) * 90, 70 - Math.cos(a) * 70 - 10); ctx.lineTo(cx + Math.sin(a + 0.25) * 30, 72); ctx.fill(); } }
  if (sp === 'Vael') { ctx.fillStyle = shade(L.uniform, 0.5); ctx.beginPath(); ctx.ellipse(cx, 110, fw + 22, 110, 0, 0, 7); ctx.fill(); }

  // head
  ctx.fillStyle = L.skin;
  if (sp === 'Ilithi') {
    ctx.beginPath(); const pts = [[0, -80], [48, -50], [58, 10], [30, 62], [0, 74], [-30, 62], [-58, 10], [-48, -50]];
    pts.forEach(([x, y], i) => i ? ctx.lineTo(cx + x * L.face, 110 + y) : ctx.moveTo(cx + x * L.face, 110 + y)); ctx.closePath();
    const g = ctx.createLinearGradient(cx - 60, 30, cx + 60, 190); g.addColorStop(0, '#fff'); g.addColorStop(0.4, L.skin); g.addColorStop(1, shade(L.skin, 0.5));
    ctx.fillStyle = g; ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.5)'; ctx.lineWidth = 1.5;
    ctx.beginPath(); for (const [x, y] of pts) { ctx.moveTo(cx, 100); ctx.lineTo(cx + x * L.face, 110 + y); } ctx.stroke();
    const glow = 0.6 + 0.4 * Math.sin(t * 3) + talk * 0.5;
    ctx.fillStyle = `rgba(255,255,255,${Math.min(1, glow)})`; ctx.shadowColor = L.skin; ctx.shadowBlur = 18;
    for (const s of [-1, 1]) { ctx.beginPath(); ctx.moveTo(cx + s * 16, 104); ctx.lineTo(cx + s * 34, 98); ctx.lineTo(cx + s * 30, 110); ctx.fill(); }
    ctx.beginPath(); ctx.arc(cx, 150, 4 + talk * 8, 0, 7); ctx.fill(); ctx.shadowBlur = 0;
    ctx.restore(); return;
  }
  const headH = sp === 'Vael' ? 92 : sp === 'Khoss' ? 76 : 80;
  ctx.beginPath(); ctx.ellipse(cx, 112, fw, headH, 0, 0, 7); ctx.fill();
  // jaw
  ctx.beginPath(); ctx.ellipse(cx, 142, fw * (0.78 + L.jaw * 0.2) * (sp === 'Khoss' ? 1.15 : 1), 44, 0, 0, Math.PI); ctx.fill();
  if (sp === 'Sarn') { ctx.fillStyle = shade(L.skin, 1.25); ctx.beginPath(); ctx.ellipse(cx, 150, 34, 26, 0, 0, 7); ctx.fill(); ctx.fillStyle = '#2a1a14'; ctx.beginPath(); ctx.ellipse(cx, 136, 9, 6, 0, 0, 7); ctx.fill(); ctx.strokeStyle = 'rgba(255,255,255,0.6)'; ctx.lineWidth = 1; ctx.beginPath(); for (const s of [-1, 1]) for (let i = 0; i < 3; i++) { ctx.moveTo(cx + s * 22, 146 + i * 5); ctx.lineTo(cx + s * 70, 138 + i * 9); } ctx.stroke(); }
  if (sp === 'Khoss') { ctx.fillStyle = shade(L.skin, 0.7); for (let i = 0; i < 5; i++) { ctx.beginPath(); ctx.ellipse(cx, 44 + i * 14, 10 - i, 7, 0, 0, 7); ctx.fill(); } for (const s of [-1, 1]) for (let i = 0; i < 4; i++) { ctx.beginPath(); ctx.arc(cx + s * (fw - 8), 90 + i * 16, 5, 0, 7); ctx.fill(); } }
  if (sp === 'Vael') { ctx.fillStyle = '#9fe8ff'; ctx.shadowColor = '#9fe8ff'; ctx.shadowBlur = 16; ctx.beginPath(); ctx.ellipse(cx, 62, 5, 9, 0, 0, 7); ctx.fill(); ctx.shadowBlur = 0; }
  // eyes
  const ey = 108, ex = 25 * L.face;
  for (const s of [-1, 1]) {
    if (sp === 'Khoss') { ctx.fillStyle = '#e8c93a'; ctx.beginPath(); ctx.ellipse(cx + s * ex, ey, 12, blink ? 1 : 8, s * 0.2, 0, 7); ctx.fill(); ctx.fillStyle = '#111'; ctx.fillRect(cx + s * ex - 1.5, ey - 7, 3, blink ? 1 : 14); continue; }
    if (sp === 'Vael') { ctx.fillStyle = '#cfe8ff'; ctx.beginPath(); ctx.ellipse(cx + s * ex, ey, 13, blink ? 1 : 6, 0, 0, 7); ctx.fill(); continue; }
    ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.ellipse(cx + s * ex, ey, 12, blink ? 1 : 7, 0, 0, 7); ctx.fill();
    if (!blink) { ctx.fillStyle = sp === 'Tiravi' ? '#f0a020' : L.eye; ctx.beginPath(); ctx.arc(cx + s * ex, ey, 5.5, 0, 7); ctx.fill(); ctx.fillStyle = '#000'; ctx.beginPath(); ctx.arc(cx + s * ex, ey, 2.5, 0, 7); ctx.fill(); }
    // brows
    if (sp === 'Human' || sp === 'Sarn') { ctx.strokeStyle = sp === 'Human' ? L.hair : shade(L.skin, 0.6); ctx.lineWidth = 4; ctx.beginPath(); ctx.moveTo(cx + s * (ex - 12), ey - 14 - L.brow * 3); ctx.lineTo(cx + s * (ex + 12), ey - 16 + L.brow * 4); ctx.stroke(); }
  }
  if (L.mark === 3) { ctx.fillStyle = '#111'; ctx.beginPath(); ctx.ellipse(cx + ex, ey, 15, 11, 0, 0, 7); ctx.fill(); ctx.strokeStyle = '#111'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(cx - fw, 88); ctx.lineTo(cx + fw, 120); ctx.stroke(); }
  // nose / beak
  if (sp === 'Tiravi') { ctx.fillStyle = '#e0a030'; ctx.beginPath(); ctx.moveTo(cx - 9, 118); ctx.lineTo(cx + 9, 118); ctx.lineTo(cx, 138); ctx.fill(); }
  else if (sp !== 'Sarn') { ctx.strokeStyle = shade(L.skin, 0.7); ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(cx, 112); ctx.lineTo(cx - 5, 132); ctx.lineTo(cx + 3, 134); ctx.stroke(); }
  // mouth
  ctx.fillStyle = sp === 'Khoss' ? '#3a1010' : '#5a2020';
  const my = sp === 'Sarn' ? 160 : 152, mw = sp === 'Khoss' ? 26 : 16;
  ctx.beginPath(); ctx.ellipse(cx, my, mw, 2 + talk * 8, 0, 0, 7); ctx.fill();
  if (sp === 'Khoss' && talk > 0.3) { ctx.fillStyle = '#eee'; for (let i = -2; i <= 2; i++) { ctx.beginPath(); ctx.moveTo(cx + i * 9 - 3, my - 3); ctx.lineTo(cx + i * 9 + 3, my - 3); ctx.lineTo(cx + i * 9, my + 3); ctx.fill(); } }
  // facial marks
  if (L.mark === 0) { ctx.strokeStyle = 'rgba(120,20,20,0.6)'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(cx + 30, 90); ctx.lineTo(cx + 44, 130); ctx.stroke(); }
  if (L.mark === 1) { ctx.fillStyle = shade(L.uniform, 1.2); for (let i = 0; i < 3; i++) { ctx.beginPath(); ctx.arc(cx - fw + 14, 100 + i * 12, 3, 0, 7); ctx.fill(); } }
  // front hair
  if (sp === 'Human') {
    ctx.fillStyle = L.hair;
    const st = L.style;
    if (st === 5) { /* bald */ }
    else if (st === 4) { ctx.fillRect(cx - 9, 22, 18, 50); }
    else {
      ctx.beginPath(); ctx.ellipse(cx, 66, fw + 4, 40, 0, Math.PI, 0); ctx.fill();
      ctx.beginPath(); ctx.moveTo(cx - fw - 4, 66); ctx.quadraticCurveTo(cx - 10, 60 + st * 8, cx + fw + 4, 66); ctx.lineTo(cx + fw + 4, 60); ctx.lineTo(cx - fw - 4, 60); ctx.fill();
      if (st === 2) { ctx.beginPath(); ctx.arc(cx, 28, 20, 0, 7); ctx.fill(); }
    }
  }
  if (sp === 'Sarn') { ctx.fillStyle = L.hair; ctx.beginPath(); ctx.ellipse(cx, 50, 30, 14, 0, 0, 7); ctx.fill(); }
  ctx.restore();
}

function drawHollow(ctx, t) {
  ctx.fillStyle = '#021a10'; ctx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 40; i++) {
    const y = (i * 37 + t * 90) % 256, w = 40 + ((i * 97) % 160);
    ctx.fillStyle = `rgba(61,255,176,${0.1 + ((i * 13) % 10) / 30})`;
    ctx.fillRect((i * 53) % 256 - 20, y, w, 2 + (i % 4));
  }
  ctx.fillStyle = '#3dffb0'; ctx.shadowColor = '#3dffb0'; ctx.shadowBlur = 24;
  ctx.beginPath(); ctx.arc(128, 120, 18 + Math.sin(t * 7) * 4, 0, 7); ctx.fill(); ctx.shadowBlur = 0;
}
