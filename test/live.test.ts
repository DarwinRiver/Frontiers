// Playing on (#71): a game with no limit until the player stops it, code
// updated and cards launched while it plays, and looking back only while it
// is paused or over.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FIRST_LANDING, Sim } from '../src/engine/index.ts';
import { runFleets, type LiveChange } from '../src/fleet/host.ts';
import { nodeWorker } from '../src/fleet/node.ts';
import { RunStats } from '../src/run/stats.ts';
import { Scorer, OPEN_SCORE_DAYS } from '../src/run/score.ts';
import { History } from '../src/run/history.ts';
import { LiveView } from '../src/run/live.ts';
import { parseRunFile } from '../src/run/runfile.ts';
import { loadSamples } from '../tools/samples.ts';

const buggy = `async function company(me) { if (me.identity === 'miner') throw new Error('bug'); await me.wait(6); }`;
const fixed = `async function company(me) { me.log('fixed ' + me.identity); if (me.holdFree > 10) await me.mine('ice'); else await me.wait(6); }`;

/** Plays a game with no limit, making the changes planned for each round, until `stop` says so */
async function play(plan: Record<number, LiveChange[]>, stop: (sim: Sim) => boolean, sources = [buggy]) {
  const sim = new Sim({ seed: 'live', scenario: FIRST_LANDING, days: Infinity, companies: sources.map(() => ({ start: 'miner' })) });
  const applied: { round: number; change: LiveChange; result: { fleet: number } | { why: string } }[] = [];
  const report = await runFleets(sim, sources, { newWorker: nodeWorker, timeLimit: 5000,
    control: { take: r => plan[r] ?? [], stopped: () => stop(sim), applied: (change, round, result) => applied.push({ round, change, result }) } });
  return { sim, report, applied };
}

test('a game with no limit plays on until the player stops it, and its score is then final', async () => {
  const sim = new Sim({ seed: 'open', scenario: FIRST_LANDING, days: Infinity, companies: [{ start: 'miner' }] });
  assert.equal(sim.end, Infinity);
  const stats = new RunStats(sim), scorer = new Scorer(sim, stats);
  const report = await runFleets(sim, [`async function company(me) { await me.wait(24); }`], { newWorker: nodeWorker,
    onRound: () => { stats.update(); scorer.update(); },
    control: { take: () => [], stopped: () => sim.time >= 400 * 1440 } });
  assert.equal(report.ended, 'player');
  assert.ok(sim.over && sim.time >= 400 * 1440 && sim.end === sim.time, 'it played past any default length, and ends where it was stopped');
  stats.update();
  assert.equal(stats.rows.length, Math.ceil(sim.time / 1440), 'every day it played has a row');
  assert.equal(scorer.card().final, true);
  // Milestones are scored as if the game were a year long, whenever it is stopped
  assert.equal(scorer.worth(100, 0), 100);
  assert.equal(scorer.worth(100, OPEN_SCORE_DAYS * 1440), 25);
  assert.equal(scorer.worth(100, 2 * OPEN_SCORE_DAYS * 1440), 25);
});

