// The benchmark engine (issue #1): a minimal event-driven world in plain
// JavaScript. Drones run in a scripting runtime (an adapter); the engine
// keeps every drone's pending action on a timing wheel and, each tick,
// wakes the drones whose actions have finished, one call per company
// (batched) or one call per drone (unbatched).

const WHEEL = 256;                     // longer than any action
const duration = (kind, id) => kind === 1 ? 40 + (id * 7) % 40 : kind === 2 ? 120 : 10;
const outcome = (kind, arg) => kind === 1 ? 5 : kind === 3 ? arg * 100 : 1;

export async function runBench(adapter, { drones, companies = 4, ticks = 3000, think = 0, queries = 0, batched = true, window = 1, sources }) {
  const per = Math.ceil(drones / companies);
  const t0 = performance.now();
  await adapter.init({ companies, think, queries, sources });
  const t1 = performance.now();
  if (adapter.async) await Promise.all(Array.from({ length: companies }, (_, c) => adapter.spawn(c, per)));
  else for (let c = 0; c < companies; c++) adapter.spawn(c, per);
  const t2 = performance.now();

  // The timing wheel: each slot is a list of (company, drone) pairs, packed
  // as company * 2^20 + id. Each drone's waiting result is kept per company.
  const wheel = Array.from({ length: WHEEL }, () => []);
  const pending = Array.from({ length: companies }, () => new Int32Array(per + 1));
  for (let c = 0; c < companies; c++)
    for (let id = 1; id <= per; id++) { pending[c][id] = 5; wheel[1 + id % 50].push(c * 1048576 + id); }

  const ids = Array.from({ length: companies }, () => new Int32Array(per));
  const results = Array.from({ length: companies }, () => new Int32Array(per));
  const counts = new Int32Array(companies);
  const out = new Int32Array(2 * per);
  let decisions = 0, calls = 0, maxBatch = 0;

  // Each round wakes the drones whose actions finished in the last `window`
  // ticks (1: every tick). A worker runtime (adapter.async) gets every
  // company's batch at once and they run side by side.
  for (let start = 1; start <= ticks; start += window) {
    const now = Math.min(start + window - 1, ticks);
    counts.fill(0);
    let any = false;
    for (let t = start; t <= now; t++) {
      const slot = wheel[t % WHEEL];
      if (slot.length === 0) continue;
      wheel[t % WHEEL] = [];
      any = true;
      for (const packed of slot) {
        const c = packed >>> 20, id = packed & 1048575, k = counts[c]++;
        ids[c][k] = id; results[c][k] = pending[c][id];
      }
    }
    if (!any) continue;
    let outs;
    if (adapter.async) {
      outs = await Promise.all(Array.from({ length: companies }, (_, c) =>
        counts[c] ? adapter.step(c, ids[c], results[c], counts[c]) : null));
      calls += outs.filter(Boolean).length;
    }
    for (let c = 0; c < companies; c++) {
      const n = counts[c];
      if (n === 0) continue;
      let o = out;
      if (adapter.async) o = outs[c];
      else if (batched) { adapter.step(c, ids[c], results[c], n, out); calls++; }
      else for (let i = 0; i < n; i++) {
        const packed = adapter.wake(c, ids[c][i], results[c][i]);
        out[2 * i] = Math.floor(packed / 65536); out[2 * i + 1] = packed % 65536; calls++;
      }
      if (n > maxBatch) maxBatch = n;
      for (let i = 0; i < n; i++) {
        const id = ids[c][i], kind = o[2 * i], arg = o[2 * i + 1];
        if (kind === 0) throw new Error(adapter.lastError?.() ?? 'a drone failed');
        pending[c][id] = outcome(kind, arg);
        wheel[(now + duration(kind, id)) % WHEEL].push(c * 1048576 + id);
      }
      decisions += n;
    }
  }
  const t3 = performance.now();
  if (adapter.close) await adapter.close();
  const runMs = t3 - t2;
  return {
    drones: per * companies, ticks, think, queries, batched, window,
    initMs: t1 - t0, spawnMs: t2 - t1, runMs, decisions, calls, maxBatch,
    usPerDecision: 1000 * runMs / decisions,
    ticksPerSec: 1000 * ticks / runMs,
  };
}
