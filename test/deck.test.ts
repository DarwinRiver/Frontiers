import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deckFileName, readDeck, writeDeck } from '../src/cards/deckfile.ts';

const cards = [
  { name: 'Digger', code: '// @start miner\nasync function company(me) {}' },
  { name: 'Smelter', code: '// @start refiner\nasync function company(me) {}' },
];

test('a deck file is read back as it was saved (#62)', () => {
  const read = readDeck(writeDeck('Ore & Fire', cards, '2026-12-19T00:00:00Z'));
  assert.deepEqual(read, { name: 'Ore & Fire', cards });
  assert.equal(deckFileName('Ore & Fire'), 'ore-fire.deck.json');
});

test('a saved run reads as the deck it was played with', () => {
  const run = { format: 'frontiers-run', version: 1, seed: '7', days: 30, storms: true,
    fleets: [{ name: 'Digger', source: cards[0].code, start: 'miner', day: 0 }, { name: 'Smelter', source: cards[1].code, start: 'refiner' }] };
  const read = readDeck(JSON.stringify(run));
  assert.ok(!('why' in read));
  assert.deepEqual(read.cards, cards);
});

test('an older deck file opens without its starting kinds and days: every card says what it starts with, and all arrive at the start', () => {
  const old = { format: 'frontiers-deck', version: 1, name: 'Old', saved: '2026-12-01T00:00:00Z',
    cards: [{ ...cards[0], start: 'explorer', day: 0 }, { ...cards[1], start: 'pirate', day: 12 }] };
  assert.deepEqual(readDeck(JSON.stringify(old)), { name: 'Old', cards });
});

test('bad deck files are refused with a reason', () => {
  const file = JSON.parse(writeDeck('d', cards));
  for (const [text, why] of [
    ['not json', /not JSON/],
    [JSON.stringify({ format: 'something' }), /isn't a Frontiers deck/],
    [JSON.stringify({ ...file, version: 2 }), /newer version/],
    [JSON.stringify({ ...file, cards: [] }), /1 to 20/],
    [JSON.stringify({ ...file, cards: Array(21).fill(cards[0]) }), /1 to 20/],
    [JSON.stringify({ ...file, cards: [{ ...cards[0], code: '' }] }), /card 1 has no code/],
  ] as const) {
    const read = readDeck(text);
    assert.ok('why' in read, text);
    assert.match(read.why, why);
  }
});