test('updating a company\'s code mid-run restarts its drones on it, even those its old code stopped', async () => {
  const { sim, report, applied } = await play({ 3: [{ type: 'code', fleet: 0, source: fixed }] }, s => s.time > 3 * 1440);
  assert.equal(report.stopped.length, 1, 'the old code stopped its miner');
  assert.deepEqual(applied.map(a => [a.round, a.result]), [[3, { fleet: 0 }]]);
  assert.ok(report.logs.some(l => l.text === 'fixed miner'), 'the stopped miner runs the new code');
  assert.ok(sim.drones[0].has('ice') > 0, 'and mines with it');
  assert.ok(sim.events.some(e => e.kind === 'changed' && /company 1's program was updated/.test(e.text)));
});

test('a company whose card is replaced keeps its drones, credits and goods', async () => {
  let before: { drones: number[], cents: number, ice: number } | undefined;
  const { sim, applied } = await play({ 3: [{ type: 'code', fleet: 0, source: fixed, name: 'Replacement' }] }, s => {
    if (!before && s.time > 2 * 1440) before = { drones: s.drones.filter(d => d.fleet === 0).map(d => d.id), cents: s.drones.filter(d => d.fleet === 0).reduce((t, d) => t + d.cents, 0), ice: s.drones[0].has('ice') };
    return s.time > 3 * 1440;
  });
  assert.deepEqual(applied.map(a => a.result), [{ fleet: 0 }]);
  const after = sim.drones.filter(d => d.fleet === 0);
  assert.deepEqual(after.map(d => d.id).slice(0, before!.drones.length), before!.drones, 'the same drones carry on');
  assert.ok(after.reduce((t, d) => t + d.cents, 0) > 0 && sim.drones[0].has('ice') >= before!.ice, 'with their credits and goods');
});

test('code that can\'t load is refused, and the company carries on with its old code', async () => {
  const ok = `async function company(me) { me.log('old'); await me.wait(6); }`;
  const { report, applied } = await play({ 2: [{ type: 'code', fleet: 0, source: 'async function company(me) {' }, { type: 'code', fleet: 3, source: ok }] },
    s => s.time > 2 * 1440, [ok]);
  assert.match((applied[0].result as { why: string }).why, /SyntaxError/);
  assert.match((applied[1].result as { why: string }).why, /there is no company 4/);
  assert.ok(report.logs.filter(l => l.text === 'old').length > 4, 'the old code still runs');
  assert.equal(report.fleets[0].why, undefined);
});

test('a card launched mid-run joins as a new company, with its first drone and credits', async () => {
  const { sim, applied } = await play({ 2: [{ type: 'add', start: 'refiner', source: fixed }] }, s => s.time > 4 * 1440, [fixed]);
  assert.deepEqual(applied[0].result, { fleet: 1 });
  assert.equal(sim.fleets, 2);
  assert.deepEqual(sim.companies[1], { start: 'refiner', day: Math.floor(sim.companies[1].day!) });
  const joined = sim.drones.filter(d => d.fleet === 1);
  assert.equal(joined.length, 1);
  assert.equal(joined[0].identity, 'refiner');
  assert.equal(sim.moneySupply, 2 * 1000 * 100, 'it brings its own credits');
  assert.ok(sim.events.some(e => e.kind === 'arrived' && /company 2 arrived/.test(e.text)));
});

test('the same changes at the same rounds play the same game', async () => {
  const plan = { 2: [{ type: 'code' as const, fleet: 0, source: fixed }], 5: [{ type: 'add' as const, start: 'miner', source: fixed }] };
  const sig = (s: Sim) => s.drones.map(d => `${d.id}:${d.fleet}:${d.place}:${d.cents}:${[...d.cargo].join(',')}`).join('|') + `@${s.time}`;
  let rounds = 0;
  const a = await play(plan, () => rounds++ >= 40);
  rounds = 0;
  const b = await play(plan, () => rounds++ >= 40);
  assert.equal(sig(a.sim), sig(b.sim));
});

test('looking back is worked out only while the game is paused or over (a drone\'s own run shows either way)', async () => {
  const sim = new Sim({ seed: 'look', scenario: FIRST_LANDING, days: 6, companies: [{ start: 'miner' }, { start: 'refiner' }] });
  const stats = new RunStats(sim), scorer = new Scorer(sim, stats), history = new History(sim);
  await runFleets(sim, [fixed, fixed], { newWorker: nodeWorker, onRound: () => { stats.update(); history.update(); scorer.update(); } });
  const view = new LiveView(sim, stats, scorer, history);
  view.viewing = 2; view.exploring = { place: sim.world.arrival, good: 'ice' }; view.inspecting = 0;
  const live = view.tick(false, false);
  assert.equal(live.review, false);
  assert.equal(live.viewing, null, 'no past day while it plays');
  assert.equal(live.explorer, null);
  assert.ok(live.droneHistory && live.droneHistory.days.length > 0, "a drone's page shows its run while the game plays too");
  assert.deepEqual([live.findings, live.activity, live.inaction, live.waitOverview], [[], [], [], []]);
  view.viewing = 2;
  const paused = view.tick(true, true);
  assert.equal(paused.viewing, 2);
  assert.ok(paused.explorer && paused.droneHistory && paused.activity.length > 0);
});

test('a company\'s stats page adds up: its trades, its partners and its drones', async () => {
  const { programs } = loadSamples();
  const sim = new Sim({ seed: 'stats', scenario: FIRST_LANDING, days: 25, companies: [{ start: 'miner' }, { start: 'refiner' }] });
  const stats = new RunStats(sim), scorer = new Scorer(sim, stats), history = new History(sim);
  await runFleets(sim, [programs['deep-vein'], programs['crucible']], { newWorker: nodeWorker, onRound: () => { stats.update(); history.update(); scorer.update(); } });
  const view = new LiveView(sim, stats, scorer, history);
  view.company = 0;
  const a = view.tick(false, false).company!;
  view.company = 1;
  const b = view.tick(false, false).company!;
  assert.ok(a && b && a.fleet === 0 && b.fleet === 1);
  const value = history.trades.reduce((t, x) => t + x.units * x.cents / 100, 0);
  assert.ok(value > 0, 'the companies traded');
  const paid = [a, b].reduce((t, r) => t + r.goods.reduce((u, g) => u + g.paid, 0), 0);
  const earned = [a, b].reduce((t, r) => t + r.goods.reduce((u, g) => u + g.earned, 0), 0);
  assert.ok(Math.abs(paid - value) < 0.01 && Math.abs(earned - value) < 0.01, 'every credit paid was earned by someone');
  const sold = a.partners.find(p => p.fleet === 1)?.sold ?? 0, bought = b.partners.find(p => p.fleet === 0)?.bought ?? 0;
  assert.ok(Math.abs(sold - bought) < 0.01, 'what one company sold the other is what the other bought from it');
  assert.equal(a.launched, sim.drones.filter(d => d.fleet === 0).length);
  assert.ok(a.drones.every(d => d.fleet === 0) && b.drones.every(d => d.fleet === 1));
  view.inspecting = a.drones[0].id;
  const life = view.tick(false, false).inspect!.lifetime;
  assert.equal(life.trades, history.trades.filter(t => t.buyer === a.drones[0].id || t.seller === a.drones[0].id).length);
});

test('a saved game with no limit keeps the changes made in play and where it was stopped', () => {
  const base = { format: 'frontiers-run', version: 1, game: 'x', saved: '', scenario: 'first-landing', seed: '1', days: null, storms: true,
    fleets: [{ name: 'A (miner)', source: fixed, start: 'miner' }] };
  const good = { ...base, changes: [{ round: 3, type: 'code', fleet: 0, source: fixed }, { round: 5, type: 'code', fleet: 0, source: fixed, name: 'A2' }, { round: 9, type: 'add', name: 'B (refiner)', start: 'refiner', source: fixed }], stopRound: 120 };
  const r = parseRunFile(JSON.stringify(good));
  assert.ok(!('why' in r), JSON.stringify(r));
  assert.deepEqual(r, good);
  assert.match((parseRunFile(JSON.stringify({ ...base, changes: [{ round: -1, type: 'code', fleet: 0, source: '' }] })) as { why: string }).why, /changes made during play/);
  assert.match((parseRunFile(JSON.stringify({ ...base, stopRound: 1.5 })) as { why: string }).why, /stopped at/);
  // A replaced card's new name must be text
  assert.match((parseRunFile(JSON.stringify({ ...base, changes: [{ round: 1, type: 'code', fleet: 0, source: fixed, name: 7 }] })) as { why: string }).why, /changes made during play/);
});

test('looking back at a past day shows everything as it stood at the end of that day (#99)', async () => {
  const { programs } = loadSamples();
  const sim = new Sim({ seed: 'past', scenario: FIRST_LANDING, days: 20, companies: [{ start: 'miner' }, { start: 'refiner' }] });
  const stats = new RunStats(sim), scorer = new Scorer(sim, stats), history = new History(sim);
  const view = new LiveView(sim, stats, scorer, history);
  view.company = 0;
  // What the page showed live as each day ended
  const seen: { day: number; records: unknown; standings: unknown; stock: unknown; made: Record<string, number>; mined: unknown; surveyed: number[]; company: unknown }[] = [];
  const brief = (c: NonNullable<ReturnType<LiveView['tick']>['company']>) => ({ working: c.working, launched: c.launched, holdings: c.holdings,
    orders: c.orders.filter(o => o.units > 0).length, goods: c.goods.map(g => [g.good, g.bought, g.sold]) });
  await runFleets(sim, [programs['deep-vein'], programs['crucible']], { newWorker: nodeWorker, onRound: () => {
    const before = history.days.length;
    stats.update(); history.update(); scorer.update();
    if (history.days.length === before || sim.over) return;
    const t = view.tick(false, false);
    seen.push({ day: history.days.length - 1, records: t.score.records, standings: t.score.fleets!.map(f => f.records), stock: t.stock, made: t.made, mined: t.mined,
      surveyed: [...t.surveyed].sort((a, b) => a - b), company: brief(t.company!) });
  } });
  assert.ok(seen.length >= 15, `${seen.length} days seen`);
  assert.ok(history.trades.length > 0 && Object.keys(seen[seen.length - 1].made).length > 0, 'the colony traded and made goods');
  view.inspecting = 0; view.exploring = { place: sim.world.arrival, good: 'ice' };
  for (const s of seen) {
    view.viewing = s.day;
    const t = view.tick(true, true);
    assert.equal(t.viewing, s.day);
    assert.deepEqual(t.score.records, s.records, `the colony's records on day ${s.day}`);
    assert.deepEqual(t.score.fleets!.map(f => f.records), s.standings, `the standings on day ${s.day}`);
    assert.deepEqual([t.stock, t.made, t.mined], [s.stock, s.made, s.mined], `the goods that existed, were made and were mined by day ${s.day}`);
    assert.deepEqual([...t.surveyed].sort((a, b) => a - b), s.surveyed, `the bodies surveyed by day ${s.day}`);
    assert.deepEqual(brief(t.company!), s.company, `the company page on day ${s.day}`);
    // The time series stop at the day
    assert.ok(t.activity.length === s.day + 1 && t.inaction.length <= s.day + 1 && t.explorer!.days.length === s.day + 1, `the charts stop at day ${s.day}`);
    assert.ok(t.droneHistory!.days.every(d => d.day <= s.day) && t.waits.byDay.length <= s.day + 1);
    assert.ok((t.pastEvents ?? []).every(e => e.time < (s.day + 1) * 1440) && t.score.milestones.every(m => m.time === undefined || m.time < (s.day + 1) * 1440));
  }
});
