// The simulation: the clock, the drones and their actions.
//
// Time is in game minutes (ticks). Every action takes time: the engine checks
// it, applies what happens at the start (fuel burned, inputs used), and
// schedules its end. Rounds wake together every drone whose action ended in
// the last `window` minutes, each with its result; each must then be given
// its next action, which starts at the round's time.
import { FRAMES, GOODS, RECIPES, RULES, goodOf, isGood, markOf, moduleOf, workOf, type Frame, type Good, type ModuleType, type Ore, ORES } from './data.ts';
import { Drone, type Survey } from './drone.ts';
import { DueHeap } from './heap.ts';
import { Market } from './market.ts';
import { distance, generateWorld, settle, type World } from './world.ts';
import type { Scenario, Shocks } from './scenario.ts';
import { Rng } from './rng.ts';

export type Action =
  | { type: 'travel'; to: number }
  | { type: 'refuel'; amount: number }
  | { type: 'survey' }
  | { type: 'mine'; ore: Ore }
  | { type: 'make'; recipe: string; batches?: number }
  | { type: 'launch'; identity: string; credits?: number; frame?: Frame }
  | { type: 'wait'; minutes: number; until?: WakeWhen }
  | { type: 'install'; module: Good }
  | { type: 'remove'; module: Good }
  | { type: 'scrap'; good: Good; n?: number }
  // Trading (market.ts)
  | { type: 'offer'; good: Good | 'survey'; price: number; keep?: number; place?: number; floor?: number }
  | { type: 'bid'; good: Good; price: number; want: number; cap?: number }
  | { type: 'cancel'; order: number }
  | { type: 'buy'; good: Good; n?: number; max?: number }
  | { type: 'sell'; good: Good; n?: number; min?: number }
  | { type: 'buy survey'; place: number; max?: number }
  | { type: 'contract'; good: Good; units: number; price: number; days: number; deposit?: number }
  | { type: 'take'; good: Good; min?: number }
  | { type: 'deliver'; contract: number; n?: number }
  | { type: 'cancel contract'; contract: number };

/**
 * What wakes a waiting drone early: a trade it could make where it is. Buy:
 * another drone there offers the good at `max` or less, and it can pay for
 * one and has room for it. Sell: another drone bids `min` or more for a good
 * it holds.
 */
export type WakeWhen =
  | { buy: Good; max?: number }
  | { sell: Good; min?: number }
  /** Wakes when it holds less of a good than when it went to sleep: someone bought from its offer */
  | { sold: Good; held?: number };

export type Result =
  | { ok: true; [detail: string]: unknown }
  | { ok: false; why: string };

export interface Wake { drone: Drone; result: Result }

export interface GameEvent {
  time: number;
  drone: number;
  kind: 'surveyed' | 'launched' | 'traded' | 'survey sold' | 'contract' | 'stopped' | 'broke' | 'storm' | 'milestone' | 'arrived' | 'changed';
  text: string;
}

export interface Stats {
  mined: Record<string, number>;
  made: Record<string, number>;
  launched: number;
  surveys: number;
  storms: number;
  /** Goods made by each fleet's drones */
  madeBy: Record<number, Record<string, number>>;
  /** Goods destroyed to make room */
  scrapped: Record<string, number>;
}

interface Pending {
  /** Its entry in the queue (an entry whose seq differs is stale) */
  seq?: number;
  /** A wait that the market can end early */
  until?: WakeWhen;
  /** A wait (a storm wakes it) */
  waiting?: boolean;
  /** The result if nothing changes before it ends */
  result: Result;
  /** Effects at the end; returns the result (it may differ, e.g. an emptied deposit) */
  finish?: () => Result;
}

export interface SimOptions {
  seed: string | number;
  scenario: Scenario;
  /** The run's length in game days (the player chooses; Infinity: no limit, until the player stops it) */
  days?: number;
  /** Minutes of finished actions woken together in one round */
  window?: number;
  /** Solar storms, in place of the scenario's (null: none) */
  shocks?: Shocks | null;
  /** How many fleets play (1 to MAX_FLEETS), each arriving at the start with all the scenario's starting drones. Left out when `companies` is given */
  fleets?: number;
  /**
   * The companies of a deck (#62), one fleet each: each arrives on its day
   * (0: at the start) with one drone, the scenario's starting drone of the
   * kind it names, and that drone's credits. A company with no `start`
   * arrives with all the scenario's starting drones, as a fleet does.
   */
  companies?: Company[];
}

/** One card of a deck in play: the drone it arrives with, and when */
export interface Company { start?: string; day?: number }

/** The most fleets, or companies, a game can have */
export const MAX_FLEETS = 20;

const fail = (why: string): Result => ({ ok: false, why });

