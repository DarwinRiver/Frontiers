/* Frontiers benchmark host (issue #1): Lua 5.4 compiled to WebAssembly with
 * a small C layer, so a batch of drones crosses between JavaScript and
 * WebAssembly once. JavaScript writes drone ids and action results into
 * buffers in WebAssembly memory and calls fx_step once per company; the
 * host resumes each drone's coroutine and writes its next action back.
 *
 * One lua_State per company; each drone is a coroutine (lua_newthread) of
 * its company's state, as in the Ex Machinis proof of concept
 * (game-engine/lua-poc). A company's memory is capped by its allocator.
 * With metering on, a count hook charges every 1,000 instructions. */
#include <stdlib.h>
#include <string.h>
#include <emscripten.h>
#include "lua54/lua.h"
#include "lua54/lauxlib.h"
#include "lua54/lualib.h"

#define MAX_COMPANIES 64
#define MAX_BATCH 1048576

typedef struct {
  lua_State *L;
  lua_State **drones;      /* 1-based */
  int count, size;
  size_t used, cap;        /* bytes */
  long long instructions;  /* counted by the hook, in thousands */
} Company;

static Company companies[MAX_COMPANIES];
static int ncompanies = 0;
static int ids[MAX_BATCH], results[MAX_BATCH], out[2 * MAX_BATCH];
static char error[512];

/* query(k): a question to the engine, answered by JavaScript */
EM_JS(double, js_query, (int company, double k), { return Module.query(company, k); });

static int l_query(lua_State *L) {
  int c = (int)lua_tointeger(L, lua_upvalueindex(1));
  lua_pushnumber(L, js_query(c, luaL_checknumber(L, 1)));
  return 1;
}

static void *capped_alloc(void *ud, void *ptr, size_t osize, size_t nsize) {
  Company *co = (Company *)ud;
  if (ptr == NULL) osize = 0;
  if (nsize == 0) { co->used -= osize; free(ptr); return NULL; }
  if (co->used - osize + nsize > co->cap) return NULL;
  void *p = realloc(ptr, nsize);
  if (p) co->used = co->used - osize + nsize;
  return p;
}

static void count_hook(lua_State *L, lua_Debug *ar) {
  (void)ar;
  Company *co;
  lua_getallocf(L, (void **)&co);
  co->instructions++;
}

static const luaL_Reg libs[] = {
  {LUA_GNAME, luaopen_base}, {LUA_COLIBNAME, luaopen_coroutine},
  {LUA_TABLIBNAME, luaopen_table}, {LUA_STRLIBNAME, luaopen_string},
  {LUA_MATHLIBNAME, luaopen_math}, {NULL, NULL}};

EMSCRIPTEN_KEEPALIVE int *fx_ids(void) { return ids; }
EMSCRIPTEN_KEEPALIVE int *fx_results(void) { return results; }
EMSCRIPTEN_KEEPALIVE int *fx_out(void) { return out; }
EMSCRIPTEN_KEEPALIVE const char *fx_error(void) { return error; }
EMSCRIPTEN_KEEPALIVE double fx_memory(int c) { return (double)companies[c].used; }
EMSCRIPTEN_KEEPALIVE double fx_instructions(int c) { return 1000.0 * companies[c].instructions; }

/* A company: its script, settings and memory cap (MB). Returns its index,
 * or -1 with the message in fx_error. */
EMSCRIPTEN_KEEPALIVE int fx_company(const char *src, int think, int queries, int cap_mb, int metered) {
  if (ncompanies == MAX_COMPANIES) { strcpy(error, "too many companies"); return -1; }
  int c = ncompanies;
  Company *co = &companies[c];
  memset(co, 0, sizeof *co);
  co->cap = (size_t)cap_mb << 20;
  lua_State *L = lua_newstate(capped_alloc, co);
  co->L = L;
  for (const luaL_Reg *lib = libs; lib->func; lib++) { luaL_requiref(L, lib->name, lib->func, 1); lua_pop(L, 1); }
  lua_pushinteger(L, think); lua_setglobal(L, "THINK");
  lua_pushinteger(L, queries); lua_setglobal(L, "QUERIES");
  lua_pushinteger(L, c); lua_pushcclosure(L, l_query, 1); lua_setglobal(L, "query");
  if (metered) lua_sethook(L, count_hook, LUA_MASKCOUNT, 1000);   /* threads inherit it */
  if (luaL_dostring(L, src) != LUA_OK) {
    strncpy(error, lua_tostring(L, -1), sizeof error - 1);
    lua_close(L);
    return -1;
  }
  lua_newtable(L); lua_setfield(L, LUA_REGISTRYINDEX, "drones");   /* keeps threads alive */
  ncompanies++;
  return c;
}

/* n new drones, each run to its first action (which is discarded) */
EMSCRIPTEN_KEEPALIVE int fx_spawn(int c, int n) {
  Company *co = &companies[c];
  lua_State *L = co->L;
  if (co->count + n >= co->size) {
    co->size = 2 * (co->count + n) + 16;
    co->drones = realloc(co->drones, co->size * sizeof(lua_State *));
  }
  lua_getfield(L, LUA_REGISTRYINDEX, "drones");
  for (int i = 0; i < n; i++) {
    int id = ++co->count;
    lua_State *T = lua_newthread(L);
    lua_rawseti(L, -2, id);
    co->drones[id] = T;
    lua_getglobal(T, "drone");
    lua_pushinteger(T, id);
    int nres;
    int status = lua_resume(T, L, 1, &nres);
    if (status != LUA_YIELD) { strncpy(error, lua_tostring(T, -1), sizeof error - 1); lua_pop(L, 1); return -1; }
    lua_pop(T, nres);
  }
  lua_pop(L, 1);
  return 0;
}

/* Wakes n drones (ids[i], with results[i]); writes out[2i], out[2i+1] =
 * kind, arg of each one's next action. Returns 0, or -1 with fx_error. */
EMSCRIPTEN_KEEPALIVE int fx_step(int c, int n) {
  Company *co = &companies[c];
  for (int i = 0; i < n; i++) {
    lua_State *T = co->drones[ids[i]];
    lua_pushinteger(T, results[i]);
    int nres;
    int status = lua_resume(T, co->L, 1, &nres);
    if (status != LUA_YIELD) {
      const char *msg = status == LUA_OK ? "drone program ended" : lua_tostring(T, -1);
      strncpy(error, msg ? msg : "error", sizeof error - 1);
      return -1;
    }
    out[2 * i] = (int)lua_tointeger(T, -nres);
    out[2 * i + 1] = (int)lua_tointeger(T, -nres + 1);
    lua_pop(T, nres);
  }
  return 0;
}
