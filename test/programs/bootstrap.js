// @name Bootstrap
// @designer Frontiers
// @colour gold
// @description The six starting drones trade their way to their first new drone.

// The six starting drones trade their way to a new drone: a fleet program
// as a player writes it. The start of the starter card (#10).

const need = { 'hull kit': { plate: 10, circuit: 2 }, engine: { plate: 4, circuit: 2 }, 'mining bot': { plate: 4, circuit: 1 } };
let launched = 0;

// Each kind of drone runs its own function, named by its identity ('miner:2' runs miner)
async function explorer(me) { await jobs.explorer(me); }
async function miner(me) { await jobs.miner(me); }
async function refiner(me) { await jobs.refiner(me); }
async function manufacturer(me) { await jobs.manufacturer(me); }
async function assembler(me) { await jobs.assembler(me); }
async function transporter(me) { await jobs.transporter(me); }

const jobs = {
  async miner(me) {
    // A new drone starts empty: it buys its own modules from the assembler and fits them
    for (const m of ['engine', 'mining bot']) {
      if (me.modules.some(x => x.type === m)) continue;
      if (!me.has(m)) return (await me.buy(m, 1)).ok ? undefined : me.wait(1);
      return me.install(m);
    }
    if (!me.orders.some(o => o.good === 'ferrite')) await me.offer('ferrite', 1);
    if (!me.orders.some(o => o.good === 'ice')) await me.offer('ice', 1);
    // A miner built later buys a survey of somewhere new, if one is for sale
    const survey = me.market().find(o => o.good === 'survey' && !me.knows(o.place));
    if (survey) await me.buySurvey(survey.place);
    if (me.has('ice') < 20) await me.mine('ice');
    else if (me.has('ferrite') < 80) await me.mine('ferrite');
    else await me.wait(0.5);
  },

  async refiner(me) {
    if (!me.orders.some(o => o.good === 'metal')) await me.offer('metal', 3);
    if (!me.orders.some(o => o.good === 'fuel')) await me.offer('fuel', 3);
    // Fuel first (a colony's first need), then metal
    if (me.has('fuel') >= 10 && me.bestBid('fuel') !== null) await me.sell('fuel');
    else if (me.has('water') >= 10) await me.make('fuel');
    else if (me.has('ice') >= 10) await me.make('water');
    else if (me.bestOffer('ice') !== null && me.has('fuel') < 10) await me.buy('ice', 10);
    else if (me.has('ferrite') >= 20) await me.make('metal', Math.floor(me.has('ferrite') / 20));
    else if (me.bestOffer('ferrite') !== null && me.has('metal') < 30) await me.buy('ferrite', 40);
    else await me.wait(0.5);
  },

  async manufacturer(me) {
    if (!me.orders.some(o => o.good === 'plate')) await me.offer('plate', 7);
    if (!me.orders.some(o => o.good === 'circuit')) await me.offer('circuit', 10);
    if (me.has('circuit') < 6 && me.has('metal') >= 3) await me.make('circuit');
    else if (me.has('plate') < 20 && me.has('metal') >= 2) await me.make('plate', Math.floor(me.has('metal') / 2));
    else if (me.bestOffer('metal') !== null && (me.has('plate') < 20 || me.has('circuit') < 6)) await me.buy('metal', 20);
    else await me.wait(0.5);
  },

  async assembler(me) {
    if (launched === 0 && me.has('hull kit') && me.has('engine') && me.has('mining bot')) {
      // It sells the new miner its modules, then launches it with credits to buy them
      await me.offer('engine', 30);
      await me.offer('mining bot', 30);
      const r = await me.launch('miner:2', 200);
      if (r.ok) launched++;
      return;
    }
    if (launched > 0) return me.wait(24);
    const todo = Object.keys(need).filter(g => !me.has(g));
    const ready = todo.find(g => me.has('plate') >= need[g].plate && me.has('circuit') >= need[g].circuit);
    if (ready) return me.make(ready);
    const plates = todo.reduce((s, g) => s + need[g].plate, 0) - me.has('plate');
    const circuits = todo.reduce((s, g) => s + need[g].circuit, 0) - me.has('circuit');
    if (circuits > 0 && me.bestOffer('circuit') !== null) await me.buy('circuit', circuits);
    else if (plates > 0 && me.bestOffer('plate') !== null) await me.buy('plate', plates);
    else await me.wait(0.5);
  },

  async transporter(me) {
    if (!me.orders.some(o => o.good === 'fuel')) await me.bid('fuel', 3, 20);
    await me.wait(10);
  },

  async explorer(me) {
    if (me.madeSurveys.length === 0) {
      const near = world.bodies.filter(b => b.id !== me.place)
        .sort((a, b) => world.distance(me.place, a.id) - world.distance(me.place, b.id))[0];
      await me.travel(near.id);
      await me.survey();
      await me.travel(world.arrival);
      await me.offerSurvey(near.id, 20);
    }
    await me.wait(10);
  },
};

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
