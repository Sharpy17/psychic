// The game rules, with no networking, so they can be tested directly.
//
// Coordinates are the game's chart: -100 to +100 on each axis, y up.
//
// A round is one or more "sheets". A sheet is one board with one target:
//   Free for All: one sheet, one writer, everyone else guesses.
//   Team:         one sheet, one writer per team, everyone else guesses. Both clues are shown.
//                 Each team moves ONE shared dot together and locks it in when every teammate agrees.
//   Head to Head: two sheets, each player writes on one and guesses on the other.
//
// SECRECY: viewFor() is the only thing that leaves the server. Targets go only to a sheet's
// writers, marks only to the player who made them, and clues only once every writer is done.
// The reply, with everything in it, exists only after the last round.

import { randomBytes, randomUUID } from 'node:crypto';
import { TOPIC_SETS, DEFAULT_TOPIC_SET } from './cards.js';

export const MODES = {
  duel: { name: 'Head to Head', min: 2, max: 2 },
  free: { name: 'Free for All', min: 3, max: 8 },
  // The rules set no team limit. This only stops one room from exhausting the server.
  teams: { name: 'Team Against Team', min: 4, max: 100 },
};
export const TEAMS = { lions: 'The Lions', tigers: 'The Tigers' };
export const ROUNDS = 4; // The default length of a game.
export const MAX_ROUNDS = 12; // When the host sets a fixed number of rounds.
export const MAX_LAPS = 3; // Free for All: how many turns as psychic each player can be given.
export const MAX_TOTAL_ROUNDS = 24;
export { TOPIC_SETS };
export const WRITE_MS = 90_000;
export const MARK_MS = 60_000;
export const GRACE_MS = 2_000; // Lets a mark sent at the final second arrive.
export const TARGET_BOUND = 100; // Targets can land anywhere on the board, edges included.
export const MAX_CLUE = 60;
export const MAX_NAME = 16;

const TIERS = [
  { name: 'Bullseye', limit: 15, points: 1000 },
  { name: 'Close', limit: 35, points: 750 },
  { name: 'Warm', limit: 60, points: 500 },
  { name: 'Edge', limit: 90, points: 250 },
  { name: 'Miss', limit: Infinity, points: 0 },
];
// The team's tiers (Sharpy17/psychic, engine.ts), scaled from their -1..1 chart to ours.
// "Psychic Resonance": a psychic whose round has this many Bullseyes earns the bonus on top.
export const RESONANCE_BULLSEYES = 2;
export const RESONANCE_BONUS = 250;
const MAX_DISTANCE = Math.hypot(200, 200); // Counted for a missing mark when breaking ties.
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export class GameError extends Error {}
const refuse = (message) => { throw new GameError(message); };
const round1 = (n) => Math.round(n * 10) / 10;
const average = (list) => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : 0);

export function scoreFor(mark, target) {
  const distance = Math.hypot(mark.x - target.x, mark.y - target.y);
  const tier = TIERS.find((t) => distance <= t.limit);
  return { distance, tier: tier.name, points: tier.points };
}

export function makeCode(taken = () => false, random = Math.random) {
  let code;
  do {
    code = Array.from({ length: 4 }, () => CODE_CHARS[Math.floor(random() * CODE_CHARS.length)]).join('');
  } while (taken(code));
  return code;
}

export function cleanName(raw) {
  const name = String(raw ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_NAME);
  if (!name) refuse('Enter your name first.');
  return name;
}

function addPlayer(room, name, isBot = false) {
  const player = {
    id: randomUUID(),
    token: randomBytes(24).toString('hex'),
    name: cleanName(name),
    connected: true,
    team: null,
    isBot,
  };
  room.players.push(player);
  placeOnTeam(room, player);
  return player;
}

function placeOnTeam(room, player) {
  if (room.mode !== 'teams') { player.team = null; return; }
  const count = (team) => room.players.filter((p) => p.team === team).length;
  player.team = count('lions') <= count('tigers') ? 'lions' : 'tigers';
}

