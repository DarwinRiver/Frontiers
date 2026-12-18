import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FIRST_LANDING, Sim } from '../src/engine/index.ts';
import { runFleet } from '../src/fleet/host.ts';
import { nodeWorker } from '../src/fleet/node.ts';
import { LATE_SHARE, MILESTONES, Scorer, isWorking } from '../src/run/score.ts';
import { RunStats } from '../src/run/stats.ts';

const growth = readFileSync(new URL('./programs/growth.js', import.meta.url), 'utf8');

async function play(seed: string, days: number) {
  const sim = new Sim({ seed, scenario: FIRST_LANDING, days });
  const stats = new RunStats(sim), scorer = new Scorer(sim, stats);
  await runFleet(sim, growth, { newWorker: nodeWorker, timeLimit: 10000, onRound: () => { stats.update(); scorer.update(); } });
  stats.update(); scorer.update();
  return { sim, scorer, card: scorer.card() };
}

test('a milestone is worth full points at the start and a quarter at the end', () => {
  const sim = new Sim({ seed: 1, scenario: FIRST_LANDING, days: 10 });
  const s = new Scorer(sim, new RunStats(sim));
  assert.equal(s.worth(100, 0), 100);
  assert.equal(s.worth(100, sim.end), 100 * LATE_SHARE);
  assert.equal(s.worth(100, sim.end / 2), 63);
});

test('a run is scored on milestones reached and records, and the same run scores the same', async () => {
  const { sim, card } = await play('1', 20);
  const got = new Map(card.milestones.map(m => [m.id, m]));
  for (const id of ['fuel', 'part', 'module', 'drone', 'drones-10']) assert.ok(got.get(id)!.time !== undefined, `${id} reached`);
  assert.ok(got.get('fuel')!.time! <= got.get('drone')!.time!, 'fuel comes before the first new drone');
  for (const m of card.milestones) {
    if (m.time === undefined) assert.equal(m.points, 0);
    else assert.ok(m.points <= m.max && m.points >= m.max * LATE_SHARE);
  }
  assert.ok(card.milestones.filter(m => m.locked).every(m => m.points === 0), 'locked milestones score nothing');
  assert.equal(card.milestones.length, MILESTONES.length);
  const pop = card.records.find(r => r.id === 'population')!;
  assert.equal(pop.value, sim.drones.filter(isWorking).length, 'working drones: a hull and a module besides an engine');
  assert.ok(pop.value < sim.drones.filter(d => d.hull > 0).length, 'a new drone that hasn\'t fitted a module yet doesn\'t count');
  assert.equal(pop.points, Math.round(100 * Math.log2(1 + pop.value / 6)));
  assert.equal(card.total, card.milestones.reduce((a, m) => a + m.points, 0) + card.records.reduce((a, r) => a + r.points, 0));
  assert.ok(card.final);
  assert.equal(sim.events.filter(e => e.kind === 'milestone').length, card.milestones.filter(m => m.time !== undefined).length,
    'each milestone shows once in the event feed');
  const again = await play('1', 20);
  assert.deepEqual(again.card, card);
});
