import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FIRST_LANDING, RECIPES, RULES, Sim, run, type Action, type Drone, type Scenario, type Wake } from '../src/engine/index.ts';

const byIdentity = (sim: Sim, identity: string) => sim.drones.find(d => d.identity === identity)!;

/** Runs rounds, giving each woken drone an action from `plan` (or a long wait) */
function step(sim: Sim, plan: (d: Drone, w: Wake) => Action | undefined): Wake[] {
  const wakes = sim.nextRound();
  for (const w of wakes) sim.act(w.drone.id, plan(w.drone, w) ?? { type: 'wait', minutes: 100000 });
  return wakes;
}

test('the six starting drones arrive knowing the arrival body, and wake at once', () => {
  const sim = new Sim({ seed: 1, scenario: FIRST_LANDING });
  assert.equal(sim.drones.length, 6);
  assert.equal(sim.moneySupply, 600000);
  for (const d of sim.drones) {
    assert.equal(d.place, sim.world.arrival);
    const s = d.knowledge.get(sim.world.arrival)!;
    assert.equal(s.maker, null, 'nobody may sell the arrival survey');
    assert.equal(d.fuel, 50);
  }
  const wakes = sim.nextRound();
  assert.equal(wakes.length, 6);
  assert.ok(wakes.every(w => w.result.ok && w.result.started));
});

test('a drone must be given an action before the next round', () => {
  const sim = new Sim({ seed: 1, scenario: FIRST_LANDING });
  sim.nextRound();
  assert.throws(() => sim.nextRound(), /given no action/);
});

test('mining takes the deposit, and needs a mining bot', () => {
  const sim = new Sim({ seed: 2, scenario: FIRST_LANDING });
  const miner = byIdentity(sim, 'miner'), explorer = byIdentity(sim, 'explorer');
  const ice = sim.world.bodies[sim.world.arrival].deposits.find(d => d.ore === 'ice')!;
  const before = ice.reserve;
  step(sim, d => d === miner || d === explorer ? { type: 'mine', ore: 'ice' } : undefined);
  // The explorer's failure ends after a minute, the miner's run after an hour
  const results = new Map<Drone, Wake['result']>();
  while (results.size < 2) for (const w of step(sim, () => undefined)) results.set(w.drone, w.result);
  const r = (d: Drone) => results.get(d)!;
  assert.deepEqual(r(explorer), { ok: false, why: 'it has no mining bot' });
  assert.deepEqual(r(miner), { ok: true, ore: 'ice', amount: ice.abundance * 2, surveyed: true });
  assert.equal(miner.has('ice'), ice.abundance * 2);
  assert.ok(Math.abs(ice.reserve - (before - ice.abundance * 2)) < 0.1);
});

test('travel burns fuel and takes time; without a survey of a place a drone mines blind, at half the rate', () => {
  const sim = new Sim({ seed: 3, scenario: FIRST_LANDING, days: 400 });
  const miner = byIdentity(sim, 'miner'), explorer = byIdentity(sim, 'explorer');
  // The nearest other body with ice
  const target = sim.world.bodies.filter(b => b.id !== sim.world.arrival && b.deposits.some(d => d.ore === 'ice'))
    .sort((a, b) => Math.hypot(a.x - sim.world.bodies[sim.world.arrival].x, a.y - sim.world.bodies[sim.world.arrival].y)
      - Math.hypot(b.x - sim.world.bodies[sim.world.arrival].x, b.y - sim.world.bodies[sim.world.arrival].y))[0];
  step(sim, d => d === miner || d === explorer ? { type: 'travel', to: target.id } : undefined);
  assert.equal(miner.place, null);
  assert.ok(miner.fuel < 50);
  let wakes: Wake[] = [];
  while (!wakes.some(w => w.drone === miner)) wakes = step(sim, d => d === miner ? { type: 'mine', ore: 'ice' } : d === explorer ? { type: 'survey' } : undefined);
  assert.equal(miner.place, target.id);
  // The miner mined on arrival with no survey: blind, at RULES.blindMining
  // Then, blind, it tries an ore that isn't there: it can't tell beforehand
  const missing = (['ferrite', 'silicate', 'carbonite', 'iridite', 'helion'] as const).find(o => !target.deposits.some(d => d.ore === o))!;
  let mined: Wake | undefined;
  while (!mined) mined = step(sim, d => d === miner ? { type: 'mine', ore: missing } : undefined).find(w => w.drone === miner);
  const ice = target.deposits.find(d => d.ore === 'ice')!;
  assert.deepEqual(mined.result, { ok: true, ore: 'ice', amount: Math.round(ice.abundance * 2 * 0.5), surveyed: false });
  let w: Wake | undefined;
  while (!w) w = step(sim, () => undefined).find(x => x.drone === miner);
  assert.match(String((w.result as { why: string }).why), new RegExp(`there is no ${missing} here`));
  // The explorer's survey finishes later
  while (!explorer.knowledge.has(target.id)) step(sim, () => undefined);
  assert.equal(explorer.knowledge.get(target.id)!.maker, explorer.id);
  assert.ok(sim.events.some(e => e.kind === 'surveyed' && e.drone === explorer.id));
});

