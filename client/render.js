// Three.js viewscreen. Floating origin: everything is drawn relative to our own ship,
// so the galaxy can be millions of units wide without float jitter.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { FXAAShader } from 'three/addons/shaders/FXAAShader.js';
const ScrubShader = {
  uniforms: { tDiffuse: { value: null } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
  fragmentShader: `uniform sampler2D tDiffuse; varying vec2 vUv;
    void main(){ vec4 c=texture2D(tDiffuse,vUv);
      if (any(isnan(c)) || any(isinf(c))) c=vec4(0.,0.,0.,1.);
      gl_FragColor=vec4(clamp(c.rgb,0.0,48.0),clamp(c.a,0.0,1.0)); }`,
};
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { FACTIONS, sectorOf, hash3, rng, strHash, orbitPoint } from '/shared/galaxy.js';

// ------------------------------------------------------------------ shared textures
const canvasTex = (w, h, draw, srgb = true) => { const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h); const t = new THREE.CanvasTexture(c); if (srgb) t.colorSpace = THREE.SRGBColorSpace; return t; };
const glowTex = canvasTex(128, 128, (g) => {
  const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.18, 'rgba(255,255,255,0.75)'); gr.addColorStop(0.45, 'rgba(255,255,255,0.16)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
}, false);
const flareTex = canvasTex(256, 32, (g) => { // anamorphic streak
  const gr = g.createLinearGradient(0, 0, 256, 0); gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(0.5, 'rgba(255,255,255,1)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 12, 256, 8); const v = g.createRadialGradient(128, 16, 0, 128, 16, 16); v.addColorStop(0, 'rgba(255,255,255,0.8)'); v.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = v; g.fillRect(96, 0, 64, 32);
}, false);
const fireTex = canvasTex(128, 128, (g) => { // lumpy fireball
  const r = rng(7);
  for (let i = 0; i < 26; i++) { const x = 64 + (r() - 0.5) * 60, y = 64 + (r() - 0.5) * 60, rad = 14 + r() * 34, gr = g.createRadialGradient(x, y, 0, x, y, rad); gr.addColorStop(0, 'rgba(255,240,200,0.55)'); gr.addColorStop(0.5, 'rgba(255,140,40,0.25)'); gr.addColorStop(1, 'rgba(120,20,0,0)'); g.fillStyle = gr; g.fillRect(0, 0, 128, 128); }
}, false);
const sprite = (tex, color, size, opacity = 1) => { const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, color, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity })); s.scale.setScalar(size); return s; };
const glowSprite = (color, size, opacity = 1) => sprite(glowTex, color, size, opacity);
for (const t of [glowTex, flareTex, fireTex]) t.userData.shared = true;

// Geometry reused by every planet, star, beam and debris chunk (scaled per instance) instead of rebuilt each time.
const shared = g => { g.userData.shared = true; return g; };
const GEO = {
  sphere64: shared(new THREE.SphereGeometry(1, 64, 32)), sphere48: shared(new THREE.SphereGeometry(1, 48, 24)), sphere32: shared(new THREE.SphereGeometry(1, 32, 16)),
  beam: shared(new THREE.CylinderGeometry(1, 1, 1, 8, 1, true)), box: shared(new THREE.BoxGeometry(1, 1, 1)), ring: shared(new THREE.RingGeometry(0.8, 1, 64)),
  loot: shared(new THREE.OctahedronGeometry(14, 0)),
  circle: shared(new THREE.BufferGeometry().setFromPoints(Array.from({ length: 160 }, (_, i) => new THREE.Vector3(Math.cos(i / 160 * Math.PI * 2), 0, Math.sin(i / 160 * Math.PI * 2))))),
};
const orbitLineMat = new THREE.LineBasicMaterial({ color: '#5d86b8', transparent: true, opacity: 0.16, depthWrite: false }); orbitLineMat.userData.shared = true;
// Free GPU buffers for anything we created per-instance. Shared geometry, materials and textures are
// flagged and skipped; sprites share one internal geometry inside three.js, so theirs is never touched.
function disposeTree(root) {
  root.traverse(o => {
    if (o.geometry && !o.isSprite && !o.geometry.userData.shared) o.geometry.dispose();
    for (const m of Array.isArray(o.material) ? o.material : o.material ? [o.material] : []) {
      if (m.userData.shared) continue;
      if (m.map?.userData.own) m.map.dispose();
      m.dispose();
    }
  });
}

// ------------------------------------------------------------------ noise for procedural textures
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
const fbm = (n, x, y, z, oct = 4) => { let v = 0, a = 1, f = 1, t = 0; for (let o = 0; o < oct; o++) { v += n(x * f, y * f, z * f) * a; t += a; a *= 0.5; f *= 2.07; } return v / t; };
const PAL = {
  terran: [[0.0, '#0e2f6a'], [0.47, '#1d5fa8'], [0.5, '#d8c890'], [0.54, '#3f8a3a'], [0.68, '#2c5e2a'], [0.8, '#7a6a4a'], [0.9, '#f4f4f4']],
  ocean: [[0, '#061a40'], [0.6, '#1a4d9a'], [0.68, '#2e7fc0'], [0.72, '#d9d0a0'], [0.78, '#3a8a50'], [1, '#e8f4ff']],
  jungle: [[0, '#1d4a6a'], [0.35, '#2a6a8a'], [0.4, '#2a7a2a'], [0.7, '#1a4a18'], [1, '#6a8a30']],
  desert: [[0, '#7a4a22'], [0.4, '#c89050'], [0.6, '#e0b070'], [0.8, '#a06a3a'], [1, '#f0d8a8']],
  ice: [[0, '#7aa0c0'], [0.5, '#d0e4f4'], [0.8, '#ffffff'], [1, '#b0d0f0']],
  barren: [[0, '#2e2c2a'], [0.5, '#6a6560'], [0.8, '#8a8580'], [1, '#aaa5a0']],
  lava: [[0, '#140804'], [0.45, '#2a1510'], [0.53, '#ff4a10'], [0.58, '#ffb030'], [0.66, '#2a1510'], [1, '#100805']],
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
// Planet maps are built by a small worker pool (see planetWorker.js). Until they arrive a planet wears
// 1x1 placeholder maps of the same kinds, so swapping the real ones in never forces a shader recompile.
const pxTex = css => { const t = canvasTex(1, 1, g => { g.fillStyle = css; g.fillRect(0, 0, 1, 1); }); t.userData.shared = true; return t; };
const BLANK = { white: pxTex('#ffffff'), black: pxTex('#000000'), clear: pxTex('rgba(255,255,255,0)') };
const texCache = new Map(); // planet id -> {map, clouds, lights}, kept in LRU order
const texWanted = new Map(); // planet id -> planet, waiting for a worker
const texBusy = new Set();
let workers = null;
function texWorkers(onDone) {
  if (workers) return workers;
  const n = Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 4) - 2));
  workers = Array.from({ length: n }, () => {
    const w = new Worker(new URL('./planetWorker.js', import.meta.url), { type: 'module' });
    w.onmessage = e => { w.job = null; onDone(e.data); };
    w.onerror = e => { console.error('planet worker', e.message); if (w.job) { texBusy.delete(w.job); w.job = null; } };
    return w;
  });
  return workers;
}
function texFromPixels(arr, W, H) {
  if (!arr) return null;
  const c = document.createElement('canvas'); c.width = W; c.height = H; c.getContext('2d').putImageData(new ImageData(arr, W, H), 0, 0);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
}
const ATMO = { terran: '#6ab8ff', ocean: '#5aa0ff', jungle: '#8aff9a', desert: '#ffc890', ice: '#c8e8ff', gas: '#ffd8a8', lava: '#ff6030' };
function atmosphere(color, r) {
  const m = new THREE.ShaderMaterial({
    uniforms: { c: { value: new THREE.Color(color) } }, transparent: true, blending: THREE.AdditiveBlending, side: THREE.BackSide, depthWrite: false,
    vertexShader: 'varying vec3 n; varying vec3 v; void main(){ n=normalize(normalMatrix*normal); vec4 mv=modelViewMatrix*vec4(position,1.); v=normalize(-mv.xyz); gl_Position=projectionMatrix*mv; }',
    fragmentShader: 'uniform vec3 c; varying vec3 n; varying vec3 v; void main(){ float d=clamp(abs(dot(normalize(n),normalize(v))),0.0,1.0); float f=pow(1.0-d,2.2); gl_FragColor=vec4(c*1.4, f); }',
  });
  const o = new THREE.Mesh(GEO.sphere48, m); o.scale.setScalar(r * 1.1); return o;
}
function starMaterial(color) {
  return new THREE.ShaderMaterial({
    uniforms: { c: { value: new THREE.Color(color) }, t: { value: 0 } },
    vertexShader: 'varying vec3 p; varying vec3 n; varying vec3 v; void main(){ p=position; n=normalize(normalMatrix*normal); vec4 mv=modelViewMatrix*vec4(position,1.); v=normalize(-mv.xyz); gl_Position=projectionMatrix*mv; }',
    fragmentShader: `uniform vec3 c; uniform float t; varying vec3 p; varying vec3 n; varying vec3 v;
      float h(vec3 q){ return fract(sin(dot(q, vec3(12.9898,78.233,45.164)))*43758.5453); }
      float ns(vec3 q){ vec3 i=floor(q), f=fract(q); f=f*f*(3.-2.*f);
        return mix(mix(mix(h(i),h(i+vec3(1,0,0)),f.x),mix(h(i+vec3(0,1,0)),h(i+vec3(1,1,0)),f.x),f.y),mix(mix(h(i+vec3(0,0,1)),h(i+vec3(1,0,1)),f.x),mix(h(i+vec3(0,1,1)),h(i+vec3(1,1,1)),f.x),f.y),f.z); }
      void main(){ vec3 q=normalize(p)*6.0; float g=ns(q+t*0.15)*0.5+ns(q*2.3-t*0.2)*0.3+ns(q*5.1+t*0.3)*0.2;
        float limb=pow(clamp(abs(dot(normalize(n),normalize(v))),0.0,1.0),0.45); vec3 col=c*(0.9+g*0.9)*(0.55+0.65*limb)+vec3(1.)*pow(g,4.)*0.6; gl_FragColor=vec4(col*1.15,1.); }`,
  });
}

