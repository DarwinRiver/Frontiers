// The fleet worker (#5): runs the player's program, in its own Web Worker
// (browser) or worker thread (Node), cut off from the page and the network.
//
// The program is a collection of functions. Every drone is launched with the
// name of one of them, the part of its identity before any ':' ('miner' or
// 'miner:silicate' runs async function miner(me)), and runs it for its whole
// life: called again each time it returns. Everything else in the program is
// shared functions and values the drones' functions call on. Actions are awaited: each records the drone's next action
// and returns a promise the next round settles with its result. Looking
// around (me.cargo, me.market(), world.bodies, ...) reads the data the round
// brought, with no call to the engine.
//
// The drones of a round run one after another, each to its next action, so
// the worker always knows which drone is running: it is written where the
// host can read it, to name a drone that loops forever.
//
// Mistakes are caught and explained: a missing await, waiting for something
// that is not an action, an error (with its line), a missing function, a
// drone acting for another. That drone stops; the others carry on.
//
// Drones talk only through the market. Each drone runs its own copy of the
// program, so variables outside its function are its own; it sees no globals
// but JavaScript's own (frozen), its own Math (with its own seeded random)
// and console, and the world (frozen); and everything a round shows it is
// frozen, so nothing it changes can reach another drone.
import type { Action, Result } from '../engine/sim.ts';
import type { Survey } from '../engine/drone.ts';
import type { BarView, BookEntry, ContractEntry, FromWorker, MarketNews, OwnContract, OwnOrder, PlaceView, QuoteView, Round, ToWorker, TradeEntry, WakeView, WorldInfo } from './protocol.ts';

// ---- The channel to the host, kept before the sandbox removes it ----------

interface Port { postMessage(m: unknown): void }
type NodePort = Port & { on(e: 'message', f: (m: ToWorker) => void): void };
const nodePort: NodePort | null =
  typeof self === 'undefined' ? (await import('node:worker_threads')).parentPort as unknown as NodePort : null;
const port: Port = nodePort ?? (self as unknown as Port);
const postMessage = port.postMessage.bind(port);
const post = (m: FromWorker) => postMessage(m);
const timer = globalThis.setTimeout.bind(globalThis);
const laterSoon = (f: () => void) => { timer(f, 0); };

// ---- The sandbox ----------------------------------------------------------

function sandbox(seed: number): void {
  const g = globalThis as Record<string, unknown>;
  // No network, storage, other workers, channels or timers, and no way to
  // talk to the host but through actions
  const names = ['BroadcastChannel', 'indexedDB', 'caches', 'Worker', 'SharedWorker', 'fetch', 'XMLHttpRequest', 'WebSocket',
    'WebTransport', 'EventSource', 'importScripts', 'setTimeout', 'setInterval', 'setImmediate', 'clearTimeout', 'clearInterval',
    'clearImmediate', 'requestAnimationFrame', 'postMessage', 'close'];
  for (const name of names) {
    for (let o: object | null = g; o; o = Object.getPrototypeOf(o)) { try { delete (o as Record<string, unknown>)[name]; } catch { /* fixed */ } }
    try { Object.defineProperty(g, name, { value: undefined, writable: false, configurable: false }); } catch { /* fixed */ }
  }
  if (!nodePort) {
    // The host's messages can't be taken over
    try { Object.defineProperty(g, 'onmessage', { value: g.onmessage, writable: false, configurable: false }); } catch { /* fixed */ }
  }
  const nav = g.navigator as Record<string, unknown> | undefined;
  for (let o: object | null | undefined = nav; o; o = Object.getPrototypeOf(o)) {
    try { delete (o as Record<string, unknown>).locks; } catch { /* fixed */ }
    try { delete (o as Record<string, unknown>).storage; } catch { /* fixed */ }
  }
  // Repeatable: Date.now is the game clock (each drone's Math.random is seeded: droneMath)
  Date.now = () => now * 60000;
  fleetSeed = seed;
}

let fleetSeed = 0;

