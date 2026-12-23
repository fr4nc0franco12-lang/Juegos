'use strict';
// Tocá lo tuyo - servidor de los juegos. Node puro, sin dependencias: `node server.js`
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const QUESTIONS = require('./preguntas.js');

const PORT = Number(process.env.PORT) || 3000;
const FAST = process.env.FAST === '1'; // solo para pruebas automáticas

// ---- Ajustes (tocá acá para cambiar la dificultad) ----
const CFG = {
  // Juego de botones (todos contra todos)
  gameSeconds: Number(process.env.GAME_SECONDS) || 60,
  symbolMs: 2000, bombMs: 2600, bombChance: 0.25, bombChanceEnd: 0.42,
  spawnStartMs: 950, spawnEndMs: 330,
  symbolScaleEnd: 0.62, bombScaleEnd: 1.6, maxPerPhoneEnd: 3,
  noNegativeScore: true,
  maxPlayers: 10,
  countdownFrom: 3,
  // Duelo del vaquero
  vqTarget: 3,          // puntos para ganar
  vqLockMs: 1500,       // bloqueo si tocás con un color que no es verde
  vqGoTimeoutMs: 3500,  // si nadie toca el verde, se repite
  // Tira y afloja
  tugMs: 25000,         // tiempo máximo
  tugStep: 0.02,        // cuánto mueve cada toque (1 = pantalla entera)
  // Globo con preguntas
  gloFullSec: 40,       // segundos que tarda en explotar un globo que se infla sin parar
  gloAccel: 60,         // se acelera con el tiempo (más chico = más rápido)
  gloWrongPenalty: 0.05, // lo que se infla de golpe al responder mal
  // Papa caliente (todos contra todos)
  papaSeconds: Number(process.env.PAPA_SECONDS) || 75,    // duración de la partida
  papaFuseMin: 5000,    // la mecha de cada papa dura entre estos dos tiempos (no se sabe cuánto)
  papaFuseMax: 13000,
  papaSecondAt: 0.45,   // a partir de este punto de la partida hay DOS papas a la vez
  papaRespawnMs: 1600,  // cuánto tarda en aparecer una papa nueva después de explotar
  papaLandMs: 450,      // al caer en un celu, durante este rato todavía no se puede tocar
  // Juegos en equipo (mínimo 4 jugadores)
  teamShowMs: 5000,     // cuánto se muestra "Sos del equipo…" antes de arrancar
  cqSeconds: Number(process.env.CQ_SECONDS) || 60, // Conquista: duración
  cqGray: 3,            // puntos por pintar un casillero gris
  cqFlip: 1,            // puntos por dar vuelta un casillero del otro equipo
  cqOwn: 2,             // al final, puntos por cada casillero que tiene el equipo
  cqGoldEveryMs: 7000,  // cada cuánto aparece un casillero dorado
  cqGoldMs: 5000,       // cuánto dura dorado
  cqGoldValue: 8,       // puntos por pintar un casillero gris mientras está dorado
  csBombs: [4, 5, 6],   // Código secreto: pasos de cada bomba (gana quien desactiva todas)
  csMaxSeconds: 240,    // si nadie termina, gana quien llegó más lejos
  csWrongLockMs: 1200   // después de un error, la bomba nueva tarda esto en aparecer
};
const TEAM_POINTS = [3, 1, 0]; // puntos de campeonato para cada integrante según el puesto del equipo
const TEAM_GAMES = ['conquista', 'codigo'];
const TEAMS = [
  { name: 'Rojo', color: '#FF3B3B', emoji: '🔴' },
  { name: 'Azul', color: '#2F7BFF', emoji: '🔵' },
  { name: 'Verde', color: '#22C55E', emoji: '🟢' }
];
const POINTS = [4, 3, 2, 1, 0, 0]; // puntos del campeonato por puesto
const CHAMP_ORDER = ['botones', 'vaquero', 'conquista', 'papa', 'tira', 'codigo', 'globo'];
const GAME_NAMES = { botones: 'Tocá lo tuyo', vaquero: 'Duelo del vaquero', tira: 'Tira y afloja', globo: 'Globo con preguntas', papa: 'Papa caliente', conquista: 'Conquista', codigo: 'Código secreto' };

const SKINS = [
  { color: '#FFC800', symbol: '👑' }, { color: '#FF4D4D', symbol: '⭐' },
  { color: '#3D8BFF', symbol: '🌙' }, { color: '#2FCB6B', symbol: '☀️' },
  { color: '#B26BFF', symbol: '💎' }, { color: '#FF8A1F', symbol: '🔥' },
  { color: '#FF6FB5', symbol: '🌸' }, { color: '#22D3EE', symbol: '💧' },
  { color: '#C6F432', symbol: '🍀' }, { color: '#E8E8E8', symbol: '⚡' }
];

// ---- Estado ----
const players = new Map();      // id -> {id,name,skin,score,clients:Set,lastSeen}
const items = new Map();        // juego de botones
const itemByPhone = new Map();
const game = { phase: 'idle', left: 0, endsAt: 0, bag: [], lastPhone: null, nextItem: 1, t: {} };
const pg = { phase: 'idle', left: 0, endsAt: 0, startAt: 0, t: {}, pots: new Map(), next: 1, burns: new Map(), hold: new Map() };
const S = { played: [], draw: null, drawT: null, scene: 'menu', mode: 'single', key: null, qi: 0, total: new Map(), tour: null, results: null, history: new Set(), nextMatch: 1 };

const pub = p => ({ id: p.id, name: p.name, color: p.skin.color, symbol: p.skin.symbol, score: p.score, pts: S.total.get(p.id) || 0, connected: p.clients.size > 0, bot: !!p.bot });
const rnd = (a, b) => a + Math.random() * (b - a);
const lerp = (a, b, t) => a + (b - a) * t;
const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
// Dueño de la partida: el primero que entró (si su celu se desconecta, pasa al siguiente conectado).
const ownerId = () => { const list = [...players.values()].filter(p => !p.bot); const o = list.find(p => p.clients.size) || list[0]; return o ? o.id : null; };
const online = () => [...players.values()].filter(p => p.clients.size);

function tourPub() {
  const t = S.tour; if (!t) return null;
  return {
    game: t.game, label: t.label, stage: t.stage, bye: t.bye || null, rest: t.rest || null, draw: t.draw ? { pairs: t.draw.pairs, bye: t.draw.bye } : null,
    matches: t.matches.map(m => ({ id: m.id, a: m.a, b: m.b, state: m.state, sa: m.sa, sb: m.sb, winner: m.winner, ra: m.ready.a, rb: m.ready.b })),
    tri: t.tri ? { wins: t.tri.wins, diff: t.tri.diff, idx: t.tri.idx } : null
  };
}
const snapshot = () => ({
  scene: S.scene, phase: game.phase, left: game.left, total: CFG.gameSeconds, max: CFG.maxPlayers,
  papa: { phase: pg.phase, left: pg.left, total: CFG.papaSeconds, burns: Object.fromEntries(pg.burns) },
  draw: S.draw,
  prep: S.prep ? { key: S.prep.key, ready: [...S.prep.ready] } : null,
  team: teamPub(),
  owner: ownerId(), mode: S.mode, key: S.key, players: [...players.values()].map(pub), tour: tourPub(), results: S.results
});

