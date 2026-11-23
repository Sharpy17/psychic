// The Daily Poll: one item a day, the same for everyone, on a board from the main game.
// "Guess your friends' mind" becomes "guess the people's mind": the answer is the crowd's dot,
// the middle of every guess mailed today (the median on each axis, so a few joke guesses in a
// corner can't drag it away). The day starts with a few seed dots of the paper's own, counted
// like guesses: the item's researched seeds on its first showing, and the same seeds moved to where
// its dot finished one loop of the list earlier after that. Each guess is scored against the crowd's dot as it stood the moment before
// it was mailed, so nobody pulls the answer toward themselves; the next day the reply also shows
// where the dot finished and a final score against that. Like engine.js: rules, no networking.
//
// The crowd's dot for today never leaves the server until that player has mailed a guess.

import { readFileSync, writeFileSync, mkdirSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { scoreFor, GameError } from './engine.js';
import { CARD_BY_ID } from './cards.js';

export const DATA = JSON.parse(readFileSync(new URL('./daily-items.json', import.meta.url), 'utf8'));
for (const item of DATA.items) if (!CARD_BY_ID[item.card]) throw new Error(`daily-items.json: "${item.text}" has no card "${item.card}".`);
export const DEFAULT_TZ = 'Asia/Bishkek';
const DAY_MS = 86_400_000;
const MAX_GUESSES = 100_000; // A day's tally stops growing here, as a cap against floods.
const TRAIL_POINTS = 32; // How many stops of the dot's road the recap draws.
const CLOUD_POINTS = 150; // At most this many of the crowd's dots go out with a reply.
const PLAYER_ID = /^[A-Za-z0-9_-]{8,64}$/;

const refuse = (message) => { throw new GameError(message); };
const clampChart = (v) => Math.max(-100, Math.min(100, v));
const round1 = (n) => Math.round(n * 10) / 10;
const point = (p) => ({ x: round1(p.x), y: round1(p.y) });
const gap = (a, b) => round1(Math.hypot(a.x - b.x, a.y - b.y));

/* Days ------------------------------------------------------------------- */

// The calendar date ("2026-11-09") in a time zone.
export function dateIn(now, tz = DEFAULT_TZ) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

// Poll No. 1 is the launch date; the number goes up by one at each midnight in the time zone.
export function dayNumber(now, tz = DEFAULT_TZ, launchDate = DATA.launchDate) {
  const today = Date.parse(`${dateIn(now, tz)}T00:00:00Z`);
  return Math.round((today - Date.parse(`${launchDate}T00:00:00Z`)) / DAY_MS) + 1;
}

// Milliseconds until the next midnight in the time zone.
export function msUntilNextDay(now, tz = DEFAULT_TZ) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: tz, hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(now).map((p) => [p.type, Number(p.value)]));
  const sinceMidnight = ((parts.hour * 60 + parts.minute) * 60 + parts.second) * 1000 + (now.valueOf() % 1000);
  return DAY_MS - sinceMidnight;
}

/* Items ------------------------------------------------------------------ */

export function itemFor(day, data = DATA) {
  const n = data.items.length;
  return data.items[(((day - 1) % n) + n) % n];
}

// What a player sees before guessing: the item and the board, and no dots.
export function puzzleFor(day, data = DATA) {
  const item = itemFor(day, data);
  return { day, text: item.text, board: { ...CARD_BY_ID[item.card] } };
}

/* The crowd's dot -------------------------------------------------------- */

