// What a company helps with: a card's @helps field (#127)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { helpsText, helpsWith, parseHelps, situationText } from '../src/cards/helps.ts';
import { loadSamples } from '../tools/samples.ts';
import { describe } from '../src/cards/cards.ts';

test('@helps names situations, with goods or whole kinds of goods', () => {
  assert.ok(helpsWith('wanted refined', { need: 'wanted', good: 'fuel' }));
  assert.ok(!helpsWith('wanted parts', { need: 'wanted', good: 'fuel' }));
  assert.ok(helpsWith('unsold ore, wanted metal fuel', { need: 'unsold', good: 'ice' }));
  assert.ok(helpsWith('wanted mining bot', { need: 'wanted', good: 'mining bot' }), 'a good with a space in its name');
  assert.ok(helpsWith('stranded, no assembler', { need: 'no assembler' }));
  assert.deepEqual(parseHelps('wanted nothing-real, flying'), [], 'unknown words are left out');
  assert.equal(helpsText('unsold ore, wanted refined'), 'Helps when ore piles up unsold; refined goods are wanted and nobody offers any.');
  assert.equal(situationText({ need: 'wanted', good: 'fuel' }), 'fuel is wanted and nobody offers any');
});

test('every library company says what it helps with, and every stall it can link to has a company', () => {
  const { programs } = loadSamples();
  const library = Object.entries(programs).filter(([id]) => !/^lesson|^bootstrap$/.test(id)).map(([, code]) => describe(code));
  for (const c of library) assert.ok(parseHelps(c.fields.helps).length, `${c.name} has an @helps line`);
  const has = (s: Parameters<typeof helpsWith>[1]) => library.some(c => helpsWith(c.fields.helps, s));
  for (const good of ['ferrite', 'ice', 'metal', 'fuel', 'plate', 'circuit', 'engine', 'hull kit']) assert.ok(has({ need: 'wanted', good }), `a company supplies ${good}`);
  for (const good of ['ferrite', 'metal', 'plate']) assert.ok(has({ need: 'unsold', good }), `a company buys ${good}`);
  assert.ok(has({ need: 'no assembler' }) && has({ need: 'stranded' }));
});