/** An action in a few words, for the run screen */
function describe(a: Action, sim: Sim): string {
  switch (a.type) {
    case 'travel': return `travel to ${sim.world.bodies[a.to]?.name ?? a.to}`;
    case 'mine': return `mine ${a.ore}`;
    case 'make': return `make ${a.recipe}`;
    case 'launch': return `launch ${a.identity}`;
    case 'install': return `fit ${a.module}`;
    case 'remove': return `remove ${a.module}`;
    case 'scrap': return `scrap ${a.good}`;
    case 'wait': return a.until ? 'dormant' : 'wait';
    case 'offer': case 'bid': case 'buy': case 'sell': return `${a.type} ${a.good}`;
    default: return a.type;
  }
}

/** An action that started (its length, its end, and the modules it works), or why it couldn't */
type Started = { minutes: number; pending: Pending; wears?: ModuleType } | { why: string };
const MINUTES_A_DAY = 1440;

export class Sim {
  readonly world: World;
  readonly scenario: Scenario;
  /** When the run ends, in game minutes: Infinity for a game with no limit, until the player stops it (halt) */
  end: number;
  readonly window: number;
  /** The current time, in game minutes */
  time = 0;
  readonly drones: Drone[] = [];
  /** The drones at each place (not travelling) */
  private readonly here = new Map<number, Set<Drone>>();
  readonly events: GameEvent[] = [];
  readonly stats: Stats = { mined: {}, made: {}, launched: 0, surveys: 0, storms: 0, madeBy: {}, scrapped: {} };
  /** How many fleets are playing, each run by its own program (a company can join mid-run: addCompany) */
  fleets: number;
  readonly market: Market = new Market(this);
  /** Places some drone has surveyed (the arrival body from the start) */
  readonly surveyed = new Set<number>();

  private due = new DueHeap();
  private seq = 0;
  private pending = new Map<number, Pending>();
  /** Drones woken this round that haven't been given an action yet */
  private awake = new Set<number>();
  /** Waiting drones that the market can wake, by place */
  private sleepers = new Map<number, Set<Drone>>();
  /** Places where something happened since sleepers there were last checked */
  private stirred = new Set<number>();
  readonly shocks: Shocks | null;
  private stormRng: Rng;
  /** When the next storm strikes */
  private nextStorm = Infinity;

  constructor({ seed, scenario, days = scenario.days, window = 10, shocks = scenario.shocks ?? null, fleets = 1, companies }: SimOptions) {
    companies ??= Array.from({ length: fleets }, () => ({}));
    fleets = companies.length;
    if (fleets < 1 || fleets > MAX_FLEETS) throw new Error(`a game has 1 to ${MAX_FLEETS} fleets`);
    for (const c of companies) {
      if (c.start !== undefined && !scenario.fleet.some(s => s.identity === c.start))
        throw new Error(`a company starts with one of: ${scenario.fleet.map(s => s.identity).join(', ')}`);
      if (c.day !== undefined && !(Number.isInteger(c.day) && c.day >= 0)) throw new Error('a company arrives on a whole day, 0 or more');
    }
    this.fleets = fleets;
    this.companies = companies;
    this.world = generateWorld(seed);
    this.scenario = scenario;
    this.end = Number.isFinite(days) ? days * MINUTES_A_DAY : Infinity;
    this.window = window;
    this.shocks = shocks;
    this.stormRng = new Rng(`${this.world.seed}:storms`);
    if (shocks) this.nextStorm = Math.round(shocks.everyDays * MINUTES_A_DAY);
    const arrival = this.world.bodies[this.world.arrival];
    // The arrival body has been surveyed; every starting drone knows it, but
    // nobody made that survey, so nobody may sell it
    const known: Survey = this.surveyOf(arrival.id, null);
    this.surveyed.add(arrival.id);
    this.known = known;
    // Companies arriving at the start come now, in deck order; the others on their days
    companies.forEach((c, f) => { if (!c.day) this.arriveCompany(f); });
    this.arrivals = companies.map((c, f) => ({ f, time: (c.day ?? 0) * MINUTES_A_DAY })).filter(a => a.time > 0).sort((a, b) => a.time - b.time || a.f - b.f);
  }

  /** The companies playing (#62), in deck order: company f runs fleet f */
  readonly companies: Company[];
  /** Companies still to arrive, soonest first */
  private arrivals: { f: number; time: number }[];
  private readonly known: Survey;

  /** A company arrives at the arrival body with its starting drone (or, with no start named, all the scenario's) */
  private arriveCompany(f: number): void {
    const c = this.companies[f];
    const arrival = this.world.arrival;
    for (const s of this.scenario.fleet) {
      if (c.start !== undefined && s.identity !== c.start) continue;
      const d = this.addDrone(s.identity, arrival, s.modules, s.fuel, Math.round(s.credits * 100), false, f);
      d.knowledge.set(arrival, this.known);
      if (this.time > 0) this.event(d, 'arrived', `company ${f + 1} arrived at ${this.world.bodies[arrival].name} with drone ${d.id} ("${d.identity}")`);
    }
  }

  /** Whether the run has ended: its length reached, or stopped by the player */
  get over(): boolean { return this.halted || this.firstDue() > this.end; }

