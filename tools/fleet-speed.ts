// End-to-end speed (#5): the engine, the round messages and the fleet
// worker together. N drones at the arrival mine, trade and look at the market
// (a crowd this size soon empties the ice, and waits).
// node tools/fleet-speed.ts [drones] [days]
import { Sim, type Scenario } from '../src/engine/index.ts';
import { runFleet } from '../src/fleet/host.ts';
import { nodeWorker } from '../src/fleet/node.ts';

const n = Number(process.argv[2] ?? 1000), days = Number(process.argv[3] ?? 10);
const scenario: Scenario = { name: 'crowd', days, fleet: Array.from({ length: n }, (_, i) => ({
  identity: i % 2 ? 'miner' : 'trader', modules: ['engine', 'mining bot', 'cargo pod'], fuel: 50, credits: 1000 })) };
const source = `async function drone(me) {
  while (true) {
    if (me.identity === 'miner') {
      if (me.has('ice') < 50) { const r = await me.mine('ice'); if (!r.ok) await me.wait(12); }
      else if (!me.orders.length) await me.offer('ice', 1 + (me.id % 7) / 10, 10);
      else await me.wait(2);
    } else {
      const best = me.bestOffer('ice');
      if (me.has('ice') > 150) await me.wait(6);
      else if (best !== null && best < 1.5) await me.buy('ice', 20, 1.5);
      else await me.wait(1);
    }
  }
}
async function company(me) { return drone(me); }`;
const sim = new Sim({ seed: 'speed', scenario, days });
const r = await runFleet(sim, source, { newWorker: nodeWorker, timeLimit: 10000 });
console.log(`${n} drones, ${days} game days: ${r.ended}${r.why ? ' (' + r.why + ')' : ''}, ${r.decisions} decisions in ${r.rounds} rounds, ` +
  `${r.ms.toFixed(0)} ms: ${(r.ms * 1000 / r.decisions).toFixed(1)} us a decision, ${sim.market.stats.trades} trades`);
