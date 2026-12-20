// The samples players start from (#10): the lessons do what their notes say,
// and the starter card grows a colony.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FIRST_LANDING, Sim } from '../src/engine/index.ts';
import { runFleets } from '../src/fleet/host.ts';
import { nodeWorker } from '../src/fleet/node.ts';
import { Scorer } from '../src/run/score.ts';
import { RunStats } from '../src/run/stats.ts';
import { loadSamples } from '../tools/samples.ts';

/** Plays a card as the workshop does alone: one company for each kind its "// @start" line names */
async function play(file: string, days: number, seed = '1', watch?: (sim: Sim) => void) {
  const code = readFileSync(new URL(`../samples/${file}`, import.meta.url), 'utf8');
  const starts = (code.match(/^\/\/ @start (.*)$/m)?.[1] ?? 'miner').split(/[\s,]+/).filter(Boolean);
  const sim = new Sim({ seed, scenario: FIRST_LANDING, days, companies: starts.map(start => ({ start })) });
  watch?.(sim);
  const stats = new RunStats(sim), scorer = new Scorer(sim, stats);
  const logs: string[] = [];
  const report = await runFleets(sim, starts.map(() => code), {
    newWorker: nodeWorker, timeLimit: 10000, onLog: l => logs.push(`${l.drone}: ${l.text}`),
    onRound: () => { stats.update(); scorer.update(); },
  });
  stats.update(); scorer.update();
  const reached = new Set(scorer.card().milestones.filter(m => m.time !== undefined).map(m => m.id));
  return { sim, report, logs, reached };
}

test('lesson 1: the miner fills its hold with ice and offers it', async () => {
  const { sim, report, logs } = await play('lesson1-one-drone.js', 5);
  assert.equal(report.stopped.length, 0);
  const miner = sim.drones.find(d => d.identity === 'miner')!;
  assert.ok(miner.has('ice') > 150, 'a nearly full hold of ice');
  assert.ok(logs.some(l => /^0: hold full: offering \d+ ice at 2$/.test(l)), 'its log says so');
  assert.equal(sim.market.stats.trades, 0, 'nobody buys yet');
});

test('lesson 3: a supply chain makes mining bots and the miner fits new ones as its own wear', async () => {
  const { sim, report, logs, reached } = await play('lesson3-upgrading.js', 30);
  assert.equal(report.stopped.length, 0, report.stopped.map(s => s.why).join('; '));
  assert.ok((sim.stats.made['mining bot'] ?? 0) >= 2, 'the assembler made mining bots');
  assert.ok(logs.some(l => /^0: fitted a new mining bot in place of one at 0\.\d\d$/.test(l)), 'the miner fitted one');
  assert.ok(reached.has('module'), 'the first-module milestone');
});

test('lesson 2: the refiner buys ice from the miner and makes fuel', async () => {
  const { sim, report, logs, reached } = await play('lesson2-trading.js', 10);
  assert.equal(report.stopped.length, 0);
  assert.ok(sim.market.stats.trades > 0);
  assert.ok((sim.stats.made.fuel ?? 0) > 0);
  assert.ok(reached.has('fuel'), 'the first-fuel milestone');
  assert.ok(logs.some(l => /^1: bought \d+ ice for/.test(l)));
  assert.equal(sim.moneySupply, 2000 * 100, 'two companies of 1,000 credits');
});

// The starter, played as six companies (one per kind, as its "// @start" line
// asks), spends effort on tier 2, so a colony can grow more slowly: on every
// seed it must make fuel, parts, modules and drones and reach 10 drones; on at
// least two of three, a working Mk II module and 25 working drones. (As six
// companies, Starter 3.0 fits its first Mk II on days 144 and 149 of seeds 1
// and 2, and none by day 180 on seed 3.)
const grown: boolean[] = [], tier2: boolean[] = [];
for (const seed of ['1', '2', '3']) {
  test(`the starter card grows a colony (seed ${seed}, 165 days)`, async () => {
    const { sim, report, reached } = await play('starter.js', 165, seed);
    assert.equal(report.stopped.length, 0, report.stopped.map(s => s.why).join('; '));
    for (const m of ['fuel', 'part', 'module', 'drone', 'drones-10']) assert.ok(reached.has(m), `reaches ${m}`);
    grown.push(reached.has('drones-25') && sim.drones.filter(d => d.hull > 0).length >= 25);
    tier2.push(reached.has('mk2'));
  });
}
test('the starter card reaches 25 working drones and a working Mk II on at least two of three seeds', () => {
  assert.equal(grown.length, 3);
  assert.ok(grown.filter(Boolean).length >= 2, `grew on ${grown.filter(Boolean).length} of 3`);
  assert.ok(tier2.filter(Boolean).length >= 2, `a Mk II working on ${tier2.filter(Boolean).length} of 3`);
});

