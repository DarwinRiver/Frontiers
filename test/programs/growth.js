// A fleet that keeps growing: the balance check's player (#6). Every drone
// sells what it makes at a price it adjusts to its stock, and buys what it
// needs when the price is below what its output is worth. The assembler
// builds whichever kind of drone the market lacks most. Miners whose home
// deposit runs low fly to richer ones they have surveys of and bring the ore
// home to sell.

const HOME = world.arrival;
const MODULES = {
  miner: ['engine', 'mining bot', 'mining bot', 'cargo pod'],
  refiner: ['engine', 'refinery', 'refinery', 'cargo pod'],
  manufacturer: ['engine', 'fabricator', 'fabricator', 'cargo pod'],
  assembler: ['engine', 'assembler', 'cargo pod', 'cargo pod'],
  explorer: ['engine', 'scanner', 'scanner', 'cargo pod'],
};
// What each kind of new drone takes, in plates and circuits
const PARTS = { hull: [10, 2], engine: [4, 2], scanner: [1, 3], 'mining bot': [4, 1], refinery: [4, 2], fabricator: [3, 3], assembler: [5, 4], 'cargo pod': [4, 0] };
const START_PRICE = { ice: 1, ferrite: 1, water: 1.5, fuel: 3, metal: 3, plate: 7, circuit: 10, survey: 30 };
const NEW_DRONE = { credits: 40, fuel: 20 };

// The program's own records (shared by all its drones)
const census = { miner: 1, refiner: 1, manufacturer: 1, assembler: 1, explorer: 1, transporter: 1 };
const prices = new Map();          // drone id -> { good: price }
const lastPriced = new Map();      // drone id -> { good: time }

async function drone(me) {
  const role = me.identity.split(':')[0];
  while (true) {
    if (role === 'miner') await miner(me);
    else if (role === 'refiner') await refiner(me);
    else if (role === 'manufacturer') await manufacturer(me);
    else if (role === 'assembler') await assembler(me);
    else if (role === 'explorer') await explorer(me);
    else await me.wait(24);
  }
}

// ---- Prices -----------------------------------------------------------------

function priceOf(me, good) {
  let p = prices.get(me.id);
  if (!p) prices.set(me.id, p = {});
  return p[good] ?? (p[good] = START_PRICE[good]);
}

/** Offers a good, at most every 3 hours repricing it: down when stock piles up, up when it sells out */
async function sellAtMarket(me, good, target) {
  const times = lastPriced.get(me.id) ?? {};
  lastPriced.set(me.id, times);
  const order = me.orders.find(o => o.side === 'sell' && o.good === good);
  if (order && me.time - (times[good] ?? 0) < 180) return false;
  let p = priceOf(me, good);
  const stock = me.has(good);
  if (stock > target) p *= 0.95;
  else if (stock < target / 3) p *= 1.05;
  p = Math.max(0.05, Math.round(p * 100) / 100);
  prices.get(me.id)[good] = p;
  times[good] = me.time;
  if (order && order.price === p) return false;
  await me.offer(good, p);
  return true;
}

/** Buys up to n of a good if anyone here sells it at no more than `max` */
async function buyUpTo(me, good, n, max) {
  if (n <= 0) return false;
  const best = me.bestOffer(good);
  if (best === null || best > max || me.credits < best) return false;
  const r = await me.buy(good, n, max);
  return r.ok;
}

async function refuelFor(me, trip) {
  const need = Math.ceil(world.distance(me.place, trip) * world.rules.fuelPerAu) * 2 + 4;
  if (me.fuel >= need) return true;
  if (me.place !== HOME) return me.fuel >= need / 2;
  if (me.has('fuel') < need - me.fuel) await buyUpTo(me, 'fuel', need - me.fuel - me.has('fuel'), 20);
  if (me.has('fuel') > 0) await me.refuel();
  return me.fuel >= need;
}

// ---- Jobs -------------------------------------------------------------------

const homeDeposit = (me, ore) => me.knows(HOME)?.deposits.find(d => d.ore === ore);
const ranOut = new Map();          // drone id -> { ore: time it found the ore gone }

async function miner(me) {
  // What to mine: whichever ore sells for more (ice first, for the first fuel)
  const ore = me.has('ice') < 20 && me.identity === 'miner' ? 'ice'
    : (me.bestBid('ice') ?? priceOf(me, 'ice')) > (me.bestBid('ferrite') ?? priceOf(me, 'ferrite')) * 1.5 ? 'ice' : 'ferrite';
  const full = me.holdFree < 20;
  if (me.place !== HOME) {
    if (full) { await me.travel(HOME); return; }
    const r = await me.mine(ore);
    if (!r.ok) await me.travel(HOME);
    return;
  }
  for (const good of ['ice', 'ferrite']) if (me.has(good) > 0) if (await sellAtMarket(me, good, 60)) return;
  if (full) { await me.wait(1); return; }
  const out = ranOut.get(me.id)?.[ore];
  if (out === undefined || me.time - out > 2880) {
    const r = await me.mine(ore);
    if (!r.ok && /run out/.test(r.why)) ranOut.set(me.id, { ...ranOut.get(me.id), [ore]: me.time });
    return;
  }
  // The home deposit has run out: mine somewhere it knows that has the ore
  const away = me.surveys.filter(s => s.place !== HOME && s.deposits.some(d => d.ore === ore && d.reserve > 500))
    .sort((a, b) => world.distance(HOME, a.place) - world.distance(HOME, b.place))[0];
  if (!away) {
    const offer = me.market('survey').find(o => o.side === 'sell' && !me.knows(o.place));
    if (offer && offer.price <= me.credits / 2) { await me.buySurvey(offer.place); return; }
    await me.wait(6);
    return;
  }
  if (await refuelFor(me, away.place)) await me.travel(away.place);
  else await me.wait(3);
}

