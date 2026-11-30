import test from 'node:test';
import assert from 'node:assert/strict';
import { CARD_BY_ID, CARDS, TOPIC_SETS } from './cards.js';

const SIDES = ['top', 'bottom', 'left', 'right'];
const THEMED = Object.entries(TOPIC_SETS).filter(([id]) => id !== 'mixed' && id !== 'open');

test('every board has four different words, and no word is on two boards', () => {
  const seen = new Map();
  for (const [id, card] of Object.entries(CARD_BY_ID)) {
    const words = SIDES.map((s) => card[s]);
    assert.ok(words.every((w) => typeof w === 'string' && w.trim()), `${id}: four words`);
    assert.equal(new Set(words.map((w) => w.toLowerCase())).size, 4, `${id}: four different words`);
    for (const w of words) {
      const key = w.toLowerCase();
      assert.ok(!seen.has(key), `"${w}" is on both ${seen.get(key)} and ${id}`);
      seen.set(key, id);
    }
  }
});

test('each themed set deals ten boards and ten topics, and every board is in at least one set', () => {
  const used = new Set();
  for (const [id, set] of THEMED) {
    assert.equal(set.cards.length, 10, `${id}: ten boards`);
    assert.equal(new Set(set.cards).size, 10, `${id}: no board twice`);
    assert.equal(set.topics.length, 10, `${id}: ten topics`);
    for (const card of set.cards) {
      assert.ok(CARDS.includes(card), `${id}: a real board`);
      used.add(card);
    }
  }
  for (const [id, card] of Object.entries(CARD_BY_ID)) assert.ok(used.has(card), `${id} is in a themed set`);
});

test('no board turns up in more than three themed sets', () => {
  for (const [id, card] of Object.entries(CARD_BY_ID)) {
    const sets = THEMED.filter(([, set]) => set.cards.includes(card)).map(([setId]) => setId);
    assert.ok(sets.length <= 3, `${id} is in ${sets.length} sets: ${sets.join(', ')}`);
  }
});