function sse(res, type, data) { res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`); }
function broadcast(type, data) {
  const msg = `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const p of players.values()) for (const res of p.clients) res.write(msg);
}
const broadcastState = () => broadcast('state', snapshot());
const scoresMsg = () => { const s = {}; for (const p of players.values()) s[p.id] = p.score; return { scores: s }; };
const duelEvt = (m, t, extra) => broadcast('duel', Object.assign({ mid: m.id, t }, extra || {}));

// =====================================================================
//  JUEGO DE BOTONES (todos contra todos)
// =====================================================================
function clearGameTimers() {
  for (const k of Object.keys(game.t)) { clearTimeout(game.t[k]); clearInterval(game.t[k]); }
  game.t = {};
  for (const it of items.values()) clearTimeout(it.timer);
  items.clear(); itemByPhone.clear();
}

function startBotones() {
  clearGameTimers();
  for (const p of players.values()) p.score = 0;
  S.scene = 'botones'; game.phase = 'countdown'; game.bag = []; game.lastPhone = null;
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
  game.t.end = setTimeout(finishBotones, CFG.gameSeconds * 1000);
  game.t.spawn = setTimeout(spawnLoop, 700);
}

function finishBotones() {
  clearGameTimers();
  game.phase = 'ended'; game.left = 0;
  if (S.mode === 'champ') {
    const list = [...players.values()].filter(p => p.clients.size || p.score);
    const groups = []; const sorted = list.sort((a, b) => b.score - a.score);
    sorted.forEach(p => { const g = groups[groups.length - 1]; if (g && g.score === p.score) g.ids.push(p.id); else groups.push({ score: p.score, ids: [p.id] }); });
    const detail = {}; sorted.forEach(p => { detail[p.id] = p.score + ' pts'; });
    game.phase = 'idle';
    showResults('botones', groups.map(g => g.ids), detail);
  } else broadcastState();
}

const progress = () => Math.min(1, Math.max(0, 1 - (game.endsAt - Date.now()) / (CFG.gameSeconds * 1000)));
const countOn = id => (itemByPhone.get(id) || { size: 0 }).size;

function spawnLoop() {
  if (game.phase !== 'playing') return;
  spawn();
  game.t.spawn = setTimeout(spawnLoop, lerp(CFG.spawnStartMs, CFG.spawnEndMs, progress()) * (0.7 + Math.random() * 0.6));
}

function nextSymbolOwner() {
  for (let tries = 0; tries < 3; tries++) {
    if (!game.bag.length) game.bag = shuffle(online().map(p => p.id));
    while (game.bag.length) { const id = game.bag.pop(); const p = players.get(id); if (p && p.clients.size) return p; }
  }
  return null;
}

