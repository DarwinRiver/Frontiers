import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FIRST_LANDING, Sim } from '../src/engine/index.ts';
import { runFleet, type RunReport } from '../src/fleet/host.ts';
import { nodeWorker } from '../src/fleet/node.ts';

const bootstrap = readFileSync(new URL('./programs/bootstrap.js', import.meta.url), 'utf8');

const run = async (source: string, { seed = 'fleet', days = 3, timeLimit = 2000 } = {}) => {
  const sim = new Sim({ seed, scenario: FIRST_LANDING, days });
  const report = await runFleet(sim, source, { newWorker: nodeWorker, timeLimit });
  return { sim, report };
};
const whyOf = (r: RunReport, drone: number) => r.stopped.find(s => s.drone === drone)?.why ?? '';

test('a fleet program trades its way to a new drone', async () => {
  const { sim, report } = await run(bootstrap, { seed: 'bootstrap', days: 10 });
  assert.equal(report.ended, 'time', report.why);
  assert.deepEqual(report.stopped, []);
  assert.equal(sim.stats.launched, 1);
  const child = sim.drones[6];
  assert.equal(child.identity, 'miner:2');
  assert.deepEqual(child.modules.map(m => m.type).sort(), ['engine', 'mining bot'], 'it bought and fitted its own modules');
  const surveyed = [...sim.drones[0].knowledge.keys()].find(p => p !== sim.world.arrival)!;
  assert.equal(child.knowledge.get(surveyed)?.maker, 0, 'the new miner bought the explorer\'s survey');
  assert.ok(sim.market.stats.surveysSold >= 1);
  assert.ok(sim.market.stats.trades > 10);
  assert.equal(sim.moneySupply, 600000);
  const built = sim.events.find(e => e.kind === 'launched')!;
  console.log(`  bootstrap.js: first new drone on day ${(built.time / 1440).toFixed(1)}, ${sim.market.stats.trades} trades, ` +
    `${report.rounds} rounds in ${report.ms.toFixed(0)} ms`);
});

test('a run is repeatable: same seed, same program, same game', async () => {
  const source = `async function drone(me) {
    while (true) {
      if (Math.random() < 0.5) await me.wait(1 + Math.random() * 5);
      else await me.mine(Math.random() < 0.5 ? 'ice' : 'ferrite');
    }
  }`;
  const a = await run(source), b = await run(source);
  const sig = (sim: Sim) => JSON.stringify(sim.drones.map(d => [d.id, [...d.cargo]]));
  assert.equal(sig(a.sim), sig(b.sim));
  assert.equal(a.report.rounds, b.report.rounds);
});

test('mistakes stop the drone that made them, with a reason, and the others carry on', async () => {
  const { sim, report } = await run(`
async function drone(me) {
  if (me.identity === 'explorer') { const x = null; x.foo = 1; }
  if (me.identity === 'refiner') return;
  if (me.identity === 'assembler') { me.wait(1); await me.wait(2); }
  if (me.identity === 'transporter') await new Promise(() => {});
  if (me.identity === 'manufacturer') { await me.wait(1); await others[0].wait(1); }
  others.push(me);
  while (true) await me.mine('ice');
}
const others = [];
`);
  assert.equal(report.ended, 'time');
  assert.match(whyOf(report, 0), /TypeError: Cannot set properties of null.*\(line 3\)/);
  assert.match(whyOf(report, 2), /its program ended/);
  assert.match(whyOf(report, 4), /is an await missing\? \(line 5\)/);
  assert.match(whyOf(report, 5), /waiting for something that is not an action/);
  assert.match(whyOf(report, 3), /drone 3 tried to act for drone 1: a drone can only act for itself/);
  assert.equal(report.stopped.length, 5);
  assert.ok(sim.drones[1].has('ice') > 0, 'the miner carried on');
  assert.ok(sim.events.some(e => e.kind === 'stopped' && e.drone === 0));
});

test('an endless loop stops the fleet, naming the drone', async () => {
  const { report } = await run(`async function drone(me) {
    await me.wait(2);
    if (me.identity === 'manufacturer') while (true) {}
    while (true) await me.wait(1);
  }`, { timeLimit: 300 });
  assert.equal(report.ended, 'stopped');
  assert.match(report.why!, /drone 3 took longer than 300 ms to decide what to do \(an endless loop\?\)/);
});

test('programs that do not load say why', async () => {
  assert.match((await run('const x = 1;')).report.why!, /needs a function called drone/);
  assert.match((await run('async function drone(me) { if ( }')).report.why!, /the program has an error: SyntaxError/);
  assert.match((await run('function drone(me) { }')).report.why ?? whyOf((await run('function drone(me) { }')).report, 0), /must be an async function/);
  assert.match((await run('while (true) {}', { timeLimit: 300 })).report.why!, /took longer than 300 ms to load/);
});

