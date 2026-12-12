import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FIRST_LANDING, RECIPES, Sim, run, type Action, type Drone, type Scenario, type Wake } from '../src/engine/index.ts';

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

test('mining takes the deposit, and needs a mining bot and a survey', () => {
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
  assert.deepEqual(r(miner), { ok: true, ore: 'ice', amount: ice.abundance * 2 });
  assert.equal(miner.has('ice'), ice.abundance * 2);
  assert.ok(Math.abs(ice.reserve - (before - ice.abundance * 2)) < 0.1);
});

test('travel burns fuel and takes time; a new place must be surveyed before mining', () => {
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
  // The miner tried to mine on arrival: no survey
  wakes = step(sim, () => undefined);
  assert.match(String((wakes.find(w => w.drone === miner)!.result as { why: string }).why), /no survey of this place/);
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

test('build checks what it needs, funds the new drone and keeps money fixed', () => {
  const sim = new Sim({ seed: 6, scenario: FIRST_LANDING });
  const assembler = byIdentity(sim, 'assembler');
  step(sim, d => d === assembler ? { type: 'build', identity: 'miner:2', modules: ['engine', 'mining bot'] } : undefined);
  const [w] = step(sim, () => undefined).filter(x => x.drone === assembler);
  assert.deepEqual(w.result, { ok: false, why: 'it has no hull in its hold' });

  const fresh = new Sim({ seed: 6, scenario: FIRST_LANDING });
  const a = byIdentity(fresh, 'assembler');
  for (const g of ['hull', 'engine', 'mining bot', 'fuel'] as const) a.add(g, g === 'fuel' ? 20 : 1);
  const supply = fresh.moneySupply;
  let built: Drone | undefined;
  step(fresh, d => d === a ? { type: 'build', identity: 'miner:2', modules: ['engine', 'mining bot'], credits: 250.5, fuel: 20 } : undefined);
  while (!built && !fresh.over) step(fresh, (d, wk) => {
    if (wk.result.ok && wk.result.started && d.identity === 'miner:2') built = d;
    return undefined;
  });
  assert.ok(built, 'a new drone woke');
  assert.equal(built!.identity, 'miner:2');
  assert.deepEqual(built!.modules.map(m => m.type), ['engine', 'mining bot']);
  assert.equal(built!.fuel, 20);
  assert.equal(built!.cents, 25050);
  assert.equal(a.cents, 100000 - 25050);
  assert.equal(fresh.moneySupply, supply, 'no credits made or lost');
  assert.equal(a.has('hull'), 0);
  assert.ok(built!.knowledge.has(fresh.world.arrival));
});

test('one drone with every module can take ore all the way to a new drone', () => {
  // A test fleet: one factory drone, so the chain can be checked before trading exists (#4)
  const factory: Scenario = { name: 'factory', days: 60,
    fleet: [{ identity: 'factory', modules: ['mining bot', 'refinery', 'fabricator', 'assembler'], fuel: 0, credits: 100 }] };
  const sim = new Sim({ seed: 7, scenario: factory });
  const d = sim.drones[0];
  const want = { hull: 1, engine: 1, 'mining bot': 1 } as const;
  const plan = (x: Drone): Action | undefined => {
    if (x !== d) return undefined;
    if (d.has('hull') && d.has('engine') && d.has('mining bot')) return { type: 'build', identity: 'miner', modules: ['engine', 'mining bot'] };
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
  assert.ok(child, 'a new drone was built');
  assert.equal(child!.identity, 'miner');
  const days = sim.time / 1440;
  assert.ok(days < 10, `took ${days.toFixed(1)} days`);
  console.log(`  ore to a new drone, one drone doing everything: ${days.toFixed(1)} game days`);
  assert.equal(sim.stats.built, 1);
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

test('modules wear with use and age, and work as well as their condition', () => {
  const sim = new Sim({ seed: 3, scenario: FIRST_LANDING });
  const miner = byIdentity(sim, 'miner');
  const act = solo(sim, miner);
  const bots = () => miner.modules.filter(m => m.type === 'mining bot').map(m => m.condition);
  const abundance = sim.world.bodies[sim.world.arrival].deposits.find(d => d.ore === 'ferrite')!.abundance;
  assert.ok(act({ type: 'mine', ore: 'ferrite' }).ok);
  const aged = miner.agedAt / 1440 / 60;          // 60 days' life doing nothing
  for (const c of bots()) assert.ok(Math.abs(c - (1 - 1 / 400 - aged)) < 1e-5, `an hour of mining: 1/400 off each bot, and its age (${c})`);
  assert.equal(miner.modules.find(m => m.type === 'cargo pod')!.condition, 1, 'pods don\'t wear');
  assert.ok(Math.abs(miner.modules.find(m => m.type === 'engine')!.condition - (1 - aged)) < 1e-5, 'an idle engine only ages');
  // Half worn: half as much a run
  for (const m of miner.modules) if (m.type === 'mining bot') m.condition = 0.5;
  miner.hull = 1;
  const r = act({ type: 'mine', ore: 'ferrite' }) as unknown as { amount: number };
  assert.equal(r.amount, Math.round(abundance * 2 * (0.5 - 1 / 400)));
  // Worn out: no more
  for (const m of miner.modules) if (m.type === 'mining bot') m.condition = 0;
  assert.deepEqual(act({ type: 'mine', ore: 'ferrite' }), { ok: false, why: 'its mining bots are worn out' });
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

test('hulls age: a drone slows down, and at 0 it can trade but not work', () => {
  const sim = new Sim({ seed: 3, scenario: FIRST_LANDING });
  const r = byIdentity(sim, 'refiner');
  const act = solo(sim, r);
  r.add('ice', 20);
  const fresh = act({ type: 'make', recipe: 'water', batches: 2 });
  assert.ok(fresh.ok);
  const t0 = sim.time;
  r.hull = 0.5;
  for (const m of r.modules) m.condition = 1;
  r.add('ice', 20);
  act({ type: 'make', recipe: 'water', batches: 2 });
  assert.ok(sim.time - t0 > 55, 'half a hull: twice as long (30 minutes for two refineries, now about 60)');
  act({ type: 'wait', minutes: 61 * 1440 });
  assert.equal(r.hull, 0);
  assert.ok(sim.events.some(e => /hull is worn out/.test(e.text)));
  r.add('ice', 10);
  assert.deepEqual(act({ type: 'make', recipe: 'water' }), { ok: false, why: 'its hull is worn out' });
  assert.ok(act({ type: 'offer', good: 'water', price: 1 }).ok, 'it can still trade');
});

test('an assembler makes modules, and wears as it works', () => {
  const sim = new Sim({ seed: 3, scenario: FIRST_LANDING });
  const a = byIdentity(sim, 'assembler');
  const act = solo(sim, a);
  a.add('plate', 4); a.add('circuit', 1);
  assert.ok(act({ type: 'make', recipe: 'mining bot' }).ok);
  assert.equal(a.has('mining bot'), 1);
  assert.ok(a.modules.find(m => m.type === 'assembler')!.condition < 1 - 4 / 400);
});

test('modules age even when idle, and wear out in 60 days', () => {
  const sim = new Sim({ seed: 3, scenario: FIRST_LANDING });
  const t = byIdentity(sim, 'transporter');
  const act = solo(sim, t);
  act({ type: 'wait', minutes: 30 * 1440 });
  const engine = t.modules.find(m => m.type === 'engine')!;
  assert.ok(Math.abs(engine.condition - (1 - t.agedAt / 1440 / 60)) < 1e-5);
  assert.ok(t.modules.filter(m => m.type === 'cargo pod').every(m => m.condition === 1), 'cargo pods don\'t age');
  act({ type: 'wait', minutes: 31 * 1440 });
  assert.equal(engine.condition, 0);
  assert.ok(sim.events.some(e => e.kind === 'broke' && /engine is worn out/.test(e.text)));
});