  private halted = false;
  /** Ends the run now (the player stopped it): call between rounds */
  halt(): void {
    this.halted = true;
    this.end = Math.min(this.end, this.time);
  }

  /**
   * A company joins the game now (the player launched a card mid-run): it
   * arrives at once, with its starting drone. Call between rounds; returns its fleet
   */
  addCompany(start: string): number {
    if (this.halted) throw new Error('the run is over');
    if (this.fleets >= MAX_FLEETS) throw new Error(`a game has at most ${MAX_FLEETS} companies`);
    if (!this.scenario.fleet.some(s => s.identity === start)) throw new Error(`a company starts with one of: ${this.scenario.fleet.map(s => s.identity).join(', ')}`);
    const f = this.fleets++;
    this.companies.push({ start, day: Math.floor(this.time / MINUTES_A_DAY) });
    this.arriveCompany(f);
    return f;
  }

  /** When the next thing happens: an action ends or a storm strikes */
  private firstDue(): number { return Math.min(this.next()?.time ?? Infinity, this.nextStorm, this.arrivals[0]?.time ?? Infinity); }

  /** The next live entry in the queue, dropping stale ones (drones woken early) */
  private next() {
    for (;;) {
      const top = this.due.peek();
      if (!top || this.pending.get(top.drone)?.seq === top.seq) return top;
      this.due.pop();
    }
  }

  /** Total credits held by all drones, in hundredths (never changes in a closed system) */
  get moneySupply(): number {
    let sum = this.market.held;
    for (const d of this.drones) sum += d.cents;
    for (const c of this.launching.values()) sum += c;
    return sum;
  }
  /** Credits on their way to drones being launched, by launcher, in hundredths */
  readonly launching = new Map<number, number>();

  /**
   * Runs the next round: ends every action due in the next `window` minutes
   * (from the first one due), in order, and returns the drones to wake with
   * their results. Returns an empty list when the run is over.
   */
  nextRound(): Wake[] {
    // A round with only a storm in it wakes no one: go on to the next
    for (;;) {
      const wakes = this.round();
      if (wakes.length > 0 || this.over) return wakes;
    }
  }

  private round(): Wake[] {
    if (this.awake.size > 0) throw new Error(`drone ${[...this.awake][0]} was woken but given no action`);
    this.rouse();
    const first = this.firstDue();
    if (first > this.end) return [];
    let until = Math.min(first + this.window - 1, this.end);
    this.market.settleDue(until);
    // Standing orders move and are matched on the hour: a round ends there, and that happens after its actions
    const hour = (Math.floor(this.time / 60) + 1) * 60;
    const adjust = hour <= until && this.market.adjusting();
    if (adjust) until = hour;
    while (this.nextStorm <= until) {
      this.time = Math.max(this.time, this.nextStorm);
      this.storm();
      this.nextStorm = this.stormAfter(this.time);
    }
    // Companies arriving now: their drones wake in this round
    while (this.arrivals.length && this.arrivals[0].time <= until) {
      const { f, time } = this.arrivals.shift()!;
      this.time = Math.max(this.time, time);
      this.arriveCompany(f);
    }
    const wakes: Wake[] = [];
    for (let due = this.next(); due && due.time <= until; due = this.next()) {
      const { time, drone: id } = this.due.pop()!;
      this.time = time;
      const p = this.pending.get(id)!;
      this.pending.delete(id);
      if (p.until) this.sleepers.get(this.drones[id].place!)?.delete(this.drones[id]);
      const result = p.finish ? p.finish() : p.result;
      wakes.push({ drone: this.drones[id], result });
      this.awake.add(id);
    }
    this.time = until;
    if (adjust) this.market.adjust(this.time);
    return wakes;
  }

  /** Gives a woken drone its next action, which starts now */
  /** Called as each action starts (or fails to), for the run's history (#25) */
  onAct: ((d: Drone, action: Action, doing: string, why: string | null) => void) | null = null;
  /** Called when goods come into being (mined, made), are used up (made into something, fuelled, fitted, launched) or scrapped, for the run's history */
  onGoods: ((how: 'made' | 'used' | 'scrapped', d: Drone, good: Good, n: number) => void) | null = null;

  act(id: number, action: Action): void {
    if (!this.awake.delete(id)) throw new Error(`drone ${id} isn't waiting for an action`);
    const d = this.drones[id];
    // Whatever a drone does may change the market where it is
    if (d.place !== null) this.stirred.add(d.place);
    const place = d.place;
    const started = this.start(d, action);
    d.doing = 'why' in started ? 'failed' : describe(action, this);
    // The history keeps what was tried, even when it failed
    if (this.onAct) { const p = d.place; d.place = place; this.onAct(d, action, describe(action, this), 'why' in started ? started.why : null); d.place = p; }
    if ('why' in started) return this.schedule(d, RULES.failMinutes, { result: fail(started.why) });
    if (started.wears) this.wear(d, started.wears, started.minutes);
    if (action.type !== 'wait') this.wearHull(d, started.minutes);
    this.schedule(d, started.minutes, started.pending);
    if (started.pending.until) {
      let set = this.sleepers.get(d.place!);
      if (!set) this.sleepers.set(d.place!, set = new Set());
      set.add(d);
    }
  }