export function createRoom({ code, name, mode = 'free', random = Math.random }) {
  if (!MODES[mode]) refuse('Pick a game mode.');
  const room = {
    code, mode, random,
    phase: 'LOBBY',
    hostId: null,
    players: [],
    roundIndex: -1,
    rounds: [],
    decks: {}, // set id -> { cards, topics }: what each set has left to deal
    setDeck: [], // Grab Bag: the sets it has yet to visit this time round
    dealt: [], // every board dealt this game
    bags: {},
    // rounds.per is 'game' (n rounds in all) or 'player' (Free for All: each player is psychic n times).
    settings: { topicSet: DEFAULT_TOPIC_SET, rounds: { per: 'game', n: ROUNDS } },
    totalRounds: ROUNDS,
    deadline: null,
    reply: null,
  };
  const host = addPlayer(room, name);
  room.hostId = host.id;
  return { room, player: host };
}

export function joinRoom(room, name) {
  if (room.phase !== 'LOBBY') refuse('That game has already started. Wait for the next one.');
  const clean = cleanName(name);
  if (room.players.length >= MODES[room.mode].max) refuse(`That room is full. ${MODES[room.mode].name} takes ${MODES[room.mode].max} players.`);
  if (room.players.some((p) => p.name.toLowerCase() === clean.toLowerCase())) refuse('Someone in that room already has that name. Pick another.');
  return addPlayer(room, clean);
}

function assertHost(room, playerId) {
  if (room.hostId !== playerId) refuse('Only the host can do that.');
}

export function setMode(room, playerId, mode) {
  assertHost(room, playerId);
  if (room.phase !== 'LOBBY') refuse('The mode can only change in the lobby.');
  if (!MODES[mode]) refuse('Pick a game mode.');
  room.mode = mode;
  if (mode !== 'free' && room.settings.rounds.per === 'player') room.settings.rounds = { per: 'game', n: ROUNDS };
  room.players.forEach((p) => { p.team = null; });
  room.players.forEach((p) => placeOnTeam(room, p));
}

export function setSettings(room, playerId, { topicSet, rounds } = {}) {
  assertHost(room, playerId);
  if (room.phase !== 'LOBBY') refuse('Settings can only change in the lobby.');
  if (topicSet !== undefined) {
    if (!Object.hasOwn(TOPIC_SETS, topicSet)) refuse('Pick a topic set.');
    room.settings.topicSet = topicSet;
  }
  if (rounds !== undefined) {
    const per = rounds?.per === 'player' ? 'player' : 'game';
    const n = Number(rounds?.n);
    if (per === 'player' && room.mode !== 'free') refuse('Turns per player only works in Free for All.');
    const max = per === 'player' ? MAX_LAPS : MAX_ROUNDS;
    if (!Number.isInteger(n) || n < 1 || n > max) refuse(per === 'player' ? `Pick 1 to ${MAX_LAPS} turns each.` : `Pick 1 to ${MAX_ROUNDS} rounds.`);
    room.settings.rounds = { per, n };
  }
}

// How many rounds the game will have, counting the players who are here now.
export function plannedRounds(room) {
  const { per, n } = room.settings.rounds;
  if (per !== 'player') return n;
  const here = room.players.filter((p) => p.connected).length;
  return Math.min(MAX_TOTAL_ROUNDS, n * Math.max(1, here));
}

/* Bots, for testing: they sit in seats like players, and server/bots.js plays their turns. */
const BOT_NAMES = ['Ada', 'Bubbles', 'Chester', 'Dot', 'Elmo', 'Fifi', 'Gizmo', 'Hoot', 'Ivy', 'Jumbo', 'Kiki', 'Loopy'];

export function addBot(room, playerId, team) {
  assertHost(room, playerId);
  if (room.phase !== 'LOBBY') refuse('Bots can only join in the lobby.');
  if (room.players.length >= MODES[room.mode].max) refuse(`The room is full. ${MODES[room.mode].name} takes ${MODES[room.mode].max} players.`);
  const taken = new Set(room.players.map((p) => p.name.toLowerCase()));
  const pick = BOT_NAMES.map((n) => `${n} (bot)`).find((n) => !taken.has(n.toLowerCase()))
    ?? `Bot ${room.players.length + 1}`;
  const bot = addPlayer(room, pick.slice(0, MAX_NAME), true);
  if (room.mode === 'teams' && TEAMS[team]) bot.team = team;
  return bot;
}

export function removeBot(room, playerId, botId) {
  assertHost(room, playerId);
  if (room.phase !== 'LOBBY') refuse('Bots can only leave in the lobby.');
  if (!room.players.some((p) => p.id === botId && p.isBot)) refuse('That is not a bot.');
  room.players = room.players.filter((p) => p.id !== botId);
}

