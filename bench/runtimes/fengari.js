// Lua 5.3 written in JavaScript (fengari): one Lua state per company
import fengari from 'fengari';
const { lua, lauxlib, lualib, to_luastring } = fengari;
export function create() {
  let states = [];
  const STEP = to_luastring('step'), WAKE = to_luastring('wake'), SPAWN = to_luastring('spawn');
  const setInt = (L, name, v) => { lua.lua_pushinteger(L, v); lua.lua_setglobal(L, to_luastring(name)); };
  const check = (L, status) => { if (status !== 0) throw new Error(lua.lua_tojsstring(L, -1)); };
  return {
    name: 'lua-js',
    async init({ companies, think, queries, sources }) {
      for (let c = 0; c < companies; c++) {
        const L = lauxlib.luaL_newstate();
        lualib.luaL_openlibs(L);
        setInt(L, 'THINK', think); setInt(L, 'QUERIES', queries);
        lua.lua_pushcfunction(L, L => { lua.lua_pushinteger(L, lua.lua_tointeger(L, 1) * 3 + 1); return 1; });
        lua.lua_setglobal(L, to_luastring('query'));
        check(L, lauxlib.luaL_dostring(L, to_luastring(sources.lua)));
        states.push(L);
      }
    },
    spawn(c, n) {
      const L = states[c];
      lua.lua_getglobal(L, SPAWN); lua.lua_pushinteger(L, n); check(L, lua.lua_pcall(L, 1, 0, 0));
    },
    step(c, ids, results, n, out) {
      const L = states[c];
      lua.lua_getglobal(L, STEP);
      lua.lua_createtable(L, n, 0);
      for (let i = 0; i < n; i++) { lua.lua_pushinteger(L, ids[i]); lua.lua_rawseti(L, -2, i + 1); }
      lua.lua_createtable(L, n, 0);
      for (let i = 0; i < n; i++) { lua.lua_pushinteger(L, results[i]); lua.lua_rawseti(L, -2, i + 1); }
      lua.lua_pushinteger(L, n);
      check(L, lua.lua_pcall(L, 3, 1, 0));
      for (let i = 0; i < 2 * n; i++) { lua.lua_rawgeti(L, -1, i + 1); out[i] = lua.lua_tointeger(L, -1); lua.lua_pop(L, 1); }
      lua.lua_pop(L, 1);
    },
    wake(c, id, result) {
      const L = states[c];
      lua.lua_getglobal(L, WAKE); lua.lua_pushinteger(L, id); lua.lua_pushinteger(L, result);
      check(L, lua.lua_pcall(L, 2, 1, 0));
      const v = lua.lua_tointeger(L, -1); lua.lua_pop(L, 1); return v;
    },
  };
}
