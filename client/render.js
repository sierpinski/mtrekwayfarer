// Three.js viewscreen. Floating origin: everything is drawn relative to our own ship,
// so the galaxy can be millions of units wide without float jitter.
import * as THREE from 'three';
import { FACTIONS, SECTOR, sectorOf, hash3, rng, strHash } from '/shared/galaxy.js';

const glowTex = (() => {
  const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d');
  const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.2, 'rgba(255,255,255,0.8)'); gr.addColorStop(0.5, 'rgba(255,255,255,0.18)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 128, 128); return new THREE.CanvasTexture(c);
})();
const glowSprite = (color, size, opacity = 1) => { const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity })); s.scale.setScalar(size); return s; };

// ------------------------------------------------------------------ noise for planet textures
function noise3(seed) {
  const h = (x, y, z) => hash3(x * 73856093 ^ seed, y * 19349663, z * 83492791) / 4294967296;
  const s = t => t * t * (3 - 2 * t);
  return (x, y, z) => {
    const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z), u = s(x - xi), v = s(y - yi), w = s(z - zi);
    const L = (a, b, t) => a + (b - a) * t;
    return L(L(L(h(xi, yi, zi), h(xi + 1, yi, zi), u), L(h(xi, yi + 1, zi), h(xi + 1, yi + 1, zi), u), v),
      L(L(h(xi, yi, zi + 1), h(xi + 1, yi, zi + 1), u), L(h(xi, yi + 1, zi + 1), h(xi + 1, yi + 1, zi + 1), u), v), w);
  };
}
const PAL = {
  terran: [[0.0, '#123a7a'], [0.48, '#1d5fa8'], [0.5, '#d8c890'], [0.55, '#3f8a3a'], [0.7, '#2c5e2a'], [0.8, '#7a6a4a'], [0.9, '#f4f4f4']],
  ocean: [[0, '#081f4a'], [0.6, '#1a4d9a'], [0.68, '#2e7fc0'], [0.72, '#d9d0a0'], [0.78, '#3a8a50'], [1, '#e8f4ff']],
  jungle: [[0, '#1d4a6a'], [0.35, '#2a6a8a'], [0.4, '#2a7a2a'], [0.7, '#1a4a18'], [1, '#6a8a30']],
  desert: [[0, '#8a5a2a'], [0.4, '#c89050'], [0.6, '#e0b070'], [0.8, '#a06a3a'], [1, '#f0d8a8']],
  ice: [[0, '#8ab0d0'], [0.5, '#d0e4f4'], [0.8, '#ffffff'], [1, '#b0d0f0']],
  barren: [[0, '#3a3a3a'], [0.5, '#6a6560'], [0.8, '#8a8580'], [1, '#aaa5a0']],
  lava: [[0, '#1a0a05'], [0.45, '#2a1510'], [0.55, '#ff4a10'], [0.6, '#ffb030'], [0.7, '#2a1510'], [1, '#100805']],
  gas: [[0, '#c89a6a'], [0.3, '#e8d0a8'], [0.5, '#b07050'], [0.7, '#f0e0c0'], [1, '#906040']],
};
const hexRGB = h => { const n = parseInt(h.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255]; };
function palAt(pal, t) {
  for (let i = 1; i < pal.length; i++) if (t <= pal[i][0]) {
    const a = hexRGB(pal[i - 1][1]), b = hexRGB(pal[i][1]), k = (t - pal[i - 1][0]) / (pal[i][0] - pal[i - 1][0] || 1);
    return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
  }
  return hexRGB(pal[pal.length - 1][1]);
}
const texCache = new Map();
function planetTexture(p) {
  if (texCache.has(p.id)) return texCache.get(p.id);
  const W = 256, H = 128, c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d'), img = g.createImageData(W, H), n = noise3(p.seed), pal = PAL[p.type] || PAL.barren;
  const hue = p.tint * 0.5 - 0.25;
  for (let y = 0; y < H; y++) {
    const lat = (y / H - 0.5) * Math.PI;
    for (let x = 0; x < W; x++) {
      const lon = x / W * Math.PI * 2, cx = Math.cos(lat) * Math.cos(lon), cy = Math.sin(lat), cz = Math.cos(lat) * Math.sin(lon);
      let v;
      if (p.type === 'gas') v = (Math.sin(cy * 14 + n(cx * 2, cy * 6, cz * 2) * 5) * 0.5 + 0.5) * 0.7 + n(cx * 5, cy * 5, cz * 5) * 0.3;
      else { v = 0; let a = 1, f = 1.6, t = 0; for (let o = 0; o < 4; o++) { v += n(cx * f + 9, cy * f + 3, cz * f) * a; t += a; a *= 0.5; f *= 2.1; } v /= t; v = Math.min(1, Math.max(0, (v - 0.5) * 1.8 + 0.5)); }
      if ((p.type === 'terran' || p.type === 'ocean') && Math.abs(cy) > 0.88) v = 1;
      let [r, gg, b] = palAt(pal, v);
      if (p.type === 'gas') { r += hue * 90; b -= hue * 90; }
      if (p.inhabited && v > 0.5 && v < 0.8 && n(cx * 30, cy * 30, cz * 30) > 0.72) { r = Math.max(r, 200); gg = Math.max(gg, 180); b = Math.max(b, 110); }
      const i = (y * W + x) * 4; img.data[i] = r; img.data[i + 1] = gg; img.data[i + 2] = b; img.data[i + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; texCache.set(p.id, t); return t;
}
const ATMO = { terran: '#6ab8ff', ocean: '#5aa0ff', jungle: '#8aff9a', desert: '#ffc890', ice: '#c8e8ff', gas: '#ffd8a8', lava: '#ff6030' };
function atmosphere(color, r) {
  const m = new THREE.ShaderMaterial({
    uniforms: { c: { value: new THREE.Color(color) } }, transparent: true, blending: THREE.AdditiveBlending, side: THREE.BackSide, depthWrite: false,
    vertexShader: 'varying vec3 n; varying vec3 v; void main(){ n=normalize(normalMatrix*normal); vec4 mv=modelViewMatrix*vec4(position,1.); v=normalize(-mv.xyz); gl_Position=projectionMatrix*mv; }',
    fragmentShader: 'uniform vec3 c; varying vec3 n; varying vec3 v; void main(){ float f=pow(1.0-abs(dot(n,v)),2.0); gl_FragColor=vec4(c, f*0.9); }',
  });
  return new THREE.Mesh(new THREE.SphereGeometry(r * 1.12, 32, 16), m);
}

// ------------------------------------------------------------------ procedural ships
const shipCache = new Map();
function mat(color, em = 0, emColor) { return new THREE.MeshStandardMaterial({ color, metalness: 0.55, roughness: 0.38, emissive: emColor || color, emissiveIntensity: em, flatShading: true }); }
export function buildShip(faction, cls, tier) {
  const key = faction + cls;
  if (shipCache.has(key)) return shipCache.get(key).clone();
  const r = rng(strHash(key)), fc = new THREE.Color(FACTIONS[faction]?.color || '#888');
  const g = new THREE.Group();
  const hullC = { accord: '#dfe6ee', khoss: '#5a2a1e', ilithi: '#a080ff', sarn: '#8a6a3a', vael: '#f0f0ff', corsair: '#5a5a5a', hollow: '#1a2a22' }[faction] || '#888';
  const M = mat(hullC), A = mat(fc, 0.9), D = mat(new THREE.Color(hullC).multiplyScalar(0.55));
  const add = (geo, m, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, s) => { const o = new THREE.Mesh(geo, m); o.position.set(x, y, z); o.rotation.set(rx, ry, rz); if (s) o.scale.set(...s); g.add(o); return o; };
  if (faction === 'accord') {
    add(new THREE.ConeGeometry(0.28, 1.6, 6), M, 0, 0, -0.1, -Math.PI / 2, 0, 0, [1, 0.35, 1]);
    add(new THREE.BoxGeometry(1.1 + tier * 0.1, 0.06, 0.45), M, 0, 0, 0.35);
    add(new THREE.TorusGeometry(0.42, 0.045, 8, 24), A, 0, 0, 0.62);
    for (const s of [-1, 1]) add(new THREE.CylinderGeometry(0.07, 0.07, 0.9, 8), D, s * (0.55 + tier * 0.05), 0.05, 0.35, Math.PI / 2);
    add(new THREE.SphereGeometry(0.12, 8, 6), A, 0, 0.1, -0.2, 0, 0, 0, [1, 0.5, 1.6]);
  } else if (faction === 'khoss') {
    add(new THREE.ConeGeometry(0.22, 1.4, 4), M, 0, 0, -0.2, -Math.PI / 2, Math.PI / 4);
    for (const s of [-1, 1]) {
      add(new THREE.BoxGeometry(0.9, 0.05, 0.35), D, s * 0.45, 0, 0.3, 0, s * 0.5, s * 0.15);
      add(new THREE.ConeGeometry(0.06, 0.6, 4), A, s * 0.85, 0, 0.0, -Math.PI / 2);
    }
    add(new THREE.SphereGeometry(0.2, 6, 5), D, 0, 0.05, 0.45);
  } else if (faction === 'ilithi') {
    const cm = new THREE.MeshStandardMaterial({ color: fc, metalness: 0.1, roughness: 0.1, emissive: fc, emissiveIntensity: 0.5, transparent: true, opacity: 0.85, flatShading: true });
    add(new THREE.OctahedronGeometry(0.45, 0), cm, 0, 0, 0, 0, 0, 0, [0.6, 0.6, 1.6]);
    for (let i = 0; i < 2 + tier; i++) add(new THREE.OctahedronGeometry(0.2 + r() * 0.15, 0), cm, (r() - 0.5) * 1.2, (r() - 0.5) * 0.4, (r() - 0.3) * 1, r(), r(), r(), [0.6, 0.6, 1.4]);
  } else if (faction === 'sarn') {
    add(new THREE.BoxGeometry(0.4, 0.3, 0.5), M, 0, 0, -0.5);
    for (let i = 0; i < 1 + tier; i++) add(new THREE.BoxGeometry(0.55, 0.35, 0.3), i % 2 ? D : M, 0, 0, -0.1 + i * 0.35);
    for (const s of [-1, 1]) add(new THREE.CylinderGeometry(0.1, 0.12, 0.5, 8), A, s * 0.38, 0, 0.3 + tier * 0.15, Math.PI / 2);
  } else if (faction === 'vael') {
    add(new THREE.CylinderGeometry(0.03, 0.12, 1.6, 8), M, 0, 0, 0, Math.PI / 2);
    add(new THREE.TorusGeometry(0.5, 0.05, 8, 32), A, 0, 0, 0.1, 0, 0, 0);
    add(new THREE.TorusGeometry(0.35, 0.03, 8, 32), A, 0, 0, 0.1, Math.PI / 2, 0, 0);
  } else if (faction === 'hollow') {
    add(new THREE.IcosahedronGeometry(0.45, 0), D);
    for (let i = 0; i < 6 + tier * 3; i++) { const sp = add(new THREE.ConeGeometry(0.05, 0.5 + r() * 0.5, 4), A); const v = new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).normalize(); sp.position.copy(v.clone().multiplyScalar(0.45)); sp.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), v); }
  } else { // corsair junk
    add(new THREE.BoxGeometry(0.35, 0.25, 1.1), M);
    for (let i = 0; i < 2 + tier; i++) add(new THREE.BoxGeometry(0.2 + r() * 0.4, 0.1 + r() * 0.2, 0.2 + r() * 0.5), r() < 0.5 ? D : M, (r() - 0.5) * 0.9, (r() - 0.5) * 0.2, (r() - 0.5) * 0.9);
    add(new THREE.CylinderGeometry(0.1, 0.1, 0.5, 6), A, (r() - 0.5) * 0.4, 0, 0.55, Math.PI / 2);
  }
  shipCache.set(key, g);
  return g.clone();
}

