// The web server: serves public/ and runs rooms over Socket.IO. Rooms live in memory, so a
// restart ends the games in progress. The rules themselves are all in engine.js.

import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { Server } from 'socket.io';
import * as G from './engine.js';
import * as Bots from './bots.js';
import * as Daily from './daily.js';
import { createLimiter, clientIp } from './limits.js';
import { createStatic, SECURITY_HEADERS } from './static.js';
import { originOf, renderPage } from './page.js';

const PORT = Number(process.env.PORT) || 4100;
const DAILY_TZ = process.env.DAILY_TZ || Daily.DEFAULT_TZ; // When the Daily Poll changes over.
const daily = Daily.createStore(process.env.DAILY_DATA || fileURLToPath(new URL('../data/daily', import.meta.url))); // Where guesses are saved.
const ROOT = fileURLToPath(new URL('../public', import.meta.url));
const MAX_ROOMS = 2000;
const EMPTY_ROOM_MS = 10 * 60_000; // How long an empty room waits for people to reconnect.
// How many reverse proxies sit in front of the server (0 when it faces the internet directly), so
// the limits see each visitor's own address and not a forged one. See clientIp() in limits.js.
const PROXY_HOPS = Math.max(0, Math.floor(Number(process.env.TRUST_PROXY) || 0));
const TRUST_PROXY = PROXY_HOPS > 0;
const CLIENT_IP_HEADER = process.env.CLIENT_IP_HEADER || ''; // The host's own visitor-address header, if it has one.

// Rate limits, so one visitor can't flood the server, guess room codes or stuff the Daily Poll.
const limits = {
  events: createLimiter({ burst: 60, perMinute: 1_500 }), // per socket: any action (a dragged team mark sends ~15 a second)
  create: createLimiter({ burst: 8, perMinute: 4 }), // per IP: new rooms
  badCode: createLimiter({ burst: 12, perMinute: 6 }), // per IP: wrong room codes or seats
  dailyGuess: createLimiter({ burst: 10, perMinute: 2 }), // per IP: Daily Poll guesses (a household shares one address)
  dailyRead: createLimiter({ burst: 60, perMinute: 120 }), // per IP: Daily Poll page loads
};
const MAX_SOCKETS_PER_IP = 40;
const socketsPerIp = new Map();
setInterval(() => Object.values(limits).forEach((l) => l.sweep()), 60_000).unref();
const httpIp = (req) => clientIp({ headers: req.headers, address: req.socket.remoteAddress }, PROXY_HOPS, CLIENT_IP_HEADER);
const TOO_FAST = 'Slow down a little, then try again.';

// The site's public address, for link previews (e.g. https://psychicplane.com). Without it, the
// address is read from each request.
const PUBLIC_URL = process.env.PUBLIC_URL || '';
const serveStatic = createStatic(ROOT, {
  renderHtml: (html, req) => renderPage(html, {
    origin: originOf(req, { publicUrl: PUBLIC_URL, trustProxy: TRUST_PROXY }),
    room: new URL(req.url, 'http://local').searchParams.get('room') ?? '',
  }),
});

const http = createServer(async (req, res) => {
  const { pathname } = new URL(req.url, 'http://local');
  if (pathname === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ status: 'ok', rooms: rooms.size }));
    return;
  }
  if (pathname.startsWith('/api/daily')) { await dailyRoute(req, res, pathname); return; }
  // Browsers ask for /favicon.ico on their own; the icon is an SVG.
  await serveStatic(req, res, pathname === '/favicon.ico' ? '/favicon.svg' : pathname);
});

/* The Daily Poll: plain JSON over HTTP, since it needs no room. ---------- */

function sendJson(res, status, body) {
  res.writeHead(status, { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

function readJson(req, limit = 1_000) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > limit) { reject(new G.GameError('That guess is too big to mail.')); req.destroy(); }
    });
    req.on('end', () => { try { resolve(JSON.parse(body || '{}')); } catch { reject(new G.GameError('That guess could not be read.')); } });
    req.on('error', reject);
  });
}

async function dailyRoute(req, res, pathname) {
  const now = new Date();
  const day = Daily.dayNumber(now, DAILY_TZ);
  const clock = { nextInMs: Daily.msUntilNextDay(now, DAILY_TZ), timeZone: DAILY_TZ };
  const ip = httpIp(req);
  try {
    if (!limits.dailyRead.take(ip)) { sendJson(res, 429, { ok: false, error: TOO_FAST }); return; }
    if (pathname === '/api/daily' && req.method === 'GET') {
      const player = new URL(req.url, 'http://local').searchParams.get('player');
      sendJson(res, 200, {
        ok: true, ...clock,
        puzzle: Daily.puzzleFor(day),
        result: Daily.resultFor(daily, day, player),
        yesterday: Daily.recapFor(daily, day - 1, player),
      });
    } else if (pathname === '/api/daily/guess' && req.method === 'POST') {
      if (!limits.dailyGuess.take(ip)) { sendJson(res, 429, { ok: false, error: 'Too many guesses from here today. Try again later.' }); return; }
      const { player, x, y } = await readJson(req);
      sendJson(res, 200, { ok: true, ...clock, result: Daily.submitGuess(daily, day, player, { x, y }, { now: now.valueOf() }) });
    } else sendJson(res, 404, { ok: false, error: 'Not found' });
  } catch (error) {
    if (error instanceof G.GameError) sendJson(res, 400, { ok: false, error: error.message });
    else { console.error('[daily]', error); sendJson(res, 500, { ok: false, error: 'Something went wrong. Try again.' }); }
  }
}

