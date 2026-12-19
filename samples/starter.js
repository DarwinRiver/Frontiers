// Starter: a whole economy
//
// @name Starter
// @description Every kind of drone does its job and trades at prices that follow the market. Drones with savings launch whichever kind of drone the colony lacks most, and worn-out drones launch their successors.
// @designer Frontiers
// @version 3.0
// @colour sky
// @start explorer, miner, refiner, manufacturer, assembler, transporter
//
// A fleet to start from: it grows from six drones to thirty or more. Read
// it, run it, then make it yours.
//
// HOW IT WORKS
// - Each kind of drone has its own function: explorer(me), miner(me),
//   refiner(me), manufacturer(me), assembler(me) and transporter(me). A drone
//   runs the one its launch name picks ('miner:silicate' runs miner), again
//   each time it returns. Each starts with routine(me), shared by all: fit
//   the modules its job needs (outfit), launch a new drone if it has savings
//   (invest), replace worn modules (upkeep). Then it does its job.
// - Jobs: miners dig ice and ferrite, refiners make fuel and metal,
//   manufacturers make plates and circuits, assemblers make hull kits and
//   modules, the explorer surveys other bodies and sells the surveys.
// - The transporter hauls: a miner away from home with a full hold offers
//   its ore there at a discount and waits a while; the transporter sees the
//   offer (me.whereToBuy), flies out when the load is worth its fuel, buys
//   it and sells it at home. The miner mines on instead of flying home.
// - Prices: every drone sets its own (see Prices below).
// - New drones: a drone with savings buys a hull kit and launches the kind
//   of drone the market lacks (lacking), giving it credits to buy its own
//   modules and fuel. Not while new drones are already waiting for modules
//   nobody offers (backlog): another would only sit on its credits too.
// - Keeping money moving: refiners and manufacturers make tier-2 goods only
//   to order, and keep more savings before they launch drones, so they can
//   always buy the inputs for the core chain (ore, metal, plates). Drones
//   buy only what they lack (more would be surplus they sell off to the
//   next drone, which sells it back). New manufacturers come only when
//   plates or circuits are short: more would compete for metal and go broke.
// - Tier 3, once Mk II modules have sold in the last two weeks: an
//   assembler with spare credits makes a Mk III mining bot for stock, and
//   drones buy it when they upgrade. Its parts are made to order: a
//   manufacturer bids for processor inputs, a refiner orders iridite by
//   contract, and an untaken contract launches a prospector.
//
// WHERE IT STRUGGLES (things to improve)
// - The home asteroid's ferrite runs out after two or three months. Miners
//   then need surveys of other bodies, fuel, and engines that last the trip.
// - Miners end up with over half the colony's credits: there are many of
//   them, each saving for its next launch. Some colonies still freeze, when
//   the last drone that can make a module wears out.
// - It reaches tier 3 in about one colony in eight (3 of 24 in tests), and then makes only Mk
//   III mining bots: assemblers are often too poor to stock one, and
//   iridite prospectors often go broke before they find any. It never
//   makes drives (from helion, for Mk III engines) or hull kits II for big
//   drones: try adding them.
// - It decides which drone to launch from what's on sale, not from which
//   job pays best (me.recent could tell it).
// - About half the colonies build a station: an assembler makes a station
//   frame only when it has spare credits and nobody offers one, and only a
//   drone with 900 credits buys it.
// - Miners rarely work away from home until the home ferrite runs out, so
//   the transporter is idle most of the time. Between hauls it could do
//   more: carry fuel out, or keep stock for drones with full holds.

const HOME = world.arrival;
const MODULES = {
  miner: ['engine', 'mining bot', 'mining bot', 'cargo pod'],
  refiner: ['engine', 'refinery', 'refinery', 'cargo pod'],
  manufacturer: ['engine', 'fabricator', 'fabricator', 'cargo pod'],
  assembler: ['engine', 'assembler', 'cargo pod', 'cargo pod'],
  explorer: ['engine', 'scanner', 'scanner', 'cargo pod'],
};
// A station has 8 slots and no engine: a refinery or a factory that stays home
const STATION_MODULES = {
  refiner: ['refinery', 'refinery', 'refinery', 'refinery', 'cargo pod', 'cargo pod'],
  manufacturer: ['fabricator', 'fabricator', 'fabricator', 'fabricator', 'cargo pod', 'cargo pod'],
};
// Starting prices, cost plus a margin: 20 ferrite make 10 metal, 2 metal a plate, 3 a circuit
const START = { ice: 1, ferrite: 1, water: 1.5, fuel: 3, metal: 3, plate: 7, circuit: 10, survey: 30,
  silicate: 1.5, carbonite: 1.5, silicon: 5, polymer: 5, chip: 14, tank: 20, bearing: 10,
  // Equipment: its parts plus a margin
  'hull kit': 110, engine: 60, scanner: 45, 'mining bot': 50, refinery: 60, fabricator: 65, assembler: 90, 'cargo pod': 35,
  'engine II': 150, 'scanner II': 85, 'mining bot II': 95, 'refinery II': 125, 'fabricator II': 110, 'assembler II': 145,
  'cargo pod II': 115, 'station frame': 360,
  // Tier 3: rare ores, their products, Mk III modules and the bigger hull kit
  iridite: 4, alloy: 18, ceramic: 9, processor: 65,
  'engine III': 380, 'scanner III': 250, 'mining bot III': 185, 'refinery III': 225, 'fabricator III': 235,
  'assembler III': 330, 'cargo pod III': 105 };
