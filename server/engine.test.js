import test from 'node:test';
import assert from 'node:assert/strict';
import * as G from './engine.js';
import * as Bots from './bots.js';

// A room with players, returning { room, ids } where ids[0] is the host.
function setup(mode, names) {
  const { room, player } = G.createRoom({ code: 'TEST', name: names[0], mode });
  const ids = [player.id, ...names.slice(1).map((n) => G.joinRoom(room, n).id)];
  return { room, ids };
}
const writers = (room) => room.rounds[room.roundIndex].sheets.flatMap((s) => s.writers);
const guessers = (room) => room.rounds[room.roundIndex].sheets.flatMap((s) => s.guessers);
const sheetOf = (room, id) => room.rounds[room.roundIndex].sheets.find((s) => s.guessers.includes(id));

// Plays one round; `markFor` picks each guesser's mark.
function playRound(room, markFor = () => ({ x: 0, y: 0 })) {
  writers(room).forEach((id) => G.submitClue(room, id, `clue from ${id}`));
  guessersMark(room, markFor);
}
// Teams share one dot: each team's first guesser places it, then the whole team locks in.
function guessersMark(room, markFor) {
  if (room.mode !== 'teams') {
    guessers(room).forEach((id) => G.submitMark(room, id, markFor(id, sheetOf(room, id))));
    return;
  }
  const teamOf = (id) => room.players.find((p) => p.id === id).team;
  const all = guessers(room);
  for (const team of ['lions', 'tigers']) {
    const mine = all.filter((id) => teamOf(id) === team);
    G.moveTeamMark(room, mine[0], markFor(mine[0], sheetOf(room, mine[0])));
    mine.forEach((id) => G.agreeTeamMark(room, id));
  }
}
const playGame = (room, markFor) => { for (let i = 0; i < G.ROUNDS; i++) playRound(room, markFor); };

test('scoring matches the published tiers, and a distance on a limit earns that tier', () => {
  const at = (x) => G.scoreFor({ x, y: 0 }, { x: 0, y: 0 });
  assert.equal(at(0).points, 1000);
  assert.equal(at(15).points, 1000);
  assert.equal(at(15.1).points, 750);
  assert.equal(at(35).points, 750);
  assert.equal(at(60).points, 500);
  assert.equal(at(90).points, 250);
  assert.equal(at(91).points, 0);
  assert.equal(at(91).tier, 'Miss');
});

test('start rules for each mode', () => {
  assert.match(G.startProblem(setup('duel', ['A']).room), /exactly 2/);
  assert.equal(G.startProblem(setup('duel', ['A', 'B']).room), null);
  assert.match(G.startProblem(setup('free', ['A', 'B']).room), /at least 3/);
  assert.equal(G.startProblem(setup('free', ['A', 'B', 'C']).room), null);
  assert.match(G.startProblem(setup('teams', ['A', 'B', 'C']).room), /at least 4/);
  assert.equal(G.startProblem(setup('teams', ['A', 'B', 'C', 'D']).room), null);

  const { room, ids } = setup('teams', ['A', 'B', 'C', 'D']);
  ids.forEach((id) => G.setTeam(room, id, 'lions'));
  assert.match(G.startProblem(room), /Tigers need at least 2/);
  assert.throws(() => G.startGame(room, ids[0]), G.GameError);
});

