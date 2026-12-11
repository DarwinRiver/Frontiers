# Frontiers design spec (draft 2)

Status: draft for review ([#2](https://github.com/Ludocia/Frontiers/issues/2)). Settled so far:
- Programs are written in **JavaScript**, and a game has **one company** ([#1](https://github.com/Ludocia/Frontiers/issues/1)).
- **The system is closed**: no outside market, no producers or consumers beyond the drones.
- The player starts with **a few drones, each equipped for one part of the economy**: mining, refining, manufacturing, assembling and transporting.

Everything else here is a proposal. Numbers are starting points for tuning, not decisions.

## The scenario

A handful of company drones arrive at a new star system with nothing but what they carry on board. No one is there to buy from or sell to, and nothing can come from outside. Their task is to **colonize the system**: to build, from nothing, the production chains and the market that keep it growing.

## The game in eight lines

1. You write one JavaScript program: your company. Load it as a card at the start; it can't be changed once the run begins.
2. Five drones arrive in a new, randomly generated system: a **miner**, a **refiner**, a **manufacturer**, an **assembler** and a **transporter**, each carrying only its own equipment, fuel and credits.
3. Each drone runs one of your program's **roles**. They mine, refine, make parts and equipment, move goods, and assemble new drones and stations, with no limit on how many.
4. **Drones, not the company, hold credits and goods.** Goods pass between drones only by trade: one drone's order, filled by another.
5. **The system is closed.** The credits the first drones bring are all the money there will ever be, and every good ends up in fuel, repairs, new drones or stations. The colony's own growth is the only customer.
6. Equipment wears out and deposits run low, so a colony has to keep producing just to stay alive.
7. The run plays as fast as your computer allows, for a set length (a game year), and charts show the colony as it grows.
8. You're scored on what the colony has built and how well it lasts, not on credits. Everyone playing the same scenario (same seed) can compare scores.

## Goals

- **Teach programming.** It follows on from Advolition: the same language, cards, editor and style of lessons, then functions, roles, shared state, planning and prices.
- **Show economics at work.** Specialization, trade, prices as signals, money circulating in a closed economy, supply chains, scarcity, depreciation, and bootstrapping an economy from nothing.
- **A good watch.** A run should tell a story: the first fuel made, the first drone built, a shortage, a stall when money piles up in one place, a recovery.
- **Repeatable.** The same program and seed always give the same run, so a change can be tested fairly (as Advolition's Test against does).

## The world

### Generating the system

A seed generates a star and 6–12 bodies: rocky planets, gas giants with moons, asteroid belts (as a few clusters) and comets. Bodies sit at fixed places; orbits are not simulated. Travel time and fuel depend on distance. The drones arrive together at an **arrival point** chosen by the scenario.

Each body has **deposits**: an ore, an **abundance** (units a mining run yields) and a **reserve** that refills slowly, or not at all for a scenario that wants a colony to move on. Most kinds of body favour certain ores (asteroids: ferrite; comets and icy moons: ice), so no single place has everything.

**The start must be possible.** The generator guarantees that ice and ferrite are within reach of the arrival point on the fuel the drones carry, with a margin, and that a starter card can bootstrap the system (see "Balance").

### Time

- **1 tick = 1 game minute.** Actions take game time: a mining run about an hour, refining about an hour, travel hours to days.
- The engine wakes drones in **rounds**: every drone whose action finished in the last 10 ticks (the benchmark's window) is woken in one batch.
- A run lasts **365 game days** by default. The benchmark ran 0.5–1 million decisions a second, so even 10,000 drones would play a game year in minutes.

## Goods

Four tiers, plus what they become. **Bold** goods are in the first playable version (MVP).

| Tier | Goods | Made by (module) |
|---|---|---|
| Ores | **Ferrite**, **Ice**, Silicate, Carbonite | Mining bot, from deposits |
| Refined | **Metal** (ferrite), **Water** (ice), **Fuel** (water), Silicon (silicate), Polymer (carbonite + water) | Refinery |
| Parts | **Plate** (metal), **Circuit** (metal; later + silicon), Tank (plate + polymer), Bearing (metal) | Fabricator |
| Equipment | **Hull**, **Station frame**, **Engine**, **Mining bot**, **Refinery**, **Fabricator**, **Assembler**, **Cargo pod**, Repair kit | Assembler |
| Built | **Drones** (a hull with modules), **stations** (a station frame with modules) | Assembler: `build` |

Where every good ends up:
- **fuel**: burned by travel;
- **repair kits**: worn equipment;
- **hulls, frames and modules**: new drones and stations.

Those are the colony's only consumers, so every chain has to lead to one of them. Recipes and quantities live in one data file, with a check that every good has a use (see "Balance").

## Drones and stations

- **Drone hull:** 4 module slots, a hold of 100 units, a fuel tank of 50.
- **Station frame:** 8 module slots and a hold of 1,000, but it can't take an engine. A station is built where its builder is and stays there: a depot, a mine head, a factory, a shipyard. **Stations are the colony's infrastructure.**
- **Modules** decide what a drone or station can do:

  | Module | Lets it |
  |---|---|
  | Engine | travel (drones only) |
  | Mining bot | mine |
  | Refinery | refine |
  | Fabricator | make parts |
  | Assembler | make equipment, build drones and stations, install modules |
  | Cargo pod | carry 100 more |

  Four slots, with an engine in one, means no drone can do the whole chain while also moving goods. **Specialization and trade come from the slots.**
- **Wear.** Each use takes a little off a module's condition. At zero it breaks. A repair kit restores it. Worn equipment keeps the factories busy even when the colony stops growing.
- **Fuel.** Travel burns fuel by distance. A drone with an empty tank is stranded until a drone brings it fuel and sells it some.
- **Credits and goods** are the drone's own. A new drone or station gets its starting credits from whoever builds it.

### The starting fleet

Each starting drone has an engine, the modules for its part of the economy, a full tank and some credits. The scenario sets the exact load; the default:

| Drone | Modules | On board |
|---|---|---|
| Miner | engine, 2 mining bots, cargo pod | fuel, 1,000 credits |
| Refiner | engine, 2 refineries, cargo pod | fuel, 1,000 credits |
| Manufacturer | engine, 2 fabricators, cargo pod | fuel, 1,000 credits |
| Assembler | engine, assembler, 2 cargo pods | fuel, 1,000 credits |
| Transporter | engine, 3 cargo pods | fuel, 1,000 credits |

The first problem every colony meets is **fuel**: the miner must mine ice and the refiner turn it into water and then fuel before the tanks run dry. The second is **the first new drone**, which needs every role to deliver its part. A harder scenario carries less fuel or puts the ice farther away.

## Your program

One card, one JavaScript file. It names a role for each kind of drone or station; each role is an `async` function that runs for that drone's life:

```js
// @name Prospector Co.
// @colour #e0a030

const roles = {
  async miner(me) {
    while (true) {
      if (me.cargo.free === 0) await sellOre(me);
      else await me.mine('ice');
    }
  },

  async refiner(me) { /* ... */ },
  async manufacturer(me) { /* ... */ },
  async assembler(me) { /* ... */ },
  async transporter(me) { /* ... */ },
};
```

The five starting drones run the roles named after them. A drone that builds a new one says which role it runs: `await me.build('miner', ['engine', 'mining bot', 'mining bot', 'cargo pod'], 200)`.

- **Actions take time** and are awaited: `await me.travel(place)`, `me.mine(ore)`, `me.refine(recipe)`, `me.make(recipe, n)`, `me.build(role, modules, credits)`, `me.install(module)`, `me.repair(module)`, `me.wait(hours)`. Each returns its result, or a failure with a reason (`{ ok: false, why: 'no fuel' }`).
- **Trading** is also awaited: `me.offer(good, n, price)` and `me.bid(good, n, price)` post orders where the drone is; `me.buy(order, n)` and `me.sell(order, n)` fill another drone's order there; `me.cancel(order)`.
- **Looking around doesn't take time:** `me.cargo`, `me.fuel`, `me.credits`, `me.modules`, `me.place`, and `world.orders(place)`, `world.deposits(place)`, `world.distance(a, b)`, `world.drones`. These are read from the data the engine sends each round, with no call to the engine.
- **Drones share the program's variables.** They run in one worker, so a global list of jobs or prices is shared by all of them. That's allowed, and part of what is taught: shared state, and its pitfalls. What they can't share is goods and credits: those move only by trade.
- **Mistakes** are explained as in the benchmark's checks: a missing `await`, waiting for something that isn't an action, an error with the drone and line, a role that ends. A drone whose role throws stops, and the run goes on. **An endless loop stops the whole company**, so the run ends there, with the message saying which drone looped.
- **Repeatable.** `Math.random` is seeded from the run's seed; `Date` and timers are removed.

## Markets and money

- **Order books at each place.** A drone posts buy and sell orders where it is. Another drone at the same place fills them, whole or in part. An order stays until it is filled, cancelled or its drone leaves. A station's orders stay put, so **stations become the colony's marketplaces**.
- **No gifts.** Goods and credits move only by trade, apart from a builder's starting credits for a new drone. Without this rule, one program could move everything directly and there would be no economy, just a factory.
- **Transport is trade too.** The transporter earns by buying where goods are cheap (at the mine) and selling where they're needed (at the refinery), or by carrying for a fee another drone pays.
- **A fixed money supply.** The starting drones' credits (5,000 by default) are all the money there will ever be: there is no outside to bring more in or take any out. Credits are counted to 0.01, so prices can fall as the colony grows.
- **Money is a constraint, not a score.** A drone can only buy what its credits cover, so credits flow to the drones that make what others need. A role whose prices are too low goes broke and stops; one whose prices are too high piles up credits while the others stall. Getting prices to keep money moving is part of the challenge, and of what is taught.
- **No taxes, loans or shares.**

## Scoring

Credits can't be the score: their total never changes. The score counts what the colony has built and does. Shown live and at the end:

| Measure | What it counts |
|---|---|
| **Size** | Working drones and stations |
| **Output** | Goods made a day, weighted by tier |
| **Trade** | Trades a day between drones, and the share of the money supply that changes hands a day (money that circulates, not money that sits) |
| **Variety** | Distinct goods made, and the highest tier reached |
| **Reach** | Bodies with a station or a working drone |
| **Lasting** | How steady size and output stay over the last quarter of the run, and how well they recover from a scripted shock (a deposit runs out, a solar storm damages modules) |

The score is a weighted total of these, in points, so one number can be compared on a scenario's leaderboard while the scorecard shows where the points came from. The weights need tuning.

## Scenarios

A scenario is a seed plus settings: the starting fleet and what it carries, the arrival point, the length of the run, deposit refill rates, and the shocks and when they happen. The first scenarios are a gentle one for learning (ice and ferrite close together, plenty of fuel) and a harsher one for competition.

## Screens

- **Workshop:** load a card, read and edit its code (Advolition's editor), pick a scenario, run.
- **The run:** a map of the system with drones moving, stations and trade routes drawn; charts of population, output, prices, trade, where the money is, stocks and deposits; an event feed ("first fuel refined", "first drone built", "drone 41 stranded without fuel", "the refiner has run out of credits"); a drone inspector with its log; the scorecard. Speed: pause, 1× up to maximum.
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
- **Every good needs a use,** or holds fill up and drones stop. With no outside buyer, every good must lead to fuel, repairs, or new drones and stations.
- **Leave a fuel margin, and arrive with fuel to spare.** The scenario's starting fuel and distances must leave room for a slow start.
- **Check the scenario can be won.** A script reads the recipes and a scenario and checks that the starting fleet can make its first fuel and its first new drone with what it carries. A starter card proves it by playing: it must survive the year and grow.

## The first playable version (MVP)

- The system generator with 2 ores (ferrite, ice) and 4–6 bodies.
- The bold goods above, and the five starting drones.
- The engine: travel, mine, refine, make, build, install, and order books.
- The company worker with the program interface and its error messages.
- Charts for population, output, prices, trade and where the money is; an event feed; the scorecard.
- A starter card and two lessons.

Then: more goods, wear and repair, stations, shocks, more scenarios, cards, lessons and a class leaderboard.

## Open questions

1. **No gifts.** Is "goods move only by trade" right from the first lesson, or should a beginner's first card be allowed to hand goods over, with trade unlocked later?
2. **The money supply.** Is a fixed supply right? As the colony grows, prices must fall (deflation), and money can pile up in drones that don't spend it. The alternative is that the colony mints a set sum for each new drone or station, paid to its builder.
3. **Roles.** Can a drone change its role (`me.become('hauler')`), or is a role for life?
4. **The end of a run.** Is a fixed length right, or should a run end when the colony collapses, with time survived as a score?
5. **Information.** Do drones know every body's deposits from the start, or must they survey them (a reason for an explorer role)? Do they see order books everywhere, or only where they are, and what other drones report?
6. **Scoring weights.** Which matters most: size, variety, reach or lasting?
