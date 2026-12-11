// wasmoon ships as a UMD script; browser.html loads it, and this module
// hands its global to the adapter
export const LuaFactory = globalThis.wasmoon.LuaFactory;
