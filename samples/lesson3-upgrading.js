// Lesson 3: Upgrading
//
// @name Lesson 3: Upgrading
// @description Tutorial lesson 3. Modules wear out with use. A chain of four drones turns ferrite into metal, plates and circuits, and the assembler makes new mining bots from them; the miner fits a new bot whenever one wears down.
// @designer Frontiers tutorial
// @version 2.0
// @traits Miner, Refiner, Manufacturer, Assembler
// @start miner, refiner, manufacturer, assembler
//
// WHAT THIS LESSON TEACHES
// Wear, replacing parts, and a supply chain.
//
// Every module wears as it works: a mining bot loses 1/400 of its
// condition for each hour it mines, and a bot at 0.6 mines 60% as much.
// me.modules lists a drone's modules with their condition. A drone
// replaces one by buying a new one and fitting it with me.install(): the
// new module goes in place of the one of that type that does least.
//
// Nobody starts with spare parts: they must be made. This card plays as
// four companies, a chain, each selling to the next:
//   1. the miner mines ferrite and keeps it on offer,
//   2. the refiner buys ferrite and makes metal (20 ferrite: 10 metal),
//   3. the manufacturer buys metal and makes plates and circuits,
//   4. the assembler buys plates and circuits and makes mining bots,
//   5. the miner buys a mining bot when one of its own is worn, and fits it.
// The first module made earns the "First module" milestone.
//
// TRY THIS (Edit a card on the Colony page, change it, Save, and press Run; a run of 40 days shows it all)
// - Look: open the miner in the Drones table. Its modules chart shows each
//   bot wearing down, and a new one fitted. Its log says when.
// - Wear: set WORN to 0.3. The miner keeps its old bots longer: does it
//   mine more or less over the run? (Watch the Output chart.)
// - Prices: set BOT_PRICE to 120. Can the miner still afford a new bot?
//   Who ends up with the money? (The Where the money is chart.)
// - Money: by day 40 the manufacturer has spent nearly all its credits on
//   plates, and the miner holds most of the colony's money, because only
//   one mining bot is bought every couple of weeks. Try stopping the
//   manufacturer at 12 plates: what happens to the refiner and the miner
//   then? An economy needs its money to go round.
// - More of them: have the miner fit a third mining bot in place of its
//   cargo pod. More bots mine faster, but its hold gets smaller.
// - Mk II: a 'mining bot II' mines 1.5 times as much a run (it wears at the same pace),
//   but it needs chips and bearings, made from tier-2 ores. The Pioneer
//   cards make them: see buyBetter() and the assembler's TIER2 list there.
// - Stations: a station is a drone with 8 slots and no engine, launched
//   from a 'station frame' with me.launch('refiner:station', credits,
//   'station frame'). The Pioneer cards' buildStation() shows one way.

const FERRITE_PRICE = 1, METAL_PRICE = 3, PLATE_PRICE = 7, CIRCUIT_PRICE = 10, BOT_PRICE = 50;
/** The miner replaces a mining bot when its condition falls below this: early, so a short run shows it */
const WORN = 0.8;

/** A shared function: is this drone offering a good already? */
function offering(me, good) {
  return me.orders.some(o => o.side === 'sell' && o.good === good);
}

/** A shared function: buy up to n of a good here if it's on offer at `max` or less; returns whether it bought */
async function buyIfCheap(me, good, n, max) {
  const best = me.bestOffer(good);
  if (best === null || best > max || me.credits < best) return false;
  return (await me.buy(good, n, max)).ok;
}

/** The miner mines ferrite and sells it; it replaces worn mining bots */
async function miner(me) {
  // A new bot in the hold: fit it (in place of the most worn)
  if (me.has('mining bot') > 0) {
    const worst = Math.min(...me.modules.filter(m => m.type === 'mining bot').map(m => m.condition));
    await me.install('mining bot');
    console.log(`fitted a new mining bot in place of one at ${worst.toFixed(2)}`);
    return;
  }
  // A worn bot: buy a new one if one is on offer
  const worn = me.modules.some(m => m.type === 'mining bot' && m.condition < WORN);
  if (worn && await buyIfCheap(me, 'mining bot', 1, BOT_PRICE)) return;
  if (me.has('ferrite') > 0 && !offering(me, 'ferrite')) await me.offer('ferrite', FERRITE_PRICE);
  else if (me.holdFree >= 20) await me.mine('ferrite');
  else await me.wait(6);                   // hold full: wait for the refiner to buy
}

/** The refiner buys ferrite and makes metal */
async function refiner(me) {
  if (me.has('metal') > 0 && !offering(me, 'metal')) await me.offer('metal', METAL_PRICE);
  else if (me.has('ferrite') >= 20) await me.make('metal', Math.floor(me.has('ferrite') / 20));
  else if (!(await buyIfCheap(me, 'ferrite', 100, FERRITE_PRICE))) await me.wait(6);
}

/** The manufacturer buys metal and makes plates and circuits: four plates to every circuit, as a mining bot needs */
async function manufacturer(me) {
  for (const good of ['plate', 'circuit']) if (me.has(good) > 0 && !offering(me, good)) { await me.offer(good, good === 'plate' ? PLATE_PRICE : CIRCUIT_PRICE); return; }
  const next = (makes % 5 === 4) ? 'circuit' : 'plate';
  const needs = next === 'plate' ? 2 : 3;
  if (me.has('metal') >= needs) { await me.make(next); makes++; return; }
  if (!(await buyIfCheap(me, 'metal', 20, METAL_PRICE))) await me.wait(6);
}
let makes = 0;                             // the manufacturer's count of what it has made

/** The assembler buys four plates and a circuit, and makes a mining bot; it keeps one on offer */
async function assembler(me) {
  if (me.has('mining bot') > 0) {
    if (!offering(me, 'mining bot')) await me.offer('mining bot', BOT_PRICE);
    else await me.wait(6);                 // one on offer: wait until it sells
    return;
  }
  if (me.has('plate') >= 4 && me.has('circuit') >= 1) {
    await me.make('mining bot');
    console.log('made a mining bot');
    return;
  }
  if (me.has('plate') < 4 && await buyIfCheap(me, 'plate', 4 - me.has('plate'), PLATE_PRICE)) return;
  if (me.has('circuit') < 1 && await buyIfCheap(me, 'circuit', 1, CIRCUIT_PRICE)) return;
  await me.wait(6);
}

// Every drone of the company runs company(me). Each company playing this
// card starts as a different kind (the deck says which), and its first drone
// is launched with that kind as its identity: company(me) reads the identity
// and does that job.
const JOBS = { miner, refiner, manufacturer, assembler };
async function company(me) {
  await JOBS[me.identity](me);
}