async function refiner(me) {
  for (const good of ['fuel', 'metal']) if (me.has(good) > 0) if (await sellAtMarket(me, good, 40)) return;
  const fuelValue = priceOf(me, 'fuel'), metalValue = priceOf(me, 'metal');
  if (me.has('water') >= 10) { await me.make('fuel', Math.floor(me.has('water') / 10)); return; }
  if (me.has('ice') >= 10 && me.has('fuel') < 60) { await me.make('water', Math.floor(Math.min(me.has('ice'), 60) / 10)); return; }
  if (me.has('ferrite') >= 20) { await me.make('metal', Math.min(4, Math.floor(me.has('ferrite') / 20))); return; }
  if (me.has('fuel') < 40 && await buyUpTo(me, 'ice', 30, fuelValue * 0.8)) return;
  if (me.has('metal') < 60 && await buyUpTo(me, 'ferrite', 80, metalValue / 2 * 0.8)) return;
  await me.wait(1);
}

async function manufacturer(me) {
  for (const good of ['plate', 'circuit']) if (me.has(good) > 0) if (await sellAtMarket(me, good, 20)) return;
  if (me.has('circuit') < 10 && me.has('metal') >= 3) { await me.make('circuit', Math.min(5, Math.floor(me.has('metal') / 3))); return; }
  if (me.has('plate') < 30 && me.has('metal') >= 2) { await me.make('plate', Math.min(15, Math.floor(me.has('metal') / 2))); return; }
  const value = Math.min(priceOf(me, 'plate') / 2, priceOf(me, 'circuit') / 3) * 0.8;
  if (await buyUpTo(me, 'metal', 40, value)) return;
  await me.wait(1);
}

/** The kind of drone the market lacks most, judged from what's on sale here */
function lacking(me) {
  const offered = g => me.market(g).filter(o => o.side === 'sell').reduce((s, o) => s + o.units, 0);
  if (census.explorer < 2 && census.miner >= 6) return 'explorer';
  if (offered('ferrite') < 40 || offered('ice') < 20) return 'miner';
  if (offered('metal') < 20 || offered('fuel') < 10) return 'refiner';
  if (offered('plate') < 15 || offered('circuit') < 6) return 'manufacturer';
  return census.assembler * 6 < census.miner + census.refiner + census.manufacturer ? 'assembler' : 'miner';
}

const plans = new Map();           // assembler id -> the kind of drone it is building

async function assembler(me) {
  let plan = plans.get(me.id);
  if (!plan) plans.set(me.id, plan = lacking(me));
  const parts = ['hull', ...MODULES[plan]];
  const have = {};
  for (const p of parts) have[p] = (have[p] ?? 0) + 1;
  const missing = Object.keys(have).filter(p => me.has(p) < have[p]);
  if (!missing.length) {
    if (me.has('fuel') < NEW_DRONE.fuel) {
      if (!await buyUpTo(me, 'fuel', NEW_DRONE.fuel - me.has('fuel'), 20)) await me.wait(1);
      return;
    }
    const r = await me.build(plan, MODULES[plan], Math.min(NEW_DRONE.credits, me.credits), NEW_DRONE.fuel);
    if (r.ok) { census[plan]++; plans.delete(me.id); }
    else await me.wait(1);
    return;
  }
  const next = missing[0];
  const [plates, circuits] = PARTS[next];
  if (me.has('plate') >= plates && me.has('circuit') >= circuits) { await me.make(next); return; }
  // Buy parts at up to what a drone's worth of them has been costing
  if (me.has('circuit') < circuits && await buyUpTo(me, 'circuit', circuits - me.has('circuit'), 40)) return;
  if (me.has('plate') < plates && await buyUpTo(me, 'plate', plates - me.has('plate'), 30)) return;
  await me.wait(1);
}

async function explorer(me) {
  for (const s of me.madeSurveys) {
    if (me.place !== HOME) break;
    if (!me.orders.some(o => o.good === 'survey' && o.place === s.place)) { await me.offerSurvey(s.place, START_PRICE.survey); return; }
  }
  const next = world.bodies.filter(b => !me.knows(b.id) && b.kind !== 'gas giant')
    .sort((a, b) => world.distance(me.place, a.id) - world.distance(me.place, b.id))[0];
  if (!next) { if (me.place !== HOME) await me.travel(HOME); else await me.wait(24); return; }
  // Come home to sell after every two surveys, or when fuel runs short
  const unsold = me.madeSurveys.filter(s => !me.orders.some(o => o.good === 'survey' && o.place === s.place)).length;
  if (me.place !== HOME && (unsold >= 2 || me.fuel < Math.ceil((world.distance(me.place, next.id) + world.distance(next.id, HOME)) * world.rules.fuelPerAu) + 2)) {
    await me.travel(HOME);
    return;
  }
  if (me.place === HOME && !await refuelFor(me, next.id)) { await me.wait(6); return; }
  if ((await me.travel(next.id)).ok) await me.survey();
}
