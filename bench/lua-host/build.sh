#!/bin/sh
# Builds the Lua host to WebAssembly (needs Emscripten: emcc on the PATH).
# LONGJMP=wasm (default) uses WebAssembly exceptions for Lua's errors and
# yields; LONGJMP=emscripten uses the older JavaScript-based version.
set -e
cd "$(dirname "$0")"
LONGJMP=${LONGJMP:-wasm}
OUT=${OUT:-luahost.mjs}
SRC=$(ls lua54/*.c | grep -v -e lua54/lua.c -e lua54/luac.c)
emcc -O3 -DLUA_USE_C89 -sSUPPORT_LONGJMP=$LONGJMP $SRC host.c -o "$OUT" \
  -sMODULARIZE -sEXPORT_ES6 -sEXPORT_NAME=LuaHost -sALLOW_MEMORY_GROWTH \
  -sENVIRONMENT=web,worker,node -sINITIAL_MEMORY=64MB \
  -sEXPORTED_FUNCTIONS=_fx_company,_fx_spawn,_fx_step,_fx_ids,_fx_results,_fx_out,_fx_error,_fx_memory,_fx_instructions,_malloc,_free \
  -sEXPORTED_RUNTIME_METHODS=stringToNewUTF8,UTF8ToString,HEAP32