/** A drone's own Math: JavaScript's, with a random seeded from the fleet and the drone (mulberry32) */
function droneMath(id: number): Math {
  let s = (fleetSeed ^ Math.imul(id + 1, 0x9E3779B1)) >>> 0;
  const own: Record<string, unknown> = {};
  for (const name of Object.getOwnPropertyNames(Math)) own[name] = (Math as unknown as Record<string, unknown>)[name];
  own.random = () => {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return Object.freeze(own) as unknown as Math;
}

/** A drone's own console: everything it logs goes to its log */
function droneConsole(d: Me | null): Console {
  const log = (...args: unknown[]) => { d?.log(...args); };
  return Object.freeze({ log, info: log, warn: log, error: log, debug: log }) as unknown as Console;
}

/** JavaScript's own built-ins, which every drone may use: frozen, so no drone can leave anything on them */
const BUILT_INS = ['Object', 'Array', 'Number', 'String', 'Boolean', 'Symbol', 'BigInt', 'JSON', 'Date', 'RegExp',
  'Map', 'Set', 'WeakMap', 'WeakSet', 'Promise', 'Error', 'TypeError', 'RangeError', 'SyntaxError', 'ReferenceError',
  'EvalError', 'URIError', 'AggregateError', 'Reflect', 'Proxy', 'Intl', 'ArrayBuffer', 'DataView', 'Int8Array',
  'Uint8Array', 'Uint8ClampedArray', 'Int16Array', 'Uint16Array', 'Int32Array', 'Uint32Array', 'Float32Array',
  'Float64Array', 'BigInt64Array', 'BigUint64Array', 'parseInt', 'parseFloat', 'isNaN', 'isFinite', 'encodeURI',
  'decodeURI', 'encodeURIComponent', 'decodeURIComponent', 'structuredClone', 'Infinity', 'NaN', 'undefined'];
/** Names the program gets as its own: everything else a global would give it is hidden */
const OWN = ['world', 'console', 'Math'];
const RESERVED = new Set(['eval', 'arguments', 'await', 'yield', 'let', 'static', 'implements', 'interface', 'package',
  'private', 'protected', 'public', 'enum', 'break', 'case', 'catch', 'class', 'const', 'continue', 'debugger', 'default',
  'delete', 'do', 'else', 'export', 'extends', 'finally', 'for', 'function', 'if', 'import', 'in', 'instanceof', 'new',
  'return', 'super', 'switch', 'this', 'throw', 'try', 'typeof', 'var', 'void', 'while', 'with', 'null', 'true', 'false']);

/** Every global name but the built-ins: the program's copy of each is undefined */
function hiddenNames(): string[] {
  const names = new Set<string>(['globalThis', 'self', 'window', 'global', 'Function']);
  for (let o: object | null = globalThis; o && o !== Object.prototype; o = Object.getPrototypeOf(o))
    for (const name of Object.getOwnPropertyNames(o)) names.add(name);
  return [...names].filter(n => /^[A-Za-z_$][\w$]*$/.test(n) && !RESERVED.has(n) && !BUILT_INS.includes(n) && !OWN.includes(n));
}

/** Freezes an object, what it holds and its prototypes, all the way down */
function freezeAll(root: unknown): void {
  const todo: unknown[] = [root];
  const seen = new Set<unknown>();
  while (todo.length) {
    const o = todo.pop();
    if ((typeof o !== 'object' && typeof o !== 'function') || o === null || seen.has(o)) continue;
    seen.add(o);
    Object.freeze(o);
    todo.push(Object.getPrototypeOf(o));
    for (const key of Reflect.ownKeys(o)) {
      const p = Object.getOwnPropertyDescriptor(o, key)!;
      todo.push(p.value, p.get, p.set);
    }
  }
}

/** Freezes the plain data a round brings (no prototypes to walk) */
function freezeData(o: unknown): void {
  if (typeof o !== 'object' || o === null || Object.isFrozen(o)) return;
  Object.freeze(o);
  for (const v of Object.values(o)) freezeData(v);
}

/**
 * Locks JavaScript down before the program runs: no making code from text
 * (eval, new Function), and the built-ins frozen
 */
function lockdown(): void {
  const refuse = function () { throw new EvalError('drones can\'t make code from text'); };
  for (const f of [function () {}, async function () {}, function* () {}, async function* () {}]) {
    Object.defineProperty(Object.getPrototypeOf(f), 'constructor', { value: refuse, writable: false, configurable: false });
  }
  delete (globalThis as Record<string, unknown>).eval;
  const g = globalThis as Record<string, unknown>;
  for (const name of BUILT_INS) freezeAll(g[name]);
  freezeAll(Object.getPrototypeOf(function () {}));
  freezeAll(Object.getPrototypeOf(async function () {}));
  freezeAll(Object.getPrototypeOf(function* () {}));
  freezeAll(Object.getPrototypeOf(async function* () {}));
  freezeAll(Object.getPrototypeOf([][Symbol.iterator]()));
  freezeAll(Math);
  freezeAll(Me);
}

// ---- Errors, with the program's line --------------------------------------

/** The program's line 1 is this line of the function new Function makes */
let lineOffset = 0;

function describe(e: unknown): string {
  let text: string;
  try { text = e instanceof Error ? `${e.name === 'Error' ? '' : e.name + ': '}${e.message}` : String(e); }
  catch { text = 'an error that could not be shown as text'; }
  try {
    const at = e instanceof Error && typeof e.stack === 'string' && e.stack.match(/<anonymous>:(\d+):\d+\)?/);
    if (at) text += ` (line ${Number(at[1]) - lineOffset})`;
  } catch { /* no line */ }
  return text;
}

