// Lua 5.4 compiled to WebAssembly (wasmoon): one Lua state per company,
// a coroutine per drone
import { LuaFactory } from 'wasmoon';
export function create() {
  let engines = [], steps = [], wakes = [];
  return {
    name: 'lua-wasm',
    async init({ companies, think, queries, sources }) {
      const factory = new LuaFactory();
      for (let c = 0; c < companies; c++) {
        const lua = await factory.createEngine();
        lua.global.set('THINK', think);
        lua.global.set('QUERIES', queries);
        lua.global.set('query', k => k * 3 + 1);
        await lua.doString(sources.lua);
        engines.push(lua);
        steps.push(lua.global.get('step'));
        wakes.push(lua.global.get('wake'));
      }
    },
    spawn(c, n) { engines[c].global.get('spawn')(n); },
    step(c, ids, results, n, out) {
      const r = steps[c](Array.from(ids.subarray(0, n)), Array.from(results.subarray(0, n)), n);
      for (let i = 0; i < 2 * n; i++) out[i] = r[i];
    },
    wake(c, id, result) { return wakes[c](id, result); },
    close() { for (const e of engines) e.global.close(); },
  };
}
