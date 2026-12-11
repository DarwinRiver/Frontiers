// Lua 5.4 compiled to WebAssembly (wasmoon), driven through its raw Lua C
// API instead of its automatic conversions: the batch goes in and out as
// plain Lua tables built with lua_rawseti / read with lua_rawgeti, and
// query() is a C function made from a JS function with addFunction.
import { LuaFactory } from 'wasmoon';
export function create(wasmUri) {
  let engines = [], Ls = [], C;
  const check = (L, status) => { if (status !== 0) throw new Error(C.lua_tolstring(L, -1, null)); };
  return {
    name: 'lua-wasm-raw',
    async init({ companies, think, queries, sources }) {
      const factory = new LuaFactory(wasmUri);
      for (let c = 0; c < companies; c++) {
        const lua = await factory.createEngine();
        C = lua.cmodule;
        const L = lua.global.address;
        lua.global.set('THINK', think);
        lua.global.set('QUERIES', queries);
        const q = C.module.addFunction(L => { C.lua_pushnumber(L, C.lua_tonumberx(L, 1, null) * 3 + 1); return 1; }, 'ii');
        C.lua_pushcclosure(L, q, 0); C.lua_setglobal(L, 'query');
        await lua.doString(sources.lua);
        engines.push(lua); Ls.push(L);
      }
    },
    spawn(c, n) { engines[c].global.get('spawn')(n); },
    step(c, ids, results, n, out) {
      const L = Ls[c];
      C.lua_getglobal(L, 'step');
      C.lua_createtable(L, n, 0);
      for (let i = 0; i < n; i++) { C.lua_pushnumber(L, ids[i]); C.lua_rawseti(L, -2, BigInt(i + 1)); }
      C.lua_createtable(L, n, 0);
      for (let i = 0; i < n; i++) { C.lua_pushnumber(L, results[i]); C.lua_rawseti(L, -2, BigInt(i + 1)); }
      C.lua_pushnumber(L, n);
      check(L, C.lua_pcallk(L, 3, 1, 0, 0, null));
      for (let i = 0; i < 2 * n; i++) { C.lua_rawgeti(L, -1, BigInt(i + 1)); out[i] = C.lua_tonumberx(L, -1, null); C.lua_settop(L, -2); }
      C.lua_settop(L, -2);
    },
    wake(c, id, result) {
      const L = Ls[c];
      C.lua_getglobal(L, 'wake'); C.lua_pushnumber(L, id); C.lua_pushnumber(L, result);
      check(L, C.lua_pcallk(L, 2, 1, 0, 0, null));
      const v = C.lua_tonumberx(L, -1, null); C.lua_settop(L, -2); return v;
    },
    close() { for (const e of engines) e.global.close(); },
  };
}