const show = (x: unknown): string => {
  if (typeof x === 'string') return x;
  try { return JSON.stringify(x) ?? String(x); } catch { return String(x); }
};

// ---- What a drone sees, and what it can do --------------------------------

let world: WorldInfo & { distance(a: number, b: number): number; now(): number };
let now = 0;
let places: Record<number, PlaceView> = {};
/** Every place's day bars (the last 30 days) and week bars (the whole run), by good, oldest first */
const bars = new Map<number, Map<string, { days: BarView[]; weeks: BarView[] }>>();
/** Every place's best prices, as they were at `quoted` */
let quotes: Record<number, Record<string, QuoteView>> = {};
let quoted = 0;
const DAY_BARS = 30;

function upsert(list: BarView[], bar: BarView): void {
  const last = list[list.length - 1];
  if (last && last.day === bar.day) list[list.length - 1] = bar;
  else if (!last || last.day < bar.day) list.push(bar);
}

function hearNews(news: MarketNews | undefined): void {
  if (!news) return;
  for (const [place, good, kind, bar] of news.bars ?? []) {
    let byGood = bars.get(place);
    if (!byGood) bars.set(place, byGood = new Map());
    let b = byGood.get(good);
    if (!b) byGood.set(good, b = { days: [], weeks: [] });
    upsert(kind === 'day' ? b.days : b.weeks, bar);
  }
  if (news.quotes) quotes = { ...quotes, ...news.quotes };
  if (news.quoted !== undefined) quoted = news.quoted;
  const today = Math.floor(now / 1440);
  for (const byGood of bars.values())
    for (const b of byGood.values()) while (b.days.length && b.days[0].day <= today - DAY_BARS) b.days.shift();
}

type Price = { place: number; bid?: number; bidUnits?: number; ask?: number; askUnits?: number; ago: number };
let logs: [number, string][] = [];
let errors: [number, string][] = [];
const LOGS_A_ROUND = 500, LOG_LENGTH = 300;

class Me {
  readonly id: number;
  readonly identity: string;
  /** @internal Actions started, to tell whether its function took one */
  _acted = 0;
  place = 0;
  time = 0;
  fuel = 0;
  credits = 0;
  hold = 0;
  holdFree = 0;
  cargo: Record<string, number> = {};
  hull = 1;
  /** Whether it's a station: 8 slots and a big hold, but no engine */
  station = false;
  /** Whether it's a big drone, launched from a hull kit II: 6 slots, a bigger hold, a longer-lasting hull */
  big = false;
  /** How many modules it can fit: 4, 6 for a big drone, 8 for a station */
  slots = 4;
  modules: NonNullable<WakeView['state']['modules']> = [];
  record = { kept: 0, broken: 0 };
  /** Its own orders and open contracts */
  orders: OwnOrder[] = [];
  contracts: OwnContract[] = [];
  /** @internal */ _surveys = new Map<number, Survey>();
  /** @internal */ _own: { orders: ReadonlySet<number>; contracts: ReadonlySet<number> } = { orders: NONE, contracts: NONE };
  /** @internal */ _slot = -1;
  /** @internal */ _resolve: ((r: Result) => void) | null = null;
  /** @internal */ _stopped = false;