test('travel fails with too little fuel, and failures cost a minute', () => {
  const sim = new Sim({ seed: 4, scenario: { ...FIRST_LANDING, fleet: [{ ...FIRST_LANDING.fleet[5], fuel: 0 }] } });
  step(sim, () => ({ type: 'travel', to: (sim.world.arrival + 1) % sim.world.bodies.length }));
  const t = sim.time;
  const [w] = sim.nextRound();
  assert.match((w.result as { why: string }).why, /not enough fuel/);
  assert.ok(sim.time - t <= sim.window);
});

test('make checks its module and inputs, and refines ice into fuel', () => {
  const sim = new Sim({ seed: 5, scenario: FIRST_LANDING });
  const refiner = byIdentity(sim, 'refiner');
  step(sim, d => d === refiner ? { type: 'make', recipe: 'water' } : undefined);
  const [w] = step(sim, () => undefined).filter(x => x.drone === refiner);
  assert.deepEqual(w.result, { ok: false, why: 'not enough ice: needs 10, has 0' });
  // With ice in its hold (as if bought: trading is #4), it makes water, then fuel
  const fresh = new Sim({ seed: 5, scenario: FIRST_LANDING });
  const r2 = byIdentity(fresh, 'refiner');
  r2.add('ice', 20);
  const actions: Action[] = [{ type: 'make', recipe: 'water', batches: 2 }, { type: 'make', recipe: 'fuel', batches: 2 }];
  let i = 0;
  while (r2.has('fuel') < 20 && !fresh.over) step(fresh, d => d === r2 ? actions[i++] : undefined);
  assert.equal(r2.has('fuel'), 20);
  assert.equal(r2.has('ice'), 0);
  assert.equal(r2.has('water'), 0);
});

test('any drone launches a new drone from a hull kit and funds it; money stays fixed', () => {
  const sim = new Sim({ seed: 6, scenario: FIRST_LANDING });
  const miner = byIdentity(sim, 'miner');
  step(sim, d => d === miner ? { type: 'launch', identity: 'miner:2' } : undefined);
  const [w] = step(sim, () => undefined).filter(x => x.drone === miner);
  assert.deepEqual(w.result, { ok: false, why: 'it has no hull kit in its hold' });

  const fresh = new Sim({ seed: 6, scenario: FIRST_LANDING });
  const m = byIdentity(fresh, 'miner');            // no assembler needed to launch
  m.add('hull kit', 1);
  const supply = fresh.moneySupply;
  let born: Drone | undefined;
  step(fresh, d => d === m ? { type: 'launch', identity: 'miner:2', credits: 250.5 } : undefined);
  assert.equal(fresh.moneySupply, supply, 'while it launches, the credits it gives are counted');
  while (!born && !fresh.over) step(fresh, (d, wk) => {
    if (wk.result.ok && wk.result.started && d.identity === 'miner:2') born = d;
    return undefined;
  });
  assert.ok(born, 'a new drone woke');
  assert.equal(born!.identity, 'miner:2');
  assert.deepEqual(born!.modules, [], 'it starts with empty slots');
  assert.equal(born!.fuel, 0, 'and an empty tank');
  assert.equal(born!.cents, 25050);
  assert.equal(m.cents, 100000 - 25050);
  assert.equal(fresh.moneySupply, supply, 'no credits made or lost');
  assert.equal(m.has('hull kit'), 0);
  assert.ok(born!.knowledge.has(fresh.world.arrival));
  assert.ok(fresh.events.some(e => e.kind === 'launched'));
});