function spawn() {
  const pr = progress();
  const maxPer = Math.min(CFG.maxPerPhoneEnd, 1 + Math.floor(pr * CFG.maxPerPhoneEnd));
  let free = online().filter(p => countOn(p.id) < maxPer);
  if (free.length > 1) free = free.filter(p => p.id !== game.lastPhone);
  if (!free.length) return;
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

// =====================================================================
//  PAPA CALIENTE (todos contra todos)
//  La papa aparece en un celu. Si la tocás, sale volando a OTRO celu al azar.
//  Cuando se le termina la mecha (tiempo secreto), explota: quemadura para
//  el dueño del celu donde estaba. Gana el que tiene menos quemaduras.
// =====================================================================
function clearPapa() {
  for (const k of Object.keys(pg.t)) { clearTimeout(pg.t[k]); clearInterval(pg.t[k]); }
  pg.t = {};
  for (const pot of pg.pots.values()) { clearTimeout(pot.fuse); clearTimeout(pot.heatT); }
  pg.pots.clear();
}
const papaEvt = (t, extra) => broadcast('papa', Object.assign({ t }, extra || {}));
const papaProgress = () => Math.min(1, Math.max(0, 1 - (pg.endsAt - Date.now()) / (CFG.papaSeconds * 1000)));
const potHeat = pot => Math.min(3, Math.floor(4 * (Date.now() - pot.born) / (pot.fuseAt - pot.born)));

function startPapa() {
  clearPapa();
  pg.burns = new Map(); pg.hold = new Map();
  for (const p of online()) { pg.burns.set(p.id, 0); pg.hold.set(p.id, 0); }
  S.scene = 'papa'; pg.phase = 'countdown'; pg.left = CFG.papaSeconds;
  broadcastState();
  let n = FAST ? 0 : CFG.countdownFrom;
  const step = () => {
    broadcast('count', { n });
    if (n === 0) {
      pg.phase = 'playing'; pg.startAt = Date.now(); pg.endsAt = Date.now() + CFG.papaSeconds * 1000; pg.left = CFG.papaSeconds;
      broadcastState();
      pg.t.tick = setInterval(() => { pg.left = Math.max(0, Math.round((pg.endsAt - Date.now()) / 1000)); papaEvt('tick', { left: pg.left }); }, 1000);
      pg.t.end = setTimeout(finishPapa, CFG.papaSeconds * 1000);
      pg.t.spawn1 = setTimeout(() => spawnPot(), 600);
      pg.t.spawn2 = setTimeout(() => spawnPot(), CFG.papaSeconds * 1000 * CFG.papaSecondAt);
      return;
    }
    n--; pg.t.count = setTimeout(step, 1000);
  };
  step();
}

function pickPhone(exclude) {
  const list = online().filter(p => !exclude.includes(p.id));
  const pool = list.length ? list : online();
  return pool.length ? pool[Math.floor(Math.random() * pool.length)] : null;
}

function landPot(pot, phoneId, from) {
  const now = Date.now();
  if (pot.phoneId && pot.since) pg.hold.set(pot.phoneId, (pg.hold.get(pot.phoneId) || 0) + (now - pot.since));
  pot.from = from || null; pot.phoneId = phoneId; pot.since = now; pot.landAt = now + CFG.papaLandMs;
  papaEvt('land', { id: pot.id, phoneId, from: pot.from, heat: potHeat(pot), scale: Math.round((1 - 0.3 * papaProgress()) * 100) / 100 });
}

function spawnPot() {
  if (pg.phase !== 'playing') return;
  const phone = pickPhone([]); if (!phone) return;
  const now = Date.now();
  const pot = { id: pg.next++, born: now, fuseAt: now + rnd(CFG.papaFuseMin, CFG.papaFuseMax) * (FAST ? 0.2 : 1), heat: 0 };
  pg.pots.set(pot.id, pot);
  landPot(pot, phone.id, null);
  pot.fuse = setTimeout(() => explodePot(pot), pot.fuseAt - now);
  const heatLoop = () => {
    if (!pg.pots.has(pot.id)) return;
    const h = potHeat(pot);
    if (h !== pot.heat) { pot.heat = h; papaEvt('heat', { id: pot.id, heat: h }); }
    pot.heatT = setTimeout(heatLoop, 250);
  };
  heatLoop();
}

function explodePot(pot) {
  if (!pg.pots.has(pot.id) || pg.phase !== 'playing') return;
  clearTimeout(pot.heatT);
  pg.pots.delete(pot.id);
  const victim = pot.phoneId;
  pg.hold.set(victim, (pg.hold.get(victim) || 0) + (Date.now() - pot.since));
  pg.burns.set(victim, (pg.burns.get(victim) || 0) + 1);
  papaEvt('boom', { id: pot.id, phoneId: victim, burns: Object.fromEntries(pg.burns) });
  const left = pg.endsAt - Date.now();
  if (left > CFG.papaRespawnMs + 2500) pg.t['re' + pot.id] = setTimeout(spawnPot, CFG.papaRespawnMs);
}

// Tocaron la papa en el celu `pid` -> sale volando a otro celu al azar.
function passPot(pid, potId) {
  const pot = pg.pots.get(potId);
  if (!pot || pg.phase !== 'playing' || pot.phoneId !== pid || Date.now() < pot.landAt) return false;
  const exclude = online().length > 2 && pot.from ? [pid, pot.from] : [pid];
  const dest = pickPhone(exclude); if (!dest || dest.id === pid) return false;
  landPot(pot, dest.id, pid);
  return true;
}

// Si un celu se desconecta con la papa encima, la papa se va a otro.
function papaCheckOffline() {
  if (pg.phase !== 'playing') return;
  if (online().length < 2) { finishPapa(); return; }
  for (const pot of pg.pots.values()) { const p = players.get(pot.phoneId); if (!p || !p.clients.size) { const d = pickPhone([pot.phoneId]); if (d) landPot(pot, d.id, null); } }
}

function finishPapa() {
  if (pg.phase !== 'playing' && pg.phase !== 'countdown') return;
  for (const pot of pg.pots.values()) if (pot.since) pg.hold.set(pot.phoneId, (pg.hold.get(pot.phoneId) || 0) + (Date.now() - pot.since));
  clearPapa();
  pg.phase = 'ended'; pg.left = 0;
  const ids = [...pg.burns.keys()].filter(id => players.has(id));
  ids.sort((a, b) => (pg.burns.get(a) - pg.burns.get(b)) || (pg.hold.get(a) - pg.hold.get(b)));
  const groups = [];
  ids.forEach(id => { const g = groups[groups.length - 1]; if (g && pg.burns.get(g[0]) === pg.burns.get(id) && Math.abs(pg.hold.get(g[0]) - pg.hold.get(id)) < 100) g.push(id); else groups.push([id]); });
  const detail = {};
  ids.forEach(id => { const b = pg.burns.get(id); detail[id] = (b === 1 ? '1 quemadura' : b + ' quemaduras') + ' · tuvo la papa ' + (pg.hold.get(id) / 1000).toFixed(1) + ' s'; });
  pg.phase = 'idle';
  showResults('papa', groups, detail);
}

// =====================================================================
//  JUEGOS EN EQUIPO (Conquista y Código secreto)
//  Siempre 2 equipos; con 9 jugadores, 3 de 3. Con 5 o 7, el equipo
//  más chico tiene compensación en Conquista.
// =====================================================================
const TS = { key: null, phase: 'idle', teams: [], t: {}, endsAt: 0, cq: null, cs: null };
const teamOf = pid => TS.teams.findIndex(t => t.members.includes(pid));
function teamPub() {
  if (!TS.key) return null;
  const o = { key: TS.key, phase: TS.phase, draw: !!TS.draw, left: TS.endsAt ? Math.max(0, Math.round((TS.endsAt - Date.now()) / 1000)) : 0,
    teams: TS.teams.map(t => ({ name: t.name, color: t.color, emoji: t.emoji, members: t.members, factor: t.factor, score: t.score })) };
  if (TS.cq) o.cq = { cols: 3, rows: 3, n: 9, board: TS.cq.board, gold: TS.cq.gold };
  if (TS.cs) o.cs = { bombs: CFG.csBombs, st: TS.cs.st.map(csPub) };
  return o;
}
function clearTeam() {
  for (const k of Object.keys(TS.t)) { clearTimeout(TS.t[k]); clearInterval(TS.t[k]); }
  TS.t = {}; TS.key = null; TS.phase = 'idle'; TS.teams = []; TS.cq = null; TS.cs = null; TS.endsAt = 0; TS.draw = 0;
}
function makeTeams() {
  const ids = shuffle(online().map(p => p.id));
  const k = ids.length === 9 && TS.key !== 'conquista' ? 3 : 2;
  const teams = TEAMS.slice(0, k).map(t => Object.assign({}, t, { members: [], score: 0, factor: 1 }));
  ids.forEach((id, i) => teams[i % k].members.push(id));
  const big = Math.max(...teams.map(t => t.members.length));
  teams.forEach(t => { t.factor = TS.key === 'conquista' ? Math.round(big / t.members.length * 100) / 100 : 1; });
  return teams;
}
const teamEvt = (t, extra) => broadcast('team', Object.assign({ t }, extra || {}));

function startTeam(key) {
  if (online().length < 4) return { ok: false, error: 'Los juegos en equipo son de 4 jugadores o más.' };
  clearTeam();
  TS.key = key; TS.teams = makeTeams(); TS.phase = 'teams';
  if (key === 'conquista') cqSetup(); else csSetup();
  S.prep = { id: ++prepSeq, key, ready: new Set() };
  const ms = FAST ? 300 : 1200 + TS.teams.flatMap(t => t.members).length * 700 + 1600;
  TS.draw = Date.now() + ms;
  TS.t.draw = setTimeout(() => { TS.draw = 0; broadcastState(); }, ms);
  S.scene = 'team'; broadcastState();
  return { ok: true };
}
function teamGo() {
  const key = TS.key; if (!key) return;
  TS.phase = 'countdown'; broadcastState();
  let n = FAST ? 0 : CFG.countdownFrom;
  const step = () => {
    broadcast('count', { n });
    if (n === 0) { TS.phase = 'playing'; (key === 'conquista' ? cqStart : csStart)(); broadcastState(); return; }
    n--; TS.t.count = setTimeout(step, 1000);
  };
  step();
}

function finishTeam(detailFn) {
  if (TS.phase === 'ended') return;
  TS.phase = 'ended';
  for (const k of Object.keys(TS.t)) { clearTimeout(TS.t[k]); clearInterval(TS.t[k]); }
  const order = TS.teams.map((t, i) => i).sort((a, b) => TS.teams[b].score - TS.teams[a].score);
  const groups = [], ptsList = [], detail = {};
  let rank = 0;
  order.forEach((ti, j) => {
    const t = TS.teams[ti], mem = t.members.filter(id => players.has(id));
    const prev = j > 0 ? TS.teams[order[j - 1]] : null;
    if (prev && prev.score === t.score) { groups[groups.length - 1].push(...mem); }
    else { rank = j; groups.push(mem); ptsList.push(TEAM_POINTS[Math.min(rank, TEAM_POINTS.length - 1)]); }
    mem.forEach(id => { detail[id] = `${t.emoji} Equipo ${t.name} · ` + detailFn(t); });
  });
  const key = TS.key, teams = TS.teams.map(t => ({ name: t.name, emoji: t.emoji, color: t.color, score: t.score, members: t.members }));
  clearTeam();
  showResults(key, groups, detail, ptsList, teams);
}

// ---------------- CONQUISTA ----------------
// 9 casilleros por celu, siempre 2 equipos. Casillero gris: la bolita alterna los
// dos colores y al tocarlo queda del color que mostraba (vale cqGray puntos).
// Casillero pintado: al tocarlo gira y pasa al otro color (vale cqFlip puntos).
// Al final, cada casillero que tenga el equipo suma cqOwn puntos más.
function cqSetup() {
  const ids = TS.teams.flatMap(t => t.members);
  TS.cq = { n: 9, cols: 3, rows: 3, board: {}, vals: {}, gold: null };
  for (const id of ids) { TS.cq.board[id] = Array(9).fill(-1); TS.cq.vals[id] = Array(9).fill(1); }
}
const cqScores = () => TS.teams.map(t => Math.round(t.score));
function cqStart() {
  TS.teams.forEach(t => { t.score = 0; t.raw = 0; });
  TS.endsAt = Date.now() + CFG.cqSeconds * 1000;
  TS.t.tick = setInterval(() => teamEvt('tick', { left: Math.max(0, Math.round((TS.endsAt - Date.now()) / 1000)), scores: cqScores() }), 1000);
  TS.t.end = setTimeout(() => {
    for (const id in TS.cq.board) TS.cq.board[id].forEach(t => { if (t >= 0) { TS.teams[t].raw++; TS.teams[t].score += CFG.cqOwn * TS.teams[t].factor; } });
    TS.teams.forEach(t => { t.score = Math.round(t.score); });
    finishTeam(t => `${t.score} puntos · ${t.raw} casilleros al final` + (t.factor !== 1 ? ` (×${t.factor})` : ''));
  }, CFG.cqSeconds * 1000);
  TS.t.gold = setInterval(cqGold, FAST ? 1500 : CFG.cqGoldEveryMs);
}
function cqGold() { // un casillero GRIS se pone dorado un rato
  const opts = [];
  for (const id in TS.cq.board) { const p = players.get(id); if (p && p.clients.size) TS.cq.board[id].forEach((t, i) => { if (t < 0) opts.push([id, i]); }); }
  if (!opts.length) return;
  const [ph, i] = opts[Math.floor(Math.random() * opts.length)];
  TS.cq.gold = { ph, i, until: Date.now() + CFG.cqGoldMs };
  teamEvt('gold', { ph, i, ms: CFG.cqGoldMs });
  clearTimeout(TS.t.goldOff);
  TS.t.goldOff = setTimeout(() => { if (TS.cq && TS.cq.gold && TS.cq.gold.ph === ph && TS.cq.gold.i === i) { TS.cq.gold = null; teamEvt('gold', { ph: null }); } }, CFG.cqGoldMs);
}
function cqTap(pid, body) {
  if (!TS.cq || TS.phase !== 'playing') return false;
  const i = Number(body.i), b = TS.cq.board[pid];
  if (!b || !(i >= 0 && i < b.length)) return false;
  let team, pts;
  if (b[i] < 0) { // gris: queda del color que mostraba la bolita
    team = Number(body.team); if (!(team === 0 || team === 1)) return false;
    const g = TS.cq.gold, isGold = g && g.ph === pid && g.i === i;
    pts = isGold ? CFG.cqGoldValue : CFG.cqGray;
    if (isGold) { TS.cq.gold = null; clearTimeout(TS.t.goldOff); }
  } else { team = 1 - b[i]; pts = CFG.cqFlip; } // pintado: gira al otro color
  b[i] = team;
  TS.teams[team].score += pts * TS.teams[team].factor;
  teamEvt('cell', { ph: pid, i, team, pts, scores: cqScores() });
  return true;
}

// ---------------- CÓDIGO SECRETO ----------------
// En cada paso, a un integrante le aparece el desafío ("3 × 7 =") y a OTRO
// integrante las 4 opciones. El primero tiene que decirle al segundo qué tocar.
const DESAFIOS = require('./desafios.js');
let desBag = [];
const COLORS = [['🔴', 'ROJO'], ['🟢', 'VERDE'], ['🔵', 'AZUL'], ['🟡', 'AMARILLO']];
function makeChallenge() {
  const r = Math.random();
  const opts4 = (ans, wrong) => { const o = shuffle([ans, ...wrong]); return { opts: o, ans: o.indexOf(ans) }; };
  const numWrong = (ans, spread) => { const w = new Set(); while (w.size < 3) { const v = ans + Math.round(rnd(-spread, spread)); if (v !== ans && v >= 0) w.add(String(v)); } return [...w]; };
  if (r < 0.2) { // color
    const c = COLORS[Math.floor(Math.random() * 4)];
    return Object.assign({ text: `${c[0]} ${c[1]}` }, opts4(c[0] + ' ' + c[1][0] + c[1].slice(1).toLowerCase(), COLORS.filter(x => x !== c).map(x => x[0] + ' ' + x[1][0] + x[1].slice(1).toLowerCase())));
  }
  if (r < 0.45) { // cuenta
    const k = Math.random(); let text, ans;
    if (k < 0.45) { const a = 2 + Math.floor(Math.random() * 8), b = 2 + Math.floor(Math.random() * 8); text = `${a} × ${b} =`; ans = a * b; }
    else if (k < 0.75) { const a = 5 + Math.floor(Math.random() * 45), b = 3 + Math.floor(Math.random() * 30); text = `${a} + ${b} =`; ans = a + b; }
    else { const a = 20 + Math.floor(Math.random() * 60), b = 3 + Math.floor(Math.random() * 18); text = `${a} − ${b} =`; ans = a - b; }
    return Object.assign({ text }, opts4(String(ans), numWrong(ans, ans > 20 ? 10 : 5)));
  }
  if (r < 0.55) { // serie
    const st = 1 + Math.floor(Math.random() * 10), d = [2, 3, 5, 10][Math.floor(Math.random() * 4)];
    const ans = st + 3 * d;
    return Object.assign({ text: `Seguí la serie: ${st}, ${st + d}, ${st + 2 * d}, …` }, opts4(String(ans), numWrong(ans, d * 1.5 + 2)));
  }
  if (!desBag.length) desBag = shuffle(DESAFIOS.slice());
  const q = desBag.pop();
  return Object.assign({ text: q[0] }, opts4(q[1], q.slice(2)));
}
function csSetup() { TS.cs = { st: TS.teams.map(() => ({ bomb: 0, step: 0, cur: null, lastTapper: null, lockUntil: 0, done: false })) }; }
function csPub(st) { return { bomb: st.bomb, step: st.step, done: st.done, cur: st.cur && Object.assign({ caller: st.cur.caller, tapper: st.cur.tapper, text: st.cur.text, opts: st.cur.opts }, FAST ? { ans: st.cur.ans } : {}) }; }
function csLen(st) { return CFG.csBombs[Math.min(st.bomb, CFG.csBombs.length - 1)]; }
function csNewStep(ti) {
  const st = TS.cs.st[ti], mem = TS.teams[ti].members.filter(id => { const p = players.get(id); return p && p.clients.size; });
  const pool = mem.length >= 2 ? mem : TS.teams[ti].members;
  let tapper = pool[Math.floor(Math.random() * pool.length)];
  if (pool.length > 2 && tapper === st.lastTapper) tapper = pool.filter(x => x !== tapper)[Math.floor(Math.random() * (pool.length - 1))];
  const callers = pool.filter(x => x !== tapper);
  const caller = callers[Math.floor(Math.random() * callers.length)];
  st.lastTapper = tapper;
  st.cur = Object.assign({ caller, tapper }, makeChallenge());
  teamEvt('cs', { team: ti, st: csPub(st), len: csLen(st) });
}
function csScoreOf(st) { let s = 0; for (let b = 0; b < st.bomb; b++) s += CFG.csBombs[b]; return s + st.step; }
function csStart() {
  TS.endsAt = Date.now() + CFG.csMaxSeconds * 1000;
  TS.t.tick = setInterval(() => teamEvt('tick', { left: Math.max(0, Math.round((TS.endsAt - Date.now()) / 1000)) }), 1000);
  TS.t.end = setTimeout(() => csFinish(), CFG.csMaxSeconds * 1000);
  TS.teams.forEach((t, i) => csNewStep(i));
}
function csFinish() {
  TS.teams.forEach((t, i) => { const st = TS.cs.st[i]; t.score = csScoreOf(st); t.bombsDone = st.bomb; t.stepNow = st.step; });
  const total = CFG.csBombs.length;
  finishTeam(t => t.bombsDone >= total ? `¡desactivó las ${total} bombas!` : `${t.bombsDone} de ${total} bombas` + (t.stepNow ? ` y ${t.stepNow} paso${t.stepNow > 1 ? 's' : ''}` : ''));
}
function csAnswer(pid, body) {
  if (!TS.cs || TS.phase !== 'playing') return false;
  const ti = teamOf(pid); if (ti < 0) return false;
  const st = TS.cs.st[ti];
  if (!st.cur || st.cur.tapper !== pid || Date.now() < st.lockUntil || st.done) return false;
  if (Number(body.opt) === st.cur.ans) {
    st.step++;
    if (st.step >= csLen(st)) {
      st.bomb++; st.step = 0; TS.teams[ti].bombsDone = st.bomb;
      teamEvt('csok', { team: ti, defused: true, bomb: st.bomb });
      if (st.bomb >= CFG.csBombs.length) { st.done = true; st.cur = null; TS.teams.forEach((t, i) => { t.bombsDone = TS.cs.st[i].bomb; }); csFinish(); return true; }
      st.cur = null; st.lockUntil = Date.now() + 1200;
      TS.t['nb' + ti] = setTimeout(() => csNewStep(ti), 1200);
      return true;
    }
    teamEvt('csok', { team: ti, defused: false });
    csNewStep(ti);
  } else {
    st.step = 0; st.cur = null; st.lockUntil = Date.now() + CFG.csWrongLockMs;
    teamEvt('csbad', { team: ti, by: pid });
    TS.t['wb' + ti] = setTimeout(() => csNewStep(ti), CFG.csWrongLockMs);
  }
  return true;
}
// Si se desconecta alguien que tenía que decir o tocar, se rearma el paso.
function teamCheckOffline() {
  if (TS.phase !== 'playing' || !TS.cs) return;
  TS.cs.st.forEach((st, ti) => {
    if (!st.cur) return;
    const off = id => { const p = players.get(id); return !p || !p.clients.size; };
    if (off(st.cur.caller) || off(st.cur.tapper)) csNewStep(ti);
  });
}

// =====================================================================
//  BOTS DE PRUEBA 🤖 (para probar solo). Los agrega el dueño desde el menú.
//  Escuchan los mismos mensajes que un celu y responden como un jugador.
// =====================================================================
const botLater = (fn, a, b) => setTimeout(() => { try { fn(); } catch (e) { console.error('BOT', e.stack); } }, rnd(a, b));
function botApi(route, pid, body) {
  const data = JSON.stringify(Object.assign({}, body, { pid }));
  const r = http.request({ host: '127.0.0.1', port: PORT, path: route, method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } });
  r.on('response', x => x.resume()); r.on('error', () => {}); r.end(data);
}
function addBot() {
  if (players.size >= CFG.maxPlayers) return false;
  const used = new Set([...players.values()].map(x => x.skin));
  const skin = SKINS.find(sk => !used.has(sk)) || SKINS[0];
  const n = [...players.values()].filter(x => x.bot).length + 1;
  const p = { id: crypto.randomBytes(5).toString('hex'), name: '🤖 Bot ' + n, skin, score: 0, clients: new Set(), lastSeen: Date.now(), bot: true, readied: new Set() };
  p.clients.add({ write: msg => botHear(p, msg), end() {} });
  players.set(p.id, p);
  broadcastState();
  return true;
}
function clearBots() { for (const p of [...players.values()]) if (p.bot) players.delete(p.id); broadcastState(); }
function botHear(p, msg) {
  const ev = /^event: (\w+)\ndata: (.*)$/m.exec(msg); if (!ev) return;
  const type = ev[1]; let d; try { d = JSON.parse(ev[2]); } catch (e) { return; }
  const id = p.id;
  if (type === 'state') {
    const m = S.tour && !S.tour.draw && S.tour.matches.find(x => (x.a === id || x.b === id) && x.state === 'ready');
    if (m && !p.readied.has(m.id)) { p.readied.add(m.id); botLater(() => botApi('/api/ready', id, { mid: m.id }), 800, 2000); }
    if (S.prep && !(TS.draw && S.scene === 'team') && !p.readied.has('p' + S.prep.id)) { p.readied.add('p' + S.prep.id); botLater(() => prepReady(id), 600, 1800); }
  } else if (type === 'spawn') {
    if (d.kind !== 'bomb' && d.owner === id && Math.random() < 0.7) botLater(() => tap(id, d.id), 450, 1300);
    if (d.kind === 'bomb' && d.phoneId === id && Math.random() < 0.75) botLater(() => defuse(id, d.id), 600, 1500);
  } else if (type === 'duel') {
    const m = S.tour && S.tour.matches.find(x => x.id === d.mid); if (!m || (m.a !== id && m.b !== id)) return;
    if (d.t === 'go') botLater(() => botApi('/api/duel', id, { mid: m.id, act: 'tap' }), 380, 900);
    if (d.t === 'q' && d.to === id) botLater(() => { if (m.d && m.d.q) botApi('/api/duel', id, { mid: m.id, act: 'ans', opt: Math.random() < 0.8 ? m.d.q.ans : (m.d.q.ans + 1) % 3 }); }, 2000, 4500);
  } else if (type === 'papa') {
    if (d.t === 'land' && d.phoneId === id) botLater(() => passPot(id, d.id), 700, 1800);
  } else if (type === 'team') {
    if (d.t === 'cs' && d.st.cur && d.st.cur.tapper === id) botLater(() => {
      const st = TS.cs && TS.cs.st[d.team]; if (!st || !st.cur || st.cur.tapper !== id) return;
      csAnswer(id, { opt: Math.random() < 0.85 ? st.cur.ans : (st.cur.ans + 1) % 4 });
    }, 1500, 3200);
  }
}
// Tira y afloja y Conquista: los bots tocan seguido.
setInterval(() => {
  for (const p of players.values()) {
    if (!p.bot) continue;
    if (S.scene === 'duels' && S.tour && S.tour.game === 'tira') {
      const m = S.tour.matches.find(x => (x.a === p.id || x.b === p.id) && x.state === 'playing');
      if (m) botApi('/api/duel', p.id, { mid: m.id, act: 'pull', n: Math.random() < 0.6 ? 1 : 2 });
    }
    if (S.scene === 'team' && TS.key === 'conquista' && TS.phase === 'playing' && Math.random() < 0.55) {
      const ti = teamOf(p.id); if (ti < 0) continue;
      const i = Math.floor(Math.random() * 9), cur = TS.cq.board[p.id][i];
      if (cur === ti) continue; // un bot no da vuelta los suyos
      cqTap(p.id, { i, team: Math.random() < 0.7 ? ti : 1 - ti });
    }
  }
}, 280);