test('room limits, names and permissions', () => {
  const duel = setup('duel', ['A', 'B']);
  assert.throws(() => G.joinRoom(duel.room, 'C'), /full/);
  const free = setup('free', ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H']);
  assert.throws(() => G.joinRoom(free.room, 'I'), /full/);
  const teams = setup('teams', ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J']);
  assert.equal(teams.room.players.length, 10);
  assert.equal(teams.room.players.filter((p) => p.team === 'lions').length, 5);
  assert.throws(() => G.joinRoom(setup('free', ['Sam']).room, 'sam'), /already has that name/);
  assert.throws(() => G.cleanName('   '), /name/);
  assert.equal(G.cleanName('x'.repeat(40)).length, G.MAX_NAME);

  const { room, ids } = setup('free', ['A', 'B', 'C']);
  assert.throws(() => G.startGame(room, ids[1]), /Only the host/);
  G.startGame(room, ids[0]);
  assert.throws(() => G.joinRoom(room, 'Late'), /already started/);
});

test('nothing secret reaches a player before the reply', () => {
  for (const [mode, names] of [['free', ['A', 'B', 'C']], ['teams', ['A', 'B', 'C', 'D', 'E']], ['duel', ['A', 'B']]]) {
    const { room, ids } = setup(mode, names);
    G.startGame(room, ids[0]);
    for (let r = 0; r < G.ROUNDS; r++) {
      const round = room.rounds[room.roundIndex];
      const everyView = () => ids.map((id) => ({ id, json: JSON.stringify(G.viewFor(room, id)) }));

      // No view carries a token, a random source or the room's raw rounds.
      everyView().forEach(({ json }) => assert.ok(!json.includes('token') && !json.includes('"rounds":[{')));

      // Writing: only a sheet's writers can see its target, and nobody sees another's clue.
      ids.forEach((id) => {
        const task = G.viewFor(room, id).task;
        const mine = round.sheets.find((s) => s.writers.includes(id));
        if (mine) assert.deepEqual(task.target, mine.target);
        else assert.equal(task.target, undefined);
      });
      const [firstWriter, ...restWriters] = writers(room);
      G.submitClue(room, firstWriter, 'SECRETCLUE');
      if (room.phase === 'WRITING') {
        ids.filter((id) => id !== firstWriter).forEach((id) => {
          assert.ok(!JSON.stringify(G.viewFor(room, id)).includes('SECRETCLUE'), `${mode}: clue leaked before all clues were in`);
        });
      }
      restWriters.forEach((id) => G.submitClue(room, id, `other ${id}`));
      assert.equal(room.phase, 'MARKING');

      // Marking: guessers see no target, and nobody sees anyone else's mark.
      ids.forEach((id) => {
        const task = G.viewFor(room, id).task;
        if (guessers(room).includes(id)) assert.equal(task.target, undefined);
      });
      const [firstGuesser, ...others] = guessers(room);
      // A unique mark each round, because a player's view rightly lists their own earlier marks.
      const secretMark = { x: 37 + r, y: -41 - r };
      const teamOf = (id) => room.players.find((p) => p.id === id).team;
      if (mode === 'teams') G.moveTeamMark(room, firstGuesser, secretMark);
      else G.submitMark(room, firstGuesser, secretMark);
      if (room.phase === 'MARKING') {
        // In teams the dot is shared, so only the other team must not see it.
        ids.filter((id) => id !== firstGuesser && (mode !== 'teams' || teamOf(id) !== teamOf(firstGuesser))).forEach((id) => {
          const json = JSON.stringify(G.viewFor(room, id));
          assert.ok(!json.includes(`"x":${secretMark.x},"y":${secretMark.y}`), `${mode}: mark leaked`);
          assert.equal(G.viewFor(room, id).reply, null);
        });
      }
      if (mode === 'teams') guessers(room).forEach((id) => { if (room.phase === 'MARKING' && room.roundIndex === r) G.agreeTeamMark(room, id); });
      else others.forEach((id) => { if (room.phase === 'MARKING' && room.roundIndex === r) G.submitMark(room, id, { x: 0, y: 0 }); });
    }
    assert.equal(room.phase, 'REPLY');
    assert.ok(G.viewFor(room, ids[0]).reply);
  }
});

test('free for all: psychics are random, and nobody repeats until all have gone', () => {
  const names = ['A', 'B', 'C', 'D'];
  const { room, ids } = setup('free', names);
  G.startGame(room, ids[0]);
  const seen = [];
  for (let r = 0; r < G.ROUNDS; r++) {
    assert.equal(writers(room).length, 1);
    seen.push(writers(room)[0]);
    playRound(room);
  }
  assert.equal(new Set(seen).size, 4);
});

test('free for all: the psychic earns the average, and ties are shared', () => {
  const { room, ids } = setup('free', ['A', 'B', 'C']);
  G.startGame(room, ids[0]);
  playGame(room, (id, sheet) => (id === ids[0] ? sheet.target : { x: Math.max(-100, sheet.target.x - 100), y: sheet.target.y > 0 ? -100 : 100 }));
  const { reply } = room;
  reply.sheets.forEach((s) => {
    const avg = Math.round(s.marks.reduce((t, m) => t + m.points, 0) / s.marks.length);
    assert.equal(s.clues[0].points, avg + (s.clues[0].resonance ? G.RESONANCE_BONUS : 0));
  });
  reply.standings.forEach((row) => assert.equal(row.total, row.perRound.reduce((a, b) => a + b, 0)));

  // Three identical results share the ticket. Every mark lands 20 away (Close), so no Resonance bonus.
  const tie = setup('free', ['A', 'B', 'C']);
  G.startGame(tie.room, tie.ids[0]);
  playGame(tie.room, (id, sheet) => ({ x: sheet.target.x > 0 ? sheet.target.x - 20 : sheet.target.x + 20, y: sheet.target.y }));
  assert.equal(tie.room.reply.winners.length, 3);
});

test('head to head: both write and both guess the other, on separate targets', () => {
  const { room, ids } = setup('duel', ['A', 'B']);
  G.startGame(room, ids[0]);
  const [s0, s1] = room.rounds[0].sheets;
  assert.deepEqual([s0.writers, s0.guessers], [[ids[0]], [ids[1]]]);
  assert.deepEqual([s1.writers, s1.guessers], [[ids[1]], [ids[0]]]);

  // The first clue doesn't move the game on, and the second opens marking for both.
  G.submitClue(room, ids[0], 'first');
  assert.equal(room.phase, 'WRITING');
  G.submitClue(room, ids[1], 'second');
  assert.equal(room.phase, 'MARKING');
  assert.equal(G.viewFor(room, ids[1]).task.clues[0].text, 'first');
  assert.equal(G.viewFor(room, ids[0]).task.clues[0].text, 'second');
  assert.deepEqual(G.viewFor(room, ids[1]).task.card, s0.card);
  G.submitMark(room, ids[0], s1.target);
  G.submitMark(room, ids[1], { x: s0.target.x, y: s0.target.y });
  for (let i = 1; i < G.ROUNDS; i++) playRound(room, (id, sheet) => (id === ids[0] ? sheet.target : { x: sheet.target.x > 0 ? -100 : 100, y: sheet.target.y > 0 ? -100 : 100 }));

  // You score only for your own guess, so the better guesser wins outright.
  const { reply } = room;
  assert.deepEqual(reply.winners, [ids[0]]);
  assert.equal(reply.standings[0].total, 4000);
  assert.ok(reply.sheets.every((s) => s.clues.every((c) => c.points === null)));
});

test('head to head: a level score goes to the lower total distance, then is shared', () => {
  const { room, ids } = setup('duel', ['A', 'B']);
  G.startGame(room, ids[0]);
  // Both always land in the Bullseye ring, but A is closer.
  playGame(room, (id, sheet) => {
    const off = id === ids[0] ? 1 : 10;
    return { x: sheet.target.x + off, y: sheet.target.y };
  });
  assert.equal(room.reply.standings[0].total, room.reply.standings[1].total);
  assert.deepEqual(room.reply.winners, [ids[0]]);
  assert.equal(room.reply.decidedOnDistance, true);

  const even = setup('duel', ['A', 'B']);
  G.startGame(even.room, even.ids[0]);
  playGame(even.room, (id, sheet) => sheet.target);
  assert.equal(even.room.reply.winners.length, 2);
});

test('teams: one shared target, a psychic each, both clues visible, one dot per team', () => {
  const { room, ids } = setup('teams', ['A', 'B', 'C', 'D', 'E', 'F', 'G']); // 4 lions, 3 tigers
  G.startGame(room, ids[0]);
  const round = room.rounds[0];
  assert.equal(round.sheets.length, 1);
  const team = (id) => room.players.find((p) => p.id === id).team;
  const [w1, w2] = round.sheets[0].writers;
  assert.notEqual(team(w1), team(w2));

  // Both psychics see the same target.
  assert.deepEqual(G.viewFor(room, w1).task.target, G.viewFor(room, w2).task.target);

  G.submitClue(room, w1, 'in joke one');
  G.submitClue(room, w2, 'in joke two');
  const guesser = round.sheets[0].guessers[0];
  const clues = G.viewFor(room, guesser).task.clues.map((c) => c.text).sort();
  assert.deepEqual(clues, ['in joke one', 'in joke two']);

  // The lions' dot hits every time, the tigers' dot misses: one guess per team.
  const mark = (id, sheet) => (team(id) === 'lions' ? sheet.target : { x: sheet.target.x > 0 ? -100 : 100, y: sheet.target.y > 0 ? -100 : 100 });
  guessersMark(room, mark);
  for (let i = 1; i < G.ROUNDS; i++) playRound(room, mark);

  const { reply } = room;
  const lions = reply.standings.find((s) => s.id === 'lions');
  const tigerRow = reply.standings.find((s) => s.id === 'tigers');
  assert.equal(lions.total, 4000);
  assert.equal(tigerRow.total, 0);
  reply.sheets.forEach((sh) => assert.deepEqual(sh.marks.map((m) => m.playerId), ['lions', 'tigers']));
  assert.deepEqual(reply.winners, ['lions']);
  assert.equal(lions.members.length, 4);
});

test('the psychic in teams rotates within each team, with no repeats', () => {
  const { room, ids } = setup('teams', ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J']);
  G.startGame(room, ids[0]);
  const byTeam = { lions: [], tigers: [] };
  for (let r = 0; r < G.ROUNDS; r++) {
    writers(room).forEach((id) => byTeam[room.players.find((p) => p.id === id).team].push(id));
    playRound(room);
  }
  assert.equal(new Set(byTeam.lions).size, 4);
  assert.equal(new Set(byTeam.tigers).size, 4);
});

test('bad input is refused and marks are clamped', () => {
  const { room, ids } = setup('free', ['A', 'B', 'C']);
  G.startGame(room, ids[0]);
  const [w] = writers(room);
  const g = guessers(room)[0];
  assert.throws(() => G.submitClue(room, g, 'not my turn'), /not the psychic/);
  assert.throws(() => G.submitClue(room, w, '   '), /Write a clue/);
  assert.throws(() => G.submitClue(room, w, 'x'.repeat(G.MAX_CLUE + 1)), /Keep your clue/);
  assert.throws(() => G.submitMark(room, g, { x: 0, y: 0 }), /not time/);
  G.submitClue(room, w, 'ok');
  assert.throws(() => G.submitClue(room, w, 'again'), /not time/);
  assert.throws(() => G.submitMark(room, w, { x: 0, y: 0 }), /not guessing/);
  assert.throws(() => G.submitMark(room, g, { x: 'NaN', y: 1 }), /not on the board/);
  G.submitMark(room, g, { x: 9999, y: -9999 });
  assert.deepEqual(sheetOf(room, g).marks[g], { x: 100, y: -100 });
  assert.throws(() => G.submitMark(room, g, { x: 1, y: 1 }), /already sealed/);
});

test('timers move the game on, and a missing mark scores nothing', () => {
  const { room, ids } = setup('free', ['A', 'B', 'C']);
  G.startGame(room, ids[0], 1000);
  assert.equal(G.viewFor(room, ids[0], 1000).msLeft, G.WRITE_MS);
  G.expire(room, 2000);
  assert.equal(room.phase, 'MARKING');
  G.expire(room, 3000);
  assert.equal(room.phase, 'WRITING');
  assert.equal(room.roundIndex, 1);
  for (let i = 0; i < 3; i++) { G.expire(room); G.expire(room); }
  assert.equal(room.phase, 'REPLY');
  const { sheets } = room.reply;
  assert.equal(sheets[0].clues[0].text, null);
  assert.equal(sheets[0].marks[0].tier, 'No mark');
  assert.equal(sheets[0].marks[0].points, 0);
});

test('a player who drops never holds up the room, and the host moves on', () => {
  const { room, ids } = setup('free', ['A', 'B', 'C']);
  G.startGame(room, ids[0]);
  G.setConnected(room, ids[0], false);
  assert.notEqual(room.hostId, ids[0]);
  if (writers(room)[0] === ids[0]) assert.equal(room.phase, 'MARKING');
  else {
    G.submitClue(room, writers(room)[0], 'ok');
    assert.equal(room.phase, 'MARKING');
  }
  guessers(room).filter((id) => id !== ids[0]).forEach((id) => G.submitMark(room, id, { x: 0, y: 0 }));
  assert.equal(room.roundIndex, 1);
  G.setConnected(room, ids[0], true);
  assert.equal(room.players.find((p) => p.id === ids[0]).connected, true);
});

test('play again returns everyone to the lobby with a clean slate', () => {
  const { room, ids } = setup('duel', ['A', 'B']);
  G.startGame(room, ids[0]);
  playGame(room);
  assert.throws(() => G.playAgain(room, ids[1]), /Only the host/);
  G.playAgain(room, ids[0]);
  assert.equal(room.phase, 'LOBBY');
  assert.equal(G.viewFor(room, ids[0]).reply, null);
  G.startGame(room, ids[0]);
  assert.equal(room.roundIndex, 0);
  assert.equal(room.rounds.length, 1);
});

test('room codes use the agreed characters and avoid codes in use', () => {
  const seen = new Set(['AAAA']);
  let calls = 0;
  const code = G.makeCode((c) => seen.has(c), () => (calls++ < 4 ? 0 : 0.5));
  assert.notEqual(code, 'AAAA');
  assert.match(G.makeCode(), /^[A-HJ-NP-Z2-9]{4}$/);
});

test('the host sets the topic set, and each sheet deals a topic from it', () => {
  const { room, ids } = setup('free', ['Ann', 'Bo', 'Cy']);
  assert.throws(() => G.setSettings(room, ids[1], { topicSet: 'food' }), /Only the host/);
  assert.throws(() => G.setSettings(room, ids[0], { topicSet: 'nope' }), /topic set/);
  assert.throws(() => G.setSettings(room, ids[0], { topicSet: '__proto__' }), /topic set/);
  G.setSettings(room, ids[0], { topicSet: 'food' });
  G.startGame(room, ids[0]);
  const sheet = room.rounds[0].sheets[0];
  assert.ok(G.TOPIC_SETS.food.topics.includes(sheet.topic));
  assert.ok(G.TOPIC_SETS.food.cards.includes(sheet.card));
  // Everyone on the sheet sees the topic, even before the clue is in.
  ids.forEach((id) => assert.equal(G.viewFor(room, id).task.topic, sheet.topic));
  assert.throws(() => G.setSettings(room, ids[0], { topicSet: 'pop' }), /lobby/);
});

test('Grab Bag deals a board and a topic from the same set, and visits every set before repeating', () => {
  const themed = Object.entries(G.TOPIC_SETS).filter(([, set]) => set.topics && !set.parts);
  const homeOf = (sheet) => themed.filter(([, set]) => set.topics.includes(sheet.topic)).map(([id]) => id);
  for (let game = 0; game < 30; game++) {
    const { room, ids } = setup('free', ['Ann', 'Ben', 'Cy']);
    G.setSettings(room, ids[0], { topicSet: 'mixed', rounds: { per: 'game', n: 10 } });
    G.startGame(room, ids[0], 0);
    const sheets = [];
    for (let r = 0; r < 10; r++) {
      const sheet = room.rounds[room.roundIndex].sheets[0];
      sheets.push({ card: sheet.card, topic: sheet.topic });
      if (r < 9) { G.expire(room, 0); G.expire(room, 0); }
    }
    for (const sheet of sheets) {
      const homes = homeOf(sheet);
      assert.equal(homes.length, 1, `"${sheet.topic}" belongs to one set`);
      assert.ok(G.TOPIC_SETS[homes[0]].cards.includes(sheet.card), `"${sheet.topic}" came with a board from ${homes[0]}`);
    }
    // Five sets: each half of a ten-round game visits all five, and no board comes up twice.
    assert.equal(new Set(sheets.slice(0, 5).flatMap(homeOf)).size, 5);
    assert.equal(new Set(sheets.slice(5).flatMap(homeOf)).size, 5);
    assert.equal(new Set(sheets.map((s) => s.card)).size, 10);
  }
});

test('"Anything goes" deals no topic', () => {
  const { room, ids } = setup('duel', ['Ann', 'Bo']);
  G.setSettings(room, ids[0], { topicSet: 'open' });
  G.startGame(room, ids[0]);
  room.rounds[0].sheets.forEach((s) => assert.equal(s.topic, null));
});

test('the host sets the number of rounds', () => {
  const { room, ids } = setup('duel', ['Ann', 'Bo']);
  assert.throws(() => G.setSettings(room, ids[0], { rounds: { per: 'game', n: 0 } }), /rounds/);
  assert.throws(() => G.setSettings(room, ids[0], { rounds: { per: 'game', n: G.MAX_ROUNDS + 1 } }), /rounds/);
  assert.throws(() => G.setSettings(room, ids[0], { rounds: { per: 'player', n: 1 } }), /Free for All/);
  G.setSettings(room, ids[0], { rounds: { per: 'game', n: 2 } });
  assert.equal(G.viewFor(room, ids[0]).totalRounds, 2);
  G.startGame(room, ids[0]);
  playRound(room); playRound(room);
  assert.equal(room.phase, 'REPLY');
  assert.equal(room.reply.rounds, 2);
});

test('Free for All by turns: everyone is psychic exactly n times', () => {
  const { room, ids } = setup('free', ['Ann', 'Bo', 'Cy', 'Di', 'Ed']);
  G.setSettings(room, ids[0], { rounds: { per: 'player', n: 2 } });
  assert.equal(G.viewFor(room, ids[1]).totalRounds, 10);
  G.startGame(room, ids[0]);
  const turns = new Map();
  for (let i = 0; i < 10; i++) {
    writers(room).forEach((id) => turns.set(id, (turns.get(id) ?? 0) + 1));
    playRound(room);
  }
  assert.equal(room.phase, 'REPLY');
  ids.forEach((id) => assert.equal(turns.get(id), 2));
  // Leaving Free for All drops the per-player setting.
  G.playAgain(room, ids[0]);
  G.setMode(room, ids[0], 'teams');
  assert.deepEqual(room.settings.rounds, { per: 'game', n: G.ROUNDS });
});

test('nice clue: toggles, never your own, the psychic sees only a count, and the reply names the fans', () => {
  const { room, ids } = setup('free', ['Ann', 'Bo', 'Cy']);
  G.startGame(room, ids[0]);
  const psychic = writers(room)[0];
  const [a, b] = guessers(room);
  assert.throws(() => G.niceClue(room, a, psychic), /while it is on the board/);
  G.submitClue(room, psychic, 'a fine clue');
  assert.throws(() => G.niceClue(room, psychic, psychic), /own clue/);
  assert.deepEqual(G.niceClue(room, a, psychic), { on: true });
  assert.deepEqual(G.niceClue(room, b, psychic), { on: true });
  assert.deepEqual(G.niceClue(room, b, psychic), { on: false });
  const own = G.viewFor(room, psychic).task.clues[0];
  assert.equal(own.nice, 1);
  const seenByA = G.viewFor(room, a).task.clues[0];
  assert.equal(seenByA.nicedByYou, true);
  assert.equal(seenByA.nice, null);
  // Live, the psychic's view carries a count only: no list of who gave the nods.
  assert.deepEqual(Object.keys(own).sort(), ['id', 'name', 'nice', 'nicedByYou', 'own', 'team', 'text']);
  guessers(room).forEach((id) => G.submitMark(room, id, { x: 0, y: 0 }));
  for (let i = 1; i < G.ROUNDS; i++) playRound(room);
  const name = room.players.find((p) => p.id === a).name;
  assert.deepEqual(room.reply.sheets[0].clues[0].nice, [name]);
});

test('team scoring: Close, Warm, Edge, and a Miss scores nothing', () => {
  const at = (x) => G.scoreFor({ x, y: 0 }, { x: 0, y: 0 });
  assert.deepEqual([at(15).tier, at(35).tier, at(60).tier, at(90).tier, at(91).tier], ['Bullseye', 'Close', 'Warm', 'Edge', 'Miss']);
  assert.equal(at(91).points, 0);
});

test('Psychic Resonance: two Bullseyes earn the psychic +250, one does not', () => {
  const play = (hits) => {
    const { room, ids } = setup('free', ['Ann', 'Bo', 'Cy', 'Di']);
    G.setSettings(room, ids[0], { rounds: { per: 'game', n: 1 } });
    G.startGame(room, ids[0]);
    let n = 0;
    playRound(room, (id, sheet) => (n++ < hits ? sheet.target : { x: sheet.target.x > 0 ? -100 : 100, y: sheet.target.y > 0 ? -100 : 100 }));
    return room.reply.sheets[0].clues[0];
  };
  const two = play(2);
  assert.equal(two.resonance, true);
  assert.equal(two.points, Math.round((1000 + 1000 + 0) / 3) + G.RESONANCE_BONUS);
  const one = play(1);
  assert.equal(one.resonance, false);
  assert.equal(one.points, Math.round(1000 / 3));
});

test('reroll: once per psychic turn, new board and target, writers only', () => {
  const { room, ids } = setup('free', ['Ann', 'Bo', 'Cy']);
  G.startGame(room, ids[0]);
  const psychic = writers(room)[0];
  const guesser = guessers(room)[0];
  const sheet = room.rounds[0].sheets[0];
  assert.throws(() => G.rerollSheet(room, guesser), /not the psychic/);
  const before = { ...sheet.target };
  G.rerollSheet(room, psychic);
  assert.equal(sheet.deal, 1);
  assert.notDeepEqual(sheet.target, before);
  assert.equal(G.viewFor(room, psychic).task.rerollsLeft, 0);
  assert.equal(G.viewFor(room, guesser).task.deal, 1);
  assert.ok(!('target' in G.viewFor(room, guesser).task), 'guessers never get the target');
  assert.throws(() => G.rerollSheet(room, psychic), /used your reroll/);
  G.submitClue(room, psychic, 'x');
  assert.throws(() => G.rerollSheet(room, psychic), /while writing/);
});

test('reroll in teams changes the shared board, and stops once either psychic has sealed', () => {
  const { room, ids } = setup('teams', ['Ann', 'Bo', 'Cy', 'Di']);
  G.startGame(room, ids[0]);
  const [a, b] = writers(room);
  G.rerollSheet(room, a);
  assert.equal(G.viewFor(room, b).task.rerollsLeft, 1);
  G.submitClue(room, a, 'sealed');
  assert.throws(() => G.rerollSheet(room, b), /other psychic has sealed/);
});

test('bots: only the host adds them, in the lobby, and they never keep a room alive or host it', () => {
  const { room, ids } = setup('free', ['Ann', 'Bo']);
  assert.throws(() => G.addBot(room, ids[1]), /Only the host/);
  const bot = G.addBot(room, ids[0]);
  assert.ok(bot.isBot && bot.name.endsWith('(bot)'));
  assert.equal(G.viewFor(room, ids[1]).players.find((p) => p.id === bot.id).isBot, true);
  G.removeBot(room, ids[0], bot.id);
  assert.throws(() => G.removeBot(room, ids[0], ids[1]), /not a bot/);
  G.addBot(room, ids[0]);
  G.setConnected(room, ids[0], false);
  assert.equal(room.hostId, ids[1], 'the host passes to a person, not a bot');
  G.setConnected(room, ids[1], false);
  assert.ok(G.isEmpty(room), 'bots alone count as an empty room');
});

test('bots fill a room to its limit, and land on the team asked for', () => {
  const { room, ids } = setup('duel', ['Ann']);
  G.addBot(room, ids[0]);
  assert.throws(() => G.addBot(room, ids[0]), /full/);
  const t = setup('teams', ['Ann']);
  const bot = G.addBot(t.room, t.ids[0], 'tigers');
  assert.equal(bot.team, 'tigers');
});

// Plays one person's turns by hand and lets the bots do the rest, until the reply.
function playWithBots(mode, botCount, teams = []) {
  const { room, ids } = setup(mode, ['Ann']);
  for (let i = 0; i < botCount; i++) G.addBot(room, ids[0], teams[i]);
  G.startGame(room, ids[0]);
  let random = 0.42;
  const rnd = () => { random = (random * 9301 + 49297) % 233280 / 233280; return random; };
  for (let guard = 0; room.phase !== 'REPLY' && guard < 500; guard++) {
    const round = room.rounds[room.roundIndex];
    const team = room.players[0].team;
    const mine = room.phase === 'WRITING'
      ? round.sheets.find((s) => s.writers.includes(ids[0]) && s.clues[ids[0]] === undefined)
      : round.sheets.find((s) => s.guessers.includes(ids[0]) && (s.teamMarks ? !s.teamMarks[team].agreed.includes(ids[0]) && !s.teamMarks[team].sealed : !s.marks[ids[0]]));
    if (mine) {
      if (room.phase === 'WRITING') G.submitClue(room, ids[0], 'my clue');
      else if (mine.teamMarks) G.agreeTeamMark(room, ids[0]); // Go along with where the bots put it.
      else G.submitMark(room, ids[0], { x: 0, y: 0 });
      continue;
    }
    const turns = Bots.dueTurns(room);
    assert.ok(turns.length, `someone must be due in ${room.phase}`);
    turns.forEach((t) => Bots.playTurn(room, t, rnd));
  }
  return room;
}

test('bots play whole games in every mode', () => {
  for (const [mode, bots, teams] of [['duel', 1], ['free', 4], ['teams', 3, ['lions', 'tigers', 'tigers']]]) {
    const room = playWithBots(mode, bots, teams);
    assert.equal(room.phase, 'REPLY', mode);
    assert.equal(room.reply.rounds, G.ROUNDS, mode);
    room.reply.sheets.forEach((s) => s.clues.forEach((c) => assert.ok(c.text, `${mode}: every clue came in`)));
  }
});

test('team dot: teammates see it move, rivals never do, any move unlocks, and all must agree', () => {
  const { room, ids } = setup('teams', ['A', 'B', 'C', 'D', 'E', 'F']); // 3 lions, 3 tigers
  G.startGame(room, ids[0]);
  writers(room).forEach((id) => G.submitClue(room, id, 'c'));
  const team = (id) => room.players.find((p) => p.id === id).team;
  const lions = guessers(room).filter((id) => team(id) === 'lions');
  const tiger = guessers(room).find((id) => team(id) === 'tigers');
  assert.throws(() => G.submitMark(room, lions[0], { x: 1, y: 1 }), /one dot together/);

  G.moveTeamMark(room, lions[0], { x: 33, y: -44 });
  assert.deepEqual(G.viewFor(room, lions[1]).task.mark, { x: 33, y: -44 });
  assert.ok(!JSON.stringify(G.viewFor(room, tiger)).includes('"x":33,"y":-44'), 'the rival team never sees the dot');

  G.agreeTeamMark(room, lions[0]);
  assert.equal(G.viewFor(room, lions[1]).task.team.mates.find((m) => m.id === lions[0]).agreed, true);
  assert.equal(G.moveTeamMark(room, lions[1], { x: 30, y: -40 }).unlocked, true);
  assert.equal(G.viewFor(room, lions[0]).task.team.youAgreed, false);

  G.agreeTeamMark(room, lions[0]);
  assert.equal(G.viewFor(room, lions[0]).task.kind, 'mark', 'one of two is not enough');
  G.agreeTeamMark(room, lions[1]);
  assert.equal(G.viewFor(room, lions[0]).task.kind, 'marked');
  assert.throws(() => G.moveTeamMark(room, lions[0], { x: 0, y: 0 }), /locked in/);
  assert.equal(room.phase, 'MARKING', 'the tigers are still deciding');
});

test('team dot: a teammate who drops out does not hold the team up, and time seals the dot where it stands', () => {
  const { room, ids } = setup('teams', ['A', 'B', 'C', 'D', 'E', 'F']);
  G.startGame(room, ids[0]);
  writers(room).forEach((id) => G.submitClue(room, id, 'c'));
  const team = (id) => room.players.find((p) => p.id === id).team;
  const lions = guessers(room).filter((id) => team(id) === 'lions');
  G.moveTeamMark(room, lions[0], { x: 10, y: 10 });
  G.agreeTeamMark(room, lions[0]);
  G.setConnected(room, lions[1], false);
  assert.equal(room.rounds[0].sheets[0].teamMarks.lions.sealed, true);
  G.expire(room); // The tigers never locked in.
  assert.equal(room.roundIndex, 1);
  assert.deepEqual({ x: room.rounds[0].sheets[0].teamMarks.lions.x, y: room.rounds[0].sheets[0].teamMarks.lions.y }, { x: 10, y: 10 });
});

test('team replay: the reply carries each team path, who moved it, and how close it got', () => {
  const { room, ids } = setup('teams', ['A', 'B', 'C', 'D', 'E', 'F']);
  G.setSettings(room, ids[0], { rounds: { per: 'game', n: 1 } });
  G.startGame(room, ids[0], 0);
  writers(room).forEach((id) => G.submitClue(room, id, 'c', 1000));
  const team = (id) => room.players.find((p) => p.id === id).team;
  const lions = guessers(room).filter((id) => team(id) === 'lions');
  const target = room.rounds[0].sheets[0].target;
  G.moveTeamMark(room, lions[0], target, 3000);                    // Right on it...
  G.moveTeamMark(room, lions[1], { x: target.x > 0 ? -90 : 90, y: 0 }, 9000); // ...then talked away from it.
  lions.forEach((id) => G.agreeTeamMark(room, id, 21000));
  G.expire(room, 61000); // The tigers never touched theirs.
  const [l, t] = room.reply.sheets[0].marks;
  assert.equal(l.journey.lockedIn, true);
  assert.equal(l.journey.seconds, 20);
  assert.equal(l.journey.movers.length, 2);
  assert.equal(l.journey.closest, 0);
  assert.ok(l.journey.trail.length >= 2 && l.journey.trail.length <= 80);
  assert.deepEqual(l.journey.trail.at(-1), [l.x, l.y]);
  assert.equal(t.journey.moves, 0);
  assert.equal(t.journey.lockedIn, false);
});