const firstHuman = (room) => room.players.find((p) => p.connected && !p.isBot);

export function setTeam(room, playerId, team) {
  if (room.phase !== 'LOBBY' || room.mode !== 'teams') refuse('You can only switch teams in a team lobby.');
  if (!TEAMS[team]) refuse('Pick a team.');
  room.players.find((p) => p.id === playerId).team = team;
}

// Why the game can't start yet, or null if it can.
export function startProblem(room) {
  const { min, max, name } = MODES[room.mode];
  const n = room.players.filter((p) => p.connected).length;
  if (room.mode === 'duel' && n !== 2) return `${name} needs exactly 2 players.`;
  if (n > max) return `${name} takes up to ${max} players.`;
  if (n < min) return `${name} needs at least ${min} players. ${min - n} more to go.`;
  if (room.mode === 'teams') {
    const online = room.players.filter((p) => p.connected);
    for (const team of Object.keys(TEAMS)) {
      if (online.filter((p) => p.team === team).length < 2) return `${TEAMS[team]} need at least 2 players.`;
    }
  }
  return null;
}

// Random, with no repeats until everyone in the group has had a turn.
function drawPsychic(room, bagKey, group) {
  const online = group.filter((p) => p.connected);
  const pool = online.length ? online : group;
  let bag = (room.bags[bagKey] ?? []).filter((id) => pool.some((p) => p.id === id));
  if (!bag.length) bag = pool.map((p) => p.id);
  const id = bag[Math.floor(room.random() * bag.length)];
  room.bags[bagKey] = bag.filter((x) => x !== id);
  return pool.find((p) => p.id === id);
}

const topicSet = (room) => TOPIC_SETS[room.settings.topicSet] ?? TOPIC_SETS[DEFAULT_TOPIC_SET];

const drawFrom = (room, list) => list.splice(Math.floor(room.random() * list.length), 1)[0];

// One board and one topic, always from the same set, so the topic suits the board. Grab Bag (a set
// with "parts") takes a different themed set for each deal, and visits them all before it repeats.
// Within a set, boards and topics deal without repeats until they run out.
function dealBoard(room) {
  let id = Object.hasOwn(TOPIC_SETS, room.settings.topicSet) ? room.settings.topicSet : DEFAULT_TOPIC_SET;
  if (TOPIC_SETS[id].parts) {
    if (!room.setDeck.length) room.setDeck = TOPIC_SETS[id].parts.slice();
    id = drawFrom(room, room.setDeck);
  }
  const set = TOPIC_SETS[id];
  const left = (room.decks[id] ??= { cards: [], topics: [] });
  if (!left.cards.length) left.cards = set.cards.slice();
  // A board can sit in several sets: pass over one this game has already dealt, while there's a choice.
  const fresh = left.cards.filter((c) => !room.dealt.includes(c));
  const card = fresh.length ? fresh[Math.floor(room.random() * fresh.length)] : drawFrom(room, left.cards.slice());
  left.cards.splice(left.cards.indexOf(card), 1);
  room.dealt.push(card);
  let topic = null;
  if (set.topics) {
    if (!left.topics.length) left.topics = set.topics.slice();
    topic = drawFrom(room, left.topics);
  }
  return { card, topic };
}

function randomTarget(room) {
  const axis = () => Math.round((room.random() * 2 - 1) * TARGET_BOUND);
  return { x: axis(), y: axis() };
}

function makeSheet(room, writers, guessers) {
  return { ...dealBoard(room), target: randomTarget(room), writers: writers.map((p) => p.id), guessers: guessers.map((p) => p.id), clues: {}, marks: {}, nice: {}, rerolled: {}, deal: 0 };
}