// =====================================================================
//  CAMPEONATO / RESULTADOS
// =====================================================================
// En el campeonato, los juegos en equipo se saltean si hay menos de 4 jugadores.
// Campeonato en orden al azar: cada vez se sortea uno de los que faltan.
const champLeft = () => CHAMP_ORDER.filter(k => !S.played.includes(k) && (!TEAM_GAMES.includes(k) || online().length >= 4));
function champDraw() {
  const left = champLeft(); if (!left.length) return { ok: false };
  const pick = left[Math.floor(Math.random() * left.length)];
  S.scene = 'draw';
  S.draw = { kind: 'game', pick, left, played: [...S.played], n: S.played.length + 1, total: S.played.length + left.length };
  S.played.push(pick);
  broadcastState();
  clearTimeout(S.drawT); S.drawT = setTimeout(() => { S.draw = null; launch(pick); }, FAST ? 800 : 6200);
  return { ok: true };
}
function showResults(key, groups, detail, ptsList, teams) {
  const rows = []; let pos = 0;
  groups.forEach((g, gi) => {
    const pts = ptsList ? (ptsList[gi] || 0) : (POINTS[Math.min(pos, POINTS.length - 1)] || 0);
    const place = ptsList ? gi + 1 : pos + 1;
    g.forEach(id => {
      rows.push({ id, place, pts, detail: detail && detail[id] });
      if (S.mode === 'champ') S.total.set(id, (S.total.get(id) || 0) + pts);
    });
    pos += g.length;
  });
  const next = S.mode === 'champ' && champLeft().length ? 'draw' : null;
  S.scene = 'results'; S.tour = null;
  S.results = { game: key, name: GAME_NAMES[key], rows, next, teams: teams || null, nextName: next ? 'Sorteo del próximo juego' : null, champ: S.mode === 'champ' };
  broadcastState();
}

