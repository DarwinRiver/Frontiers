import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FIRST_LANDING, Sim } from '../src/engine/index.ts';
import { runFleet } from '../src/fleet/host.ts';
import { nodeWorker } from '../src/fleet/node.ts';
import { findings } from '../src/run/findings.ts';
import { INACTION_BANDS, History } from '../src/run/history.ts';
import { parseRunFile, runFileName } from '../src/run/runfile.ts';
import { LiveView } from '../src/run/live.ts';
import { Scorer } from '../src/run/score.ts';
import { RunStats, roleOf } from '../src/run/stats.ts';

test('the run screen\'s daily rows add up to the engine\'s totals, and ticks send only what changed', async () => {
  const sim = new Sim({ seed: 'screen', scenario: FIRST_LANDING, days: 12 });
  const stats = new RunStats(sim), history = new History(sim), view = new LiveView(sim, stats, new Scorer(sim, stats), history);
  const ticks: ReturnType<LiveView['tick']>[] = [];
  await runFleet(sim, readFileSync(new URL('./programs/growth.js', import.meta.url), 'utf8'), {
    newWorker: nodeWorker, timeLimit: 5000,
    onLog: l => history.log(l.drone, l.time, l.text),
    onRound: () => { stats.update(); history.update(); if (sim.time % 1440 < 10) ticks.push(view.tick(false)); },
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

test('the history keeps every trade, action and day, and the view can look back at any day (#25)', async () => {
  const sim = new Sim({ seed: 'history', scenario: FIRST_LANDING, days: 10 });
  const stats = new RunStats(sim), history = new History(sim), view = new LiveView(sim, stats, new Scorer(sim, stats), history);
  await runFleet(sim, readFileSync(new URL('../samples/starter.js', import.meta.url), 'utf8'), {
    newWorker: nodeWorker, timeLimit: 5000,
    onLog: l => history.log(l.drone, l.time, l.text),
    onRound: () => { stats.update(); history.update(); },
  });
  stats.update(); history.update();
  assert.equal(history.days.length, 10, 'a snapshot for each day');
  // Every market trade and delivery is recorded, with who bought and who sold
  const goods = history.trades.filter(t => t.how !== 'survey');
  assert.equal(goods.filter(t => t.how === 'market').length, sim.market.stats.trades, 'market trades (deliveries are counted apart)');
  assert.equal(goods.reduce((v, t) => v + t.units * t.cents, 0), sim.market.stats.volume, 'all the credits traded');
  assert.ok(goods.every(t => t.buyer !== t.seller && sim.drones[t.buyer] && sim.drones[t.seller]));
  // Trades by day add up to the daily rows
  // (the daily rows count a trade by the round it fell in, so single days can differ by a round's trades)
  let byDay = 0;
  for (let d = 0; d < 10; d++) byDay += history.tradesOn(d).filter(t => t.how === 'market').length;
  assert.equal(byDay, stats.rows.reduce((n, r) => n + r.trades, 0));
  // Each drone's actions are kept, in time order
  const acts = history.actions(1);
  assert.ok(acts.length > 10);
  assert.ok(acts.every((a, i) => i === 0 || acts[i - 1].time <= a.time));
  // The last day's snapshot matches the drones as they ended
  const last = history.days[9];
  assert.equal(last.drones.length, sim.drones.length);
  for (const x of last.drones) assert.equal(x.cents, sim.drones[x.id].cents + (sim.launching.get(x.id) ?? 0));
  assert.equal(last.drones.reduce((s, x) => s + x.cents, 0) + sim.market.held, sim.moneySupply, 'all the money, with what contracts hold');

  // Looking back at day 2: the table and totals are that day's
  view.viewing = 2;
  const t = view.tick(false);
  assert.equal(t.viewing, 2);
  assert.equal(t.table.length, history.days[2].drones.length);
  assert.equal(t.totals.drones, stats.rows[2].drones);
  assert.ok(t.market.length > 0, 'the market that day');
  const traded = t.market.reduce((s, r) => s + r.units, 0);
  assert.equal(traded, history.tradesOn(2).filter(x => x.how !== 'survey').reduce((s, x) => s + x.units, 0));
  view.inspecting = 1;
  const d = view.tick(false).inspect!;
  assert.equal(d.credits, history.days[2].drones[1].cents / 100);
  assert.ok(d.actions.every(a => a.time >= 2 * 1440 && a.time < 3 * 1440));
  assert.ok(d.trades.every(x => x.with !== 1 && x.time >= 2 * 1440 && x.time < 3 * 1440));
  // And back to now
  view.viewing = null;
  assert.equal(view.tick(false).viewing, null);

  // The market explorer: a good at a place, day by day, adds up to its trades and matches the books
  const home = sim.world.arrival;
  assert.ok(history.markets().some(m => m.place === home && m.good === 'ferrite'));
  const ferrite = history.market(home, 'ferrite');
  assert.equal(ferrite.length, 10, 'a row a day');
  const sold = history.trades.filter(x => x.place === home && x.good === 'ferrite');
  assert.equal(ferrite.reduce((n, r) => n + r.units, 0), sold.reduce((n, x) => n + x.units, 0));
  for (const r of ferrite) {
    if (r.units) assert.ok(r.low! <= r.average! + 1e-9 && r.average! <= r.high! + 1e-9);
    const b = history.days[r.day].books.find(x => x.place === home && x.good === 'ferrite');
    assert.equal(r.offered, b?.offered ?? 0);
    assert.equal(r.wanted, b?.wanted ?? 0);
  }
  view.exploring = { place: home, good: 'ferrite' };
  assert.equal(view.tick(false).explorer?.days.length, 10);

  // The drone explorer: each day's activity adds up to the day (once the drone is working), and its state matches the snapshots
  const one = history.drone(1);
  assert.equal(one.length, 10);
  for (const r of one.slice(1, -1)) assert.equal(Object.values(r.activity).reduce((a, m) => a + m!, 0), 1440, `day ${r.day} is all accounted for`);
  for (const r of one) assert.equal(r.credits, history.days[r.day].drones[1].cents / 100);
  const mine = history.trades.filter(x => x.seller === 1);
  assert.ok(Math.abs(one.reduce((a, r) => a + r.earned, 0) - mine.reduce((a, x) => a + x.units * x.cents / 100, 0)) < 1e-6, 'what it earned');
  view.inspecting = 1;
  assert.equal(view.tick(false).droneHistory?.id, 1);

  // The colony's activity: each day sums to the drones' days, by role it adds up to the whole
  const act = history.activity();
  assert.equal(act.length, 10);
  const perDrone = sim.drones.map(x => history.drone(x.id));
  for (const r of act) {
    const sum = Object.values(r.drones).reduce((a, n) => a + n!, 0);
    const want = perDrone.reduce((a, days) => a + Object.values(days.find(x => x.day === r.day)?.activity ?? {}).reduce((b, m) => b + m!, 0), 0) / 1440;
    assert.ok(Math.abs(sum - want) < 1e-6, `day ${r.day}: ${sum} drones' days, ${want} by drone`);
  }
  const roles = [...new Set(sim.drones.map(x => x.identity.split(':')[0]))];
  const byRole = roles.map(role => history.activity({ role }));
  for (const r of act) {
    const parts = byRole.reduce((a, days) => a + Object.values(days[r.day].drones).reduce((b, n) => b + n!, 0), 0);
    assert.ok(Math.abs(parts - Object.values(r.drones).reduce((a, n) => a + n!, 0)) < 1e-6);
  }

  // Inactive drones: recounted from each drone's days, with how many days in a row
  const idle = history.inaction();
  assert.equal(idle.length, 10);
  const want = idle.map(() => ({ bands: INACTION_BANDS.map(() => 0), worn: 0, top: 0 }));
  for (const x of sim.drones) {
    let run = 0;
    for (const r of history.drone(x.id)) {
      const all = Object.values(r.activity).reduce((a, m) => a + m!, 0);
      const quiet = (r.activity.idle ?? 0) + (r.activity.stuck ?? 0);
      if (all < 360 || quiet < 0.9 * all) { run = 0; continue; }
      run++;
      if (history.days[r.day].drones[x.id].hull <= 0) { want[r.day].worn++; continue; }
      want[r.day].bands[INACTION_BANDS.findIndex(([lo, hi]) => run >= lo && run <= hi)]++;
      want[r.day].top = Math.max(want[r.day].top, run);
    }
  }
  idle.forEach((r, day) => {
    assert.deepEqual(r.bands, want[day].bands, `day ${day}: inactive drones by days in a row`);
    assert.equal(r.worn, want[day].worn);
    assert.equal(r.longest[0]?.days ?? 0, want[day].top);
    assert.ok(r.longest.length <= 3 && r.longest.every((l, i) => i === 0 || r.longest[i - 1].days >= l.days));
  });
  assert.ok(idle.some(r => r.bands.some(n => n > 0)), 'some drone sat out a day');
  // By role, the bands add up to the whole
  const idleByRole = roles.map(role => history.inaction({ role }));
  idle.forEach((r, day) => assert.deepEqual(r.bands, INACTION_BANDS.map((_, i) => idleByRole.reduce((a, days) => a + days[day].bands[i], 0))));
  assert.deepEqual(view.tick(false).inaction, history.inaction());

  // Waits (latency): drones' waits add up to their idle and stuck time
  const now = Math.min(sim.time, sim.end);
  const droneWaits = history.waits({ kind: 'drone' });
  const quietAll = sim.drones.reduce((a, x) => a + Object.entries(history.timeIn(x.id, 0, now))
    .filter(([k]) => k === 'idle' || k === 'stuck').reduce((b, [, m]) => b + m!, 0), 0);
  const waitedAll = history['droneWaits']().reduce((a: number, w: { start: number; end: number | null }) => a + (w.end ?? now) - w.start, 0);
  assert.equal(waitedAll, quietAll, 'drones wait exactly while idle or stuck');
  // Over the run: each day's open waits recounted from the waits themselves; and by the day they started
  const spells = history['droneWaits']() as { start: number; end: number | null; how: string | null }[];
  droneWaits.byDay.forEach(({ day, bands }) => {
    const t = (day + 1) * 1440;
    assert.equal(bands.reduce((a, b) => a + b, 0), spells.filter(w => w.start <= t && (w.end === null || w.end > t)).length, `day ${day}: waiting at its end`);
  });
  assert.equal(droneWaits.byDay.length, history.days.length);
  assert.equal(droneWaits.byStart.reduce((n, x) => n + x.n, 0), droneWaits.done, 'every ended wait counted by the day it started');
  assert.ok(droneWaits.byStart.every(x => x.median <= x.p90));
  // Every market trade ends one wait of the order it filled
  const bids = history.waits({ kind: 'bid' }), offers = history.waits({ kind: 'offer' });
  assert.equal(bids.done + offers.done, sim.market.stats.trades, 'one wait ends with each market trade');
  for (const w of history.orderWaits) assert.ok(w.end === null ? w.how === null : w.end >= w.start && w.how !== null);
  for (const a of [droneWaits, bids, offers]) {
    assert.equal(a.bands.reduce((n, b) => n + b.done, 0), a.done);
    assert.equal(a.bands.reduce((n, b) => n + b.open, 0), a.open);
    assert.equal(a.bands.reduce((n, b) => n + b.ended, 0), a.cancelled + a.lapsed);
    if (a.median !== null) assert.ok(a.median <= a.p90!);
  }
  // By good, bids add up to all bids
  assert.equal(bids.goods.reduce((n, g) => n + history.waits({ kind: 'bid', good: g }).done, 0), bids.done);
  // Bodies: surveyed ones have waited until their first survey; the arrival body is left out
  const bodies = history.waits({ kind: 'body' });
  assert.equal(bodies.done, sim.surveyed.size - 1);
  assert.equal(bodies.done + bodies.open, sim.world.bodies.length - 1);
  view.waitQuery = { kind: 'offer' };
  assert.deepEqual(view.tick(false).waits, offers);

  // Resources: the batches still waiting with each drone add up to what it holds
  const lots = history['lots'] as Map<number, Map<string, { units?: number; who: number; end: number | null }[]>>;
  for (const x of sim.drones) for (const [g, n] of x.cargo) {
    const l = lots.get(x.id)?.get(g) ?? [];
    assert.equal(l.reduce((t, w) => t + w.units!, 0), n, `drone ${x.id}'s ${g}`);
    assert.ok(l.every(w => w.who === x.id && w.end === null));
  }
  for (const [id, byGood] of lots) for (const [g, l] of byGood) if (!sim.drones[id].has(g as never)) assert.equal(l.length, 0, `drone ${id} has no ${g} left`);
  const res = history.waits({ kind: 'resource' });
  assert.ok(res.done > 0 && res.open > 0, 'goods are made, some used and some still waiting');
  assert.equal(res.open, sim.drones.reduce((t, x) => t + [...x.cargo.values()].reduce((a, n) => a + n, 0), 0), 'every unit held is waiting');
  assert.equal(res.bands.reduce((n, b) => n + b.done, 0), res.done);
  assert.equal(res.goods.reduce((n, g) => n + history.waits({ kind: 'resource', good: g }).done, 0), res.done, 'by good adds up');
  assert.ok(res.median! <= res.p90!);
  // Equipment: a module waits only while fitted and not in use; cargo pods aren't counted
  const kit = history.waits({ kind: 'equipment' });
  assert.ok(kit.done > 0 && kit.goods.includes('mining bot') && !kit.goods.includes('cargo pod'));
  for (const w of history.equipmentWaits) assert.ok(w.end === null ? w.how === null : w.end >= w.start);
  // Deposits: every deposit on a surveyed body; the arrival body's are there from the start, and its ferrite mined
  const deps = history.waits({ kind: 'deposit' });
  const surveyedDeposits = sim.world.bodies.filter(b => sim.surveyed.has(b.id)).reduce((n, b) => n + b.deposits.length, 0);
  assert.equal(deps.done + deps.open, surveyedDeposits);
  assert.ok(history.waits({ kind: 'deposit', good: 'ferrite' }).done >= 1, 'the home ferrite was mined');

  // Who traded a good, by function: the flows add up to every trade of it there
  const arrival = sim.world.arrival;
  for (const good of ['ferrite', 'fuel', 'metal']) {
    const flows = history.flows(arrival, good);
    const units = history.trades.filter(t => t.place === arrival && t.good === good).reduce((n, t) => n + t.units, 0);
    assert.equal(flows.reduce((n, f) => n + f.units, 0), units, good);
    assert.ok(flows.every((f, i) => i === 0 || flows[i - 1].units >= f.units));
  }
  assert.ok(history.flows(arrival, 'ferrite').some(f => f.seller === 'miner'), 'miners sold ferrite');

  // The overview: one row a kind, matching its question; time lost recounted for drones
  const rows = history.overview();
  assert.deepEqual(rows.map(r => r.kind), ['drone', 'equipment', 'resource', 'bid', 'offer', 'deposit', 'body']);
  for (const r of rows) {
    const a = history.waits({ kind: r.kind });
    assert.equal(r.open, a.open, r.kind);
    assert.equal(r.median, a.median, r.kind);
    assert.equal(r.trend.length, history.days.length);
    assert.ok(r.top === null || (r.top.lost <= r.lost && r.top.query.kind === r.kind), r.kind);
    if (r.top) assert.ok(history.waits(r.top.query).done + history.waits(r.top.query).open > 0, `${r.kind}: its top contributor is a question with an answer`);
  }
  assert.equal(rows[0].lost, waitedAll, 'drones lose exactly their idle and stuck time');
  assert.equal(rows[0].top!.lost, Math.max(...roles.map(role => history['allWaits']('drone')
    .filter((w: { who: number }) => roleOf(sim.drones[w.who].identity) === role)
    .reduce((t: number, w: { start: number; end: number | null }) => t + (w.end ?? now) - w.start, 0))));
  assert.deepEqual(view.tick(false).waitOverview, rows);
});

test('what went wrong: a stalled two-fleet game reports full holds, unmet wants and where the money sits (#25)', async () => {
  const sim = new Sim({ seed: '1', scenario: FIRST_LANDING, days: 90, fleets: 2 });
  const stats = new RunStats(sim), history = new History(sim);
  const src = readFileSync(new URL('../samples/starter.js', import.meta.url), 'utf8');
  const { runFleets } = await import('../src/fleet/host.ts');
  await runFleets(sim, [src, src], { newWorker: nodeWorker, timeLimit: 20000, onRound: () => { stats.update(); history.update(); } });
  stats.update(); history.update();
  const found = findings(sim, history, stats.rows);
  const ids = found.map(f => f.id);
  for (const id of ['full', 'wanted', 'unsold']) assert.ok(ids.includes(id), `finds ${id}: ${ids.join(', ')}`);
  for (const f of found) {
    assert.ok(f.day >= 0 && f.day < 90 && f.title && f.detail && f.links.length, f.id);
    for (const l of f.links) if (l.kind === 'drone') assert.ok(sim.drones[l.drone]);
  }
  // Unmet wants and unsold goods point at the library's companies that help (#127)
  const wanted = found.find(f => f.id === 'wanted')!;
  assert.ok(wanted.links.some(l => l.kind === 'library' && l.need === 'wanted' && l.good && wanted.title.startsWith(l.good)), JSON.stringify(wanted.links));
  assert.ok(found.find(f => f.id === 'unsold')!.links.some(l => l.kind === 'library' && l.need === 'unsold'));
  // Findings link to the latency questions behind them, and each has an answer
  const asks = found.flatMap(f => f.links.filter(l => l.kind === 'waits'));
  assert.ok(asks.length >= 2, 'findings link to wait questions');
  for (const l of asks) if (l.kind === 'waits') { const a = history.waits(l.query); assert.ok(a.done + a.open + a.cancelled + a.lapsed > 0, JSON.stringify(l.query)); }
  // Most serious first, the headline before its causes
  const order = { serious: 0, warning: 1, note: 2 };
  const rest = found.filter(f => f.id !== 'trade');
  assert.ok(rest.every((f, i) => i === 0 || order[rest[i - 1].severity] <= order[f.severity]));
  if (ids.includes('trade')) assert.equal(ids[0], 'trade');
});

test('a saved run file is read back, and bad ones are refused with a reason (#25)', () => {
  const file = { format: 'frontiers-run', version: 1, game: '0 (abc)', saved: '2026-12-14T00:00:00Z', scenario: 'first-landing',
    seed: '7', days: 30, storms: true, fleets: [{ name: 'Starter', source: 'async function drone(me) {}' }, { name: 'Rival 2', source: '' }],
    result: { points: 1200, ended: 'time', drones: 20, trades: 300 } };
  const r = parseRunFile(JSON.stringify(file));
  assert.ok(!('why' in r));
  assert.deepEqual(r, file);
  assert.equal(runFileName(r as never), 'frontiers-starter-vs-rival-2-seed-7-30d.json');
  for (const [bad, why] of [['not json', /not JSON/], ['{"format":"other"}', /isn't a saved Frontiers run/],
    [JSON.stringify({ ...file, version: 2 }), /newer version/], [JSON.stringify({ ...file, days: 0 }), /length/],
    [JSON.stringify({ ...file, fleets: [] }), /companies/]] as const) {
    const x = parseRunFile(bad);
    assert.ok('why' in x && why.test(x.why), bad);
  }
});

test('what went wrong: a price standoff is named, each good once (#94)', async () => {
  // The miner offers its ice at 10 and never comes down; the refiner bids 1 and never goes up
  const sim = new Sim({ seed: '2', scenario: FIRST_LANDING, days: 10, shocks: null });
  const stats = new RunStats(sim), history = new History(sim);
  const { runFleets } = await import('../src/fleet/host.ts');
  await runFleets(sim, [`async function company(me) {
    if (me.identity === 'miner') {
      if (me.has('ice') < 30) { await me.mine('ice'); return; }
      if (!me.orders.length) { await me.offer('ice', 10); return; }
    }
    if (me.identity === 'refiner' && !me.orders.length) { await me.bid('ice', 1, 50); return; }
    await me.wait(24);
  }`], { newWorker: nodeWorker, timeLimit: 20000, onRound: () => { stats.update(); history.update(); } });
  stats.update(); history.update();
  const all = findings(sim, history, stats.rows);
  const s = all.find(f => f.id === 'standoff');
  assert.ok(s && /Price standoff over ice for \d+ days/.test(s.title), all.map(f => f.title).join(' | '));
  assert.match(s.detail, /bid at most 1\.00 for ice while sellers asked at least 10\.00/);
});

test('what went wrong: a colony that never had an assembler is not told it lacks one (#94)', async () => {
  // Lesson 1: a lone miner, which never meant to make modules
  const sim = new Sim({ seed: '2', scenario: FIRST_LANDING, days: 3, shocks: null, companies: [{ start: 'miner', day: 0 }] });
  const stats = new RunStats(sim), history = new History(sim);
  const { runFleets } = await import('../src/fleet/host.ts');
  await runFleets(sim, ['async function company(me) { await me.mine("ice"); }'],
    { newWorker: nodeWorker, timeLimit: 20000, onRound: () => { stats.update(); history.update(); } });
  stats.update(); history.update();
  const ids = findings(sim, history, stats.rows).map(f => f.id);
  assert.ok(!ids.includes('no-assembler') && !ids.includes('last-assembler'), ids.join(', '));
});

test('what went wrong: no working assembler left, and drones with nothing to work with', async () => {
  const sim = new Sim({ seed: '2', scenario: FIRST_LANDING, days: 5, shocks: null });
  const stats = new RunStats(sim), history = new History(sim);
  // The assembler's only assembler module is worn out, and three drones have nothing but an engine
  sim.drones.find(d => d.identity === 'assembler')!.modules.find(m => m.type === 'assembler')!.condition = 0;
  for (let i = 0; i < 3; i++) (sim as unknown as { addDrone(...a: unknown[]): unknown }).addDrone('refiner:new', sim.world.arrival, ['engine'], 0, 100);
  const idle = 'async function company(me) { await me.wait(1000); }';
  const { runFleet } = await import('../src/fleet/host.ts');
  await runFleet(sim, idle, { newWorker: nodeWorker, timeLimit: 20000, onRound: () => { stats.update(); history.update(); } });
  stats.update(); history.update();
  const found = new Map(findings(sim, history, stats.rows).map(f => [f.id, f]));
  const none = found.get('no-assembler');
  assert.ok(none && none.severity === 'serious' && none.day === 0, 'no working assembler from the first day');
  assert.ok(none.links.some(l => l.kind === 'library' && l.need === 'no assembler'), 'and points at the library');
  const empty = found.get('empty');
  assert.ok(empty && /3 drones with nothing to work with/.test(empty.title) && /3 refiner/.test(empty.detail), empty?.detail);
});