  constructor(id: number, identity: string) { this.id = id; this.identity = identity; }

  get day(): number { return this.time / 1440; }
  has(good: string): number { return this.cargo[good] ?? 0; }
  /** Its survey of a place, or null */
  knows(place: number): Survey | null { return this._surveys.get(place) ?? null; }
  /** Every survey it knows */
  get surveys(): Survey[] { return [...this._surveys.values()]; }
  /** The surveys it made, which only it may sell */
  get madeSurveys(): Survey[] { return this.surveys.filter(s => s.maker === this.id); }

  /** Others' orders where it is, best first: sell orders cheapest, then buy orders dearest. Not whose they are. */
  market(good?: string): BookEntry[] {
    const book = places[this.place]?.orders ?? [];
    return book.filter((o, i) => !this._own.orders.has(i) && (good === undefined || o.good === good));
  }
  /** The cheapest price a good is offered at here (by others), or null */
  bestOffer(good: string): number | null { return this.market(good).find(o => o.side === 'sell')?.price ?? null; }
  /** The highest bid for a good here (by others), or null */
  bestBid(good: string): number | null { return this.market(good).find(o => o.side === 'buy')?.price ?? null; }
  /** Trades here over the last game day, newest first: { good, units, price, ago } (ago in game minutes). Not who traded. */
  trades(good?: string): TradeEntry[] {
    const list = places[this.place]?.trades ?? [];
    return good === undefined ? list : list.filter(t => t.good === good);
  }
  /** A summary of a good's trades here over the last game day, or null if none traded */
  recent(good: string): { units: number; average: number; low: number; high: number; last: number } | null {
    const list = this.trades(good);
    if (!list.length) return null;
    let units = 0, value = 0, low = Infinity, high = 0;
    for (const t of list) { units += t.units; value += t.units * t.price; low = Math.min(low, t.price); high = Math.max(high, t.price); }
    return { units, average: Math.round(value / units * 100) / 100, low, high, last: list[0].price };
  }
  /**
   * A good's best prices at every place where someone offers or wants it:
   * { place, bid, bidUnits, ask, askUnits, ago }. Here they're live (others'
   * orders only); elsewhere they're brought up to date every game hour, and
   * ago says how many game minutes old they are.
   */
  prices(good: string): Price[] {
    const out: Price[] = [];
    for (const key of Object.keys(quotes)) {
      const place = +key;
      if (place === this.place) continue;
      const q = quotes[place][good];
      if (q) out.push({ place, ...q, ago: now - quoted });
    }
    const here: Price = { place: this.place, ago: 0 };
    for (const o of this.market(good)) {
      if (o.side === 'sell') {
        if (here.ask === undefined) { here.ask = o.price; here.askUnits = 0; }
        if (o.price === here.ask) here.askUnits! += o.units;
      } else {
        if (here.bid === undefined) { here.bid = o.price; here.bidUnits = 0; }
        if (o.price === here.bid) here.bidUnits! += o.units;
      }
    }
    if (here.ask !== undefined || here.bid !== undefined) out.push(here);
    return out.sort((a, b) => a.place - b.place);
  }
  /** The places a good is offered, cheapest first (nearest first at the same price) */
  whereToBuy(good: string): Price[] {
    return this.prices(good).filter(p => p.ask !== undefined)
      .sort((a, b) => a.ask! - b.ask! || world.distance(this.place, a.place) - world.distance(this.place, b.place));
  }
  /** The places a good is wanted, best-paying first (nearest first at the same price) */
  whereToSell(good: string): Price[] {
    return this.prices(good).filter(p => p.bid !== undefined)
      .sort((a, b) => b.bid! - a.bid! || world.distance(this.place, a.place) - world.distance(this.place, b.place));
  }
  /**
   * A good's trades at a place (here if none is given) for each of the last
   * 30 game days, newest first: { day, units, average, low, high, first, last }.
   * Days with no trades are left out. Today's is included, so far.
   */
  daily(good: string, place: number = this.place): BarView[] {
    return (bars.get(place)?.get(good)?.days ?? []).map(b => ({ ...b })).reverse();
  }
  /** The same, a week at a time, back to the start of the run (weeks start on days 0, 7, 14, ...) */
  weekly(good: string, place: number = this.place): BarView[] {
    return (bars.get(place)?.get(good)?.weeks ?? []).map(b => ({ ...b })).reverse();
  }
  /** Others' open contracts here that nobody has taken, best-paying first */
  contractsHere(good?: string): ContractEntry[] {
    const list = places[this.place]?.contracts ?? [];
    return list.filter((k, i) => !this._own.contracts.has(i) && (good === undefined || k.good === good));
  }