function launch(key) {
  S.key = key;
  if (key === 'botones') { openPrep(key); return { ok: true }; }
  if (TEAM_GAMES.includes(key)) return startTeam(key);
  if (key === 'papa') {
    if (online().length < 2) return { ok: false, error: 'Para la papa caliente hacen falta al menos 2 jugadores.' };
    openPrep(key); return { ok: true };
  }
  return startTour(key);
}

// Pantalla previa: explica el juego y espera que todos toquen ¡Listo!
let prepSeq = 0;
function openPrep(key) { S.prep = { id: ++prepSeq, key, ready: new Set() }; S.scene = 'prep'; broadcastState(); }
function prepReady(pid) { if (TS.draw && S.scene === 'team') return false; if (!S.prep || !players.has(pid)) return false; S.prep.ready.add(pid); broadcastState(); checkPrep(); return true; }
function checkPrep() {
  if (!S.prep) return;
  const on = online(); if (!on.length || !on.every(p => S.prep.ready.has(p.id))) return;
  const key = S.prep.key; S.prep = null;
  if (key === 'botones') startBotones(); else if (key === 'papa') startPapa(); else if (TEAM_GAMES.includes(key)) teamGo();
}

function goMenu() {
  S.prep = null;
  clearGameTimers(); clearTour(); clearPapa(); pg.phase = 'idle'; clearTeam();
  clearTimeout(S.drawT); S.draw = null; S.played = [];
  S.scene = 'menu'; S.results = null; S.mode = 'single'; S.key = null; S.total = new Map(); S.qi = 0;
  game.phase = 'idle';
  broadcastState();
}

