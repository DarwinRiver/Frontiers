// Tier 3 (#18): iridite and helion, alloy, ceramic, processors, drives, Mk III
// modules and the bigger hull kit II
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FIRST_LANDING, GOODS, MK3, MODULES_III, RECIPES, RULES, Sim, generateWorld, moduleOf, type Action, type Drone, type Result } from '../src/engine/index.ts';
import { unusedGoods } from '../src/balance/check.ts';
import { MILESTONES } from '../src/run/score.ts';

const byIdentity = (sim: Sim, identity: string) => sim.drones.find(d => d.identity === identity)!;

/** One drone does one action (the others sleep); returns its result and how long it took */
function doOne(sim: Sim, drone: Drone, action: Action): { result: Result; minutes: number } {
  const sleep = (wakes: { drone: Drone }[]) => {
    if (!wakes.length && sim.over) throw new Error('the run ended first');
    for (const w of wakes) if (w.drone !== drone) sim.act(w.drone.id, { type: 'wait', minutes: 60 });
  };
  for (;;) { const wakes = sim.nextRound(); sleep(wakes); if (wakes.some(w => w.drone === drone)) break; }
  const start = sim.time;
  sim.act(drone.id, action);
  for (;;) {
    const wakes = sim.nextRound();
    sleep(wakes);
    const mine = wakes.find(w => w.drone === drone);
    if (mine) { sim.act(drone.id, { type: 'wait', minutes: 1 }); return { result: mine.result, minutes: sim.time - start }; }
  }
}

const fresh = () => new Sim({ seed: 'tier3', scenario: FIRST_LANDING, days: 30, shocks: null });

test('tier-3 goods: every one has a recipe and a use, and Mk III modules are tier 3', () => {
  assert.deepEqual(unusedGoods(), []);
  for (const g of ['alloy', 'ceramic', 'processor', 'drive', 'hull kit II', ...MODULES_III] as const) {
    assert.equal(GOODS[g].tier, 3, g);
    assert.ok(RECIPES[g], `${g} has a recipe`);
  }
  assert.equal(GOODS.iridite.tier, 3);
  assert.equal(GOODS.helion.tier, 3);
  assert.deepEqual(moduleOf('engine III'), { type: 'engine', mk: 3 });
  assert.deepEqual(moduleOf('engine II'), { type: 'engine', mk: 2 });
});

test('every system has iridite and helion, none at the arrival body', () => {
  for (let seed = 1; seed <= 40; seed++) {
    const w = generateWorld(seed);
    const where = (ore: string) => w.bodies.filter(b => b.deposits.some(d => d.ore === ore));
    assert.ok(where('iridite').length >= 1, `seed ${seed}: iridite somewhere`);
    assert.ok(where('helion').length >= 1, `seed ${seed}: helion somewhere`);
    assert.ok(!where('iridite').some(b => b.id === w.arrival) && !where('helion').some(b => b.id === w.arrival), `seed ${seed}: none at the arrival body`);
    for (const b of w.bodies) if (b.kind === 'gas giant') assert.ok(b.deposits.some(d => d.ore === 'helion'), 'every gas giant has helion');
  }
  // (That the rest of each world is unchanged was checked against the game before tier 3, for seeds 1-40:
  // the rare ores are placed with their own random numbers, after everything else.)
});

test('the tier-3 chain: alloy and ceramic in a refinery, processors and drives in a fabricator', () => {
  const sim = fresh(), refiner = byIdentity(sim, 'refiner'), maker = byIdentity(sim, 'manufacturer');
  refiner.add('iridite', 12); refiner.add('metal', 10); refiner.add('silicon', 4);
  assert.ok(doOne(sim, refiner, { type: 'make', recipe: 'alloy' }).result.ok);
  assert.ok(doOne(sim, refiner, { type: 'make', recipe: 'ceramic' }).result.ok);
  assert.equal(refiner.has('alloy'), 5);
  assert.equal(refiner.has('ceramic'), 4);
  assert.equal(refiner.has('iridite'), 0);
  maker.add('chip', 2); maker.add('ceramic', 1); maker.add('alloy', 4); maker.add('tank', 1); maker.add('helion', 5);
  assert.ok(doOne(sim, maker, { type: 'make', recipe: 'processor' }).result.ok);
  assert.ok(doOne(sim, maker, { type: 'make', recipe: 'drive' }).result.ok);
  assert.equal(maker.has('processor'), 1);
  assert.equal(maker.has('drive'), 1);
});

test('a Mk III mining bot does twice a Mk I; a Mk III engine is faster still', () => {
  const sim = fresh(), miner = byIdentity(sim, 'miner');
  miner.add('mining bot III', 1);
  const fit = doOne(sim, miner, { type: 'install', module: 'mining bot III' }).result;
  assert.ok(fit.ok && fit.module === 'mining bot III', JSON.stringify(fit));
  assert.ok(Math.abs(miner.power('mining bot') - (1 + MK3.work) * miner.hull) < 1e-9);
  assert.ok(MILESTONES.find(m => m.id === 'mk3')!.reached!(sim, 6), 'first Mk III working');
  // A second Mk III takes the place of the module that does least: the Mk I
  miner.add('mining bot III', 1);
  assert.ok(doOne(sim, miner, { type: 'install', module: 'mining bot III' }).result.ok);
  assert.deepEqual(miner.modules.filter(m => m.type === 'mining bot').map(m => m.mk), [3, 3]);
  const t = byIdentity(sim, 'transporter');
  t.add('engine III', 1);
  assert.ok(doOne(sim, t, { type: 'install', module: 'engine III' }).result.ok);
  assert.equal(t.engine()!.mk, 3);
  t.add('cargo pod III', 1);
  assert.ok(doOne(sim, t, { type: 'install', module: 'cargo pod III' }).result.ok);
  assert.equal(t.hold, RULES.baseHold + 2 * RULES.podHold + MK3.podHold);
});

test('a hull kit II launches a big drone: 6 slots, a bigger hold, a hull that lasts longer', () => {
  const sim = fresh(), a = byIdentity(sim, 'assembler');
  a.add('hull kit II', 1);
  const launched = doOne(sim, a, { type: 'launch', identity: 'hauler', credits: 50, frame: 'hull kit II' }).result;
  assert.ok(launched.ok, JSON.stringify(launched));
  const big = sim.drones[launched.drone as number];
  assert.ok(big.big && !big.station);
  assert.equal(big.slots, RULES.bigSlots);
  assert.equal(big.hold, RULES.bigHold);
  assert.equal(big.hullLife, RULES.bigHullLifeHours);
  assert.ok(sim.events.some(e => e.kind === 'launched' && /launched big drone/.test(e.text)));
  assert.ok(MILESTONES.find(m => m.id === 'big-hull')!.reached!(sim, 7));
  for (let i = 0; i < 6; i++) { big.add('cargo pod', 1); assert.ok(doOne(sim, big, { type: 'install', module: 'cargo pod' }).result.ok, `slot ${i + 1}`); }
  assert.equal(big.hold, RULES.bigHold + 6 * RULES.podHold);
  const bad = doOne(sim, a, { type: 'launch', identity: 'x', frame: 'hull kit III' as never }).result;
  assert.match(String(bad.why), /hull kit, a hull kit II or a station frame/);
});
