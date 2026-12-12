// A fleet that keeps growing: the balance check's player (#6). Every drone
// sells what it makes at a fixed price, its inputs' cost plus a margin, and
// buys what it needs whenever it can pay. The assembler
// builds whichever kind of drone the market lacks most. Miners whose home
// deposit runs low fly to richer ones they have surveys of and bring the ore
// home to sell. Modules wear and hulls age: every drone buys new modules
// from the assemblers to replace worn ones, and that is what pays for the
// new drones that replace old ones.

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
// Cost plus a margin: 20 ferrite make 10 metal, 2 metal a plate, 3 a circuit
const PRICE = { ice: 1, ferrite: 1, water: 1.5, fuel: 3, metal: 3, plate: 7, circuit: 10, survey: 30,
  // Equipment: its plates and circuits plus a margin
  hull: 110, engine: 60, scanner: 45, 'mining bot': 50, refinery: 60, fabricator: 65, assembler: 90, 'cargo pod': 35 };
/** A module is replaced when it works at less than this */
const WORN = 0.4;
const NEW_DRONE = { credits: 100, fuel: 20 };
/** An assembler builds only from credits above this: the rest buys parts for replacement modules */
const RESERVE = 300;

// The program's own records (shared by all its drones)
const census = { miner: 1, refiner: 1, manufacturer: 1, assembler: 1, explorer: 1, transporter: 1 };

async function drone(me) {
  const role = me.identity.split(':')[0];
  while (true) {
    if (await upkeep(me)) continue;
    if (role === 'miner') await miner(me);
    else if (role === 'refiner') await refiner(me);
    else if (role === 'manufacturer') await manufacturer(me);
    else if (role === 'assembler') await assembler(me);
    else if (role === 'explorer') await explorer(me);
    else await me.wait(24);
  }
}

// ---- Prices -----------------------------------------------------------------

const priceOf = (me, good) => PRICE[good];

/** Keeps a good on offer at its price; returns whether that took an action */
async function sellAtMarket(me, good) {
  if (me.orders.some(o => o.side === 'sell' && o.good === good)) return false;
  await me.offer(good, PRICE[good]);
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
  const engine = me.modules.find(m => m.type === 'engine');
  if (engine && engine.condition < WORN) {
    if (me.has('engine') > 0) await me.install('engine');
    else await buyUpTo(me, 'engine', 1, PRICE.engine);
    return false;
  }
  const need = Math.ceil(world.distance(me.place, trip) * world.rules.fuelPerAu) * 2 + 4;
  if (me.fuel >= need) return true;
  if (me.place !== HOME) return me.fuel >= need / 2;
  if (me.has('fuel') < need - me.fuel) await buyUpTo(me, 'fuel', need - me.fuel - me.has('fuel'), PRICE.fuel);
  if (me.has('fuel') > 0) await me.refuel();
  return me.fuel >= need;
}

// ---- Upkeep -----------------------------------------------------------------

/** Replaces a module it works with that is badly worn, buying a new one at home (engines only for drones that travel) */
async function upkeep(me) {
  const travels = me.identity === 'explorer' || me.place !== HOME;
  const worn = me.modules.filter(m => m.type !== 'cargo pod' && (m.type !== 'engine' || travels) && m.condition < WORN)
    .sort((a, b) => a.condition - b.condition)[0];
  if (!worn) return false;
  if (me.has(worn.type) > 0) { await me.install(worn.type); return true; }
  if (me.place !== HOME) return false;
  return buyUpTo(me, worn.type, 1, PRICE[worn.type]);
}

// ---- Jobs -------------------------------------------------------------------

const homeDeposit = (me, ore) => me.knows(HOME)?.deposits.find(d => d.ore === ore);
const ranOut = new Map();          // drone id -> { ore: time it found the ore gone }

