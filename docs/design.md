# Frontiers design spec (draft)

Status: first draft for review ([#2](https://github.com/Ludocia/Frontiers/issues/2)). Settled so far: programs are written in **JavaScript**, and a game has **one company** ([#1](https://github.com/Ludocia/Frontiers/issues/1)). Everything else here is a proposal. Numbers are starting points for tuning, not decisions.

## The game in eight lines

1. You write one JavaScript program: your company. Load it as a card at the start; it can't be changed once the run begins.
2. Your first drones arrive through the Gate into a new, randomly generated solar system.
3. Each drone runs one of your program's **roles** (miner, refiner, hauler, builder…) on its own. It mines, refines, makes parts and builds new drones, with no limit on how many.
4. **Drones, not the company, hold credits and goods.** Goods pass between drones only by trade: one drone's order, filled by another.
5. **The Gate** is the outside market. It buys what the system exports and sells what it can't make yet, at prices that fall the more you sell and rise the more you buy.
6. Equipment wears out, deposits run low, and the Gate's prices shift, so an economy has to keep adapting to last.
7. The run plays as fast as your computer allows, for a set length (a game year), and charts show the economy as it grows.
8. You're scored on how large, varied and lasting your economy is. Everyone playing the same scenario (same seed) can compare scores.

## Goals

- **Teach programming.** It follows on from Advolition: the same language, cards, editor and style of lessons, then functions, roles, shared state, planning and prices.
- **Show economics at work.** Specialization, trade, prices as signals, supply chains, scarcity, depreciation, and the difference between central planning and markets.
- **A good watch.** A run should tell a story: the first refinery, the first new drone, a price spike, a collapse and recovery.
- **Repeatable.** The same program and seed always give the same run, so a change can be tested fairly (as Advolition's Test against does).

## The world

### Generating the system

A seed generates a star and 6–12 bodies: rocky planets, gas giants with moons, asteroid belts (as a few clusters), comets on long orbits, and **the Gate**, a station at the system's edge. Bodies sit at fixed places; orbits are not simulated. Travel time and fuel depend on the distance between places.

Each body has **deposits**: an ore, an **abundance** (units a mining run yields) and a **reserve** that refills slowly. Most kinds of body favour certain ores (asteroids: ferrite; comets and icy moons: ice), so no single place has everything. Generation guarantees every ore the starter roles need is reachable.

### Time

- **1 tick = 1 game minute.** Actions take game time: a mining run about an hour, refining about an hour, travel hours to days.
- The engine wakes drones in **rounds**: every drone whose action finished in the last 10 ticks (the benchmark's window) is woken in one batch.
- A run lasts **365 game days** by default. The benchmark ran 0.5–1 million decisions a second, so even 10,000 drones would play a game year in minutes.

## Goods

Four tiers. **Bold** goods are in the first playable version (MVP); the rest come later.

| Tier | Goods | Made from (all need a module, below) |
|---|---|---|
| Ores | **Ferrite**, **Ice**, Silicate, Carbonite | Mined from deposits |
| Refined | **Metal** (ferrite), **Water** (ice), **Fuel** (water), Silicon (silicate), Polymer (carbonite + water) | Refined |
| Parts | **Plate** (metal), **Circuit** (metal; later + silicon), Tank (plate + polymer), Bearing (metal) | Made |
| Equipment | **Hull**, **Engine**, **Mining bot**, **Refinery**, **Fabricator**, Cargo pod, Repair kit | Made from parts |

A **drone** is a hull with up to 4 modules installed. Building one is `build`, a long action that turns a hull and its modules into a new drone.

Recipes and their exact quantities live in one data file, with a check that every chain pays (see "Balance").

## Drones

- **Hull:** 4 module slots, a cargo hold (100 units), a fuel tank (50).
- **Modules** decide what a drone can do:

  | Module | Lets it |
  |---|---|
  | Engine | travel (without one, a drone stays put: a station) |
  | Mining bot | mine |
  | Refinery | refine |
  | Fabricator | make parts and equipment, and build drones |
  | Cargo pod | carry 100 more |

  Four slots, with an engine in one, means no drone can mine, refine and fabricate while also moving goods. **Specialization and trade come from the slots.**
- **Wear.** Each use takes a little off a module's condition. At zero it breaks. A repair kit (made from parts) restores it. Worn equipment keeps the factories busy.
- **Fuel.** Travel burns fuel by distance. A drone with an empty tank is stranded until someone sells it fuel.
- **Credits and goods** are the drone's own. A new drone gets its starting credits from the drone that built it.

## Your program

One card, one JavaScript file. It names a role for each kind of drone; each role is an `async` function that runs for that drone's life:

```js
// @name Prospector Co.
// @colour #e0a030

const roles = {
  async miner(me) {
    while (true) {
      if (me.cargo.free === 0) await sellOre(me);
      else await me.mine('ferrite');
    }
  },

  async builder(me) { /* ... */ },
};

// Where the first drones start: which role each runs
function arrive(fleet) {
  fleet[0].role = 'builder';
  fleet[1].role = 'miner';
}
```

- **Actions take time** and are awaited: `await me.travel(place)`, `me.mine(ore)`, `me.refine(recipe)`, `me.make(recipe, n)`, `me.build(role, modules, credits)`, `me.install(module)`, `me.repair(module)`, `me.wait(hours)`. Each returns its result, or a failure with a reason (`{ ok: false, why: 'no fuel' }`).
- **Trading** is also awaited: `me.offer(good, n, price)` and `me.bid(good, n, price)` post orders where the drone is; `me.buy(order, n)` and `me.sell(order, n)` fill another drone's order there; `me.cancel(order)`. Orders at the Gate trade with the outside market.
- **Looking around doesn't take time:** `me.cargo`, `me.fuel`, `me.credits`, `me.modules`, `me.place`, and `world.orders(place)`, `world.deposits(place)`, `world.distance(a, b)`, `world.gate.prices`. These are read from the data the engine sends each round, with no call to the engine.
- **Drones share the program's variables.** They run in one worker, so a global list of jobs or prices is shared by all of them. That's allowed, and part of what is taught: shared state, and its pitfalls. What they can't share is goods and credits: those move only by trade.
- **Mistakes** are explained as in the benchmark's checks: a missing `await`, waiting for something that isn't an action, an error with the drone and line, a role that ends. A drone whose role throws stops, and the run goes on. **An endless loop stops the whole company**, so the run ends there, with the message saying which drone looped.
- **Repeatable.** `Math.random` is seeded from the run's seed; `Date` and timers are removed.

## Markets

- **Order books at each place.** A drone posts buy and sell orders where it is. Another drone at the same place fills them, whole or in part. An order stays until it is filled, cancelled or its drone leaves.
- **No gifts.** Goods and credits move only by trade, apart from a builder's starting credits for a new drone. Without this rule, one program could move everything directly and there would be no economy, just a factory. (Open question: is this too strict for beginners? See below.)
- **No taxes, loans or shares.** Credits enter only through the Gate (by exports) and the starting endowment, and leave only through it (by imports).

### The Gate

The Gate is the system's link to the home worlds. It gives credits a meaning: without it, every buyer and seller is your own code, so prices could be anything.

- It **buys** every good, and **sells** goods the system may not make yet (parts and modules at first, at a premium; never ore).
- **Its prices move with you.** Each good has a list price. The Gate's bid falls the more you sell in a short time, and its ask rises the more you buy, recovering over a few game days (as Ex Machinis's House does, #927). Dumping a load in one go pays badly; a steady flow pays well.
- **Higher tiers pay more per hour.** List prices come from recipes: each good pays for its inputs, fuel and time, plus a margin that grows up the tiers (Ex Machinis lesson 29). Otherwise players only mine.
- **Demand shifts.** Scenario events move list prices (a boom in metal, a glut of fuel), so an economy that only does one thing is exposed.
- **Distance matters.** The Gate is at the edge of the system. Hauling to it takes time and fuel, so goods used inside the system are worth more than goods shipped out.

## Scoring

A scorecard, shown live and at the end:

| Measure | What it counts |
|---|---|
| **Size** | Working drones, and goods made a day |
| **Trade** | Value traded between drones a day, and exports to the Gate |
| **Variety** | Distinct goods made, and the highest tier reached |
| **Connections** | Distinct pairs of roles that trade with each other |
| **Lasting** | How steady size and trade stay over the last quarter of the run, and how well they recover from a scripted shock (a deposit runs out, the Gate stops buying metal for 30 days) |

The score is a weighted total of these, in points, so that one number can be compared on a scenario's leaderboard while the scorecard shows where the points came from. The weights need tuning.

## Scenarios

A scenario is a seed plus settings: the starting fleet (for example, 2 drones: a builder with a fabricator and a miner with a mining bot and refinery), starting credits, the length of the run, the shocks and when they happen, and which goods the Gate sells. The first scenarios are a gentle one for learning and a harsher one for competition.

## Screens

- **Workshop:** load a card, read and edit its code (Advolition's editor), pick a scenario, run.
- **The run:** a map of the system with drones moving and trade routes drawn; charts of population, prices, trade volume, stocks, deposits and the money supply; an event feed ("first refinery built", "metal price falls by half", "drone 41 stranded without fuel"); a drone inspector with its log; the scorecard. Speed: pause, 1× up to maximum.
- **Results:** the final scorecard, compared with your earlier runs on the same scenario.

## How it's built

- **Three threads:** the page (screens and charts), a **simulation worker** (engine, world, markets), and a **company worker** (the player's program, sandboxed as Advolition's `sandbox.ts` does: no network, storage or other workers). Keeping the program out of the simulation worker means it can't change its own score.
- **Each round,** the engine sends the company worker the drones to wake, each with its action's result and its own state, plus the world data drones can read. It gets back each drone's next action. This is the benchmark's `js-workers-await` with a 10-tick window: about 0.5 µs a decision at 10,000 drones, and 6 µs at 100.
- The engine posts **chart data** to the page a few times a second, not every round.
- Written in TypeScript, like Advolition; no server; hosted as a static site.

## Balance

Ex Machinis's lessons ([economy playbook](https://github.com/Ludocia/ExMachinis/blob/main/documents/economy-playbook.md)) that apply here:

- **Deposits size the economy.** A deposit's refill rate caps the drones it can support. Spread deposits, so growth means spreading out.
- **Crowding.** Past a number of drones mining one deposit, each run yields less.
- **Every good needs a buyer,** or holds fill up and drones stop. The Gate buys everything.
- **Sell in portions.** The Gate's falling bid teaches this.
- **Check every chain pays.** A script reads the recipes and list prices and fails if any chain loses money, or pays less per hour than the tier below it (as Ex Machinis's `tools/balance/static_check.py` does).
- **Starter cards** prove each scenario can be played: a one-role card that survives, and a multi-role card that grows.

## The first playable version (MVP)

- The system generator with 2 ores (ferrite, ice), the Gate and 4–6 bodies.
- The bold goods above: 2 ores, 3 refined, 2 parts, 5 equipment.
- The engine: travel, mine, refine, make, build, install, order books and the Gate.
- The company worker with the program interface and its error messages.
- Charts for population, prices and trade, an event feed, and the scorecard.
- A starter card and two lessons.

Then: more goods, wear and repair, shocks, more scenarios, cards, lessons and a class leaderboard.

## Open questions

1. **No gifts.** Is "goods move only by trade" right, or should a beginner's first card be allowed to hand goods over, with trade unlocked as a later lesson?
2. **Roles.** Can a drone change its role (`me.become('hauler')`), or is a role for life?
3. **The end of a run.** Is a fixed length right, or should a run end when the economy collapses, with time survived as a score?
4. **Stations.** Should drones without engines (factories, depots) be encouraged, for example with more slots?
5. **Information.** Does a drone know every place's order books and deposits, or only what it has seen and what other drones report (as in Advolition, where robots only know what they have scanned)?
6. **Scoring weights.** Which matters most: size, variety or lasting?