  /**
   * Wakes a waiting drone in the next minute, as if its wait had ended (its
   * company's program was replaced mid-run). A drone busy with anything else
   * finishes it first. Call between rounds; returns whether it was waiting
   */
  wakeEarly(id: number): boolean {
    const d = this.drones[id], p = this.pending.get(id);
    if (!d || !p?.waiting || this.halted) return false;
    if (p.until && d.place !== null) this.sleepers.get(d.place)?.delete(d);
    this.schedule(d, 1, { result: { ok: true, woke: 'time' } });
    return true;
  }

  /**
   * Wakes now any waiting drone whose market has turned favourable, checking
   * only places where something has happened since the last check
   */
  private rouse(): void {
    for (const place of this.stirred) {
      const set = this.sleepers.get(place);
      if (!set?.size) continue;
      // The best price another drone there offers (to a buyer) or bids (to a seller)
      const price = (side: 'buy' | 'sell', good: Good, except: number) =>
        this.market.book(place, side === 'buy' ? 'sell' : 'buy', good, except)[0]?.cents;
      for (const d of [...set]) {
        const p = this.pending.get(d.id)!;
        const w = p.until!;
        // Only a trade it could make now wakes it: one it can pay for and
        // has room for, or a good it holds
        const ok = 'sold' in w ? d.has(w.sold) < w.held!
          : 'buy' in w
          ? ((c = price('buy', w.buy, d.id)) => c !== undefined && (w.max === undefined || c <= Math.round(w.max * 100))
              && d.cents >= c && d.holdFree >= GOODS[w.buy].bulk)()
          : ((c = price('sell', w.sell, d.id)) => c !== undefined && (w.min === undefined || c >= Math.round(w.min * 100))
              && d.has(w.sell) > 0)();
        if (!ok) continue;
        set.delete(d);
        p.until = undefined;
        // It wakes in the next minute: time always moves on
        this.schedule(d, 1, { result: { ok: true, woke: 'market' } });
      }
    }
    this.stirred.clear();
  }

  // ---- Actions -----------------------------------------------------------

  private start(d: Drone, a: Action): Started {
    switch (a?.type) {
      case 'travel': return this.travel(d, a.to);
      case 'refuel': return this.refuel(d, a.amount);
      case 'survey': return this.survey(d);
      case 'mine': return this.mine(d, a.ore);
      case 'make': return this.make(d, a.recipe, a.batches ?? 1);
      case 'launch': return this.launch(d, a);
      case 'install': return this.install(d, a.module);
      case 'remove': return this.remove(d, a.module);
      case 'scrap': return this.scrap(d, a.good, a.n);
      case 'wait': return this.wait(d, a.minutes, a.until);
      case 'offer': return this.trade(d, this.market.offer(d, a.good, a.price, a.keep, a.place, a.floor));
      case 'bid': return this.trade(d, this.market.bid(d, a.good, a.price, a.want, a.cap));
      case 'cancel': return this.trade(d, this.market.cancel(d, a.order));
      case 'buy': return this.trade(d, this.market.buy(d, a.good, a.n, a.max));
      case 'sell': return this.trade(d, this.market.sell(d, a.good, a.n, a.min));
      case 'buy survey': return this.trade(d, this.market.buySurvey(d, a.place, a.max));
      case 'contract': return this.trade(d, this.market.postContract(d, a.good, a.units, a.price, a.days, a.deposit));
      case 'take': return this.trade(d, this.market.takeContract(d, a.good, a.min));
      case 'deliver': return this.trade(d, this.market.deliver(d, a.contract, a.n));
      case 'cancel contract': return this.trade(d, this.market.cancelContract(d, a.contract));
      default: return { why: `there is no action called ${JSON.stringify((a as { type?: unknown })?.type)}` };
    }
  }

