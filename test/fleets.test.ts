// Several fleets in one game (#22): each run by its own program, in its own
// worker, trading anonymously in the same market.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FIRST_LANDING, Sim } from '../src/engine/index.ts';
import { runFleets } from '../src/fleet/host.ts';
import { nodeWorker } from '../src/fleet/node.ts';

// Older test programs define one drone(me) for every drone: each kind of drone's function calls it
const ROLES = ['explorer', 'miner', 'refiner', 'manufacturer', 'assembler', 'transporter'];
const asRoles = (src: string) => /async function drone\b/.test(src) ? src + ROLES.map(r => `\nasync function ${r}(me) { return drone(me); }`).join('') : src;

const starter = readFileSync(new URL('../samples/starter.js', import.meta.url), 'utf8');

function game(fleets: number, days: number, seed = '1') {
  return new Sim({ seed, scenario: FIRST_LANDING, days, fleets });
}

test('each fleet arrives with the starting drones and credits, and launches drones into its own fleet', async () => {
  const sim = game(2, 20);
  assert.equal(sim.drones.length, 12);
  assert.deepEqual(sim.drones.map(d => d.fleet), [0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1]);
  assert.equal(sim.moneySupply, 2 * 6000 * 100);
  const report = await runFleets(sim, [starter, starter], { newWorker: nodeWorker, timeLimit: 10000 });
  assert.equal(report.ended, 'time');
  assert.deepEqual(report.stopped, []);
  assert.equal(sim.moneySupply, 2 * 6000 * 100, 'money is still fixed');
  for (const f of [0, 1]) assert.ok(sim.drones.filter(d => d.fleet === f).length > 6, `fleet ${f} launched drones`);
  const m = sim.market.stats;
  assert.ok(m.between > 0, 'the fleets traded with each other');
  assert.equal(m.byFleet[0] + m.byFleet[1], 2 * m.volume, 'every trade counts for both sides');
  assert.ok(Object.keys(sim.stats.madeBy).length === 2);
});

test('a fleet is sent only its own drones, and sees no sign of whose drones it trades with', async () => {
  const mine = asRoles(`async function drone(me) {
    console.log('mine ' + me.id);
    if (me.identity === 'miner') { while (me.has('ice') < 20) await me.mine('ice'); await me.offer('ice', 2); }
    while (true) await me.wait(24);
  }`);
  const other = asRoles(`async function drone(me) {
    if (me.identity === 'refiner') {
      while (!me.bestOffer('ice')) await me.wait(1);
      console.log('seen ' + JSON.stringify(me.market('ice')) + ' ' + JSON.stringify(me.prices('ice')));
      const r = await me.buy('ice', 5, 2);
      console.log('bought ' + JSON.stringify(r));
    }
    while (true) await me.wait(24);
  }`);
  const sim = game(2, 3);
  const report = await runFleets(sim, [mine, other], { newWorker: nodeWorker });
  assert.deepEqual(report.stopped, []);
  const ids = report.logs.filter(l => l.text.startsWith('mine ')).map(l => +l.text.slice(5)).sort((a, b) => a - b);
  assert.deepEqual(ids, [0, 1, 2, 3, 4, 5], 'fleet 1 ran only its own six');
  const seen = report.logs.find(l => l.text.startsWith('seen '))!;
  assert.equal(seen.drone, 8);
  assert.doesNotMatch(seen.text, /fleet|drone|owner/, 'no names or fleets in what it sees');
  assert.match(report.logs.find(l => l.text.startsWith('bought '))!.text, /"ok":true/);
  assert.equal(sim.market.stats.between, 5 * 200);
});

test('an endless loop stops only its own fleet; the others play on', async () => {
  const loops = asRoles(`async function drone(me) { if (me.identity === 'miner' && me.time > 600) while (true) {} await me.wait(1); return drone(me); }`);
  const sim = game(3, 5);
  const report = await runFleets(sim, [starter, loops, starter], { newWorker: nodeWorker, timeLimit: 1000 });
  assert.equal(report.ended, 'time');
  assert.equal(report.fleets[0].why, undefined);
  assert.match(report.fleets[1].why ?? '', /drone 7 took longer than 1000 ms/);
  assert.equal(report.fleets[2].why, undefined);
  assert.ok(sim.events.some(e => e.text.startsWith('company 2 stopped: ')));
  assert.ok(sim.time >= sim.end - 60, 'the run went on to the end');
});