test('one drone with every module can take ore all the way to a new drone', () => {
  // A test fleet: one factory drone, so the chain can be checked before trading exists (#4)
  const factory: Scenario = { name: 'factory', days: 60,
    fleet: [{ identity: 'factory', modules: ['mining bot', 'refinery', 'fabricator', 'assembler'], fuel: 0, credits: 100 }] };
  const sim = new Sim({ seed: 7, scenario: factory });
  const d = sim.drones[0];
  const want = { 'hull kit': 1, engine: 1, 'mining bot': 1 } as const;
  const plan = (x: Drone): Action | undefined => {
    if (x !== d) return undefined;
    if (d.has('hull kit') && d.has('engine') && d.has('mining bot')) return { type: 'launch', identity: 'miner' };
    for (const g of Object.keys(want) as (keyof typeof want)[]) {
      if (d.has(g)) continue;
      const r = RECIPES[g];
      if (Object.entries(r.inputs).every(([k, n]) => d.has(k as 'plate') >= n!)) return { type: 'make', recipe: g };
    }
    // Parts still needed for whatever isn't made yet
    let plates = -d.has('plate'), circuits = -d.has('circuit');
    for (const g of Object.keys(want) as (keyof typeof want)[]) if (!d.has(g)) { plates += RECIPES[g].inputs.plate ?? 0; circuits += RECIPES[g].inputs.circuit ?? 0; }
    if (circuits > 0 && d.has('metal') >= 3) return { type: 'make', recipe: 'circuit' };
    if (plates > 0 && d.has('metal') >= 2) return { type: 'make', recipe: 'plate' };
    if (d.has('ferrite') >= 20) return { type: 'make', recipe: 'metal' };
    return { type: 'mine', ore: 'ferrite' };
  };
  let child: Drone | undefined;
  while (!child && !sim.over) step(sim, (x, w) => {
    if (x !== d && w.result.ok && w.result.started) { child = x; return undefined; }
    return plan(x);
  });
  assert.ok(child, 'a new drone was launched');
  assert.equal(child!.identity, 'miner');
  const days = sim.time / 1440;
  assert.ok(days < 10, `took ${days.toFixed(1)} days`);
  console.log(`  ore to a new drone, one drone doing everything: ${days.toFixed(1)} game days`);
  assert.equal(sim.stats.launched, 1);
});

test('the same seed and the same decisions give the same run', () => {
  const play = () => {
    const sim = new Sim({ seed: 'repeat', scenario: FIRST_LANDING, days: 20 });
    run(sim, (wakes, s) => {
      for (const w of wakes) {
        const d = w.drone;
        const action: Action = d.identity === 'miner' ? { type: 'mine', ore: 'ferrite' }
          : d.identity === 'explorer' ? (d.knowledge.size < 4
            ? { type: 'travel', to: s.world.bodies.find(b => !d.knowledge.has(b.id) && b.id !== d.place)?.id ?? 0 }
            : { type: 'wait', minutes: 600 })
          : { type: 'wait', minutes: 240 };
        // The explorer surveys wherever it arrives
        s.act(d.id, d.identity === 'explorer' && w.result.ok && w.result.place !== undefined && !d.knowledge.has(d.place!) ? { type: 'survey' } : action);
      }
    });
    return JSON.stringify({ drones: sim.drones.map(d => ({ ...d, cargo: [...d.cargo], knowledge: [...d.knowledge] })), stats: sim.stats, events: sim.events });
  };
  assert.equal(play(), play());
});

test('rounds wake together the drones whose actions end within the window', () => {
  const sim = new Sim({ seed: 8, scenario: FIRST_LANDING, window: 10 });
  // The first round's time is the end of its window, minute 9: actions start then
  sim.nextRound().forEach((w, i) => sim.act(w.drone.id, { type: 'wait', minutes: 60 + i * 3 }));
  assert.equal(sim.time, 9);
  const wakes = sim.nextRound();
  // Waits of 60, 63, 66 and 69 minutes end within 10 minutes of each other (minutes 69 to 78)
  assert.equal(wakes.length, 4);
  assert.equal(sim.time, 78);
});

