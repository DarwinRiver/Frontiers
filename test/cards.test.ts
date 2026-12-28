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

test("cards carry no level: an old card's @level line is dropped, and @level is no longer a field", async () => {
  const { withoutLevel } = await import('../src/cards/level.ts');
  const code = '// @name Swarm\n// @version 2\n\n// Notes\nasync function company(me) {}\n';
  assert.equal(withoutLevel('// @name Swarm\n// @version 2\n// @level 6 #1a2b3c4d (25 working drones by day 31, in 3)\n\n// Notes\nasync function company(me) {}\n'), code);
  assert.equal(withoutLevel(code), code);
  assert.equal(Cards.fieldWarnings('// @name Digger\n// @start miner\nasync function company(me) {}').length, 0, '@start is a known field');
  assert.ok(!Cards.FIELDS.includes('level'), '@level is no longer a card field');
});