  private travel(d: Drone, to: number): Started {
    if (d.station) return { why: 'a station can\'t travel: it stays where it was launched' };
    const engine = d.engine();
    if (!engine) return { why: 'it has no engine' };
    const mark = markOf(engine.mk);
    const speed = engine.condition * mark.speed * d.hull;
    if (speed <= 0) return { why: d.hull <= 0 ? 'its hull is worn out' : 'its engine is worn out' };
    if (!Number.isInteger(to) || !this.world.bodies[to]) return { why: `there is no place ${to}` };
    if (to === d.place) return { why: 'it is already there' };
    const au = distance(this.world, d.place!, to);
    // A worn engine (or hull) is slower; fuel is the same
    const minutes = Math.round(Math.max(RULES.minTripMinutes, au / RULES.auPerDay * MINUTES_A_DAY) / speed);
    // A drone can't set off on a trip that would wear out its hull or engine on the way
    const hours = minutes / 60, trip = `a trip of ${Math.ceil(hours)} hours`;
    const hullLeft = d.hull * d.hullLife;
    const engineLeft = engine.condition * RULES.engineLifeHours * mark.life;
    if (hours >= Math.min(hullLeft, engineLeft)) {
      return { why: `its ${hullLeft <= engineLeft ? 'hull' : 'engine'} would wear out before it got there (${trip})` };
    }
    const fuel = Math.max(1, Math.ceil(au * RULES.fuelPerAu * mark.fuel));
    if (d.fuel < fuel) return { why: `not enough fuel: needs ${fuel}, has ${d.fuel}` };
    d.fuel -= fuel;
    d.destination = to;
    d.from = d.place;
    this.leave(d);
    d.departed = this.time;
    d.arrives = this.time + minutes;
    return { minutes, wears: 'engine', pending: { result: { ok: true }, finish: (): Result => {
      this.arrive(d, to); d.destination = null; d.from = null;
      return { ok: true, place: to, fuelUsed: fuel };
    } } };
  }

  private refuel(d: Drone, amount: number): Started {
    if (!(amount > 0)) return { why: 'refuel needs an amount above 0' };
    const n = Math.min(Math.floor(amount), d.has('fuel'), RULES.tank - d.fuel);
    if (d.has('fuel') === 0) return { why: 'it has no fuel in its hold' };
    if (n <= 0) return { why: 'its tank is full' };
    d.take('fuel', n);
    this.onGoods?.('used', d, 'fuel', n);
    d.fuel += n;
    return { minutes: RULES.refuelMinutes, pending: { result: { ok: true, fuel: d.fuel, added: n } } };
  }

  /** Destroys goods in its hold to make room (all of a good if no number is given). Nobody gets them */
  private scrap(d: Drone, good: unknown, n?: unknown): Started {
    if (!isGood(good)) return { why: `there's no good called ${String(good)}` };
    const has = d.has(good as Good);
    if (has === 0) return { why: `it has no ${good}` };
    const m = n === undefined ? has : n;
    if (typeof m !== 'number' || !Number.isInteger(m) || m < 1) return { why: 'the number must be a whole number, at least 1' };
    const k = Math.min(m, has);
    d.take(good as Good, k);
    this.onGoods?.('scrapped', d, good as Good, k);
    this.stats.scrapped[good] = (this.stats.scrapped[good] ?? 0) + k;
    return { minutes: RULES.tradeMinutes, pending: { result: { ok: true, scrapped: k } } };
  }

  private survey(d: Drone): Started {
    if (d.count('scanner') === 0) return { why: 'it has no scanner' };
    const scanners = d.power('scanner');
    if (scanners <= 0) return { why: d.hull <= 0 ? 'its hull is worn out' : 'its scanners are worn out' };
    const place = d.place!;
    return { minutes: Math.round(RULES.surveyMinutes / scanners), wears: 'scanner', pending: { result: { ok: true }, finish: (): Result => {
      const s = this.surveyOf(place, d.id);
      d.knowledge.set(place, s);
      this.stats.surveys++;
      this.surveyed.add(place);
      this.event(d, 'surveyed', `drone ${d.id} surveyed ${this.world.bodies[place].name}: ${s.deposits.map(x => x.ore).join(', ') || 'nothing to mine'}`);
      return { ok: true, place, deposits: s.deposits };
    } } };
  }

  private mine(d: Drone, ore: Ore): Started {
    if (d.count('mining bot') === 0) return { why: 'it has no mining bot' };
    const bots = d.power('mining bot');
    if (bots <= 0) return { why: d.hull <= 0 ? 'its hull is worn out' : 'its mining bots are worn out' };
    if (!(ORES as readonly string[]).includes(ore)) return { why: `${JSON.stringify(ore)} isn't an ore (${ORES.join(', ')})` };
    const place = d.place!;
    // With a survey of the place it mines at full rate; without one it digs blind, at RULES.blindMining
    const known = d.knowledge.get(place);
    if (known && !known.deposits.some(x => x.ore === ore)) return { why: `its survey of this place shows no ${ore}` };
    if (d.holdFree < GOODS[ore].bulk) return { why: 'its hold is full' };
    const rate = known ? 1 : RULES.blindMining;
    return { minutes: RULES.mineMinutes, wears: 'mining bot', pending: { result: { ok: true }, finish: (): Result => {
      const deposit = this.world.bodies[place].deposits.find(x => x.ore === ore);
      if (!deposit) return fail(`there is no ${ore} here (it has no survey of this place to tell)`);
      settle(deposit, this.time);
      const dug = Math.round(deposit.abundance * bots * rate), room = Math.floor(d.holdFree / GOODS[ore].bulk);
      const amount = Math.min(dug, Math.floor(deposit.reserve), room);
      // Say which ran out: the deposit, the hold, or what worn bots in a thin deposit can dig
      if (amount <= 0) return fail(deposit.reserve < 1 ? `the ${ore} here has run out` : room <= 0 ? 'its hold is full'
        : `its mining bots dug less than a unit of ${ore}: they work at ${Math.round(bots * 100)}% of a new bot's rate (worn bots, or a worn hull), and the ${ore} here is thin${known ? '' : ', and with no survey of this place it digs blind'}`);
      deposit.reserve -= amount;
      d.add(ore, amount);
      this.onGoods?.('made', d, ore, amount);
      this.stats.mined[ore] = (this.stats.mined[ore] ?? 0) + amount;
      return { ok: true, ore, amount, surveyed: !!known };
    } } };
  }