/** Wakes the fleet, sends every drone but `d` away for good, and returns `do`: `d` acts and its result comes back */
function solo(sim: Sim, d: Drone) {
  for (const w of sim.nextRound()) if (w.drone !== d) sim.act(w.drone.id, { type: 'wait', minutes: 1e6 });
  return (a: Action) => {
    sim.act(d.id, a);
    for (;;) for (const w of sim.nextRound()) if (w.drone === d) return w.result;
  };
}

test('modules wear only with use, and work as well as their condition', () => {
  const sim = new Sim({ seed: 3, scenario: FIRST_LANDING });
  const miner = byIdentity(sim, 'miner');
  const act = solo(sim, miner);
  const bots = () => miner.modules.filter(m => m.type === 'mining bot').map(m => m.condition);
  const abundance = sim.world.bodies[sim.world.arrival].deposits.find(d => d.ore === 'ferrite')!.abundance;
  assert.ok(act({ type: 'mine', ore: 'ferrite' }).ok);
  for (const c of bots()) assert.ok(Math.abs(c - (1 - 1 / 400)) < 1e-9, `an hour of mining: 1/400 off each bot (${c})`);
  assert.equal(miner.modules.find(m => m.type === 'cargo pod')!.condition, 1, 'pods don\'t wear');
  assert.equal(miner.modules.find(m => m.type === 'engine')!.condition, 1, 'an idle engine doesn\'t wear');
  // Half worn: half as much a run
  for (const m of miner.modules) if (m.type === 'mining bot') m.condition = 0.5;
  miner.hull = 1;
  const r = act({ type: 'mine', ore: 'ferrite' }) as unknown as { amount: number };
  assert.equal(r.amount, Math.round(abundance * 2 * (0.5 - 1 / 400)));
  // Worn out: it still mines, at a fifth of a new one's speed, and wears no further (#53)
  for (const m of miner.modules) if (m.type === 'mining bot') m.condition = 0;
  const slow = act({ type: 'mine', ore: 'ferrite' }) as unknown as { ok: boolean; amount: number };
  assert.ok(slow.ok);
  assert.equal(slow.amount, Math.round(abundance * 2 * RULES.wornWork));
  assert.ok(bots().every(c => c === 0));
});

test('a worn module is replaced by fitting a new one; modules can be taken out', () => {
  const sim = new Sim({ seed: 3, scenario: FIRST_LANDING });
  const miner = byIdentity(sim, 'miner');
  const act = solo(sim, miner);
  miner.modules[1].condition = 0.2;
  assert.deepEqual(act({ type: 'install', module: 'mining bot' }), { ok: false, why: 'it has no mining bot in its hold' });
  miner.add('mining bot', 1);
  const r = act({ type: 'install', module: 'mining bot' }) as unknown as { replaced: number };
  assert.ok(Math.abs(r.replaced - 0.2) < 0.01, 'the most worn one is replaced (and scrapped)');
  assert.equal(miner.modules.length, 4);
  assert.equal(miner.has('mining bot'), 0);
  assert.ok(miner.modules.filter(m => m.type === 'mining bot').every(m => m.condition > 0.99));
  // Slots full, and no module of that type to replace
  miner.add('scanner', 1);
  assert.deepEqual(act({ type: 'install', module: 'scanner' }), { ok: false, why: 'its 4 slots are full: remove a module first' });
  assert.ok(act({ type: 'remove', module: 'mining bot' }).ok);
  assert.equal(miner.modules.length, 3);
  assert.ok(act({ type: 'install', module: 'scanner' }).ok);
  assert.deepEqual(miner.modules.map(m => m.type).sort(), ['cargo pod', 'engine', 'mining bot', 'scanner']);
  // A full hold can't lose a cargo pod
  miner.add('ferrite', miner.holdFree);
  assert.deepEqual(act({ type: 'remove', module: 'cargo pod' }), { ok: false, why: 'its hold is too full to lose a cargo pod' });
});

