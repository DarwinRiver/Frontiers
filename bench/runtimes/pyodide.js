// Python (Pyodide): one interpreter, a namespace per company, a generator
// per drone
export function create(loadPyodide) {
  let py, steps = [], wakes = [], spawns = [];
  const glue = `
from array import array
def step_js(ids, results, n, out):
    # The batch arrives as typed arrays viewed in place, and the actions go
    # back with one copy into the engine's typed array
    out.assign(array('i', step(ids.to_memoryview(), results.to_memoryview(), n)))
`;
  return {
    name: 'python',
    async init({ companies, think, queries, sources }) {
      py = await loadPyodide();
      for (let c = 0; c < companies; c++) {
        const ns = py.globals.get('dict')();
        ns.set('THINK', think); ns.set('QUERIES', queries); ns.set('query', k => k * 3 + 1);
        py.runPython(sources.py, { globals: ns });
        py.runPython(glue, { globals: ns });
        steps.push(ns.get('step_js')); wakes.push(ns.get('wake')); spawns.push(ns.get('spawn'));
      }
    },
    spawn(c, n) { spawns[c](n); },
    step(c, ids, results, n, out) {
      steps[c](ids.subarray(0, n), results.subarray(0, n), n, out.subarray(0, 2 * n));
    },
    wake(c, id, result) { return wakes[c](id, result); },
  };
}