  private make(d: Drone, name: string, batches: number): Started {
    const r = Object.hasOwn(RECIPES, name) ? RECIPES[name] : undefined;
    if (!r) return { why: `there is no recipe called ${JSON.stringify(name)}` };
    if (!Number.isInteger(batches) || batches < 1) return { why: 'batches must be a whole number, at least 1' };
    if (d.count(r.module) === 0) return { why: `making ${name} needs a ${r.module}` };
    const modules = d.power(r.module);
    if (modules <= 0) return { why: d.hull <= 0 ? 'its hull is worn out' : `its ${r.module} is worn out` };
    let room = 0;
    for (const [g, n] of Object.entries(r.inputs) as [Good, number][]) {
      if (d.has(g) < n * batches) return { why: `not enough ${g}: needs ${n * batches}, has ${d.has(g)}` };
      room += GOODS[g].bulk * n * batches;
    }
    for (const [g, n] of Object.entries(r.outputs) as [Good, number][]) room -= GOODS[g].bulk * n * batches;
    if (d.holdFree + room < 0) return { why: `not enough room in its hold for the ${name}` };
    for (const [g, n] of Object.entries(r.inputs) as [Good, number][]) { d.take(g, n * batches); this.onGoods?.('used', d, g, n * batches); }
    // Room for the products is set aside, so buy orders filled meanwhile can't take it
    let out = 0;
    for (const [g, n] of Object.entries(r.outputs) as [Good, number][]) out += GOODS[g].bulk * n * batches;
    d.reserved += out;
    return { minutes: Math.max(1, Math.round(r.hours * 60 * batches / modules)), wears: r.module, pending: { result: { ok: true }, finish: (): Result => {
      d.reserved -= out;
      const made: Partial<Record<Good, number>> = {};
      for (const [g, n] of Object.entries(r.outputs) as [Good, number][]) {
        d.add(g, n * batches);
        this.onGoods?.('made', d, g, n * batches);
        made[g] = n * batches;
        this.stats.made[g] = (this.stats.made[g] ?? 0) + n * batches;
        const mine = this.stats.madeBy[d.fleet] ??= {};
        mine[g] = (mine[g] ?? 0) + n * batches;
      }
      return { ok: true, made };
    } } };
  }

  /**
   * Launches a new drone from a hull kit in the hold (a hull kit II: a bigger
   * hull; a station frame: a station), giving it credits. It
   * starts with empty slots and an empty tank: it buys its own modules and
   * fuel. Any drone can launch, even one whose hull is worn out.
   */
  private launch(d: Drone, a: Extract<Action, { type: 'launch' }>): Started {
    if (typeof a.identity !== 'string' || a.identity.length > RULES.identityLength)
      return { why: `the identity must be text of at most ${RULES.identityLength} characters` };
    const frame = a.frame ?? 'hull kit';
    if (!(FRAMES as readonly string[]).includes(frame)) return { why: 'a drone is launched from a hull kit, a hull kit II or a station frame' };
    if (d.has(frame) < 1) return { why: `it has no ${frame} in its hold` };
    const cents = Math.round((a.credits ?? 0) * 100);
    if (!(cents >= 0)) return { why: 'credits must be 0 or more' };
    if (cents > d.cents) return { why: `it has only ${(d.cents / 100).toFixed(2)} credits` };
    d.take(frame, 1);
    this.onGoods?.('used', d, frame, 1);
    d.cents -= cents;
    this.launching.set(d.id, (this.launching.get(d.id) ?? 0) + cents);
    const place = d.place!;
    return { minutes: RULES.launchMinutes, pending: { result: { ok: true }, finish: (): Result => {
      const left = this.launching.get(d.id)! - cents;
      if (left) this.launching.set(d.id, left); else this.launching.delete(d.id);
      const child = this.addDrone(a.identity, place, [], 0, cents, frame === 'station frame', d.fleet, frame === 'hull kit II');
      // A new drone knows what its launcher knew of where it's launched, but
      // not as its maker: it can't sell that survey
      const known = d.knowledge.get(place);
      if (known) child.knowledge.set(place, known);
      this.stats.launched++;
      this.event(d, 'launched', `drone ${d.id} launched ${child.station ? 'station' : child.big ? 'big drone' : 'drone'} ${child.id} ("${child.identity}") at ${this.world.bodies[place].name}`);
      return { ok: true, drone: child.id };
    } } };
  }

