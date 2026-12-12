// Starter: a whole economy
//
// @name Starter
// @description Every kind of drone does its job and trades at prices that follow the market. Drones with savings launch whichever kind of drone the colony lacks most, and worn-out drones launch their successors.
// @designer Frontiers
// @version 1.0
// @colour sky
//
// A fleet to start from: it grows from six drones to thirty or more. Read
// it, run it, then make it yours.
//
// HOW IT WORKS
// - Every drone runs drone(me), which tries, in order: fit the modules its
//   job needs (outfit), launch a new drone if it has savings (invest),
//   replace worn modules (upkeep), and then do its job.
// - Jobs: miners dig ice and ferrite, refiners make fuel and metal,
//   manufacturers make plates and circuits, assemblers make hull kits and
//   modules, the explorer surveys other bodies and sells the surveys.
// - Prices: all the drones share one price list (PRICE). A price goes up
//   when buyers can't get the good at that price, and down when it piles up
//   unsold, so the market tells drones what is scarce.
// - New drones: a drone with savings buys a hull kit and launches the kind
//   of drone the market lacks (lacking), giving it credits to buy its own
//   modules and fuel.
//
// WHERE IT STRUGGLES (things to improve)
// - The home asteroid's ferrite runs out after two or three months. Miners
//   then need surveys of other bodies, fuel, and engines that last the trip.
// - Credits pile up with some kinds of drone while others go broke.
// - Nothing uses contracts yet (me.contract), and no drone hauls goods
//   between bodies for others.

const HOME = world.arrival;
const MODULES = {
  miner: ['engine', 'mining bot', 'mining bot', 'cargo pod'],
  refiner: ['engine', 'refinery', 'refinery', 'cargo pod'],
  manufacturer: ['engine', 'fabricator', 'fabricator', 'cargo pod'],
  assembler: ['engine', 'assembler', 'cargo pod', 'cargo pod'],
  explorer: ['engine', 'scanner', 'scanner', 'cargo pod'],
};
// What each kind of new drone takes, in plates and circuits
const PARTS = { 'hull kit': [10, 2], engine: [4, 2], scanner: [1, 3], 'mining bot': [4, 1], refinery: [4, 2], fabricator: [3, 3], assembler: [5, 4], 'cargo pod': [4, 0] };
// Starting prices, cost plus a margin: 20 ferrite make 10 metal, 2 metal a plate, 3 a circuit
const START = { ice: 1, ferrite: 1, water: 1.5, fuel: 3, metal: 3, plate: 7, circuit: 10, survey: 30,
  // Equipment: its plates and circuits plus a margin
  'hull kit': 110, engine: 60, scanner: 45, 'mining bot': 50, refinery: 60, fabricator: 65, assembler: 90, 'cargo pod': 35 };
/** A module is replaced when it works at less than this */
const WORN = 0.4;
/** Fuel a new drone buys */
const NEW_FUEL = 20;
/** A drone launches a new one from credits above this (an assembler keeps more, for parts) */
const SAVINGS = 150, ASSEMBLER_SAVINGS = 400;
/** A drone whose hull is below this launches its successor */
const OLD = 0.08;

// The fleet's own records, shared by all its drones
const census = { miner: 1, refiner: 1, manufacturer: 1, assembler: 1, explorer: 1, transporter: 1 };
const retired = new Set();         // drones that have launched their successor

