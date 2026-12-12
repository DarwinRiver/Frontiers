import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FIRST_LANDING, Sim, distance, type Action, type Drone, type Good, type Result } from '../src/engine/index.ts';

const START = 600000;   // six drones with 1,000 credits, in hundredths

/** A new run whose six drones are all awake (each is woken every turn) */
function landing(seed: string | number = 'market') {
  const sim = new Sim({ seed, scenario: FIRST_LANDING, days: 30 });
  sim.nextRound();
  const who = (identity: string) => sim.drones.find(d => d.identity === identity)!;
  /** One turn: the given drones act, the others wait a minute; returns each one's result */
  const turn = (actions: [Drone, Action][]): Map<Drone, Result> => {
    const given = new Map(actions);
    for (const d of sim.drones) sim.act(d.id, given.get(d) ?? { type: 'wait', minutes: 1 });
    const results = new Map<Drone, Result>();
    for (const w of sim.nextRound()) results.set(w.drone, w.result);
    return results;
  };
  const one = (d: Drone, a: Action) => turn([[d, a]]).get(d)!;
  return { sim, who, turn, one };
}

const orderOf = (r: Result) => (r as unknown as { order: number }).order;
const why = (r: Result) => (r as { why?: string }).why;

test('a drone buys from a sell order, and the credits move', () => {
  const { sim, who, one } = landing();
  const miner = who('miner'), refiner = who('refiner');
  miner.add('ice', 30);
  const order = orderOf(one(miner, { type: 'offer', good: 'ice', price: 1.5, keep: 10 }));
  const view = sim.market.ordersAt(sim.world.arrival, miner.id).find(o => o.id === order)!;
  assert.deepEqual([view.side, view.good, view.price, view.units], ['sell', 'ice', 1.5, 20], 'keeps 10 back');
  assert.deepEqual(one(refiner, { type: 'buy', good: 'ice', n: 50 }), { ok: true, good: 'ice', units: 20, total: 30, price: 1.5 });
  assert.equal(refiner.has('ice'), 20);
  assert.equal(miner.has('ice'), 10);
  assert.equal(refiner.cents, 100000 - 3000);
  assert.equal(miner.cents, 100000 + 3000);
  assert.match(why(one(refiner, { type: 'buy', good: 'ice' })) ?? '', /nobody here is selling ice/);
  assert.match(why(one(miner, { type: 'buy', good: 'ice' })) ?? '', /nobody here is selling ice/, 'its own order is not counted');
  assert.equal(sim.moneySupply, START);
  // Up to what it can pay for (credits set by hand from here)
  miner.add('ice', 30);
  refiner.cents = 451;
  assert.deepEqual(one(refiner, { type: 'buy', good: 'ice' }), { ok: true, good: 'ice', units: 3, total: 4.5, price: 1.5 });
  refiner.cents = 0;
  assert.match(why(one(refiner, { type: 'buy', good: 'ice' })) ?? '', /only 0.00 credits/);
});

test('a drone sells into a buy order, up to what the buyer wants and can pay', () => {
  const { sim, who, one } = landing();
  const refiner = who('refiner'), transporter = who('transporter');
  refiner.add('fuel', 40);
  const order = orderOf(one(transporter, { type: 'bid', good: 'fuel', price: 3, want: 25 }));
  transporter.add('fuel', 5);            // it holds 5, so it wants 20 more
  assert.deepEqual(one(refiner, { type: 'sell', good: 'fuel' }), { ok: true, good: 'fuel', units: 20, total: 60, price: 3 });
  assert.equal(transporter.has('fuel'), 25);
  assert.match(why(one(refiner, { type: 'sell', good: 'fuel' })) ?? '', /nobody here is buying fuel/);
  // Up to what the seller has
  one(transporter, { type: 'bid', good: 'fuel', price: 3, want: 60 });
  refiner.take('fuel', 15);
  assert.deepEqual(one(refiner, { type: 'sell', good: 'fuel', n: 30 }), { ok: true, good: 'fuel', units: 5, total: 15, price: 3 });
  assert.match(why(one(refiner, { type: 'sell', good: 'fuel' })) ?? '', /it has no fuel/);
  // A buyer's order offers only what it can pay for
  transporter.cents = 450;
  one(transporter, { type: 'bid', good: 'fuel', price: 3, want: 100 });
  assert.equal(sim.market.ordersAt(sim.world.arrival, transporter.id).find(o => o.id === order)!.units, 1);
});