// Where the tier-2 ores are found, by kind of body
const ORE_FOUND = { silicate: ['rocky planet', 'rocky moon', 'icy moon'], carbonite: ['carbonaceous asteroid', 'comet'],
  iridite: ['metallic asteroid'] };
/** A module is replaced when it works at less than this */
const WORN = 0.4;
/** Fuel a new drone buys */
const NEW_FUEL = 20;
/** A drone launches a new one from credits above this (an assembler keeps more, for parts) */
const SAVINGS = 150, ASSEMBLER_SAVINGS = 400;
/** Refiners and manufacturers keep more: they buy their inputs before they're paid for what they make */
const MAKER_SAVINGS = 300;
/** What a new prospector for a rare ore gets beyond its modules: a survey of where its ore is, and fuel */
const PROSPECTING = 100;
/** A drone whose hull is below this launches its successor */
const OLD = 0.25;

// Each drone runs its own copy of this program: these variables are its
// own, and it learns about the other drones only through the market
let retired = false;               // it has launched its successor

/**
 * What every drone does before its own work: once retired, keep what it holds
 * on offer; fit the modules it lacks; launch a new drone with its savings;
 * replace worn parts. Returns whether that took an action.
 */
async function routine(me) {
  const role = me.identity.split(':')[0];
  if (retired) {
    // Retired: it keeps everything it holds on offer, so nothing useful is lost
    const unsold = Object.keys(me.cargo).find(g => START[g] && !me.orders.some(o => o.side === 'sell' && o.good === g));
    if (unsold) await me.offer(unsold, ask(me, unsold));
    else await me.wait(24);
    return true;
  }
  return await outfit(me, role) || await invest(me, role) || await upkeep(me);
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
const seen = {};                   // good -> the last price it saw
const asks = {};                   // good -> its asking price
const MARGIN_SELL = 0.15;          // a seller's margin over its costs
const MARGIN_BUY = 0.1;            // what a buyer keeps of its products' worth
const SHORT = 40;                  // a drone with fewer credits than this is short of cash
const STALE = 24 * 60;             // game minutes with no sale before a seller cuts its price
const clampPrice = (good, p) => Math.round(Math.min(START[good] * 5, Math.max(START[good] / 10, p)) * 100) / 100;

/** What a good is worth where the drone is */
function worth(me, good) {
  // The average price at home over the last 7 days that had trades
  const week = me.daily(good, HOME).slice(0, 7);
  let units = 0, value = 0;
  for (const d of week) { units += d.units; value += d.units * d.average; }
  if (units > 0) seen[good] = value / units;
  if (seen[good] !== undefined) return seen[good];
  // Never traded: at least what it costs to make, plus a margin
  return world.recipes[good] ? Math.max(START[good], cost(me, good) * (1 + MARGIN_SELL)) : START[good];
}

/** What it costs to make a unit of a good, from what its inputs are worth (ore costs only the miner's time) */
function cost(me, good) {
  if (world.goods[good]?.kind === 'ore') return 0.2;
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

/** Goods a drone is clearing from a full hold (makeRoom): good -> when it started */
const clearing = {};
/** What a drone asks for a good, moved by how it has been selling */
const lastHeld = {}, sinceSale = {}, lastSold = {};
function ask(me, good) {
  // Its floor: costs plus a margin; bare costs after three days without a sale; half when short of credits
  const stuck = me.time - (lastSold[good] ?? me.time) >= 3 * STALE;
  const floor = cost(me, good) * (me.credits < SHORT ? 0.5 : stuck ? 1 : 1 + MARGIN_SELL);
  asks[good] ??= Math.max(worth(me, good), floor);
  const key = good, held = me.has(good);
  if (lastHeld[key] === undefined) { lastHeld[key] = held; sinceSale[key] = lastSold[key] = me.time; }
  if (held < lastHeld[key]) {
    // Sold some: if little is left, it could ask more
    sinceSale[key] = lastSold[key] = me.time;
    if (held < (STOCK[good] ?? 10) / 2) asks[good] *= 1.05;
  } else if (me.time - sinceSale[key] >= STALE) {
    sinceSale[key] = me.time;
    asks[good] *= 0.95;
  }
  lastHeld[key] = held;
  asks[good] = clampPrice(good, Math.max(floor, asks[good]));
  return asks[good];
}

/** Keeps a good on offer at its asking price, selling first into any bid that pays as much; returns whether that took an action */
async function sellAtMarket(me, good) {
  if (clearing[good] !== undefined) return false;          // makeRoom is selling it off
  const price = ask(me, good);
  const bid = me.bestBid(good);
  if (bid !== null && bid >= price) { await me.sell(good, undefined, price); return true; }
  // Tier-3 goods are made to order: a bid that covers what it cost will do
  if (world.goods[good]?.tier === 3 && bid !== null && bid >= cost(me, good)) { await me.sell(good, undefined, bid); return true; }
  const order = me.orders.find(o => o.side === 'sell' && o.good === good);
  if (order) {
    if (Math.abs(order.price - price) < 0.01) return false;
    await me.cancel(order.id);           // re-offered at the new price next time
    return true;
  }
  await me.offer(good, price);
  return true;
}
/** Whether another drone here is bidding for a good */
const wantedHere = (me, good) => me.market(good).some(o => o.side === 'buy');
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
  // Keep room for goods it has contracted to receive
  n = Math.min(n, Math.floor((me.holdFree - awaited(me)) / world.goods[good].bulk));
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
/** Hours of travel it has left: its best engine's, or its hull's if that wears out first */
const engineHours = me => Math.min(me.hull * world.rules.hullLifeHours,
  Math.max(0, ...me.modules.filter(m => m.type === 'engine').map(m => m.condition)) * world.rules.engineLifeHours);

/** Gets ready for a trip there and back home: a sound engine and fuel; returns whether it's ready */
async function refuelFor(me, trip) {
  const engine = me.modules.find(m => m.type === 'engine');
  if (engine && engine.condition < WORN) {
    if (me.has('engine') > 0) await me.install('engine');
    else await buyUpTo(me, 'engine', 1, payForKit(me, 'engine'));
    return false;
  }
  // Its engine and hull must last there and back, with time to spare (a new engine won't help a worn hull)
  const needs = MARGIN * (tripHours(me, me.place, trip) + tripHours(me, trip, HOME));
  if (me.hull * world.rules.hullLifeHours < needs) return false;
  if (engineHours(me) < needs) {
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
const startingCost = (me, role) => MODULES[role.split(':')[0]].reduce((s, m) => s + worth(me, m) * 1.25, 0) + (role === 'explorer' ? NEW_FUEL * worth(me, 'fuel') * 1.5 : 0);

/**
 * A new drone starts with empty slots and an empty tank: it buys its
 * modules and fuel. When none is for sale it goes dormant until one is.
 */
async function outfit(me, role) {
  const plan = me.station ? STATION_MODULES[role] : MODULES[role];
  if (!plan) return false;
  const fitted = {};
  for (const m of me.modules) fitted[m.type] = (fitted[m.type] ?? 0) + 1;
  const want = {};
  for (const m of plan) want[m] = (want[m] ?? 0) + 1;
  const missing = Object.keys(want).find(m => (fitted[m] ?? 0) < want[m]);
  // Cargo pods are a bonus: it fits one if it can, but works without
  // (a Mk II may have taken its slot)
  if (missing === 'cargo pod' && me.modules.length >= me.slots) return false;
  if (missing === 'cargo pod') {
    if (me.has('cargo pod') > 0) { await me.install('cargo pod'); return true; }
    return buyUpTo(me, 'cargo pod', 1, payForKit(me, 'cargo pod'));
  }
  if (missing) {
    if (me.has(missing) > 0) { await me.install(missing); return true; }
    if (await buyBetter(me, missing)) return true;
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

/** Whether two or more drones here already bid for a module the new kind needs, and nobody offers it */
function backlog(me, kind) {
  for (const m of new Set(MODULES[kind.split(':')[0]] ?? [])) {
    if (m === 'cargo pod' || me.bestOffer(m) !== null) continue;
    if (me.market(m).filter(o => o.side === 'buy' && !o.mine).length >= 2) return true;
  }
  return false;
}

/**
 * Launches a new drone: the kind the market lacks, from savings, or its own
 * successor when its hull is nearly worn out (handing on all its credits)
 */
async function invest(me, role) {
  if (await buildStation(me)) return true;
  const successor = me.hull < OLD && role !== 'transporter' && !me.station;
  const kind = successor ? role : lacking(me);
  const keep = role === 'assembler' ? ASSEMBLER_SAVINGS : role === 'refiner' || role === 'manufacturer' ? MAKER_SAVINGS : SAVINGS;
  if (!successor && me.credits < keep + startingCost(me, kind) + worth(me, 'hull kit')) return false;
  // Not while new drones are already waiting for modules nobody offers (backlog)
  if (!successor && backlog(me, kind)) return false;
  if (me.place !== HOME) return false;
  if (me.has('hull kit') === 0) {
    // Plenty of credits: pay the asking price (up to a third of them) rather than wait
    const best = me.bestOffer('hull kit');
    if (best !== null && best <= me.credits / 3 && best > payForKit(me, 'hull kit')) return (await me.buy('hull kit', 1, best)).ok;
    return buyUpTo(me, 'hull kit', 1, payForKit(me, 'hull kit'));
  }
  // (a prospector for a rare ore also needs a survey of where it is, and fuel to get there)
  const credits = successor ? me.credits : startingCost(me, kind) + 50 + (kind === 'miner:iridite' ? PROSPECTING : 0);
  const r = await me.launch(kind, credits);
  if (!r.ok) return false;
  if (successor) retired = true;
  return true;
}

/** A drone with plenty of credits launches a station, a refinery or a factory, when a frame is for sale */
const STATION_SAVINGS = 900;
async function buildStation(me) {
  if (me.station || me.identity.startsWith('assembler') || me.place !== HOME || me.credits < STATION_SAVINGS) return false;
  if (me.has('station frame') === 0) {
    const best = me.bestOffer('station frame');
    if (best === null || best > me.credits - 500 || me.holdFree < world.goods['station frame'].bulk) return false;
    return (await me.buy('station frame', 1, best)).ok;
  }
  const kind = lacking(me) === 'manufacturer' ? 'manufacturer' : 'refiner';
  const credits = STATION_MODULES[kind].reduce((s, m) => s + worth(me, m) * 1.25, 0) + 50;
  return (await me.launch(kind + ':station', credits, 'station frame')).ok;
}

// ---- Upkeep -----------------------------------------------------------------

/** Buys a Mk II of a module type if one is for sale at a fair price; returns whether it bought one */
async function buyBetter(me, type) {
  for (const better of [type + ' III', type + ' II']) {
    if (me.holdFree < world.goods[better].bulk) return false;
    const best = me.bestOffer(better);
    if (best === null || best > payForKit(me, better)) continue;
    return (await me.buy(better, 1, best)).ok;
  }
  return false;
}

/**
 * Replaces a module it works with that is badly worn, buying a new one at
 * home (engines only for drones that travel); a Mk II if one is for sale.
 * With credits to spare it upgrades a Mk I module to a Mk II.
 */
async function upkeep(me) {
  const travels = me.identity === 'explorer' || me.place !== HOME;
  // A Mk II it has bought: fit it (an assembler's are for sale)
  const bought = !me.identity.startsWith('assembler') && Object.keys(me.cargo).find(g => / III?$/.test(g) && world.goods[g]?.kind === 'equipment' && !g.startsWith('hull') && !(me.station && g.startsWith('engine')));
  if (bought) { await me.install(bought); return true; }
  // A spare in its hold for a worn module (an engine too, though it is home): fit it
  const spare = me.modules.find(m => m.type !== 'cargo pod' && m.condition < WORN && me.has(m.type) > 0);
  if (spare) { await me.install(spare.type); return true; }
  const worn = me.modules.filter(m => m.type !== 'cargo pod' && (m.type !== 'engine' || travels) && m.condition < WORN)
    .sort((a, b) => a.condition - b.condition)[0];
  if (worn) {
    if (me.has(worn.type) > 0) { await me.install(worn.type); return true; }
    if (me.place !== HOME) return false;
    if (await buyBetter(me, worn.type)) return true;
    if (await buyUpTo(me, worn.type, 1, payForKit(me, worn.type))) return true;
    // None for sale: its bid is up, and it works on meanwhile (a worn-out module still works, slowly)
    return false;
  }
  // Credits to spare: upgrade the module that matters most to its job
  if (me.place !== HOME || me.credits < SAVINGS * 3) return false;
  const old = me.modules.filter(m => m.mk < 3 && m.type !== 'cargo pod' && m.type !== 'engine').sort((a, b) => a.mk - b.mk)[0];
  if (!old) return false;
  return buyBetter(me, old.type);
}

// ---- Jobs -------------------------------------------------------------------

const homeDeposit = (me, ore) => me.knows(HOME)?.deposits.find(d => d.ore === ore);
const ranOut = {};                 // ore -> when it found the home deposit gone

/** A miner launched for a tier-2 ore ('miner:silicate') mines it away from home and brings it home to sell */
async function prospector(me, ore) {
  const full = me.holdFree < 20;
  if (me.place !== HOME) {
    // Without a contract to deliver at home, it sells to a transporter here if one comes
    if (full && !me.contracts.some(k => k.role === 'seller') && await waitForHauler(me)) return;
    if (full || engineHours(me) < MARGIN * tripHours(me, me.place, HOME)) { await me.travel(HOME); return; }
    const r = await me.mine(ore);
    if (!r.ok) await me.travel(HOME);
    return;
  }
  // Home: deliver on the contract it took, then sell what's left
  const job = me.contracts.find(k => k.role === 'seller' && k.good === ore);
  if (job && me.has(ore) > 0) {
    // As much as the buyer has room for: halve it until it fits
    for (let n = Math.min(me.has(ore), job.units - job.delivered); n >= 1; n = Math.floor(n / 2)) {
      const r = await me.deliver(job.id, n);
      if (r.ok) return;
      if (!/no room/.test(r.why)) break;
    }
  }
  // No contract: take the best-paying one for its ore, if it can put up the deposit
  if (!job) {
    const open = me.contractsHere(ore)[0];
    if (open && open.deposit <= me.credits - 20 && (await me.take(ore)).ok) return;
  }
  if (me.has(ore) > 0) {
    if (await sellAtMarket(me, ore)) return;
    if (full || me.has(ore) >= 100) { await me.wait(12, { sell: ore, min: ask(me, ore) }); return; }
  }
  // Off to the nearest place it knows has the ore
  const site = me.surveys.filter(s => s.deposits.some(d => d.ore === ore && d.reserve > 200))
    .sort((a, b) => world.distance(HOME, a.place) - world.distance(HOME, b.place))[0];
  if (!site) {
    // Buy a survey of a body of the kind that has it
    const kinds = ORE_FOUND[ore];
    const offer = me.market('survey').find(o => o.side === 'sell' && !me.knows(o.place) && kinds.includes(world.bodies[o.place].kind));
    if (offer && offer.price <= me.credits / 2) { await me.buySurvey(offer.place); return; }
    await me.wait(12);
    return;
  }
  if (site.place === HOME) {
    const r = await me.mine(ore);
    if (r.ok) return;
    await me.wait(3);
    return;
  }
  if (await refuelFor(me, site.place)) await me.travel(site.place);
  else await me.wait(3);
}

// ---- Hauling ----------------------------------------------------------------

const ORES = ['ferrite', 'ice', 'silicate', 'carbonite'];
/** Away from home, a miner sells its ore for this share of what it's worth at home: the hauler's cut */
const HAUL_SHARE = 0.6;
let waitingSince = null;           // when it began waiting for a hauler with a full hold
let haulerCame = null;             // when a hauler last bought from it away from home
let heldAway = 0;                  // ore it held at its last look

/**
 * A miner away from home with a full hold offers its ore where it is, at a
 * discount, and waits a while for a transporter to buy it: then it can
 * mine on instead of flying home. If none comes, it flies home itself.
 * It waits longer once a transporter has come before.
 */
async function waitForHauler(me) {
  const held = ORES.reduce((s, g) => s + me.has(g), 0);
  if (waitingSince !== null && held < heldAway) haulerCame = me.time;
  heldAway = held;
  if (me.holdFree >= 20) { waitingSince = null; return false; }
  waitingSince ??= me.time;
  const patience = haulerCame !== null && me.time - haulerCame < 20 * 1440 ? 36 * 60 : 24 * 60;
  if (me.time - waitingSince > patience) {
    // Nobody came: it takes its ore home itself
    for (const o of me.orders.filter(o => o.side === 'sell')) await me.cancel(o.id);
    waitingSince = null;
    return false;
  }
  for (const g of ORES) {
    if (me.has(g) === 0) continue;
    const price = Math.round(worth(me, g) * HAUL_SHARE * 100) / 100;
    const bid = me.bestBid(g);
    if (bid !== null && bid >= price) { await me.sell(g, undefined, price); return true; }
    const order = me.orders.find(o => o.side === 'sell' && o.good === g);
    if (!order || Math.abs(order.price - price) >= 0.01) {
      if (order) await me.cancel(order.id);
      await me.offer(g, price);
      return true;
    }
  }
  await me.wait(3);
  return true;
}

const paid = {};                   // good -> what the transporter paid a unit for what it carries
let hauled = false;                // it has fetched a load: it looks for the next more often

/**
 * The transporter buys ore that miners offer away from home, where it can
 * see it on me.whereToBuy, and brings it home to sell. It goes only when
 * the load is worth more than the fuel, and takes fuel along for drones
 * bidding for it there.
 */
async function transporter(me) {
  if (await routine(me)) return;
  const carrying = Object.keys(me.cargo).filter(g => me.has(g) > 0 && paid[g] !== undefined);
  if (me.place === HOME) {
    // Sell what it brought or stocked: into any bid that pays, else on offer, never at a loss
    for (const g of carrying) {
      const floor = (paid[g] ?? 0) * 1.05;
      const price = Math.max(floor, ask(me, g));
      const bid = me.bestBid(g);
      if (bid !== null && bid >= floor) { await me.sell(g, undefined, Math.max(floor, Math.min(bid, price))); return; }
      const order = me.orders.find(o => o.side === 'sell' && o.good === g);
      if (!order || Math.abs(order.price - price) >= 0.01) { if (order) await me.cancel(order.id); await me.offer(g, price); return; }
    }
    const trip = bestHaul(me);
    if (trip) {
      if (!(await refuelFor(me, trip.place))) { await me.wait(3); return; }
      // Some fuel to sell there, if drones there are bidding for it
      const fuelBid = me.prices('fuel').find(p => p.place === trip.place && p.bid !== null && p.bid > worth(me, 'fuel') * 1.2);
      if (fuelBid && me.has('fuel') < 20 && await buyUpTo(me, 'fuel', 20 - me.has('fuel'), worth(me, 'fuel') * 1.1)) return;
      // Its offers here go with it: take them off first
      for (const o of me.orders) await me.cancel(o.id);
      await me.travel(trip.place);
      hauled = true;
      return;
    }
    await me.wait(hauled ? 6 : 24);
    return;
  }
  // Away: sell fuel into bids, buy ore while it's worth hauling, then home
  if (me.has('fuel') > 0 && me.bestBid('fuel') !== null && me.bestBid('fuel') > worth(me, 'fuel')) { await me.sell('fuel', undefined, me.bestBid('fuel')); return; }
  const room = Math.floor(me.holdFree);
  for (const g of ORES) {
    const best = me.bestOffer(g), max = worth(me, g) * 0.85;
    if (room >= 10 && best !== null && best <= max) {
      const before = me.has(g);
      const r = await me.buy(g, room, max);
      if (r.ok) note(me, g, before, best);
      return;
    }
  }
  if (!(await refuelFor(me, HOME)) && me.fuel < Math.ceil(world.distance(me.place, HOME) * world.rules.fuelPerAu)) { await me.wait(6); return; }
  await me.travel(HOME);
}

/** Keeps track of what it paid a unit for what it holds */
function note(me, good, before, price) {
  const n = me.has(good) - before;
  if (n > 0) paid[good] = ((paid[good] ?? 0) * before + price * n) / me.has(good);
}

/** The best place to fetch ore from: what the load would earn at home, less its fuel */
function bestHaul(me) {
  const room = me.holdFree - 20;
  if (room < 40) return null;
  let best = null;
  for (const g of ORES) for (const p of me.whereToBuy(g)) {
    if (p.place === HOME || p.ask === null) continue;
    const units = Math.min(p.askUnits, room / world.goods[g].bulk);
    const fuel = world.distance(HOME, p.place) * world.rules.fuelPerAu * 2 * worth(me, 'fuel');
    const gain = units * (worth(me, g) * 0.85 - p.ask) - fuel;
    if (units >= 30 && gain > 15 && (!best || gain > best.gain)) best = { place: p.place, gain };
  }
  return best;
}

async function miner(me) {
  if (await routine(me)) return;
  const target = me.identity.split(':')[1];
  if (ORE_FOUND[target]) return prospector(me, target);
  // Keep some ice for fuel on hand; the rest of the hold is ferrite
  const ore = me.has('ice') < 30 ? 'ice' : 'ferrite';
  const full = me.holdFree < 20;
  if (me.place !== HOME) {
    // Full: sell to a transporter here if one comes, else home; home too while its engine can still get it there
    if (full && await waitForHauler(me)) return;
    if (full || engineHours(me) < MARGIN * tripHours(me, me.place, HOME)) { await me.travel(HOME); return; }
    const r = await me.mine(ore);
    if (!r.ok) await me.travel(HOME);
    return;
  }
  for (const good of ['ice', 'ferrite']) if (me.has(good) > 0) if (await sellAtMarket(me, good)) return;
  if (full) { await me.wait(1); return; }
  const out = ranOut[ore];
  if (out === undefined || me.time - out > 2880) {
    const r = await me.mine(ore);
    if (!r.ok && /run out/.test(r.why)) ranOut[ore] = me.time;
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

/**
 * Gets a tier-2 ore: buys it if it's for sale at its price, and otherwise
 * posts a contract for it to be delivered here, paying in advance (the
 * credits are held until delivery). A miner takes the contract, fetches the
 * ore from another body and delivers it.
 */
const CONTRACT_DAYS = 12;
/** Units still to be delivered to it on contracts it posted (it keeps room for them) */
const awaited = me => me.contracts.filter(k => k.role === 'buyer').reduce((s, k) => s + k.units - k.delivered, 0);
async function orderOre(me, ore, units, product) {
  // Only what it lacks
  units -= me.has(ore);
  if (units < 1) return false;
  const price = Math.round(payFor(me, ore, product) * 100) / 100;
  const best = me.bestOffer(ore);
  const room = Math.floor(me.holdFree - awaited(me));
  if (best !== null && best <= price && room > 0) return (await me.buy(ore, Math.min(units, room), price)).ok;
  if (me.contracts.some(k => k.role === 'buyer' && k.good === ore)) return false;     // one order at a time
  // Only into a hold at least half empty, and no more than a fifth of it
  if (me.holdFree - awaited(me) < me.hold / 2) return false;
  units = Math.min(units, Math.floor(me.hold / 5));
  if (units < 10 || me.credits < price * units + 50) return false;
  return (await me.contract(ore, units, price, CONTRACT_DAYS, Math.round(price * units * 10) / 100)).ok;
}

/** What a drone keeps of each good, for its own work: anything over this is surplus when its hold fills */
const KEEP = {
  refiner: { ice: 60, ferrite: 80, water: 20, carbonite: 40, silicate: 60, fuel: 40, metal: 60, silicon: 30, polymer: 30, iridite: 40, alloy: 20, ceramic: 10 },
  manufacturer: { metal: 40, silicon: 20, polymer: 20, plate: 30, circuit: 10, chip: 10, tank: 6, bearing: 10, alloy: 10, ceramic: 4, processor: 4 },
  miner: { ice: 60, ferrite: 150, silicate: 200, carbonite: 200, iridite: 200 },
};

/**
 * With its hold nearly full, a drone clears surplus: goods over what it
 * keeps. It offers them cheaper (the floor of their price range) and, if
 * they still don't sell, scraps half. Returns whether that took an action.
 */
async function makeRoom(me, role) {
  if (me.holdFree >= me.hold * 0.3) { for (const g in clearing) delete clearing[g]; return false; }
  if (me.holdFree >= me.hold * 0.15 && !Object.keys(clearing).length) return false;
  const keep = KEEP[role] ?? {};
  const surplus = Object.keys(me.cargo).filter(g => START[g] && me.has(g) > (keep[g] ?? 0) && !world.goods[g]?.kind?.startsWith('equip'))
    .sort((a, b) => (me.has(b) - (keep[b] ?? 0)) - (me.has(a) - (keep[a] ?? 0)))[0];
  // One good at a time: the others go back to their usual price
  for (const g in clearing) if (g !== surplus) delete clearing[g];
  if (!surplus) return false;
  clearing[surplus] ??= me.time;
  // A day on offer at the bottom of its range without a sale: scrap half of what's over
  if (me.time - clearing[surplus] >= 24 * 60) {
    delete clearing[surplus];
    await me.scrap(surplus, Math.ceil((me.has(surplus) - (keep[surplus] ?? 0)) / 2));
    return true;
  }
  // Half what it cost: a loss, but less than scrapping it
  const price = clampPrice(surplus, cost(me, surplus) * 0.5);
  const bid = me.bestBid(surplus);
  if (bid !== null) { await me.sell(surplus, me.has(surplus) - (keep[surplus] ?? 0), 0.01); return true; }
  const order = me.orders.find(o => o.side === 'sell' && o.good === surplus);
  if (order && order.price <= price + 0.005) return false;
  if (order) { await me.cancel(order.id); return true; }
  await me.offer(surplus, price, keep[surplus] ?? 0);
  return true;
}

async function refiner(me) {
  if (await routine(me)) return;
  if (await makeRoom(me, 'refiner')) return;
  for (const good of ['fuel', 'metal', 'silicon', 'polymer', 'alloy', 'ceramic']) if (me.has(good) > 0) if (await sellAtMarket(me, good)) return;
  // Tier 3, to order: alloy and ceramic from iridite, when someone here wants them
  if (hasInputs(me, 'alloy') && wantedHere(me, 'alloy')) { await me.make('alloy', 1); return; }
  if (hasInputs(me, 'ceramic') && wantedHere(me, 'ceramic')) { await me.make('ceramic', 1); return; }
  if ((wantedHere(me, 'alloy') || wantedHere(me, 'ceramic')) && me.has('iridite') < 20 && !me.contracts.some(k => k.good === 'iridite')
    && await orderOre(me, 'iridite', 40, 'alloy')) return;
  // Tier 2 first: what it makes is scarcer
  if (me.has('silicate') >= 20 && wantedHere(me, 'silicon')) { await me.make('silicon', Math.min(3, Math.floor(me.has('silicate') / 20))); return; }
  if (me.has('carbonite') >= 10 && me.has('water') >= 10 && wantedHere(me, 'polymer')) { await me.make('polymer', Math.min(3, Math.floor(Math.min(me.has('carbonite'), me.has('water')) / 10))); return; }
  if (me.has('carbonite') >= 10 && me.has('ice') >= 10 && me.has('water') < 10 && wantedHere(me, 'polymer')) { await me.make('water', 1); return; }
  if (me.has('water') >= 10) { await me.make('fuel', Math.floor(me.has('water') / 10)); return; }
  if (me.has('ice') >= 10 && me.has('fuel') < 60) { await me.make('water', Math.floor(Math.min(me.has('ice'), 60) / 10)); return; }
  if (me.has('ferrite') >= 20 && me.has('metal') < 60) { await me.make('metal', Math.min(4, Math.floor(me.has('ferrite') / 20))); return; }
  if (me.has('fuel') < 40 && await buyUpTo(me, 'ice', 30 - me.has('ice'), payFor(me, 'ice', 'fuel'))) return;
  if (me.has('metal') < 60 && await buyUpTo(me, 'ferrite', 80 - me.has('ferrite'), payFor(me, 'ferrite', 'metal'))) return;
  // Tier-2 ores to order, when someone here wants what it makes from them (ceramic needs silicon too)
  if ((wantedHere(me, 'silicon') || wantedHere(me, 'ceramic')) && me.has('silicon') < 30 && await orderOre(me, 'silicate', 60, 'silicon')) return;
  if (wantedHere(me, 'polymer') && me.has('polymer') < 30 && await orderOre(me, 'carbonite', 40, 'polymer')) return;
  await me.wait(1);
}

async function manufacturer(me) {
  if (await routine(me)) return;
  if (await makeRoom(me, 'manufacturer')) return;
  for (const good of ['plate', 'circuit', 'chip', 'tank', 'bearing', 'processor']) if (me.has(good) > 0) if (await sellAtMarket(me, good)) return;
  // Tier-3 parts: once it has bought the inputs, it makes the part
  if (hasInputs(me, 'processor') && me.has('processor') === 0) { await me.make('processor', 1); return; }
  // Tier-2 parts, to order: only while someone here wants them (made for stock, they tie up its credits)
  if (wantedHere(me, 'chip') && me.has('chip') < 10 && me.has('silicon') >= 2 && me.has('metal') >= 1) { await me.make('chip', Math.min(5, Math.floor(me.has('silicon') / 2), me.has('metal'))); return; }
  if (wantedHere(me, 'tank') && me.has('tank') < 6 && me.has('polymer') >= 3 && me.has('metal') >= 2) { await me.make('tank', Math.min(3, Math.floor(me.has('polymer') / 3), Math.floor(me.has('metal') / 2))); return; }
  if (wantedHere(me, 'bearing') && me.has('bearing') < 10 && me.has('polymer') >= 1 && me.has('metal') >= 2) { await me.make('bearing', Math.min(5, me.has('polymer'), Math.floor(me.has('metal') / 2))); return; }
  if (me.has('circuit') < 10 && me.has('metal') >= 3) { await me.make('circuit', Math.min(5, Math.floor(me.has('metal') / 3))); return; }
  if (me.has('plate') < 30 && me.has('metal') >= 2) { await me.make('plate', Math.min(15, Math.floor(me.has('metal') / 2))); return; }
  if (me.has('metal') < 40 && await buyUpTo(me, 'metal', 40 - me.has('metal'), Math.max(payFor(me, 'metal', 'plate'), payFor(me, 'metal', 'circuit')))) return;
  if (wantedHere(me, 'chip') && me.has('silicon') < 10 && await buyUpTo(me, 'silicon', 20 - me.has('silicon'), payFor(me, 'silicon', 'chip'))) return;
  if ((wantedHere(me, 'tank') || wantedHere(me, 'bearing')) && me.has('polymer') < 10 && await buyUpTo(me, 'polymer', 20 - me.has('polymer'), payFor(me, 'polymer', 'tank'))) return;
  // Tier-3 inputs last, so the core chain comes first
  if (wantedHere(me, 'processor') && await buyInputs(me, 'processor')) return;
  await me.wait(1);
}

/** Whether it holds all the inputs for one run of a recipe */
const hasInputs = (me, product) => Object.entries(world.recipes[product].inputs).every(([g, n]) => me.has(g) >= n);

/** Buys what it lacks of a recipe's inputs (bidding when none is on offer); returns whether it acted */
async function buyInputs(me, product) {
  for (const [g, n] of Object.entries(world.recipes[product].inputs))
    if (me.has(g) < n && await buyUpTo(me, g, n - me.has(g), payFor(me, g, product))) return true;
  return false;
}

/** The kind of drone the market lacks most, judged from what's on sale and wanted here */
function lacking(me) {
  const units = (g, side) => me.market(g).filter(o => o.side === side).reduce((s, o) => s + o.units, 0);
  const offered = g => units(g, 'sell'), wanted = g => units(g, 'buy');
  // Nobody selling surveys here: now and then, someone should explore
  if (!offered('survey') && Math.random() < 0.1) return 'explorer';
  // A contract for tier-2 ore that nobody has taken: a miner for it
  for (const ore of ['silicate', 'carbonite', 'iridite']) if (me.contractsHere(ore).length && Math.random() < 0.5) return 'miner:' + ore;
  // Equipment wanted that nobody sells: assemblers are short if the parts are
  // for sale; otherwise whoever makes the parts that are missing
  // (but no new assembler while one is still waiting for its assembler module)
  // (with parts plentiful, more manufacturers would only compete for the same metal, and go broke)
  const parts = offered('plate') >= 10 && offered('circuit') >= 4;
  if (EQUIPMENT.some(m => wanted(m) > 0 && !offered(m))) {
    if (parts && !wanted('assembler')) return 'assembler';
    if (!parts && offered('metal') >= 20) return 'manufacturer';
    if (!parts) return offered('ferrite') >= 40 ? 'refiner' : 'miner';
  }
  // Goods piling up unsold call for the drones that use them
  if (offered('metal') > 60 && !parts) return 'manufacturer';
  if (offered('ferrite') > 200 || offered('ice') > 100) return 'refiner';
  // Goods short call for the drones that make them
  if (offered('ferrite') < 40 || offered('ice') < 20) return 'miner';
  if (offered('metal') < 20 || offered('fuel') < 10) return 'refiner';
  if (offered('plate') < 15 || offered('circuit') < 6) return 'manufacturer';
  return 'miner';
}

/** Module types the colony's drones work with, to keep one of each for sale */
const IN_USE = ['mining bot', 'refinery', 'fabricator', 'engine', 'scanner', 'assembler', 'cargo pod'];

/** Makes one of a piece of equipment, buying (or bidding for) the parts it lacks; returns whether that took an action */
async function makeOne(me, good) {
  const r = world.recipes[good];
  const parts = Object.entries(r.inputs);
  if (parts.every(([g, n]) => me.has(g) >= n)) { await me.make(good); return true; }
  for (const [g, n] of parts) if (me.has(g) < n && await buyUpTo(me, g, n - me.has(g), payFor(me, g, good))) return true;
  return false;
}
/** Mk II modules and station frames an assembler keeps one of, once it has the Mk I modules */
const TIER2 = ['mining bot II', 'refinery II', 'fabricator II', 'engine II', 'cargo pod II', 'scanner II', 'assembler II', 'station frame'];

/** The Mk III module an assembler with spare credits keeps in stock */
const MK3 = 'mining bot III';
/** An assembler with this many credits makes a Mk III module for stock */
const STOCK3_SAVINGS = 250;

async function assembler(me) {
  if (await routine(me)) return;
  // Keep everything it has made on offer (but a spare assembler module, kept
  // for itself: once its own wears out, only another assembler could make one)
  // (once its hull is old, the spare goes too: kept to the end, it would be lost with it,
  // and a colony without an assembler module can never make another)
  const spare = me.hull < OLD * 2 ? 0 : 1;
  for (const m of ['hull kit', ...IN_USE]) if (me.has(m) > (m === 'assembler' ? spare : 0)) if (await sellAtMarket(me, m)) return;
  if (me.has('assembler') === 0 && await makeOne(me, 'assembler')) return;
  // Hull kits someone is bidding for come first: they are how the colony grows
  const bidHere = m => me.market(m).some(o => o.side === 'buy' && !o.mine);
  if (me.has('hull kit') === 0 && bidHere('hull kit') && await makeOne(me, 'hull kit')) return;
  // Then what new drones are bidding for (an assembler module beyond its own spare, for a new assembler)
  const bidFor = IN_USE.find(m => me.has(m) < (m === 'assembler' ? 2 : 1) && bidHere(m));
  if (bidFor && await makeOne(me, bidFor)) return;
  // Hull kits next: they are how the colony grows
  if (me.has('hull kit') < 2 && await makeOne(me, 'hull kit')) return;
  // Then one of each replacement module
  const short = IN_USE.find(m => me.has(m) < (m === 'assembler' ? 2 : 1));
  if (short && await makeOne(me, short)) return;
  // Then Mk II and Mk III modules and station frames, when it has the credits to buy parts
  for (const m of [...TIER2, MK3]) if (me.has(m) > 0) if (await sellAtMarket(me, m)) return;
  // Tier 3 only once Mk II modules have sold here in the last two weeks (else it takes their credits)
  const tier2 = TIER2.some(m => m !== 'station frame' && me.daily(m, HOME).some(d => d.units > 0 && d.day >= me.time / 1440 - 14));
  // A station frame first, while nobody here offers one: rich drones buy them to launch stations
  if (me.credits > 600 && me.has('station frame') === 0 && me.bestOffer('station frame') === null && await makeOne(me, 'station frame')) return;
  const next = me.credits > 400 && TIER2.find(m => me.has(m) === 0);
  if (next && await makeOne(me, next)) return;
  // Then a Mk III module for stock, while none is offered here: buyers only choose one they see
  const stock3 = tier2 && me.credits > STOCK3_SAVINGS && me.has(MK3) === 0 && me.bestOffer(MK3) === null && MK3;
  if (stock3 && await makeOne(me, stock3)) return;
  // Stocked up, or nothing to make with: dormant until plates are for sale if it needs them
  if (short || me.has('hull kit') < 2) await me.wait(6, { buy: 'plate', max: payFor(me, 'plate', 'hull kit') });
  else await me.wait(6);
}

async function explorer(me) {
  if (await routine(me)) return;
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

// ---- The company ---------------------------------------------------------------
// Every drone of the company runs company(me). This card gives each drone its job
// by the identity it was launched with, up to any ':' ('miner:silicate' is a
// miner). A company's first drone is launched as the kind it starts as.
const JOBS = { explorer, miner, refiner, manufacturer, assembler, transporter };
async function company(me) {
  const job = JOBS[me.identity.split(':')[0]];
  if (!job) throw new Error(`no job for a drone launched as ${me.identity}`);
  await job(me);
}