// =====================================================================
//  DUELOS 1 vs 1 (llaves con sorteo, triangular y final)
// =====================================================================
const pairKey = (a, b) => [a, b].sort().join('|');

function clearTour() {
  if (!S.tour) return;
  clearTimeout(S.tour.timer);
  S.tour.matches.forEach(clearMatch);
  S.tour = null;
}

function startTour(gameKey) {
  const ids = online().map(p => p.id);
  if (ids.length < 2) return { ok: false, error: 'Hacen falta al menos 2 jugadores conectados.' };
  clearTour();
  S.scene = 'duels'; S.results = null;
  S.tour = { game: gameKey, alive: shuffle([...ids]), outs: [], stage: '', label: '', matches: [], tri: null, finalTop: null, roundNo: 0, bye: null, rest: null, timer: null };
  nextStage();
  return { ok: true };
}

function pairUp(ids) {
  let best = null, bestRep = 1e9;
  for (let k = 0; k < 80; k++) {
    const a = shuffle([...ids]); let rep = 0; const pairs = [];
    for (let i = 0; i + 1 < a.length; i += 2) { pairs.push([a[i], a[i + 1]]); if (S.history.has(pairKey(a[i], a[i + 1]))) rep++; }
    if (rep < bestRep) { bestRep = rep; best = { pairs, bye: a.length % 2 ? a[a.length - 1] : null }; if (!rep) break; }
  }
  return best;
}

function newMatch(a, b) {
  S.history.add(pairKey(a, b));
  return { id: S.nextMatch++, a, b, state: 'ready', ready: { a: false, b: false }, sa: 0, sb: 0, winner: null, diff: 0, timers: [], d: null };
}

function nextStage() {
  const t = S.tour; if (!t) return;
  clearTimeout(t.timer);
  t.bye = null; t.rest = null;
  const n = t.alive.length;
  if (n === 3) {
    t.stage = 'tri';
    const ids = shuffle([...t.alive]);
    t.tri = { ids, plays: shuffle([[0, 1], [1, 2], [0, 2]]), idx: 0, wins: {}, diff: {} };
    ids.forEach(id => { t.tri.wins[id] = 0; t.tri.diff[id] = 0; });
    startTriMatch(); return;
  }
  if (n === 2) { t.stage = 'final'; t.label = 'Final'; t.matches = [newMatch(t.alive[0], t.alive[1])]; }
  else {
    t.roundNo++; t.stage = 'ko'; t.label = n === 4 ? 'Semifinales' : 'Ronda ' + t.roundNo;
    const { pairs, bye } = pairUp(t.alive);
    t.matches = pairs.map(p => newMatch(p[0], p[1])); t.bye = bye;
  }
  const ms = FAST ? 500 : 3000 + t.matches.length * 1300 + 1800;
  t.draw = { pairs: t.matches.map(m => [m.a, m.b]), bye: t.bye, until: Date.now() + ms };
  t.timer = setTimeout(() => { if (S.tour === t) { t.draw = null; broadcastState(); } }, ms);
  broadcastState();
}

function startTriMatch() {
  const t = S.tour, tr = t.tri; const pr = tr.plays[tr.idx];
  const a = tr.ids[pr[0]], b = tr.ids[pr[1]];
  t.rest = tr.ids.find(id => id !== a && id !== b);
  t.label = `Triangular · partido ${tr.idx + 1} de 3`;
  t.matches = [newMatch(a, b)];
  broadcastState();
}

function clearMatch(m) {
  m.timers.forEach(h => { clearTimeout(h); clearInterval(h); });
  m.timers = [];
}
const later = (m, fn, ms) => { const h = setTimeout(fn, ms); m.timers.push(h); return h; };

function findMatch(mid) { return S.tour && S.tour.matches.find(m => m.id === mid); }

function setReady(pid, mid) {
  if (S.tour && S.tour.draw) return false;
  const m = findMatch(mid);
  if (!m || m.state !== 'ready') return false;
  if (pid === m.a) m.ready.a = true; else if (pid === m.b) m.ready.b = true; else return false;
  broadcastState();
  if (m.ready.a && m.ready.b) startMatch(m);
  return true;
}