test('hulls wear with use: a drone slows down, and at 0 it can trade and launch but not work', () => {
  const sim = new Sim({ seed: 3, scenario: FIRST_LANDING, shocks: null });
  const r = byIdentity(sim, 'refiner');
  const act = solo(sim, r);
  r.add('ice', 20);
  const fresh = act({ type: 'make', recipe: 'water', batches: 2 });
  assert.ok(fresh.ok);
  assert.ok(Math.abs(r.hull - (1 - 0.5 / 2000)) < 1e-9, 'half an hour of work: 1/4000 off the hull');
  const t0 = sim.time;
  r.hull = 0.5;
  for (const m of r.modules) m.condition = 1;
  r.add('ice', 20);
  act({ type: 'make', recipe: 'water', batches: 2 });
  assert.ok(sim.time - t0 > 55, 'half a hull: twice as long (30 minutes for two refineries, now about 60)');
  const hull = r.hull;
  act({ type: 'wait', minutes: 20 * 1440 });
  assert.equal(r.hull, hull, 'twenty days dormant wear nothing');
  r.hull = 5e-6;
  assert.ok(act({ type: 'offer', good: 'water', price: 2 }).ok);     // a minute of action: 1/120000 off
  assert.equal(r.hull, 0);
  assert.ok(sim.events.some(e => /hull is worn out/.test(e.text)));
  r.add('ice', 10);
  assert.deepEqual(act({ type: 'make', recipe: 'water' }), { ok: false, why: 'its hull is worn out' });
  assert.ok(act({ type: 'offer', good: 'water', price: 1 }).ok, 'it can still trade');
  r.add('hull kit', 1);
  assert.ok(act({ type: 'launch', identity: 'heir', credits: 100 }).ok, 'and launch its successor');
});

test("a drone won't set off on a trip its hull or engine can't last", () => {
  const sim = new Sim({ seed: 3, scenario: FIRST_LANDING, shocks: null });
  const t = byIdentity(sim, 'transporter');
  const act = solo(sim, t);
  const to = sim.world.bodies.find(b => b.id !== sim.world.arrival && b.parent === undefined)!.id;
  t.hull = 0.001;
  const r = act({ type: 'travel', to }) as { ok: boolean; why?: string };
  assert.equal(r.ok, false);
  assert.match(r.why!, /^its hull would wear out before it got there \(a trip of \d+ hours\)$/);
  assert.equal(t.place, sim.world.arrival, 'it stays put');
  t.hull = 1;
  for (const m of t.modules) if (m.type === 'engine') m.condition = 0.001;
  assert.match((act({ type: 'travel', to }) as { why?: string }).why!, /^its engine would wear out/);
  for (const m of t.modules) if (m.type === 'engine') m.condition = 1;
  assert.ok(act({ type: 'travel', to }).ok, 'a sound drone goes');
});

test('an assembler makes modules, and wears as it works', () => {
  const sim = new Sim({ seed: 3, scenario: FIRST_LANDING });
  const a = byIdentity(sim, 'assembler');
  const act = solo(sim, a);
  a.add('plate', 4); a.add('circuit', 1);
  assert.ok(act({ type: 'make', recipe: 'mining bot' }).ok);
  assert.equal(a.has('mining bot'), 1);
  assert.ok(Math.abs(a.modules.find(m => m.type === 'assembler')!.condition - (1 - 4 / 400)) < 1e-9, 'four hours of work');
});

test('a dormant drone wakes when its market turns favourable, or when its time is up', () => {
  const sim = new Sim({ seed: 3, scenario: FIRST_LANDING, shocks: null });
  const t = byIdentity(sim, 'transporter'), r = byIdentity(sim, 'refiner');
  for (const w of sim.nextRound()) if (w.drone !== t && w.drone !== r) sim.act(w.drone.id, { type: 'wait', minutes: 1e6 });
  sim.act(t.id, { type: 'wait', minutes: 30 * 1440, until: { buy: 'fuel', max: 3 } });
  r.add('fuel', 10);
  sim.act(r.id, { type: 'offer', good: 'fuel', price: 5 });      // too dear: t sleeps on
  // The next wake of t or r (the other drones sleep for good)
  const woke = new Map<Drone, Wake>();
  const next = (d: Drone) => {
    while (!woke.has(d)) for (const w of sim.nextRound()) {
      if (w.drone === t || w.drone === r) woke.set(w.drone, w);
      else sim.act(w.drone.id, { type: 'wait', minutes: 1e6 });
    }
    const w = woke.get(d)!; woke.delete(d); return w;
  };
  const w1 = next(r);
  assert.ok(w1.result.ok);
  const posted = sim.time;
  sim.act(r.id, { type: 'offer', good: 'fuel', price: 3 });
  next(r);
  sim.act(r.id, { type: 'wait', minutes: 1e6 });
  const w3 = next(t);
  assert.deepEqual(w3.result, { ok: true, woke: 'market' });
  assert.ok(sim.time - posted <= 20, 'it woke within a round of the price falling');
  // Its own orders don't wake it, and without a match it sleeps until its time is up
  t.add('ice', 5);
  sim.act(t.id, { type: 'offer', good: 'ice', price: 1 });
  next(t);
  const t0 = sim.time;
  sim.act(t.id, { type: 'wait', minutes: 600, until: { sell: 'ice' } });
  assert.deepEqual(next(t).result, { ok: true, woke: 'time' });
  assert.ok(sim.time - t0 >= 600 && sim.time - t0 < 610, 'woken in the round its time was up');
  sim.act(t.id, { type: 'wait', minutes: 60, until: { sell: 'gold' } as never });
  assert.deepEqual(next(t).result, { ok: false, why: '"gold" isn\'t a good' });
});

