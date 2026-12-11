// Scaling check: memory per drone and speed with many drones (lua-host)
// node scale.js [drones] [think]
import { readFileSync } from 'node:fs';
import { runBench } from './engine.js';
import * as luahost from './runtimes/luahost.js';
import LuaHost from './lua-host/luahost.mjs';
const sources = { lua: readFileSync(new URL('./scripts/drone.lua', import.meta.url), 'utf8') };
const drones = +(process.argv[2] || 100000), think = +(process.argv[3] || 0);
const ad = luahost.create(LuaHost);
let mem = 0;
const close = ad.close; ad.close = () => { for (let c = 0; c < 4; c++) mem += ad.stats(c).memory; };
const r = await runBench(ad, { drones, think, queries: 0, ticks: 3000, sources });
console.log(`${r.drones} drones, think ${think ? 'medium' : 'light'}: ${r.usPerDecision.toFixed(2)} us/decision, ` +
  `${Math.round(r.decisions / r.runMs * 1000).toLocaleString()} decisions/s, spawn ${r.spawnMs.toFixed(0)} ms ` +
  `(${(1000 * r.spawnMs / r.drones).toFixed(1)} us a drone), Lua memory ${(mem / 1048576).toFixed(1)} MB ` +
  `(${(mem / r.drones).toFixed(0)} bytes a drone), largest batch ${r.maxBatch}`);
