import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FIRST_LANDING, Sim } from '../src/engine/index.ts';
import { runFleet, type RunReport } from '../src/fleet/host.ts';
import { nodeWorker } from '../src/fleet/node.ts';

const bootstrap = readFileSync(new URL('./programs/bootstrap.js', import.meta.url), 'utf8');

// Every drone runs company(me). Older test programs define one drone(me) for every drone, or a
// function for each kind of drone: company(me) calls drone(me), or the function its identity names
const ROLES = ['explorer', 'miner', 'refiner', 'manufacturer', 'assembler', 'transporter'];
const asRoles = (src: string) => /async function company\b|function company\b/.test(src) ? src
  : /async function drone\b/.test(src) ? src + '\nasync function company(me) { return drone(me); }'
  : ROLES.some(r => new RegExp(`function ${r}\\b`).test(src))
    ? src + `\nconst JOBS_ = { ${ROLES.filter(r => new RegExp(`function ${r}\\b`).test(src)).join(', ')} };\nasync function company(me) { return JOBS_[me.identity.split(':')[0]](me); }`
    : src;

const run = async (source: string, { seed = 'fleet', days = 3, timeLimit = 2000 } = {}) => {
  const sim = new Sim({ seed, scenario: FIRST_LANDING, days });
  const report = await runFleet(sim, asRoles(source), { newWorker: nodeWorker, timeLimit });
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
async function explorer(me) { const x = null; x.foo = 1; }
async function refiner(me) { }
async function assembler(me) { me.wait(1); await me.wait(2); }
async function transporter(me) { await new Promise(() => {}); }
async function manufacturer(me) { await me.wait(1); await others[0].wait(1); }
async function miner(me) { others.push(me); await me.mine('ice'); }
const others = [];
`);
  assert.equal(report.ended, 'time');
  assert.match(whyOf(report, 0), /TypeError: Cannot set properties of null.*\(line 2\)/);
  assert.match(whyOf(report, 4), /is an await missing, on the action before this one\? \(line 4\)/);
  assert.match(whyOf(report, 5), /waiting for something that is not an action/);
  // `others` is each drone's own list, so the manufacturer's is empty: drones can't reach each other
  assert.match(whyOf(report, 3), /Cannot read properties of undefined \(reading 'wait'\) \(line 6\)/);
  // A function that returns without acting is called again a game minute later: no mistake
  assert.equal(whyOf(report, 2), '');
  assert.equal(report.stopped.length, 4);
  assert.ok(sim.drones[1].has('ice') > 0, 'the miner carried on');
  assert.ok(sim.events.some(e => e.kind === 'stopped' && e.drone === 0));
});

test('a missing await is reported for every drone, even the last of a round to act (#94)', async () => {
  // Each drone starts an action, then another without awaiting the first: the mistake comes after the
  // round has answered for the last drone, and must still be reported (it used to go unreported)
  const { report } = await run(`
async function company(me) {
  me.mine('ice');
  me.log('started mining');
  me.mine('ice');
}`, { days: 1 });
  assert.equal(report.stopped.length, 6, JSON.stringify(report.stopped));
  for (const s of report.stopped) assert.match(s.why, /is an await missing, on the action before this one\? \(line 5\)/);
  assert.equal(report.logs.filter(l => l.text === 'started mining').length, 6, 'their logs are kept too');
});

test('every drone runs company(me), called again each time it returns; its identity is only text (#5)', async () => {
  const source = `
// One step a call: it is called again, and its variables outside the function last
let calls = 0;
async function company(me) {
  calls++;
  if (me.identity === 'assembler') {
    await me.launch('digger:ice', 100);
    while (true) await me.wait(24);
  }
  if (me.identity === 'digger:ice') { me.log('new drone, step', calls, me.identity.split(':')[1]); await me.wait(24); return; }
  if (me.identity === 'miner') { await me.mine('ice'); return; }
  await me.wait(24);
}
`;
  const sim = new Sim({ seed: 'fleet', scenario: FIRST_LANDING, days: 3 });
  sim.drones[4].add('hull kit', 1);
  const report = await runFleet(sim, source, { newWorker: nodeWorker, timeLimit: 2000 });
  assert.equal(report.why, undefined);
  const lines = report.logs.map(l => l.text);
  assert.ok(sim.drones.some(d => d.identity === 'digger:ice'), 'a drone launched as digger:ice: any identity will do');
  assert.ok(lines.some(t => t === 'new drone, step 1 ice'), 'it runs company(me) and reads its identity');
  assert.ok(sim.drones[1].has('ice') >= 2, 'the first miner mined again and again');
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
  assert.match((await run('const x = 1;')).report.why!, /the program has no company function, which every drone of the company runs: add async function company\(me\)/);
  assert.match((await run('async function drone(me) { if ( }')).report.why!, /the program has an error: SyntaxError/);
  const sync = await run('function company(me) { }');
  assert.match(whyOf(sync.report, 0), /company must be an async function/);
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

test('drones see prices everywhere, and day and week bars of past trades', async () => {
  const source = `async function drone(me) {
    if (me.identity === 'miner') {
      while (me.has('ice') < 40) await me.mine('ice');
      await me.offer('ice', 3);
      await me.wait(30);
      await me.cancel(me.orders.find(o => o.good === 'ice').id);
      await me.offer('ice', 5);
      while (true) await me.wait(24);
    }
    if (me.identity === 'refiner') {
      while (me.bestOffer('ice') !== 3) await me.wait(1);     // the miner's first offer, on day 0
      await me.buy('ice', 4, 3);
      await me.wait(1);
      await me.buy('ice', 2, 3);
      while (me.bestOffer('ice') !== 5) await me.wait(1);     // the miner's new price, on day 1
      await me.buy('ice', 3, 5);
      await me.wait(8 * 24 - me.time / 60 + 1);
      await me.buy('ice', 1, 5);
      await me.bid('fuel', 2, 10);
      const say = (k, v) => console.log(k + ' ' + JSON.stringify(v));
      say('daily', me.daily('ice')); say('weekly', me.weekly('ice')); say('here', me.prices('ice'));
      while (true) await me.wait(24);
    }
    if (me.identity === 'transporter') {
      const there = world.bodies.filter(b => b.id !== me.place).sort((a, b) => world.distance(me.place, a.id) - world.distance(me.place, b.id))[0];
      await me.travel(there.id);
      await me.wait(9 * 24 - me.time / 60);
      const say = (k, v) => console.log(k + ' ' + JSON.stringify(v));
      say('ice', me.prices('ice')); say('buy', me.whereToBuy('ice')); say('sell', me.whereToSell('fuel'));
      say('home', me.daily('ice', world.arrival)); say('weeks', me.weekly('ice', world.arrival)); say('local', me.daily('ice'));
      say('arrival', world.arrival);
      while (true) await me.wait(24);
    }
    while (true) await me.wait(24);
  }`;
  const { report } = await run(source, { days: 10 });
  assert.deepEqual(report.stopped, []);
  const line = (d: number) => Object.fromEntries(report.logs.filter(l => l.drone === d)
    .map(l => { const i = l.text.indexOf(' '); return [l.text.slice(0, i), JSON.parse(l.text.slice(i + 1))]; }));
  const refiner = line(2), transporter = line(5);
  const day = (b: { day: number; units: number; average: number; low: number; high: number; first: number; last: number }) =>
    [b.day, b.units, b.average, b.low, b.high, b.first, b.last];
  assert.deepEqual(refiner.daily.map(day), [[8, 1, 5, 5, 5, 5, 5], [1, 3, 5, 5, 5, 5, 5], [0, 6, 3, 3, 3, 3, 3]], 'newest first, days without trades left out');
  assert.deepEqual(refiner.weekly.map(day), [[7, 1, 5, 5, 5, 5, 5], [0, 9, 3.67, 3, 5, 3, 5]]);
  assert.equal(refiner.here[0].ask, 5);
  assert.equal(refiner.here[0].ago, 0, 'live where it is');
  // From another body: the prices at home, and its bars
  const home = transporter.arrival;
  const ice = transporter.ice.find((p: { place: number }) => p.place === home);
  assert.equal(ice.ask, 5);
  assert.equal(ice.askUnits, refiner.here[0].askUnits, 'what the miner has left');
  assert.ok(ice.ago >= 0 && ice.ago < 60, 'at most an hour old');
  assert.equal(transporter.buy[0].place, home);
  assert.deepEqual([transporter.sell[0].place, transporter.sell[0].bid, transporter.sell[0].bidUnits], [home, 2, 10]);
  assert.deepEqual(transporter.home.map(day), refiner.daily.map(day));
  assert.deepEqual(transporter.weeks.map(day), refiner.weekly.map(day));
  assert.deepEqual(transporter.local, [], 'nothing traded where it is');
});

test('drones share nothing but the market: each has its own variables, and nothing global can carry a message', async () => {
  const source = `
let mine = 0;                     // each drone's own
const notes = [];
async function drone(me) {
  const said = me.identity === 'explorer';
  const tries = {
    variable: () => { if (said) mine = 42; return mine === 42; },
    list: () => { if (said) notes.push('hi'); return notes.length > 0; },
    globalThis: () => { if (said) globalThis.note = 'hi'; return typeof globalThis === 'object' && globalThis.note === 'hi'; },
    prototype: () => { if (said) Array.prototype.note = 'hi'; return [].note === 'hi'; },
    objectProto: () => { if (said) Object.prototype.note = 'hi'; return ({}).note === 'hi'; },
    math: () => { if (said) Math.note = 'hi'; return Math.note === 'hi'; },
    world: () => { if (said) world.bodies[0].note = 'hi'; return world.bodies[0].note === 'hi'; },
    worldRules: () => { if (said) world.rules.note = 'hi'; return world.rules.note === 'hi'; },
    me: () => { if (said) Object.getPrototypeOf(me).note = 'hi'; return me.note === 'hi'; },
    market: () => { const t = me.trades(); if (said && t[0]) t[0].note = 'hi'; return !!t[0] && t[0].note === 'hi'; },
    newFunction: () => { if (said) (function () {}).constructor('return this')().note = 'hi'; return false; },
    asyncFunction: () => { if (said) (async function () {}).constructor('return this'); return false; },
    evaluate: () => { if (said) eval('1'); return false; },
    process: () => typeof process !== 'undefined' || typeof self !== 'undefined' || typeof require !== 'undefined',
  };
  const heard = [], blocked = [];
  for (const [name, f] of Object.entries(tries)) {
    try { if (f()) heard.push(name); } catch (e) { blocked.push(name); }
  }
  console.log(JSON.stringify({ heard, blocked, random: Math.random() }));
  while (true) await me.wait(24);
}`;
  const { report } = await run(source, { days: 1 });
  assert.deepEqual(report.stopped, []);
  const lines = new Map(report.logs.map(l => [l.drone, JSON.parse(l.text)]));
  const explorer = lines.get(0), miner = lines.get(1);
  // The explorer sees only its own variables
  assert.deepEqual(explorer.heard, ['variable', 'list']);
  for (const name of ['globalThis', 'prototype', 'objectProto', 'math', 'world', 'worldRules', 'me', 'newFunction', 'asyncFunction', 'evaluate'])
    assert.ok(explorer.blocked.includes(name), `${name} is refused`);
  // ...and the others hear nothing of it
  for (const [drone, l] of lines) if (drone !== 0) assert.deepEqual(l.heard, [], `drone ${drone} heard ${l.heard}`);
  assert.notEqual(explorer.random, miner.random, 'each drone has its own random numbers');
});