test('a dormant seller wakes when someone buys from its offer ({ sold })', () => {
  const sim = new Sim({ seed: 3, scenario: FIRST_LANDING, shocks: null });
  const t = byIdentity(sim, 'transporter'), r = byIdentity(sim, 'refiner');
  for (const w of sim.nextRound()) if (w.drone !== t && w.drone !== r) sim.act(w.drone.id, { type: 'wait', minutes: 1e6 });
  sim.act(t.id, { type: 'wait', minutes: 600 });
  r.add('fuel', 10);
  sim.act(r.id, { type: 'offer', good: 'fuel', price: 2 });
  // The next wake of a drone; any other drone that wakes sleeps on
  const next = (d: Drone): Wake => {
    for (;;) {
      let mine: Wake | undefined;
      for (const w of sim.nextRound()) {
        if (w.drone === d) mine = w;
        else sim.act(w.drone.id, { type: 'wait', minutes: 1e6 });
      }
      if (mine) return mine;
    }
  };
  next(r);
  sim.act(r.id, { type: 'wait', minutes: 30 * 1440, until: { sold: 'fuel' } });
  next(t);
  const bought = sim.time;
  sim.act(t.id, { type: 'buy', good: 'fuel', n: 3, max: 2 });
  const w = next(r);
  assert.deepEqual(w.result, { ok: true, woke: 'market' });
  assert.ok(sim.time - bought <= 20, 'it woke within a round of the sale');
  assert.equal(r.has('fuel'), 7);
  // Only a drone holding the good can wait for it to sell
  sim.act(r.id, { type: 'wait', minutes: 60, until: { sold: 'metal' } });
  assert.deepEqual(next(r).result, { ok: false, why: 'it has no metal to sell' });
});

test('solar storms damage modules where drones are, wake waiting drones, and repeat with the seed', () => {
  const play = () => {
    const sim = new Sim({ seed: 'storms', scenario: FIRST_LANDING, days: 60, shocks: { everyDays: 5, damage: [0.1, 0.4], hit: 1 } });
    const woke: number[] = [];
    while (!sim.over) for (const w of sim.nextRound()) {
      if (w.result.ok && w.result.woke === 'storm') woke.push(w.drone.id);
      sim.act(w.drone.id, { type: 'wait', minutes: 100 * 1440 });
    }
    return { sim, woke };
  };
  const { sim, woke } = play();
  const storms = sim.events.filter(e => e.kind === 'storm');
  assert.ok(sim.stats.storms >= 8 && sim.stats.storms <= 12, `the first on day 5, then about one every 5 days: ${sim.stats.storms}`);
  assert.ok(sim.events.find(e => e.kind === 'storm')!.time === 5 * 1440, 'none before day 5');
  assert.equal(storms.length, sim.stats.storms);
  assert.ok(storms.every(e => /struck .*: \d+ modules damaged/.test(e.text)));
  // Every drone stayed home, so every storm struck it all and woke all six
  assert.equal(woke.length, 6 * sim.stats.storms);
  const d = sim.drones[1];
  assert.ok(d.modules.filter(m => m.type === 'mining bot').every(m => m.condition < 1), 'its modules were damaged');
  assert.ok(d.modules.filter(m => m.type === 'cargo pod').every(m => m.condition === 1), 'cargo pods are spared');
  assert.equal(d.hull, 1, 'waiting wore nothing: only storms hit');
  assert.deepEqual(play().sim.events, sim.events, 'the same seed, the same storms');
  const calm = new Sim({ seed: 'storms', scenario: FIRST_LANDING, days: 60, shocks: null });
  while (!calm.over) for (const w of calm.nextRound()) calm.act(w.drone.id, { type: 'wait', minutes: 100 * 1440 });
  assert.equal(calm.stats.storms, 0);
});

