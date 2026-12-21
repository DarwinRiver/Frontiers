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

test('trade and output count over the whole game: a late stall keeps what was earned, and steady days count (#94)', () => {
  const sim = new Sim({ seed: 1, scenario: FIRST_LANDING, days: 10 });
  // A colony whose trade booms, then stops: the scorer reads only the finished days' rows
  const day = (d: number, volume: number) => ({ day: d, drones: 6, byRole: {}, launched: 0, trades: volume ? 1 : 0, volume,
    price: {}, made: volume ? { metal: 10 } : {}, money: {}, reserve: {}, storms: 0 });
  const rows: ReturnType<typeof day>[] = [];
  const s = new Scorer(sim, { rows } as unknown as RunStats);
  const record = (id: string) => s.card().records.find(r => r.id === id)!;
  for (let d = 0; d < 20; d++) rows.push(day(d, 200));
  const busy = record('volume').points, steadyThen = record('steady').value;
  assert.equal(record('volume').value, 4000);
  assert.equal(record('output').value, 200);
  assert.equal(steadyThen, 20);
  // Thirty days without trade: nothing is lost (it used to score only the last tenth of the days)
  for (let d = 20; d < 50; d++) rows.push(day(d, 0));
  assert.equal(record('volume').points, busy);
  assert.equal(record('steady').value, 20);
  // A day well under a tenth of the best week's pace isn't steady; one at a tenth is
  rows.push(day(50, 10), day(51, 20));
  assert.equal(record('steady').value, 21);
  // Trading on earns more
  for (let d = 52; d < 120; d++) rows.push(day(d, 200));
  assert.ok(record('volume').points > busy && record('steady').value === 89);
});
