// How fast the engine runs actions, without a program worker:
// node tools/engine-speed.ts [drones] [days]
import { Sim, run, type Scenario } from '../src/engine/index.ts';

const drones = +(process.argv[2] ?? 10000), days = +(process.argv[3] ?? 30);
const scenario: Scenario = { name: 'speed', days,
  fleet: Array.from({ length: drones }, (_, i) => ({ identity: `d${i}`, modules: ['engine', 'mining bot', 'refinery', 'cargo pod'], fuel: 50, credits: 10 })) };
const sim = new Sim({ seed: 'speed', scenario });
// Every drone mines ice, refines it when its hold is full, and starts over
let actions = 0;
const t0 = performance.now();
run(sim, (wakes, s) => {
  for (const { drone: d } of wakes) {
    actions++;
    if (d.has('water') >= 10) s.act(d.id, { type: 'make', recipe: 'fuel', batches: Math.floor(d.has('water') / 10) });
    else if (d.has('ice') >= 10 && d.holdFree < 10) s.act(d.id, { type: 'make', recipe: 'water', batches: Math.floor(d.has('ice') / 10) });
    else if (d.has('fuel') > 0 && d.holdFree < 20) s.act(d.id, { type: 'wait', minutes: 600 });
    else s.act(d.id, { type: 'mine', ore: 'ice' });
  }
});
const ms = performance.now() - t0;
console.log(`${drones} drones, ${days} game days: ${actions.toLocaleString()} actions in ${ms.toFixed(0)} ms, ` +
  `${(1000 * ms / actions).toFixed(2)} us an action, ${Math.round(actions / ms * 1000).toLocaleString()} a second`);
