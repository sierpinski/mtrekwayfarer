// MTREK: Wayfarer — host server. Serves the client and runs the authoritative simulation.
// Everyone runs this locally (so the browser gets a secure localhost origin for the microphone);
// joining players simply point their client at the host's IP.
import http from 'http';
import fs from 'fs';
import path from 'path';
import os from 'os';
import { fileURLToPath } from 'url';
import { WebSocketServer } from 'ws';
import { Game } from './game.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = +process.env.PORT || 7777;
const DATA = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(ROOT, 'data'); // tests use DATA_DIR so real saves are never touched
fs.mkdirSync(DATA, { recursive: true });

// persistent universe seed
const worldFile = path.join(DATA, 'world.json');
let world;
try { world = JSON.parse(fs.readFileSync(worldFile, 'utf8')); } catch { world = { seed: (Math.random() * 2 ** 31) >>> 0, created: Date.now() }; fs.writeFileSync(worldFile, JSON.stringify(world)); }
if (process.env.SEED) world.seed = +process.env.SEED >>> 0;

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml' };
const ROUTES = [['/lib/three/', path.join(ROOT, 'node_modules/three/build/')], ['/lib/three-addons/', path.join(ROOT, 'node_modules/three/examples/jsm/')], ['/shared/', path.join(ROOT, 'shared/')], ['/', path.join(ROOT, 'client/')]];

const server = http.createServer((req, res) => {
  let url = decodeURIComponent(req.url.split('?')[0]);
  if (url === '/') url = '/index.html';
  for (const [prefix, dir] of ROUTES) {
    if (!url.startsWith(prefix)) continue;
    const file = path.join(dir, url.slice(prefix.length));
    if (!file.startsWith(dir)) break;
    return fs.readFile(file, (err, buf) => {
      if (err) { res.writeHead(404); return res.end('not found'); }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
      res.end(buf);
    });
  }
  res.writeHead(404); res.end();
});

const game = new Game(world.seed, DATA);
const wss = new WebSocketServer({ server });
let connN = 0;
wss.on('connection', (ws, req) => {
  const id = ++connN;
  console.log(`[net] connection ${id} from ${req.socket.remoteAddress}`);
  ws.on('message', raw => {
    let m; try { m = JSON.parse(raw); } catch { return; }
    try {
      if (m.t === 'join') { const r = game.join(id, ws, m.profile || {}); if (r.error) ws.send(JSON.stringify({ t: 'error', text: r.error })); else console.log(`[game] ${m.profile?.name} joined`); }
      else if (m.t === 'cmd') game.command(id, m.c, m.a);
      else if (m.t === 'ping') ws.send(JSON.stringify({ t: 'pong', ts: m.ts }));
    } catch (e) { console.error('[game] command error', e); }
  });
  ws.on('close', () => { game.leave(id); console.log(`[net] connection ${id} closed`); });
});

let last = Date.now(), acc = 0;
setInterval(() => {
  const now = Date.now(); acc += now - last; last = now;
  let n = 0;
  while (acc >= 50 && n++ < 5) { acc -= 50; try { game.tick(); } catch (e) { console.error('[game] tick error', e); } }
  if (acc > 250) acc = 0;
}, 16);

process.on('SIGINT', () => { for (const p of game.players.values()) game.saveProfile(p); process.exit(0); });

server.listen(PORT, () => {
  const ips = Object.values(os.networkInterfaces()).flat().filter(i => i && i.family === 'IPv4' && !i.internal).map(i => i.address);
  console.log(`\n  MTREK: WAYFARER  —  in memory of Chuck L. Peterson, creator of MTREK\n`);
  console.log(`  Galaxy seed ${world.seed}`);
  console.log(`  Open  http://localhost:${PORT}  in Chrome or Edge to play.`);
  console.log(`  Friends join with your address: ${ips.map(i => i + ':' + PORT).join('  ') || '(no LAN address found)'}\n`);
});