// ------------------------------------------------------------------ hull materials
const hullMats = new Map();
function hullMaterials(faction) {
  if (hullMats.has(faction)) return hullMats.get(faction);
  const fc = FACTIONS[faction]?.color || '#888';
  const base = { accord: '#a9b4c2', khoss: '#6a3424', ilithi: '#9a80e8', sarn: '#8c6c3c', vael: '#eef0ff', corsair: '#5c5a58', hollow: '#1c2a24' }[faction] || '#888';
  const r = rng(strHash(faction));
  const albedo = canvasTex(512, 512, (g, W, H) => {
    g.fillStyle = base; g.fillRect(0, 0, W, H);
    for (let i = 0; i < 260; i++) { // plating panels with dark seams
      const x = r() * W, y = r() * H, w = 12 + r() * 70, h = 8 + r() * 40, k = 0.88 + r() * 0.18;
      const c = new THREE.Color(base).multiplyScalar(k); g.fillStyle = '#' + c.getHexString(); g.fillRect(x, y, w, h);
      g.strokeStyle = 'rgba(0,0,0,0.35)'; g.lineWidth = 1; g.strokeRect(x + 0.5, y + 0.5, w, h);
    }
    for (let i = 0; i < 40; i++) { g.fillStyle = `rgba(0,0,0,${r() * 0.08})`; g.fillRect(r() * W, r() * H, r() * 120, 2 + r() * 6); }
    g.fillStyle = fc; g.globalAlpha = 0.85; g.fillRect(0, H * 0.46, W, 10); g.fillRect(0, H * 0.505, W, 3); g.globalAlpha = 1;
  });
  const lights = canvasTex(512, 512, (g, W) => {
    g.fillStyle = '#000'; g.fillRect(0, 0, W, W);
    for (let row = 0; row < 7; row++) { const y = 60 + row * 62 + r() * 10; for (let x = 0; x < W; x += 9) if (r() < 0.55) { g.fillStyle = r() < 0.15 ? '#9fd8ff' : '#ffd9a0'; g.fillRect(x, y, 4, 3); } }
  });
  albedo.anisotropy = 4;
  const m = {
    hull: new THREE.MeshStandardMaterial({ map: albedo, emissiveMap: lights, emissive: '#ffffff', emissiveIntensity: 0.9, metalness: 0.6, roughness: 0.45, envMapIntensity: 0.25 }),
    dark: new THREE.MeshStandardMaterial({ color: new THREE.Color(base).multiplyScalar(0.35), metalness: 0.7, roughness: 0.35, envMapIntensity: 0.6 }),
    glow: new THREE.MeshStandardMaterial({ color: fc, emissive: fc, emissiveIntensity: 2.2, metalness: 0, roughness: 0.3 }),
    engine: new THREE.MeshStandardMaterial({ color: '#fff', emissive: faction === 'khoss' || faction === 'corsair' ? '#ff7a30' : faction === 'hollow' ? '#3dffb0' : '#6fd4ff', emissiveIntensity: 3 }),
    window: new THREE.MeshStandardMaterial({ color: '#111', emissive: '#bfe8ff', emissiveIntensity: 2.2, metalness: 0.2, roughness: 0.1 }),
    crystal: new THREE.MeshPhysicalMaterial({ color: fc, emissive: fc, emissiveIntensity: 0.6, metalness: 0, roughness: 0.05, transparent: true, opacity: 0.9, flatShading: true }),
  };
  for (const k in m) m[k].userData.shared = true;
  hullMats.set(faction, m); return m;
}