test('orders move with their drone', () => {
  const { sim, who, one } = landing();
  const transporter = who('transporter'), miner = who('miner');
  transporter.add('fuel', 10);
  const order = orderOf(one(transporter, { type: 'offer', good: 'fuel', price: 4 }));
  const near = sim.world.bodies.filter(b => b.id !== sim.world.arrival)
    .sort((a, b) => distance(sim.world, sim.world.arrival, a.id) - distance(sim.world, sim.world.arrival, b.id))[0];
  sim.act(transporter.id, { type: 'travel', to: near.id });
  for (const d of sim.drones) if (d !== transporter) sim.act(d.id, { type: 'wait', minutes: 100000 });
  assert.equal(sim.market.ordersAt(sim.world.arrival).length, 0, 'gone from where it left');
  let woke: Drone[] = [];
  while (!woke.includes(transporter)) woke = sim.nextRound().map(w => w.drone);
  assert.equal(transporter.place, near.id);
  assert.ok(sim.market.ordersAt(near.id, transporter.id).some(o => o.id === order), 'open where it arrived');
  assert.equal(miner.place, sim.world.arrival);
});

test('only the drone that made a survey may sell it; a buyer gets a copy it can use', () => {
  const { sim, who, one } = landing('surveys');
  const explorer = who('explorer'), miner = who('miner');
  // The arrival survey was made by nobody: no one may sell it
  assert.match(why(one(explorer, { type: 'offer', good: 'survey', place: sim.world.arrival, price: 5 })) ?? '', /only the drone that made/);
  // The explorer surveys another body and comes back (both travel there and back)
  const near = sim.world.bodies.filter(b => b.id !== sim.world.arrival && b.deposits.length > 0)
    .sort((a, b) => distance(sim.world, sim.world.arrival, a.id) - distance(sim.world, sim.world.arrival, b.id))[0];
  const plan: Action[] = [{ type: 'travel', to: near.id }, { type: 'survey' }, { type: 'travel', to: sim.world.arrival },
    { type: 'offer', good: 'survey', place: near.id, price: 25 }];
  for (const d of sim.drones) sim.act(d.id, d === explorer ? plan.shift()! : { type: 'wait', minutes: 1 });
  let order = 0;
  while (!order) for (const w of sim.nextRound()) {
    if (w.drone === explorer && w.result.ok && w.result.order) order = w.result.order as number;
    sim.act(w.drone.id, w.drone === explorer && plan.length ? plan.shift()! : { type: 'wait', minutes: 1 });
  }
  sim.nextRound();
  const results = new Map<Drone, Result>();
  for (const d of sim.drones) sim.act(d.id, d === miner ? { type: 'buy survey', place: near.id } : { type: 'wait', minutes: 1 });
  for (const w of sim.nextRound()) results.set(w.drone, w.result);
  assert.deepEqual(results.get(miner), { ok: true, survey: near.id, time: explorer.knowledge.get(near.id)!.time, price: 25 });
  assert.equal(miner.knowledge.get(near.id)!.maker, explorer.id, 'the copy names its maker');
  assert.equal(explorer.knowledge.get(near.id)!.maker, explorer.id, 'the seller keeps its own');
  assert.equal(sim.market.stats.surveysSold, 1);
  // The buyer can't resell it, or buy it again
  for (const d of sim.drones) sim.act(d.id, d === miner ? { type: 'offer', good: 'survey', place: near.id, price: 30 } : { type: 'wait', minutes: 1 });
  for (const w of sim.nextRound()) results.set(w.drone, w.result);
  assert.match(why(results.get(miner)!) ?? '', /only the drone that made a survey may sell it/);
  for (const d of sim.drones) sim.act(d.id, d === miner ? { type: 'buy survey', place: near.id } : { type: 'wait', minutes: 1 });
  for (const w of sim.nextRound()) results.set(w.drone, w.result);
  assert.match(why(results.get(miner)!) ?? '', /already knows/);
  assert.equal(sim.moneySupply, START);
});