function makeRound(room) {
  const { players } = room;
  if (room.mode === 'duel') {
    const [a, b] = players;
    return { sheets: [makeSheet(room, [a], [b]), makeSheet(room, [b], [a])] };
  }
  if (room.mode === 'teams') {
    const writers = Object.keys(TEAMS).map((team) => drawPsychic(room, team, players.filter((p) => p.team === team)));
    const sheet = makeSheet(room, writers, players.filter((p) => !writers.includes(p)));
    // One dot per team, starting in the middle. "cycle" counts the times agreement was reset.
    // "path" records every move (time since marking began, where, who) for the replay in the reply.
    sheet.teamMarks = Object.fromEntries(Object.keys(TEAMS).map((t) => [t, { x: 0, y: 0, moved: 0, cycle: 0, agreed: [], sealed: false, path: [], lockedAt: null }]));
    return { sheets: [sheet] };
  }
  const psychic = drawPsychic(room, 'all', players);
  return { sheets: [makeSheet(room, [psychic], players.filter((p) => p !== psychic))] };
}

function beginRound(room, now) {
  room.roundIndex += 1;
  room.rounds.push(makeRound(room));
  room.phase = 'WRITING';
  room.deadline = now + WRITE_MS;
}

export function startGame(room, playerId, now = Date.now()) {
  assertHost(room, playerId);
  if (room.phase !== 'LOBBY') refuse('The game has already started.');
  const problem = startProblem(room);
  if (problem) refuse(problem);
  room.players = room.players.filter((p) => p.connected);
  room.roundIndex = -1;
  room.rounds = [];
  room.decks = {};
  room.setDeck = [];
  room.dealt = [];
  room.bags = {};
  room.reply = null;
  room.totalRounds = plannedRounds(room);
  beginRound(room, now);
}

const currentRound = (room) => room.rounds[room.roundIndex];
const isOnline = (room, id) => room.players.find((p) => p.id === id)?.connected;

export function submitClue(room, playerId, rawText, now = Date.now()) {
  if (room.phase !== 'WRITING') refuse('It is not time to write a clue.');
  const sheet = currentRound(room).sheets.find((s) => s.writers.includes(playerId));
  if (!sheet) refuse('You are not the psychic this round.');
  if (sheet.clues[playerId] !== undefined) refuse('Your clue is already in.');
  const text = String(rawText ?? '').replace(/\s+/g, ' ').trim();
  if (!text) refuse('Write a clue first.');
  if (text.length > MAX_CLUE) refuse(`Keep your clue to ${MAX_CLUE} characters.`);
  sheet.clues[playerId] = text;
  advance(room, now);
}

// The Psychic Reroll (the team's rule): once per turn, while writing, a psychic can throw away the
// board, topic and target for fresh ones. It can't be undone. In teams both psychics share the
// sheet, so it changes for both, and it's refused once either has sealed a clue.
export function rerollSheet(room, playerId) {
  if (room.phase !== 'WRITING') refuse('You can only reroll while writing your clue.');
  const sheet = currentRound(room).sheets.find((s) => s.writers.includes(playerId));
  if (!sheet) refuse('You are not the psychic this round.');
  if (sheet.rerolled[playerId]) refuse('You have used your reroll this turn.');
  if (Object.keys(sheet.clues).length) refuse(sheet.clues[playerId] !== undefined ? 'Your clue is already in.' : 'The other psychic has sealed a clue for this board.');
  Object.assign(sheet, dealBoard(room));
  sheet.target = randomTarget(room);
  sheet.rerolled[playerId] = true;
  sheet.deal += 1;
}

const teamOf = (room, id) => room.players.find((p) => p.id === id)?.team ?? null;
const clampChart = (v) => Math.max(-100, Math.min(100, Math.round(v)));

function teamMarkFor(room, playerId) {
  if (room.phase !== 'MARKING') refuse('It is not time to mark the board.');
  if (room.mode !== 'teams') refuse('Only team games share a dot.');
  const sheet = currentRound(room).sheets.find((s) => s.guessers.includes(playerId));
  if (!sheet) refuse('You are not guessing this round.');
  const mark = sheet.teamMarks[teamOf(room, playerId)];
  if (mark.sealed) refuse('Your team has locked in its guess.');
  return { sheet, mark };
}

// A teammate moves the team's dot. Any move unlocks everyone, so the team agrees on where it ends up.
const MAX_PATH = 3000; // Plenty for a minute of dragging, and a cap against floods.