// ------------------------------------------------------------------ procedural ships
// Each builder returns a group ~2 units long, nose toward -Z, with hardpoints for engines, lights and trails.
const shipCache = new Map();
function lathe(profile, seg = 28) { const g = new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), seg); g.rotateX(-Math.PI / 2); return g; }
function wingGeo(pts, depth = 0.035, mirror = false) {
  const sh = new THREE.Shape(); pts.forEach(([x, z], i) => { const X = mirror ? -x : x; i ? sh.lineTo(X, z) : sh.moveTo(X, z); });
  const g = new THREE.ExtrudeGeometry(sh, { depth, bevelEnabled: true, bevelThickness: 0.012, bevelSize: 0.012, bevelSegments: 2 });
  g.rotateX(Math.PI / 2); g.translate(0, depth / 2, 0); return g;
}
function buildWayfarer(tier) {
  const M = hullMaterials('accord'), g = new THREE.Group(), hp = { engines: [], lights: [], trails: [] };
  const add = (geo, m, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) => { const o = new THREE.Mesh(geo, m); o.position.set(x, y, z); o.rotation.set(rx, ry, rz); g.add(o); return o; };
  // primary hull: a long flattened teardrop
  const hull = add(lathe([[0, -0.92], [0.13, -0.9], [0.2, -0.7], [0.25, -0.3], [0.24, 0.1], [0.19, 0.5], [0.1, 0.85], [0.03, 1.06], [0, 1.1]]), M.hull);
  hull.scale.set(1, 0.5, 1);
  add(new THREE.BoxGeometry(0.08, 0.06, 1.2), M.dark, 0, -0.1, 0.05); // keel
  const spine = add(lathe([[0, -0.4], [0.07, -0.35], [0.08, 0.2], [0.04, 0.45], [0, 0.5]], 12), M.hull, 0, 0.1, 0.25); spine.scale.set(0.9, 0.6, 1);
  const dome = add(new THREE.SphereGeometry(0.13, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2), M.hull, 0, 0.08, -0.22); dome.scale.set(1, 0.55, 1.7);
  add(new THREE.BoxGeometry(0.12, 0.018, 0.02), M.window, 0, 0.125, -0.42); // bridge windows
  const def = add(new THREE.CylinderGeometry(0.06, 0.08, 0.03, 20), M.glow, 0, -0.05, -0.55, Math.PI / 2 - 0.35); def.scale.set(1, 1, 0.6); // deflector
  hp.lights.push({ pos: [0, -0.05, -0.62], color: '#7fd8ff', size: 0.35, steady: true });
  const span = tier === 1 ? 0.55 : 0.78 + (tier - 2) * 0.08;
  const wing = [[0, -0.05], [span, 0.32], [span + 0.04, 0.58], [0, 0.55]];
  add(wingGeo(wing), M.hull, 0, -0.02, 0); add(wingGeo(wing, 0.035, true), M.hull, 0, -0.02, 0);
  if (tier >= 2) for (const sx of tier >= 4 ? [-1, 1, -0.55, 0.55] : [-1, 1]) { // wingtip nacelles with warp coils
    const x = sx * span, y = Math.abs(sx) < 1 ? -0.12 : 0.03, zc = 0.4;
    const nac = add(new THREE.CapsuleGeometry(0.06, 0.62, 6, 14), M.hull, x, y, zc, Math.PI / 2); nac.scale.set(1, 1, 0.85);
    add(new THREE.BoxGeometry(0.018, 0.025, 0.5), M.glow, x + 0.055, y, zc - 0.02);
    add(new THREE.BoxGeometry(0.018, 0.025, 0.5), M.glow, x - 0.055, y, zc - 0.02);
    add(new THREE.CircleGeometry(0.045, 16), M.engine, x, y, zc + 0.37);
    hp.engines.push([x, y, zc + 0.4, 0.5]); hp.trails.push([x, y, zc + 0.4]);
    if (Math.abs(sx) === 1) hp.lights.push({ pos: [x + sx * 0.06, y, zc - 0.1], color: sx < 0 ? '#ff3030' : '#30ff60', size: 0.22, blink: 1.2 });
  }
  const halo = new THREE.Group(); g.add(halo); halo.position.set(0, 0, 0.72); // warp halo around the stern
  halo.add(new THREE.Mesh(new THREE.TorusGeometry(0.33, 0.028, 10, 48), M.dark));
  const coil = new THREE.Mesh(new THREE.TorusGeometry(0.33, 0.012, 6, 48), M.glow); coil.position.z = -0.022; halo.add(coil);
  if (tier >= 3) { const h2 = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.014, 6, 48), M.glow); h2.position.z = 0.08; halo.add(h2); }
  for (let i = 0; i < 4; i++) { const a = i * Math.PI / 2 + Math.PI / 4, st = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.3, 0.02), M.dark); st.rotation.z = a; st.position.set(Math.cos(a) * 0.17, Math.sin(a) * 0.17, 0); halo.add(st); }
  g.userData.halo = halo;
  add(new THREE.CylinderGeometry(0.1, 0.13, 0.12, 20, 1, true), M.dark, 0, 0, 0.93, Math.PI / 2); // impulse engine
  add(new THREE.CircleGeometry(0.1, 20), M.engine, 0, 0, 0.99);
  hp.engines.push([0, 0, 1.02, 0.45]); hp.trails.push([0, 0, 1.0]);
  hp.lights.push({ pos: [0, 0.2, 0.55], color: '#ffffff', size: 0.2, strobe: 1.6 });
  g.userData.hp = hp;
  return g;
}
function buildShipModel(faction, cls, tier) {
  if (faction === 'accord') return buildWayfarer(tier);
  const r = rng(strHash(faction + cls)), M = hullMaterials(faction), g = new THREE.Group(), hp = { engines: [], lights: [], trails: [] };
  const add = (geo, m, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, s) => { const o = new THREE.Mesh(geo, m); o.position.set(x, y, z); o.rotation.set(rx, ry, rz); if (s) o.scale.set(...s); g.add(o); return o; };
  if (faction === 'khoss') { // predatory blade hull with forward-swept claws
    add(lathe([[0, -0.8], [0.18, -0.7], [0.22, -0.1], [0.14, 0.5], [0.04, 0.95], [0, 1.1]], 6), M.hull, 0, 0, 0, 0, 0, 0, [1, 0.45, 1]);
    for (const s of [-1, 1]) {
      add(wingGeo([[0, 0.2], [0.85, -0.25], [0.95, -0.1], [0.2, 0.55]], 0.04, s < 0), M.dark);
      add(new THREE.ConeGeometry(0.05, 0.55, 5), M.glow, s * 0.9, 0, -0.35, -Math.PI / 2);
      hp.engines.push([s * 0.3, 0, 0.62, 0.45]); hp.trails.push([s * 0.3, 0, 0.6]);
    }
    add(new THREE.SphereGeometry(0.16, 8, 6), M.dark, 0, 0.06, 0.45, 0, 0, 0, [1, 0.6, 1.3]);
  } else if (faction === 'ilithi') {
    add(new THREE.OctahedronGeometry(0.45, 0), M.crystal, 0, 0, 0, 0, 0, 0, [0.6, 0.6, 1.8]);
    for (let i = 0; i < 2 + tier * 2; i++) add(new THREE.OctahedronGeometry(0.15 + r() * 0.15, 0), M.crystal, (r() - 0.5) * 1.3, (r() - 0.5) * 0.5, (r() - 0.3) * 1.1, r(), r(), r(), [0.6, 0.6, 1.5]);
    add(new THREE.OctahedronGeometry(0.12, 0), M.glow);
    hp.engines.push([0, 0, 0.8, 0.6]); hp.trails.push([0, 0, 0.8]);
  } else if (faction === 'sarn') {
    add(lathe([[0, -0.3], [0.2, -0.25], [0.24, 0.1], [0.18, 0.3], [0, 0.35]], 10), M.hull, 0, 0.05, -0.55, 0, 0, 0, [1, 0.8, 1]);
    for (let i = 0; i < 1 + tier; i++) { add(new THREE.BoxGeometry(0.52, 0.34, 0.28), i % 2 ? M.dark : M.hull, 0, 0, -0.12 + i * 0.32); add(new THREE.BoxGeometry(0.54, 0.04, 0.3), M.glow, 0, 0.19, -0.12 + i * 0.32); }
    for (const s of [-1, 1]) { add(new THREE.CylinderGeometry(0.1, 0.13, 0.5, 12), M.hull, s * 0.38, 0, 0.25 + tier * 0.15, Math.PI / 2); hp.engines.push([s * 0.38, 0, 0.52 + tier * 0.15, 0.5]); hp.trails.push([s * 0.38, 0, 0.5 + tier * 0.15]); }
  } else if (faction === 'vael') {
    add(lathe([[0, -1], [0.05, -0.6], [0.12, 0], [0.05, 0.6], [0, 1]], 16), M.hull);
    add(new THREE.TorusGeometry(0.55, 0.035, 10, 48), M.glow, 0, 0, 0.1);
    add(new THREE.TorusGeometry(0.38, 0.025, 10, 48), M.glow, 0, 0, 0.1, Math.PI / 2);
    hp.engines.push([0, 0, 1, 0.6]); hp.trails.push([0, 0, 1]);
  } else if (faction === 'hollow') {
    add(new THREE.IcosahedronGeometry(0.45, 1), M.dark);
    for (let i = 0; i < 8 + tier * 4; i++) { const sp = add(new THREE.ConeGeometry(0.04, 0.4 + r() * 0.6, 4), i % 3 ? M.dark : M.glow); const v = new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).normalize(); sp.position.copy(v.clone().multiplyScalar(0.45)); sp.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), v); }
    add(new THREE.SphereGeometry(0.16, 12, 8), M.glow);
  } else { // corsair: welded-together junk
    add(new THREE.BoxGeometry(0.36, 0.24, 1.1), M.hull);
    for (let i = 0; i < 3 + tier; i++) add(new THREE.BoxGeometry(0.15 + r() * 0.4, 0.08 + r() * 0.2, 0.2 + r() * 0.5), r() < 0.5 ? M.dark : M.hull, (r() - 0.5) * 1, (r() - 0.5) * 0.25, (r() - 0.5) * 0.9, 0, (r() - 0.5) * 0.4);
    add(new THREE.BoxGeometry(0.4, 0.03, 0.03), M.glow, 0, 0.13, -0.3);
    for (const s of [-1, 1]) { add(new THREE.CylinderGeometry(0.09, 0.09, 0.45, 8), M.dark, s * 0.2, 0, 0.6, Math.PI / 2); hp.engines.push([s * 0.2, 0, 0.84, 0.45]); hp.trails.push([s * 0.2, 0, 0.82]); }
  }
  if (faction !== 'hollow') hp.lights.push({ pos: [0, 0.18, 0.2], color: '#ff4040', size: 0.18, blink: 1.7 });
  g.userData.hp = hp;
  return g;
}
function cloneShip(faction, cls, tier) {
  const key = faction + cls + tier;
  if (!shipCache.has(key)) { const m = buildShipModel(faction, cls, tier); m.traverse(o => { if (o.geometry) o.geometry.userData.shared = true; }); shipCache.set(key, m); }
  const src = shipCache.get(key), g = src.clone();
  g.userData = { hp: src.userData.hp, halo: src.userData.halo ? g.children[src.children.indexOf(src.userData.halo)] : null };
  return g;
}