// ------------------------------------------------------------------ starbase
function buildBase(b) {
  const g = new THREE.Group(), fc = new THREE.Color(FACTIONS[b.faction]?.color || '#fff');
  const M = mat('#c8ccd4'), A = mat(fc, 1.2), D = mat('#5a5f68');
  const spin = new THREE.Group(); g.add(spin);
  spin.add(new THREE.Mesh(new THREE.SphereGeometry(70, 20, 14), M));
  const ring = new THREE.Mesh(new THREE.TorusGeometry(180, 16, 10, 40), M); ring.rotation.x = Math.PI / 2; spin.add(ring);
  const ring2 = new THREE.Mesh(new THREE.TorusGeometry(180, 4, 6, 40), A); ring2.rotation.x = Math.PI / 2; ring2.position.y = 14; spin.add(ring2);
  for (let i = 0; i < 4; i++) { const sp = new THREE.Mesh(new THREE.BoxGeometry(360, 8, 8), D); sp.rotation.y = i * Math.PI / 4; spin.add(sp); }
  const tower = new THREE.Mesh(new THREE.CylinderGeometry(22, 34, 260, 10), M); spin.add(tower);
  const tip = new THREE.Mesh(new THREE.SphereGeometry(14, 8, 6), A); tip.position.y = 135; spin.add(tip);
  const tip2 = tip.clone(); tip2.position.y = -135; spin.add(tip2);
  const beacon = glowSprite(fc, 160, 0.9); beacon.position.y = 150; g.add(beacon);
  g.userData.spin = spin; g.userData.beacon = beacon;
  return g;
}