export function moveTeamMark(room, playerId, pos, now = Date.now()) {
  const { mark } = teamMarkFor(room, playerId);
  const x = Number(pos?.x), y = Number(pos?.y);
  if (!Number.isFinite(x) || !Number.isFinite(y)) refuse('That mark is not on the board.');
  mark.x = clampChart(x);
  mark.y = clampChart(y);
  mark.moved += 1;
  const t = Math.max(0, now - (currentRound(room).markStart ?? now));
  if (mark.path.length < MAX_PATH) mark.path.push({ t, x: mark.x, y: mark.y, by: playerId });
  const unlocked = mark.agreed.length > 0;
  if (unlocked) { mark.agreed = []; mark.cycle += 1; }
  return { team: teamOf(room, playerId), x: mark.x, y: mark.y, unlocked };
}

// "Lock in": the dot is sealed once every teammate still here has agreed. Pressing again unlocks.
export function agreeTeamMark(room, playerId, now = Date.now()) {
  const { mark } = teamMarkFor(room, playerId);
  const on = !mark.agreed.includes(playerId);
  mark.agreed = on ? [...mark.agreed, playerId] : mark.agreed.filter((id) => id !== playerId);
  advance(room, now);
  return { on };
}

function settleTeamMarks(room, now) {
  for (const sheet of currentRound(room).sheets) {
    if (!sheet.teamMarks) continue;
    for (const [team, mark] of Object.entries(sheet.teamMarks)) {
      const here = sheet.guessers.filter((id) => teamOf(room, id) === team && isOnline(room, id));
      if (!mark.sealed && here.length && here.every((id) => mark.agreed.includes(id))) {
        mark.sealed = true;
        mark.lockedAt = Math.max(0, now - (currentRound(room).markStart ?? now));
      }
    }
  }
}

const teamHasGuessers = (room, sheet, team) => sheet.guessers.some((id) => teamOf(room, id) === team && isOnline(room, id));

export function submitMark(room, playerId, mark, now = Date.now()) {
  if (room.phase !== 'MARKING') refuse('It is not time to mark the board.');
  if (room.mode === 'teams') refuse('In team games your team moves one dot together. Lock it in when you all agree.');
  const sheet = currentRound(room).sheets.find((s) => s.guessers.includes(playerId));
  if (!sheet) refuse('You are not guessing this round.');
  if (sheet.marks[playerId]) refuse('Your mark is already sealed.');
  const x = Number(mark?.x), y = Number(mark?.y);
  if (!Number.isFinite(x) || !Number.isFinite(y)) refuse('That mark is not on the board.');
  const clamp = (v) => Math.max(-100, Math.min(100, Math.round(v)));
  sheet.marks[playerId] = { x: clamp(x), y: clamp(y) };
  advance(room, now);
}

// "Nice clue!": a nod to a psychic while the clue is on the table. It scores nothing. The psychic
// sees how many nods came in, and the reply names who gave them. Pressing again takes it back.
export function niceClue(room, playerId, psychicId) {
  if (room.phase !== 'MARKING') refuse('You can only praise a clue while it is on the board.');
  if (playerId === psychicId) refuse('You cannot praise your own clue.');
  const sheet = currentRound(room).sheets.find((s) => s.writers.includes(psychicId) && (s.guessers.includes(playerId) || s.writers.includes(playerId)));
  if (!sheet) refuse('That clue is not on your board.');
  if (sheet.clues[psychicId] === undefined) refuse('That psychic sent no clue.');
  const fans = sheet.nice[psychicId] ?? [];
  const on = !fans.includes(playerId);
  sheet.nice[psychicId] = on ? [...fans, playerId] : fans.filter((id) => id !== playerId);
  return { on };
}

// Moves on once everyone still connected is done. Absent players never hold up the room.
export function advance(room, now = Date.now()) {
  if (room.phase === 'WRITING') {
    const done = currentRound(room).sheets.every((s) => s.writers.every((id) => s.clues[id] !== undefined || !isOnline(room, id)));
    if (done) beginMarking(room, now);
  } else if (room.phase === 'MARKING') {
    if (room.mode === 'teams') settleTeamMarks(room, now);
    const done = currentRound(room).sheets.every((s) => (s.teamMarks
      ? Object.entries(s.teamMarks).every(([team, m]) => m.sealed || !teamHasGuessers(room, s, team))
      : s.guessers.every((id) => s.marks[id] || !isOnline(room, id))));
    if (done) endRound(room, now);
  }
}

function beginMarking(room, now) {
  room.phase = 'MARKING';
  room.deadline = now + MARK_MS;
  currentRound(room).markStart = now;
}