function startMatch(m) {
  m.state = 'countdown'; broadcastState();
  let n = FAST ? 0 : 3;
  const step = () => {
    duelEvt(m, 'count', { n });
    if (n === 0) { m.state = 'playing'; broadcastState(); DUELS[S.tour.game].begin(m); return; }
    n--; later(m, step, 1000);
  };
  step();
}

function finishMatch(m, winnerId, diff) {
  if (m.state === 'done') return;
  clearMatch(m);
  m.state = 'done'; m.winner = winnerId; m.diff = Math.max(0, Math.round(diff || 0));
  duelEvt(m, 'end', { winner: winnerId });
  broadcastState();
  afterMatch(m);
}

function afterMatch(m) {
  const t = S.tour; if (!t) return;
  const loser = m.winner === m.a ? m.b : m.a;
  const wait = FAST ? 200 : 3800;
  if (t.stage === 'tri') {
    const tr = t.tri;
    tr.wins[m.winner]++; tr.diff[m.winner] += m.diff; tr.diff[loser] -= m.diff;
    t.timer = setTimeout(() => {
      tr.idx++;
      if (tr.idx < 3) startTriMatch();
      else {
        const ranked = shuffle([...tr.ids]).sort((x, y) => tr.wins[y] - tr.wins[x] || tr.diff[y] - tr.diff[x]);
        t.finalTop = ranked; finishTour();
      }
    }, wait);
    return;
  }
  if (!t.matches.every(x => x.state === 'done')) { return; }
  t.timer = setTimeout(() => {
    const winners = t.matches.map(x => x.winner);
    if (t.stage === 'final') {
      const mm = t.matches[0]; t.finalTop = [mm.winner, mm.winner === mm.a ? mm.b : mm.a]; finishTour(); return;
    }
    t.outs.push(t.matches.map(x => ({ id: x.winner === x.a ? x.b : x.a, diff: x.diff })));
    if (t.bye) winners.push(t.bye);
    t.alive = winners;
    nextStage();
  }, wait);
}

function finishTour() {
  const t = S.tour; if (!t) return;
  const order = [...t.finalTop];
  for (let r = t.outs.length - 1; r >= 0; r--) t.outs[r].sort((x, y) => y.diff - x.diff).forEach(x => { if (!order.includes(x.id)) order.push(x.id); });
  online().forEach(p => { if (!order.includes(p.id)) order.push(p.id); });
  showResults(t.game, order.map(id => [id]));
}

// Si alguien se desconecta en medio del duelo, pierde por abandono
function checkForfeits() {
  const t = S.tour; if (!t) return;
  const now = Date.now();
  for (const m of t.matches) {
    if (m.state === 'done') continue;
    const off = id => { const p = players.get(id); return !p || (!p.clients.size && now - p.lastSeen > 20000); };
    const oa = off(m.a), ob = off(m.b);
    if (oa || ob) finishMatch(m, oa && !ob ? m.b : (ob && !oa ? m.a : (Math.random() < .5 ? m.a : m.b)), 0);
  }
}

// ---------- Duelo del vaquero ----------
const DECOYS = ['#FF4D4D', '#3D8BFF', '#FFC800', '#B26BFF', '#FF8A1F'];
const vq = {
  begin(m) { m.d = { phase: 'idle', lock: { a: 0, b: 0 }, goAt: 0 }; vq.round(m); },
  round(m) {
    const d = m.d; if (m.state !== 'playing') return;
    d.phase = 'flashing'; d.lock = { a: 0, b: 0 };
    duelEvt(m, 'wait', { sa: m.sa, sb: m.sb });
    const k = FAST ? 0.05 : 1;
    let at = rnd(1200, 2500) * k, last = null;
    const nd = 2 + Math.floor(Math.random() * 3);
    for (let i = 0; i < nd; i++) {
      let c; do { c = DECOYS[Math.floor(Math.random() * DECOYS.length)]; } while (c === last); last = c;
      later(m, () => duelEvt(m, 'on', { color: c }), at); at += 420 * k;
      later(m, () => duelEvt(m, 'off'), at); at += rnd(300, 800) * k;
    }
    at += rnd(300, 1400) * k;
    later(m, () => {
      d.phase = 'go'; d.goAt = Date.now(); duelEvt(m, 'go');
      later(m, () => {
        if (d.phase !== 'go') return;
        d.phase = 'between'; duelEvt(m, 'nobody');
        later(m, () => vq.round(m), 1500 * k);
      }, FAST ? 1500 : CFG.vqGoTimeoutMs);
    }, at);
  },
  act(m, pid, body) {
    if (body.act !== 'tap') return;
    const d = m.d; if (!d || m.state !== 'playing') return;
    const side = pid === m.a ? 'a' : 'b', now = Date.now();
    if (d.lock[side] > now) return;
    if (d.phase === 'flashing') { d.lock[side] = now + CFG.vqLockMs; duelEvt(m, 'false', { pid, ms: CFG.vqLockMs }); return; }
    if (d.phase !== 'go') return;
    d.phase = 'between';
    if (side === 'a') m.sa++; else m.sb++;
    duelEvt(m, 'point', { pid, ms: now - d.goAt, sa: m.sa, sb: m.sb });
    broadcastState();
    if (Math.max(m.sa, m.sb) >= CFG.vqTarget) { later(m, () => finishMatch(m, pid, Math.abs(m.sa - m.sb)), FAST ? 10 : 1200); }
    else later(m, () => vq.round(m), FAST ? 10 : 2200);
  }
};

// ---------- Tira y afloja ----------
const tug = {
  begin(m) {
    m.d = { pos: 0, endsAt: Date.now() + CFG.tugMs };
    m.timers.push(setInterval(() => tug.tick(m), 100));
  },
  tick(m) {
    const d = m.d; if (m.state !== 'playing') return;
    duelEvt(m, 'tug', { pos: Math.round(d.pos * 1000) / 1000, left: Math.max(0, Math.ceil((d.endsAt - Date.now()) / 1000)) });
    if (Date.now() >= d.endsAt) {
      if (Math.abs(d.pos) < 0.03) { d.endsAt += 5000; duelEvt(m, 'sudden'); return; } // desempate
      tug.win(m);
    }
  },
  win(m) { finishMatch(m, m.d.pos > 0 ? m.a : m.b, Math.abs(m.d.pos) * 100); },
  act(m, pid, body) {
    if (body.act !== 'pull' || m.state !== 'playing') return;
    const n = Math.min(6, Math.max(0, Math.floor(Number(body.n) || 0)));
    m.d.pos += (pid === m.a ? 1 : -1) * n * CFG.tugStep;
    m.d.pos = Math.max(-1, Math.min(1, m.d.pos));
    if (Math.abs(m.d.pos) >= 1) { tug.tick(m); tug.win(m); }
  }
};