// ------------------------------------------------------------------ renderer
export class Renderer {
  constructor(canvas, gal) {
    this.gal = gal;
    this.r = new THREE.WebGLRenderer({ canvas, antialias: true, logarithmicDepthBuffer: true });
    this.r.setPixelRatio(Math.min(2, devicePixelRatio));
    this.r.toneMapping = THREE.ACESFilmicToneMapping; this.r.outputColorSpace = THREE.SRGBColorSpace;
    this.scene = new THREE.Scene(); this.scene.background = new THREE.Color('#02040a');
    this.cam = new THREE.PerspectiveCamera(55, 1, 1, 3e6);
    this.scene.add(new THREE.HemisphereLight('#8ab4ff', '#201810', 0.55));
    this.sun = new THREE.DirectionalLight('#fff', 2.2); this.scene.add(this.sun, this.sun.target);
    this.sky = new THREE.Group(); this.scene.add(this.sky); this.buildSky();
    this.world = new THREE.Group(); this.scene.add(this.world); // bodies
    this.shipLayer = new THREE.Group(); this.scene.add(this.shipLayer);
    this.fx = new THREE.Group(); this.scene.add(this.fx);
    this.bodies = new Map(); // id -> {obj, x, z}
    this.shipObjs = new Map();
    this.torpObjs = new Map();
    this.effects = [];
    this.view = 'chase'; this.yaw = 0; this.pitch = 0.28; this.zoom = 1; this.origin = { x: 0, z: 0 };
    this.buildStreaks();
    this.bodySector = null;
    this.resize();
    addEventListener('resize', () => this.resize());
    // mouse orbit
    let drag = null;
    canvas.addEventListener('pointerdown', e => { drag = { x: e.clientX, y: e.clientY }; canvas.setPointerCapture(e.pointerId); });
    canvas.addEventListener('pointermove', e => { if (!drag) return; this.yaw -= (e.clientX - drag.x) * 0.006; this.pitch = Math.max(-0.2, Math.min(1.45, this.pitch + (e.clientY - drag.y) * 0.004)); drag = { x: e.clientX, y: e.clientY }; });
    canvas.addEventListener('pointerup', () => drag = null);
    canvas.addEventListener('dblclick', () => { this.yaw = 0; this.pitch = 0.28; this.zoom = 1; });
    canvas.addEventListener('wheel', e => { this.zoom = Math.max(0.3, Math.min(12, this.zoom * (e.deltaY > 0 ? 1.12 : 0.89))); e.preventDefault(); }, { passive: false });
  }
  resize() { const c = this.r.domElement, w = c.clientWidth, h = c.clientHeight; if (!w || !h) return; this.r.setSize(w, h, false); this.cam.aspect = w / h; this.cam.updateProjectionMatrix(); }
  buildSky() {
    const N = 6000, pos = new Float32Array(N * 3), col = new Float32Array(N * 3), r = rng(this.gal.seed);
    for (let i = 0; i < N; i++) {
      const u = r() * 2 - 1, t = r() * Math.PI * 2, s = Math.sqrt(1 - u * u), band = r() < 0.5 ? 0.25 : 1; // galactic plane band
      pos.set([s * Math.cos(t) * 900000, u * band * 900000, s * Math.sin(t) * 900000], i * 3);
      const c = new THREE.Color().setHSL(0.55 + r() * 0.2 - (r() < 0.2 ? 0.5 : 0), 0.5, 0.6 + r() * 0.4); col.set([c.r, c.g, c.b], i * 3);
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    this.sky.add(new THREE.Points(g, new THREE.PointsMaterial({ size: 1.6, sizeAttenuation: false, vertexColors: true, depthWrite: false })));
    // nebula backdrop
    const c = document.createElement('canvas'); c.width = 1024; c.height = 512; const x = c.getContext('2d');
    x.fillStyle = '#000'; x.fillRect(0, 0, 1024, 512);
    for (let i = 0; i < 70; i++) {
      const cx = r() * 1024, cy = 256 + (r() - 0.5) * 220, rad = 40 + r() * 160, hue = [200, 260, 320, 20, 180][Math.floor(r() * 5)];
      const gr = x.createRadialGradient(cx, cy, 0, cx, cy, rad); gr.addColorStop(0, `hsla(${hue},70%,45%,0.18)`); gr.addColorStop(1, 'hsla(0,0%,0%,0)');
      x.fillStyle = gr; x.fillRect(cx - rad, cy - rad, rad * 2, rad * 2);
    }
    const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
    const neb = new THREE.Mesh(new THREE.SphereGeometry(1.2e6, 32, 16), new THREE.MeshBasicMaterial({ map: tex, side: THREE.BackSide, depthWrite: false }));
    this.sky.add(neb);
  }
  buildStreaks() {
    const N = 400, pos = new Float32Array(N * 6), r = rng(1);
    this.streakData = [];
    for (let i = 0; i < N; i++) this.streakData.push({ x: (r() - 0.5) * 3000, y: (r() - 0.5) * 1600, z: (r() - 0.5) * 8000 });
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.streaks = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: '#bfe0ff', transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }));
    this.streaks.frustumCulled = false; this.scene.add(this.streaks);
  }
  // rebuild nearby star systems when crossing sectors
  syncBodies(x, z) {
    const [sx, sy] = sectorOf(x, z), key = sx + ',' + sy;
    if (key === this.bodySector) return; this.bodySector = key;
    const want = new Set();
    for (let i = -3; i <= 3; i++) for (let j = -3; j <= 3; j++) {
      const s = this.gal.sector(sx + i, sy + j), near = Math.abs(i) <= 1 && Math.abs(j) <= 1;
      if (!s.star) continue;
      const sid = 'star:' + s.key + (near ? ':n' : ':f'); want.add(sid);
      if (!this.bodies.has(sid)) {
        const g = new THREE.Group(), st = s.star, c = new THREE.Color(st.color);
        if (near) { g.add(new THREE.Mesh(new THREE.SphereGeometry(st.radius, 32, 16), new THREE.MeshBasicMaterial({ color: c.clone().multiplyScalar(1.6) }))); g.add(glowSprite(c, st.radius * 7, 0.9)); g.add(glowSprite('#ffffff', st.radius * 2.6, 0.7)); }
        else g.add(glowSprite(c, st.radius * 5, 0.8));
        this.world.add(g); this.bodies.set(sid, { obj: g, x: st.x, z: st.z, star: true });
      }
      if (!near) continue;
      for (const p of s.planets) {
        want.add(p.id); if (this.bodies.has(p.id)) continue;
        const g = new THREE.Group();
        const m = new THREE.Mesh(new THREE.SphereGeometry(p.radius, 48, 24), new THREE.MeshStandardMaterial({ map: planetTexture(p), roughness: 0.9, metalness: 0, emissive: p.type === 'lava' ? '#ff3000' : '#000', emissiveIntensity: p.type === 'lava' ? 0.4 : 0 }));
        m.rotation.z = 0.3 * (p.tint - 0.5); g.add(m); g.userData.spin = m;
        if (ATMO[p.type]) g.add(atmosphere(ATMO[p.type], p.radius));
        if (p.rings) { const rg = new THREE.Mesh(new THREE.RingGeometry(p.radius * 1.4, p.radius * 2.3, 64), new THREE.MeshBasicMaterial({ color: '#d8c0a0', transparent: true, opacity: 0.45, side: THREE.DoubleSide })); rg.rotation.x = -Math.PI / 2 + 0.35; g.add(rg); }
        this.world.add(g); this.bodies.set(p.id, { obj: g, x: p.x, z: p.z, p });
      }
      if (s.base) { want.add(s.base.id); if (!this.bodies.has(s.base.id)) { const g = buildBase(s.base); this.world.add(g); this.bodies.set(s.base.id, { obj: g, x: s.base.x, z: s.base.z, base: s.base }); } }
    }
    for (const [id, b] of this.bodies) if (!want.has(id)) { this.world.remove(b.obj); this.bodies.delete(id); }
  }
  shipObj(e) {
    let o = this.shipObjs.get(e.id);
    if (o) return o;
    const g = new THREE.Group(), model = buildShip(e.faction, e.cls, e.tier);
    model.scale.setScalar(e.size * 1.6); g.add(model);
    const eng = glowSprite(FACTIONS[e.faction]?.color || '#fff', e.size * 1.2, 0.8); eng.position.z = e.size * 1.1; g.add(eng);
    const sh = new THREE.Mesh(new THREE.SphereGeometry(e.size * 1.5, 24, 12), new THREE.MeshBasicMaterial({ color: FACTIONS[e.faction]?.color || '#9cf', transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }));
    sh.scale.set(1, 0.6, 1.3); g.add(sh);
    o = { g, eng, sh, flash: 0 }; this.shipObjs.set(e.id, o); this.shipLayer.add(g);
    return o;
  }
  // world -> scene coords
  P(x, z, y = 0) { return new THREE.Vector3(x - this.origin.x, y, z - this.origin.z); }
  effect(ev, ents, bodyPos) {
    const posOf = id => { const e = ents.get(id); if (e) return this.P(e.rx, e.rz); const b = bodyPos(id); return b ? this.P(b.x, b.z, 60) : null; };
    if (ev.e === 'phaser') {
      const col = new THREE.Color(FACTIONS[ev.f]?.color || '#f84');
      const beam = new THREE.Mesh(new THREE.CylinderGeometry(4, 4, 1, 6, 1, true), new THREE.MeshBasicMaterial({ color: col, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
      const core = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 1.5, 1, 6, 1, true), new THREE.MeshBasicMaterial({ color: '#fff', transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
      const grp = new THREE.Group(); grp.add(beam, core); this.fx.add(grp);
      this.effects.push({ t: 0, life: 0.4, obj: grp, upd: (k) => {
        const a = posOf(ev.a), b = posOf(ev.b); grp.visible = !!(a && b); if (!a || !b) return;
        const d = b.clone().sub(a), L = d.length();
        grp.position.copy(a).add(d.multiplyScalar(0.5)); grp.scale.set(1 + k, L, 1 + k);
        grp.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
        beam.material.opacity = core.material.opacity = 1 - k;
      } });
    } else if (ev.e === 'hit') {
      const o = this.shipObjs.get(ev.id); if (o && ev.s) o.flash = 1;
      if (!ev.s) this.spark(ev.x, ev.z, '#ffb060', 60);
    } else if (ev.e === 'boom') this.explosion(ev.x, ev.z, ev.size || 50);
    else if (ev.e === 'tboom') this.spark(ev.x, ev.z, '#ff8040', 120);
  }
  spark(x, z, color, size) {
    const s = glowSprite(color, size); s.userData.w = { x, z }; this.fx.add(s);
    this.effects.push({ t: 0, life: 0.5, obj: s, upd: k => { s.position.copy(this.P(x, z)); s.scale.setScalar(size * (1 + k * 2)); s.material.opacity = 1 - k; } });
  }
  explosion(x, z, size) {
    const N = 120, pos = new Float32Array(N * 3), vel = [];
    for (let i = 0; i < N; i++) { const v = new THREE.Vector3(Math.random() - 0.5, (Math.random() - 0.5) * 0.6, Math.random() - 0.5).normalize().multiplyScalar(size * (2 + Math.random() * 6)); vel.push(v); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const pts = new THREE.Points(g, new THREE.PointsMaterial({ color: '#ffc080', size: size * 0.25, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, map: glowTex }));
    const fire = glowSprite('#ffa040', size * 3), flash = glowSprite('#ffffff', size * 6);
    const grp = new THREE.Group(); grp.add(pts, fire, flash); this.fx.add(grp);
    this.effects.push({ t: 0, life: 1.8, obj: grp, upd: (k, t) => {
      grp.position.copy(this.P(x, z));
      for (let i = 0; i < N; i++) { pos[i * 3] = vel[i].x * t; pos[i * 3 + 1] = vel[i].y * t; pos[i * 3 + 2] = vel[i].z * t; }
      g.attributes.position.needsUpdate = true;
      pts.material.opacity = 1 - k; fire.scale.setScalar(size * (3 + k * 8)); fire.material.opacity = (1 - k) * 0.9; flash.material.opacity = Math.max(0, 1 - k * 5);
    } });
  }
  render(dt, ents, me, torps, targetId) {
    const now = performance.now() / 1000;
    if (me) { this.origin.x = me.rx; this.origin.z = me.rz; this.syncBodies(me.rx, me.rz); }
    // bodies
    for (const b of this.bodies.values()) {
      b.obj.position.set(b.x - this.origin.x, 0, b.z - this.origin.z);
      if (b.obj.userData.spin) b.obj.userData.spin.rotation.y += dt * (b.base ? 0.05 : 0.02);
      if (b.obj.userData.beacon) b.obj.userData.beacon.material.opacity = 0.4 + 0.6 * (Math.sin(now * 3) > 0 ? 1 : 0);
    }
    // sun direction from the local star
    const [sx, sy] = sectorOf(this.origin.x, this.origin.z), st = this.gal.sector(sx, sy).star;
    if (st) { this.sun.position.set(st.x - this.origin.x, 400, st.z - this.origin.z); this.sun.color.set(st.color); } else this.sun.position.set(1, 1, 1);
    this.sun.target.position.set(0, 0, 0);
    // ships
    const seen = new Set();
    for (const e of ents.values()) {
      seen.add(e.id);
      const o = this.shipObj(e);
      o.g.position.set(e.rx - this.origin.x, 0, e.rz - this.origin.z);
      o.g.rotation.y = -e.rh;
      o.g.children[0].rotation.z = Math.max(-0.5, Math.min(0.5, (e.bank || 0)));
      if (e.faction === 'hollow') o.g.children[0].rotation.x += dt * 0.5;
      o.eng.material.opacity = 0.3 + Math.min(1, e.speed / 200) * 0.7;
      o.flash = Math.max(0, o.flash - dt * 2.5);
      o.sh.material.opacity = o.flash * 0.6 + (e.shieldsUp ? 0.04 : 0);
      o.g.visible = !(e.warp > 2 && e !== me);
    }
    for (const [id, o] of this.shipObjs) if (!seen.has(id)) { this.shipLayer.remove(o.g); this.shipObjs.delete(id); }
    // torpedoes
    const ts = new Set();
    for (const t of torps) {
      ts.add(t.id); let o = this.torpObjs.get(t.id);
      if (!o) { o = glowSprite(FACTIONS[t.f]?.color || '#f80', 90); o.add(glowSprite('#ffffff', 0.4)); this.fx.add(o); this.torpObjs.set(t.id, o); }
      o.position.set(t.rx - this.origin.x, 0, t.rz - this.origin.z); o.material.rotation = now * 8;
      o.scale.setScalar(80 + Math.sin(now * 30) * 20);
    }
    for (const [id, o] of this.torpObjs) if (!ts.has(id)) { this.fx.remove(o); this.torpObjs.delete(id); }
    // effects
    this.effects = this.effects.filter(f => { f.t += dt; const k = Math.min(1, f.t / f.life); f.upd(k, f.t); if (k >= 1) { this.fx.remove(f.obj); return false; } return true; });
    // camera
    const size = me ? me.size : 50;
    const h = me ? me.rh : 0;
    const tgt = targetId && ents.get(targetId);
    let camPos, look;
    if (this.view === 'tactical') {
      const d = 6000 * this.zoom; camPos = new THREE.Vector3(0, d, d * 0.02); look = new THREE.Vector3();
    } else if (this.view === 'target' && tgt) {
      const dx = tgt.rx - this.origin.x, dz = tgt.rz - this.origin.z, a = Math.atan2(dx, -dz), d = size * 7 * this.zoom;
      camPos = new THREE.Vector3(-Math.sin(a) * d, size * 2.5 * this.zoom, Math.cos(a) * d); look = new THREE.Vector3(dx, 0, dz);
    } else {
      const a = h + this.yaw + (this.view === 'rear' ? Math.PI : 0), d = size * 9 * this.zoom * (this.view === 'cinematic' ? 2.2 : 1);
      camPos = new THREE.Vector3(-Math.sin(a) * d * Math.cos(this.pitch), d * Math.sin(this.pitch) + size, Math.cos(a) * d * Math.cos(this.pitch));
      look = new THREE.Vector3(Math.sin(h) * size * 3, 0, -Math.cos(h) * size * 3);
      if (this.view === 'rear') look.set(0, 0, 0);
    }
    this.cam.position.lerp(camPos, Math.min(1, dt * 6)); this.cam.lookAt(look);
    this.sky.position.copy(this.cam.position);
    // warp streaks
    const wv = me ? Math.min(1, Math.max(0, (me.speed - 1500) / 9000)) : 0;
    this.streaks.material.opacity = wv * 0.9;
    if (wv > 0) {
      const pa = this.streaks.geometry.attributes.position.array, fx = Math.sin(h), fz = -Math.cos(h), rx = Math.cos(h), rz = Math.sin(h);
      const len = 200 + wv * 1800, mv = me.speed * dt * 0.15;
      this.streakData.forEach((s, i) => {
        s.z += mv; if (s.z > 4000) s.z -= 8000;
        const bx = rx * s.x - fx * s.z, bz = rz * s.x - fz * s.z;
        pa.set([bx, s.y, bz, bx - fx * len, s.y, bz - fz * len], i * 6);
      });
      this.streaks.geometry.attributes.position.needsUpdate = true;
    }
    this.r.render(this.scene, this.cam);
  }
  project(x, z, y = 0) {
    const v = this.P(x, z, y).project(this.cam), c = this.r.domElement;
    if (v.z > 1) return null;
    return { x: (v.x * 0.5 + 0.5) * c.clientWidth, y: (-v.y * 0.5 + 0.5) * c.clientHeight };
  }
}