test('a contract kept: paid on each delivery, the deposit returned', () => {
  const { sim, who, one } = landing();
  const refiner = who('refiner'), miner = who('miner');
  miner.add('ferrite', 40);
  const id = (one(refiner, { type: 'contract', good: 'ferrite', units: 30, price: 2, days: 2, deposit: 10 }) as unknown as { contract: number }).contract;
  assert.equal(refiner.cents, 100000 - 6000, 'the price of all of it is held');
  assert.equal(sim.moneySupply, START);
  assert.deepEqual(sim.market.contractsAt(sim.world.arrival, refiner.id).map(c => [c.id, c.units, c.price, c.deposit]), [[id, 30, 2, 10]]);
  assert.deepEqual(sim.market.contractsAt(sim.world.arrival, miner.id).map(c => [c.id, c.mine, c.units]), [[undefined, false, 30]], 'others see no number or buyer');
  assert.ok(one(miner, { type: 'take', good: 'ferrite' }).ok);
  assert.equal(miner.cents, 100000 - 1000);
  assert.deepEqual(one(miner, { type: 'deliver', contract: id, n: 20 }), { ok: true, contract: id, delivered: 20, left: 10 });
  assert.equal(miner.cents, 100000 - 1000 + 4000, 'paid for the 20 at once');
  assert.ok(one(miner, { type: 'deliver', contract: id }).ok);
  const k = sim.market.contracts.get(id)!;
  assert.equal(k.outcome, 'kept');
  assert.equal(miner.cents, 100000 + 6000);
  assert.equal(refiner.cents, 100000 - 6000);
  assert.equal(refiner.has('ferrite'), 30);
  assert.deepEqual(sim.market.record(miner.id), { kept: 1, broken: 0 });
  assert.equal(sim.moneySupply, START);
});

test('a contract broken: the buyer gets back what was not delivered, and that share of the deposit', () => {
  const { sim, who, one } = landing();
  const refiner = who('refiner'), miner = who('miner');
  miner.add('ferrite', 4);
  const id = (one(refiner, { type: 'contract', good: 'ferrite', units: 10, price: 2, days: 0.05, deposit: 10 }) as unknown as { contract: number }).contract;
  one(miner, { type: 'take', good: 'ferrite' });
  one(miner, { type: 'deliver', contract: id });
  // Run past the due date (72 game minutes after posting)
  for (const d of sim.drones) sim.act(d.id, { type: 'wait', minutes: 120 });
  sim.nextRound();
  const k = sim.market.contracts.get(id)!;
  assert.equal(k.outcome, 'broken');
  assert.equal(k.delivered, 4);
  // The refiner paid 8 for 4, and got 60% of the 10 deposit; the miner got 8 and 4 of its deposit back
  assert.equal(refiner.cents, 100000 - 800 + 600);
  assert.equal(miner.cents, 100000 + 800 - 600);
  assert.equal(sim.moneySupply, START);
});

test('contracts nobody takes expire, and their buyer may cancel them', () => {
  const { sim, who, one } = landing();
  const refiner = who('refiner');
  const a = (one(refiner, { type: 'contract', good: 'ice', units: 5, price: 1, days: 0.01 }) as unknown as { contract: number }).contract;
  const b = (one(refiner, { type: 'contract', good: 'ice', units: 5, price: 1, days: 5 }) as unknown as { contract: number }).contract;
  assert.ok(one(refiner, { type: 'cancel contract', contract: b }).ok);
  for (const d of sim.drones) sim.act(d.id, { type: 'wait', minutes: 60 });
  sim.nextRound();
  assert.equal(sim.market.contracts.get(a)!.outcome, 'expired');
  assert.equal(sim.market.contracts.get(b)!.outcome, 'cancelled');
  assert.equal(refiner.cents, 100000);
});