test('the sandbox: no network, timers or host channel; seeded random; the game clock', async () => {
  const { report } = await run(`async function drone(me) {
    if (me.id === 0) {
      me.log(typeof fetch, typeof setTimeout, typeof postMessage, typeof XMLHttpRequest, typeof importScripts);
      me.log(Math.random());
      await me.wait(2);
      me.log(Date.now() / 60000, me.time);
      console.log('via console');
    }
    while (true) await me.wait(24);
  }`);
  const lines = report.logs.filter(l => l.drone === 0).map(l => l.text);
  assert.equal(lines[0], 'undefined undefined undefined undefined undefined');
  const again = await run(`async function drone(me) { if (me.id === 0) me.log(Math.random()); while (true) await me.wait(24); }`);
  assert.equal(again.report.logs[0].text, lines[1], 'Math.random is seeded from the run\'s seed');
  const [clock, time] = lines[2].split(' ').map(Number);
  assert.equal(clock, time, 'Date.now() is the game clock');
  assert.ok(time >= 9 + 120 && time < 9 + 120 + 10, 'two hours after the first round, within a round\'s window');
  assert.equal(lines[3], 'via console');
});

test('what a drone sees: its own state, the market without names, its own orders', async () => {
  const { report } = await run(`async function drone(me) {
    if (me.identity === 'miner') {
      await me.offer('ice', 2);               // not yet holding any: not open
      await me.mine('ice');
      await me.wait(1);
      me.log(JSON.stringify({ cargo: me.cargo, orders: me.orders.map(o => [o.side, o.good, o.price, o.units]), market: me.market('ice') }));
    }
    if (me.identity === 'refiner') {
      await me.wait(2);
      me.log(JSON.stringify(me.market('ice')), me.bestOffer('ice'), me.bestOffer('metal'));
      const r = await me.buy('ice', 3, 2);
      me.log(JSON.stringify(r), me.has('ice'), me.credits);
      me.log(me.knows(world.arrival)?.deposits.map(d => d.ore).join(','), world.bodies[world.arrival].name === world.bodies[me.place].name);
    }
    while (true) await me.wait(24);
  }`);
  const miner = report.logs.filter(l => l.drone === 1).map(l => JSON.parse(l.text));
  assert.ok(miner[0].cargo.ice > 0);
  assert.deepEqual(miner[0].orders, [['sell', 'ice', 2, miner[0].cargo.ice]]);
  assert.deepEqual(miner[0].market, [], 'its own order is not in its market view');
  const refiner = report.logs.filter(l => l.drone === 2).map(l => l.text);
  assert.match(refiner[0], /^\[\{"side":"sell","good":"ice","price":2,"units":\d+\}\] 2 null$/, 'no owner, no number');
  assert.equal(refiner[1], '{"ok":true,"good":"ice","units":3,"total":6,"price":2} 3 994');
  assert.match(refiner[2], /ice/);
  assert.match(refiner[2], / true$/);
});

test('drones see the trades made where they are over the last day, but not who made them', async () => {
  const source = `async function drone(me) {
    if (me.identity === 'miner') {
      while (me.has('ice') < 10) await me.mine('ice');
      await me.offer('ice', 3);
      await me.wait(48);
      return;
    }
    if (me.identity === 'refiner') {
      await me.wait(6);
      await me.buy('ice', 4, 3);
      await me.wait(1);
      await me.buy('ice', 2, 3);
      await me.wait(1);
      const t = me.trades('ice');
      console.log(JSON.stringify({ t, r: me.recent('ice'), none: me.recent('fuel') }));
      await me.wait(30);
      console.log(JSON.stringify({ later: me.trades('ice').length }));
    }
    await me.wait(48);
  }`;
  const { sim, report } = await run(source, { days: 2 });
  const logs = report.logs.filter(l => l.drone === 2).map(l => l.text);
  const first = JSON.parse(logs.find(l => l.startsWith('{"t"'))!);
  assert.deepEqual(first.t.map((x: { units: number }) => x.units), [2, 4], 'newest first');
  assert.equal(first.t[0].price, 3);
  assert.ok(first.t[0].ago >= 60 && first.t[1].ago > first.t[0].ago);
  assert.deepEqual(Object.keys(first.t[0]).sort(), ['ago', 'good', 'price', 'units'], 'no names');
  assert.deepEqual(first.r, { units: 6, average: 3, low: 3, high: 3, last: 3 });
  assert.equal(first.none, null);
  assert.ok(logs.some(l => l === '{"later":0}'), 'trades older than a day are forgotten');
  assert.equal(sim.drones.length, 6);
});
