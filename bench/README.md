# Runtime speed benchmark (issue #1)

Which scripting language can run thousands of company drones in a browser fast enough? This folder runs the same drone program in five runtimes, under the same engine, and times it.

## The test

- **The engine** (`engine.js`) is a small event-driven world in plain JavaScript. Each drone's current action finishes at a set tick on a timing wheel. Each tick, the engine wakes the drones whose actions have finished, in **one call per company** (batched). The unbatched mode makes one call per drone, for comparison.
- **The drone** (`scripts/drone.lua`, `drone.py`, `drone.js`, all with the same logic) is a coroutine: it thinks, then starts an action (mine, travel, sell) that pauses it until the engine has finished it. Mining takes 40–79 ticks, travel 120 and selling 10.
  - **light** thinking: a counter (about the Ex Machinis Maker's 11 instructions between actions).
  - **medium** thinking: scores 8 products against a price table and picks the best (Ex Machinis `score.lua`, about 370 Lua instructions).
  - **queries**: the engine questions (prices, cargo) a drone asks before each action, each a call from the script to JavaScript. 0 or 4.
- 4 companies, 3,000 ticks. A "decision" is one wake-up: resume a drone, let it think, get its next action. Timings include the engine.

## Runtimes

| Name | What it is |
|---|---|
| `js` | Plain JavaScript generators, in the engine's own thread: the baseline, and the floor |
| `js-workers-await` | JavaScript as a player would write it, `await me.mine()`, one Web Worker (or Node worker thread) per company (`runtimes/company-worker.js`) |
| `js-workers-generator` | The same with generators: `yield me.mine()` |
| `lua-host` | Lua 5.4 compiled to WebAssembly with our own C host (`lua-host/host.c`): one state per company, a coroutine per drone, the batch passed in WebAssembly memory, one call per batch |
| `lua-host-metered` | The same with an instruction count hook every 1,000 instructions (for fuel or a time limit) |
| `lua-host-jslj` | The same, built with Emscripten's older JavaScript-based setjmp/longjmp |
| `lua-wasm` | Lua 5.4 in WebAssembly through the wasmoon library, using its automatic conversions |
| `lua-wasm-raw` | wasmoon through its raw Lua C API calls |
| `lua-js` | Lua 5.3 written in JavaScript (fengari) |
| `python` | Python 3.12 in WebAssembly (Pyodide 0.27.7): one namespace per company, a generator per drone, the batch passed as typed arrays |

## Results

Intel Xeon 2.3 GHz (4 cores; the benchmark uses one), Node 22.23 and headless Chromium 158. Microseconds per decision, lower is better; batched; queries 0 unless noted.

### 10,000 drones

| Runtime | light | light, 4 queries | medium | medium, 4 queries | start-up |
|---|---|---|---|---|---|
| js (Chromium) | 0.07 | 0.07 | 0.13 | 0.13 | 0 ms |
| **lua-host (Chromium)** | **0.52** | **0.70** | **1.83** | **2.03** | **5 ms** |
| lua-host (Node) | 0.69 | 0.93 | 2.10 | 2.39 | 4 ms |
| lua-host-metered (Node, 1,000 drones) | 0.69 | 1.19 | 3.65 | 3.73 | 4 ms |
| lua-wasm-raw (Node) | 3.87 | 6.28 | 5.16 | 6.82 | 5 ms |
| lua-wasm, wasmoon defaults (Node, 1,000 drones) | 17.4 | 24.6 | 18.1 | 27.0 | 5 ms |
| lua-js, fengari (Node) | 7.61 | 9.48 | 22.5 | 24.0 | 3 ms |
| python (Chromium) | 0.90 | 1.94 | 4.45 | 6.03 | 900–1,300 ms |
| python (Node) | 0.97 | 2.34 | 5.34 | 6.97 | 1,000–1,200 ms |

### 100 drones (small batches)

| Runtime (Chromium) | light | medium |
|---|---|---|
| js | 0.84 | 0.43 |
| lua-host | 1.46 | 2.39 |
| python | 9.92 | 9.80 |

### Scaling (lua-host, Node, `node scale.js 100000`)

| | light | medium |
|---|---|---|
| 100,000 drones | 1.05 us a decision, 954,000 a second | 2.37 us, 422,000 a second |
| Memory | 1,160 bytes a drone (110 MB) | 1,230 bytes a drone (117 MB) |
| Making a drone | 1.6 us | 3.2 us |

## What it shows

1. **The custom Lua host is the one to use.** It is 2–5 times faster than Python on these workloads, and 5–25 times faster than wasmoon or fengari. It starts in 5 ms against Python's 1 s, and downloads 235 KB against Pyodide's several MB.
2. **The cost is in the crossings, not the thinking.** Lua's own work is cheap. wasmoon spends almost all its time converting values between JavaScript and WebAssembly (17 us a decision with its defaults, 0.7 with ours). So the engine/script interface must be designed for few crossings:
   - one call per company per tick, with the batch in shared memory;
   - world data a drone reads (prices, its cargo) put in Lua tables or WebAssembly memory, not fetched with a call per question. Each call to JavaScript costs about 0.05–0.1 us in lua-host and 0.3 us in Python.
3. **Batches must be big enough.** At 100 drones, with actions spread over ticks, few drones wake together, and the fixed cost of a call dominates (Python: 10 us a decision). The game could wake drones in short windows (every few ticks) rather than every tick, to make batches bigger.
4. **Python's thinking is slow.** Light decisions in Python, with large batches, come close to Lua (0.9 against 0.5 us), but 370 instructions of thinking costs Python about 3.5–4.5 us against Lua's 1.3. Company programs that plan (pricing, routing) will think more than this.
5. **Metering is affordable.** A count hook every 1,000 instructions adds about 60% to heavy thinking and nothing much to light. A simpler watchdog (a time limit per batch) would cost nothing.
6. **Sandboxing favours Lua.** The Lua host opens only base, coroutine, table, string and math, with a memory cap per company. Pyodide's Python can reach the whole browser through its `js` module, which matters when players load each other's cards.
7. **Memory is no limit.** About 1.2 KB a drone: 100,000 drones fit in about 120 MB.

## JavaScript in a worker per company

Player code can't run in the engine's own thread: it has to be sandboxed. Advolition gives each robot its own Web Worker with network and storage removed (`Code/src/sandbox.ts`). Frontiers would give each company a worker. Each round, the engine posts every company's batch at once and waits for all the replies, so the companies run side by side on separate cores.

Microseconds per decision; `window` is how many ticks of finished actions are woken together (1 = every tick).

| Runtime (Chromium) | 100 drones, window 1 | 100 drones, window 10 | 10,000 drones, window 1 | 10,000 drones, window 10 | start-up |
|---|---|---|---|---|---|
| js-workers-await, light | 30.9 | 9.8 | 1.04 | 0.31 | 15–25 ms |
| js-workers-await, medium | 27.9 | 8.2 | 0.94 | 0.40 | |
| js-workers-generator, light | 20.0 | 9.4 | 0.76 | 0.25 | 15–30 ms |
| js-workers-generator, medium | 22.7 | 9.0 | 0.80 | 0.36 | |
| lua-host, light | 2.12 | 1.27 | 0.54 | 0.43 | 5–25 ms |
| lua-host, medium | 3.84 | 2.68 | 1.82 | 1.91 | |

Node gives the same picture (`node run.js js-workers-await js-workers-generator lua-host --window=10`).

- **With many drones, JavaScript in workers is the fastest sandboxed option.** With 10,000 drones and a 10-tick window it takes 0.25–0.40 us a decision against Lua's 0.43–1.91. Thinking costs it almost nothing (the JIT compiles it), and the four companies run on separate cores.
- **With few drones, the trip to each worker dominates.** A round trip to a worker costs about 20–40 us whatever the batch size. At 100 drones that is 8–30 us a decision, against Lua's 1.3–3.8. It's still over 30,000 decisions a second, 300 per drone a second, so small economies aren't held back either. Windows of a few ticks cut it by three.
- **`await` costs about 30% more than generators** (a promise per action), and that's invisible next to the trips to the workers.

### One company per game (`--companies=1`)

With one company, everything goes to one worker: batches are four times bigger, but nothing runs side by side. Node, microseconds per decision, light / medium:

| | 100 drones, window 10 | 1,000 drones, window 10 | 10,000 drones, window 10 |
|---|---|---|---|
| js-workers-await | 5.7 / 5.8 | 0.88 / 0.90 | 0.51 / 0.52 |
| lua-host | 1.07 / 2.30 | 0.62 / 1.95 | 0.62 / 2.21 |
| js (engine and program in one thread) | 0.41 / 0.71 | 0.12 / 0.15 | 0.13 / 0.19 |

With no other company to protect, the engine could run in the same worker as the player's program (the `js` row): 3 to 40 times faster again. The cost is that a program could then change the engine, and so its own score.

### Mistakes in JavaScript drone programs (`node checks.js`)

| Mistake | What the player is told |
|---|---|
| `me.mine()` without `await`, then another action | drone 1: it started an action before its last one finished: is an await missing? |
| `await` on something that isn't an action | drone 1 is waiting for something that is not an action |
| An endless loop | company 1 stopped: its drones took longer than 500 ms to decide (an endless loop?) |
| The drone's function returns | drone 1's program ended |
| An error (`me.cargo.size += 1`) | drone 1: Cannot read properties of undefined (reading 'size') |

The endless loop is the one real loss: the only way to stop JavaScript is to stop its worker, so **the whole company is lost**, all its drones with it. The Lua host could stop the one drone and carry on. JavaScript also can't cap a company's memory.

## What that means for the game's speed

At about 500,000 medium decisions a second, an economy of 10,000 drones gets 50 decisions per drone a real second. If a typical action (a mining run, a short trip) takes a game hour, the simulation runs at about 2 game days a real second on one core, before the engine's own work (markets, events, charts) is added. Running companies in separate Web Workers could use more cores, but trades between companies then cross workers, so this should wait until it is needed.

## Running it

```bash
cd bench
npm install
node run.js                        # every runtime in Node (several minutes)
node run.js lua-host python --quick
node run.js js-workers-await lua-host --window=10
node checks.js                     # how mistakes in JavaScript drones are caught
node scale.js 100000 1             # 100,000 drones, medium thinking
node serve.js                      # then open http://localhost:8080/
node browser-run.cjs '?quick'      # or headless, with Playwright installed
node browser-run.cjs '?runtimes=js-workers-await,lua-host&window=10'
```

Rebuilding the Lua host needs [Emscripten](https://emscripten.org): `lua-host/build.sh`. The built `luahost.mjs` and `luahost.wasm` are committed, so the benchmark runs without it.