  log(...args: unknown[]): void {
    if (logs.length < LOGS_A_ROUND) logs.push([this.id, args.map(show).join(' ').slice(0, LOG_LENGTH)]);
  }

  // Actions: each is awaited, and resolves with its result
  travel(to: number) { return this._act({ type: 'travel', to }); }
  refuel(amount = Infinity) { return this._act({ type: 'refuel', amount }); }
  survey() { return this._act({ type: 'survey' }); }
  mine(ore: string) { return this._act({ type: 'mine', ore } as Action); }
  make(recipe: string, batches = 1) { return this._act({ type: 'make', recipe, batches }); }
  /** Destroys goods in its hold to make room: n of a good, or all of it. Nobody gets them */
  scrap(good: string, n?: number) { return this._act({ type: 'scrap', good, ...(n === undefined ? {} : { n }) } as Action); }
  /**
   * Launches a new drone from a hull kit in its hold (a big drone from frame 'hull kit II', a station from 'station frame'),
   * giving it credits: it starts with empty slots and an empty tank. Its identity names the function it runs,
   * with anything after a ':' for it to read ('miner:silicate' runs miner(me))
   */
  launch(identity: string, credits = 0, frame?: string) {
    const name = functionOf(String(identity));
    if (!programNames.includes(name)) {
      this._acted++;
      return Promise.resolve({ ok: false, why: `the program has no function called ${name || '(none)'} for it to run: add async function ${name || 'name'}(me) { ... }` } as Result);
    }
    return this._act(opt({ type: 'launch', identity, credits, frame } as unknown as Action));
  }
  /** Fits a module from its hold: into a free slot, or in place of its most worn one of that type (scrapped) */
  install(module: string) { return this._act({ type: 'install', module } as Action); }
  /** Takes out (and scraps) its most worn module of a type */
  remove(module: string) { return this._act({ type: 'remove', module } as Action); }
  /**
   * Waits, dormant (nothing wears), for some hours, or until the market here
   * offers a good at `max` or less ({ buy: 'fuel', max: 3 }) or bids for one
   * at `min` or more ({ sell: 'ferrite', min: 1 }), or until someone buys
   * from its offer of a good ({ sold: 'hull kit' }). Resolves with woke: 'time' or 'market'.
   */
  wait(hours = 1, until?: { buy: string; max?: number } | { sell: string; min?: number } | { sold: string }) {
    return this._act(opt({ type: 'wait', minutes: Math.max(1, Math.round(hours * 60)), until }) as Action);
  }
  /** Offers what it holds of a good (all but `keep`). With { floor }, the price adjusts itself each game day: down while nothing sells, never below the floor, and up after a day it sold */
  offer(good: string, price: number, keep = 0, adjust?: { floor: number }) { return this._act(opt({ type: 'offer', good, price, keep, floor: adjust?.floor }) as Action); }
  /** Bids for a good, to hold up to `want`. With { cap }, the price adjusts itself each game day: up while nothing is bought, never above the cap, and down after a day it bought */
  bid(good: string, price: number, want: number, adjust?: { cap: number }) { return this._act(opt({ type: 'bid', good, price, want, cap: adjust?.cap }) as Action); }
  cancel(order: number) { return this._act({ type: 'cancel', order }); }
  buy(good: string, n?: number, max?: number) { return this._act(opt({ type: 'buy', good, n, max })); }
  sell(good: string, n?: number, min?: number) { return this._act(opt({ type: 'sell', good, n, min })); }
  offerSurvey(place: number, price: number) { return this._act({ type: 'offer', good: 'survey', place, price }); }
  buySurvey(place: number, max?: number) { return this._act(opt({ type: 'buy survey', place, max })); }
  contract(good: string, units: number, price: number, days: number, deposit = 0) { return this._act({ type: 'contract', good, units, price, days, deposit } as Action); }
  take(good: string, min?: number) { return this._act(opt({ type: 'take', good, min })); }
  deliver(contract: number, n?: number) { return this._act(opt({ type: 'deliver', contract, n })); }
  cancelContract(contract: number) { return this._act({ type: 'cancel contract', contract }); }

