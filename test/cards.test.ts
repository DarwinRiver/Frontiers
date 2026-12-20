import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as Cards from '../src/cards/cards.ts';

const growth = readFileSync(new URL('./programs/growth.js', import.meta.url), 'utf8');

test("a card shows a fleet's name, description, designer and traits from its code", () => {
  const info = Cards.describe(growth);
  assert.equal(info.name, 'Growth');
  assert.equal(info.fields.designer, 'Frontiers balance check');
  assert.match(info.fields.description, /^Every drone sells .* successors\.$/, 'a blank line ends the description');
  assert.deepEqual(info.traits.slice(0, 3), ['Explorer', 'Miner', 'Refiner']);
  assert.equal(Cards.hueOf(growth), Cards.COLOURS.teal);
  assert.equal(Cards.describe('async function drone(me) {}').name, 'Unnamed Fleet');
});

test('card fields the game does not know are pointed out', () => {
  const code = '// @name Swarm\n// @desciption Many drones\n// @colour plaid\nasync function drone(me) {}';
  const warnings = Cards.fieldWarnings(code);
  assert.ok(warnings.some(w => w.includes('"@desciption" (did you mean @description?)')));
  assert.ok(warnings.some(w => w.includes('"@colour plaid" isn\'t one of the card colours')));
});

test("a fleet's code packs onto a card, and too much code is refused", async () => {
  const packed = await Cards.pack(growth);
  assert.equal(packed.raw, new TextEncoder().encode(growth).length);
  assert.ok(packed.packed < Cards.MAX_PACKED / 2);
  // Random text barely compresses
  let noise = '', x = 1;
  for (let i = 0; i < 40000; i++) { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; noise += String.fromCharCode(33 + (x >>> 0) % 90); }
  await assert.rejects(Cards.pack(noise), /too big to fit on a card/);
});

test("a card's level: the milestone ladder reached in the first 90 days, tied to the code that earned it", async () => {
  const { LEVELS, LEVEL_DAYS, cardLevel, levelOf, setLevel, withoutLevel } = await import('../src/cards/level.ts');
  const day = (d: number) => (d - 1) * 1440 + 60;
  // A rung counts only with every rung below it, and only within LEVEL_DAYS
  assert.deepEqual(levelOf(new Map()), { level: 0, day: 0 });
  assert.deepEqual(levelOf(new Map([['fuel', day(1)], ['part', day(1)], ['module', day(2)], ['drone', day(3)], ['drones-10', day(9)], ['mk2', day(20)]])),
    { level: 5, day: 9 }, 'Mk II without 25 drones stays at 5');
  assert.deepEqual(levelOf(new Map([['fuel', day(1)], ['part', day(1)], ['module', day(2)], ['drone', day(LEVEL_DAYS + 1)]])),
    { level: 3, day: 2 }, 'a milestone after day 90 does not count');
  // Written into the code after the other card fields, and read back
  const code = '// @name Swarm\n// @version 2\n\n// Notes\nasync function miner(me) {}\n';
  const levelled = setLevel(code, 6, 31, '3');
  assert.equal(levelled, '// @name Swarm\n// @version 2\n// @level 6 #' + levelled.match(/#([0-9a-f]{8})/)![1] +
    ' (25 working drones by day 31, seed 3)\n\n// Notes\nasync function miner(me) {}\n');
  assert.equal(withoutLevel(levelled), code);
  assert.deepEqual(cardLevel(levelled), { level: 6, valid: true, name: LEVELS[5].name, note: '25 working drones by day 31, seed 3' });
  assert.equal(Cards.fieldWarnings(levelled).length, 0, '@level is a known field');
  assert.equal(Cards.fieldWarnings('// @name Digger\n// @start miner\nasync function company(me) {}').length, 0, '@start is a known field');
  // Raising it replaces the line; changing the code makes it invalid
  const higher = setLevel(levelled, 7, 40, '3');
  assert.equal(higher.match(/@level/g)!.length, 1);
  assert.equal(cardLevel(higher)!.level, 7);
  assert.equal(cardLevel(higher.replace('async function miner(me) {}', 'async function miner(me) { await me.wait(1); }'))!.valid, false);
  // No fields at the top: the line goes first
  assert.match(setLevel('async function miner(me) {}', 1, 1, 'x'), /^\/\/ @level 1 #[0-9a-f]{8} \(first fuel by day 1, seed x\)\nasync/);
  assert.equal(cardLevel('// @level 3\nasync function miner(me) {}'), null, 'a level without a fingerprint is ignored');
  // The Starter with a level still fits on a card
  const starter = readFileSync(new URL('../samples/starter.js', import.meta.url), 'utf8');
  await Cards.pack(setLevel(starter, 7, 60, 'a long seed name'));
});
