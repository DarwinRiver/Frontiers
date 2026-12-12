// The benchmark drone (issue #1) as a player would write it in JavaScript
// with await: the same logic as drone.lua. The worker wraps this text in a
// function, with THINK, QUERIES and query() in scope, and calls drone(me)
// once per drone. me.mine(), me.travel() and me.sell() are actions: each
// returns a promise that the engine settles when the action is finished.
const prices = [712, 734, 757, 690, 866, 600, 820, 640];
const costs = [22, 9, 14];
const needs = [[2,3,3], [2,3,3], [8,0,0], [4,2,1], [6,0,2], [3,3,3], [5,1,1], [2,2,2]];

function cost(p) {
  let c = 0;
  for (let k = 0; k < 3; k++) c += needs[p][k] * costs[k];
  return c;
}

function choose() {
  let bs = -32000, b = 0;
  for (let p = 0; p < 8; p++) {
    const s = Math.floor(prices[p] * 95 / 100) - cost(p);
    if (s > bs) { bs = s; b = p + 1; }
  }
  return b;
}

function think(me) {
  if (THINK === 1) me.best = choose(); else me.rounds++;
  let q = 0;
  for (let k = 1; k <= QUERIES; k++) q += query(k);
  me.seen = q;
}

async function drone(me) {
  me.cargo = 0; me.credits = 3000; me.rounds = 0; me.best = 0; me.seen = 0;
  while (true) {
    think(me);
    if (me.cargo < 20) {
      me.cargo += await me.mine();
    } else {
      think(me); await me.travel(1);
      think(me); me.credits += await me.sell(me.cargo);
      me.cargo = 0;
      think(me); await me.travel(0);
    }
  }
}