  /** @internal */
  _act(action: Action): Promise<Result> {
    if (running !== this) {
      const who = running ? `drone ${running.id}` : 'a drone';
      throw new Error(`${who} tried to act for drone ${this.id}: a drone can only act for itself (me)`);
    }
    if (this._slot < 0 || this._resolve)
      throw new Error('it started an action before its last one finished: is an await missing?');
    actions[this._slot] = action;
    this._slot = -1;
    this._acted++;
    const p = new Promise<Result>(r => { this._resolve = r; });
    queueMicrotask(next);
    return p;
  }

  /** @internal */
  _update(v: WakeView): void {
    Object.assign(this, v.state);
    this.orders = v.orders ?? [];
    this.contracts = v.contracts ?? [];
    this._own.orders = v.ownOrders ? new Set(v.ownOrders) : NONE;
    this._own.contracts = v.ownContracts ? new Set(v.ownContracts) : NONE;
    if (v.surveys) this._surveys = new Map(v.surveys.map(s => [s.place, s]));
  }
}

const NONE: ReadonlySet<number> = new Set();

/** Leaves out options that weren't given */
function opt<T extends object>(a: T): Action {
  for (const k of Object.keys(a) as (keyof T)[]) if (a[k] === undefined) delete a[k];
  return a as unknown as Action;
}

// ---- Running a round ------------------------------------------------------

type Program = (me: Me) => unknown;
/** The program's top-level functions, by name */
type Programs = Record<string, Program | undefined>;
/** The function a drone runs: its identity up to the first ':' */
export const functionOf = (identity: string) => identity.split(':')[0].trim();
/** Names the program may define at its top level: function declarations and const, let and var names */
function declaredNames(source: string): string[] {
  const names = new Set<string>();
  for (const m of source.matchAll(/\b(?:function\s*\*?\s*|(?:const|let|var)\s+)([A-Za-z_$][\w$]*)/g)) names.add(m[1]);
  return [...names].filter(n => !RESERVED.has(n) && !OWN.includes(n));
}
let programNames: string[] = [];
/** Makes a drone's own copy of the program, and returns its drone function */
let factory: (...args: unknown[]) => Programs;
let hidden: undefined[] = [];
const makeProgram = (d: Me | null) => factory(world, droneConsole(d), droneMath(d?.id ?? -1), ...hidden);
const drones = new Map<number, Me>();
let running: Me | null = null;
let runningCell: Int32Array | null = null;

let wakes: WakeView[] = [];
let actions: (Action | null)[] = [];
let index = 0;
let finish: (() => void) | null = null;

/** Runs the next drone of the round to its next action (or the end of the round) */
function next(): void {
  if (running && running._slot >= 0) return;            // still running: its action or failure calls next
  if (index >= wakes.length) {
    running = null;
    const f = finish; finish = null;
    f?.();
    return;
  }
  const i = index++;
  const v = wakes[i];
  let d = drones.get(v.state.id);
  const fresh = !d;
  if (!d) { d = new Me(v.state.id, v.state.identity); drones.set(d.id, d); }
  d._update(v);
  if (d._stopped) { actions[i] = null; running = d; queueMicrotask(next); return; }
  d._slot = i;
  running = d;
  if (runningCell) Atomics.store(runningCell, 0, d.id);
  if (fresh) start(d);
  else { const resolve = d._resolve!; d._resolve = null; resolve(v.result); }
}