// ---------- Globo con preguntas ----------
let qBag = [];
function nextQuestion() {
  if (!qBag.length) qBag = shuffle(QUESTIONS.map((_, i) => i));
  const raw = QUESTIONS[qBag.pop()];
  const opts = shuffle([raw[1], raw[2], raw[3]]);
  return { text: raw[0], opts, ans: opts.indexOf(raw[1]) };
}
const glo = {
  begin(m) {
    m.d = { size: { a: 0, b: 0 }, turn: Math.random() < 0.5 ? 'a' : 'b', el: 0, last: Date.now(), q: null };
    glo.ask(m);
    m.timers.push(setInterval(() => glo.tick(m), 100));
  },
  who(m) { return m.d.turn === 'a' ? m.a : m.b; },
  ask(m) {
    const d = m.d; d.q = nextQuestion();
    duelEvt(m, 'q', { to: glo.who(m), text: d.q.text, opts: d.q.opts });
  },
  tick(m) {
    const d = m.d; if (m.state !== 'playing') return;
    const now = Date.now(), dt = (now - d.last) / 1000; d.last = now; d.el += dt;
    d.size[d.turn] += (1 / CFG.gloFullSec) * (1 + d.el / CFG.gloAccel) * dt;
    glo.push(m);
  },
  push(m) {
    const d = m.d;
    duelEvt(m, 'glo', { a: Math.min(1, d.size.a), b: Math.min(1, d.size.b), turn: glo.who(m) });
    if (d.size[d.turn] >= 1) {
      const loser = glo.who(m);
      duelEvt(m, 'pop', { loser });
      finishMatch(m, loser === m.a ? m.b : m.a, Math.round(Math.abs(d.size.a - d.size.b) * 100));
    }
  },
  act(m, pid, body) {
    const d = m.d; if (body.act !== 'ans' || !d || m.state !== 'playing' || pid !== glo.who(m) || !d.q) return;
    if (Number(body.opt) === d.q.ans) {
      d.turn = d.turn === 'a' ? 'b' : 'a'; d.last = Date.now();
      duelEvt(m, 'ok', { pid });
      glo.ask(m);
    } else {
      d.size[d.turn] += CFG.gloWrongPenalty;
      duelEvt(m, 'bad', { pid });
      if (d.size[d.turn] >= 1) { glo.push(m); return; }
      glo.ask(m);
    }
    glo.push(m);
  }
};
const DUELS = { vaquero: { begin: vq.begin, act: vq.act }, tira: { begin: tug.begin, act: tug.act }, globo: { begin: glo.begin, act: glo.act } };

// =====================================================================
//  Jugadores y limpieza
// =====================================================================
const busy = () => S.scene === 'draw' || S.scene === 'prep' || S.scene === 'duels' || S.scene === 'papa' || S.scene === 'team' || (S.scene === 'botones' && game.phase !== 'ended');

function removePlayer(id) {
  const p = players.get(id); if (!p) return;
  for (const it of [...(itemByPhone.get(id) || [])]) removeItem(it, 'expire');
  for (const res of p.clients) { try { res.end(); } catch (e) { /* nada */ } }
  players.delete(id); S.total.delete(id);
  if (!players.size) goMenu(); else broadcastState();
}

setInterval(() => {
  if (!busy()) {
    const now = Date.now();
    for (const p of [...players.values()]) if (!p.clients.size && now - p.lastSeen > 30000) removePlayer(p.id);
  }
  checkForfeits();
  papaCheckOffline();
  checkPrep();
  teamCheckOffline();
}, 4000);
setInterval(() => { for (const p of players.values()) for (const res of p.clients) res.write(': ping\n\n'); }, 15000);

// =====================================================================
//  HTTP
// =====================================================================
function json(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}
function readBody(req, cb) {
  let raw = '';
  req.on('data', c => { raw += c; if (raw.length > 4096) req.destroy(); });
  req.on('end', () => { try { cb(JSON.parse(raw || '{}')); } catch (e) { if (!(e instanceof SyntaxError)) console.error("ERR", e.stack); cb({}); } });
}

function handleApi(req, res, route) {
  readBody(req, body => {
    const pid = String(body.pid || '');
    if (route === '/api/join') {
      let p = players.get(pid);
      if (!p) {
        const canJoin = S.scene === 'menu' || S.scene === 'results' || (S.scene === 'botones' && game.phase === 'ended');
        if (!canJoin) return json(res, 409, { error: 'Hay una partida en curso. Esperá a que termine.' });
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

    const ownerOnly = ['/api/start', '/api/next', '/api/menu', '/api/end'];
    if (ownerOnly.includes(route) && pid !== ownerId()) return json(res, 200, { ok: false, error: 'Eso lo maneja el dueño de la partida.' });
    if (route === '/api/bot') { // solo el dueño, solo en el menú
      if (pid !== ownerId() || S.scene !== 'menu') return json(res, 200, { ok: false });
      if (body.act === 'clear') { clearBots(); return json(res, 200, { ok: true }); }
      return json(res, 200, { ok: addBot(), error: players.size >= CFG.maxPlayers ? 'La sala está llena.' : undefined });
    }
    if (route === '/api/end') { goMenu(); return json(res, 200, { ok: true }); } // terminar torneo/juego en cualquier momento
    if (route === '/api/start') {
      const mode = String(body.mode || '');
      const inMenu = S.scene === 'menu' || S.scene === 'results' || (S.scene === 'botones' && game.phase === 'ended');
      if (!inMenu) return json(res, 200, { ok: false });
      if (mode === 'campeonato') {
        if (online().length < 2) return json(res, 200, { ok: false, error: 'Para el campeonato hacen falta al menos 2 jugadores.' });
        S.mode = 'champ'; S.qi = 0; S.total = new Map(); S.history = new Set(); S.played = [];
        return json(res, 200, champDraw());
      }
      if (!GAME_NAMES[mode]) return json(res, 200, { ok: false });
      S.mode = 'single'; S.total = new Map();
      return json(res, 200, launch(mode));
    }
    if (route === '/api/next') { // campeonato: pasar al siguiente juego
      if (S.scene !== 'results' || !S.results || !S.results.champ || !S.results.next) return json(res, 200, { ok: false });
      return json(res, 200, champDraw());
    }
    if (route === '/api/menu') {
      if (S.scene === 'menu' || S.scene === 'results' || (S.scene === 'botones' && game.phase === 'ended')) { goMenu(); return json(res, 200, { ok: true }); }
      return json(res, 200, { ok: false });
    }
    if (route === '/api/prepready') return json(res, 200, { ok: prepReady(pid) });
    if (route === '/api/ready') return json(res, 200, { ok: setReady(pid, Number(body.mid)) });
    if (route === '/api/duel') {
      const m = findMatch(Number(body.mid));
      if (m && (pid === m.a || pid === m.b) && S.tour) DUELS[S.tour.game].act(m, pid, body);
      return json(res, 200, { ok: true });
    }
    if (route === '/api/cq') return json(res, 200, { ok: cqTap(pid, body) });
    if (route === '/api/cs') return json(res, 200, { ok: csAnswer(pid, body) });
    if (route === '/api/papa') return json(res, 200, { ok: passPot(pid, Number(body.item)) });
    if (route === '/api/tap') return json(res, 200, { ok: tap(pid, Number(body.item)) });
    if (route === '/api/defuse') return json(res, 200, { ok: defuse(pid, Number(body.item)) });
    if (route === '/api/leave') {
      if (busy()) { for (const r of p.clients) { try { r.end(); } catch (e) { /* nada */ } } p.clients.clear(); p.lastSeen = Date.now(); broadcastState(); }
      else removePlayer(pid);
      return json(res, 200, { ok: true });
    }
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
  console.log('  Que cada celu abra en el navegador:\n');
  if (ips.length) ips.forEach(ip => console.log(`     http://${ip}:${PORT}`));
  else console.log(`     http://<IP de esta compu>:${PORT}`);
  console.log('\n  (Ctrl+C para cerrar)\n');
});
