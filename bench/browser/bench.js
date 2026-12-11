// The benchmark in a browser: same engine and adapters as run.js
import { runBench } from '../engine.js';
import * as js from '../runtimes/js.js';
import * as wasmoonRaw from '../runtimes/wasmoon-raw.js';
import * as pyodide from '../runtimes/pyodide.js';
import * as luahost from '../runtimes/luahost.js';
import LuaHost from '../lua-host/luahost.mjs';
import { loadPyodide } from '../node_modules/pyodide/pyodide.mjs';

const log = document.getElementById('log');
const params = new URLSearchParams(location.search);
const quick = params.has('quick');
const sources = {
  lua: await (await fetch('scripts/drone.lua')).text(),
  py: await (await fetch('scripts/drone.py')).text(),
};
const makers = {
  js: () => js.create(),
  'lua-host': () => luahost.create(LuaHost),
  'lua-host-metered': () => luahost.create(LuaHost, { metered: true, name: 'lua-host-metered' }),
  'lua-wasm-raw': () => wasmoonRaw.create(new URL('../node_modules/wasmoon/dist/glue.wasm', import.meta.url).href),
  python: () => pyodide.create(() => loadPyodide({ indexURL: new URL('../node_modules/pyodide/', import.meta.url).href })),
};
const runtimes = params.get('runtimes')?.split(',') ?? Object.keys(makers);
const rows = [];
log.textContent = navigator.userAgent + '\n';
for (const rt of runtimes)
  for (const drones of quick ? [1000] : [100, 1000, 10000])
    for (const [think, queries] of [[0, 0], [0, 4], [1, 0], [1, 4]]) {
      const r = await runBench(makers[rt](), { drones, think, queries, sources });
      rows.push({ runtime: rt, ...r });
      log.textContent += `${rt.padEnd(16)} drones ${String(r.drones).padStart(6)}  think ${think ? 'medium' : 'light '}  queries ${queries}  ` +
        `${r.usPerDecision.toFixed(2).padStart(6)} us/decision  ${Math.round(r.decisions / r.runMs * 1000).toLocaleString().padStart(10)} decisions/s  init ${r.initMs.toFixed(0)} ms\n`;
      await new Promise(res => setTimeout(res, 0));
    }
log.textContent += 'Done.\n';
window.benchResults = rows;
