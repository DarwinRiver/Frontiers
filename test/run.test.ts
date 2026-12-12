import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FIRST_LANDING, Sim } from '../src/engine/index.ts';
import { runFleet } from '../src/fleet/host.ts';
import { nodeWorker } from '../src/fleet/node.ts';
import { LiveView } from '../src/run/live.ts';
import { Scorer } from '../src/run/score.ts';
import { RunStats } from '../src/run/stats.ts';

test('the run screen\'s daily rows add up to the engine\'s totals, and ticks send only what changed', async () => {
  const sim = new Sim({ seed: 'screen', scenario: FIRST_LANDING, days: 12 });
  const stats = new RunStats(sim), view = new LiveView(sim, stats, new Scorer(sim, stats));
  const ticks: ReturnType<LiveView['tick']>[] = [];
  await runFleet(sim, readFileSync(new URL('./programs/growth.js', import.meta.url), 'utf8'), {
    newWorker: nodeWorker, timeLimit: 5000,
    onRound: () => { stats.update(); if (sim.time % 1440 < 10) ticks.push(view.tick(false)); },
  });
  stats.update();
  assert.equal(stats.rows.length, 12, 'one row a day');
  assert.deepEqual(stats.rows.map(r => r.day), [...Array(12).keys()]);
  const sum = (f: (r: typeof stats.rows[0]) => number) => stats.rows.reduce((s, r) => s + f(r), 0);
  assert.equal(sum(r => r.trades), sim.market.stats.trades);
  assert.ok(Math.abs(sum(r => r.volume) - sim.market.stats.volume / 100) < 1e-6);
  assert.equal(sum(r => r.launched), sim.stats.launched);
  assert.equal(sum(r => r.storms), sim.stats.storms);
  const last = stats.rows[11];
  assert.equal(last.drones, sim.drones.filter(d => d.hull > 0).length);
  assert.ok(Math.abs(Object.values(last.money).reduce((a, b) => a + b, 0) - 6000) < 1e-6, 'all the money, by role');
  assert.ok(Object.keys(last.price).length > 0 && Object.values(last.price).every(p => p > 0));
  assert.deepEqual(stats.roles.slice(0, 6), ['explorer', 'miner', 'refiner', 'manufacturer', 'assembler', 'transporter']);
  assert.equal(stats.current(), last, 'once the run is over, the last day');
  // Each row is sent once, in order, and events are not repeated
  const sent = ticks.flatMap(t => t.rows.map(r => r.day));
  assert.deepEqual(sent, [...new Set(sent)].sort((a, b) => a - b));
  const events = ticks.flatMap(t => t.events);
  assert.equal(new Set(events).size, events.length);
  view.inspecting = 1;
  const t = view.tick(false);
  assert.equal(t.inspect?.id, 1);
  assert.ok(t.table.length > 0 && t.tableTotal === sim.drones.length);
  view.filter = 'miner';
  assert.ok(view.tick(false).table.every(r => r.identity.includes('miner')));
});
