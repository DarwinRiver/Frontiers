// Lua 5.4 in WebAssembly with our own C host (lua-host/host.c): one call
// per company per batch, with the batch in WebAssembly memory
export function create(LuaHost, { metered = false, name = 'lua-host' } = {}) {
  let M, idsAt, resultsAt, outAt;
  const fail = () => { throw new Error(M.UTF8ToString(M._fx_error())); };
  return {
    name,
    async init({ companies, think, queries, sources }) {
      M = await LuaHost({ query: (c, k) => k * 3 + 1 });
      idsAt = M._fx_ids() >> 2; resultsAt = M._fx_results() >> 2; outAt = M._fx_out() >> 2;
      const src = M.stringToNewUTF8(sources.lua);
      for (let c = 0; c < companies; c++)
        if (M._fx_company(src, think, queries, 256, metered ? 1 : 0) !== c) fail();
      M._free(src);
    },
    spawn(c, n) { if (M._fx_spawn(c, n) !== 0) fail(); },
    step(c, ids, results, n, out) {
      const H = M.HEAP32;
      H.set(ids.subarray(0, n), idsAt);
      H.set(results.subarray(0, n), resultsAt);
      if (M._fx_step(c, n) !== 0) fail();
      out.set(M.HEAP32.subarray(outAt, outAt + 2 * n));
    },
    wake(c, id, result) {
      const H = M.HEAP32;
      H[idsAt] = id; H[resultsAt] = result;
      if (M._fx_step(c, 1) !== 0) fail();
      return M.HEAP32[outAt] * 65536 + M.HEAP32[outAt + 1];
    },
    stats(c) { return { memory: M._fx_memory(c), instructions: M._fx_instructions(c) }; },
  };
}