const io = new Server(http, { maxHttpBufferSize: 8_000 });
const rooms = new Map();
const timers = new Map(); // code -> { deadline, handle }
const emptyTimers = new Map();
const botTurns = new Set(); // Keys of bot turns already scheduled.
const BOT_DELAY = [1200, 3500]; // A bot thinks for a moment, like a person.

// Timers run outside any request, so an error in one would otherwise stop the whole server and end
// every game. Instead it is logged, and only the room it happened in is closed.
function guarded(room, what, run) {
  try { run(); } catch (error) {
    console.error(`[${what}] room ${room.code}`, error);
    try {
      for (const player of room.players) io.to(`player:${player.id}`).emit('room:closed');
    } catch { /* Telling the players is a courtesy. */ }
    if (rooms.get(room.code) === room) deleteRoom(room.code);
  }
}

// Each player gets their own view, so nobody is sent what they may not see.
function sync(room) {
  armTimer(room);
  scheduleBots(room);
  for (const player of room.players) io.to(`player:${player.id}`).emit('state', G.viewFor(room, player.id));
}

function scheduleBots(room) {
  for (const turn of Bots.dueTurns(room)) {
    if (botTurns.has(turn.key)) continue;
    botTurns.add(turn.key);
    const delay = BOT_DELAY[0] + Math.random() * (BOT_DELAY[1] - BOT_DELAY[0]);
    setTimeout(() => guarded(room, 'bot', () => {
      botTurns.delete(turn.key);
      if (rooms.get(room.code) !== room) return; // The room has closed.
      if (Bots.playTurn(room, turn)) sync(room);
    }), delay);
  }
}

function armTimer(room) {
  const current = timers.get(room.code);
  if (current?.deadline === room.deadline) return;
  if (current) clearTimeout(current.handle);
  timers.delete(room.code);
  if (!room.deadline) return;
  const handle = setTimeout(() => guarded(room, 'timer', () => {
    timers.delete(room.code);
    G.expire(room);
    sync(room);
  }), Math.max(0, room.deadline - Date.now()) + G.GRACE_MS);
  timers.set(room.code, { deadline: room.deadline, handle });
}

function deleteRoom(code) {
  const timer = timers.get(code);
  if (timer) clearTimeout(timer.handle);
  timers.delete(code);
  rooms.delete(code);
  clearTimeout(emptyTimers.get(code)); // Or it would fire later and could close a new room with this code.
  emptyTimers.delete(code);
}

function checkEmpty(room) {
  clearTimeout(emptyTimers.get(room.code));
  emptyTimers.delete(room.code);
  if (G.isEmpty(room)) emptyTimers.set(room.code, setTimeout(() => deleteRoom(room.code), EMPTY_ROOM_MS));
}

function seat(socket, room, player) {
  socket.data.code = room.code;
  socket.data.playerId = player.id;
  socket.join(`player:${player.id}`);
}

// Too many open connections from one address is a script, not a household.
io.use((socket, next) => {
  const ip = clientIp(socket.handshake, PROXY_HOPS, CLIENT_IP_HEADER);
  const open = socketsPerIp.get(ip) ?? 0;
  if (open >= MAX_SOCKETS_PER_IP) return next(new Error(TOO_FAST));
  socketsPerIp.set(ip, open + 1);
  socket.data.ip = ip;
  socket.on('disconnect', () => {
    const left = (socketsPerIp.get(ip) ?? 1) - 1;
    if (left > 0) socketsPerIp.set(ip, left);
    else socketsPerIp.delete(ip);
  });
  next();
});