export function median(values) {
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

// The middle of the day's seed dots (one dot or a list) and every guess so far.
export function crowdOf(seeds, guesses) {
  const all = [...(Array.isArray(seeds) ? seeds : [seeds]), ...guesses];
  return point({ x: median(all.map((g) => g.x)), y: median(all.map((g) => g.y)) });
}

const CENTRE = { x: 0, y: 0 };

/* Guesses ---------------------------------------------------------------- */

// Each day's guesses are kept in memory and, when dir is given, saved to dir/crowd-<n>.json.
export function createStore(dir = null) {
  if (dir) mkdirSync(dir, { recursive: true });
  return { dir, days: new Map() };
}

function fileOf(store, day) { return join(store.dir, `crowd-${day}.json`); }

// A day's saved seed dots and guesses, from memory or disk, without keeping that day loaded.
function savedOf(store, day) {
  const loaded = store.days.get(day);
  if (loaded) return loaded;
  if (store.dir) {
    try {
      const saved = JSON.parse(readFileSync(fileOf(store, day), 'utf8'));
      if (Array.isArray(saved.guesses)) return saved;
    } catch { /* No guesses saved for this day yet. */ }
  }
  return { guesses: [] };
}

// The seed dots a day's crowd begins with. An item's first showing uses its researched seeds
// (item.seeds; a lone item.start, or the centre, without them). Each later showing, one loop of
// the list on, uses the same seeds moved so their middle sits where the dot finished last time
// (a quiet day passes its seeds on). A day's seeds are saved with its guesses, so they never
// change once the day has begun.
export function seedsFor(store, day, data = DATA) {
  const saved = savedOf(store, day);
  if (Array.isArray(saved.seeds) && saved.seeds.length) return saved.seeds.map(point);
  if (saved.start) return [point(saved.start)];
  const item = itemFor(day, data);
  const base = (item.seeds?.length ? item.seeds : [item.start ?? CENTRE]).map(point);
  const prev = day - data.items.length;
  if (prev < 1) return base;
  const end = crowdOf(seedsFor(store, prev, data), savedOf(store, prev).guesses);
  const mid = crowdOf(base, []);
  return base.map((p) => point({ x: clampChart(p.x + end.x - mid.x), y: clampChart(p.y + end.y - mid.y) }));
}

// Where a day's dot begins: the middle of its seeds.
export function startFor(store, day, data = DATA) {
  return crowdOf(seedsFor(store, day, data), []);
}

function tallyOf(store, day, data) {
  let tally = store.days.get(day);
  if (!tally) {
    tally = savedOf(store, day);
    tally.seeds = seedsFor(store, day, data);
    tally.start = crowdOf(tally.seeds, []);
    tally.byPlayer = new Map(tally.guesses.map((g) => [g.player, g]));
    store.days.set(day, tally);
    for (const d of store.days.keys()) if (Math.abs(d - day) > 2) store.days.delete(d); // Only today and yesterday matter.
  }
  if (tally.cached?.count !== tally.guesses.length) {
    tally.cached = { count: tally.guesses.length, crowd: crowdOf(tally.seeds, tally.guesses) };
  }
  return tally;
}

function save(store, day, tally) {
  if (!store.dir) return;
  const file = fileOf(store, day);
  writeFileSync(`${file}.tmp`, JSON.stringify({ seeds: tally.seeds, guesses: tally.guesses }));
  renameSync(`${file}.tmp`, file); // Whole-file swap, so a crash never leaves half a file.
}

function checkPlayer(playerId) {
  if (typeof playerId !== 'string' || !PLAYER_ID.test(playerId)) refuse('This browser has no player id. Reload the page.');
}

function scored(mark, target) {
  const s = scoreFor(mark, target);
  return { distance: round1(s.distance), tier: s.tier, points: s.points };
}

export function submitGuess(store, day, playerId, mark, { data = DATA, now = Date.now() } = {}) {
  checkPlayer(playerId);
  const x = Number(mark?.x), y = Number(mark?.y);
  if (!Number.isFinite(x) || !Number.isFinite(y)) refuse('That guess is not on the board.');
  const tally = tallyOf(store, day, data);
  if (tally.byPlayer.has(playerId)) refuse('You already mailed today’s guess. A new poll comes out at midnight.');
  if (tally.guesses.length >= MAX_GUESSES) refuse('The mailbag is full today. Try again tomorrow.');
  const guess = { player: playerId, x: round1(clampChart(x)), y: round1(clampChart(y)), at: now };
  const before = tally.cached.crowd;
  Object.assign(guess, { before }, scored(guess, before));
  tally.guesses.push(guess);
  tally.byPlayer.set(playerId, guess);
  guess.after = tallyOf(store, day, data).cached.crowd; // Your own pull on the dot, kept apart from later ones.
  save(store, day, tally);
  return resultFor(store, day, playerId, { data });
}

function cloudOf(dots) {
  const step = Math.max(1, dots.length / CLOUD_POINTS);
  const out = [];
  for (let i = 0; i < dots.length; i += step) {
    const d = dots[Math.floor(i)];
    out.push({ x: d.x, y: d.y });
  }
  return out;
}

// The reply, for a player who has guessed today; null for one who hasn't.
//   you:   your pin, scored against the dot as it stood when you mailed it (then)
//   after: the dot just after your guess joined it; since: how many guesses came after yours
//   crowd: where the dot is now, and how many guesses are in it; live: your distance to it now
//   beat:  the share of today's other players whose pin is further from the dot now than yours
//   cloud: the dots the crowd is made of (the seeds and everyone else's pins, no names), for
//          drawing; a long day is thinned evenly to CLOUD_POINTS
export function resultFor(store, day, playerId, { data = DATA } = {}) {
  if (typeof playerId !== 'string') return null;
  const tally = tallyOf(store, day, data);
  const mine = tally.byPlayer.get(playerId);
  if (!mine) return null;
  const crowd = tally.cached.crowd;
  const others = tally.guesses.filter((g) => g !== mine);
  const myGap = gap(mine, crowd);
  return {
    ...puzzleFor(day, data),
    you: { x: mine.x, y: mine.y, distance: mine.distance, tier: mine.tier, points: mine.points },
    then: { ...mine.before },
    after: { ...(mine.after ?? mine.before) },
    since: tally.guesses.length - 1 - tally.guesses.indexOf(mine),
    crowd: { ...crowd, count: tally.guesses.length },
    live: scored(mine, crowd),
    beat: others.length ? Math.round((100 * others.filter((g) => gap(g, crowd) > myGap).length) / others.length) : null,
    cloud: cloudOf([...tally.seeds, ...others]),
  };
}

// A finished poll (yesterday's), shown above today's: where the dot started and finished, the
// road between (sampled from the dot as each guess found it) and, for a player who took part,
// a final score against the finished dot. null before the first poll.
export function recapFor(store, day, playerId, { data = DATA } = {}) {
  if (day < 1) return null;
  const tally = tallyOf(store, day, data);
  const start = tally.start;
  const end = tally.cached.crowd;
  const stops = tally.guesses.map((g) => g.before ?? start);
  const step = Math.max(1, stops.length / TRAIL_POINTS);
  const trail = [];
  for (let i = 0; i < stops.length; i += step) trail.push(point(stops[Math.floor(i)]));
  if (!trail.length) trail.push(start);
  trail.push(end);
  const mine = typeof playerId === 'string' ? tally.byPlayer.get(playerId) : null;
  return {
    ...puzzleFor(day, data),
    start, end, trail,
    count: tally.guesses.length,
    moved: gap(start, end),
    you: mine ? {
      x: mine.x, y: mine.y,
      then: { ...(mine.before ?? start) },
      first: { distance: mine.distance, tier: mine.tier, points: mine.points },
      final: scored(mine, end),
      movedSince: gap(mine.after ?? mine.before ?? start, end), // Moved by the guesses after yours.
    } : null,
  };
}
