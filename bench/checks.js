// Checks that mistakes in a JavaScript drone program are caught and
// explained (issue #1): node checks.js
import { Worker } from 'node:worker_threads';
import { runBench } from './engine.js';
import * as jsWorkers from './runtimes/js-workers.js';

const nodeWorker = url => {
  const w = new Worker(url);
  return { post: (m, t) => w.postMessage(m, t), onMessage: fn => w.on('message', fn), terminate: () => w.terminate() };
};
const programs = {
  'missing await': `async function drone(me) {
  while (true) { me.mine(); await me.travel(1); }
}`,
  'waits for something else': `async function drone(me) {
  await me.mine();
  await new Promise(r => setTimeout(r, 5));
  while (true) await me.mine();
}`,
  'endless loop': `async function drone(me) {
  await me.mine();
  if (me.id === 3) while (true) {}
  while (true) await me.mine();
}`,
  'program ends': `async function drone(me) { await me.mine(); }`,
  'throws': `async function drone(me) { await me.mine(); me.cargo.size += 1; }`,
};
for (const [label, source] of Object.entries(programs)) {
  const t = performance.now();
  try {
    await runBench(jsWorkers.create(nodeWorker, { timeLimit: 500 }), { drones: 8, companies: 1, ticks: 300, sources: { jsAwait: source } });
    console.log(`${label}: not caught`);
  } catch (e) {
    console.log(`${label}: ${e.message} (${Math.round(performance.now() - t)} ms)`);
  }
}
process.exit(0);
