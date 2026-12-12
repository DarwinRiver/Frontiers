// The playing balance check (#6): runs a fleet program through a whole game
// and reports how the colony did, every few days: working drones (hull not
// worn out), drones launched, trade, prices, where the money is, and what is
// running out.
// node tools/balance.ts [program.js] [days] [seeds...]
import { readFileSync } from 'node:fs';
import { FIRST_LANDING, Sim, type Good } from '../src/engine/index.ts';
import { runFleet } from '../src/fleet/host.ts';
import { nodeWorker } from '../src/fleet/node.ts';
import { Scorer } from '../src/run/score.ts';
import { RunStats } from '../src/run/stats.ts';

const args = process.argv.slice(2);
const file = args[0] ?? new URL('../test/programs/growth.js', import.meta.url).pathname;
const days = Number(args[1] ?? 90);
const seeds = args.length > 2 ? args.slice(2) : ['1', '2', '3'];
const every = Math.max(1, Math.round(days / 9));
const source = readFileSync(file, 'utf8');

const role = (identity: string) => identity.split(':')[0];
const pad = (x: unknown, n: number) => String(x).padStart(n);
const GOODS: Good[] = ['ice', 'ferrite', 'fuel', 'metal', 'plate', 'circuit'];

for (const seed of seeds) {
  const sim = new Sim({ seed, scenario: FIRST_LANDING, days });
  const home = sim.world.bodies[sim.world.arrival];
  console.log(`\nSeed ${seed}: ${sim.world.star}, ${sim.world.bodies.length} bodies; arrival ${home.name}: ` +
    home.deposits.map(d => `${d.ore} ${d.reserve} (+${d.refillPerDay}/day)`).join(', '));
  console.log(`${pad('day', 4)} ${pad('working', 7)} ${pad('launch', 6)}  ${pad('trades/d', 8)} ${pad('cr/day', 7)}  prices ${GOODS.map(g => pad(g.slice(0, 5), 6)).join('')}  ` +
    `${pad('home ice', 8)} ${pad('ferrite', 7)}  money by role`);
  const stats = new RunStats(sim), scorer = new Scorer(sim, stats);
  let next = every, lastTrades = 0, lastVolume = 0, lastDay = 0;
  const report = (day: number) => {
    const m = sim.market.stats;
    const span = Math.max(1, day - lastDay);
    const byRole = new Map<string, number>(), count = new Map<string, number>();
    for (const d of sim.drones) {
      byRole.set(role(d.identity), (byRole.get(role(d.identity)) ?? 0) + d.cents / 100);
      count.set(role(d.identity), (count.get(role(d.identity)) ?? 0) + 1);
    }
    const reserve = (ore: string) => Math.round(home.deposits.find(d => d.ore === ore)?.reserve ?? 0);
    const working = sim.drones.filter(d => d.hull > 0).length;
    console.log(`${pad(day, 4)} ${pad(working, 7)} ${pad(sim.stats.launched, 6)}  ${pad(((m.trades - lastTrades) / span).toFixed(0), 8)} ` +
      `${pad(((m.volume - lastVolume) / 100 / span).toFixed(0), 7)}  prices ${GOODS.map(g => pad(m.lastPrice[g] !== undefined ? (m.lastPrice[g] / 100).toFixed(2) : '-', 6)).join('')}  ` +
      `${pad(reserve('ice'), 8)} ${pad(reserve('ferrite'), 7)}  ` +
      [...byRole].sort((a, b) => b[1] - a[1]).map(([r, c]) => `${r} ${count.get(r)}:${c.toFixed(0)}`).join(' '));
    lastTrades = m.trades; lastVolume = m.volume; lastDay = day;
  };
  const r = await runFleet(sim, source, {
    newWorker: nodeWorker, timeLimit: 10000,
    onRound: () => { stats.update(); scorer.update(); while (sim.time >= next * 1440) { report(next); next += every; } },
  });
  if (lastDay < days) report(days);
  const stranded = sim.drones.filter(d => d.fuel === 0 && d.place !== sim.world.arrival).length;
  const made = Object.entries(sim.stats.made).map(([g, n]) => `${g} ${n}`).join(', ');
  console.log(`ended: ${r.ended}${r.why ? ` (${r.why})` : ''}; ${r.decisions} decisions in ${(r.ms / 1000).toFixed(1)} s; ` +
    `${r.stopped.length} drones stopped; ${stranded} stranded away from home without fuel`);
  console.log(`made: ${made}`);
  console.log(`surveys: ${sim.stats.surveys} made, ${sim.market.stats.surveysSold} sold; money supply ${(sim.moneySupply / 100).toFixed(0)}`);
  stats.update(); scorer.update();
  const card = scorer.card();
  const day = (t: number) => `day ${(t / 1440 + 1).toFixed(0)}`;
  console.log(`score: ${card.total}; milestones ` + card.milestones.filter(m => m.time !== undefined).map(m => `${m.id} ${m.points} (${day(m.time!)})`).join(', '));
  console.log('  records ' + card.records.map(x => `${x.id} ${x.points} (${x.shown})`).join(', '));
  for (const s of r.stopped.slice(0, 3)) console.log(`  stopped: drone ${s.drone} on day ${(s.time / 1440).toFixed(1)}: ${s.why}`);
}
