'use strict';
// Tocá lo tuyo - servidor del juego. Node puro, sin dependencias: `node server.js`
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const PORT = Number(process.env.PORT) || 3000;

// ---- Ajustes del juego (tocá acá para cambiar la dificultad) ----
const CFG = {
  gameSeconds: Number(process.env.GAME_SECONDS) || 60, // duración de la partida
  symbolMs: 2000,       // cuánto dura un símbolo en pantalla
  bombMs: 2600,         // cuánto dura una bomba
  bombChance: 0.25,     // probabilidad de que lo que aparece sea una bomba
  spawnStartMs: 950,    // tiempo entre apariciones al principio...
  spawnEndMs: 330,      // ...y al final (se va acelerando)
  bombChanceEnd: 0.42,  // probabilidad de bomba al final (arranca en bombChance)
  symbolScaleEnd: 0.62, // tamaño del símbolo al final (1 = tamaño inicial)
  bombScaleEnd: 1.6,    // tamaño de la bomba al final
  maxPerPhoneEnd: 3,    // cuántas cosas pueden estar a la vez en un mismo celu al final
  maxPlayers: 6,
  countdownFrom: 3,
  noNegativeScore: true // la bomba no te deja por debajo de 0
};

const SKINS = [
  { color: '#FFC800', symbol: '👑' }, // amarillo
  { color: '#FF4D4D', symbol: '⭐' }, // rojo
  { color: '#3D8BFF', symbol: '🌙' }, // azul
  { color: '#2FCB6B', symbol: '☀️' }, // verde
  { color: '#B26BFF', symbol: '💎' }, // violeta
  { color: '#FF8A1F', symbol: '🔥' }  // naranja
];

// ---- Estado (una sola sala, para la familia) ----
const players = new Map();      // id -> {id,name,skin,score,clients:Set,lastSeen}
const items = new Map();        // id -> item
const itemByPhone = new Map();  // phoneId -> Set de items
const game = { phase: 'lobby', left: 0, endsAt: 0, bag: [], lastPhone: null, nextItem: 1, t: {} };

const pub = p => ({ id: p.id, name: p.name, color: p.skin.color, symbol: p.skin.symbol, score: p.score, connected: p.clients.size > 0 });
const snapshot = () => ({ phase: game.phase, left: game.left, total: CFG.gameSeconds, max: CFG.maxPlayers, players: [...players.values()].map(pub) });

function sse(res, type, data) { res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`); }
function broadcast(type, data) {
  const msg = `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const p of players.values()) for (const res of p.clients) res.write(msg);
}
const broadcastState = () => broadcast('state', snapshot());
const scoresMsg = () => { const s = {}; for (const p of players.values()) s[p.id] = p.score; return { scores: s }; };

// ---- Partida ----
function clearTimers() {
  for (const k of Object.keys(game.t)) { clearTimeout(game.t[k]); clearInterval(game.t[k]); }
  game.t = {};
  for (const it of items.values()) clearTimeout(it.timer);
  items.clear(); itemByPhone.clear();
}

function startCountdown() {
  clearTimers();
  for (const p of players.values()) p.score = 0;
  game.phase = 'countdown'; game.bag = []; game.lastPhone = null;
  broadcastState();
  let n = CFG.countdownFrom;
  const step = () => {
    broadcast('count', { n });
    if (n === 0) { startPlaying(); return; }
    n--; game.t.count = setTimeout(step, 1000);
  };
  step();
}

function startPlaying() {
  game.phase = 'playing';
  game.endsAt = Date.now() + CFG.gameSeconds * 1000;
  game.left = CFG.gameSeconds;
  broadcastState();
  game.t.tick = setInterval(() => {
    game.left = Math.max(0, Math.round((game.endsAt - Date.now()) / 1000));
    broadcast('tick', { left: game.left });
  }, 1000);
  game.t.end = setTimeout(finishGame, CFG.gameSeconds * 1000);
  game.t.spawn = setTimeout(spawnLoop, 700);
}

function finishGame() {
  clearTimers();
  game.phase = 'ended'; game.left = 0;
  broadcastState();
}

function spawnLoop() {
  if (game.phase !== 'playing') return;
  spawn();
  const base = lerp(CFG.spawnStartMs, CFG.spawnEndMs, progress());
  game.t.spawn = setTimeout(spawnLoop, base * (0.7 + Math.random() * 0.6));
}

