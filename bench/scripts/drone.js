// The benchmark drone (issue #1), in JavaScript (the baseline). Same logic
// as drone.lua; generators stand in for coroutines.
export function makeCompany(THINK, QUERIES, query) {
  const prices = [712, 734, 757, 690, 866, 600, 820, 640];
  const costs = [22, 9, 14];
  const needs = [[2,3,3], [2,3,3], [8,0,0], [4,2,1], [6,0,2], [3,3,3], [5,1,1], [2,2,2]];
  const cost = p => { let c = 0; for (let k = 0; k < 3; k++) c += needs[p][k] * costs[k]; return c; };
  const choose = () => {
    let bs = -32000, b = 0;
    for (let p = 0; p < 8; p++) {
      const s = Math.floor(prices[p] * 95 / 100) - cost(p);
      if (s > bs) { bs = s; b = p + 1; }
    }
    return b;
  };
  const think = me => {
    if (THINK === 1) me.best = choose(); else me.rounds++;
    let q = 0;
    for (let k = 1; k <= QUERIES; k++) q += query(k);
    me.seen = q;
  };
  function* drone(id) {
    const me = { id, cargo: 0, credits: 3000, rounds: 0, best: 0, seen: 0 };
    while (true) {
      think(me);
      if (me.cargo < 20) me.cargo += yield [1, 0];
      else {
        think(me); yield [2, 1];
        think(me); me.credits += yield [3, me.cargo];
        me.cargo = 0;
        think(me); yield [2, 0];
      }
    }
  }
  const drones = [null];
  return {
    spawn(n) { for (let i = 0; i < n; i++) { const g = drone(drones.length); g.next(); drones.push(g); } },
    step(ids, results, n, out) {
      for (let i = 0; i < n; i++) {
        const [kind, arg] = drones[ids[i]].next(results[i]).value;
        out[2 * i] = kind; out[2 * i + 1] = arg;
      }
    },
    wake(id, result) { const [kind, arg] = drones[id].next(result).value; return kind * 65536 + arg; },
  };
}
