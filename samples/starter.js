// Starter: a whole economy
//
// @name Starter
// @description Every kind of drone does its job and trades at prices that follow the market. Drones with savings launch whichever kind of drone the colony lacks most, and worn-out drones launch their successors.
// @designer Frontiers
// @version 1.1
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
// - Prices: every drone sets its own, from what its goods cost to make and
//   what has traded here lately (me.recent). Buyers pay up to what their
//   products are worth, and bid when nobody sells that cheaply, so sellers
//   see what's wanted.
// - New drones: a drone with savings buys a hull kit and launches the kind
//   of drone the market lacks (lacking), giving it credits to buy its own
//   modules and fuel.
//
// WHERE IT STRUGGLES (things to improve)
// - The home asteroid's ferrite runs out after two or three months. Miners
//   then need surveys of other bodies, fuel, and engines that last the trip.
// - Prices swing: a run of cheap ore can leave refiners rich and miners
//   unable to replace their bots. Some colonies still freeze.
// - It decides which drone to launch from what's on sale, not from which
//   job pays best (me.recent could tell it).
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
      const unsold = Object.keys(me.cargo).find(g => START[g] && !me.orders.some(o => o.side === 'sell' && o.good === g));
      if (unsold) await me.offer(unsold, ask(me, unsold));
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

// Every drone sets its own prices, from its own accounts and what has traded
// where it is lately (me.recent). There's no shared price list.
// - What a good is worth: its average price in the last day's trades here;
//   if none traded, the last price this drone saw; at first, START.
// - What a seller asks: at least what the good cost to make, plus a margin.
//   It asks more while its goods sell quickly and less when nothing sells
//   for a day; when it's short of credits it will sell below cost.
// - What a buyer pays: at most what its products are worth, shared out
//   over the inputs. If nobody sells at that price, it bids a little over
//   what the input is worth (no more than that most), so sellers can see
//   what's wanted (making to order).
const seen = {};                   // drone id -> { good: last price it saw }
const asks = {};                   // drone id -> { good: its asking price }
const MARGIN_SELL = 0.15;          // a seller's margin over its costs
const MARGIN_BUY = 0.1;            // what a buyer keeps of its products' worth
const SHORT = 40;                  // a drone with fewer credits than this is short of cash
const STALE = 24 * 60;             // game minutes with no sale before a seller cuts its price
const clampPrice = (good, p) => Math.round(Math.min(START[good] * 5, Math.max(START[good] / 10, p)) * 100) / 100;

/** What a good is worth where the drone is */
function worth(me, good) {
  const mine = (seen[me.id] ??= {});
  const r = me.recent(good);
  if (r) mine[good] = r.average;
  if (mine[good] !== undefined) return mine[good];
  // Never traded: at least what it costs to make, plus a margin
  return world.recipes[good] ? Math.max(START[good], cost(me, good) * (1 + MARGIN_SELL)) : START[good];
}

/** What it costs to make a unit of a good, from what its inputs are worth (ore costs only the miner's time) */
function cost(me, good) {
  if (good === 'ice' || good === 'ferrite') return 0.2;
  if (good === 'fuel') return worth(me, 'ice') + 0.2;       // 10 ice make 10 water make 10 fuel
  const r = world.recipes[good];
  let sum = 0;
  for (const [input, n] of Object.entries(r.inputs)) sum += n * worth(me, input);
  return sum / Object.values(r.outputs)[0];
}

/** The most a drone will pay for a unit of an input it makes `product` from */
function payFor(me, input, product) {
  if (product === 'fuel') return worth(me, 'fuel') * (1 - MARGIN_BUY);      // a unit of ice makes a unit of fuel
  const r = world.recipes[product];
  let inputs = 0;
  for (const [g, n] of Object.entries(r.inputs)) inputs += n * worth(me, g);
  const scale = Object.values(r.outputs)[0] * worth(me, product) / inputs;  // >1: the product pays well
  return clampPrice(input, worth(me, input) * scale * (1 - MARGIN_BUY));
}

