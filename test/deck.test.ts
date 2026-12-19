import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deckFileName, readDeck, writeDeck } from '../src/cards/deckfile.ts';

const KINDS = ['explorer', 'miner', 'refiner'];
const cards = [
  { name: 'Digger', code: 'async function miner(me) {}', start: 'miner', day: 0 },
  { name: 'Smelter', code: 'async function refiner(me) {}', start: 'refiner', day: 5 },
];

test('a deck file is read back as it was saved (#62)', () => {
  const read = readDeck(writeDeck('Ore & Fire', cards, '2026-12-19T00:00:00Z'), KINDS);
  assert.deepEqual(read, { name: 'Ore & Fire', cards });
  assert.equal(deckFileName('Ore & Fire'), 'ore-fire.deck.json');
});

test('a saved run reads as the deck it was played with', () => {
  const run = { format: 'frontiers-run', version: 1, seed: '7', days: 30, storms: true,
    fleets: [{ name: 'Digger', source: cards[0].code, start: 'miner', day: 0 }, { name: 'Smelter', source: cards[1].code, start: 'refiner' }] };
  const read = readDeck(JSON.stringify(run), KINDS);
  assert.ok(!('why' in read));
  assert.deepEqual(read.cards.map(c => [c.name, c.start, c.day]), [['Digger', 'miner', 0], ['Smelter', 'refiner', 0]]);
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
    [JSON.stringify({ ...file, cards: [cards[0], { ...cards[1], start: 'pirate' }] }), /card 2 starts with "pirate"/],
    [JSON.stringify({ ...file, cards: [{ ...cards[0], day: 1.5 }] }), /card 1 arrives on day 1.5/],
  ] as const) {
    const read = readDeck(text, KINDS);
    assert.ok('why' in read, text);
    assert.match(read.why, why);
  }
});