const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

function nextSymbolOwner() {
  for (let tries = 0; tries < 3; tries++) {
    if (!game.bag.length) game.bag = shuffle([...players.values()].filter(p => p.clients.size).map(p => p.id));
    while (game.bag.length) { const id = game.bag.pop(); const p = players.get(id); if (p && p.clients.size) return p; }
  }
  return null;
}

const lerp = (a, b, t) => a + (b - a) * t;
const progress = () => Math.min(1, Math.max(0, 1 - (game.endsAt - Date.now()) / (CFG.gameSeconds * 1000)));
const countOn = id => (itemByPhone.get(id) || { size: 0 }).size;

function spawn() {
  const pr = progress();
  // al avanzar la partida pueden convivir más cosas en un mismo celu: 1 -> maxPerPhoneEnd
  const maxPer = Math.min(CFG.maxPerPhoneEnd, 1 + Math.floor(pr * CFG.maxPerPhoneEnd * 1.0));
  let free = [...players.values()].filter(p => p.clients.size && countOn(p.id) < maxPer);
  if (free.length > 1) free = free.filter(p => p.id !== game.lastPhone);
  if (!free.length) return;
  // prefiere los celus con menos cosas encima
  const least = Math.min(...free.map(p => countOn(p.id)));
  free = free.filter(p => countOn(p.id) === least || Math.random() < 0.3);
  const phone = free[Math.floor(Math.random() * free.length)];
  game.lastPhone = phone.id;
  const isBomb = Math.random() < lerp(CFG.bombChance, CFG.bombChanceEnd, pr);
  const owner = isBomb ? null : nextSymbolOwner();
  if (!isBomb && !owner) return;
  const ttl = isBomb ? CFG.bombMs : CFG.symbolMs;
  const scale = isBomb ? lerp(1, CFG.bombScaleEnd, pr) : lerp(1, CFG.symbolScaleEnd, pr);
  const it = { id: game.nextItem++, phoneId: phone.id, kind: isBomb ? 'bomb' : 'sym', owner: owner ? owner.id : null, ttl };
  it.timer = setTimeout(() => removeItem(it, 'expire'), ttl);
  items.set(it.id, it);
  if (!itemByPhone.has(phone.id)) itemByPhone.set(phone.id, new Set());
  itemByPhone.get(phone.id).add(it);
  broadcast('spawn', {
    id: it.id, phoneId: it.phoneId, kind: it.kind, owner: it.owner, ttl, scale: Math.round(scale * 100) / 100,
    symbol: owner ? owner.skin.symbol : '💣', color: owner ? owner.skin.color : '#222'
  });
}

function removeItem(it, reason, extra) {
  if (!items.has(it.id)) return;
  clearTimeout(it.timer);
  items.delete(it.id);
  const set = itemByPhone.get(it.phoneId); if (set) { set.delete(it); if (!set.size) itemByPhone.delete(it.phoneId); }
  broadcast('gone', Object.assign({ id: it.id, phoneId: it.phoneId, kind: it.kind, reason }, extra || {}));
}

// Quién toca no se sabe (los celus están en la mesa): el punto va al DUEÑO DEL SÍMBOLO,
// y la bomba le resta al DUEÑO DEL CELU donde aparece.
function tap(pid, itemId) {
  const it = items.get(itemId);
  if (!it || it.phoneId !== pid || game.phase !== 'playing') return false;
  if (it.kind === 'sym') {
    const owner = players.get(it.owner);
    if (owner) owner.score += 1;
    removeItem(it, 'hit', { owner: it.owner });
  } else {
    const victim = players.get(it.phoneId);
    if (victim) victim.score = CFG.noNegativeScore ? Math.max(0, victim.score - 1) : victim.score - 1;
    removeItem(it, 'boom', { victim: it.phoneId });
  }
  broadcast('scores', scoresMsg());
  return true;
}

function defuse(pid, itemId) {
  const it = items.get(itemId);
  if (!it || it.kind !== 'bomb' || it.phoneId !== pid || game.phase !== 'playing') return false;
  removeItem(it, 'defused');
  return true;
}