/** What a drone asks for a good, moved by how it has been selling */
const lastHeld = {}, sinceSale = {};
function ask(me, good) {
  const mine = (asks[me.id] ??= {});
  const floor = cost(me, good) * (me.credits < SHORT ? 0.5 : 1 + MARGIN_SELL);
  mine[good] ??= Math.max(worth(me, good), floor);
  const key = me.id + ':' + good, held = me.has(good);
  if (lastHeld[key] === undefined) { lastHeld[key] = held; sinceSale[key] = me.time; }
  if (held < lastHeld[key]) {
    // Sold some: if little is left, it could ask more
    sinceSale[key] = me.time;
    if (held < (STOCK[good] ?? 10) / 2) mine[good] *= 1.05;
  } else if (me.time - sinceSale[key] >= STALE) {
    sinceSale[key] = me.time;
    mine[good] *= 0.95;
  }
  lastHeld[key] = held;
  mine[good] = clampPrice(good, Math.max(floor, mine[good]));
  return mine[good];
}

/** Keeps a good on offer at its asking price, selling first into any bid that pays as much; returns whether that took an action */
async function sellAtMarket(me, good) {
  const price = ask(me, good);
  const bid = me.bestBid(good);
  if (bid !== null && bid >= price) { await me.sell(good, undefined, price); return true; }
  const order = me.orders.find(o => o.side === 'sell' && o.good === good);
  if (order) {
    if (Math.abs(order.price - price) < 0.01) return false;
    await me.cancel(order.id);           // re-offered at the new price next time
    return true;
  }
  await me.offer(good, price);
  return true;
}
const EQUIPMENT = ['hull kit', 'engine', 'scanner', 'mining bot', 'refinery', 'fabricator', 'assembler', 'cargo pod'];
/** How many of a good a seller holds before it stops raising its price */
const STOCK = { ice: 60, ferrite: 120, water: 40, fuel: 40, metal: 60, plate: 40, circuit: 15, 'hull kit': 2,
  engine: 2, scanner: 2, 'mining bot': 2, refinery: 2, fabricator: 2, assembler: 3, 'cargo pod': 2 };

/**
 * Buys up to n of a good here for at most `max` a unit. If nobody sells it
 * that cheaply, it bids for it (so sellers see it's wanted); returns
 * whether it bought any.
 */
async function buyUpTo(me, good, n, max) {
  if (n <= 0) return false;
  max = Math.min(max, me.credits);
  const best = me.bestOffer(good);
  if (best !== null && best <= max) return (await me.buy(good, n, max)).ok;
  // A bid a little over what it's worth, never over the most it pays
  const price = Math.round(Math.min(max, worth(me, good) * 1.05) * 100) / 100;
  const bid = me.orders.find(o => o.side === 'buy' && o.good === good);
  if (bid && Math.abs(bid.price - price) <= price * 0.05) return false;
  if (bid) await me.cancel(bid.id);
  if (price >= 0.01) await me.bid(good, price, n);
  return false;
}
/** The most a drone pays for equipment: a little over what it's worth, if it can */
const payForKit = (me, good) => Math.min(me.credits, worth(me, good) * 1.25);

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
    else await buyUpTo(me, 'engine', 1, payForKit(me, 'engine'));
    return false;
  }
  // Its engine must last there and back, with time to spare
  if (engineHours(me) < MARGIN * (tripHours(me, me.place, trip) + tripHours(me, trip, HOME))) {
    if (me.place !== HOME) return false;
    if (me.has('engine') > 0) await me.install('engine');
    else await buyUpTo(me, 'engine', 1, payForKit(me, 'engine'));
    return false;
  }
  const need = Math.ceil(world.distance(me.place, trip) * world.rules.fuelPerAu) * 2 + 4;
  if (me.fuel >= need) return true;
  if (me.place !== HOME) return me.fuel >= need / 2;
  if (me.has('fuel') < need - me.fuel) await buyUpTo(me, 'fuel', need - me.fuel - me.has('fuel'), worth(me, 'fuel') * 1.5);
  if (me.has('fuel') > 0) await me.refuel();
  return me.fuel >= need;
}

// ---- New drones -------------------------------------------------------------