async function miner(me) {
  // Keep some ice for fuel on hand; the rest of the hold is ferrite
  const ore = me.has('ice') < 30 ? 'ice' : 'ferrite';
  const full = me.holdFree < 20;
  if (me.place !== HOME) {
    if (full) { await me.travel(HOME); return; }
    const r = await me.mine(ore);
    if (!r.ok) await me.travel(HOME);
    return;
  }
  for (const good of ['ice', 'ferrite']) if (me.has(good) > 0) if (await sellAtMarket(me, good)) return;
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
  for (const good of ['fuel', 'metal']) if (me.has(good) > 0) if (await sellAtMarket(me, good)) return;
  if (me.has('water') >= 10) { await me.make('fuel', Math.floor(me.has('water') / 10)); return; }
  if (me.has('ice') >= 10 && me.has('fuel') < 60) { await me.make('water', Math.floor(Math.min(me.has('ice'), 60) / 10)); return; }
  if (me.has('ferrite') >= 20) { await me.make('metal', Math.min(4, Math.floor(me.has('ferrite') / 20))); return; }
  if (me.has('fuel') < 40 && await buyUpTo(me, 'ice', 30, PRICE.ice)) return;
  if (me.has('metal') < 60 && await buyUpTo(me, 'ferrite', 80, PRICE.ferrite)) return;
  await me.wait(1);
}

async function manufacturer(me) {
  for (const good of ['plate', 'circuit']) if (me.has(good) > 0) if (await sellAtMarket(me, good)) return;
  if (me.has('circuit') < 10 && me.has('metal') >= 3) { await me.make('circuit', Math.min(5, Math.floor(me.has('metal') / 3))); return; }
  if (me.has('plate') < 30 && me.has('metal') >= 2) { await me.make('plate', Math.min(15, Math.floor(me.has('metal') / 2))); return; }
  if (await buyUpTo(me, 'metal', 40, PRICE.metal)) return;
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

/** Module types the colony's drones work with, to keep one of each for sale */
const IN_USE = ['mining bot', 'refinery', 'fabricator', 'engine', 'scanner', 'assembler'];

async function assembler(me) {
  // A spare assembler module first, kept for itself: once its own wears
  // out, only another assembler could make one
  const spare = me.has('assembler') > 0 ? 1 : 0;
  // Replacement modules next: every drone needs them, and they are what it earns from
  for (const m of IN_USE) if (me.has(m) > (m === 'assembler' ? 1 : 0)) if (await sellAtMarket(me, m)) return;
  const short = !spare ? 'assembler' : IN_USE.find(m => me.has(m) < (m === 'assembler' ? 2 : 1) && (m !== 'assembler' || census.assembler > 1));
  if (short) {
    const [plates, circuits] = PARTS[short];
    if (me.has('plate') >= plates && me.has('circuit') >= circuits) { await me.make(short); return; }
    if (me.has('circuit') < circuits && await buyUpTo(me, 'circuit', circuits - me.has('circuit'), PRICE.circuit)) return;
    if (me.has('plate') < plates && await buyUpTo(me, 'plate', plates - me.has('plate'), PRICE.plate)) return;
  }
  if (me.credits < RESERVE) { await me.wait(2); return; }
  let plan = plans.get(me.id);
  if (!plan) plans.set(me.id, plan = lacking(me));
  const parts = ['hull', ...MODULES[plan]];
  const have = {};
  for (const p of parts) have[p] = (have[p] ?? 0) + 1;
  const missing = Object.keys(have).filter(p => me.has(p) < have[p]);
  if (!missing.length) {
    if (me.has('fuel') < NEW_DRONE.fuel) {
      if (!await buyUpTo(me, 'fuel', NEW_DRONE.fuel - me.has('fuel'), PRICE.fuel)) await me.wait(1);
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
  if (me.has('circuit') < circuits && await buyUpTo(me, 'circuit', circuits - me.has('circuit'), PRICE.circuit)) return;
  if (me.has('plate') < plates && await buyUpTo(me, 'plate', plates - me.has('plate'), PRICE.plate)) return;
  await me.wait(1);
}

async function explorer(me) {
  for (const s of me.madeSurveys) {
    if (me.place !== HOME) break;
    if (!me.orders.some(o => o.good === 'survey' && o.place === s.place)) { await me.offerSurvey(s.place, PRICE.survey); return; }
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
  if (me.place === HOME) {
    const engine = me.modules.find(m => m.type === 'engine');
    if (engine.condition < 0.7) {
      if (me.has('engine') > 0) await me.install('engine');
      else if (!await buyUpTo(me, 'engine', 1, PRICE.engine)) await me.wait(6);
      return;
    }
    if (!await refuelFor(me, next.id)) { await me.wait(6); return; }
  }
  if ((await me.travel(next.id)).ok) await me.survey();
}
