// Lesson 1: One Drone's Loop
//
// @name Lesson 1: One Drone
// @description Tutorial lesson 1. One drone, a miner, works in a loop: it mines ice until its hold is nearly full, then puts the ice up for sale.
// @designer Frontiers tutorial
// @version 3.0
// @traits Miner, Patient
// @start miner
//
// WHAT THIS LESSON TEACHES
// The company function, await, if/else, and reading a drone's
// own state.
//
// A card is a company. It arrives with one drone, here a miner (the
// "// @start miner" line), and every drone of the company runs your
// async function company(me). me is the drone itself: me.cargo is what it carries, me.holdFree how much room is
// left in its hold, and me.credits its money.
//
// A drone acts with await: `await me.mine('ice')` mines for an hour of game
// time and gives back what happened. While it waits, the other drones act.
// When its function returns, it is called again: so each function decides
// one thing to do, does it, and returns.
//
// This company:
//   1. the miner mines ice until its hold is nearly full,
//   2. then offers all its ice for sale at a price, and waits.
//
// The lesson runs 5 days (the Days box): with nobody to buy its ice, the
// miner's hold is full by the end of the first day and there is nothing
// more to see. Clear the Days box to let it play on.
//
// TRY THIS (Edit the card on the Deck page, change it, Save, and press Run; Max speed is fine)
// - Look: click the miner in the Drones table. Its log shows what
//   console.log printed, and its hold fills with ice.
// - Variables: change 'ice' to 'ferrite'. The Ore left chart shows which
//   deposit it is digging into.
// - if/else: mine ferrite when it has more ice than ferrite, and ice
//   otherwise, so it keeps some of both.
// - Numbers: change PRICE. Nobody buys yet (that's lesson 2), so the
//   Market volume chart stays empty whatever you pick.
// - Ready for more? Lesson 2 has a second drone buy the ice and turn it
//   into fuel.

const ORE = 'ice';     // what the miner digs
const PRICE = 2;       // credits it asks for each unit

// The miner: called again and again, it does one thing each time
async function company(me) {
  if (me.holdFree >= 10) {
    // Room left: mine for an hour.
    const result = await me.mine(ORE);
    if (!result.ok) console.log('could not mine:', result.why);
  } else if (me.orders.length === 0) {
    // Hold full and nothing on offer yet: offer all of it.
    console.log('hold full: offering', me.has(ORE), ORE, 'at', PRICE);
    await me.offer(ORE, PRICE);
  } else {
    // Already on offer: wait half a day and look again.
    await me.wait(12);
  }
}