function endRound(room, now) {
  const round = currentRound(room);
  if (round.markStart !== undefined) round.markEnd = now;
  if (room.roundIndex + 1 < room.totalRounds) beginRound(room, now);
  else finish(room);
}

// Called when the timer runs out.
export function expire(room, now = Date.now()) {
  if (room.phase === 'WRITING') beginMarking(room, now);
  else if (room.phase === 'MARKING') endRound(room, now);
}

function finish(room) {
  room.phase = 'REPLY';
  room.deadline = null;
  room.reply = buildReply(room);
}

export function playAgain(room, playerId) {
  assertHost(room, playerId);
  if (room.phase !== 'REPLY') refuse('The game is not over yet.');
  room.phase = 'LOBBY';
  room.players = room.players.filter((p) => p.connected);
  room.rounds = [];
  room.roundIndex = -1;
  room.reply = null;
}

/* The reply: everything, once it's all over ------------------------------ */

// How a team got to its answer: the path resampled at even time steps (so a spot the X sat on
// for a long time shows up hot in the heatmap), and a few numbers about the discussion.
const TRAIL_FRAMES = 80;
function journeyOf(mark, target, duration, person) {
  const points = [{ t: 0, x: 0, y: 0 }, ...mark.path];
  const end = Math.max(duration, points.at(-1).t, 1);
  const frames = Math.min(TRAIL_FRAMES, Math.max(2, Math.ceil(end / 250)));
  const trail = [];
  let i = 0;
  for (let f = 0; f < frames; f++) {
    const t = (end * f) / (frames - 1);
    while (i + 1 < points.length && points[i + 1].t <= t) i++;
    trail.push([points[i].x, points[i].y]);
  }
  let travelled = 0;
  for (let k = 1; k < points.length; k++) travelled += Math.hypot(points[k].x - points[k - 1].x, points[k].y - points[k - 1].y);
  const movers = [...new Set(mark.path.map((p) => p.by))].map((id) => person(id).name);
  const visited = mark.path.length ? mark.path : points; // Not the starting spot, unless it never moved.
  const closest = Math.min(...visited.map((p) => Math.hypot(p.x - target.x, p.y - target.y)));
  return {
    trail,
    moves: mark.path.length,
    movers,
    travelled: Math.round(travelled),
    seconds: Math.round(end / 1000),
    lockedIn: mark.lockedAt !== null,
    closest: round1(closest),
  };
}

