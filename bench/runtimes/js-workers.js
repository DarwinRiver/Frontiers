// JavaScript drones, one Web Worker (browser) or worker thread (Node) per
// company (runtimes/company-worker.js). Each round the engine posts every
// company's batch at once; the workers run side by side.
// newWorker(url) returns { post(msg, transfer), onMessage(fn), terminate() }.
// A company whose batch takes longer than timeLimit ms (an endless loop) has
// its worker stopped: its drones are lost, and the others carry on.
export function create(newWorker, { style = 'await', name = `js-workers-${style}`, timeLimit = 2000 } = {}) {
  let workers = [], lastError = null;
  const request = (w, msg, transfer) => new Promise(resolve => { w.queue.push(resolve); w.post(msg, transfer); });
  return {
    name, async: true,
    async init({ companies, think, queries, sources }) {
      const source = style === 'await' ? sources.jsAwait : sources.jsGenerator;
      for (let c = 0; c < companies; c++) {
        const w = newWorker(new URL('./company-worker.js', import.meta.url));
        w.queue = [];
        w.onMessage(m => w.queue.shift()(m));
        workers.push(w);
      }
      await Promise.all(workers.map(w => request(w, { type: 'init', style, source, think, queries })));
    },
    spawn(c, n) { return request(workers[c], { type: 'spawn', n }); },
    async step(c, ids, results, n) {
      let timer;
      const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(
        `company ${c + 1} stopped: its drones took longer than ${timeLimit} ms to decide (an endless loop?)`)), timeLimit); });
      let m;
      try { m = await Promise.race([request(workers[c], { type: 'step', ids: ids.slice(0, n), results: results.slice(0, n), n }), late]); }
      catch (e) { workers[c].terminate(); throw e; }
      finally { clearTimeout(timer); }
      if (m.errors) lastError = m.errors[0];
      return m.out;
    },
    lastError: () => lastError,
    async close() { await Promise.all(workers.map(w => w.terminate())); },
  };
}