function removePlayer(id) {
  const p = players.get(id);
  if (!p) return;
  for (const it of [...(itemByPhone.get(id) || [])]) removeItem(it, 'expire');
  for (const res of p.clients) { try { res.end(); } catch (e) { /* nada */ } }
  players.delete(id);
  if (!players.size) { clearTimers(); game.phase = 'lobby'; }
  else broadcastState();
}

// Limpieza: quita jugadores desconectados hace más de 30 s (fuera de la partida)
setInterval(() => {
  if (game.phase === 'playing' || game.phase === 'countdown') return;
  const now = Date.now();
  for (const p of [...players.values()]) if (!p.clients.size && now - p.lastSeen > 30000) removePlayer(p.id);
}, 5000);
setInterval(() => { for (const p of players.values()) for (const res of p.clients) res.write(': ping\n\n'); }, 15000);

// ---- HTTP ----
function json(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}
function readBody(req, cb) {
  let raw = '';
  req.on('data', c => { raw += c; if (raw.length > 4096) req.destroy(); });
  req.on('end', () => { try { cb(JSON.parse(raw || '{}')); } catch (e) { cb({}); } });
}

function handleApi(req, res, route) {
  readBody(req, body => {
    const pid = String(body.pid || '');
    if (route === '/api/join') {
      let p = players.get(pid);
      if (!p) {
        if (game.phase === 'playing' || game.phase === 'countdown') return json(res, 409, { error: 'Hay una partida en curso. Esperá a que termine.' });
        if (players.size >= CFG.maxPlayers) return json(res, 409, { error: 'La sala está llena.' });
        const used = new Set([...players.values()].map(x => x.skin));
        const skin = SKINS.find(s => !used.has(s)) || SKINS[0];
        p = { id: crypto.randomBytes(5).toString('hex'), name: '', skin, score: 0, clients: new Set(), lastSeen: Date.now() };
        players.set(p.id, p);
      }
      p.name = String(body.name || '').trim().slice(0, 12) || 'Jugador';
      p.lastSeen = Date.now();
      broadcastState();
      return json(res, 200, { ok: true, pid: p.id });
    }
    const p = players.get(pid);
    if (!p) return json(res, 404, { error: 'No estás en la sala' });
    if (route === '/api/start') {
      if (game.phase !== 'lobby' && game.phase !== 'ended') return json(res, 200, { ok: false });
      startCountdown();
      return json(res, 200, { ok: true });
    }
    if (route === '/api/tap') return json(res, 200, { ok: tap(pid, Number(body.item)) });
    if (route === '/api/defuse') return json(res, 200, { ok: defuse(pid, Number(body.item)) });
    if (route === '/api/leave') { removePlayer(pid); return json(res, 200, { ok: true }); }
    json(res, 404, { error: 'no existe' });
  });
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (req.method === 'GET' && url.pathname === '/events') {
    const p = players.get(url.searchParams.get('pid') || '');
    if (!p) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.write('retry: 1000\n\n');
    p.clients.add(res); p.lastSeen = Date.now();
    sse(res, 'state', snapshot());
    broadcastState();
    req.on('close', () => { p.clients.delete(res); p.lastSeen = Date.now(); if (players.has(p.id)) broadcastState(); });
    return;
  }
  if (req.method === 'POST' && url.pathname.startsWith('/api/')) return handleApi(req, res, url.pathname);
  if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
    fs.readFile(path.join(__dirname, 'public', 'index.html'), (err, data) => {
      if (err) { res.writeHead(500); return res.end('No encuentro public/index.html'); }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(data);
    });
    return;
  }
  res.writeHead(404); res.end();
});
server.on('connection', s => s.setNoDelay(true));

server.listen(PORT, '0.0.0.0', () => {
  const ips = [];
  for (const list of Object.values(os.networkInterfaces())) for (const n of list || []) if (n.family === 'IPv4' && !n.internal) ips.push(n.address);
  console.log('\n  🎮  TOCÁ LO TUYO — servidor andando\n');
  console.log('  Que cada celu (conectado al mismo WiFi) abra en el navegador:\n');
  if (ips.length) ips.forEach(ip => console.log(`     http://${ip}:${PORT}`));
  else console.log(`     http://<IP de esta compu>:${PORT}`);
  console.log('\n  (Ctrl+C para cerrar)\n');
});