  /** Waits, dormant: nothing wears. With `until`, the market where it is can wake it early */
  private wait(d: Drone, minutes: number, until?: WakeWhen): Started {
    if (!(minutes >= 1)) return { why: 'wait needs a number of minutes, at least 1' };
    if (until !== undefined) {
      const w = until as Record<string, unknown>;
      const side = typeof w !== 'object' || w === null ? undefined : 'buy' in w ? 'buy' : 'sell' in w ? 'sell' : 'sold' in w ? 'sold' : undefined;
      if (!side) return { why: 'until must be { buy: good, max }, { sell: good, min } or { sold: good }' };
      if (!isGood(w[side])) return { why: `${JSON.stringify(w[side])} isn't a good` };
      if (side === 'sold') {
        const good = w.sold as Good;
        if (d.has(good) === 0) return { why: `it has no ${good} to sell` };
        return { minutes: Math.round(minutes), pending: { result: { ok: true, woke: 'time' }, until: { sold: good, held: d.has(good) }, waiting: true } };
      }
      const limit = w[side === 'buy' ? 'max' : 'min'];
      if (limit !== undefined && !(typeof limit === 'number' && limit >= 0)) return { why: `${side === 'buy' ? 'max' : 'min'} must be a price, 0 or more` };
      until = side === 'buy' ? { buy: w.buy as Good, max: limit as number | undefined } : { sell: w.sell as Good, min: limit as number | undefined };
    }
    return { minutes: Math.round(minutes), pending: { result: { ok: true, woke: 'time' }, until, waiting: true } };
  }

  /**
   * Fits a module from the hold: into a free slot, or in place of the most
   * worn module of the same type, which is scrapped
   */
  private install(d: Drone, good: Good): Started {
    const fit = moduleOf(good);
    if (!fit) return { why: `${JSON.stringify(good)} isn't a module` };
    const { type, mk } = fit;
    if (d.has(good) < 1) return { why: `it has no ${good} in its hold` };
    if (d.station && type === 'engine') return { why: 'a station can\'t take an engine: it stays where it was launched' };
    const worn = d.modules.filter(m => m.type === type).sort((a, b) => a.condition * workOf(a.mk) - b.condition * workOf(b.mk))[0];
    if (d.modules.length >= d.slots && !worn) return { why: `its ${d.slots} slots are full: remove a module first` };
    d.take(good, 1);
    this.onGoods?.('used', d, good, 1);
    return { minutes: RULES.installMinutes, pending: { result: { ok: true }, finish: (): Result => {
      const fresh = { type, mk, condition: 1 };
      if (d.modules.length < d.slots) { d.modules.push(fresh); return { ok: true, module: good, replaced: null }; }
      // In place of the module of its type that does least (most worn; a lower mark first)
      const old = d.modules.filter(m => m.type === type).sort((a, b) => a.condition * workOf(a.mk) - b.condition * workOf(b.mk))[0];
      d.modules[d.modules.indexOf(old)] = fresh;
      return { ok: true, module: good, replaced: old.condition, replacedModule: goodOf(old.type, old.mk) };
    } } };
  }

  /** Takes out (and scraps) the most worn module of a type ('engine': any mark; 'engine II': a Mk II; 'engine III': a Mk III) */
  private remove(d: Drone, good: Good): Started {
    const fit = moduleOf(good);
    if (!fit) return { why: `${JSON.stringify(good)} isn't a module` };
    const { type, mk } = fit;
    const worn = d.modules.filter(m => m.type === type && (mk === 1 || m.mk === mk)).sort((a, b) => a.condition - b.condition)[0];
    if (!worn) return { why: `it has no ${good}` };
    const pod = worn.mk >= 2 ? markOf(worn.mk).podHold : RULES.podHold;
    if (type === 'cargo pod' && d.holdUsed + d.reserved > d.hold - pod) return { why: 'its hold is too full to lose a cargo pod' };
    d.modules.splice(d.modules.indexOf(worn), 1);
    return { minutes: RULES.installMinutes, pending: { result: { ok: true, module: goodOf(worn.type, worn.mk), condition: worn.condition } } };
  }

  /** The time of the storm after `time`: half to one and a half times everyDays later */
  private stormAfter(time: number): number {
    const days = this.stormRng.range(0.5, 1.5) * this.shocks!.everyDays;
    return time + Math.max(1, Math.round(days * MINUTES_A_DAY));
  }

