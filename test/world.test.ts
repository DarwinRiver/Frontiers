import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateWorld, distance, ORES, randomSystemName, seedKey } from '../src/engine/index.ts';

test('the same seed gives the same system, and different seeds differ', () => {
  assert.deepEqual(generateWorld('alpha'), generateWorld('alpha'));
  assert.notDeepEqual(generateWorld('alpha'), generateWorld('beta'));
});

test('every system can be started and has every ore somewhere (300 seeds)', () => {
  for (let seed = 0; seed < 300; seed++) {
    const w = generateWorld(seed);
    const arrival = w.bodies[w.arrival];
    assert.equal(arrival.kind, 'metallic asteroid', `seed ${seed}`);
    const ores = arrival.deposits.map(d => d.ore);
    assert.ok(ores.includes('ferrite') && ores.includes('ice'), `seed ${seed}: arrival has ${ores}`);
    assert.ok(w.bodies.length >= 6 && w.bodies.length <= 22, `seed ${seed}: ${w.bodies.length} bodies`);
    for (const ore of ORES)
      assert.ok(w.bodies.some(b => b.deposits.some(d => d.ore === ore)), `seed ${seed}: no ${ore}`);
    for (const b of w.bodies) {
      if (b.parent !== undefined) assert.ok(distance(w, b.id, b.parent) < 0.03, `seed ${seed}: ${b.name} far from its planet`);
      for (const d of b.deposits) assert.ok(d.abundance > 0 && d.reserve === d.max && d.max > 0);
    }
  }
});

test('a seed is a star system\'s name: capitals, spaces and punctuation don\'t count (#90)', () => {
  const a = generateWorld('Silent Cobalt Reach'), b = generateWorld('silent-cobalt reach!');
  assert.equal(a.system, 'Silent Cobalt Reach');
  assert.equal(b.system, 'silent-cobalt reach!');
  assert.deepEqual({ ...a, system: '' }, { ...b, system: '' }, 'the same system');
  assert.notDeepEqual(generateWorld('Silent Cobalt Drift').bodies, a.bodies, 'another name, another system');
  // Numbers still make the systems they always made
  assert.equal(seedKey('7'), '7');
  assert.equal(generateWorld(7).seed, '7');
  // Random names: an adjective, a thing and a kind of place
  let i = 0;
  const names = new Set(Array.from({ length: 50 }, () => randomSystemName(() => (i = (i * 9301 + 49297) % 233280) / 233280)));
  assert.ok(names.size > 40 && [...names].every(n => /^[A-Z][a-z]+ [A-Z][a-z]+ [A-Z][a-z]+$/.test(n)), [...names].slice(0, 3).join(', '));
});
