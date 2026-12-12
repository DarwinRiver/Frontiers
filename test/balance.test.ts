import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FIRST_LANDING, ORES, generateWorld } from '../src/engine/index.ts';
import { NOT_YET_USED, billOf, checkScenario, unmakeableGoods, unusedGoods } from '../src/balance/check.ts';

test('every good has a use, apart from the tier-2 ores waiting for their recipes', () => {
  assert.deepEqual(unusedGoods(), [...NOT_YET_USED]);
  assert.deepEqual(unmakeableGoods(ORES), [], 'every good can be mined or made');
});

test('what a drone takes, from ore', () => {
  const bill = billOf({ 'hull kit': 1, engine: 1, 'mining bot': 1 });
  // 18 plates and 5 circuits: 36 + 15 = 51 metal, made 10 at a time from 120 ferrite
  assert.deepEqual(bill.batches, { 'hull kit': 1, engine: 1, 'mining bot': 1, plate: 18, circuit: 5, metal: 6 });
  assert.deepEqual(bill.ores, { ferrite: 120 });
  assert.deepEqual(billOf({ fuel: 10 }).ores, { ice: 10 });
});

test('First landing can be won on every seed: first fuel and first drone from what the fleet carries and knows', () => {
  let slowest = 0;
  for (let seed = 0; seed < 300; seed++) {
    const check = checkScenario(FIRST_LANDING, generateWorld(seed));
    assert.deepEqual(check.problems, [], `seed ${seed}`);
    slowest = Math.max(slowest, check.hoursAtBest);
  }
  console.log(`  first drone in ${slowest.toFixed(1)} game hours at best, on the slowest of 300 seeds`);
  assert.ok(slowest < 72);
});

test('the check finds a fleet that cannot win', () => {
  const noAssembler = { ...FIRST_LANDING, fleet: FIRST_LANDING.fleet.filter(d => d.identity !== 'assembler') };
  const check = checkScenario(noAssembler, generateWorld(1));
  assert.ok(check.problems.some(p => /needs a assembler/.test(p)), check.problems.join('; '));
  const noIce = generateWorld(1);
  noIce.bodies[noIce.arrival].deposits = noIce.bodies[noIce.arrival].deposits.filter(d => d.ore !== 'ice');
  assert.ok(checkScenario(FIRST_LANDING, noIce).problems.some(p => /needs ice/.test(p)));
});
