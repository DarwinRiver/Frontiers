# Frontiers players' guide

You write JavaScript programs for companies of drones, each on its own card, and build a deck of cards that plays together. Each company arrives at an asteroid in a new star system with one drone, its modules, a full tank and 1,000 credits, and nothing else. Everything the colony becomes, it makes there: it mines ore, refines it, makes parts, builds modules and hull kits, and launches new drones. Drones trade with each other on the market, and that's the only way goods and credits move between them.

New to the game? Open **Lesson 1** from the Lessons page, press Run, and follow its TRY THIS list. Then play Lessons 2 and 3, decks of two and four companies (trading, then wear and replacing parts), and Lesson 4, an ore company to write yourself. Lessons 1 and 2 have nothing more to show after a few days (a lone miner, then a miner and a refinery), so press Stop once you've seen them. Then open the sample decks: the **Specialists** (six companies that each keep to one job) and the **Pioneers** (six that each launch whatever the colony lacks). Read their cards, change them, and mix them with your own.

The game is to create, collect, change and combine company cards into a deck that grows a strong, lasting economy.

## Your program

Your program is a card: one company. Every drone of the company runs your `async function company(me)` for its whole life, and the rest of the program is shared functions and values it calls on. What job each drone does is up to your code: it can go by its modules, by what it remembers, or by its identity, the text it was launched with. A company starts with one drone of one of six kinds, `explorer`, `miner`, `refiner`, `manufacturer`, `assembler` or `transporter`, launched with its kind as its identity; the card's `// @start` line names the kind (`// @start refiner`; a miner if it names none). It has 1,000 credits, a full tank (50 fuel), an engine and three more modules:

| Drone | Modules besides its engine | Hold |
|---|---|---|
| explorer | 2 scanners, 1 cargo pod | 200 |
| miner | 2 mining bots, 1 cargo pod | 200 |
| refiner | 2 refineries, 1 cargo pod | 200 |
| manufacturer | 2 fabricators, 1 cargo pod | 200 |
| assembler | 1 assembler, 2 cargo pods | 300 |
| transporter | 3 cargo pods | 400 |

Drones they launch start with empty slots and an empty tank, and buy their own modules and fuel.



```js
// Shared: any function can call it
async function sellAll(me, good, price) {
  if (me.has(good) > 0) await me.offer(good, price);
  else await me.wait(6);
}

async function miner(me) {
  if (me.holdFree >= 10) await me.mine('ice');
  else await sellAll(me, 'ice', 2);
}

async function refiner(me) { /* ... */ }

// Every drone of the company runs this, and picks its job by its identity
const JOBS = { miner, refiner };
async function company(me) {
  await JOBS[me.identity.split(':')[0]](me);
}
```

