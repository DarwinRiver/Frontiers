// Lesson 1: One Drone's Loop
//
// @name Lesson 1: One Drone
// @description Tutorial lesson 1. One drone, the miner, works in a loop: it mines ice until its hold is nearly full, then puts the ice up for sale. The other drones wait.
// @designer Frontiers tutorial
// @version 2.0
// @traits Miner, Patient
//
// WHAT THIS LESSON TEACHES
// Functions for each kind of drone, await, if/else, and reading a drone's
// own state.
//
// Every drone is launched with the name of a function in your program, and
// runs it. Your six starting drones are launched as explorer, miner,
// refiner, manufacturer, assembler and transporter, so your program has an
// async function for each: miner(me) runs the miner, and so on. me is the
// drone itself: me.cargo is what it carries, me.holdFree how much room is
// left in its hold, and me.credits its money.
//
// A drone acts with await: `await me.mine('ice')` mines for an hour of game
// time and gives back what happened. While it waits, the other drones act.
// When its function returns, it is called again: so each function decides
// one thing to do, does it, and returns.
//
// This fleet:
//   1. the miner mines ice until its hold is nearly full,
//   2. then offers all its ice for sale at a price, and waits,
//   3. every other drone just waits (an idle drone doesn't wear out).
//
// TRY THIS (after each change, press Run; Max speed is fine)
// - Look: click drone 1 (the miner) in the Drones table. Its log shows what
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
async function miner(me) {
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

// Every other drone waits, 24 game hours at a time. They share one function
// of their own, rest(me), which each of theirs calls.
async function rest(me) { await me.wait(24); }

async function explorer(me) { await rest(me); }
async function refiner(me) { await rest(me); }
async function manufacturer(me) { await rest(me); }
async function assembler(me) { await rest(me); }
async function transporter(me) { await rest(me); }