test('scrap destroys goods to make room; nobody gets them', () => {
  const sim = new Sim({ seed: 1, scenario: FIRST_LANDING });
  const miner = byIdentity(sim, 'miner');
  const act = solo(sim, miner);
  miner.add('ferrite', 50);
  const free = miner.holdFree, money = sim.moneySupply;
  const r = act({ type: 'scrap', good: 'ferrite', n: 20 });
  assert.deepEqual([r.ok, r.ok && r.scrapped], [true, 20]);
  assert.equal(miner.has('ferrite'), 30);
  assert.equal(miner.holdFree, free + 20);
  assert.ok(act({ type: 'scrap', good: 'ferrite' }).ok, 'all of it');
  assert.equal(miner.has('ferrite'), 0);
  assert.equal(sim.stats.scrapped.ferrite, 50);
  assert.equal(sim.moneySupply, money, 'credits are untouched');
  assert.match(act({ type: 'scrap', good: 'ferrite' }).ok ? '' : (act({ type: 'scrap', good: 'ferrite' }) as { why: string }).why, /it has no ferrite/);
  assert.match((act({ type: 'scrap', good: 'gold' as never }) as { why: string }).why, /no good called gold/);
  miner.add('ice', 5);
  assert.match((act({ type: 'scrap', good: 'ice', n: 1.5 }) as { why: string }).why, /whole number/);
});

test('self-adjusting orders move toward each other a step a day and trade when they meet (#53)', () => {
  const sim = new Sim({ seed: 3, scenario: FIRST_LANDING, shocks: null });
  const miner = byIdentity(sim, 'miner'), refiner = byIdentity(sim, 'refiner');
  miner.add('ferrite', 50);
  const plans = new Map<Drone, Action[]>([
    [miner, [{ type: 'offer', good: 'ferrite', price: 4, keep: 0, floor: 1 }]],
    [refiner, [{ type: 'bid', good: 'ferrite', price: 1, want: 30, cap: 2 }]],
  ]);
  // Neither drone acts again after posting, but waits an hour at a time: only the market moves their prices
  const hourly = (d: Drone): Action => plans.get(d)?.shift() ?? { type: 'wait', minutes: 60 };
  step(sim, hourly);
  const startCredits = miner.cents;
  const price = (d: Drone) => sim.market.ordersAt(d.place!, d.id).find(o => o.mine && o.good === 'ferrite');
  assert.deepEqual([price(miner)!.price, price(miner)!.floor, price(refiner)!.price, price(refiner)!.cap], [4, 1, 1, 2]);
  while (sim.time < 1440 * 1.1) step(sim, hourly);
  assert.equal(price(miner)!.price, 3.6, 'unsold for a day: the offer drops 10%');
  assert.equal(price(refiner)!.price, 1.1, 'unfilled for a day: the bid rises 10%');
  assert.equal(miner.has('ferrite'), 50, 'no trade while they don\'t meet');
  while (refiner.has('ferrite') === 0 && sim.time < 1440 * 40) step(sim, hourly);
  assert.equal(refiner.has('ferrite'), 30, 'they met: the refiner got all it wanted');
  assert.equal(miner.has('ferrite'), 20);
  const paid = (miner.cents - startCredits) / 30 / 100;
  assert.ok(paid >= 1 && paid <= 2, `at a price between floor and cap (${paid})`);
  // A floor above the price, or a cap below it, is refused
  assert.deepEqual(sim.market.offer(miner, 'ferrite', 2, 0, undefined, 3), { why: 'floor must be a number from 0 up to the price' });
  assert.deepEqual(sim.market.bid(refiner, 'ferrite', 2, 10, 1), { why: 'cap must be a number, at least the price' });
});