- **Every drone runs `company(me)`.** A card without it can't play. A drone's identity is only text: a drone launched with `me.launch('miner:silicate', 200)` runs `company(me)` like the rest, and can read `'miner:silicate'` from `me.identity`. The sample cards hand each drone the function named by its identity up to any `:`, as above, but that is their choice: a card can decide a drone's job any way it likes.
- **It is called again each time it returns.** So a drone's function usually decides one thing, does it and returns, and the next call decides again. (A `while (true)` loop inside it works too.) If it returns without taking an action, it waits a game minute before the next call.
- `me` is the drone running the function. Each drone gets its own `me`.
- **Actions are awaited.** `await me.mine('ice')` takes an hour of game time, then gives back its result. While one drone waits for its action, the others act. Forgetting `await` stops the drone with "is an await missing?" and the line. A syntax error (a missing bracket, say) shows in the workshop as you type, with its line and a *Go to line* button; a card with one can be saved but can't run until it's fixed.
- **Looking is free.** Reading `me.cargo`, `me.market()` or `world.bodies` takes no time.
- **Each drone runs its own copy of your program.** Variables outside its function belong to that drone alone, like a sample card's price list: drones learn about each other only through the market (orders, bids, contracts, recent trades and surveys for sale). A new drone gets its identity from the drone that launched it, so the identity can say what job it's for. `Math.random()` gives each drone its own numbers, and the world and everything the market shows are read-only.
- **Mistakes stop only the drone that made them.** Its log and the event feed say why, with the line number. An endless loop (more than a second of thinking without an action) stops that company's program and names the drone.
- `console.log(...)` writes to the drone's log, which the drone's page shows (open it from its company's page, or from the drone table on the Star System page). `Math.random()` is seeded, so the same star system and program always play the same game.

### Card fields

Comment lines at the very top of the code set what the company's card shows: `// @name`, `// @description`, `// @start`, `// @designer`, `// @version`, `// @colour` (red, vermilion, orange, gold, lime, green, teal, cyan, sky, blue, indigo, violet, magenta, pink) `// @traits` (a comma-separated list) and `// @helps` (what the company helps with, below). A blank line ends a description. The card's logo is generated from the company's name and designer: a badge holding an abstract planet, moon, star, sun, asteroid, comet, spacecraft, orbit or galaxy, in a colour scheme built around the card's colour. Editing the code keeps the logo; renaming the company or changing its designer draws a new one.

Every card is one company, so give it a **name of its own** (a deck can't hold two cards with the same name), a short **description** of how it behaves, so players choosing cards for a deck know what it does, and the **kind of drone it starts with**.


## The drone: `me`

| Property | What it is |
|---|---|
| `me.id` | Its number, unique in the run |
| `me.identity` | The text it was launched with, such as `'miner'` or `'miner:ice:2'`. The part before any `:` names the function it runs; the rest is yours to use |
| `me.place` | Where it is (a body's id), or `null` while travelling |
| `me.time`, `me.day` | Game minutes, and game days, since arrival. `me.day` has a fraction (12.5 is noon on day 13): use `Math.floor(me.day)` to count whole days |
| `me.credits` | Its money |
| `me.cargo`, `me.has(good)` | What its hold carries; how many of one good |
| `me.hold`, `me.holdFree` | Its hold's size, and the room left |
| `me.fuel` | Fuel in its tank (at most 50) |
| `me.hull` | Its hull's condition, from 1 down to 0. Every action wears it a little, and everything the drone does is scaled by it |
| `me.slots`, `me.big`, `me.station` | How many modules it can fit (4; 6 for a big drone; 8 for a station), and whether it's a big drone or a station |
| `me.modules` | Its fitted modules: `{ type, condition }` |
| `me.orders`, `me.contracts` | Its own open orders and contracts |
| `me.surveys`, `me.knows(place)`, `me.madeSurveys` | The surveys it has, one place's survey (or `null`), and the ones it made itself |
| `me.market(good?)` | Other drones' orders here, best first: offers (cheapest first), then bids (dearest first) |
| `me.bestOffer(good)`, `me.bestBid(good)` | The cheapest offer and the highest bid here, or `null` |
| `me.contractsHere(good?)` | Open contracts here that nobody has taken |
| `me.trades(good?)` | Trades made here over the last game day, newest first (at most 20 of each good): `{ good, units, price, ago }`, with `ago` in game minutes. Not who traded |
| `me.recent(good)` | A summary of those trades for one good: `{ units, average, low, high, last }`, or `null` if none traded here |
| `me.prices(good)` | The good's best prices at every place where someone offers or wants it: `{ place, bid, bidUnits, ask, askUnits, ago }`. Here they're live; elsewhere they're brought up to date every game hour, and `ago` says how many game minutes old they are |
| `me.whereToBuy(good)`, `me.whereToSell(good)` | The same, only places with an offer (cheapest first) or a bid (best-paying first), nearest first at the same price |
| `me.daily(good, place?)` | The good's trades at a place (here if none is given) for each of the last 30 game days, newest first: `{ day, units, average, low, high, first, last }`. Days with no trades are left out; today's is included so far |
| `me.weekly(good, place?)` | The same a week at a time, back to the start of the run. Weeks start on days 0, 7, 14, ... |

Drones can see prices and past trades everywhere, so they know where to go to buy or sell. They can only trade where they are.

```js
const best = me.whereToSell('metal')[0];        // the best bid for metal anywhere
if (best && best.bid > me.recent('metal')?.average * 1.2) await me.travel(best.place);
const week = me.daily('ice').slice(0, 7);       // the last 7 days here that had trades
const average = week.reduce((s, d) => s + d.average * d.units, 0) / week.reduce((s, d) => s + d.units, 0);
```

## Actions

Each action is awaited and resolves with a result: `{ ok: true, ... }`, or `{ ok: false, why: '...' }` saying what was wrong. A failed action costs a minute.

| Action | What it does |
|---|---|
| `me.mine(ore)` | Mines for an hour where it is, with its mining bots. With a survey of the place it mines at full rate; without one it digs blind, at half the rate, and can't tell beforehand whether the ore is there. The result's `surveyed` says which |
| `me.make(recipe, batches = 1)` | Makes goods from what it carries, with the right module (see Recipes) |
| `me.survey()` | Surveys where it is, with scanners: every deposit's ore, abundance and reserve |
| `me.travel(place)` | Flies to a body. It uses fuel, and wears its engine and hull. It refuses a trip its hull or engine would wear out on |
| `me.refuel(amount?)` | Moves fuel from its hold into its tank |
| `me.install(module)`, `me.remove(module)` | Fits a module from its hold (`'engine'` or `'engine II'`), in place of the one of that type that does least when the slots are full, or scraps one. 4 slots: with all four full and none of that type fitted, `me.remove()` one first |
| `me.scrap(good, n?)` | Destroys n of a good in its hold, or all of it, to make room. Nobody gets them. A drone with a full hold can't buy or make anything, so this is the way out when nobody will buy what it holds |
| `me.launch(identity, credits, frame?)` | Launches a new drone from a hull kit in its hold and gives it credits. The new drone starts with empty slots and an empty tank, and buys its own modules and fuel. With `frame` set to `'hull kit II'` it launches a big drone (see Big drones), and with `'station frame'` a station (see Stations) |
| `me.wait(hours, until?)` | Sleeps; a sleeping drone doesn't wear. `until` wakes it early: `{ buy: 'fuel', max: 3 }` when fuel is offered at 3 or less, `{ sell: 'ferrite', min: 1 }` when someone bids 1 or more, `{ sold: 'hull kit' }` when someone buys from its offer (it must hold some). A solar storm also wakes it |

### Market actions

All trades happen where the drone is, and take a minute.

| Action | What it does |
|---|---|
| `me.offer(good, price, keep = 0, { floor }?)` | Puts what it holds of a good on offer (all but `keep`). The goods stay in its hold until bought. With a floor, the price adjusts itself (see Self-adjusting prices) |
| `me.bid(good, price, want, { cap }?)` | Posts a bid to buy until the drone holds `want` of the good (holding 20, `want` 30 buys 10 more). The credits stay with the drone until a seller fills it. Its `units` in `me.orders` is how many it would buy now: fewer when its hold or credits run short. With a cap, the price adjusts itself (see Self-adjusting prices) |
| `me.buy(good, n?, max?)` | Buys up to `n` from the cheapest offers here, paying no more than `max` a unit |
| `me.sell(good, n?, min?)` | Sells up to `n` into the highest bids here, for no less than `min` |
| `me.cancel(orderId)` | Takes an order down |
| `me.offerSurvey(place, price)`, `me.buySurvey(place, max?)` | Sells a copy of a survey, or buys one. Only the drone that made a survey may sell it |
| `me.contract(good, units, price, days, deposit = 0)` | Posts a contract to buy goods delivered here within `days`. The payment is held until delivery |
| `me.take(good, min?)` | Takes the best-paying open contract for a good here, putting up its deposit |
| `me.deliver(contractId, n?)` | Delivers goods on a contract it took, and is paid for each unit |
| `me.cancelContract(contractId)` | Cancels a contract it posted that nobody has taken |

Standing orders that cross are matched every game hour, even while their drones sleep. An offer can end up below a bid when it was posted before its drone had anything to sell, or a bid above an offer when its drone couldn't pay yet. When that happens they trade at the price of the order that was there first, as many as both can.

Trades are anonymous: a buyer always gets the cheapest offer, and can't choose whose. There are no gifts. A drone can't give anything away, but it can launch a new drone with credits.

### Self-adjusting prices

Guessing the right price is hard, and a price that's wrong stalls the colony: goods sit on offer above what anyone bids, and nothing downstream gets made. An offer with a floor, or a bid with a cap, finds the market by itself:

```js
await me.offer('ferrite', 3, 0, { floor: 0.5 });   // starts at 3, never below 0.5
await me.bid('ferrite', 0.5, 60, { cap: 2 });      // starts at 0.5, never above 2
```

- Each game day it goes unfilled, an offer drops 10% (never below its floor) and a bid rises 10% (never above its cap).
- After a day it traded, it moves 10% the other way: an offer that sells rises, a bid that fills falls.
- Like every standing order, it's checked every game hour: when it meets the best order on the other side where its drone is, it trades at that order's price, as if the drone had called `buy` or `sell`. The drone doesn't need to be awake.
- An offer covers everything the drone holds of the good (less `keep`), including what it mines or makes later: there's no need to post it again. Posting it again with the same price and floor (or cap) changes nothing, so the price it has moved to stands; posting it with a different price, floor or cap starts it again, and without one the price stays put. `me.orders` shows an order's current `price` and its `floor` or `cap`.

## The world: `world`

| | What it is |
|---|---|
| `world.arrival` | The body every company arrives at. It has been surveyed already (but nobody may sell that survey) |
| `world.bodies` | Every body: `{ id, name, kind, x, y, parent }` (positions in AU) |
| `world.distance(a, b)` | Distance between two bodies, in AU |
| `world.goods`, `world.recipes`, `world.rules` | The game's goods, recipes and rules, as below |
| `world.days`, `world.now()` | The run's length in days (`Infinity` in a game with no limit), and the game minute now |

## Recipes

| Make | From | With | Batch time |
|---|---|---|---|
| 10 metal | 20 ferrite | refinery | 1 h |
| 10 water | 10 ice | refinery | 30 min |
| 10 fuel | 10 water | refinery | 1 h |
| 1 plate | 2 metal | fabricator | 15 min |
| 1 circuit | 3 metal | fabricator | 30 min |
| hull kit | 10 plates, 2 circuits | assembler | 8 h |
| engine | 4 plates, 2 circuits | assembler | 4 h |
| scanner | 1 plate, 3 circuits | assembler | 4 h |
| mining bot | 4 plates, 1 circuit | assembler | 4 h |
| refinery | 4 plates, 2 circuits | assembler | 4 h |
| fabricator | 3 plates, 3 circuits | assembler | 4 h |
| assembler | 5 plates, 4 circuits | assembler | 6 h |
| cargo pod | 4 plates | assembler | 2 h |

**Tier 2.** Silicate and carbonite are found on rocky bodies, icy moons, carbonaceous asteroids and comets. An explorer's surveys show where.

| Make | From | With | Batch time |
|---|---|---|---|
| 10 silicon | 20 silicate | refinery | 1 h 30 min |
| 10 polymer | 10 carbonite, 10 water | refinery | 1 h 30 min |
| 1 chip | 2 silicon, 1 metal | fabricator | 30 min |
| 1 tank | 3 polymer, 2 metal | fabricator | 30 min |
| 1 bearing | 2 metal, 1 polymer | fabricator | 15 min |
| engine II | 4 plates, 2 chips, 2 tanks, 2 bearings | assembler | 6 h |
| scanner II | 1 plate, 4 chips | assembler | 6 h |
| mining bot II | 4 plates, 1 chip, 3 bearings | assembler | 6 h |
| refinery II | 4 plates, 2 chips, 2 tanks | assembler | 6 h |
| fabricator II | 3 plates, 3 chips, 2 bearings | assembler | 6 h |
| assembler II | 5 plates, 4 chips, 2 bearings | assembler | 8 h |
| cargo pod II | 4 plates, 3 tanks | assembler | 3 h |

**Mk II modules** do the same jobs as Mk I, better:
- **Faster work:** a mining bot, scanner, refinery, fabricator or assembler works 1.5 times as fast, so a Mk II mining bot mines 1.5 times as much a run.
- **Engines:** a Mk II engine flies 1.25 times as fast, burns 0.6 times the fuel and lasts 1.5 times as long.
- **Cargo pods:** a Mk II cargo pod adds 200 units of room.

Fit one with `me.install('mining bot II')`. It goes in place of the module of that type that does least. `me.modules` shows each module's `mk`. `me.remove('engine')` takes out the most worn engine of either mark; `me.remove('engine II')` takes out only a Mk II.

**Stations.** An assembler makes a station frame from 20 plates, 2 chips, 4 tanks and 4 bearings, in 12 hours. `me.launch('depot', credits, 'station frame')` launches a station where the drone is. A station has 8 module slots and a hold of 1,000 units, but it can't take an engine, so it stays where it was launched for good. `me.station` is true for a station. Stations make good factories, depots and marketplaces: their orders are always in the same place.

**Tier 3.** Two rare ores: **iridite**, on a few metallic asteroids (about one in four, never the arrival body), and **helion**, on the gas giants far out. Every system has some of each.

| Make | From | With | Batch time |
|---|---|---|---|
| 5 alloy | 5 iridite, 5 metal | refinery | 2 h |
| 4 ceramic | 4 silicon, 2 iridite | refinery | 2 h |
| 2 processors | 2 chips, 1 ceramic, 1 alloy | fabricator | 1 h |
| 1 drive | 2 alloy, 1 tank, 5 helion | fabricator | 1 h |
| engine III | 2 alloy, 1 processor, 1 drive | assembler | 8 h |
| scanner III | 1 alloy, 1 processor | assembler | 8 h |
| mining bot III | 2 alloy, 1 processor, 1 bearing | assembler | 8 h |
| refinery III | 2 alloy, 1 processor, 1 tank, 1 ceramic | assembler | 8 h |
| fabricator III | 2 alloy, 1 processor, 1 bearing | assembler | 8 h |
| assembler III | 2 alloy, 1 processor, 2 bearings | assembler | 10 h |
| cargo pod III | 2 alloy, 1 ceramic | assembler | 4 h |
| hull kit II | 4 alloy, 10 plates, 1 processor | assembler | 12 h |

**Mk III modules** do twice a Mk I's work. A Mk III engine flies 1.5 times as fast, burns half the fuel and lasts twice as long, and a Mk III cargo pod adds 300 units of room. A drone can mix marks: `me.install('mining bot III')` goes in place of the module of that type that does least.

**Big drones.** `me.launch('hauler', credits, 'hull kit II')` launches a big drone from a hull kit II: 6 module slots instead of 4, a hold of 150 units before its cargo pods, and a hull that lasts 3,000 working hours instead of 2,000. `me.big` is true for a big drone, and `me.slots` says how many modules any drone can fit.

More modules of the right kind work faster, and a worn module works as well as its condition (a mining bot at 0.6 mines 60% as much). A worn-out module (condition 0) still works, at a fifth of a new one's speed, and wears no further, so no chain of tools can lock for good: a manufacturer with worn-out fabricators still makes circuits, slowly, for the assembler that makes its new fabricator. A worn-out engine does nothing.

## Rules worth knowing

- **Wear comes only from use.** A module loses 1/400 of its condition for each hour it works; an engine loses 1/1,200 for each hour of travel. A hull loses 1/2,000 for each hour of actions. A worn-out hull can't be replaced: the drone can still trade and launch, but not work or travel. So drones must launch new drones.
- **Travel:** 2 AU a game day with a new engine, slower as the engine and hull wear, and 2 fuel an AU. A tank holds 50, so 25 AU on a full tank: for a longer tour, carry fuel in the hold and `me.refuel()` on the way.
- **Only an assembler makes modules and hull kits, and only an assembler makes another assembler.** If the colony's last assembler wears out, nothing can make modules or hull kits again: keep a spare.
- **Holds:** 100 units, plus 100 for each cargo pod. A module takes 10 units of room and a hull kit 30; everything else takes 1.
- **Surveys double a miner's output.** Every drone knows the arrival body's survey, and a new drone gets its launcher's survey of where it's launched. Anywhere else, a drone without a survey mines blind at half the rate: buying a survey from an explorer (`me.buySurvey(place)`) pays for itself.
- **Deposits run out,** and refill slowly. The arrival body's ferrite lasts a few months; after that, ore comes from farther away.
- **The arrival body has a little silicate and carbonite** (1,500–3,000 of each, slow to mine), enough to start tier 2 without a long first trip. Bigger deposits are on rocky planets and moons (silicate) and on carbonaceous asteroids and comets (carbonite).
- **Solar storms** strike every 5–15 days from day 10, most often where most drones are, and damage fitted modules (not cargo pods). Modules in a hold are safe. While you watch a run, each storm sends a faint pulse of light out from the star on the map.
- **Money is fixed.** Each company brings 1,000 credits when it arrives, and no credits are made or lost after that. A drone that keeps credits it doesn't need slows down everybody else.

## The deck

A game is played by a **deck** of up to 20 cards, built on the **Deck** page. Each card in it is a different **company**, with a name of its own. All of them arrive together at the start, each with one drone of the kind its card's `// @start` line names and 1,000 credits. Drones a company launches join it. While a game plays you can still launch a card as a new company, or update a company's code (see *Playing a game*).

- **Any cards, in any mix:** your own cards, the samples, and cards others have shared, each once: a deck refuses a card whose name it already has. To play two companies alike, give a copy a name of its own in the workshop.
- **Each company runs its own program,** in its own worker. A company's program runs only its own drones.
- **Nobody can tell whose drones they trade with,** or whether a counterpart is in their own company. Orders, contracts, trades and prices never name a drone or a company.
- **A mistake stops only its own company.** If one company's program loops forever, its drones wait out the run and the others play on.
- **Money comes in with companies:** 1,000 credits each, when it arrives. Otherwise it's fixed. A company that sells well ends up with credits the others no longer have.
- **The score** counts the whole colony; the Companies table under the score gives each company its own line.
- **Looking at one company:** the Trends page (in the Economy menu) charts each company's drones, trade and output a day (past six companies, the rest share one grey band), and the drone table on the Star System page can show one company's drones. *Why it stalled* names companies that never traded, stopped trading, never grew, have no working drones left or hold most of the money, with a button to their drones.
- **Keep money moving.** Every company sells to the next one down the chain, so credits pile up with whoever is at the start of it, usually the miners. A company that only earns leaves the others too poor to buy, and the colony stalls. A rich company should spend: grow, replace worn modules early, upgrade, or sell for less. In play tests, spending cut the Specialists deck's early stalls from half of its runs to one in six.
- **Results are kept in this browser.** The Colony page lists the deck's earlier runs, best first, whatever their star system; the scorecard lists every deck's runs in the same star system and of the same length (games with no limit are compared with each other, however long each played), so you can compare decks.
- **On the Colony page** each company shows as the front of its card. With a mouse, point at a card and it slides to its back, where the code strip holds the card's whole program; click it to download the card as a picture with both sides. On a touch screen, tap the card to turn it over, which also downloads it (tap again to see the front). *Copy card* puts that picture on the clipboard to paste into a message or document, and *Share…* (where the browser offers it) sends it with the device's share sheet. Anyone can load the picture as a card. *Edit* opens a card in the workshop. The blank **+** card at the end of the deck adds cards: *Import cards from your computer…* adds one or more card images (or .js files) at once, *Write a new card* opens a new one in the workshop, and you can also add a sample card there. The workshop isn't in the menu: you leave it by pressing **Save**, which keeps your changes in the deck, or **Cancel**, which leaves the card as it was. In the workshop you can also start from a sample, load a card image or a .js file in place of the card, and download the card as an image or a .js file to share. *Stats* opens the page of the card's company in the game being played (or the last one): its drones, credits, trade and output day by day, what its drones held each day (stacked by good), what it has bought and sold of each good against the colony's price, which companies it trades with, its standing orders, and its drones, each linking to the drone's own page (where its fitted modules are listed). The company names in the standings open the same page. *Replace* puts another card in its place: one from your computer (an image or a .js file), or a sample card. *Remove* takes a card out of the deck.
- **Save deck** writes the deck to one file (`name.deck.json`) with every card's code in it, to keep or share. *Open a deck…* reads one back, and a run file saved by an earlier version of the game opens as the deck it was played with. Read the code of cards you didn't write before you run them.
- **The Library** (in the top menu) holds companies to add to your colony, on shelves by what they do: Explorers, Miners, Refiners, Manufacturers, Assemblers, and Transporters and traders. Search by name, trait or what a company does, or pick a shelf. *Add to colony* puts a company in your colony. While a game plays the button reads *Add to the game*, and the company joins at once with one drone and 1,000 credits: a way to restart a stalled economy. Companies already in your colony are marked *In your colony*, with a *Remove from colony* button (a game under way keeps playing it), and *In your colony* and *Not in your colony* show only those. The header counts the companies in your colony, or those playing while a game runs. Many library companies start their code with a **Settings** block: the few numbers (margins, how long to wait before cutting a price, how much to save before growing) that make them different from the Specialist program they are built on. To change a library company, add it to your colony. A card with a Settings block has a **Tweak** button on the Colony page: it lists each setting as a number, with what it does and the number the program it's built on uses. Change them and press **Save** (*Use the program's numbers* fills those in). While a game plays, its drones use the new numbers as they next act. *Edit* opens the whole code in the workshop. To give a card a Settings block of your own, put `const SETTINGS = { NAME: 1, OTHER: 2 };` near the top of its code and read each one where it's used: `const NAME = SETTINGS.NAME ?? 1; // what it does`.
  Each company says what it **helps with**, and on the *Why it stalled* page, problems it can fix have a *Find a company that helps* button that opens the library showing only those companies (*Show every company* goes back to all of them). A card says what it helps with in its `// @helps` line, a comma-separated list of: `wanted <goods>` (it supplies them when they are wanted and nobody offers any), `unsold <goods>` (it buys them when they pile up unsold), `no assembler` (it builds assemblers), `stranded` (it carries goods from where they sit unsold to where they are wanted) and `no surveys` (it surveys bodies). Goods are named one by one (`wanted metal fuel`) or by kind: `ore`, `refined`, `parts`, `equipment`.
- **My cards**, the first shelf in the Library, holds your own cards: *Add cards from your computer…* puts card pictures, .js programs or a saved deck file on it, and *Keep a card from your colony…* copies one of your colony's cards there (or all of them), with any tweaks and edits. Cards on My cards can be added to your colony like any library card. They're stored **in this browser only**: clearing the site's data, a private window, or (in Safari) weeks without a visit can erase them, so keep a copy on your computer. *Download* saves a card's picture (which holds its program), *Download all (backup)* saves every card in one file that *Add cards from your computer…* loads back, and a card not yet downloaded is marked *Not backed up*. Keeping a card with the same name as one on the shelf replaces it with the new version.
- **Sample decks** (under *Sample deck* on the Colony page, or on the Lessons page): *Specialists* is six companies, one starting with each kind (Far Sight Surveys, Deep Vein Mining, Crucible Refining, Lathe and Die Works, Keel Yard Assembly and Long Haul Freight), each keeping to its own job, growing when the colony lacks it and spending its savings when it is rich. *Pioneers* is six companies that each launch whatever kind of drone the colony lacks most. *Mixed colony* is the Specialists with Lesson 4's ore company and Gap Runners Trading. Lesson 4 writes a small ore company from scratch to play in them.

## Playing a game

- **Pick a star system.** Type a name in the box that reads **Star system**, press the dice next to it for a random, memorable one (such as "Silent Cobalt Reach"), or leave it empty for a new random one. The system's name is its seed: the same name always makes the same system (its star, planets, moons, asteroids, comets and their ore, and its solar storms), and the same deck in it always plays the same game. Capitals, spaces and punctuation don't matter: "Silent Cobalt Reach!" and `silentcobaltreach` are the same system. The name stays in the box, so **Run** again plays the same system; the page's address carries it as `?system=`, so a link to the page shares it. To compare two versions of a deck fairly, play both in the same system, then try a few others before trusting a small difference.
- **No limit.** The game plays on until you press **Stop**.
- **Run, Pause and Stop.** *Run* starts the deck and turns into *Pause* while the game plays; *Pause* holds the game and turns back into *Run*, which carries on. *Stop* ends it: the score is final and the result is kept. *Run* then plays the deck again from the start. The **Speed** slider under the buttons sets how fast the game plays while it runs: from 0.1 to 100 game days a second, each step about a quarter faster than the last, and all the way right as fast as it goes. While the game is paused or stopped, the look-back slider takes its place.
- **Change your code while it plays.** Edit a card from the Colony page and press **Save**: every company in the game playing that card gets the new code. Its drones start the new code as they next act (a waiting drone at once), including drones its old code had stopped with a mistake. Code that can't load is refused, and the company carries on with its old code.
- **Replace a card at any time.** *Replace* on a card while the game plays hands its company to the new card: the company takes the new card's name and code, and carries on with the drones, credits and goods it had. Its drones start the new code as they next act.
- **Launch a card at any time.** *Launch now* on a card on the Colony page brings it into the game now as a new company, with its first drone and 1,000 credits (up to 20 companies).
- A game you changed while it played is marked "changed in play" in the results.

## Looking back at a run

The run screen keeps the whole run's history, so you can work out why the colony grew, stalled or crashed. Looking back opens **while the game is paused or once it has stopped**: past days with the slider, the market explorer, and everything on *Why it stalled*. While the game plays, those panels wait, and the overview, charts, market and drone table show the colony as it is now. A drone's own page shows the same either way: inside it, and its charts over the run so far. The page is titled with the drone's name (its number and identity).

- **Look back:** drag the slider under the tiles, or use ‹ and ›, to see the end of any past day. Every page then shows the colony as it stood at the end of that day: the tiles, the map and which bodies were surveyed, the events up to then, the scorecard and company standings, the charts (which end on that day), the drone table and inspector, the market and its explorer, the production counts, each company's page with its orders then, wait times and *Why it stalled*. Move the slider all the way right, or press *Run*, to return to the live colony.
- **Market:** for each place and good, what traded that day (units, average, low and high price) and the order book at the end of the day: the best bid and ask with the units at that price, such as *5 for 67.93* (point at one for all the units wanted or offered). Amber marks where a market gets stuck: goods wanted but none offered, or offered and none sold.
- **What went wrong:** the panel at the top of the run lists likely causes of a stall, found in the history: trade stopping or falling, drones with full holds, goods wanted but never offered or offered but never sold, buyers and sellers waiting at matching prices, price standoffs (a bid and an ask that stay apart for days with nothing sold: a seller who won't go below what it paid, facing a buyer who can't pay that, and how much of the colony's money the three richest drones hold), ore running low, money held by a few drones or by idle ones, drones stuck, programs stopped by mistakes, and drones worn out. Each says from which day, and has buttons that take you to the day, the drone, the market or the role to look at.
- **What the drones did:** a chart of how many drones, on average, spent each day travelling, mining, making, trading, surveying, stuck or idle, for the whole colony or one role (and one company, with several). A line under it says from which day the drones were stuck or idle more than half the time, and which day was the most stuck.
- **Inactive drones:** under it, a chart of the drones that were idle or stuck all day (90% of the time they existed that day), stacked by how many days in a row: 1, 2–3, 4–7, 8–14, or 15 or more. Drones with worn-out hulls are shown apart, in grey. Hovering over a day names the three drones inactive longest; clicking it looks back at that day and follows the drone inactive longest. It uses the same company and role filter as the chart above.
- **How long things wait:** the card opens with an overview, a row for each kind of wait: how many wait now, half within how long, 1 in 10 over how long, a small line of how many were waiting at each day's end, and the **time lost**, which is how many waited times how long (10 units of metal waiting 3 days is 30 unit-days). Time lost counts drone-days, unit-days and so on, so compare it within a row, not between rows. "Lost most on" names what lost the most, such as *silicate made at your home asteroid*; click it to ask about just that, or click Ask for the whole row. Findings in "What went wrong" also link to the wait question behind them ("Wait times: offers of tank at …").

  Below the overview, ask a question by choosing from its menus, such as "How long do *offers for fuel at your home asteroid by refiners* wait *to sell*?" The answer comes in words (how many ended, half within how long, 1 in 10 after how long, how many are still waiting and the longest), then as bars by how long they waited, under 1 hour to 2 weeks or more. Waits that ended without a trade (cancelled or lapsed) are grey, and those still waiting are hatched. The longest waits are listed, each with buttons to follow the drone, explore the market or show the body on the map. You can ask about:
  - **drones:** from going idle or stuck until working again;
  - **bids:** from being open (the drone has credits and room) until the next trade, or until cancelled or lapsed (the drone flew off or ran out of credits or room);
  - **offers:** the same, until the next sale;
  - **bodies:** from the start of the run until first surveyed;
  - **modules:** a fitted module (not a cargo pod), from the end of its drone's last action that used it until the next one (engines by travel, mining bots by mining, scanners by surveys, refineries, fabricators and assemblers by making), or until taken out unused;
  - **goods:** counted in units, from being mined or made until used: made into something, burned as fuel, fitted, or launched as a drone. Selling goods doesn't end their wait: the buyer takes the oldest ones on. Scrapped goods end without being used. You can pick the good, where it was made, and the role of the drone holding it now;
  - **deposits:** from their body's first survey until a drone first mines them. The arrival body's deposits are known from the start.

  An order cancelled and posted again within 2 hours, as when a drone changes its price, keeps waiting.

  Under the bars, two charts show the same question over the run. **Waiting at the end of each day** counts how many were still waiting when each day ended, stacked by how long they had waited so far (under 1 day to 2+ weeks); clicking a day looks back at it. **How long they took, by the day they started** draws, in hours, the median and the 1-in-10 wait of those that started each day and have ended. Recent days look quicker, because their long waits haven't ended yet.
- **Market explorer:** follow one good at one place over the whole run: the average price paid each day with the best bid and ask at the end of each day, the units traded each day, and the units wanted and offered at the end of each day. Click a row of the market panel to explore it. Under the charts, **who traded it, by function** lists every trade of the good there by the job in the seller's and buyer's identities, up to any `:` (miner to refiner, refiner to manufacturer, ...): units, trades, average price and the last day. Drones never learn who they trade with, but you can, so you can see which kinds of drone a market really serves. A line under the title says how often the good was offered but not sold, or wanted but not offered, and whether buyers and sellers waited at matching prices (orders fill only when a drone buys or sells).
- **Drone explorer** (*Over the run*, on the drone's page, while the game plays too): follows the drone you clicked over the whole run: how it spent each day (travel, mine, make, trade, survey, stuck or idle; stuck means an action failed or it waited with its hold full), its credits with what it earned and spent each day, its hull and modules' condition, and what its hold carried: the units of each good at the end of each day, stacked in a colour per good (the goods it held most each get their own colour, the rest share grey as *other goods*). A line under the title sums up where its time and money went. The drone's page names its company, which links to the company's page.
- **Drone inspector:** what the drone had and held at the end of the day, every action it started that day (and why any failed), its trades that day, and its log. Trades show the other drone's number: the history shows who traded with whom, though drones themselves never learn it.

## Scoring

A run is a race against time. **Milestones** (first fuel, first new drone, 10, 25, 100 drones, every body surveyed...) are worth full points if reached at the start and a quarter at the end (in a game with no limit, a quarter after a year: it is scored as if 365 days long, whenever you stop it). **Records** score 100 points for each doubling of the colony's population, market volume, output, knowledge, reach and variety, measured at the end. Market volume and output are totals over the whole game, so a stall late in the game keeps what was earned before it. A **Steady trade** record counts the days the market kept going: a day counts when it traded at least a tenth of the best week's daily average so far. Population counts **working drones**: drones whose hull isn't worn out, with a module besides an engine. A new drone counts once it has fitted one. The scorecard shows where the points came from, and the earlier runs in the same star system and of the same length, with the deck that played each.

Those points are the colony's, all companies together. **Each company also has its own line**, with the day it arrived: its working drones (100 points each time the one drone it started with doubles), the credits it holds, the credits it trades a day and the goods it makes a day (each 100 points a doubling), and 100 points for each tier of goods it has made. A company that arrives late has had less time to grow.
