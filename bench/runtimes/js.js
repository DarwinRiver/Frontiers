// Plain JavaScript drones (the baseline)
import { makeCompany } from '../scripts/drone.js';
export function create() {
  let cos = [];
  return {
    name: 'js',
    async init({ companies, think, queries }) {
      cos = Array.from({ length: companies }, () => makeCompany(think, queries, k => k * 3 + 1));
    },
    spawn(c, n) { cos[c].spawn(n); },
    step(c, ids, results, n, out) { cos[c].step(ids, results, n, out); },
    wake(c, id, result) { return cos[c].wake(id, result); },
  };
}