function buildReply(room) {
  const person = (id) => room.players.find((p) => p.id === id) ?? { id, name: 'A departed player', team: null };
  const earned = new Map(); // id -> { perRound, distance }
  const entry = (id) => {
    if (!earned.has(id)) earned.set(id, { perRound: Array(room.rounds.length).fill(0), distance: 0 });
    return earned.get(id);
  };

  const sheets = room.rounds.flatMap((round, r) => round.sheets.map((sheet) => {
    // Teams: one guess per team, wherever its dot stood when it was sealed or time ran out.
    const marks = sheet.teamMarks ? Object.entries(sheet.teamMarks).map(([team, m]) => {
      const score = scoreFor(m, sheet.target);
      const duration = m.lockedAt ?? ((round.markEnd ?? round.markStart ?? 0) - (round.markStart ?? 0));
      return { playerId: team, name: TEAMS[team], team, x: m.x, y: m.y, tier: score.tier, points: score.points, distance: round1(score.distance), journey: journeyOf(m, sheet.target, duration, person) };
    }) : sheet.guessers.map((id) => {
      const who = person(id), mark = sheet.marks[id];
      const base = { playerId: id, name: who.name, team: who.team };
      if (!mark) return { ...base, x: null, y: null, tier: 'No mark', points: 0, distance: null };
      const score = scoreFor(mark, sheet.target);
      return { ...base, ...mark, tier: score.tier, points: score.points, distance: round1(score.distance) };
    });
    const resonance = room.mode === 'free' && marks.filter((m) => m.tier === 'Bullseye').length >= RESONANCE_BULLSEYES;
    const psychicPoints = room.mode === 'free' ? Math.round(average(marks.map((m) => m.points))) + (resonance ? RESONANCE_BONUS : 0) : null;
    return {
      round: r,
      card: sheet.card,
      topic: sheet.topic,
      target: sheet.target,
      clues: sheet.writers.map((id) => ({ playerId: id, name: person(id).name, team: person(id).team, text: sheet.clues[id] ?? null, points: psychicPoints, resonance, nice: (sheet.nice[id] ?? []).map((f) => person(f).name) })),
      marks,
    };
  }));

  let standings;
  if (room.mode === 'teams') {
    standings = Object.keys(TEAMS).map((team) => {
      const perRound = [], distances = [];
      sheets.forEach((sheet) => {
        const own = sheet.marks.filter((m) => m.team === team);
        perRound[sheet.round] = Math.round(average(own.map((m) => m.points)));
        distances.push(average(own.map((m) => m.distance ?? MAX_DISTANCE)));
      });
      return {
        id: team, name: TEAMS[team], team,
        members: room.players.filter((p) => p.team === team).map((p) => ({ id: p.id, name: p.name })),
        perRound, total: perRound.reduce((a, b) => a + b, 0), distance: distances.reduce((a, b) => a + b, 0),
      };
    });
  } else {
    sheets.forEach((sheet) => {
      sheet.marks.forEach((m) => {
        const e = entry(m.playerId);
        e.perRound[sheet.round] += m.points;
        e.distance += m.distance ?? MAX_DISTANCE;
      });
      sheet.clues.forEach((c) => { if (c.points !== null) entry(c.playerId).perRound[sheet.round] += c.points; });
    });
    standings = room.players.map((p) => {
      const e = entry(p.id);
      return { id: p.id, name: p.name, team: null, members: null, perRound: e.perRound, total: e.perRound.reduce((a, b) => a + b, 0), distance: e.distance };
    });
  }

  // Head to Head and teams break ties on total distance. Free for All shares the win.
  const useDistance = room.mode !== 'free';
  standings.sort((a, b) => b.total - a.total || (useDistance ? a.distance - b.distance : 0));
  const top = standings[0];
  const winners = standings.filter((s) => s.total === top.total && (!useDistance || s.distance === top.distance)).map((s) => s.id);
  return {
    mode: room.mode,
    rounds: room.rounds.length,
    sheets,
    standings: standings.map((s) => ({ ...s, distance: round1(s.distance) })),
    winners,
    decidedOnDistance: useDistance && standings.length > 1 && standings[1].total === top.total && winners.length === 1,
  };
}

/* What one player is allowed to know ------------------------------------- */

export function viewFor(room, playerId, now = Date.now()) {
  const round = room.rounds[room.roundIndex];
  const me = room.players.find((p) => p.id === playerId);
  const view = {
    code: room.code,
    mode: room.mode,
    modeName: MODES[room.mode].name,
    phase: room.phase,
    you: { id: playerId, isHost: room.hostId === playerId, team: me?.team ?? null },
    hostId: room.hostId,
    roundNumber: room.roundIndex + 1,
    totalRounds: room.phase === 'LOBBY' ? plannedRounds(room) : room.totalRounds,
    settings: room.settings,
    topicSet: { id: room.settings.topicSet, name: topicSet(room).name },
    topicSets: room.phase === 'LOBBY' ? Object.entries(TOPIC_SETS).map(([id, t]) => ({ id, name: t.name, blurb: t.blurb })) : null,
    limits: { rounds: MAX_ROUNDS, laps: MAX_LAPS },
    msLeft: room.deadline ? Math.max(0, room.deadline - now) : null,
    startProblem: room.phase === 'LOBBY' ? startProblem(room) : null,
    players: room.players.map((p) => ({ id: p.id, name: p.name, connected: p.connected, team: p.team, isBot: !!p.isBot, isHost: p.id === room.hostId, status: statusOf(room, p.id) })),
    task: null,
    yourMarks: room.rounds.map((r, i) => {
      if (r.sheets[0].teamMarks) {
        // Your team's dot, once sealed (or once that round is over).
        const m = r.sheets[0].teamMarks[me?.team];
        return m && (m.sealed || i < room.roundIndex || room.phase === 'REPLY') ? { x: m.x, y: m.y } : null;
      }
      const sheet = r.sheets.find((s) => s.marks[playerId]);
      return sheet ? sheet.marks[playerId] : null;
    }),
    reply: room.phase === 'REPLY' ? room.reply : null,
  };
  if (round && (room.phase === 'WRITING' || room.phase === 'MARKING')) view.task = taskFor(room, round, playerId);
  return view;
}