test('space for what a drone is making is kept from buy orders', () => {
  const { sim, who, one } = landing();
  const refiner = who('refiner'), miner = who('miner');
  refiner.add('ice', 100);
  refiner.add('metal', 100);                               // hold 200 (one pod): full
  const order = orderOf(one(refiner, { type: 'bid', good: 'ferrite', price: 1, want: 100 }));
  refiner.take('metal', 100);                              // room for 100 ferrite now
  assert.equal(sim.market.ordersAt(sim.world.arrival, refiner.id).find(o => o.id === order)!.units, 100);
  // Making 100 water uses the 100 ice and sets 100 aside for the water
  for (const d of sim.drones) sim.act(d.id, d === refiner ? { type: 'make', recipe: 'water', batches: 10 } : { type: 'wait', minutes: 1 });
  const awake = sim.nextRound().map(w => w.drone);
  assert.ok(!awake.includes(refiner), 'still making water');
  assert.equal(refiner.holdFree, 100);
  refiner.add('metal', 100);                               // and 100 metal arrives meanwhile
  assert.equal(refiner.holdFree, 0);
  assert.equal(sim.market.ordersAt(sim.world.arrival, refiner.id).find(o => o.id === order), undefined, 'no room: the bid is not open');
  miner.add('ferrite', 50);
  for (const d of awake) sim.act(d.id, d === miner ? { type: 'sell', good: 'ferrite' } : { type: 'wait', minutes: 1 });
  const r = sim.nextRound().find(w => w.drone === miner)!.result;
  assert.match(why(r) ?? '', /nobody here is buying ferrite/);
});

test('a buy is filled from the cheapest sell orders, earliest first at the same price, within a limit', () => {
  const { sim, who, turn, one } = landing();
  const miner = who('miner'), refiner = who('refiner'), transporter = who('transporter'), manufacturer = who('manufacturer');
  miner.add('ice', 10); refiner.add('ice', 10); transporter.add('ice', 10);
  one(miner, { type: 'offer', good: 'ice', price: 2 });
  one(refiner, { type: 'offer', good: 'ice', price: 1 });
  one(transporter, { type: 'offer', good: 'ice', price: 2 });
  // Others see the book without names: three offers, cheapest first
  const book = sim.market.ordersAt(sim.world.arrival, manufacturer.id);
  assert.deepEqual(book.map(o => [o.price, o.units, o.mine]), [[1, 10, false], [2, 10, false], [2, 10, false]]);
  assert.ok(book.every(o => !('id' in o) && !('drone' in o)), 'no order numbers or owners');
  assert.match(why(one(manufacturer, { type: 'buy', good: 'ice', max: 0.5 })) ?? '', /lowest price is 1.00/);
  // 15 at 1.5 at most: the 10 at 1 only
  assert.deepEqual(one(manufacturer, { type: 'buy', good: 'ice', n: 15, max: 1.5 }), { ok: true, good: 'ice', units: 10, total: 10, price: 1 });
  // Then the miner's, posted before the transporter's
  assert.deepEqual(one(manufacturer, { type: 'buy', good: 'ice', n: 15 }), { ok: true, good: 'ice', units: 15, total: 30, price: 2 });
  assert.deepEqual([miner.has('ice'), transporter.has('ice'), refiner.has('ice')], [0, 5, 0]);
  // Sales go to the dearest bid; a minimum price is kept
  one(miner, { type: 'bid', good: 'ice', price: 3, want: 2 });
  one(refiner, { type: 'bid', good: 'ice', price: 4, want: 2 });
  assert.match(why(one(manufacturer, { type: 'sell', good: 'ice', min: 5 })) ?? '', /highest bid is 4.00/);
  const r = turn([[manufacturer, { type: 'sell', good: 'ice', n: 3 }]]).get(manufacturer)!;
  assert.deepEqual(r, { ok: true, good: 'ice', units: 3, total: 11, price: 3.67 });
  assert.deepEqual([refiner.has('ice'), miner.has('ice')], [2, 1]);
  assert.equal(sim.moneySupply, START);
});

