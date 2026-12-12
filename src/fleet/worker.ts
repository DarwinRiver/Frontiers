// The fleet worker (#5): runs the player's program, in its own Web Worker
// (browser) or worker thread (Node), cut off from the page and the network.
//
// The program defines `async function drone(me)`, which every drone runs for
// its whole life. Actions are awaited: each records the drone's next action
// and returns a promise the next round settles with its result. Looking
// around (me.cargo, me.market(), world.bodies, ...) reads the data the round
// brought, with no call to the engine.
//
// The drones of a round run one after another, each to its next action, so
// the worker always knows which drone is running: it is written where the
// host can read it, to name a drone that loops forever.
//
// Mistakes are caught and explained: a missing await, waiting for something
// that is not an action, an error (with its line), a program that ends, a
// drone acting for another. That drone stops; the others carry on.
import type { Action, Result } from '../engine/sim.ts';
import type { Survey } from '../engine/drone.ts';
import type { BookEntry, ContractEntry, FromWorker, OwnContract, OwnOrder, PlaceView, Round, ToWorker, TradeEntry, WakeView, WorldInfo } from './protocol.ts';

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
  // Repeatable: Math.random is seeded (mulberry32), and Date.now is the game clock
  let s = seed >>> 0;
  Math.random = () => {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  Date.now = () => now * 60000;
  // console.log writes to the running drone's log
  const log = (...args: unknown[]) => { if (running) running.log(...args); };
  g.console = { log, info: log, warn: log, error: log, debug: log };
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
let logs: [number, string][] = [];
let errors: [number, string][] = [];
const LOGS_A_ROUND = 500, LOG_LENGTH = 300;

class Me {
  readonly id: number;
  readonly identity: string;
  place = 0;
  time = 0;
  fuel = 0;
  credits = 0;
  hold = 0;
  holdFree = 0;
  cargo: Record<string, number> = {};
  hull = 1;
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
  /** Launches a new drone from a hull kit in its hold, giving it credits: it starts with empty slots and an empty tank */
  launch(identity: string, credits = 0) { return this._act({ type: 'launch', identity, credits }); }
  /** Fits a module from its hold: into a free slot, or in place of its most worn one of that type (scrapped) */
  install(module: string) { return this._act({ type: 'install', module } as Action); }
  /** Takes out (and scraps) its most worn module of a type */
  remove(module: string) { return this._act({ type: 'remove', module } as Action); }
  /**
   * Waits, dormant (nothing wears), for some hours, or until the market here
   * offers a good at `max` or less ({ buy: 'fuel', max: 3 }) or bids for one
   * at `min` or more ({ sell: 'ferrite', min: 1 }). Resolves with woke: 'time' or 'market'.
   */
  wait(hours = 1, until?: { buy: string; max?: number } | { sell: string; min?: number }) {
    return this._act(opt({ type: 'wait', minutes: Math.max(1, Math.round(hours * 60)), until }) as Action);
  }
  offer(good: string, price: number, keep = 0) { return this._act({ type: 'offer', good, price, keep } as Action); }
  bid(good: string, price: number, want: number) { return this._act({ type: 'bid', good, price, want } as Action); }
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
let program: Program;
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
  let ran: unknown;
  try { ran = program(d); }
  catch (e) { return stop(d, describe(e)); }
  if (!(ran instanceof Promise)) return stop(d, '`drone` must be an async function (async function drone(me) { ... })');
  ran.then(() => stop(d, 'its program ended: drone(me) returned, so it has nothing more to do (a while (true) loop keeps it going)'),
    e => stop(d, describe(e)));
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
  places = m.places;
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
  world = Object.freeze({
    ...m.world,
    /** Distance between two places, in AU */
    distance(a: number, b: number): number {
      const p = bodies[a], q = bodies[b];
      return p && q ? Math.hypot(p.x - q.x, p.y - q.y) : NaN;
    },
    /** Game minutes since arrival */
    now: () => now,
  });
  // Where the program's lines are in the function made from it
  try { new Function('\nthrow new Error()')(); }
  catch (e) {
    const at = (e as Error).stack?.match(/<anonymous>:(\d+):\d+\)?/);
    lineOffset = at ? Number(at[1]) - 2 : 2;
  }
  sandbox(m.seed);
  let error: string | undefined;
  try {
    const made = new Function('world', `"use strict";${m.source}\n;return typeof drone === 'function' ? drone : undefined;`)(world);
    if (typeof made !== 'function') error = 'the program needs a function called drone: async function drone(me) { ... }';
    else program = made;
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
