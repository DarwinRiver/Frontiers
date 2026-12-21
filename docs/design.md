# Frontiers design spec (draft 6)

Status: draft for review ([#2](https://github.com/DarwinRiver/Frontiers/issues/2)). Settled by the project lead:

- Programs are written in **JavaScript**, and each **fleet** of drones is run by one program ([#1](https://github.com/DarwinRiver/Frontiers/issues/1)). A game has one to four fleets ([#22](https://github.com/DarwinRiver/Frontiers/issues/22)), which trade in the same anonymous market.
- **The system is closed:** no outside market, producers or consumers.
- The player starts with **a few drones, each equipped for a different part of the economy**.
- **No gifts:** goods and credits move between drones only by trade.
- **Money is a fixed supply**, used to distribute scarce resources.
- **Each drone is launched with an identity**, which can encode its first function. What a drone actually does is decided by the player's code, and can change; new drones get their identity and starting credits from the drone that launches them, and buy their own modules and fuel. Capabilities improve as more advanced goods are made.
- **The workshop edits one deck card at a time** (#78). The player opens it from the Deck page (*Edit*, or a new card) and leaves it by saving the card back to the deck or cancelling; it isn't in the site's menu. Saving a card while a game plays updates the companies playing it.
- **Every card is one company** (#75). It has a name of its own, a short description of how it behaves, and the kind of drone it starts with (`// @start`). A deck holds each card once, and every company in it arrives together at the start; the player can still launch a card or update one while a game plays. The challenge is to create, collect, change and combine cards into a deck that grows a strong, lasting economy. Sample cards made from one program for several kinds of company (the Specialists, the Pioneers) are listed with their names, descriptions and kinds in `samples/companies.json`, and built from the program by `tools/samples.ts`. A card earns the level its colony reached in a game it played in.
- **A game has no limit unless the player sets one** (#71). It plays until the player stops it; the player can set a length instead, which makes it a race: how far can the deck advance an economy in that time? While it plays, the player sets the speed, pauses or stops it, updates a card's code and launches new cards as companies. Looking back (past days, the explorers, what went wrong) opens only while it is paused or once it has stopped. A saved run records each change by the round it was made before, and where it was stopped, so it replays exactly.
- **Information is traded, and strictly copyrighted.** Explorer drones survey places and sell what they find. A survey covers every mineable deposit at a place, and only the drone that made it can sell it.
- **Programs are scored on achievements:** market volume, drone population, tech level and more.

The rest is a proposal. Numbers are starting points for tuning, not decisions.

## Several fleets (#22, as built)

- **Up to four fleets a game,** each run by its own card; the same card may play more than once. The workshop adds up to three rivals to the player's own fleet.
- **Same start:** every fleet arrives at the arrival body with the scenario's starting drones and credits, so the money supply is 6,000 credits a fleet, fixed for the game. Drones a fleet launches join it (`Drone.fleet`).
- **Anonymous:** no drone can tell whose drones it trades with, or whether they are its own fleet's. Drones of one fleet still talk only through the market.
- **One worker per fleet:** each round the host asks every fleet with woken drones at once and applies the actions in drone order, so a run is repeatable whichever fleet answers first. An endless loop or a failure stops only that fleet; its drones wait out the run.
- **Scoring:** the colony's scorecard as before (all fleets together), and a standing for each fleet, which decides who wins: its working drones, credits held, credits traded a day and goods made a day (each 100 points a doubling), and 100 points a tier of goods made. The market counts credits each fleet trades, and credits traded between fleets.
- **First results:** with two or three Starter fleets, 53–70% of credits traded change hands between fleets, and the colony grows faster early on, but over 90 days every such game had stopped trading by the end, while a single Starter kept trading. Not yet investigated: a likely cause is more drones working the same home deposits.

## The scenario

A handful of drones, your fleet, arrive at an unexplored star system with nothing but what they carry on board. No one is there to buy from or sell to, nothing can come from outside, and no one knows where anything is. Their task is to **colonize the system**: to explore it, and to build, from nothing, the production chains and the market that keep it growing, faster than any other program can.

## The game in eight lines

1. You write one JavaScript program: your fleet. Load it as a card at the start, choose how long the run lasts, and it can't be changed once the run begins.
2. Six drones arrive in a new, randomly generated system: an **explorer**, a **miner**, a **refiner**, a **manufacturer**, an **assembler** and a **transporter**, each carrying only its own equipment, fuel and credits.
3. Every drone runs your program, and has an **identity** it was launched with. Your code decides from that, and from what's going on, what the drone does, and can change its mind. Drones explore, mine, refine, make parts and equipment, move goods, and launch new drones (and later stations) from hull kits, with whatever identity you choose.
4. **Drones, not the fleet, hold credits, goods and knowledge.** Goods and credits pass between drones only by trade. A survey of a place can be sold too, but only by the drone that made it.
5. **The system is closed.** The credits the first drones bring are all the money there will ever be. Prices decide who gets what is scarce.
6. **Better goods make better equipment.** Advanced modules mine faster, refine more, fly farther and carry more, so climbing the tech tree speeds up everything else.
7. The run plays as fast as your computer allows, and charts show the colony as it grows.
8. You score **achievements** for what the colony reaches and how soon: drones, market volume, tech level, bodies settled and more. Everyone playing the same scenario, seed and length can compare.

## Goals

- **Teach programming.** It follows on from Advolition: the same language, cards, editor and style of lessons, then functions, identities and jobs, prices and markets.
- **Show economics at work.** Specialization, trade, prices allocating scarce goods, money circulating in a closed economy, the value of information, supply chains, technology, depreciation, and bootstrapping an economy from nothing.
- **A good watch.** A run should tell a story: the first survey, the first fuel made, the first new drone, a shortage, a solar storm, a stall when money piles up in one place, a leap up the tech tree.
- **Repeatable.** The same program, seed and length always give the same run, so a change can be tested fairly (as Advolition's Test against does).

## The world

### Generating the system

A seed generates a star and 6–12 bodies: rocky planets, gas giants with moons, asteroid belts (as a few clusters) and comets. Bodies sit at fixed places; orbits are not simulated. Travel time and fuel depend on distance. The drones arrive together at an **arrival point**.

Every drone can see the bodies and their distances, but **not what's in them**. Each body has **deposits**: an ore, an **abundance** (units a mining run yields) and a **reserve** that refills slowly. Most kinds of body favour certain ores (asteroids: ferrite; comets and icy moons: ice; some rarer ores in few places), so no single place has everything, and the rare ores are worth finding.

**The start must be possible.** The arrival body has been surveyed: every starting drone knows its deposits, but none may sell that survey. The generator guarantees that ice and ferrite are there or within reach of the starting fuel, with a margin, and puts a small, slow deposit of each tier-2 ore (silicate and carbonite, 1,500–3,000 units) on the arrival body, and that a starter card can bootstrap the system (see "Balance").

### Time

- **1 tick = 1 game minute.** Actions take game time: a mining run about an hour, refining about an hour, a survey a few hours, travel hours to days.
- The engine wakes drones in **rounds**: every drone whose action finished in the last 10 ticks (the benchmark's window) is woken in one batch.
- **The player sets the run's length** at the start: from 30 game days for a quick test to several game years. Scenarios suggest a length, and leaderboards compare runs of the same length. The benchmark ran 0.5–1 million decisions a second, so even 10,000 drones play a game year in minutes.

## Information

What a drone knows is kept by the engine, per drone. It can't be shared through the program's variables, because it is checked where it matters:

- **A drone can mine only a deposit it knows**, whether it surveyed it itself or bought a survey of it.
- **Surveying** takes a **scanner** module: `await me.survey()` at a place reveals **every mineable deposit there**: each ore, its abundance and its reserve. Better scanners survey faster and from farther away.
- **A survey is a good that can be sold, but it isn't used up.** `me.offer('survey', place, price)` posts it. A buyer gets a copy, and the seller keeps its own, so an explorer can sell the same survey many times.
- **Surveys are strictly copyrighted.** Only the drone that made a survey can sell it. A buyer can use what it bought, but not resell it. So knowledge stays a living for the explorers who go out and find it, and another drone that wants to sell a place's survey must survey it itself.
- **Surveys go stale.** A survey is dated and shows the reserve as it was then. Deposits run down, so a recent survey is worth more, and an explorer has reasons to go back.
- **Order books are seen only where a drone is.** Market reports (a place's prices on a date) are a later kind of information good.

So an explorer earns by finding deposits and selling surveys. Miners pay for knowing where to dig, and the price of a survey tells the colony what knowledge is worth.

## Goods and technology

Goods come in tiers: tiers 1, 2 and 3 are in the game ([#18](https://github.com/DarwinRiver/Frontiers/issues/18) added tier 3).

| Tier | Ores | Refined | Parts | Equipment it unlocks |
|---|---|---|---|---|
| 1 | **Ferrite**, **Ice** | **Metal**, **Water**, **Fuel** | **Plate**, **Circuit** | **Hull kit**, Mk I modules: **engine**, **scanner**, **mining bot**, **refinery**, **fabricator**, **assembler**, **cargo pod** |
| 2 | **Silicate**, **Carbonite** | **Silicon**, **Polymer** | **Chip**, **Tank**, **Bearing** | **Station frame**, Mk II modules |
| 3 | **Iridite** (a few metallic asteroids), **Helion** (gas giants) | **Alloy**, **Ceramic** | **Processor**, **Drive** | Mk III modules (twice a Mk I's work), **hull kit II** (a big drone: 6 slots, a bigger hold, a longer-lasting hull) |

- **Better modules, same jobs.** A Mk II mining bot mines more a run than a Mk I; a Mk II engine burns less fuel; a Mk II cargo pod holds more; a Mk II scanner surveys faster and farther. Making a Mk II module needs tier-2 parts, so the colony must find tier-2 ores, refine them and make the parts first.
- **The tech level** of the colony is the highest tier of goods it has made, and of modules it has working. It is one of the achievements.
- **Every good leads somewhere:** to fuel burned by travel, to new modules replacing worn ones, or to new drones, stations and better modules. With no outside buyer, those are the colony's only uses, and a check confirms every good has one (see "Balance").

Recipes and quantities live in one data file.

**Tier 2, as built (#15).** Silicon is refined from silicate (20 make 10), and polymer from carbonite and water (10 + 10 make 10). Fabricators make chips (2 silicon, 1 metal), tanks (3 polymer, 2 metal) and bearings (2 metal, 1 polymer). Each Mk II module needs plates and tier-2 parts. A Mk II mining bot, scanner, refinery, fabricator or assembler works 1.5 times as fast. A Mk II engine flies 1.25 times as fast, burns 0.6 times the fuel and lasts 1.5 times as long. A Mk II cargo pod holds 200. Modules are goods named by type and mark (`'engine II'`).

## Drones and stations

- **A drone hull** has 4 module slots, a hold of 100 units and a fuel tank of 50.
- **A station frame** (tier 2) has 8 module slots and a hold of 1,000, but it can't take an engine. A station is launched where its launcher is and stays there: a depot, a mine head, a factory, a shipyard. **Stations are the colony's infrastructure**, and its fixed marketplaces.
- **Stations, as built (#16).** An assembler makes a station frame (20 plates, 2 chips, 4 tanks, 4 bearings; 12 hours). `me.launch(identity, credits, 'station frame')` launches a station where the launcher is. It has 8 slots and a hold of 1,000, refuses an engine and can't travel. Its hull wears like a drone's. The map shows stations as squares under their body, and the first one earns the first-station milestone.
- **Modules** decide what a drone or station can do:

  | Module | Lets it |
  |---|---|
  | Engine | travel (drones only) |
  | Scanner | survey |
  | Mining bot | mine |
  | Refinery | refine |
  | Fabricator | make parts |
  | Assembler | make equipment: modules and hull kits |
  | Cargo pod | carry more |

  Four slots, with an engine in one, means no drone can do everything. **Specialization and trade come from the slots.**
- **Refitting.** A drone fits a module from its hold with `me.install(module)`: into a free slot, or in place of its most worn module of that type, which is scrapped. `me.remove(module)` takes one out (and scraps it). Each takes an hour. A miner can become a hauler, or move up to Mk II modules. Assemblers earn by making the modules and selling them.
- **Launching.** Any drone can launch a new drone from a **hull kit** in its hold: `await me.launch(identity, credits)`, an hour's work, with no assembler needed. The launcher gives the new drone its identity and credits. The new drone starts with **empty slots and an empty tank**, and buys its own modules and fuel on the market, and fits them with `me.install`. Assemblers make the hull kits and modules and sell them. A drone whose hull is worn out can still launch, so it can launch its own successor and hand on its savings.
- **Identity and function.** Each drone is launched with an **identity**: a short text its launcher chooses (up to 64 characters), fixed for life, beside the number the engine gives it (`me.id`). The game gives an identity no meaning. A program can use it to encode a drone's first function (`'miner'`), a plan (`'miner:ice:comet-3'`) or anything else, but what the drone actually does is whatever the program decides, and can change at any time. Whether a drone can *do* a job depends on its modules.
- **Wear: modules.** A module's condition starts at 1 and is how well it works: a mining bot at 0.6 mines 60% as much a run, and a refinery at 0.6 takes longer for a batch. Each hour of work takes 1/400 off (an engine: each hour of travel). **Wear comes only from use**: an idle module doesn't wear. Cargo pods don't wear. A worn module isn't repaired: it is **replaced** with a new one, bought from an assembler and fitted with `me.install`. When to replace one is the player's choice: a worn module still works, slowly.
- **Wear: hulls.** A hull wears too, 1/2,000 for each hour of actions its drone takes, and everything its drone does (mining, making, travelling, surveying) is scaled by its condition. Only use wears it: waiting doesn't. A hull can't be replaced, so **drones must launch new drones to keep the colony going**. A drone whose hull is worn out can still trade and launch, so it can spend what it holds, but it can't work or travel. Nor can a drone set off on a trip its hull or engine would wear out on: the trip is refused before it starts, with how long it would take, so a worn drone can't drift for weeks and wear out in the middle of nowhere.
- **Dormancy.** A drone can wait, dormant, for a favourable market: `await me.wait(hours, { buy: 'fuel', max: 3 })` sleeps until another drone where it is offers fuel at 3 or less that it can pay for and has room for, or until the hours are up; `{ sell: 'ferrite', min: 1 }` waits for a bid for a good it holds. It resolves with `woke: 'market'` or `woke: 'time'`. Nothing wears while it sleeps, and the engine checks sleepers only where something has happened.
- **Solar storms.** The first strikes on day 10, then one every 5 to 15 days at random (the scenario sets this; all from the seed, so runs repeat). A storm strikes one place where drones are, most likely the colony's busiest. Each fitted module there (cargo pods are spared) has an even chance of losing 5–25% of its condition, and drones waiting there wake with `woke: 'storm'`. Modules in holds are safe, so a spare kept in the hold is insurance. Storms keep a colony that has stalled from freezing for good: damaged modules have to be replaced, which puts money moving again. A colony that lets its last working assembler module break can't make another.
- These make every drone a lasting customer of the assemblers, so money that flows down the supply chain to the miners comes back up (#6).
- **Fuel.** Travel burns fuel by distance. A drone with an empty tank is stranded until another drone brings fuel and sells it some.
- **Credits, goods and surveys** are the drone's own. A new drone gets its starting credits from the drone that launches it (the one exception to "no gifts": a launcher funds what it launches). Everything else it needs, it buys.

### The starting fleet

Each starting drone has an engine, Mk I modules for its part of the economy, a full tank and some credits. The scenario sets the exact load; the default:

| Identity | Modules besides its engine | On board |
|---|---|---|
| Explorer | 2 scanners, cargo pod | fuel, 1,000 credits |
| Miner | 2 mining bots, cargo pod | fuel, 1,000 credits |
| Refiner | 2 refineries, cargo pod | fuel, 1,000 credits |
| Manufacturer | 2 fabricators, cargo pod | fuel, 1,000 credits |
| Assembler | assembler, 2 cargo pods | fuel, 1,000 credits |
| Transporter | 3 cargo pods | fuel, 1,000 credits |

Every colony faces the same first problems: refining **fuel** from ice before the tanks run dry; **finding** the next deposits before the arrival body's run low; and getting all six drones to deliver their part of the **first new drone**. A harder scenario carries less fuel or less credit, or puts the ice farther away.

## Your program

One card, one JavaScript file, one company. Every drone of the company runs the card's `async function company(me)` for its whole life; the rest of the program is shared functions and values it calls on. The card decides each drone's job itself, from its modules, what it remembers or its identity. `company(me)` is called again each time it returns, so it usually decides one step, takes it and returns:

```js
// @name Prospector Co.
// @colour #e0a030

async function explorer(me) {
  const place = nearestUnsurveyed(me);           // a shared function
  if (!place) { await me.wait(24); return; }
  await me.travel(place);
  await me.survey();
  await me.offerSurvey(place, 50);
}

async function miner(me) {
  const ore = me.identity.split(':')[1] ?? 'ice';  // 'miner:silicate' mines silicate
  if (me.holdFree === 0) await sellOre(me, ore);   // shared
  else await me.mine(ore);
}

// Every drone runs this; this card picks a job by the identity up to any ':'
const JOBS = { explorer, miner };
async function company(me) { await JOBS[me.identity.split(':')[0]](me); }
```

A company's first drone is launched with the kind it starts as (`'explorer'`, `'miner'`, `'refiner'`, `'manufacturer'`, `'assembler'` or `'transporter'`) as its identity. A card without `company` can't play (the workshop and the run check before starting). A drone that launches a new one gives it an identity and credits: `await me.launch('miner:ice', 300)`; the new drone runs `company(me)` like every other, and its identity is only text for the card to read. (Until #62's follow-up, the identity named the function a drone ran.) A function that returns without taking an action waits a game minute before it is called again. The new drone then buys and fits its modules.

Built in `src/fleet/` (#5); `test/programs/bootstrap.js` is a complete example.

- **Actions take time** and are awaited: `me.travel(place)`, `me.refuel(amount)`, `me.survey()`, `me.mine(ore)`, `me.make(recipe, batches)`, `me.launch(identity, credits)`, `me.install(module)`, `me.remove(module)`, `me.wait(hours, until)`. Each resolves with its result, or a failure with a reason (`{ ok: false, why: 'it has no survey of this place: survey it or buy a survey' }`); a failure costs a game minute.
- **Trading** is also awaited: `me.offer(good, price, keep)` and `me.bid(good, price, want)` post standing orders; `me.buy(good, n, max)` and `me.sell(good, n, min)` trade at the best prices where it is; `me.cancel(order)`; and contracts with `me.contract(good, units, price, days, deposit)`, `me.take(good, min)`, `me.deliver(contract, n)` and `me.cancelContract(contract)`. Surveys are offered with `me.offerSurvey(place, price)` and bought with `me.buySurvey(place, max)`.
- **Looking around doesn't take time.** About itself: `me.id`, `me.identity`, `me.place`, `me.time` (game minutes) and `me.day`, `me.fuel`, `me.credits`, `me.hold`, `me.holdFree`, `me.cargo` and `me.has(good)`, `me.modules`, `me.record` (contracts kept and broken), `me.orders` and `me.contracts` (its own), `me.knows(place)` (its survey, or null), `me.surveys` and `me.madeSurveys` (the ones it may sell). Where it is: `me.market(good)` (others' orders, best first, not whose), `me.bestOffer(good)`, `me.bestBid(good)`, `me.contractsHere(good)`. The system: `world.bodies`, `world.arrival`, `world.distance(a, b)`, `world.goods`, `world.recipes`, `world.rules`, `world.days`. All are read from the data each round brings, with no call to the engine. `me.log(...)` (and `console.log`) writes to the drone's log.
- **Drones talk only through the market.** Each drone runs its own copy of the program, so variables outside its function are its own. It sees no globals but JavaScript's built-ins (frozen), its own `Math` (with its own seeded `Math.random`) and `console`, and the world; `eval` and `new Function` are refused, and the world and each round's order books and trades are frozen. So nothing a drone does reaches another except through the market (orders, bids, contracts, trades, surveys for sale) and the identity a drone gives the drones it launches.
- **Prices and history everywhere.** A drone trades only where it is, but it can see every place's best bid and offer for each good (`me.prices`, `me.whereToBuy`, `me.whereToSell`; brought up to date every game hour, live where it is), and each place's trades as day bars for the last 30 days and week bars for the whole run (`me.daily`, `me.weekly`: units, average, low, high, first and last price). The engine keeps the bars (`Market.barsAt`); each round sends only the bars that changed, and once a game hour the places whose prices changed, so it costs no measurable time. Credits, goods and surveys move only by trade.
- **Mistakes** are explained as in the benchmark's checks: a missing `await`, waiting for something that isn't an action, an error with the drone and line, a `drone` function that returns. A drone whose program throws stops, and the run goes on. **An endless loop stops the whole fleet**, so the run ends there, with the message saying which drone looped.
- **Repeatable.** `Math.random` is seeded from the run's seed, `Date.now()` is the game clock, and timers are removed.
- **How a round runs.** The host sends the woken drones in one message (as JSON, with each place's order book once), and the worker runs them one after another, each to its next action, so it always knows which drone is running. It writes that where the host can read it while the worker is stuck (shared memory, where the page allows it), so an endless loop names its drone. End to end, with the engine, a round costs about 5 µs a decision at 1,000 to 10,000 drones (`node tools/fleet-speed.ts 10000`).

## Markets and money

Built in `src/engine/market.ts` (#4), after Ex Machinis's standing orders and contracts:

- **Standing orders.** Each drone has at most one sell order and one buy order for each good; posting again changes it. A sell order offers a good at a price, **keeping** some back; a buy order bids for a good, **wanting** to hold up to a number. An order belongs to its drone and is open **wherever the drone is** (not while it travels), so a transporter carries its shop with it, and a station's orders stay put, which makes stations the colony's marketplaces. Other drones there fill it, even while its owner is busy. Goods and credits change hands at once; each step is a one-minute action.
- **Anonymous trades at the best price.** A drone never chooses whom it trades with. `buy(good, n, max)` takes from the cheapest sell orders where it is, and `sell(good, n, min)` fills the dearest buy orders, earliest posted first at the same price; the optional limit is the most it will pay or the least it will take. Order books show prices and amounts but not whose orders they are (a drone's own are marked, with their numbers, so it can change or cancel them). So who gets a scarce good is decided by the market, by price, not by the program choosing a favourite, and a cheap or free offer goes to whoever comes first. There is **no price floor**: a program may price at 0, but it can't aim the goods at a chosen drone, and it gives up market-volume points.
- **Crossed orders are matched on the hour.** An offer posted before its drone had anything to sell, or a bid posted before its drone could pay, can later sit below or above the other side with neither drone trading. Each game hour the market matches such orders, newest first, at the price of the order there first. Before this, seed 9 of six Specialist companies stalled at day 105 with hull kits offered below bids for them; over 24 seeds, matching cut the colonies stalled before day 120 from 6 to 2.
- **"Up to" amounts.** A drone trades as many as it asked for, the order has, its hold takes and its credits pay for, and the action fails (with the reason) only when that is none. A buy order is open only for what its owner has room and credits for.
- **Contracts.** A drone posts a contract to have a good delivered where it is by a due date; the price of all of it goes into escrow. Another drone there takes **the best-paying open contract for a good** (it can't see or choose whose), putting up the deposit the contract asks; only it may deliver, to the buyer, where the contract was posted. **Each delivery is paid from the escrow at once** (Ex Machinis pays at settlement; paying at once keeps credits moving in a colony short of them). All delivered: **kept**, and the deposit goes back. On the due date, what wasn't delivered is **broken**: the buyer gets that share of the escrow back, and that share of the deposit; the seller gets the rest. A contract nobody takes **expires**; its buyer may cancel it until someone does, and its seller may give it up (settled as broken). A drone's record as a seller (kept, broken) is kept.
- **Surveys** are offered by their makers like goods; `buySurvey(place, max)` buys a copy of the cheapest survey of that place offered where the drone is (the newest, at the same price).
- **Not carried over from Ex Machinis:** order handles and the 12-hour order lock. They protect one player's drones from another's, and here there is only one fleet; anonymity comes instead from drones trading by good, never by order.
- **No gifts.** Goods, credits and surveys move only by trade (apart from a launcher funding what it launches), and a survey can only be sold by the drone that made it. Without this rule, one program could move everything directly and there would be no economy, just a factory.
- **Services are trade too.** A transporter earns by buying where goods are cheap and selling where they're needed. An assembler earns by selling new modules. An explorer sells surveys.
- **A fixed money supply.** The starting drones' credits (6,000 by default) are all the money there will ever be. Credits are counted to 0.01, so prices can fall as the colony grows.
- **Money distributes what is scarce.** A drone can only buy what its credits cover, so scarce goods go to the drones that pay most for them, and credits flow to the drones that make what others need. A drone that prices too low goes broke and stops. One that prices too high, or hoards, starves the others. Getting prices to keep money moving is part of the challenge.
- **No taxes, loans or shares.**

## Scoring: achievements

A run is a race against time (a game with no limit scores its milestones as if it were 365 days long). Scoring has two parts, both shown live and at the end:

**Milestones**, each scored by how early it is reached (full points at the start, falling to a minimum at the end of the run):

- First survey sold; first fuel refined; first part made; first new drone; first station.
- 10, 25, 100, 500 and 1,000 drones.
- First Mk II module working; first Mk III module working (tech levels 2 and 3).
- Every body surveyed; a station on 3, 5 and 10 bodies.

**Records** at the end of the run, each with its own leaderboard:

| Record | What it counts |
|---|---|
| **Population** | Working drones and stations |
| **Market volume** | Credits traded a day, averaged over the last tenth of the run. With a fixed money supply, this is how often money circulates |
| **Tech level** | Highest tier made and working, and how much of the colony's equipment is that tier |
| **Output** | Goods made a day, weighted by tier |
| **Knowledge** | Share of the system's deposits surveyed, and surveys sold |
| **Reach** | Bodies with a station or a working drone |
| **Variety** | Distinct goods made |

The **total score** is the milestones' points plus each record's points. The scorecard shows where they came from, so a player can aim at one record or at all of them. Leaderboards compare runs of the same scenario and length; with no server, they are kept in the player's browser, or made by loading everyone's cards into one browser (a class tournament, as in Advolition).

### How points are worked out (built in #8)

- **Milestones** earn their points in full if reached at the start of the run, falling in a straight line to a quarter at the end. They're checked after every round, and each one shows in the event feed as it's reached.

  | Milestone | Points |
  |---|---|
  | First fuel refined; first part made; first module made; first survey sold | 50 each |
  | First new drone; 10 working drones | 100 each |
  | 25 / 100 / 500 / 1,000 working drones | 150 / 200 / 250 / 300 |
  | Every body surveyed | 150 |
  | First station; first Mk II module; first Mk III module | 100 / 200 / 300, once stations and tiers 2 and 3 exist |

- **Records** score 100 points for every doubling: 100 × log2(1 + value ÷ unit), where the unit is about what the starting fleet manages. Doubling the colony is worth the same whether it grows from 6 drones to 12 or from 500 to 1,000, and no single record can swamp the rest.

  | Record | Value | Unit |
  |---|---|---|
  | Population | working drones at the end | 6 |
  | Market volume | credits traded a day, averaged over the last tenth of the run | 100 |
  | Output | goods made a day, weighted by tier, over the last tenth | 50 |
  | Knowledge | bodies surveyed besides the arrival body | 1 |
  | Reach | bodies with a working drone | 1 |
  | Variety | kinds of goods made | 3 |
  | Tech level | highest tier made: 100 points a tier | — |

  Market volume and output are measured at the end, so a colony that freezes scores little for them, however busy it was early on.
- **The scorecard** is shown live on the run screen and is final when the run ends. Each finished run's total and record points are kept in the browser, with the fleet's name and a fingerprint of its code. The scorecard lists earlier runs of the same seed, length and storm setting, best first.

## Scenarios

A scenario is a seed plus settings: the starting fleet and what it carries, the arrival point, a suggested run length, deposit refill rates, and shocks and when they happen (a deposit runs out, a solar storm damages modules). The first scenarios are a gentle one for learning (ice and ferrite at the arrival body, plenty of fuel) and a harsher one for competition.

## Screens

- **Workshop:** load a card, read and edit its code (Advolition's editor), pick a scenario and the run's length, run.
  - *Built (#9):* Advolition's code editor (line numbers, colour coding, Tab indents) and its card format, with the header changed to "FRN" so robot and fleet cards can't be mixed up. Load a card image or a `.js` file (open, drop or paste), or a sample fleet; save as a card or a `.js` file. The card is redrawn as you type: the front shows the `// @name`, `// @description`, `// @designer`, `// @version`, `// @colour` and `// @traits` fields (traits are guessed from the code if not given) over art drawn from the name, and the back lists the code above the code strip. A syntax error or a missing function for a starting drone is reported before a run and stops it; misspelt card fields are pointed out. The code is kept in the browser as it's typed. Cards survive JPEG re-compression, shrinking, a thin border and being cut down to the back side; a photo taken at an angle may not load.
- **The run:** a map of the system with drones moving, bodies shaded by how well they're surveyed, stations and trade routes drawn; charts of population, output, prices, market volume, where the money is, tech level, stocks and deposits; an event feed ("first survey sold: Comet 3, 40 credits", "first drone built", "drone 41 stranded without fuel", "the refiner has run out of credits", "Mk II mining bot working"); a drone inspector with its log and what it knows; the milestones and records. Speed: pause, 1× up to maximum.
  - *Built so far (#7):* the map (orbits, bodies dimmed until surveyed, drones as dots, flights as dashed arcs; click a body to list its drones), the event feed, six charts (drones by role, market volume, prices, where the money is, output, ore left) with solar storms marked, a filterable drone table and an inspector with each drone's modules, surveys, log and events. Speeds: pause, 0.1, 1 and 10 game days a second, and Max. The page redraws a few times a second as the run goes. Trade routes, stations, the tech-level chart and the milestones come with tier 2 and scoring (#8). The charts follow Ex Machinis's chart code and palette.
- **Looking back (#25):** the game is played as much after a run as during it: the player browses how the economy evolved to find out why it grew, stalled or crashed, then changes the program. The simulation worker keeps the whole run's history: every action each drone started and why any failed, every trade with its buyer and seller (which drones never learn), each drone's state at the end of each day, each place's order books at the end of each day (best bid and ask, all units wanted and offered), each body's ore left, and every log line (up to 2,000 a drone). A 180-day starter game keeps under 10 MB and the recording adds well under a second.
  - *Built:* a day slider under the tiles shows the end of any past day: the tiles, map, drone table, market panel and inspector show that day, and the charts mark it. The market panel lists each good at each place: what traded (units, average, low–high) and the book, marking goods wanted but not offered and goods offered but not sold. The inspector adds the drone's actions and trades that day, with the drone on the other side of each trade.
  - *Built:* the market explorer follows a good at a place over the run: price (average paid, best bid and ask), units traded, and units wanted and offered, with a line in words on where it got stuck.
  - *Built:* the drone explorer follows the inspected drone over the run: hours a day by activity (travel, mine, make, trade, survey, stuck, idle), credits held, earned and spent, hull and module condition, and hold used.
  - *Built:* the activity chart shows how many drones, on average, spent each day at each activity, for the colony, a role or a fleet.
  - *Built:* the inactive-drones chart counts the drones idle or stuck all day, stacked by how many days in a row, and names the longest.
  - *Built (latency, steps 1–2):* waits are recorded for drones, bids, offers and bodies; a question builder answers "how long do X wait to Y?" in words, a histogram by band (done, cancelled or lapsed, still waiting) and the longest waits. *Built (step 3):* waiting at the end of each day by age, and how long waits took by the day they started. *Built (step 4):* modules (unused between actions that need them), goods (in units, from mined or made until used, passed on oldest first by trades, scrapped ends otherwise) and deposits (from their body's survey to first mining). *Built (step 5):* an overview row for every kind (waiting now, median, 1 in 10, a trend of waiting at each day's end, time lost as amount × time, and what lost the most, which asks about it); findings link to the wait questions behind them (bids for a good wanted, offers of a good unsold, unused goods in full holds, idle drones of the stuck role, untapped deposits of an ore running low).
  - *Built:* "what went wrong" findings, worked out from the history each time a day ends: trade collapse, full holds, goods wanted and not offered, offered and not sold, crossed books, ore running low, money held by few or by idle drones, stuck drones, stopped programs and worn-out drones, each with its day and links to the day, drone, market or role.
  - *Built:* saving a run to a file. The file holds the run's recipe (scenario, seed, length, storms, each fleet's name and program), the build of the game, and its result: a few kilobytes, not the history. Opening it replays the run at full speed and rebuilds the history, and the result is checked against the saved one.
- **Results:** the final scorecard, compared with your earlier runs on the same scenario and length.

## How it's built

- **Three threads:** the page (screens and charts), a **simulation worker** (engine, world, markets, what each drone knows), and a **fleet worker** (the player's program, sandboxed as Advolition's `sandbox.ts` does: no network, storage or other workers). Keeping the program out of the simulation worker means it can't change its own score, or let a drone mine what it doesn't know.
- **Each round,** the engine sends the fleet worker the drones to wake, each with its action's result, its own state and what it knows, plus the world data it can see. It gets back each drone's next action. Measured end to end (#5): about 5 µs a decision at 1,000 to 10,000 drones, and 21 µs at 100.
- The simulation worker posts **chart data** to the page five times a second, not every round: one row per finished game day, today's partial row, and only the events, flights and table rows that changed. It paces the run to the chosen speed, or yields between rounds at Max so pause and speed changes still get through.
- Written in TypeScript, like Advolition.

### Hosting, saving and sharing: no server

Like Advolition, the whole game runs in the player's browser, and is hosted on **GitHub Pages** as a static site (#11). There is no server, no account and nothing stored anywhere but the player's own browser and files.

- **Fleet cards.** A fleet's program is saved and shared as a **card image**, in Advolition's format (`Code/src/cards.ts`): a picture of the fleet on the front, and its complete code packed into the image, with error correction so it survives being shared. Anyone can load the image in the workshop and read the code before running it. A fleet can also be saved and loaded as a `.js` file.
- **In the browser.** The workshop remembers the player's fleets, and the results of their runs, in the browser's local storage, as Advolition's workshop does. Clearing the browser loses them; cards and files are the way to keep them.
- **Runs are reproduced, not uploaded.** A run is set by its seed, scenario, length and card, and the engine is deterministic, so anyone with the card gets the same game and the same score. A score can be checked by running the card again, so there is nothing to send anywhere.
- **Shared memory on GitHub Pages.** Naming the drone in an endless loop needs shared memory, which browsers only allow on cross-origin isolated pages. GitHub Pages can't send the headers for that, so the game will add them with a small service worker (the usual workaround), or else say "a drone" instead.

## Balance

Ex Machinis's lessons ([economy playbook](https://github.com/Ludocia/ExMachinis/blob/main/documents/economy-playbook.md)) that apply here:

- **Deposits size the economy.** A deposit's refill rate caps the drones it can support, so growth means exploring and spreading out.
- **Crowding.** Past a number of drones mining one deposit, each run yields less.
- **Every good needs a use,** or holds fill up and drones stop.
- **Leave a fuel margin, and arrive with fuel to spare.** Starting fuel and distances must leave room for a slow start.
- **Technology must pay.** A Mk II module must save more than it costs to reach, or programs will stay at Mk I and the tech tree is decoration (Ex Machinis lesson 29).
- **Check the scenario can be won.** A script reads the recipes and a scenario and checks that the starting fleet can make its first fuel and first new drone with what it carries and knows. A starter card proves it by playing: it must survive and grow.

## The first playable version (MVP)

- The system generator with the tier-1 and tier-2 ores and 4–6 bodies.
- Tier-1 goods and Mk I modules, the six starting drones, identities, launching and refitting, wear, dormancy.
- Surveys: scanners, per-drone knowledge, and selling surveys (by their maker only).
- Order books and trading.
- The fleet worker with the program interface and its error messages.
- Charts, an event feed, the milestones and records, and a run length chosen at the start.
- A starter card and two lessons.

Then: tier 2 and 3 goods and modules, stations, market reports, shocks, more scenarios, cards, lessons and a class leaderboard.

## Open questions

1. **Milestone points.** How fast should a milestone's points fall: straight down over the run, or halving every tenth?
2. **Run lengths.** Should leaderboards use a few fixed lengths (30, 90, 365 game days), so runs can be compared?
3. **Storm strength.** Storms make replacements necessary, but they only restart a colony whose drones still have credits where they're needed. Are a storm every 10 days and 5–25% damage to half the modules the right levels? Tune when the starter card (#10) plays well.
4. **Expanding past the home asteroid.** *Decided:* travel is 2 AU a game day (was 0.5) and an engine lasts 1,200 hours of travel (other modules 400), so a round trip to ferrite 0.5–2.5 AU away takes 0.5–2.5 days and an engine lasts dozens of them. The starter card now reaches a second body and sells surveys; its colonies still stall once prices hit their floors, which is a strategy problem for players.
5. **Reaching tier 2.** *Decided:* the arrival body has a small, slow deposit of silicate and carbonite, so a colony can start tier 2 without a long first trip. With it, and contracts for ore, the starter makes Mk II modules on every seed tested; bigger deposits farther out are still worth finding.