  /** A solar storm strikes one place where drones are: modules are damaged, and waiting drones wake */
  private storm(): void {
    const places: [number, number][] = [];
    let total = 0;
    for (const [place, set] of this.here) if (set.size) { places.push([place, set.size]); total += set.size; }
    if (!total) return;
    // More drones, more likely: the colony's home is struck most
    let pick = this.stormRng.next() * total, place = places[0][0];
    for (const [p, n] of places) { if ((pick -= n) < 0) { place = p; break; } }
    const { damage: [lo, hi], hit } = this.shocks!;
    let damaged = 0;
    for (const d of this.here.get(place)!) {
      for (const m of d.modules) {
        if (m.type === 'cargo pod' || m.condition <= 0 || !this.stormRng.chance(hit)) continue;
        m.condition = Math.max(0, Math.round((m.condition - this.stormRng.range(lo, hi)) * 1e6) / 1e6);
        damaged++;
        if (m.condition === 0) this.event(d, 'broke', `drone ${d.id}'s ${m.type} is worn out`);
      }
      // A waiting drone wakes to see the damage
      const p = this.pending.get(d.id);
      if (p?.waiting) {
        if (p.until) this.sleepers.get(place)?.delete(d);
        this.schedule(d, 1, { result: { ok: true, woke: 'storm' } });
      }
    }
    this.stats.storms++;
    this.note('storm', -1, `a solar storm struck ${this.world.bodies[place].name}: ${damaged} ${damaged === 1 ? 'module' : 'modules'} damaged`);
  }

  /** A hull wears for the time its drone spends on actions */
  private wearHull(d: Drone, minutes: number): void {
    if (d.hull <= 0) return;
    d.hull = Math.max(0, Math.round((d.hull - minutes / 60 / d.hullLife) * 1e6) / 1e6);
    if (d.hull === 0) this.event(d, 'broke', `drone ${d.id}'s hull is worn out: it can still trade and launch, but no longer work or travel`);
  }

  /** Every working module of a type wears for the time it works */
  private wear(d: Drone, type: ModuleType, minutes: number): void {
    for (const m of d.modules) {
      if (m.type !== type || m.condition <= 0) continue;
      // A Mk II or Mk III engine lasts longer
      const life = type === 'engine' ? RULES.engineLifeHours * markOf(m.mk).life : type === 'mining bot' ? RULES.miningBotLifeHours : RULES.moduleLifeHours;
      m.condition = Math.max(0, Math.round((m.condition - minutes / 60 / life) * 1e6) / 1e6);
      if (m.condition === 0) this.event(d, 'broke', `drone ${d.id}'s ${type} is worn out`);
    }
  }

  /** A market action takes effect at once, and a minute of the drone's time */
  private trade(_d: Drone, done: { ok: true; [k: string]: unknown } | { why: string }): Started {
    if (!('ok' in done)) return { why: (done as { why: string }).why };
    return { minutes: RULES.tradeMinutes, pending: { result: done } };
  }

  // ---- Helpers -----------------------------------------------------------

  /** Records an event (the market's too) */
  note(kind: GameEvent['kind'], drone: number, text: string): void {
    this.events.push({ time: this.time, drone, kind, text });
  }

  private addDrone(identity: string, place: number, modules: ModuleType[], fuel: number, cents: number, station = false, fleet = 0, big = false): Drone {
    const d = new Drone(this.drones.length, identity, place, modules, fuel, cents, station, big);
    d.fleet = fleet;
    this.drones.push(d);
    this.arrive(d, place);
    // A new drone wakes at once, to be given its first action
    this.schedule(d, 0, { result: { ok: true, started: true } });
    return d;
  }

  /** A place's name, for the events */
  placeName(place: number): string { return this.world.bodies[place]?.name ?? `place ${place}`; }

  /** The drones at a place, not travelling */
  dronesAt(place: number): Iterable<Drone> {
    return this.here.get(place) ?? [];
  }

  private arrive(d: Drone, place: number): void {
    d.place = place;
    let set = this.here.get(place);
    if (!set) this.here.set(place, set = new Set());
    set.add(d);
    this.stirred.add(place);
  }

  private leave(d: Drone): void {
    if (d.place !== null) this.here.get(d.place)?.delete(d);
    d.place = null;
  }

  private schedule(d: Drone, minutes: number, pending: Pending): void {
    pending.seq = this.seq++;
    this.pending.set(d.id, pending);
    this.due.push({ time: this.time + minutes, seq: pending.seq, drone: d.id });
  }

  private surveyOf(place: number, maker: number | null): Survey {
    const deposits = this.world.bodies[place].deposits.map(x => {
      settle(x, this.time);
      return { ore: x.ore, abundance: x.abundance, reserve: Math.floor(x.reserve) };
    });
    return { place, time: this.time, maker, deposits };
  }

  private event(d: Drone, kind: GameEvent['kind'], text: string): void { this.note(kind, d.id, text); }
}

/** A controller gives each woken drone its next action */
export type Controller = (wakes: Wake[], sim: Sim) => void;

/** Runs a simulation to its end with a controller (in-process: for tests and tools) */
export function run(sim: Sim, controller: Controller): Sim {
  for (let wakes = sim.nextRound(); wakes.length > 0; wakes = sim.nextRound()) controller(wakes, sim);
  return sim;
}