test('a drone takes the best-paying contract for a good, without knowing whose', () => {
  const { who, one } = landing();
  const refiner = who('refiner'), manufacturer = who('manufacturer'), miner = who('miner');
  one(refiner, { type: 'contract', good: 'ferrite', units: 10, price: 2, days: 2 });
  const best = (one(manufacturer, { type: 'contract', good: 'ferrite', units: 5, price: 3, days: 2, deposit: 1000 }) as unknown as { contract: number }).contract;
  assert.match(why(one(miner, { type: 'take', good: 'ferrite', min: 4 })) ?? '', /best pays 3.00/);
  miner.cents = 500;            // too little for the best one's deposit: it gets the other
  const r = one(miner, { type: 'take', good: 'ferrite' }) as unknown as { contract: number; price: number };
  assert.notEqual(r.contract, best);
  assert.equal(r.price, 2);
  assert.match(why(one(miner, { type: 'take', good: 'ice' })) ?? '', /no open contract for ice/);
});

/** Drone scripts as generators: each yields an action and gets back its result */
type Script = Generator<Action, void, Result>;

function play(sim: Sim, script: (d: Drone) => Script, until: () => boolean): void {
  const running = new Map<number, Script>();
  while (!until() && !sim.over) {
    const wakes = sim.nextRound();
    if (wakes.length === 0) break;
    for (const { drone: d, result } of wakes) {
      let g = running.get(d.id), next;
      if (!g) { g = script(d); running.set(d.id, g); next = g.next(); }
      else next = g.next(result);
      sim.act(d.id, next.done ? { type: 'wait', minutes: 1e6 } : next.value);
    }
  }
}