/** What a new drone of a role needs to buy: its modules and its fuel */
const startingCost = (me, role) => MODULES[role].reduce((s, m) => s + worth(me, m) * 1.25, 0) + (role === 'explorer' ? NEW_FUEL * worth(me, 'fuel') * 1.5 : 0);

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
    return buyUpTo(me, 'cargo pod', 1, payForKit(me, 'cargo pod'));
  }
  if (missing) {
    if (me.has(missing) > 0) { await me.install(missing); return true; }
    // None for sale at its price: buyUpTo bids for one, so the assemblers know it's wanted; it sleeps until one is offered
    if (await buyUpTo(me, missing, 1, payForKit(me, missing))) return true;
    await me.wait(24, { buy: missing, max: payForKit(me, missing) });
    return true;
  }
  // Only explorers fly at once; others buy fuel when a trip needs it (refuelFor)
  if (role === 'explorer' && me.fuel === 0) {
    if (me.has('fuel') > 0) { await me.refuel(); return true; }
    if (await buyUpTo(me, 'fuel', NEW_FUEL, worth(me, 'fuel') * 1.5)) return true;
    await me.wait(24, { buy: 'fuel', max: worth(me, 'fuel') * 1.5 });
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
  if (!successor && me.credits < keep + startingCost(me, kind) + worth(me, 'hull kit')) return false;
  if (me.place !== HOME) return false;
  if (me.has('hull kit') === 0) return buyUpTo(me, 'hull kit', 1, payForKit(me, 'hull kit'));
  const credits = successor ? me.credits : startingCost(me, kind) + 50;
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
  return buyUpTo(me, worn.type, 1, payForKit(me, worn.type));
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
  if (me.has('fuel') < 40 && await buyUpTo(me, 'ice', 30, payFor(me, 'ice', 'fuel'))) return;
  if (me.has('metal') < 60 && await buyUpTo(me, 'ferrite', 80, payFor(me, 'ferrite', 'metal'))) return;
  await me.wait(1);
}

async function manufacturer(me) {
  for (const good of ['plate', 'circuit']) if (me.has(good) > 0) if (await sellAtMarket(me, good)) return;
  if (me.has('circuit') < 10 && me.has('metal') >= 3) { await me.make('circuit', Math.min(5, Math.floor(me.has('metal') / 3))); return; }
  if (me.has('plate') < 30 && me.has('metal') >= 2) { await me.make('plate', Math.min(15, Math.floor(me.has('metal') / 2))); return; }
  if (await buyUpTo(me, 'metal', 40, Math.max(payFor(me, 'metal', 'plate'), payFor(me, 'metal', 'circuit')))) return;
  await me.wait(1);
}

/** The kind of drone the market lacks most, judged from what's on sale here */
function lacking(me) {
  const offered = g => me.market(g).filter(o => o.side === 'sell').reduce((s, o) => s + o.units, 0);
  if (census.explorer < 2 && census.miner >= 6) return 'explorer';
  // Goods piling up unsold call for the drones that use them
  const assemblersWanted = census.assembler * 5 < census.miner + census.refiner + census.manufacturer;
  if ((offered('plate') > 60 || offered('circuit') > 20) && assemblersWanted) return 'assembler';
  // (but never many more of a kind than of the drones that supply it)
  if (offered('metal') > 60) return 'manufacturer';
  if ((offered('ferrite') > 200 || offered('ice') > 100)) return 'refiner';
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
  if (me.has('circuit') < circuits && await buyUpTo(me, 'circuit', circuits - me.has('circuit'), payFor(me, 'circuit', good))) return true;
  if (me.has('plate') < plates && await buyUpTo(me, 'plate', plates - me.has('plate'), payFor(me, 'plate', good))) return true;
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
  if (short || me.has('hull kit') < 2) await me.wait(6, { buy: 'plate', max: payFor(me, 'plate', 'hull kit') });
  else await me.wait(6);
}

async function explorer(me) {
  for (const s of me.madeSurveys) {
    if (me.place !== HOME) break;
    if (!me.orders.some(o => o.good === 'survey' && o.place === s.place)) { await me.offerSurvey(s.place, START.survey); return; }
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
      else if (!await buyUpTo(me, 'engine', 1, payForKit(me, 'engine'))) await me.wait(6);
      return;
    }
    if (!await refuelFor(me, next.id)) { await me.wait(6); return; }
  }
  if ((await me.travel(next.id)).ok) await me.survey();
}