test('the trader card grows, and its transporters buy away from home and sell elsewhere (seed 1, 180 days)', async () => {
  const sim0 = { trips: 0, boughtAway: 0, sold: 0 };
  const { sim, report, reached } = await play('trader.js', 180, '1', s => {
    s.onAct = (d, action, _doing, why) => {
      if (why !== null || !d.identity.startsWith('transporter')) return;
      if (action.type === 'travel') sim0.trips++;
      if (action.type === 'buy' && d.place !== s.world.arrival) sim0.boughtAway++;
      if (action.type === 'sell') sim0.sold++;
    };
  });
  assert.equal(report.stopped.length, 0, report.stopped.map(s => s.why).join('; '));
  for (const m of ['fuel', 'part', 'module', 'drone', 'drones-10']) assert.ok(reached.has(m), `reaches ${m}`);
  assert.ok(sim.drones.some(d => d.identity === 'miner:away'), 'launches field miners');
  assert.ok(sim0.trips >= 6 && sim0.boughtAway >= 2 && sim0.sold >= 2, `transporters trade: ${JSON.stringify(sim0)}`);
});

// ---- Sample cards and decks (#62, #75) ---------------------------------------------------
const SAMPLES = loadSamples();

test('every sample card is one company: a name of its own, a description and one kind it starts with', () => {
  const names = new Set<string>();
  for (const [id, code] of Object.entries(SAMPLES.programs)) {
    if (id === 'bootstrap') continue;
    const name = code.match(/^\/\/ @name (.+)$/m)?.[1], start = code.match(/^\/\/ @start (.+)$/m)?.[1];
    assert.ok(name && !names.has(name), `${id}: a name of its own (${name})`);
    names.add(name);
    assert.ok(/^\/\/ @description .{40,}/m.test(code), `${id}: a description`);
    assert.ok(start && FIRST_LANDING.fleet.some(d => d.identity === start), `${id}: starts with one kind (${start})`);
  }
  for (const d of SAMPLES.decks) {
    const inDeck = d.cards.map(c => c.code.match(/^\/\/ @name (.+)$/m)![1]);
    assert.equal(new Set(inDeck).size, inDeck.length, `${d.name}: every card a different company`);
    assert.ok(d.cards.every(c => c.day === 0), `${d.name}: all at the start`);
  }
});

/** Plays a sample deck, its companies all at the start; `swap` replaces the card that starts with a kind */
async function playDeck(deck: string, days: number, seed = '1', swap?: { start: string; file: string }) {
  const d = SAMPLES.decks.find(x => x.name === deck)!;
  const cards = d.cards.map(c => ({ start: c.start, code: swap && c.start === swap.start ? readFileSync(new URL(`../samples/${swap.file}`, import.meta.url), 'utf8') : c.code }));
  const sim = new Sim({ seed, scenario: FIRST_LANDING, days, companies: cards.map(c => ({ start: c.start })) });
  const stats = new RunStats(sim), scorer = new Scorer(sim, stats);
  await runFleets(sim, cards.map(c => c.code),
    { newWorker: nodeWorker, timeLimit: 20000, onRound: () => { stats.update(); scorer.update(); } });
  stats.update(); scorer.update();
  return { sim, stats, card: scorer.card() };
}

test('the Specialists deck grows a colony, each company keeping to its own kind', async () => {
  const { sim, stats } = await playDeck('Specialists', 60);
  assert.ok(sim.drones.filter(d => d.hull > 0).length >= 12, 'a dozen working drones or more');
  assert.ok(stats.rows.slice(-10).some(r => r.trades > 0), 'still trading at the end');
  for (const d of sim.drones) assert.equal(d.identity.split(':')[0], sim.companies[d.fleet].start, `drone ${d.id} (${d.identity}) is its company's kind`);
});

test('lesson 4: the ore company grows inside the Specialists deck', async () => {
  const { sim, card } = await playDeck('Specialists', 60, '1', { start: 'miner', file: 'lesson4-company.js' });
  const ore = sim.companies.findIndex(c => c.start === 'miner');
  assert.ok(card.fleets![ore].records.find(r => r.id === 'population')!.value >= 3, 'three or more working miners');
  assert.ok(card.fleets![ore].records.find(r => r.id === 'trade')!.value > 0, 'and trading');
});

test('Specialists spend: on seed 7 the deck still trades on day 120 (a deck that never spent stalled from day 31)', async () => {
  const { stats } = await playDeck('Specialists', 120, '7');
  const last = stats.rows.slice(-7).reduce((a, r) => a + r.trades, 0) / 7;
  assert.ok(last >= 3, `${last.toFixed(1)} trades a day over the last week`);
});