test('the same programs and seed give the same game, whichever fleet answers first', async () => {
  const play = async () => {
    const sim = game(2, 15, '7');
    await runFleets(sim, [starter, starter], { newWorker: nodeWorker, timeLimit: 10000 });
    return JSON.stringify([sim.drones.map(d => [d.fleet, d.cents, d.place, d.hull]), sim.market.stats]);
  };
  assert.equal(await play(), await play());
});

test('a game has 1 to 20 fleets, and a program for each', async () => {
  assert.throws(() => game(21, 1), /1 to 20 fleets/);
  assert.throws(() => game(0, 1), /1 to 20 fleets/);
  await assert.rejects(runFleets(game(2, 1), [starter], { newWorker: nodeWorker }), /2 fleets but 1 programs/);
});

test('the scorecard gives each fleet or company its own line', async () => {
  const { RunStats } = await import('../src/run/stats.ts');
  const { Scorer } = await import('../src/run/score.ts');
  const idle = asRoles(`async function drone(me) { while (true) await me.wait(24); }`);
  const sim = game(2, 20);
  const stats = new RunStats(sim), scorer = new Scorer(sim, stats);
  await runFleets(sim, [starter, idle], { newWorker: nodeWorker, timeLimit: 10000, onRound: () => { stats.update(); scorer.update(); } });
  stats.update(); scorer.update();
  const card = scorer.card();
  assert.equal(card.fleets!.length, 2);
  const [busy, lazy] = card.fleets!;
  assert.deepEqual([busy.place, lazy.place], [1, 2], 'the fleet that played wins');
  assert.equal(lazy.records.find(r => r.id === 'population')!.value, 6);
  assert.equal(lazy.records.find(r => r.id === 'trade')!.value, 0);
  assert.equal(busy.points, busy.records.reduce((a, r) => a + r.points, 0));
  const last = stats.rows[stats.rows.length - 1].fleets!;
  assert.ok(Math.abs(last[0].money + last[1].money - 12000) < 1e-6, 'all the money, by fleet');
  assert.equal(lazy.started, 6, 'a whole starting fleet doubles from six');
  // A deck (#62): even one company has its line; it doubles from the one drone it started with, and says when it arrives
  const deck = new Sim({ seed: '1', scenario: FIRST_LANDING, days: 10, companies: [{ start: 'miner' }, { start: 'refiner', day: 3 }] });
  const lines = new Scorer(deck, new RunStats(deck)).card().fleets!;
  assert.deepEqual(lines.map(l => [l.started, l.arrived]), [[1, 0], [1, 3]]);
  assert.equal(lines[0].records.find(r => r.id === 'population')!.points, 100, 'one working drone is one doubling of one');
  const solo = game(1, 1);
  assert.equal(new Scorer(solo, new RunStats(solo)).card().fleets!.length, 1);
});

test('findings name a company that never trades (#62)', async () => {
  const { RunStats } = await import('../src/run/stats.ts');
  const { History } = await import('../src/run/history.ts');
  const { findings } = await import('../src/run/findings.ts');
  const idle = 'async function miner(me) { while (true) await me.wait(24); }';
  const sim = new Sim({ seed: '1', scenario: FIRST_LANDING, days: 12, shocks: null,
    companies: [{ start: 'miner' }, { start: 'refiner' }, { start: 'manufacturer' }, { start: 'assembler' }, { start: 'miner', day: 2 }] });
  const stats = new RunStats(sim), history = new History(sim);
  await runFleets(sim, [starter, starter, starter, starter, idle], { newWorker: nodeWorker, timeLimit: 10000, onRound: () => { stats.update(); history.update(); } });
  stats.update(); history.update();
  const found = new Map(findings(sim, history, stats.rows, ['A', 'B', 'C', 'D', 'Idler']).map(f => [f.id, f]));
  const silent = found.get('company-silent');
  assert.ok(silent, [...found.keys()].join(', '));
  assert.equal(silent.title, 'Idler never traded');
  assert.equal(silent.day, 2, 'from the day it arrived');
  assert.deepEqual(silent.links, [{ kind: 'company', fleet: 4 }]);
});
