// Tier 2 (#15): silicon, polymer, chips, tanks, bearings and Mk II modules
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FIRST_LANDING, GOODS, MK2, RECIPES, RULES, Sim, moduleOf, type Action, type Drone, type Result } from '../src/engine/index.ts';
import { unusedGoods } from '../src/balance/check.ts';
import { MILESTONES } from '../src/run/score.ts';

const byIdentity = (sim: Sim, identity: string) => sim.drones.find(d => d.identity === identity)!;

/** One drone does one action (the others sleep); returns its result and how long it took */
function doOne(sim: Sim, drone: Drone, action: Action): { result: Result; minutes: number } {
  const sleep = (wakes: { drone: Drone }[]) => {
    if (!wakes.length && sim.over) throw new Error('the run ended first');
    for (const w of wakes) if (w.drone !== drone) sim.act(w.drone.id, { type: 'wait', minutes: 60 });
  };
  // Until it's awake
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

const fresh = () => new Sim({ seed: 'tier2', scenario: FIRST_LANDING, days: 30, shocks: null });

test('tier-2 goods: every one has a recipe and a use, and Mk II modules are tier 2', () => {
  assert.deepEqual(unusedGoods(), []);
  for (const g of ['silicon', 'polymer', 'chip', 'tank', 'bearing', 'engine II', 'cargo pod II'] as const) {
    assert.equal(GOODS[g].tier, 2, g);
    assert.ok(RECIPES[g], `${g} has a recipe`);
  }
  assert.deepEqual(moduleOf('mining bot II'), { type: 'mining bot', mk: 2 });
  assert.deepEqual(moduleOf('engine'), { type: 'engine', mk: 1 });
  assert.equal(moduleOf('plate'), null);
});

test('a refinery makes polymer from carbonite and water', () => {
  const sim = fresh(), refiner = byIdentity(sim, 'refiner');
  refiner.add('carbonite', 10); refiner.add('water', 10);
  const { result, minutes } = doOne(sim, refiner, { type: 'make', recipe: 'polymer' });
  assert.ok(result.ok, JSON.stringify(result));
  assert.equal(refiner.has('polymer'), 10);
  assert.equal(refiner.has('carbonite'), 0);
  assert.ok(Math.abs(minutes - 1.5 * 60 / 2) <= 10, `two refineries: ${minutes} minutes`);
});

test('a Mk II mining bot mines more: it takes the place of the most worn bot', () => {
  const sim = fresh(), miner = byIdentity(sim, 'miner');
  miner.modules.find(m => m.type === 'mining bot')!.condition = 0.5;
  miner.add('mining bot II', 1);
  const fit = doOne(sim, miner, { type: 'install', module: 'mining bot II' }).result;
  assert.ok(fit.ok && fit.replaced === 0.5 && fit.module === 'mining bot II', JSON.stringify(fit));
  assert.deepEqual(miner.modules.filter(m => m.type === 'mining bot').map(m => m.mk).sort(), [1, 2]);
  assert.ok(Math.abs(miner.power('mining bot') - (1 + MK2.work) * miner.hull) < 1e-9, 'a Mk II does 1.5 times a Mk I');
  assert.ok(MILESTONES.find(m => m.id === 'mk2')!.reached!(sim, 6), 'first Mk II working');
  const deposit = sim.world.bodies[sim.world.arrival].deposits.find(x => x.ore === 'ice')!;
  const mined = doOne(sim, miner, { type: 'mine', ore: 'ice' }).result;
  assert.ok(mined.ok);
  assert.equal(mined.amount, Math.round(deposit.abundance * (1 + MK2.work) * miner.hull));
});

test('a Mk II engine flies faster on less fuel, and lasts longer', () => {
  const a = fresh(), b = fresh();
  const target = a.world.bodies.filter(x => x.id !== a.world.arrival)
    .sort((p, q) => Math.hypot(p.x - a.world.bodies[a.world.arrival].x, p.y - a.world.bodies[a.world.arrival].y)
      - Math.hypot(q.x - a.world.bodies[a.world.arrival].x, q.y - a.world.bodies[a.world.arrival].y))[2];
  const one = byIdentity(a, 'transporter');
  const slow = doOne(a, one, { type: 'travel', to: target.id });
  const two = byIdentity(b, 'transporter');
  two.add('engine II', 1);
  assert.ok(doOne(b, two, { type: 'install', module: 'engine II' }).result.ok);
  assert.deepEqual(two.modules.filter(m => m.type === 'engine').map(m => m.mk), [2], 'the Mk I engine was replaced');
  const fuelBefore = two.fuel;
  const fast = doOne(b, two, { type: 'travel', to: target.id });
  assert.ok(slow.result.ok && fast.result.ok);
  assert.ok(Math.abs(fast.minutes - slow.minutes / MK2.speed) <= 11, `${fast.minutes} vs ${slow.minutes}`);
  assert.ok((fuelBefore - two.fuel) < (slow.result.fuelUsed as number), 'less fuel');
  const worn1 = 1 - one.modules.find(m => m.type === 'engine')!.condition;
  const worn2 = 1 - two.modules.find(m => m.type === 'engine')!.condition;
  assert.ok(worn2 < worn1 / MK2.speed, 'a shorter trip, and a longer life');
});

test('a Mk II cargo pod holds more; remove takes out the mark it names', () => {
  const sim = fresh(), t = byIdentity(sim, 'transporter');
  assert.equal(t.hold, RULES.baseHold + 3 * RULES.podHold);
  t.add('cargo pod II', 1);
  assert.ok(doOne(sim, t, { type: 'install', module: 'cargo pod II' }).result.ok);
  assert.equal(t.hold, RULES.baseHold + 2 * RULES.podHold + MK2.podHold);
  const none = doOne(sim, t, { type: 'remove', module: 'engine II' }).result;
  assert.deepEqual(none, { ok: false, why: 'it has no engine II' });
  const out = doOne(sim, t, { type: 'remove', module: 'cargo pod II' }).result;
  assert.ok(out.ok && out.module === 'cargo pod II');
  assert.equal(t.hold, RULES.baseHold + 2 * RULES.podHold);
});

test('a station is launched from a station frame: 8 slots, a big hold, no engine, and it stays put', () => {
  const sim = fresh(), a = byIdentity(sim, 'assembler');
  const none = doOne(sim, a, { type: 'launch', identity: 'depot', frame: 'station frame' }).result;
  assert.deepEqual(none, { ok: false, why: 'it has no station frame in its hold' });
  a.add('station frame', 1);
  const launched = doOne(sim, a, { type: 'launch', identity: 'depot', credits: 100, frame: 'station frame' }).result;
  assert.ok(launched.ok, JSON.stringify(launched));
  const station = sim.drones[launched.drone as number];
  assert.ok(station.station && station.identity === 'depot');
  assert.equal(station.slots, RULES.stationSlots);
  assert.equal(station.hold, RULES.stationHold);
  assert.equal(station.cents, 10000);
  assert.ok(MILESTONES.find(m => m.id === 'station')!.reached!(sim, 6), 'first station');
  assert.ok(sim.events.some(e => e.kind === 'launched' && /launched station/.test(e.text)));
  station.add('engine', 1);
  assert.match(String(doOne(sim, station, { type: 'install', module: 'engine' }).result.why), /a station can't take an engine/);
  const elsewhere = (sim.world.arrival + 1) % sim.world.bodies.length;
  assert.match(String(doOne(sim, station, { type: 'travel', to: elsewhere }).result.why), /a station can't travel/);
  for (let i = 0; i < 8; i++) { station.add('refinery', 1); assert.ok(doOne(sim, station, { type: 'install', module: 'refinery' }).result.ok, `slot ${i + 1}`); }
  assert.equal(station.modules.length, 8);
  // A ninth refinery takes the place of the most worn one
  station.modules[3].condition = 0.2;
  station.add('refinery', 1);
  const ninth = doOne(sim, station, { type: 'install', module: 'refinery' }).result;
  assert.ok(ninth.ok && ninth.replaced === 0.2);
  assert.equal(sim.moneySupply, 600000);
});
