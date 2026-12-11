// A company's worker (issue #1): runs one company's JavaScript program, in
// its own Web Worker (browser) or worker thread (Node). It receives a batch
// of drones whose actions have finished, with their results, resumes them,
// and replies with each one's next action.
//
// Two styles of drone program:
//   await:     async function drone(me) { ... await me.mine() ... }
//   generator: function* drone(me) { ... yield me.mine() ... }
const port = typeof self === 'undefined' ? (await import('node:worker_threads')).parentPort : self;
const send = (msg, transfer) => port.postMessage(msg, transfer);

let style, program, drones = [null];
let out, waiting = 0, batchDone = null, errors = [];

// Actions. In the await style an action records itself in the batch's reply
// and returns a promise the next batch settles. Starting a second action
// before the first is finished is a mistake (a missing await): it is caught.
class Drone {
  constructor(id) { this.id = id; this.slot = -1; this.resolve = null; }
  act(kind, arg) {
    if (style === 'generator') return [kind, arg];
    if (this.resolve || this.slot < 0)
      throw new Error('it started an action before its last one finished: is an await missing?');
    out[2 * this.slot] = kind; out[2 * this.slot + 1] = arg;
    this.slot = -1;
    if (--waiting === 0) batchDone();
    return new Promise(r => { this.resolve = r; });
  }
  mine() { return this.act(1, 0); }
  travel(to) { return this.act(2, to); }
  sell(n) { return this.act(3, n); }
}

function start(d) {
  if (style === 'generator') { d.gen = program(d); return; }
  program(d).then(
    () => fail(d, `drone ${d.id}'s program ended`),
    e => fail(d, `drone ${d.id}: ${e && e.message || e}`));
}

function fail(d, message) {
  errors.push(message);
  if (d.slot >= 0) { out[2 * d.slot] = 0; d.slot = -1; if (--waiting === 0) batchDone(); }
}

async function step(ids, results, n) {
  out = new Int32Array(2 * n);
  if (style === 'generator') {
    for (let i = 0; i < n; i++) {
      const [kind, arg] = drones[ids[i]].gen.next(results[i]).value;
      out[2 * i] = kind; out[2 * i + 1] = arg;
    }
    return;
  }
  waiting = n;
  const done = new Promise(r => { batchDone = r; });
  for (let i = 0; i < n; i++) {
    const d = drones[ids[i]], resolve = d.resolve;
    d.slot = i; d.resolve = null;
    resolve(results[i]);
  }
  // Every drone runs to its next action in microtasks. One that awaited
  // something other than an action is still waiting after them: report it.
  await Promise.race([done, new Promise(r => setTimeout(r, 0))]);
  if (waiting > 0) for (let i = 0; i < n; i++) {
    const d = drones[ids[i]];
    if (d.slot >= 0) fail(d, `drone ${d.id} is waiting for something that is not an action`);
  }
}

async function spawn(n) {
  for (let i = 0; i < n; i++) {
    const d = new Drone(drones.length);
    drones.push(d);
    if (style === 'generator') { start(d); d.gen.next(); continue; }
    // The first action is discarded: run each drone to it
    out = new Int32Array(2); waiting = 1; d.slot = 0;
    const done = new Promise(r => { batchDone = r; });
    start(d);
    await done;
  }
}

async function handle(m) {
  if (m.type === 'init') {
    style = m.style;
    program = new Function('THINK', 'QUERIES', 'query', `${m.source}\nreturn drone;`)(m.think, m.queries, k => k * 3 + 1);
    send({ type: 'ready' });
  } else if (m.type === 'spawn') {
    await spawn(m.n);
    send({ type: 'spawned' });
  } else if (m.type === 'step') {
    await step(m.ids, m.results, m.n);
    send({ type: 'out', out, errors: errors.length ? errors.splice(0) : null }, [out.buffer]);
  }
}
if (port.on) port.on('message', handle);           // Node
else port.onmessage = e => handle(e.data);         // browser