function statusOf(room, id) {
  if (room.phase !== 'WRITING' && room.phase !== 'MARKING') return null;
  const round = room.rounds[room.roundIndex];
  if (room.phase === 'WRITING') {
    const sheet = round.sheets.find((s) => s.writers.includes(id));
    if (!sheet) return null;
    return sheet.clues[id] !== undefined ? 'sealed' : 'writing';
  }
  const sheet = round.sheets.find((s) => s.guessers.includes(id));
  if (!sheet) return null;
  if (sheet.teamMarks) {
    const m = sheet.teamMarks[teamOf(room, id)];
    return m.sealed ? 'sealed' : m.agreed.includes(id) ? 'agreed' : 'marking';
  }
  return sheet.marks[id] ? 'sealed' : 'marking';
}

function taskFor(room, round, id) {
  const name = (pid) => room.players.find((p) => p.id === pid)?.name ?? 'A departed player';
  const team = (pid) => room.players.find((p) => p.id === pid)?.team ?? null;
  const writing = round.sheets.find((s) => s.writers.includes(id));
  const guessing = round.sheets.find((s) => s.guessers.includes(id));
  const writerNames = (s) => s.writers.map((w) => ({ name: name(w), team: team(w), own: w === id }));

  if (room.phase === 'WRITING') {
    if (writing) {
      const clue = writing.clues[id];
      return { kind: clue === undefined ? 'write' : 'wrote', card: writing.card, topic: writing.topic, target: writing.target, clue: clue ?? null, rerollsLeft: writing.rerolled[id] ? 0 : 1, deal: writing.deal };
    }
    return { kind: 'await-clue', card: guessing.card, topic: guessing.topic, psychics: writerNames(guessing), deal: guessing.deal };
  }
  // MARKING: every clue on the sheet is now public to the players of that sheet.
  // Nods: you see your own, and a psychic sees how many their clue has, never who gave them.
  const clueList = (s) => s.writers.map((w) => {
    const fans = s.nice[w] ?? [];
    return { id: w, name: name(w), team: team(w), own: w === id, text: s.clues[w] ?? null, nicedByYou: fans.includes(id), nice: w === id ? fans.length : null };
  });
  // Teams: your own team's dot and who has locked in. Never the other team's.
  const teamDot = (s) => {
    const myTeam = team(id), m = s.teamMarks?.[myTeam];
    if (!m) return null;
    const mates = s.guessers.filter((g) => team(g) === myTeam);
    return {
      x: m.x, y: m.y, sealed: m.sealed, youAgreed: m.agreed.includes(id),
      mates: mates.map((g) => ({ id: g, name: name(g), agreed: m.agreed.includes(g), online: !!isOnline(room, g), you: g === id })),
    };
  };
  if (guessing) {
    const dot = teamDot(guessing);
    if (dot) return { kind: dot.sealed ? 'marked' : 'mark', card: guessing.card, topic: guessing.topic, clues: clueList(guessing), mark: { x: dot.x, y: dot.y }, team: dot };
    const mark = guessing.marks[id] ?? null;
    return { kind: mark ? 'marked' : 'mark', card: guessing.card, topic: guessing.topic, clues: clueList(guessing), mark };
  }
  return { kind: 'await-marks', card: writing.card, topic: writing.topic, target: writing.target, clues: clueList(writing), team: teamDot(writing) };
}

/* Connections ------------------------------------------------------------ */

export function setConnected(room, playerId, connected, now = Date.now()) {
  const player = room.players.find((p) => p.id === playerId);
  if (!player) return;
  player.connected = connected;
  if (!connected && room.hostId === playerId) {
    const next = firstHuman(room);
    if (next) room.hostId = next.id;
  }
  if (!connected) advance(room, now);
}

export function removePlayer(room, playerId, now = Date.now()) {
  if (room.phase === 'LOBBY') {
    room.players = room.players.filter((p) => p.id !== playerId);
    if (room.hostId === playerId && room.players.length) room.hostId = (firstHuman(room) ?? room.players[0]).id;
    return;
  }
  setConnected(room, playerId, false, now);
}

// Bots don't keep a room alive: with no people left, it closes.
export const isEmpty = (room) => !room.players.some((p) => p.connected && !p.isBot);
export const hasPeople = (room) => room.players.some((p) => !p.isBot);
