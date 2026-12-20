// Lesson 4: A Company Card
//
// @name Lesson 4: Ore Company
// @description Tutorial lesson 4. A whole company in one short card: miners that dig the ore the colony is short of, sell it at prices that find the market, replace worn bots, launch more miners when ore is short, and hand on to a successor before their hulls wear out.
// @designer Frontiers tutorial
// @version 2.0
// @traits Miner, Patient
// @start miner
//
// WHAT THIS LESSON TEACHES
// Writing a card for a deck: a company that does one job well and leaves
// the rest to the other cards.
//
// A deck is a set of cards; each card is a company that arrives with one
// drone and 1,000 credits. Companies never talk to each other: they meet
// only in the market. So a company card only has to do its own job, and
// trade. This one mines. "// @start miner" says it starts with a
// miner, and every drone of a company runs async function company(me):
// here every drone it launches is a miner too, so it needs no other job.
//
// Each miner, every time company(me) runs, does the first of these that
// applies:
//   1. old: its hull is nearly worn out, so it launches its successor and
//      hands it every credit,
//   2. fit: it has fewer mining bots than it wants (a new miner has none),
//      or one is worn, so it buys and fits one,
//   3. grow: it has savings and the colony is short of ore, or it is rich,
//      so it launches another miner with a stake of credits,
//   4. sell: it keeps what it has mined on offer, at a price that finds the
//      market (a floor: see Self-adjusting prices in the guide),
//   5. mine: it digs the ore that is shortest here; with a full hold it
//      waits until someone bids.
//
// SPENDING. Every company sells to the next one down the chain, and ore is
// where the chain starts, so credits pile up with the miners. Money only
// works while it moves: a miner that keeps it leaves the refiners and
// assemblers too poor to buy, and then nothing gets made. So a rich miner
// (RICH) spends: it grows even when ore isn't short (the hull kit and the
// new miner's bots pay the assemblers), replaces bots before they are worn
// (WORN_RICH), and drops its markup.
//
// TRY THIS
// - Play it in a deck: on the Deck page pick "Specialists" under Sample
//   deck, Remove Deep Vein Mining, then press the + card at the end of the
//   deck and add the sample "Lesson 4: Ore Company". Press Run. The Companies table under the score shows how your company does
//   against the others, and Trade by company (on the Economy page) shows
//   who it sells to.
// - Two of it: press the + card, choose "Write a new card", paste this
//   code into it, give it a name of its own, and Save. Do two ore companies compete, or does the
//   colony need both?
// - Prices: change MARKUP and FLOOR. Too high and ore sits unsold (Why it
//   stalled will say so); too low and your company stays poor.
// - Growth: lower GROW_AT. Does your company grow faster, or go broke
//   buying hull kits?
// - Spending: set RICH to 100000, so it never spends. Run the same seed
//   again: Money by company (on the Economy page) shows where the credits
//   go, and Why it stalled says what happens to the colony.
// - Where it struggles: in a 180-day game the home asteroid's ferrite runs
//   out after a month or two (the Ore left chart shows it), and these
//   miners never leave home or dig tier-2 ores, so the colony stalls. Give
//   them an engine and fuel, buy a survey of another body (me.buySurvey)
//   and mine there. The Specialist card's prospector() shows one way.
// - Ready for more? Write a refiner company that buys this card's ore.
//   The Specialist card is the Starter's code made into a company like
//   this one: its refiner(me) shows one way.

/** What ore is worth before any has traded, in credits a unit */
const START = { ferrite: 1, ice: 1 };
/** Sellers ask this much over what the ore has been selling for... */
const MARKUP = 0.2;
/** ...and let the price fall, a day at a time, to no less than this share of it */
const FLOOR = 0.6;
/** Mining bots a miner fits; a bot below WORN is replaced */
const BOTS = 2, WORN = 0.35;
/** A miner launches its successor when its hull is below OLD */
const OLD = 0.25;
/** A miner with more credits than this, when ore is short, launches another with STAKE */
const GROW_AT = 450, STAKE = 220;
/** After its first two weeks, a miner with more than RICH credits is rich: it spends (see SPENDING above) */
const RICH = 600, WORN_RICH = 0.6;

let retired = false;                   // this drone has launched its successor

/** What a good is worth here: its average price in the last day's trades, or START */
function worth(me, good) {
  return me.recent(good)?.average ?? START[good] ?? 1;
}

/** How much of a good others offer here */
function offered(me, good) {
  return me.market(good).filter(o => o.side === 'sell').reduce((s, o) => s + o.units, 0);
}

/** Buys one of a module (or a hull kit) if it's on offer at no more than `max`; otherwise bids for it so assemblers see it's wanted */
async function buyOne(me, good, max) {
  const best = me.bestOffer(good);
  if (best !== null && best <= max && best <= me.credits) return (await me.buy(good, 1, max)).ok;
  if (!me.orders.some(o => o.side === 'buy' && o.good === good)) return (await me.bid(good, Math.min(max, me.credits), 1)).ok;
  return false;
}

async function company(me) {
  const rich = me.credits > RICH && me.day >= 14;
  // A retired drone keeps the rest of its ore on offer and rests
  if (retired) { await me.wait(48); return; }

  // 1. Old: launch a successor and hand it everything
  if (me.hull < OLD) {
    if (me.has('hull kit') > 0) {
      const r = await me.launch('miner', me.credits);
      if (r.ok) { retired = true; console.log('launched my successor'); return; }
    } else if (await buyOne(me, 'hull kit', me.credits / 2)) return;
  }

  // 2. Fit: a new mining bot in the hold goes in; buy one when short or worn
  if (me.has('mining bot') > 0) { await me.install('mining bot'); return; }
  const bots = me.modules.filter(m => m.type === 'mining bot');
  if (bots.length < BOTS || bots.some(m => m.condition < (rich ? WORN_RICH : WORN))) {
    if (await buyOne(me, 'mining bot', Math.min(120, me.credits))) return;
    if (bots.length === 0) { await me.wait(12, { buy: 'mining bot', max: Math.min(120, me.credits) }); return; }
  }

  // 3. Grow: with savings, when the colony is short of ore, launch another miner
  const short = offered(me, 'ferrite') < 40 || offered(me, 'ice') < 20;
  if ((short || rich) && me.credits > GROW_AT && me.hull >= OLD) {
    if (me.has('hull kit') > 0) {
      const r = await me.launch('miner', STAKE);
      if (r.ok) { console.log(`launched a new miner with ${STAKE} credits`); return; }
    } else if (await buyOne(me, 'hull kit', me.credits / 3)) return;
  }

  // 4. Sell: keep what it mined on offer, at a price that finds the market
  for (const ore of ['ferrite', 'ice']) {
    if (me.has(ore) > 0 && !me.orders.some(o => o.side === 'sell' && o.good === ore)) {
      await me.offer(ore, worth(me, ore) * (1 + (rich ? 0 : MARKUP)), 0, { floor: worth(me, ore) * FLOOR });
      return;
    }
  }

  // 5. Mine the ore that's shortest here; with a full hold, wait for a buyer
  if (me.holdFree < 10) { await me.wait(24, { sell: 'ferrite', min: 0.1 }); return; }
  const ore = offered(me, 'ice') * 2 < offered(me, 'ferrite') ? 'ice' : 'ferrite';
  await me.mine(ore);
}