test('the six starting drones trade their way to a new drone', () => {
  const sim = new Sim({ seed: 'bootstrap', scenario: FIRST_LANDING, days: 30 });
  const m = sim.market;
  const here = (d: Drone) => m.ordersAt(d.place!, d.id).filter(o => !o.mine);
  const selling = (d: Drone, good: Good) => here(d).some(o => o.side === 'sell' && o.good === good);
  const wait = (minutes = 30): Action => ({ type: 'wait', minutes });
  const need = { 'hull kit': { plate: 10, circuit: 2 }, engine: { plate: 4, circuit: 2 }, 'mining bot': { plate: 4, circuit: 1 } };

  function* miner(d: Drone): Script {
    yield { type: 'offer', good: 'ferrite', price: 1 };
    yield { type: 'offer', good: 'ice', price: 1 };
    for (;;) yield d.has('ice') < 20 ? { type: 'mine', ore: 'ice' } : d.has('ferrite') < 80 ? { type: 'mine', ore: 'ferrite' } : wait();
  }
  function* refiner(d: Drone): Script {
    yield { type: 'offer', good: 'metal', price: 3 };
    yield { type: 'offer', good: 'fuel', price: 3 };
    for (;;) {
      const ferrite = selling(d, 'ferrite'), ice = selling(d, 'ice');
      const bid = here(d).some(o => o.side === 'buy' && o.good === 'fuel');
      // Fuel first (a colony's first need), then metal
      if (d.has('fuel') >= 10 && bid) yield { type: 'sell', good: 'fuel' };
      else if (d.has('water') >= 10) yield { type: 'make', recipe: 'fuel' };
      else if (d.has('ice') >= 10) yield { type: 'make', recipe: 'water' };
      else if (ice && d.has('fuel') < 10) yield { type: 'buy', good: 'ice', n: 10 };
      else if (d.has('ferrite') >= 20) yield { type: 'make', recipe: 'metal', batches: Math.floor(d.has('ferrite') / 20) };
      else if (ferrite && d.has('metal') < 30) yield { type: 'buy', good: 'ferrite', n: 40 };
      else yield wait();
    }
  }
  function* manufacturer(d: Drone): Script {
    yield { type: 'offer', good: 'plate', price: 7 };
    yield { type: 'offer', good: 'circuit', price: 10 };
    for (;;) {
      const metal = selling(d, 'metal');
      if (d.has('circuit') < 6 && d.has('metal') >= 3) yield { type: 'make', recipe: 'circuit' };
      else if (d.has('plate') < 20 && d.has('metal') >= 2) yield { type: 'make', recipe: 'plate', batches: Math.floor(d.has('metal') / 2) };
      else if (metal && (d.has('plate') < 20 || d.has('circuit') < 6)) yield { type: 'buy', good: 'metal', n: 20 };
      else yield wait();
    }
  }
  function* assembler(d: Drone): Script {
    for (;;) {
      if (d.has('hull kit') && d.has('engine') && d.has('mining bot')) {
        // It sells the new drone its modules: the new drone buys its own
        yield { type: 'offer', good: 'engine', price: 30 };
        yield { type: 'offer', good: 'mining bot', price: 30 };
        yield { type: 'launch', identity: 'miner', credits: 200 };
        for (;;) yield wait(600);
      }
      const todo = (Object.keys(need) as (keyof typeof need)[]).filter(g => !d.has(g));
      const ready = todo.find(g => d.has('plate') >= need[g].plate && d.has('circuit') >= need[g].circuit);
      if (ready) { yield { type: 'make', recipe: ready }; continue; }
      const plates = todo.reduce((s, g) => s + need[g].plate, 0) - d.has('plate');
      const circuits = todo.reduce((s, g) => s + need[g].circuit, 0) - d.has('circuit');
      const p = selling(d, 'plate'), c = selling(d, 'circuit');
      if (circuits > 0 && c) yield { type: 'buy', good: 'circuit', n: circuits };
      else if (plates > 0 && p) yield { type: 'buy', good: 'plate', n: plates };
      else yield wait();
    }
  }
  function* transporter(): Script {
    yield { type: 'bid', good: 'fuel', price: 3, want: 20 };
    for (;;) yield wait(600);
  }
  function* explorer(d: Drone): Script {
    const near = sim.world.bodies.filter(b => b.id !== sim.world.arrival)
      .sort((a, b) => distance(sim.world, d.place!, a.id) - distance(sim.world, d.place!, b.id))[0];
    yield { type: 'travel', to: near.id };
    yield { type: 'survey' };
    yield { type: 'travel', to: sim.world.arrival };
    yield { type: 'offer', good: 'survey', place: near.id, price: 20 };
    for (;;) yield wait(600);
  }
  function* newMiner(d: Drone): Script {
    for (const m of ['engine', 'mining bot'] as const) {
      yield { type: 'buy', good: m, n: 1 };
      yield { type: 'install', module: m };
    }
    for (;;) {
      const survey = here(d).find(o => o.good === 'survey' && !d.knowledge.has(o.place!));
      if (survey) yield { type: 'buy survey', place: survey.place! };
      else yield wait(60);
    }
  }
  const scripts: Record<string, (d: Drone) => Script> = { miner, refiner, manufacturer, assembler, transporter, explorer };
  let builtAt = 0;
  play(sim, d => (d.id < 6 ? scripts[d.identity] : newMiner)(d), () => {
    if (!builtAt && sim.stats.launched > 0) builtAt = sim.time;
    return builtAt > 0 && sim.market.stats.surveysSold > 0;
  });
  assert.ok(builtAt, 'a new drone was launched');
  const days = builtAt / 1440;
  console.log(`  six drones trading: first new drone in ${days.toFixed(1)} game days, ${m.stats.trades} trades, ` +
    `${(m.stats.volume / 100).toFixed(2)} credits traded`);
  assert.ok(days < 20, `took ${days.toFixed(1)} days`);
  const child = sim.drones[6];
  assert.equal(child.identity, 'miner');
  assert.deepEqual(child.modules.map(m => m.type), ['engine', 'mining bot'], 'it bought and fitted its own modules');
  assert.equal(child.cents, 20000 - 3000 - 3000 - 2000, 'its launcher gave it 200 credits; it paid 30 for each module and 20 for the survey');
  assert.ok(m.stats.trades > 10);
  assert.equal(m.stats.surveysSold, 1, 'the new miner bought the explorer\'s survey');
  assert.ok(sim.drones.find(d => d.identity === 'transporter')!.has('fuel') > 0, 'the refiner sold fuel into the transporter\'s bid');
  assert.equal(sim.moneySupply, START, 'no credits made or lost');
});