function start(d: Me): void {
  const name = functionOf(d.identity);
  let fn: Program | undefined;
  try {
    // Its own copy of the program: its variables are its own
    fn = makeProgram(d)[name];
  }
  catch (e) { return stop(d, describe(e)); }
  if (typeof fn !== 'function') return stop(d, `the program has no function called ${name} for it to run: add async function ${name}(me) { ... }`);
  const own = fn;
  // Its function, called again each time it returns; if it took no action, it waits a minute first
  const run = async (): Promise<void> => {
    while (!d._stopped) {
      const before = d._acted;
      const ran = own(d);
      if (!(ran instanceof Promise)) throw new Error(`${name} must be an async function (async function ${name}(me) { ... })`);
      await ran;
      if (d._acted === before && !d._stopped) await d.wait(1 / 60);
    }
  };
  run().catch(e => stop(d, describe(e)));
}

/** A drone stops for good, and the round goes on */
function stop(d: Me, why: string): void {
  if (d._stopped) return;
  d._stopped = true;
  errors.push([d.id, why]);
  if (d._slot >= 0) {
    actions[d._slot] = null;
    d._slot = -1;
    queueMicrotask(next);
  }
}

/**
 * The round's drones run in microtasks, one after another. If they stop
 * before all have acted, the one running is waiting for something that is
 * not an action: after the microtasks, it is stopped and the round goes on.
 */
function watch(): void {
  if (!finish) return;
  if (running && running._slot >= 0) stop(running, 'it is waiting for something that is not an action (only await me.… actions, or async functions that do)');
  laterSoon(watch);
}

function round(m: Round): void {
  now = m.time;
  freezeData(m.places);           // shared by the drones there: none may change it for the others
  places = m.places;
  hearNews(m.market);
  wakes = m.wakes;
  actions = new Array(wakes.length).fill(null);
  logs = [];
  errors = [];
  index = 0;
  running = null;
  finish = () => post({ type: 'actions', actions, logs, errors });
  next();
  laterSoon(watch);
}

function init(m: Extract<ToWorker, { type: 'init' }>): void {
  if (m.running) runningCell = new Int32Array(m.running);
  const bodies = m.world.bodies;
  world = ({
    ...m.world,
    /** Distance between two places, in AU */
    distance(a: number, b: number): number {
      const p = bodies[a], q = bodies[b];
      return p && q ? Math.hypot(p.x - q.x, p.y - q.y) : NaN;
    },
    /** Game minutes since arrival */
    now: () => now,
  });
  freezeData(world);
  // Where the program's lines are in the function made from it
  try { new Function('a', '\nthrow new Error()')(); }
  catch (e) {
    const at = (e as Error).stack?.match(/<anonymous>:(\d+):\d+\)?/);
    lineOffset = at ? Number(at[1]) - 2 : 2;
  }
  sandbox(m.seed);
  let error: string | undefined;
  try {
    const names = hiddenNames();
    hidden = names.map(() => undefined);
    const declared = declaredNames(m.source).filter(n => !names.includes(n));
    factory = new Function(...OWN, ...names, `"use strict";${m.source}\n;return {${declared.map(n => `${JSON.stringify(n)}: typeof ${n} === 'function' ? ${n} : undefined`).join(', ')}};`) as typeof factory;
    lockdown();
    // A first copy, to check the program loads, and which functions it has
    const first = makeProgram(null);
    programNames = declared.filter(n => typeof first[n] === 'function');
    const missing = [...new Set((m.starting ?? []).map(functionOf))].filter(n => !programNames.includes(n));
    if (missing.length) error = `the program has no function for the starting ${missing.length === 1 ? 'drone' : 'drones'}: add ${missing.map(n => `async function ${n}(me) { ... }`).join(', ')}`;
  } catch (e) {
    error = `the program has an error: ${describe(e)}`;
  }
  post({ type: 'ready', error });
}

function handle(m: ToWorker): void {
  if (typeof m === 'string') round(JSON.parse(m) as Round);
  else if (m.type === 'init') init(m);
  else round(m);
}

if (nodePort) nodePort.on('message', handle);
else (self as unknown as { onmessage: (e: MessageEvent<ToWorker>) => void }).onmessage = e => handle(e.data);