// ------------------------------------------------------------------ starbase
function buildBase(b) {
  const g = new THREE.Group(), M = hullMaterials(b.faction), fc = FACTIONS[b.faction]?.color || '#fff';
  const spin = new THREE.Group(); g.add(spin);
  const core = new THREE.Mesh(lathe([[0, -140], [30, -130], [42, -60], [75, -20], [80, 10], [60, 40], [34, 90], [22, 150], [0, 160]], 32), M.hull); core.rotation.x = Math.PI / 2; spin.add(core);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(190, 18, 14, 72), M.hull); ring.rotation.x = Math.PI / 2; spin.add(ring);
  const ringGlow = new THREE.Mesh(new THREE.TorusGeometry(190, 4, 6, 72), M.glow); ringGlow.rotation.x = Math.PI / 2; ringGlow.position.y = 17; spin.add(ringGlow);
  const ring2 = new THREE.Mesh(new THREE.TorusGeometry(120, 7, 8, 60), M.dark); ring2.rotation.x = Math.PI / 2; ring2.position.y = -50; spin.add(ring2);
  for (let i = 0; i < 6; i++) { const sp = new THREE.Mesh(new THREE.BoxGeometry(380, 9, 12), M.dark); sp.rotation.y = i * Math.PI / 6; spin.add(sp); }
  for (let i = 0; i < 4; i++) { const pod = new THREE.Mesh(new THREE.CapsuleGeometry(14, 40, 4, 12), M.hull); const a = i * Math.PI / 2; pod.position.set(Math.cos(a) * 190, -26, Math.sin(a) * 190); spin.add(pod); }
  const bay = new THREE.Mesh(new THREE.CylinderGeometry(26, 26, 6, 24), M.window); bay.position.y = -140; spin.add(bay);
  const lights = [];
  for (let i = 0; i < 16; i++) { const a = i / 16 * Math.PI * 2, s = glowSprite(i % 2 ? '#ffffff' : fc, 26, 0.9); s.position.set(Math.cos(a) * 208, 0, Math.sin(a) * 208); spin.add(s); lights.push(s); }
  const beacon = glowSprite(fc, 190, 0.9); beacon.position.y = 175; g.add(beacon);
  g.userData.spin = spin; g.userData.beacon = beacon; g.userData.lights = lights;
  return g;
}

// ------------------------------------------------------------------ shield bubble: fresnel rim + directional impact spot
function shieldMaterial(color) {
  return new THREE.ShaderMaterial({
    uniforms: { c: { value: new THREE.Color(color) }, a: { value: 0 }, up: { value: 0 }, hit: { value: new THREE.Vector3(0, 0, 1) }, hs: { value: 0 } },
    transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
    vertexShader: 'varying vec3 nw; varying vec3 vw; void main(){ nw=normalize(mat3(modelMatrix)*normal); vec4 w=modelMatrix*vec4(position,1.); vw=normalize(cameraPosition-w.xyz); gl_Position=projectionMatrix*viewMatrix*w; }',
    fragmentShader: `uniform vec3 c; uniform float a; uniform float up; uniform vec3 hit; uniform float hs; varying vec3 nw; varying vec3 vw;
      void main(){ vec3 N=normalize(nw); float rim=pow(clamp(1.0-abs(dot(N,normalize(vw))),0.0,1.0),2.5); vec3 H=length(hit)>1e-4?normalize(hit):vec3(0.,0.,1.); float spot=pow(max(dot(N,H),0.0),10.0)*hs;
        float alpha=rim*(a*0.9+up*0.12)+spot*1.6; gl_FragColor=vec4(c*(1.0+spot*2.0),alpha); }`,
  });
}

