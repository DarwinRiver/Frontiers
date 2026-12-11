// Runs the benchmark in Node: node run.js [runtime ...] [--quick]
import { readFileSync } from 'node:fs';
import { loadPyodide } from 'pyodide';
import { runBench } from './engine.js';
import * as js from './runtimes/js.js';
import * as wasmoon from './runtimes/wasmoon.js';
import * as wasmoonRaw from './runtimes/wasmoon-raw.js';
import * as fengari from './runtimes/fengari.js';
import * as pyodide from './runtimes/pyodide.js';
import * as luahost from './runtimes/luahost.js';
import LuaHost from './lua-host/luahost.mjs';
import LuaHostJsLongjmp from './lua-host/luahost-jslongjmp.mjs';

const sources = {
  lua: readFileSync(new URL('./scripts/drone.lua', import.meta.url), 'utf8'),
  py: readFileSync(new URL('./scripts/drone.py', import.meta.url), 'utf8'),
};
const makers = { js: () => js.create(), 'lua-wasm': () => wasmoon.create(), 'lua-wasm-raw': () => wasmoonRaw.create(), 'lua-js': () => fengari.create(), python: () => pyodide.create(loadPyodide),
  'lua-host': () => luahost.create(LuaHost),
  'lua-host-metered': () => luahost.create(LuaHost, { metered: true, name: 'lua-host-metered' }),
  'lua-host-jslj': () => luahost.create(LuaHostJsLongjmp, { name: 'lua-host-jslj' }) };
const args = process.argv.slice(2);
const quick = args.includes('--quick');
const chosen = args.filter(a => !a.startsWith('--'));
const runtimes = chosen.length ? chosen : Object.keys(makers);

const cases = [];
for (const drones of quick ? [1000] : [100, 1000, 10000])
  for (const [think, queries] of [[0, 0], [0, 4], [1, 0], [1, 4]])
    cases.push({ drones, think, queries, batched: true });
for (const drones of [1000]) cases.push({ drones, think: 0, queries: 0, batched: false });

const rows = [];
for (const rt of runtimes) for (const cs of cases) {
  const r = await runBench(makers[rt](), { ...cs, sources });
  const row = { runtime: rt, ...r };
  rows.push(row);
  console.log(`${rt.padEnd(16)} drones ${String(r.drones).padStart(6)}  think ${r.think ? 'medium' : 'light '}  queries ${r.queries}  ${r.batched ? 'batched  ' : 'unbatched'}  ` +
    `${r.usPerDecision.toFixed(2).padStart(7)} us/decision  ${Math.round(r.decisions / r.runMs * 1000).toLocaleString().padStart(11)} decisions/s  ` +
    `init ${r.initMs.toFixed(0)} ms  spawn ${r.spawnMs.toFixed(1)} ms`);
}
if (args.includes('--json')) console.log(JSON.stringify(rows));