io.on('connection', (socket) => {
  // Runs an action, answers the caller, and refuses bad requests without crashing the server.
  const on = (event, handler) => socket.on(event, (payload, reply) => {
    const answer = typeof reply === 'function' ? reply : () => {};
    try {
      if (!limits.events.take(socket.id)) throw new G.GameError(TOO_FAST);
      answer({ ok: true, ...handler(payload ?? {}) });
    } catch (error) {
      if (error instanceof G.GameError) answer({ ok: false, error: error.message });
      else { console.error(`[${event}]`, error); answer({ ok: false, error: 'Something went wrong. Try again.' }); }
    }
  });
  const seated = () => {
    const room = rooms.get(socket.data.code);
    if (!room || !socket.data.playerId) throw new G.GameError('You are not in a room.');
    return room;
  };

  on('room:create', ({ name, mode }) => {
    if (socket.data.playerId) throw new G.GameError('You are already in a room.');
    if (rooms.size >= MAX_ROOMS) throw new G.GameError('Every room is taken right now. Try again soon.');
    if (!limits.create.take(socket.data.ip)) throw new G.GameError('That’s a lot of new rooms. Wait a minute, then try again.');
    const code = G.makeCode((c) => rooms.has(c));
    const { room, player } = G.createRoom({ code, name, mode });
    rooms.set(code, room);
    seat(socket, room, player);
    sync(room);
    return { code, token: player.token };
  });

  on('room:join', ({ code, name }) => {
    if (socket.data.playerId) throw new G.GameError('You are already in a room.');
    // Wrong codes are limited, so nobody can try codes until they land in a stranger's room.
    if (!limits.badCode.allows(socket.data.ip)) throw new G.GameError('Too many wrong codes. Wait a minute, then try again.');
    const room = rooms.get(String(code ?? '').trim().toUpperCase());
    if (!room) { limits.badCode.take(socket.data.ip); throw new G.GameError('No room has that code. Check it and try again.'); }
    const player = G.joinRoom(room, name);
    seat(socket, room, player);
    checkEmpty(room);
    sync(room);
    return { code: room.code, token: player.token };
  });

  // Coming back after a reload or a dropped connection.
  on('room:resume', ({ code, token }) => {
    if (!limits.badCode.allows(socket.data.ip)) throw new G.GameError('Too many wrong codes. Wait a minute, then try again.');
    const room = rooms.get(String(code ?? ''));
    const player = room?.players.find((p) => typeof token === 'string' && p.token === token);
    if (!player) { limits.badCode.take(socket.data.ip); throw new G.GameError('That room has closed.'); }
    seat(socket, room, player);
    G.setConnected(room, player.id, true);
    if (!room.players.some((p) => p.id === room.hostId && p.connected)) room.hostId = player.id;
    checkEmpty(room);
    sync(room);
    return { code: room.code };
  });

  on('room:mode', ({ mode }) => { const r = seated(); G.setMode(r, socket.data.playerId, mode); sync(r); });
  on('room:bot:add', ({ team }) => { const r = seated(); G.addBot(r, socket.data.playerId, team); sync(r); });
  on('room:bot:remove', ({ botId }) => { const r = seated(); G.removeBot(r, socket.data.playerId, String(botId ?? '')); sync(r); });
  on('room:team', ({ team }) => { const r = seated(); G.setTeam(r, socket.data.playerId, team); sync(r); });
  on('room:settings', ({ topicSet, rounds }) => { const r = seated(); G.setSettings(r, socket.data.playerId, { topicSet, rounds }); sync(r); });
  on('clue:nice', ({ psychicId }) => { const r = seated(); const res = G.niceClue(r, socket.data.playerId, String(psychicId ?? '')); sync(r); return res; });
  on('game:start', () => { const r = seated(); G.startGame(r, socket.data.playerId); sync(r); });
  on('psychic:reroll', () => { const r = seated(); G.rerollSheet(r, socket.data.playerId); sync(r); });
  on('clue:submit', ({ text }) => { const r = seated(); G.submitClue(r, socket.data.playerId, text); sync(r); });
  // Team games: the shared dot. A move goes straight to that team's players (never the rivals),
  // and only a move that unlocks someone needs a full update.
  on('team:move', ({ x, y }) => {
    const r = seated();
    const moved = G.moveTeamMark(r, socket.data.playerId, { x, y });
    for (const p of r.players.filter((pl) => pl.team === moved.team)) io.to(`player:${p.id}`).emit('team:pos', { x: moved.x, y: moved.y, by: socket.data.playerId });
    if (moved.unlocked) sync(r);
  });
  on('team:agree', () => { const r = seated(); const res = G.agreeTeamMark(r, socket.data.playerId); sync(r); return res; });
  on('mark:submit', ({ x, y }) => { const r = seated(); G.submitMark(r, socket.data.playerId, { x, y }); sync(r); });
  on('game:again', () => { const r = seated(); G.playAgain(r, socket.data.playerId); sync(r); });

  on('room:leave', () => {
    const room = seated();
    const id = socket.data.playerId;
    socket.leave(`player:${id}`);
    socket.data.playerId = null;
    socket.data.code = null;
    G.removePlayer(room, id);
    checkEmpty(room);
    if (G.hasPeople(room)) sync(room);
    else deleteRoom(room.code);
  });

  socket.on('disconnect', () => {
    const room = rooms.get(socket.data.code);
    const id = socket.data.playerId;
    if (!room || !id) return;
    // A second tab may still hold this seat.
    if ((io.sockets.adapter.rooms.get(`player:${id}`)?.size ?? 0) > 0) return;
    G.setConnected(room, id, false);
    checkEmpty(room);
    sync(room);
  });
});

// The last line of defence: anything that slips past the guards above is logged, and the games go on.
process.on('uncaughtException', (error) => console.error('[uncaught]', error));
process.on('unhandledRejection', (error) => console.error('[unhandled]', error));

http.listen(PORT, () => console.log(`The Psychic Plane is running on http://localhost:${PORT}`));