// ------------------------------------------------------------------ renderer
export class Renderer {
  constructor(canvas, gal) {
    this.gal = gal;
    this.r = new THREE.WebGLRenderer({ canvas, antialias: false, logarithmicDepthBuffer: true, powerPreference: 'high-performance' });
    this.r.setPixelRatio(Math.min(1.5, devicePixelRatio));
    this.r.toneMapping = THREE.ACESFilmicToneMapping; this.r.toneMappingExposure = 1.05; this.r.outputColorSpace = THREE.SRGBColorSpace;
    this.scene = new THREE.Scene(); this.scene.background = new THREE.Color('#010208');
    const pm = new THREE.PMREMGenerator(this.r); this.scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
    this.cam = new THREE.PerspectiveCamera(55, 1, 1, 3e6); this.fov = 55;
    this.scene.add(new THREE.HemisphereLight('#6d8fd0', '#140c08', 0.25));
    this.sun = new THREE.DirectionalLight('#fff', 1.35); this.scene.add(this.sun, this.sun.target);
    this.flash = new THREE.PointLight('#ffb070', 0, 4000, 1.5); this.scene.add(this.flash); this.flashLife = 0;
    this.sky = new THREE.Group(); this.scene.add(this.sky); this.buildSky();
    this.world = new THREE.Group(); this.scene.add(this.world);
    this.shipLayer = new THREE.Group(); this.scene.add(this.shipLayer);
    this.fx = new THREE.Group(); this.scene.add(this.fx);
    this.bodies = new Map(); this.shipObjs = new Map(); this.torpObjs = new Map(); this.lootObjs = new Map(); this.effects = [];
    this.view = 'chase'; this.yaw = 0; this.pitch = 0.22; this.zoom = 1; this.origin = { x: 0, y: 0, z: 0 }; this.shake = 0; this.time = 0;
    this.buildStreaks(); this.buildDust();
    this.bodySector = null;
    this.post = true;
    // post-processing: bloom makes every emissive surface, beam and star glow
    this.composer = new EffectComposer(this.r, new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType }));
    this.composer.addPass(new RenderPass(this.scene, this.cam));
    this.composer.addPass(new ShaderPass(ScrubShader));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(512, 512), 0.75, 0.45, 1.15); this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
    this.fxaa = new ShaderPass(FXAAShader); this.composer.addPass(this.fxaa);
    this.resize();
    addEventListener('resize', () => this.resize());
    let drag = null;
    canvas.addEventListener('pointerdown', e => { drag = { x: e.clientX, y: e.clientY }; canvas.setPointerCapture(e.pointerId); });
    canvas.addEventListener('pointermove', e => { if (!drag) return; this.yaw -= (e.clientX - drag.x) * 0.006; this.pitch = Math.max(-0.25, Math.min(1.45, this.pitch + (e.clientY - drag.y) * 0.004)); drag = { x: e.clientX, y: e.clientY }; });
    canvas.addEventListener('pointerup', () => drag = null);
    canvas.addEventListener('dblclick', () => { this.yaw = 0; this.pitch = 0.22; this.zoom = 1; });
    canvas.addEventListener('wheel', e => { this.zoom = Math.max(0.3, Math.min(12, this.zoom * (e.deltaY > 0 ? 1.12 : 0.89))); e.preventDefault(); }, { passive: false });
  }
  resize() {
    const c = this.r.domElement, w = c.clientWidth, h = c.clientHeight; if (!w || !h) return;
    this.r.setSize(w, h, false); this.composer.setSize(w, h); this.bloom.resolution.set(w / 2, h / 2);
    const pr = this.r.getPixelRatio(); this.fxaa.material.uniforms.resolution.value.set(1 / (w * pr), 1 / (h * pr));
    this.cam.aspect = w / h; this.cam.updateProjectionMatrix();
  }
  buildSky() {
    const r = rng(this.gal.seed);
    const mkStars = (N, size, bright) => {
      const pos = new Float32Array(N * 3), col = new Float32Array(N * 3);
      for (let i = 0; i < N; i++) {
        const u = r() * 2 - 1, t = r() * Math.PI * 2, s = Math.sqrt(1 - u * u), band = r() < 0.6 ? 0.22 : 1;
        pos.set([s * Math.cos(t) * 900000, u * band * 900000, s * Math.sin(t) * 900000], i * 3);
        const c = new THREE.Color().setHSL(r() < 0.25 ? 0.08 : 0.6, 0.6, bright * (0.5 + r() * 0.5)); col.set([c.r, c.g, c.b], i * 3);
      }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.BufferAttribute(col, 3));
      return new THREE.Points(g, new THREE.PointsMaterial({ size, sizeAttenuation: false, vertexColors: true, depthWrite: false, map: glowTex, transparent: true, blending: THREE.AdditiveBlending }));
    };
    this.sky.add(mkStars(9000, 2.2, 0.8), mkStars(700, 5, 1.2));
    const n = noise3(this.gal.seed);
    const tex = canvasTex(1024, 512, (x, W, H) => {
      const img = x.createImageData(W, H), hues = [[70, 40, 140], [30, 90, 160], [140, 40, 90], [20, 110, 120]];
      for (let y = 0; y < H; y++) for (let X = 0; X < W; X++) {
        const lat = (y / H - 0.5) * Math.PI, lon = X / W * Math.PI * 2, cx = Math.cos(lat) * Math.cos(lon), cy = Math.sin(lat), cz = Math.cos(lat) * Math.sin(lon);
        const band = Math.exp(-cy * cy * 9), d = fbm(n, cx * 2.2, cy * 2.2, cz * 2.2, 5), e = fbm(n, cx * 5 + 30, cy * 5, cz * 5, 3);
        const k = Math.max(0, d - 0.42) * 2.4 * (0.35 + band), hc = hues[Math.floor(fbm(n, cx + 90, cy, cz, 2) * 4) % 4], dust = Math.max(0, e - 0.55) * band * 2;
        const i = (y * W + X) * 4;
        img.data[i] = Math.min(255, hc[0] * k * 1.4 + 12 * band) * (1 - dust); img.data[i + 1] = Math.min(255, hc[1] * k * 1.4 + 9 * band) * (1 - dust); img.data[i + 2] = Math.min(255, hc[2] * k * 1.4 + 15 * band) * (1 - dust); img.data[i + 3] = 255;
      }
      x.putImageData(img, 0, 0);
    });
    this.sky.add(new THREE.Mesh(new THREE.SphereGeometry(1.2e6, 48, 24), new THREE.MeshBasicMaterial({ map: tex, side: THREE.BackSide, depthWrite: false })));
    for (let i = 0; i < 3; i++) { // distant galaxies
      const s = sprite(glowTex, new THREE.Color().setHSL(0.6 + r() * 0.3, 0.5, 0.6), 40000 + r() * 30000, 0.5);
      const a = r() * Math.PI * 2, b = (r() - 0.5) * 1.5; s.position.set(Math.cos(a) * Math.cos(b) * 800000, Math.sin(b) * 800000, Math.sin(a) * Math.cos(b) * 800000); s.scale.y *= 0.35; this.sky.add(s);
    }
  }
  buildStreaks() {
    const N = 500, pos = new Float32Array(N * 6), col = new Float32Array(N * 6), r = rng(1);
    this.streakData = [];
    for (let i = 0; i < N; i++) { this.streakData.push({ x: (r() - 0.5) * 3200, y: (r() - 0.5) * 1800, z: (r() - 0.5) * 8000 }); const c = new THREE.Color().setHSL(0.55 + r() * 0.1, 0.8, 0.8); col.set([c.r, c.g, c.b, 0, 0, 0], i * 6); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    this.streaks = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }));
    this.streaks.frustumCulled = false; this.scene.add(this.streaks);
  }
  buildDust() { // motes fixed in world space; they stream past at impulse and sell the sense of speed
    const N = 700, r = rng(3); this.dustB = 4000; this.dustW = new Float32Array(N * 3);
    for (let i = 0; i < N * 3; i++) this.dustW[i] = r() * this.dustB;
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(N * 3), 3));
    this.dust = new THREE.Points(g, new THREE.PointsMaterial({ size: 7, color: '#9fbfe0', map: glowTex, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false }));
    this.dust.frustumCulled = false; this.scene.add(this.dust);
  }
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
        if (near) {
          const mat = starMaterial(st.color), core = new THREE.Mesh(GEO.sphere48, mat); core.scale.setScalar(st.radius); g.add(core); g.userData.starMat = mat;
          g.add(glowSprite(c, st.radius * 4, 0.45)); g.add(glowSprite('#ffffff', st.radius * 2, 0.3));
          const fl = sprite(flareTex, c, st.radius * 8, 0.12); fl.scale.y = st.radius * 0.8; g.add(fl);
          for (const b of [...s.planets, s.base]) if (b?.path) { // faint orbit tracks, tilted like the orbits themselves
            const pts = []; for (let k = 0; k < 160; k++) { const [px, py, pz] = orbitPoint(b.path, k / 160 * Math.PI * 2); pts.push(new THREE.Vector3(px - st.x, py - st.y, pz - st.z)); }
            g.add(new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(pts), orbitLineMat));
          }
        } else g.add(glowSprite(c, st.radius * 3.5, 0.5));
        this.world.add(g); this.bodies.set(sid, { obj: g, x: st.x, y: st.y, z: st.z, star: true });
      }
      if (!near) continue;
      for (const p of s.planets) {
        want.add(p.id); if (this.bodies.has(p.id)) continue;
        const g = new THREE.Group(), tx = texCache.get(p.id), hasClouds = ['terran', 'ocean', 'jungle', 'ice'].includes(p.type);
        const flat = new THREE.Color().setRGB(...palAt(PAL[p.type] || PAL.barren, 0.5).map(v => v / 255), THREE.SRGBColorSpace);
        const mat = new THREE.MeshStandardMaterial({
          map: tx?.map || BLANK.white, bumpMap: tx?.map || BLANK.black, bumpScale: 1.5, color: tx ? '#ffffff' : flat, roughness: p.type === 'ocean' ? 0.55 : 0.9, metalness: 0, envMapIntensity: 0.05,
          emissiveMap: p.inhabited ? tx?.lights || BLANK.black : null, emissive: p.inhabited ? '#ffffff' : p.type === 'lava' ? '#ff3000' : '#000000', emissiveIntensity: p.inhabited ? 0.9 : p.type === 'lava' ? 0.5 : 0,
        });
        const m = new THREE.Mesh(GEO.sphere64, mat); m.scale.setScalar(p.radius);
        m.rotation.z = 0.35 * (p.tint - 0.5); g.add(m); g.userData.spin = m;
        let cloudMat = null;
        if (hasClouds) { cloudMat = new THREE.MeshStandardMaterial({ map: tx?.clouds || BLANK.clear, transparent: true, depthWrite: false, roughness: 1, envMapIntensity: 0 }); const cl = new THREE.Mesh(GEO.sphere64, cloudMat); cl.scale.setScalar(p.radius * 1.015); g.add(cl); g.userData.clouds = cl; }
        if (ATMO[p.type]) g.add(atmosphere(ATMO[p.type], p.radius));
        if (p.rings) {
          const rt = canvasTex(256, 8, (x, W) => { for (let i = 0; i < W; i++) { const v = 0.4 + 0.6 * Math.abs(Math.sin(i * 0.37) * Math.sin(i * 0.11)); x.fillStyle = `rgba(220,195,160,${v * (i > 20 && i < 240 ? 0.8 : 0)})`; x.fillRect(i, 0, 1, 8); } });
          rt.userData.own = true;
          const rg = new THREE.RingGeometry(p.radius * 1.4, p.radius * 2.4, 96, 1), uv = rg.attributes.uv, pos = rg.attributes.position, v3 = new THREE.Vector3();
          for (let k = 0; k < uv.count; k++) { v3.fromBufferAttribute(pos, k); uv.setXY(k, (v3.length() - p.radius * 1.4) / p.radius, 0.5); }
          const ring = new THREE.Mesh(rg, new THREE.MeshStandardMaterial({ map: rt, transparent: true, side: THREE.DoubleSide, roughness: 1, depthWrite: false })); ring.rotation.x = -Math.PI / 2 + 0.35; g.add(ring);
        }
        this.world.add(g); this.bodies.set(p.id, { obj: g, x: p.x, y: p.y, z: p.z, p, src: p, mat, cloudMat });
        if (tx) { texCache.delete(p.id); texCache.set(p.id, tx); } else texWanted.set(p.id, p);
      }
      if (s.base) { want.add(s.base.id); if (!this.bodies.has(s.base.id)) { const g = buildBase(s.base); this.world.add(g); this.bodies.set(s.base.id, { obj: g, x: s.base.x, y: s.base.y, z: s.base.z, base: s.base, src: s.base }); } }
    }
    for (const [id, b] of this.bodies) if (!want.has(id)) { this.world.remove(b.obj); disposeTree(b.obj); this.bodies.delete(id); texWanted.delete(id); }
    // keep a few dozen recent planets' maps for coming back; free the rest
    for (const [id, tx] of texCache) { if (texCache.size <= 40) break; if (this.bodies.has(id)) continue; for (const t of Object.values(tx)) t?.dispose(); texCache.delete(id); }
  }
  // Hand the nearest waiting planets to idle workers. Skipped at high warp: those systems are gone before the maps would be.
  pumpTextures(fast) {
    if (fast || !texWanted.size) return;
    for (const w of texWorkers(d => this.planetReady(d))) {
      if (w.job) continue;
      let best = null, bd = Infinity;
      for (const [id, p] of texWanted) { if (texBusy.has(id)) continue; const d = Math.hypot(p.x - this.origin.x, p.z - this.origin.z); if (d < bd) { bd = d; best = p; } }
      if (!best) return;
      texBusy.add(best.id); w.job = best.id;
      w.postMessage({ id: best.id, seed: best.seed, type: best.type, tint: best.tint, inhabited: best.inhabited, pal: PAL[best.type] || PAL.barren, W: 512, H: 256 });
    }
  }
  planetReady({ id, W, H, map, clouds, lights }) {
    texBusy.delete(id); texWanted.delete(id);
    const tx = { map: texFromPixels(map, W, H), clouds: texFromPixels(clouds, W, H), lights: texFromPixels(lights, W, H) };
    texCache.set(id, tx);
    const b = this.bodies.get(id); if (!b) return;
    b.mat.map = b.mat.bumpMap = tx.map; b.mat.color.set('#ffffff');
    if (tx.lights) b.mat.emissiveMap = tx.lights;
    if (b.cloudMat && tx.clouds) b.cloudMat.map = tx.clouds;
  }
  // Compile every shader the game will need up front (ships of each faction, beams, blasts, planets),
  // so the first fight or the first new system doesn't stall while the driver builds programs.
  warm() {
    const g = new THREE.Group(), add = o => { g.add(o); return o; };
    for (const f of Object.keys(FACTIONS)) add(cloneShip(f, FACTIONS[f].classes[1], 2));
    add(glowSprite('#fff', 10)); add(sprite(fireTex, '#fff', 10));
    add(new THREE.Mesh(GEO.beam, new THREE.MeshBasicMaterial({ transparent: true, blending: THREE.AdditiveBlending, depthWrite: false })));
    add(new THREE.Mesh(GEO.ring, new THREE.MeshBasicMaterial({ transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })));
    add(new THREE.Mesh(GEO.box, new THREE.MeshStandardMaterial({ color: '#555', emissive: '#ff6a20', emissiveIntensity: 2, metalness: 0.6, roughness: 0.5 })));
    add(new THREE.Mesh(GEO.loot, new THREE.MeshStandardMaterial({ color: '#ffcf5a', emissive: '#ffb020', emissiveIntensity: 2.5, metalness: 0.8, roughness: 0.3 })));
    add(new THREE.Points(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(3), 3)), new THREE.PointsMaterial({ size: 5, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, map: glowTex })));
    add(new THREE.Mesh(GEO.sphere32, shieldMaterial('#fff'))); add(new THREE.Mesh(GEO.sphere48, starMaterial('#fff'))); add(atmosphere('#fff', 1));
    add(new THREE.LineLoop(GEO.circle, orbitLineMat));
    for (const lit of [true, false]) add(new THREE.Mesh(GEO.sphere64, new THREE.MeshStandardMaterial({ map: BLANK.white, bumpMap: BLANK.black, emissiveMap: lit ? BLANK.black : null, emissive: '#fff' })));
    add(new THREE.Mesh(GEO.sphere64, new THREE.MeshStandardMaterial({ map: BLANK.clear, transparent: true, depthWrite: false })));
    add(new THREE.Mesh(GEO.box, new THREE.MeshStandardMaterial({ map: BLANK.clear, transparent: true, side: THREE.DoubleSide, depthWrite: false })));
    add(buildBase({ faction: 'accord' }));
    g.position.set(0, 0, -300); this.scene.add(g);
    // programs differ depending on whether we draw into the bloom buffer or straight to the screen
    const prev = this.r.getRenderTarget(); this.r.setRenderTarget(this.post ? this.composer.readBuffer : null);
    const done = () => { this.scene.remove(g); disposeTree(g); };
    try { this.r.compileAsync(this.scene, this.cam).then(done, done); } catch (e) { done(); }
    this.r.setRenderTarget(prev);
  }
  shipObj(e) {
    let o = this.shipObjs.get(e.id);
    if (o) return o;
    const g = new THREE.Group(), model = cloneShip(e.faction, e.cls, e.tier), k = e.size * 1.6;
    model.scale.setScalar(k); g.add(model);
    const hp = model.userData.hp, col = FACTIONS[e.faction]?.color || '#fff', hot = e.faction === 'khoss' || e.faction === 'corsair';
    const engines = hp.engines.map(([x, y, z, s]) => { const sp = glowSprite(hot ? '#ff9a50' : '#8fdcff', s * k, 0.9); sp.position.set(x * k, y * k, z * k); g.add(sp); return sp; });
    const lights = hp.lights.map(l => { const sp = glowSprite(l.color, l.size * k, 1); sp.position.set(l.pos[0] * k, l.pos[1] * k, l.pos[2] * k); sp.userData = l; g.add(sp); return sp; });
    const shMat = shieldMaterial(col), sh = new THREE.Mesh(GEO.sphere32, shMat); sh.scale.set(k * 0.85, k * 0.85 * 0.55, k * 0.85 * 1.25); g.add(sh);
    const trails = hp.trails.map(t => this.makeTrail(new THREE.Vector3(t[0] * k, t[1] * k, t[2] * k), hot ? '#ff8a40' : e.faction === 'hollow' ? '#3dffb0' : '#6fcfff', e.size * 0.1));
    o = { g, model, engines, lights, shMat, flash: 0, trails, k }; this.shipObjs.set(e.id, o); this.shipLayer.add(g);
    return o;
  }
  makeTrail(offset, color, width) {
    const N = 36, geo = new THREE.BufferGeometry(), pos = new Float32Array(N * 6), col = new Float32Array(N * 6), idx = [], c = new THREE.Color(color);
    for (let i = 0; i < N; i++) { const f = 0.45 * Math.pow(1 - i / (N - 1), 2); col.set([c.r * f, c.g * f, c.b * f, c.r * f, c.g * f, c.b * f], i * 6); if (i < N - 1) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); } }
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setAttribute('color', new THREE.BufferAttribute(col, 3)); geo.setIndex(idx);
    const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
    mesh.frustumCulled = false; mesh.visible = false; this.fx.add(mesh);
    return { mesh, offset, hist: [], width, N, t: 0 };
  }
  updateTrail(tr, obj, speed, warp, dt) {
    const wp = tr.offset.clone().applyMatrix4(obj.matrixWorld), wx = wp.x + this.origin.x, wz = wp.z + this.origin.z, wy = wp.y + this.origin.y;
    tr.t += dt;
    if (speed > 2500 || warp) tr.hist.length = 0;
    else if (tr.t > 0.05 || !tr.hist.length) { tr.t = 0; tr.hist.unshift([wx, wy, wz]); if (tr.hist.length > tr.N) tr.hist.pop(); }
    else tr.hist[0] = [wx, wy, wz];
    const pos = tr.mesh.geometry.attributes.position.array, n = tr.hist.length;
    for (let i = 0; i < tr.N; i++) {
      const h = tr.hist[Math.min(i, n - 1)] || [wx, wy, wz], h2 = tr.hist[Math.min(i + 1, n - 1)] || h;
      let dx = h[0] - h2[0], dz = h[2] - h2[2]; const L = Math.hypot(dx, dz) || 1; dx /= L; dz /= L;
      const w = tr.width * (1 - i / tr.N) * Math.min(1, speed / 120), X = h[0] - this.origin.x, Z = h[2] - this.origin.z;
      const Y = h[1] - this.origin.y; pos.set([X - dz * w, Y, Z + dx * w, X + dz * w, Y, Z - dx * w], i * 6);
    }
    tr.mesh.geometry.attributes.position.needsUpdate = true;
    tr.mesh.visible = n > 1;
  }
  P(x, z, y = 0) { return new THREE.Vector3(x - this.origin.x, y - this.origin.y, z - this.origin.z); } // world -> view, y is absolute
  effect(ev, ents, bodyPos, myId) {
    const posOf = id => { const e = ents.get(id); if (e) return this.P(e.rx, e.rz, e.ry); const b = bodyPos(id); return b ? this.P(b.x, b.z, (b.y || 0) + 80) : null; };
    if (ev.e === 'phaser') {
      const col = new THREE.Color(FACTIONS[ev.f]?.color || '#f84');
      const mk = (r, c, o) => { const m = new THREE.Mesh(GEO.beam, new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: o, blending: THREE.AdditiveBlending, depthWrite: false })); m.scale.set(r, 1, r); return m; };
      const beam = mk(7, col.clone().multiplyScalar(2), 0.6), core = mk(2.2, new THREE.Color(3, 3, 3), 1);
      const grp = new THREE.Group(); grp.add(beam, core); const hit = glowSprite(col, 180, 1), muzzle = glowSprite('#ffffff', 80, 1); this.fx.add(grp, hit, muzzle);
      this.effects.push({ t: 0, life: 0.45, objs: [grp, hit, muzzle], upd: (k, t) => {
        const a = posOf(ev.a); let b = posOf(ev.b); grp.visible = hit.visible = muzzle.visible = !!(a && b); if (!a || !b) return;
        const sh = ents.get(ev.a); if (sh) a.add(new THREE.Vector3(Math.sin(sh.rh) * Math.cos(sh.rp), Math.sin(sh.rp), -Math.cos(sh.rh) * Math.cos(sh.rp)).multiplyScalar(sh.size * 0.9));
        if (ev.miss) b = b.clone().add(new THREE.Vector3(Math.sin(t * 50) * 200, 30, Math.cos(t * 43) * 200));
        const d = b.clone().sub(a), L = d.length();
        grp.position.copy(a).addScaledVector(d, 0.5); grp.scale.set(1 + Math.sin(t * 90) * 0.25, L, 1 + Math.cos(t * 70) * 0.25);
        grp.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
        beam.material.opacity = 0.6 * (1 - k); core.material.opacity = 1 - k;
        hit.position.copy(b); hit.scale.setScalar(160 + Math.sin(t * 60) * 40); hit.material.opacity = 1 - k; muzzle.position.copy(a); muzzle.material.opacity = 1 - k;
      } });
    } else if (ev.e === 'hit') {
      const o = this.shipObjs.get(ev.id), e = ents.get(ev.id);
      if (o && ev.s) { o.flash = 1; if (ev.fx != null && e) { const hv = new THREE.Vector3(ev.fx - e.rx, (ev.fy ?? e.ry) - e.ry, ev.fz - e.rz); if (hv.length() > 1) o.shMat.uniforms.hit.value.copy(hv.normalize()); } }
      if (!ev.s) { this.spark(ev.x, ev.y, ev.z, '#ffb060', 90); this.debris(ev.x, ev.y, ev.z, 6, 30); }
      if (ev.id === myId) this.shake = Math.max(this.shake, ev.s ? 0.35 : 0.8);
    } else if (ev.e === 'boom') this.explosion(ev.x, ev.y, ev.z, ev.size || 50);
    else if (ev.e === 'tboom') { this.spark(ev.x, ev.y, ev.z, '#ff9050', 260); this.flashAt(ev.x, ev.y, ev.z, 3, 0.25); }
    else if (ev.e === 'loot') this.spark(ev.x, ev.y, ev.z, '#ffd86a', 300);
  }
  flashAt(x, y = 0, z, intensity, life) { this.flash.position.copy(this.P(x, z, y + 100)); this.flashMax = intensity * 60000; this.flashLife = life; this.flashLife0 = life; }
  spark(x, y = 0, z, color, size) {
    const s = glowSprite(color, size); this.fx.add(s);
    this.effects.push({ t: 0, life: 0.5, objs: [s], upd: k => { s.position.copy(this.P(x, z, y + 10)); s.scale.setScalar(size * (1 + k * 2)); s.material.opacity = 1 - k; } });
  }
  debris(x, y = 0, z, n, size) {
    const geo = GEO.box, mat = new THREE.MeshStandardMaterial({ color: '#555', emissive: '#ff6a20', emissiveIntensity: 2, metalness: 0.6, roughness: 0.5 }), parts = [];
    for (let i = 0; i < n; i++) { const m = new THREE.Mesh(geo, mat); m.scale.set(size * (0.3 + Math.random()), size * (0.2 + Math.random() * 0.5), size * (0.3 + Math.random())); parts.push({ m, v: new THREE.Vector3(Math.random() - 0.5, (Math.random() - 0.5) * 0.5, Math.random() - 0.5).normalize().multiplyScalar(size * (4 + Math.random() * 10)), s: new THREE.Vector3(Math.random(), Math.random(), Math.random()).multiplyScalar(6) }); this.fx.add(m); }
    this.effects.push({ t: 0, life: 2.2, objs: parts.map(p => p.m), upd: (k, t) => { for (const p of parts) { p.m.position.copy(this.P(x, z, y)).addScaledVector(p.v, t); p.m.rotation.set(p.s.x * t, p.s.y * t, p.s.z * t); } mat.emissiveIntensity = 2 * (1 - k); } });
  }
  explosion(x, y = 0, z, size) {
    const N = 160, pos = new Float32Array(N * 3), vel = [];
    for (let i = 0; i < N; i++) vel.push(new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize().multiplyScalar(size * (2 + Math.random() * 9)));
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const pts = new THREE.Points(g, new THREE.PointsMaterial({ color: '#ffd0a0', size: size * 0.3, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, map: glowTex }));
    const fires = [0, 1, 2, 3].map(i => { const s = sprite(fireTex, i ? '#ff8a30' : '#fff0c0', size * 3, 1); s.material.rotation = Math.random() * 6; s.position.set((Math.random() - 0.5) * size, 0, (Math.random() - 0.5) * size); return s; });
    const flash = glowSprite('#ffffff', size * 9);
    const ring = new THREE.Mesh(GEO.ring, new THREE.MeshBasicMaterial({ color: '#ffb070', transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })); ring.rotation.x = -Math.PI / 2;
    const grp = new THREE.Group(); grp.add(pts, flash, ring, ...fires); this.fx.add(grp);
    this.debris(x, y, z, 14, size * 0.25); this.flashAt(x, y, z, 1 + size / 40, 0.8);
    this.effects.push({ t: 0, life: 2.4, objs: [grp], upd: (k, t) => {
      grp.position.copy(this.P(x, z, y));
      const d = 1 - Math.exp(-t * 2); for (let i = 0; i < N; i++) { pos[i * 3] = vel[i].x * d; pos[i * 3 + 1] = vel[i].y * d; pos[i * 3 + 2] = vel[i].z * d; }
      g.attributes.position.needsUpdate = true; pts.material.opacity = 1 - k;
      fires.forEach((f, i) => { f.scale.setScalar(size * (2.5 + k * (6 + i * 2))); f.material.opacity = Math.max(0, 1 - k * (1.2 + i * 0.1)); f.material.rotation += 0.01; });
      flash.material.opacity = Math.max(0, 1 - k * 6);
      ring.scale.setScalar(size * (1 + k * 22)); ring.material.opacity = Math.max(0, 0.8 - k * 1.1);
    } });
  }
  render(dt, ents, me, torps, targetId, loot) {
    this.time += dt; const now = this.time;
    if (!this.warmed) { this.warmed = true; this.warm(); }
    if (me) { this.origin.x = me.rx; this.origin.y = me.ry; this.origin.z = me.rz; this.syncBodies(me.rx, me.rz); }
    this.pumpTextures(me && me.speed > 4000);
    for (const b of this.bodies.values()) {
      if (b.src) { b.x = b.src.x; b.y = b.src.y; b.z = b.src.z; } // planets and stations are on the move
      b.obj.position.set(b.x - this.origin.x, b.y - this.origin.y, b.z - this.origin.z);
      const u = b.obj.userData;
      if (u.spin) u.spin.rotation.y += dt * (b.base ? 0.05 : 0.012);
      if (u.clouds) u.clouds.rotation.y += dt * 0.02;
      if (u.starMat) u.starMat.uniforms.t.value = now;
      if (u.beacon) u.beacon.material.opacity = Math.sin(now * 3) > 0 ? 1 : 0.2;
      if (u.lights) u.lights.forEach((l, i) => l.material.opacity = 0.35 + 0.65 * (Math.sin(now * 4 - i * 0.6) > 0.3 ? 1 : 0));
    }
    const [sx, sy] = sectorOf(this.origin.x, this.origin.z), st = this.gal.sector(sx, sy).star;
    if (st) { this.sun.position.set(st.x - this.origin.x, st.y - this.origin.y + 600, st.z - this.origin.z); this.sun.color.set(st.color).lerp(new THREE.Color('#fff'), 0.5); } else this.sun.position.set(1, 1, 1);
    this.sun.target.position.set(0, 0, 0);
    if (this.flashLife > 0) { this.flashLife -= dt; this.flash.intensity = Math.max(0, this.flashMax * this.flashLife / this.flashLife0); } else this.flash.intensity = 0;
    // ships
    const seen = new Set();
    for (const e of ents.values()) {
      seen.add(e.id);
      const o = this.shipObj(e);
      o.g.position.set(e.rx - this.origin.x, e.ry - this.origin.y, e.rz - this.origin.z);
      o.g.rotation.set(e.rp || 0, -e.rh, 0, 'YXZ'); // yaw, then pitch the nose
      o.model.rotation.z = Math.max(-0.6, Math.min(0.6, e.bank || 0));
      if (e.faction === 'hollow') o.model.rotation.x += dt * 0.5;
      if (o.model.userData.halo) o.model.userData.halo.rotation.z += dt * (0.6 + e.speed / 150);
      const thr = Math.min(1, e.speed / 250);
      o.engines.forEach(s => { s.material.opacity = 0.12 + thr * 0.55; s.scale.setScalar(o.k * (0.18 + thr * 0.32) * (1 + Math.sin(now * 40 + e.id) * 0.06)); });
      o.lights.forEach(l => { const d = l.userData; l.material.opacity = d.steady ? 0.9 : d.strobe ? ((now * d.strobe) % 1 < 0.07 ? 1 : 0) : ((now * d.blink + e.id * 0.3) % 1 < 0.5 ? 1 : 0.1); });
      o.flash = Math.max(0, o.flash - dt * 2.2);
      o.shMat.uniforms.a.value = o.flash; o.shMat.uniforms.hs.value = o.flash; o.shMat.uniforms.up.value = e.shieldsUp ? 1 : 0;
      o.g.visible = !(e.warp > 2 && e !== me);
      o.g.updateMatrixWorld();
      const ownChase = e === me && (this.view === 'chase' || this.view === 'rear' || this.view === 'target'); // own wake would streak past the camera
      for (const tr of o.trails) { this.updateTrail(tr, o.g, e.speed, e.warp, dt); if (!o.g.visible || ownChase) tr.mesh.visible = false; }
    }
    for (const [id, o] of this.shipObjs) if (!seen.has(id)) { this.shipLayer.remove(o.g); disposeTree(o.g); for (const tr of o.trails) { this.fx.remove(tr.mesh); disposeTree(tr.mesh); } this.shipObjs.delete(id); }
    // torpedoes with short tails
    const ts = new Set(), probe = new THREE.Object3D();
    for (const t of torps) {
      ts.add(t.id); let o = this.torpObjs.get(t.id);
      if (!o) { const col = FACTIONS[t.f]?.color || '#f80'; o = { s: glowSprite(col, 110), core: glowSprite('#ffffff', 45), tail: this.makeTrail(new THREE.Vector3(), col, 10) }; this.fx.add(o.s, o.core); this.torpObjs.set(t.id, o); }
      const p = this.P(t.rx, t.rz, t.ry); o.s.position.copy(p); o.core.position.copy(p);
      o.s.scale.setScalar(100 + Math.sin(now * 35 + t.id) * 30); o.s.material.rotation = now * 6;
      probe.position.copy(p); probe.updateMatrixWorld(); this.updateTrail(o.tail, probe, 1300, 0, dt);
    }
    for (const [id, o] of this.torpObjs) if (!ts.has(id)) { this.fx.remove(o.s, o.core, o.tail.mesh); for (const x of [o.s, o.core, o.tail.mesh]) disposeTree(x); this.torpObjs.delete(id); }
    // salvage pods
    const ls = new Set();
    for (const [id, x, z, y = 0, amt] of loot || []) {
      ls.add(id); let o = this.lootObjs.get(id);
      if (!o) { o = new THREE.Group(); o.add(new THREE.Mesh(GEO.loot, new THREE.MeshStandardMaterial({ color: '#ffcf5a', emissive: '#ffb020', emissiveIntensity: 2.5, metalness: 0.8, roughness: 0.3 }))); o.add(glowSprite('#ffc84a', 110, 0.8)); if (amt) o.scale.setScalar(2.4); /* a wreck's credits: bigger, easier to spot */ this.fx.add(o); this.lootObjs.set(id, o); }
      o.position.copy(this.P(x, z, y + 10 + Math.sin(now * 2 + id) * 8)); o.children[0].rotation.y = now * 1.5; o.children[0].rotation.x = now * 0.7;
    }
    for (const [id, o] of this.lootObjs) if (!ls.has(id)) { this.fx.remove(o); disposeTree(o); this.lootObjs.delete(id); }
    this.effects = this.effects.filter(f => { f.t += dt; const k = Math.min(1, f.t / f.life); f.upd(k, f.t); if (k >= 1) { for (const o of f.objs) { this.fx.remove(o); disposeTree(o); } return false; } return true; });
    // camera: chase views ride with the ship's full attitude, so climbing and diving tilt the view
    const size = me ? me.size : 50, h = me ? me.rh : 0, pch = me ? me.rp || 0 : 0, tgt = targetId && ents.get(targetId);
    const qShip = new THREE.Quaternion().setFromEuler(new THREE.Euler(pch, -h, 0, 'YXZ'));
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(qShip), upV = new THREE.Vector3(0, 1, 0).applyQuaternion(qShip);
    let camPos, look, camUp = upV;
    if (this.view === 'tactical') { const d = 6000 * this.zoom; camPos = new THREE.Vector3(0, d, d * 0.02); look = new THREE.Vector3(); camUp = new THREE.Vector3(0, 1, 0); }
    else if (this.view === 'target' && tgt) {
      const v = this.P(tgt.rx, tgt.rz, tgt.ry), L = v.length() || 1, dir = v.clone().divideScalar(L), d = size * 7 * this.zoom;
      camPos = dir.clone().multiplyScalar(-d).addScaledVector(upV, size * 2.2 * this.zoom); look = dir.multiplyScalar(L * 0.5);
    } else {
      const cine = this.view === 'cinematic', a = this.yaw + (this.view === 'rear' ? Math.PI : 0) + (cine ? Math.sin(now * 0.1) * 0.8 + 0.6 : 0), d = size * 7.5 * this.zoom * (cine ? 1.6 : 1), pitch = cine ? 0.12 : this.pitch;
      camPos = new THREE.Vector3(-Math.sin(a) * d * Math.cos(pitch), d * Math.sin(pitch) + size * 0.8, Math.cos(a) * d * Math.cos(pitch)).applyQuaternion(qShip);
      look = this.view === 'rear' ? new THREE.Vector3() : fwd.clone().multiplyScalar(size * 2.5).addScaledVector(upV, size * 0.3);
    }
    this.cam.position.lerp(camPos, Math.min(1, dt * 5));
    this.cam.up.lerp(camUp, Math.min(1, dt * 5)).normalize();
    if (this.shake > 0) { this.cam.position.x += (Math.random() - 0.5) * this.shake * size * 0.5; this.cam.position.y += (Math.random() - 0.5) * this.shake * size * 0.5; this.shake = Math.max(0, this.shake - dt * 1.8); }
    this.cam.lookAt(look);
    const warpK = me ? Math.min(1, Math.max(0, (me.speed - 1200) / 12000)) : 0;
    const fov = 55 + warpK * 22; if (Math.abs(fov - this.fov) > 0.05) { this.fov += (fov - this.fov) * Math.min(1, dt * 3); this.cam.fov = this.fov; this.cam.updateProjectionMatrix(); }
    this.sky.position.copy(this.cam.position);
    this.streaks.material.opacity = warpK;
    if (warpK > 0) {
      const pa = this.streaks.geometry.attributes.position.array, right = new THREE.Vector3(1, 0, 0).applyQuaternion(qShip), len = 300 + warpK * 2400, mv = me.speed * dt * 0.12;
      this.streakData.forEach((s, i) => {
        s.z += mv; if (s.z > 4000) s.z -= 8000;
        const bx = right.x * s.x + upV.x * s.y - fwd.x * s.z, by = right.y * s.x + upV.y * s.y - fwd.y * s.z, bz = right.z * s.x + upV.z * s.y - fwd.z * s.z;
        pa.set([bx, by, bz, bx - fwd.x * len, by - fwd.y * len, bz - fwd.z * len], i * 6);
      });
      this.streaks.geometry.attributes.position.needsUpdate = true;
    }
    const dp = this.dust.geometry.attributes.position.array, B = this.dustB, ox = this.origin.x, oy = this.origin.y, oz = this.origin.z, wrap = (v, o) => ((((v - o) % B) + B) % B) - B / 2;
    for (let i = 0; i < dp.length; i += 3) { dp[i] = wrap(this.dustW[i], ox); dp[i + 1] = wrap(this.dustW[i + 1], oy); dp[i + 2] = wrap(this.dustW[i + 2], oz); }
    this.dust.geometry.attributes.position.needsUpdate = true;
    this.dust.material.opacity = 0.5 * (1 - warpK);
    if (this.post) this.composer.render(dt); else this.r.render(this.scene, this.cam);
  }
  project(x, z, y = 0) {
    const v = this.P(x, z, y).project(this.cam), c = this.r.domElement;
    return { x: (v.x * 0.5 + 0.5) * c.clientWidth, y: (-v.y * 0.5 + 0.5) * c.clientHeight, behind: v.z > 1 };
  }
}