async function drone(me) {
  const role = me.identity.split(':')[0];
  while (true) {
    if (retired.has(me.id)) {
      // Retired: it keeps everything it holds on offer, so nothing useful is lost
      const unsold = Object.keys(me.cargo).find(g => PRICE[g] && !me.orders.some(o => o.side === 'sell' && o.good === g));
      if (unsold) await me.offer(unsold, PRICE[unsold]);
      else await me.wait(24);
      continue;
    }
    if (await outfit(me, role)) continue;
    if (await invest(me, role)) continue;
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

// Prices start at START and follow the market. All the fleet's drones share
// one price list: it goes up when a buyer finds none for sale at the price,
// and down when a seller's stock piles up or nothing sells for a day. Equipment is the exception:
// when none is for sale at all its price stays, as nobody has made any yet
// (raising it then only makes new drones dearer). Each good moves at most once
// every few hours, and never below a fifth or above five times its start.
const PRICE = { ...START };
const lastMove = {};
const MOVE_EVERY = 4 * 60;       // game minutes
const STALE = 24 * 60;           // a seller with no sale for this long cuts its price
const lastHeld = {}, sinceSale = {};
function move(me, good, up) {
  if (me.time - (lastMove[good] ?? -Infinity) < MOVE_EVERY) return;
  lastMove[good] = me.time;
  const p = PRICE[good] * (up ? 1.05 : 0.95);
  PRICE[good] = Math.round(Math.min(START[good] * 5, Math.max(START[good] / 5, p)) * 100) / 100;
}

/** Keeps a good on offer at today's price; returns whether that took an action */
async function sellAtMarket(me, good) {
  const order = me.orders.find(o => o.side === 'sell' && o.good === good);
  if (order) {
    // Much unsold, or nothing sold for a day: the price is too high
    const key = me.id + good, held = me.has(good);
    if (held !== lastHeld[key]) { lastHeld[key] = held; sinceSale[key] = me.time; }
    if (held >= STOCK[good] || me.time - sinceSale[key] >= STALE) move(me, good, false);
    if (Math.abs(order.price - PRICE[good]) < 0.01) return false;
    await me.cancel(order.id);           // re-offered at the new price next time
    return true;
  }
  await me.offer(good, PRICE[good]);
  return true;
}
const EQUIPMENT = ['hull kit', 'engine', 'scanner', 'mining bot', 'refinery', 'fabricator', 'assembler', 'cargo pod'];
/** How many of a good a seller holds before it thinks the price too high */
const STOCK = { ice: 60, ferrite: 120, water: 40, fuel: 40, metal: 60, plate: 40, circuit: 15, 'hull kit': 2,
  engine: 2, scanner: 2, 'mining bot': 2, refinery: 2, fabricator: 2, assembler: 3, 'cargo pod': 2 };

/** Buys up to n of a good if anyone here sells it at no more than `max`; if none is, the price goes up */
async function buyUpTo(me, good, n, max) {
  if (n <= 0) return false;
  const best = me.bestOffer(good);
  if (best === null || best > max) {
    if (max >= PRICE[good] && (best !== null || !EQUIPMENT.includes(good))) move(me, good, true);
    return false;
  }
  if (me.credits < best) return false;
  const r = await me.buy(good, n, max);
  return r.ok;
}

/** A trip is made only if the engine has this many times the hours it needs left */
const MARGIN = 1.25;
/** Hours of engine time a trip takes, with its best engine as it is now */
function tripHours(me, from, to) {
  const engine = Math.max(0.05, ...me.modules.filter(m => m.type === 'engine').map(m => m.condition)) * me.hull;
  return world.distance(from, to) / world.rules.auPerDay * 24 / engine;
}
/** Hours of travel its best engine has left */
const engineHours = me => Math.max(0, ...me.modules.filter(m => m.type === 'engine').map(m => m.condition)) * world.rules.engineLifeHours;

/** Gets ready for a trip there and back home: a sound engine and fuel; returns whether it's ready */
async function refuelFor(me, trip) {
  const engine = me.modules.find(m => m.type === 'engine');
  if (engine && engine.condition < WORN) {
    if (me.has('engine') > 0) await me.install('engine');
    else await buyUpTo(me, 'engine', 1, PRICE.engine);
    return false;
  }
  // Its engine must last there and back, with time to spare
  if (engineHours(me) < MARGIN * (tripHours(me, me.place, trip) + tripHours(me, trip, HOME))) {
    if (me.place !== HOME) return false;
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

// ---- New drones -------------------------------------------------------------

/** What a new drone of a role needs to buy: its modules and its fuel */
const startingCost = role => MODULES[role].reduce((s, m) => s + PRICE[m], 0) + (role === 'explorer' ? NEW_FUEL * PRICE.fuel : 0);

/**
 * A new drone starts with empty slots and an empty tank: it buys its
 * modules and fuel. When none is for sale it goes dormant until one is.
 */
async function outfit(me, role) {
  if (!MODULES[role]) return false;
  const fitted = {};
  for (const m of me.modules) fitted[m.type] = (fitted[m.type] ?? 0) + 1;
  const want = {};
  for (const m of MODULES[role]) want[m] = (want[m] ?? 0) + 1;
  const missing = Object.keys(want).find(m => (fitted[m] ?? 0) < want[m]);
  // Cargo pods are a bonus: it fits one if it can, but works without
  if (missing === 'cargo pod') {
    if (me.has('cargo pod') > 0) { await me.install('cargo pod'); return true; }
    return buyUpTo(me, 'cargo pod', 1, PRICE['cargo pod']);
  }
  if (missing) {
    if (me.has(missing) > 0) { await me.install(missing); return true; }
    if (await buyUpTo(me, missing, 1, PRICE[missing])) return true;
    // None for sale: bid for one, so the assemblers know it's wanted, and sleep until one is offered
    if (!me.orders.some(o => o.side === 'buy' && o.good === missing)) { await me.bid(missing, PRICE[missing], 1); return true; }
    await me.wait(24, { buy: missing, max: PRICE[missing] });
    return true;
  }
  // Only explorers fly at once; others buy fuel when a trip needs it (refuelFor)
  if (role === 'explorer' && me.fuel === 0) {
    if (me.has('fuel') > 0) { await me.refuel(); return true; }
    if (await buyUpTo(me, 'fuel', NEW_FUEL, PRICE.fuel)) return true;
    await me.wait(24, { buy: 'fuel', max: PRICE.fuel });
    return true;
  }
  return false;
}

/**
 * Launches a new drone: the kind the market lacks, from savings, or its own
 * successor when its hull is nearly worn out (handing on all its credits)
 */
async function invest(me, role) {
  const successor = me.hull < OLD && role !== 'transporter';
  const kind = successor ? role : lacking(me);
  const keep = role === 'assembler' ? ASSEMBLER_SAVINGS : SAVINGS;
  if (!successor && me.credits < keep + startingCost(kind) + PRICE['hull kit']) return false;
  if (me.place !== HOME) return false;
  if (me.has('hull kit') === 0) return buyUpTo(me, 'hull kit', 1, PRICE['hull kit']);
  const credits = successor ? me.credits : startingCost(kind) + 50;
  const r = await me.launch(kind, credits);
  if (!r.ok) return false;
  census[kind] = (census[kind] ?? 0) + 1;
  if (successor) { retired.add(me.id); census[role]--; }
  return true;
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
    // Home when full, or while its engine can still get it there
    if (full || engineHours(me) < MARGIN * tripHours(me, me.place, HOME)) { await me.travel(HOME); return; }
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
  // Goods piling up unsold call for the drones that use them
  const assemblersWanted = census.assembler * 5 < census.miner + census.refiner + census.manufacturer;
  if ((offered('plate') > 60 || offered('circuit') > 20) && assemblersWanted) return 'assembler';
  if (offered('metal') > 60) return 'manufacturer';
  if (offered('ferrite') > 200 || offered('ice') > 100) return 'refiner';
  // Goods short call for the drones that make them
  if (offered('ferrite') < 40 || offered('ice') < 20) return 'miner';
  if (offered('metal') < 20 || offered('fuel') < 10) return 'refiner';
  if (offered('plate') < 15 || offered('circuit') < 6) return 'manufacturer';
  return census.assembler * 6 < census.miner + census.refiner + census.manufacturer ? 'assembler' : 'miner';
}

/** Module types the colony's drones work with, to keep one of each for sale */
const IN_USE = ['mining bot', 'refinery', 'fabricator', 'engine', 'scanner', 'assembler', 'cargo pod'];

/** Makes one of a piece of equipment, buying the parts it lacks; returns whether that took an action */
async function makeOne(me, good) {
  const [plates, circuits] = PARTS[good];
  if (me.has('plate') >= plates && me.has('circuit') >= circuits) { await me.make(good); return true; }
  if (me.has('circuit') < circuits && await buyUpTo(me, 'circuit', circuits - me.has('circuit'), PRICE.circuit)) return true;
  if (me.has('plate') < plates && await buyUpTo(me, 'plate', plates - me.has('plate'), PRICE.plate)) return true;
  return false;
}

async function assembler(me) {
  // Keep everything it has made on offer (but a spare assembler module, kept
  // for itself: once its own wears out, only another assembler could make one)
  for (const m of ['hull kit', ...IN_USE]) if (me.has(m) > (m === 'assembler' ? 1 : 0)) if (await sellAtMarket(me, m)) return;
  if (me.has('assembler') === 0 && await makeOne(me, 'assembler')) return;
  // What new drones are bidding for, first
  const bidFor = IN_USE.find(m => me.has(m) === 0 && me.market(m).some(o => o.side === 'buy' && !o.mine));
  if (bidFor && await makeOne(me, bidFor)) return;
  // Hull kits next: they are how the colony grows
  if (me.has('hull kit') < 2 && await makeOne(me, 'hull kit')) return;
  // Then one of each replacement module
  const short = IN_USE.find(m => me.has(m) < (m === 'assembler' ? 2 : 1) && (m !== 'assembler' || census.assembler > 1));
  if (short && await makeOne(me, short)) return;
  // Stocked up, or nothing to make with: dormant until plates are for sale if it needs them
  if (short || me.has('hull kit') < 2) await me.wait(6, { buy: 'plate', max: PRICE.plate });
  else await me.wait(6);
}

async function explorer(me) {
  for (const s of me.madeSurveys) {
    if (me.place !== HOME) break;
    if (!me.orders.some(o => o.good === 'survey' && o.place === s.place)) { await me.offerSurvey(s.place, PRICE.survey); return; }
  }
  // The nearest body it hasn't surveyed that a new engine could reach and get home from
  const reachable = b => MARGIN * (world.distance(me.place, b.id) + world.distance(b.id, HOME)) / world.rules.auPerDay * 24 <= world.rules.engineLifeHours;
  const next = world.bodies.filter(b => !me.knows(b.id) && b.kind !== 'gas giant' && reachable(b))
    .sort((a, b) => world.distance(me.place, a.id) - world.distance(me.place, b.id))[0];
  if (!next) { if (me.place !== HOME) await me.travel(HOME); else await me.wait(24); return; }
  // Come home to sell after every two surveys, or when fuel runs short
  const unsold = me.madeSurveys.filter(s => !me.orders.some(o => o.good === 'survey' && o.place === s.place)).length;
  // Its engine must last there and back home, with time to spare
  const worn = engineHours(me) < MARGIN * (tripHours(me, me.place, next.id) + tripHours(me, next.id, HOME));
  if (me.place !== HOME && (unsold >= 2 || worn || me.fuel < Math.ceil((world.distance(me.place, next.id) + world.distance(next.id, HOME)) * world.rules.fuelPerAu) + 2)) {
    await me.travel(HOME);
    return;
  }
  if (me.place === HOME) {
    const engine = me.modules.find(m => m.type === 'engine');
    if (engine.condition < 0.7 || worn) {
      if (me.has('engine') > 0) await me.install('engine');
      else if (!await buyUpTo(me, 'engine', 1, PRICE.engine)) await me.wait(6);
      return;
    }
    if (!await refuelFor(me, next.id)) { await me.wait(6); return; }
  }
  if ((await me.travel(next.id)).ok) await me.survey();
}