test('standing orders that cross trade on the hour, at the price of the one there first', () => {
  const sim = new Sim({ seed: 3, scenario: FIRST_LANDING, shocks: null });
  const miner = byIdentity(sim, 'miner'), refiner = byIdentity(sim, 'refiner');
  // The miner offers ferrite before it has any, so nothing trades when the refiner bids
  const plans = new Map<Drone, Action[]>([
    [miner, [{ type: 'offer', good: 'ferrite', price: 1, keep: 0 }]],
    [refiner, [{ type: 'wait', minutes: 10 }, { type: 'bid', good: 'ferrite', price: 1.5, want: 30 }]],
  ]);
  const idle = (d: Drone): Action => plans.get(d)?.shift() ?? { type: 'wait', minutes: 60 };
  step(sim, idle);
  step(sim, idle);
  assert.equal(refiner.has('ferrite'), 0, 'the offer had nothing to sell');
  // The miner comes by ferrite while asleep: the orders now cross, and neither drone is awake to trade
  miner.add('ferrite', 50);
  const before = miner.cents, hour = Math.floor(sim.time / 60);
  while (Math.floor(sim.time / 60) <= hour + 1 && refiner.has('ferrite') === 0) step(sim, idle);
  assert.equal(refiner.has('ferrite'), 30, 'matched on the hour');
  assert.equal(miner.has('ferrite'), 20);
  assert.equal(miner.cents - before, 30 * 100, 'at the offer\'s price: it was there first');
});

test('posting the same self-adjusting offer again keeps the price it moved to (#53)', () => {
  const sim = new Sim({ seed: 3, scenario: FIRST_LANDING, shocks: null });
  const miner = byIdentity(sim, 'miner');
  miner.add('ferrite', 10);
  let plan: Action[] = [{ type: 'offer', good: 'ferrite', price: 4, floor: 1 }];
  const hourly = (d: Drone): Action => (d === miner && plan.shift()) || { type: 'wait', minutes: 60 };
  step(sim, hourly);
  while (sim.time < 1440 * 2.1) step(sim, hourly);
  const mine = () => sim.market.ordersAt(miner.place!, miner.id).find(o => o.mine)!;
  assert.equal(mine().price, 3.24, 'two days unsold');
  plan = [{ type: 'offer', good: 'ferrite', price: 4, floor: 1 }];
  step(sim, hourly); step(sim, hourly);
  assert.equal(mine().price, 3.24, 'posted again the same: unchanged');
  plan = [{ type: 'offer', good: 'ferrite', price: 5, floor: 1 }];
  step(sim, hourly); step(sim, hourly);
  assert.equal(mine().price, 5, 'a new price starts it again');
});

test('companies of a deck arrive on their days, each with one starting drone and its credits (#62)', () => {
  const sim = new Sim({ seed: 3, scenario: FIRST_LANDING, days: 10, shocks: null,
    companies: [{ start: 'miner' }, { start: 'refiner', day: 2 }, { start: 'miner', day: 5 }] });
  assert.equal(sim.fleets, 3);
  assert.deepEqual(sim.drones.map(d => [d.identity, d.fleet]), [['miner', 0]]);
  assert.equal(sim.moneySupply, 100000);
  const arrived: number[] = [];
  run(sim, (wakes: Wake[], s: Sim) => {
    for (const w of wakes) {
      if (w.result && 'started' in w.result) arrived.push(Math.floor(s.time / 1440));
      s.act(w.drone.id, { type: 'wait', minutes: 600 });
    }
  });
  assert.deepEqual(sim.drones.map(d => [d.identity, d.fleet, d.modules.map(m => m.type).join('+')]),
    [['miner', 0, 'engine+mining bot+mining bot+cargo pod'], ['refiner', 1, 'engine+refinery+refinery+cargo pod'], ['miner', 2, 'engine+mining bot+mining bot+cargo pod']]);
  assert.deepEqual(arrived, [0, 2, 5]);
  assert.equal(sim.moneySupply, 300000);
  assert.ok(sim.events.some(e => e.kind === 'arrived' && /company 3 arrived/.test(e.text)));
  assert.throws(() => new Sim({ seed: 3, scenario: FIRST_LANDING, companies: [{ start: 'pirate' }] }), /starts with one of/);
});
