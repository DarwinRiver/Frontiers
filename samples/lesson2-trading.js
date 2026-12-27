// Lesson 2: Trading Between Two Drones
//
// @name Lesson 2: Trading
// @description Tutorial lesson 2. The miner mines ice and sells it; the refiner buys the ice, turns it into water and then fuel, and sells the fuel. Credits change hands for every unit.
// @designer Frontiers tutorial
// @version 3.0
// @traits Miner, Refiner, Trader
// @start miner, refiner
//
// WHAT THIS LESSON TEACHES
// Functions of your own, buying and selling, and how money moves.
//
// No drone can give another anything: goods and credits only change hands
// by trading at the place where both are. A seller puts goods on offer at a
// price (me.offer); a buyer takes the cheapest offer there (me.buy), and the
// credits go straight to the seller. Neither knows who the other is.
//
// Making things takes recipes: a refinery turns 10 ice into 10 water, and
// 10 water into 10 fuel (me.make('water'), me.make('fuel')).
//
// The lesson's deck has two companies made from this card, one starting as a
// miner and one as a refiner:
//   1. the miner mines ice and keeps it on offer at ICE_PRICE,
//   2. the refiner buys ice, refines it into water, then into fuel,
//   3. the refiner keeps its fuel on offer at FUEL_PRICE.
// The first fuel earns the "First fuel refined" milestone on the scorecard.
//
// Play it for about 10 days, then press Stop. Watch trade stop by day 2 or 3:
// nobody uses fuel yet, so the refiner's hold fills with fuel it can't sell,
// it stops buying ice, and the miner's hold fills too. "Why it stalled" (on
// the Economy menu, once you pause or the game ends) says just that. A good
// only sells if someone needs it: the first TRY THIS below gives fuel a buyer.
//
// TRY THIS (Edit a card on the Colony page, change it, Save, and press Run)
// - Look: the Where the money is chart shows credits moving from the
//   refiner to the miner. Click each in the Drones table to see their logs.
// - Prices: raise ICE_PRICE to 8. The refiner can now afford much less ice:
//   when does it run out of credits? (Its log tells you.)
// - A buyer for fuel: change miner(me) so that, once it has sold some ice,
//   the miner buys 20 fuel (await me.buy('fuel', 20)) and puts it in its
//   tank with await me.refuel(20). Then fly it somewhere with
//   await me.travel(place) (world.bodies lists the places) and mine there.
//   Does trade keep going for longer?
// - Bidding: instead of buying what's on offer, the refiner can post a bid,
//   await me.bid('ice', 1.5, 50), and the miner can sell into it with
//   await me.sell('ice'). Which way earns the miner more?
// - Prices that find the market: guessing the right price is hard. Give an
//   offer a floor, me.offer('ice', 4, 0, { floor: 1 }), and a bid a cap,
//   me.bid('ice', 1, 50, { cap: 3 }). Each game day it goes unfilled, an
//   offer drops 10% (never below its floor) and a bid rises 10% (never above
//   its cap); after a day it traded, it moves back the other way. When the
//   two meet, they trade by themselves. Where do ice prices settle?
// - Next: Lesson 3 shows how modules wear out and how a chain of drones
//   makes new ones.
// - Ready for more? Open the Pioneers or Specialists sample deck to see a
//   whole economy: every kind of drone, prices that follow the market, and
//   new drones launched.

const ICE_PRICE = 2;
const FUEL_PRICE = 5;

/** A shared function: is this drone offering a good already? */
function offering(me, good) {
  return me.orders.some(o => o.side === 'sell' && o.good === good);
}

/** The miner mines ice and keeps it on offer */
async function miner(me) {
  if (me.has('ice') > 0 && !offering(me, 'ice')) {
    await me.offer('ice', ICE_PRICE);      // stays on offer until it's all sold
  } else if (me.holdFree >= 10) {
    await me.mine('ice');
  } else {
    await me.wait(6);                      // hold full: wait for a buyer
  }
}

/** The refiner buys ice, makes water and then fuel, and sells the fuel */
async function refiner(me) {
  if (me.has('fuel') > 0 && !offering(me, 'fuel')) {
    await me.offer('fuel', FUEL_PRICE);
  } else if (me.has('water') >= 10) {
    await me.make('fuel', Math.floor(me.has('water') / 10));
  } else if (me.has('ice') >= 10) {
    await me.make('water', Math.floor(me.has('ice') / 10));
  } else if (me.bestOffer('ice') !== null && me.credits >= me.bestOffer('ice') * 10) {
    const bought = await me.buy('ice', 50);   // up to 50, as far as its credits go
    if (bought.ok) console.log('bought', bought.units, 'ice for', bought.total, 'credits; now has', me.credits);
  } else {
    await me.wait(6);                         // no ice for sale (or no money): look again later
  }
}

// Every drone of the company runs company(me). Each company playing this
// card starts as a different kind (the deck says which), and its first drone
// is launched with that kind as its identity: company(me) reads the identity
// and does that job.
const JOBS = { miner, refiner };
async function company(me) {
  await JOBS[me.identity](me);
}
