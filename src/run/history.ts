// The run's history (#25): everything a player needs to look back at how the
// colony grew, where it went wrong and why. Kept in the simulation worker for
// the whole run; the run screen asks it about any day.
//
// It records:
// - every action each drone started, and why it failed if it did;
// - every trade, with who bought and who sold (which drones never see);
// - each drone's state at the end of each day;
// - each place's market at the end of each day: best bid and ask, and all units offered and wanted;
// - each body's ore left at the end of each day;
// - every log line (up to a cap per drone).
import type { Good } from '../engine/data.ts';
import type { Drone } from '../engine/drone.ts';
import type { Side, TradeNote } from '../engine/market.ts';
import type { Action, Sim } from '../engine/sim.ts';
import { RECIPES, goodOf } from '../engine/data.ts';
import { roleOf } from './stats.ts';

const LOGS_PER_DRONE = 2000;

/** A drone at the end of a day */
export interface DroneDay {
  id: number;
  /** Where it was; null while flying, with dest where it was going */
  place: number | null;
  dest: number | null;
  doing: string;
  hull: number;
  cents: number;
  fuel: number;
  hold: number;
  holdUsed: number;
  cargo: [string, number][];
  modules: [string, number][];
  /** Its open orders at the end of the day: [side, good, price in hundredths, units, the surveyed body for a survey] */
  orders?: [Side, string, number, number, number?][];
}

/** A good's book at a place at the end of a day */
export interface BookDay {
  place: number;
  good: Good;
  bid?: number;
  ask?: number;
  /** Units at the best bid and ask */
  bidUnits?: number;
  askUnits?: number;
  offered: number;
  wanted: number;
}

export interface DaySnapshot {
  day: number;
  drones: DroneDay[];
  books: BookDay[];
  /** Ore left on each body: [body, ore, units] */
  reserves: [number, string, number][];
}

/** A good at a place over one day, for the market explorer */
export interface MarketDay {
  day: number;
  /** Units traded, and their average, low and high price (credits) */
  units: number; average?: number; low?: number; high?: number;
  /** The book at the end of the day (credits, units): absent for the day still running */
  bid?: number; ask?: number; offered?: number; wanted?: number;
}

/** One action a drone started */
export interface ActionNote { time: number; doing: string; why?: string }

/** What a drone was doing, in a few kinds: stuck is a failed action, or waiting with its hold (nearly) full */
// ---- Waits (latency) ----------------------------------------------------------
// A wait starts when something stops moving and ends when it moves again:
// - a drone: from when it goes idle or gets stuck to when it next works;
// - a bid or an offer: from when it's open in the book (it has units to trade
//   where its drone is) to its next trade. It ends early if the order is
//   cancelled, or lapses (its drone flies off, runs out of credits, or uses
//   the goods itself);
// - a body: from the start of the run to its first survey.
// - equipment: a fitted module, from when its drone stops using it to its next use;
// - resources: goods, from being mined or made to being used (made into
//   something, fuelled, fitted, launched), oldest first; a trade passes them
//   on without ending the wait. Scrapped ends it otherwise. Counted in units;
// - a deposit: from its body's first survey to its first mining.
export type WaitKind = 'drone' | 'bid' | 'offer' | 'body' | 'equipment' | 'resource' | 'deposit';
export interface Wait {
  kind: WaitKind;
  /** The drone (for an order, the drone that posted it), or the body */
  who: number;
  start: number;
  /** null: still waiting */
  end: number | null;
  /** How it ended: done (worked again, traded, surveyed), or cancelled or lapsed (an order only) */
  how: 'done' | 'cancelled' | 'lapsed' | null;
  good?: string;
  place?: number;
  /** How many units wait together (resources); 1 otherwise */
  units?: number;
}
/** Units of a good that drones running one function sold to drones running another */
export interface Flow { seller: string; buyer: string; units: number; average: number; trades: number; last: number }
/** Every kind of wait, in the order the overview lists them */
export const WAIT_KINDS: WaitKind[] = ['drone', 'equipment', 'resource', 'bid', 'offer', 'deposit', 'body'];
/** One kind of wait at a glance */
export interface WaitRow {
  kind: WaitKind;
  /** Waiting now (units for goods) and ended so far */
  open: number;
  ended: number;
  median: number | null;
  p90: number | null;
  /** How many were waiting at the end of each day */
  trend: number[];
  /** Amount × time lost, in minutes (unit-minutes for goods) */
  lost: number;
  /** What lost the most, as a question to ask */
  top: { query: WaitQuery; lost: number } | null;
  /** The longest still waiting */
  worst: WaitAnswer['longest'][0] | null;
  now: number;
}
export interface WaitQuery { kind: WaitKind; role?: string; fleet?: number; good?: string; place?: number; bodyKind?: string }
/** How long open waits had waited at the end of a day, for the waiting-by-age chart: up to so many minutes */
export const AGE_BANDS: [string, number][] = [['under 1 day', 1440], ['1–3 days', 4320], ['3–7 days', 10080], ['1–2 weeks', 20160], ['2+ weeks', Infinity]];
/** An order cancelled and posted again within this many minutes (a new price) keeps waiting */
export const REPRICE_MINUTES = 120;
/** The bands of the latency histogram: up to so many minutes */
export const WAIT_BANDS: [string, number][] = [['under 1 h', 60], ['1–6 h', 360], ['6–24 h', 1440], ['1–3 days', 4320],
  ['3–7 days', 10080], ['1–2 weeks', 20160], ['2+ weeks', Infinity]];
export interface WaitAnswer {
  query: WaitQuery;
  /** When it was worked out, in game minutes */
  now: number;
  done: number; cancelled: number; lapsed: number; open: number;
  /** Of the waits that ended done, in minutes */
  median: number | null; p90: number | null;
  /** By band: waits that ended done, ended otherwise, and still open (by how long so far) */
  bands: { done: number; ended: number; open: number }[];
  /** The longest waits, ended or not */
  longest: { who: number; role?: string; start: number; end: number | null; how: Wait['how']; good?: string; place?: number; units?: number }[];
  /** Each ended day: the waits still open at its end, by how long they had waited (AGE_BANDS) */
  byDay: { day: number; bands: number[] }[];
  /** By the day waits started: how long those that ended done took (median and 1 in 10, minutes), and how many */
  byStart: { day: number; n: number; median: number; p90: number }[];
  /** What the question builder can offer */
  goods: string[]; places: number[]; roles: string[]; bodyKinds: string[];
}

/** How long drones have been inactive, in days in a row: the bands of the inaction chart */
export const INACTION_BANDS: [number, number][] = [[1, 1], [2, 3], [4, 7], [8, 14], [15, Infinity]];
export interface InactionDay {
  day: number;
  /** Inactive drones, by band of days in a row */
  bands: number[];
  /** Inactive drones whose hulls are worn out */
  worn: number;
  /** The drones inactive longest */
  longest: { id: number; role: string; days: number }[];
}

export const ACTIVITIES = ['travel', 'mine', 'make', 'trade', 'survey', 'stuck', 'idle'] as const;
export type Activity = typeof ACTIVITIES[number];

/** The kind of thing an action is, from how the engine describes it */
export function activityOf(doing: string, why: string | null, holdFull: boolean): Activity {
  if (why !== null || doing === 'failed') return 'stuck';
  const verb = doing.split(' ')[0];
  if (verb === 'wait' || verb === 'dormant' || verb === 'arriving') return holdFull ? 'stuck' : 'idle';
  if (verb === 'travel' || verb === 'refuel') return 'travel';
  if (verb === 'mine') return 'mine';
  if (verb === 'survey') return 'survey';
  if (['make', 'launch', 'fit', 'remove', 'install', 'repair'].includes(verb)) return 'make';
  return 'trade';
}

/** A drone over one day, for the drone explorer */
export interface DroneHistoryDay {
  day: number;
  /** Minutes spent on each kind of activity that day */
  activity: Partial<Record<Activity, number>>;
  /** At the end of the day (absent for the day still running) */
  credits?: number; hull?: number; modules?: number | null; holdUsed?: number; hold?: number; fuel?: number;
  /** Units of each good in its hold at the end of the day */
  cargo?: [string, number][];
  /** Credits it got from selling and paid for buying that day */
  earned: number; spent: number;
}

export class History {
  private sim: Sim;
  readonly days: DaySnapshot[] = [];
  readonly trades: TradeNote[] = [];
  /** Each drone's actions as [time, doing, why, activity] with strings interned: why is -1 for none */
  private acts = new Map<number, number[]>();
  private strings: string[] = [];
  private index = new Map<string, number>();
  private logs = new Map<number, { time: number; text: string }[]>();
  /** Each place and good's trading by day: `place good` → day → units, value (hundredths), low, high */
  private daily = new Map<string, Map<number, { units: number; value: number; low: number; high: number }>>();

  constructor(sim: Sim) {
    this.sim = sim;
    sim.onAct = (d, action, doing, why) => { this.act(d, doing, why); this.equipment(d, action, why); };
    sim.onGoods = (how, d, good, n) => this.goods(how, d, good, n);
    for (const d of sim.drones) for (const [g, n] of d.cargo) if (n) this.goods('made', d, g, n);
    sim.market.onTrade = t => this.trade(t);
  }

  /** Waits of bids and offers, as orders open, trade and close */
  readonly orderWaits: Wait[] = [];
  private openOrders = new Map<number, Wait>();
  /** Order waits ended by a cancel, by drone, side, good and place: posting again soon after continues the wait (a new price) */
  private cancelled = new Map<string, Wait>();
  /** When each order's last wait ended */
  private orderEnded = new Map<number, number>();
  /** When each body was first surveyed */
  readonly surveyedAt = new Map<number, number>();

  /** Opens and closes order waits, and notes new surveys: run after each round */
  private watch(): void {
    const { sim } = this, m = sim.market, now = sim.time;
    for (const [id, w] of this.openOrders)
      if (!m.orders.has(id)) {
        w.end = now; w.how = 'cancelled'; this.openOrders.delete(id); this.orderEnded.set(id, now);
        this.cancelled.set(`${w.who}|${w.kind}|${w.good}|${w.place}`, w);
      }
    for (const o of m.orders.values()) {
      if (o.good === 'survey') continue;
      const owner = sim.drones[o.drone];
      const open = owner.place !== null && m.available(o) > 0;
      const w = this.openOrders.get(o.id);
      if (open && !w) {
        const kind = o.side === 'buy' ? 'bid' : 'offer', key = `${o.drone}|${kind}|${o.good}|${owner.place}`;
        const again = this.cancelled.get(key);
        this.cancelled.delete(key);
        if (again && now - again.end! <= REPRICE_MINUTES) { again.end = null; again.how = null; this.openOrders.set(o.id, again); continue; }
        const nw: Wait = { kind, who: o.drone, start: now, end: null, how: null, good: o.good, place: owner.place! };
        this.orderWaits.push(nw); this.openOrders.set(o.id, nw);
      } else if (!open && w) { w.end = now; w.how = 'lapsed'; this.openOrders.delete(o.id); this.orderEnded.set(o.id, now); }
      else if (open && w && w.place !== owner.place) {
        // It moved with its drone: a new wait where it is now
        w.end = now; w.how = 'lapsed';
        const nw: Wait = { ...w, start: now, end: null, how: null, place: owner.place! };
        this.orderWaits.push(nw); this.openOrders.set(o.id, nw);
      }
    }
    for (const b of sim.surveyed) if (!this.surveyedAt.has(b)) this.surveyedAt.set(b, now);
  }

  /** Drones' waits: each spell of idle or stuck actions, until the drone works again */
  private droneWaits(): Wait[] {
    const out: Wait[] = [];
    const idle = ACTIVITIES.indexOf('idle'), stuck = ACTIVITIES.indexOf('stuck');
    for (const [id, list] of this.acts) {
      let start: number | null = null;
      for (let i = 0; i < list.length; i += 4) {
        const quiet = list[i + 3] === idle || list[i + 3] === stuck;
        if (quiet && start === null) start = list[i];
        else if (!quiet && start !== null) { out.push({ kind: 'drone', who: id, start, end: list[i], how: 'done' }); start = null; }
      }
      if (start !== null) out.push({ kind: 'drone', who: id, start, end: null, how: null });
    }
    return out;
  }

  // Resources: each drone's goods in batches, oldest first, each batch a wait
  readonly resourceWaits: Wait[] = [];
  private lots = new Map<number, Map<string, Wait[]>>();
  private lotsOf(drone: number, good: string): Wait[] {
    let byGood = this.lots.get(drone);
    if (!byGood) this.lots.set(drone, byGood = new Map());
    let l = byGood.get(good);
    if (!l) byGood.set(good, l = []);
    return l;
  }
  /** Takes n units from the oldest of a drone's batches of a good: the batches (or parts) taken */
  private takeLots(drone: number, good: string, n: number): Wait[] {
    const l = this.lotsOf(drone, good), out: Wait[] = [];
    while (n > 0 && l.length) {
      const w = l[0], u = w.units!;
      if (u <= n) { out.push(l.shift()!); n -= u; continue; }
      // Part of a batch: the part taken becomes a wait of its own
      const part: Wait = { ...w, units: n };
      w.units = u - n;
      this.resourceWaits.push(part);
      out.push(part);
      n = 0;
    }
    return out;
  }
  private goods(how: 'made' | 'used' | 'scrapped', d: Drone, good: Good, n: number): void {
    const now = this.sim.time;
    if (how === 'made') {
      const w: Wait = { kind: 'resource', who: d.id, start: now, end: null, how: null, good, place: d.place ?? undefined, units: n };
      this.resourceWaits.push(w);
      this.lotsOf(d.id, good).push(w);
      return;
    }
    for (const w of this.takeLots(d.id, good, n)) { w.end = now; w.how = how === 'used' ? 'done' : 'lapsed'; }
  }
  /** A trade passes the seller's oldest batches to the buyer, still waiting */
  private passOn(t: TradeNote): void {
    if (t.good === 'survey') return;
    const moved = this.takeLots(t.seller, t.good, t.units);
    for (const w of moved) w.who = t.buyer;
    const l = this.lotsOf(t.buyer, t.good);
    l.push(...moved);
    l.sort((a, b) => a.start - b.start);
  }

  // Equipment: each drone's fitted module types, idle from when its drone last used one
  readonly equipmentWaits: Wait[] = [];
  private idleModules = new Map<string, Wait>();
  private equipment(d: Drone, action: Action, why: string | null): void {
    const now = this.sim.time;
    if (action.type === 'mine' && why === null && d.place !== null) {
      const key = `${d.place}|${action.ore}`;
      if (!this.firstMined.has(key)) this.firstMined.set(key, now);
    }
    const using = why !== null ? null : action.type === 'travel' ? 'engine' : action.type === 'mine' ? 'mining bot'
      : action.type === 'survey' ? 'scanner' : action.type === 'make' ? RECIPES[action.recipe]?.module ?? null : null;
    const fitted = new Set(d.modules.map(m => m.type).filter(t => t !== 'cargo pod'));
    for (const type of fitted) {
      const key = `${d.id}|${type}`, w = this.idleModules.get(key);
      if (type === using) { if (w) { w.end = now; w.how = 'done'; this.idleModules.delete(key); } }
      else if (!w) {
        const nw: Wait = { kind: 'equipment', who: d.id, start: now, end: null, how: null, good: type, place: d.place ?? undefined };
        this.equipmentWaits.push(nw); this.idleModules.set(key, nw);
      }
    }
    // Taken out (or replaced by nothing of its type) while idle
    for (const [key, w] of this.idleModules)
      if (w.who === d.id && !fitted.has(w.good as never)) { w.end = now; w.how = 'lapsed'; this.idleModules.delete(key); }
  }

  // Deposits: from their body's first survey to their first mining
  private firstMined = new Map<string, number>();
  private depositWaits(): Wait[] {
    const out: Wait[] = [];
    for (const b of this.sim.world.bodies) {
      const surveyed = b.id === this.sim.world.arrival ? 0 : this.surveyedAt.get(b.id);
      if (surveyed === undefined) continue;
      for (const dep of b.deposits) {
        const mined = this.firstMined.get(`${b.id}|${dep.ore}`);
        out.push({ kind: 'deposit', who: b.id, start: surveyed, end: mined ?? null, how: mined === undefined ? null : 'done', good: dep.ore, place: b.id });
      }
    }
    return out;
  }

  /** Every wait of a kind, so far */
  /** Where looking back up to a number of ended days stops: the end of the last of them, or now if that's every day */
  private cutAt(upTo: number): number {
    return upTo >= this.days.length ? Math.min(this.sim.time, this.sim.end) : upTo * 1440;
  }

  /** Waits of a kind as they stood when the first `upTo` days had ended: those begun by then, any that ended later still open */
  private waitsUntil(kind: WaitKind, upTo: number): Wait[] {
    const all = this.allWaits(kind);
    if (upTo >= this.days.length) return all;
    const t = upTo * 1440, out: Wait[] = [];
    for (const w of all) {
      if (w.start >= t) continue;
      out.push(w.end !== null && w.end > t ? { ...w, end: null, how: null } : w);
    }
    return out;
  }

  private allWaits(kind: WaitKind): Wait[] {
    const { sim } = this, home = sim.world.arrival;
    if (kind === 'drone') return this.droneWaits();
    if (kind === 'body') return sim.world.bodies.filter(b => b.id !== home).map(b => {
      const at = this.surveyedAt.get(b.id);
      return { kind: 'body' as const, who: b.id, start: 0, end: at ?? null, how: at === undefined ? null : 'done' as const };
    });
    if (kind === 'resource') return this.resourceWaits;
    if (kind === 'equipment') return this.equipmentWaits;
    if (kind === 'deposit') return this.depositWaits();
    return this.orderWaits.filter(w => w.kind === kind);
  }

  /**
   * Every kind of wait at a glance: how many wait now, how long they take,
   * how many waited at each day's end, and the time lost (amount × time),
   * with what lost the most. Recomputed when a day ends.
   */
  overview(upTo = this.days.length): WaitRow[] {
    const key = `${this.days.length}|${this.sim.over}|${upTo}`;
    if (this.overviewCache?.key === key) return this.overviewCache.rows;
    const { sim } = this, now = this.cutAt(upTo);
    const rows = WAIT_KINDS.map(kind => {
      const a = this.waits({ kind }, upTo);
      const all = this.waitsUntil(kind, upTo);
      // Time lost, by what it was lost on: goods by good and place, drones by role, bodies by kind
      const groups = new Map<string, { query: WaitQuery; lost: number }>();
      let lost = 0;
      for (const w of all) {
        const l = ((w.end ?? now) - w.start) * (w.units ?? 1);
        lost += l;
        const query: WaitQuery = kind === 'drone' ? { kind, role: roleOf(sim.drones[w.who].identity) }
          : kind === 'body' ? { kind, bodyKind: sim.world.bodies[w.who].kind }
          : kind === 'equipment' || kind === 'deposit' ? { kind, good: w.good }
          : { kind, good: w.good, place: w.place };
        const k = JSON.stringify(query), g = groups.get(k);
        if (g) g.lost += l; else groups.set(k, { query, lost: l });
      }
      const top = [...groups.values()].sort((x, y) => y.lost - x.lost)[0] ?? null;
      return { kind, open: a.open, ended: a.done + a.cancelled + a.lapsed, median: a.median, p90: a.p90,
        trend: a.byDay.map(d => d.bands.reduce((t, n) => t + n, 0)), lost, top,
        worst: a.longest.find(l => l.end === null) ?? null, now: a.now };
    });
    this.overviewCache = { key, rows };
    return rows;
  }
  private overviewCache: { key: string; rows: WaitRow[] } | null = null;

  /**
   * Answers a latency question: how long waits of one kind lasted, for some
   * drones, goods, places or kinds of body.
   */
  waits(q: WaitQuery, upTo = this.days.length): WaitAnswer {
    const key = `${this.days.length}|${this.sim.over}|${upTo}|${JSON.stringify(q)}`;
    if (this.waitCache?.key === key) return this.waitCache.answer;
    const { sim } = this, now = this.cutAt(upTo), home = sim.world.arrival;
    const all = this.waitsUntil(q.kind, upTo);
    const roleOfDrone = (id: number) => roleOf(sim.drones[id].identity);
    const list = all.filter(w => {
      if (w.kind === 'body') return q.bodyKind === undefined || sim.world.bodies[w.who].kind === q.bodyKind;
      if (w.kind === 'deposit') return (q.bodyKind === undefined || sim.world.bodies[w.who].kind === q.bodyKind)
        && (q.good === undefined || w.good === q.good);
      const d = sim.drones[w.who];
      if (q.role !== undefined && roleOfDrone(w.who) !== q.role) return false;
      if (q.fleet !== undefined && d.fleet !== q.fleet) return false;
      if (q.good !== undefined && w.good !== q.good) return false;
      if (q.place !== undefined && w.place !== q.place) return false;
      return true;
    });
    const length = (w: Wait) => (w.end ?? now) - w.start;
    const band = (m: number) => WAIT_BANDS.findIndex(([, hi]) => m < hi);
    const bands = WAIT_BANDS.map(() => ({ done: 0, ended: 0, open: 0 }));
    // Resources count in units, everything else one at a time
    const n = (w: Wait) => w.units ?? 1;
    const done: [number, number][] = [];
    let cancelled = 0, lapsed = 0, open = 0, doneN = 0;
    for (const w of list) {
      const b = bands[band(length(w))], u = n(w);
      if (w.how === 'done') { b.done += u; done.push([length(w), u]); doneN += u; }
      else if (w.how === null) { b.open += u; open += u; }
      else { b.ended += u; if (w.how === 'cancelled') cancelled += u; else lapsed += u; }
    }
    const at = quantiles(done);
    const onBody = (w: Wait) => w.kind === 'body' || w.kind === 'deposit';
    const longest = [...list].sort((a, b) => length(b) - length(a) || a.start - b.start).slice(0, 8).map(w => ({
      who: w.who, start: w.start, end: w.end, how: w.how, ...(onBody(w) ? {} : { role: roleOfDrone(w.who) }),
      ...(w.good !== undefined ? { good: w.good } : {}), ...(w.place !== undefined ? { place: w.place } : {}),
      ...(w.units !== undefined ? { units: w.units } : {}) }));
    // Over the run: open at each day's end, by age; and how long waits took by the day they started
    const ended = Math.min(upTo, this.days.length);
    const byDay = Array.from({ length: ended }, (_, day) => ({ day, bands: AGE_BANDS.map(() => 0) }));
    const started = new Map<number, [number, number][]>();
    for (const w of list) {
      // Open at a day's end if it started by then: one starting just as a day ends counts for that day
      const first = Math.floor(w.start / 1440), from = Math.max(0, Math.ceil(w.start / 1440) - 1), last = w.end === null ? ended - 1 : Math.ceil(w.end / 1440) - 1;
      for (let day = from; day <= Math.min(last, ended - 1); day++) {
        const t = (day + 1) * 1440;
        if (w.end !== null && w.end <= t) continue;          // ended before the day did
        byDay[day].bands[AGE_BANDS.findIndex(([, hi]) => t - w.start < hi)] += n(w);
      }
      if (w.how === 'done') { const l = started.get(first), e: [number, number] = [length(w), n(w)]; if (l) l.push(e); else started.set(first, [e]); }
    }
    const byStart = [...started].sort((a, b) => a[0] - b[0]).map(([day, l]) => {
      const q = quantiles(l);
      return { day, n: l.reduce((t, [, u]) => t + u, 0), median: q(0.5)!, p90: q(0.9)! };
    });
    const from = (q.kind === 'resource' ? this.resourceWaits : q.kind === 'equipment' ? this.equipmentWaits
      : q.kind === 'deposit' ? all : this.orderWaits).filter(w => w.start < now);
    const answer: WaitAnswer = {
      query: q, now, done: doneN, cancelled, lapsed, open, median: at(0.5), p90: at(0.9), bands, longest, byDay, byStart,
      goods: [...new Set(from.filter(w => w.good !== undefined).map(w => w.good!))].sort(),
      places: [...new Set(from.filter(w => w.place !== undefined).map(w => w.place!))].sort((a, b) => a - b),
      roles: [...new Set(sim.drones.map(d => roleOf(d.identity)))].sort(),
      bodyKinds: [...new Set(sim.world.bodies.filter(b => b.id !== home).map(b => b.kind))].sort(),
    };
    this.waitCache = { key, answer };
    return answer;
  }
  private waitCache: { key: string; answer: WaitAnswer } | null = null;

  private intern(s: string): number {
    let i = this.index.get(s);
    if (i === undefined) { i = this.strings.length; this.strings.push(s); this.index.set(s, i); }
    return i;
  }

  /** What a drone was doing at a time (its latest action begun by then), or null before its first */
  activityAt(id: number, time = Infinity): Activity | null {
    const list = this.acts.get(id);
    if (!list) return null;
    for (let i = list.length - 4; i >= 0; i -= 4) if (list[i] <= time) return ACTIVITIES[list[i + 3]];
    return null;
  }

  private act(d: Drone, doing: string, why: string | null): void {
    let list = this.acts.get(d.id);
    if (!list) this.acts.set(d.id, list = []);
    // Its last action ends now: count it in the colony's activity
    if (list.length) this.spend(d, list[list.length - 4], this.sim.time, list[list.length - 1], this.closed);
    const full = d.hold > 0 && d.holdFree < Math.max(5, d.hold * 0.1);
    list.push(this.sim.time, this.intern(doing), why === null ? -1 : this.intern(why), ACTIVITIES.indexOf(activityOf(doing, why, full)));
  }

  private trade(t: TradeNote): void {
    this.trades.push(t);
    this.passOn(t);
    // The order it filled has waited until now
    if (t.order !== undefined && t.how === 'market') {
      const w = this.openOrders.get(t.order);
      if (w) { w.end = t.time; w.how = 'done'; this.openOrders.delete(t.order); }
      else {
        // Posted and filled between two looks: it waited from when it was posted (or its last wait ended)
        const o = this.sim.market.orders.get(t.order);
        if (o) this.orderWaits.push({ kind: o.side === 'buy' ? 'bid' : 'offer', who: o.drone, good: t.good, place: t.place,
          start: Math.max(o.posted, this.orderEnded.get(t.order) ?? 0), end: t.time, how: 'done' });
      }
      this.orderEnded.set(t.order, t.time);
    }
    if (t.how === 'survey') return;
    const key = `${t.place} ${t.good}`;
    let days = this.daily.get(key);
    if (!days) this.daily.set(key, days = new Map());
    const day = Math.floor(t.time / 1440);
    const d = days.get(day);
    if (!d) days.set(day, { units: t.units, value: t.units * t.cents, low: t.cents, high: t.cents });
    else { d.units += t.units; d.value += t.units * t.cents; d.low = Math.min(d.low, t.cents); d.high = Math.max(d.high, t.cents); }
  }

  /** A good's market at a place, day by day from the start to now */
  /**
   * Who traded a good at a place over the run, by the functions the sellers
   * and buyers run (their identity up to ':'): units, average price and the
   * last day, most units first. Drones never learn this; players can.
   */
  flows(place: number, good: string, until = Infinity): Flow[] {
    const key = `${place} ${good} ${this.trades.length} ${until}`;
    if (this.flowCache?.key === key) return this.flowCache.flows;
    const by = new Map<string, Flow>();
    for (const t of this.trades) {
      if (t.time >= until) break;
      if (t.place !== place || t.good !== good) continue;
      const seller = roleOf(this.sim.drones[t.seller].identity), buyer = roleOf(this.sim.drones[t.buyer].identity);
      const k = `${seller} ${buyer}`;
      let f = by.get(k);
      if (!f) by.set(k, f = { seller, buyer, units: 0, average: 0, trades: 0, last: 0 });
      f.average = (f.average * f.units + t.cents / 100 * t.units) / (f.units + t.units);
      f.units += t.units; f.trades++; f.last = Math.floor(t.time / 1440);
    }
    const flows = [...by.values()].sort((a, b) => b.units - a.units);
    this.flowCache = { key, flows };
    return flows;
  }
  private flowCache: { key: string; flows: Flow[] } | null = null;

  market(place: number, good: string): MarketDay[] {
    const days = this.daily.get(`${place} ${good}`);
    const today = Math.min(Math.floor(this.sim.time / 1440), Math.ceil(this.sim.end / 1440) - 1);
    const out: MarketDay[] = [];
    for (let day = 0; day <= Math.max(today, this.days.length - 1); day++) {
      const d = days?.get(day);
      const row: MarketDay = d ? { day, units: d.units, average: d.value / d.units / 100, low: d.low / 100, high: d.high / 100 } : { day, units: 0 };
      const snap = this.days[day];
      if (snap) {
        const b = snap.books.find(x => x.place === place && x.good === good);
        row.offered = b?.offered ?? 0; row.wanted = b?.wanted ?? 0;
        if (b?.bid !== undefined) row.bid = b.bid / 100;
        if (b?.ask !== undefined) row.ask = b.ask / 100;
      }
      out.push(row);
    }
    return out;
  }

  /** Places and goods that ever had trading or an order on the book, for choosing what to explore */
  markets(): { place: number; good: string }[] {
    const seen = new Set<string>(this.daily.keys());
    for (const d of this.days) for (const b of d.books) seen.add(`${b.place} ${b.good}`);
    return [...seen].map(k => { const [p, g] = k.split(' '); return { place: +p, good: g }; });
  }

  log(drone: number, time: number, text: string): void {
    let list = this.logs.get(drone);
    if (!list) this.logs.set(drone, list = []);
    if (list.length < LOGS_PER_DRONE) list.push({ time, text });
    else if (list.length === LOGS_PER_DRONE) list.push({ time, text: `(more lines than the ${LOGS_PER_DRONE} kept)` });
  }

  /** Takes a snapshot for each day that has ended: call after each round */
  update(): void {
    const { sim } = this;
    this.watch();
    const today = sim.over ? Math.ceil(sim.end / 1440) : Math.min(Math.floor(sim.time / 1440), Math.ceil(sim.end / 1440));
    while (this.days.length < today) {
      const day = this.days.length;
      this.days.push(this.snapshot(day));
    }
  }

  private snapshot(day: number): DaySnapshot {
    const { sim } = this;
    const drones: DroneDay[] = sim.drones.map(d => ({
      id: d.id, place: d.place, dest: d.place === null ? d.destination : null, doing: d.doing,
      hull: d.hull, cents: d.cents + (sim.launching.get(d.id) ?? 0), fuel: d.fuel, hold: d.hold, holdUsed: d.holdUsed,
      cargo: [...d.cargo].filter(([, n]) => n > 0),
      modules: d.modules.map(m => [goodOf(m.type, m.mk), m.condition] as [string, number]),
      ...this.ordersAtEnd(d),
    }));
    const books: BookDay[] = [];
    const places = new Set<number>();
    for (const d of sim.drones) if (d.place !== null) places.add(d.place);
    for (const place of [...places].sort((a, b) => a - b))
      for (const [good, q] of Object.entries(sim.market.depthAt(place)))
        books.push({ place, good: good as Good, ...q! });
    const reserves: [number, string, number][] = [];
    for (const b of sim.world.bodies)
      for (const x of b.deposits)
        reserves.push([b.id, x.ore, Math.round(Math.min(x.max, x.reserve + x.refillPerDay * Math.max(0, sim.time - x.updated) / 1440))]);
    return { day, drones, books, reserves };
  }

  /** A working drone's open orders, for its day's snapshot */
  private ordersAtEnd(d: Drone): { orders?: DroneDay['orders'] } {
    if (d.hull <= 0) return {};
    const out: NonNullable<DroneDay['orders']> = [];
    for (const o of this.sim.market.ordersOf(d.id)) {
      const units = this.sim.market.available(o);
      if (units > 0) out.push(o.good === 'survey' ? [o.side, o.good, o.cents, units, o.place!] : [o.side, o.good, o.cents, units]);
    }
    return out.length ? { orders: out } : {};
  }

  /**
   * The history as it stood when the first `upTo` days had ended, for reading
   * (what went wrong works on it): its days stop there
   */
  asOf(upTo: number): History {
    if (upTo >= this.days.length) return this;
    return Object.create(this, { days: { value: this.days.slice(0, upTo) } }) as History;
  }

  /** Trades on a day (0-based); the day still running if it hasn't ended */
  tradesOn(day: number): TradeNote[] {
    return this.trades.slice(this.firstAt(day * 1440), this.firstAt((day + 1) * 1440));
  }

  /** The first trade at or after a time (trades are kept in time order) */
  private firstAt(time: number): number {
    let lo = 0, hi = this.trades.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (this.trades[mid].time < time) lo = mid + 1; else hi = mid; }
    return lo;
  }

  /** A drone's actions between two times */
  actions(drone: number, from = 0, to = Infinity): ActionNote[] {
    const list = this.acts.get(drone) ?? [];
    const out: ActionNote[] = [];
    for (let i = 0; i < list.length; i += 4) {
      const time = list[i];
      if (time < from) continue;
      if (time >= to) break;
      out.push(list[i + 2] < 0 ? { time, doing: this.strings[list[i + 1]] } : { time, doing: this.strings[list[i + 1]], why: this.strings[list[i + 2]] });
    }
    return out;
  }

  /** A drone day by day from its first action to now: how it spent its time, and its state at the end of each day */
  drone(id: number): DroneHistoryDay[] {
    const { sim } = this;
    const today = Math.min(Math.floor(sim.time / 1440), Math.ceil(sim.end / 1440) - 1);
    const out: DroneHistoryDay[] = [];
    for (let day = 0; day <= Math.max(today, this.days.length - 1); day++) out.push({ day, activity: {}, earned: 0, spent: 0 });
    // Each action lasts until the drone's next one (the last until now)
    const list = this.acts.get(id) ?? [];
    const now = Math.min(sim.time, sim.end);
    for (let i = 0; i < list.length; i += 4) {
      const from = list[i], to = i + 4 < list.length ? list[i + 4] : now;
      const kind = ACTIVITIES[list[i + 3]];
      for (let t = from; t < to;) {
        const day = Math.floor(t / 1440), next = Math.min(to, (day + 1) * 1440);
        const row = out[day];
        if (row) row.activity[kind] = (row.activity[kind] ?? 0) + next - t;
        t = next;
      }
    }
    for (const t of this.trades) {
      if (t.buyer !== id && t.seller !== id) continue;
      const row = out[Math.floor(t.time / 1440)];
      if (!row) continue;
      const c = t.units * t.cents / 100;
      if (t.seller === id) row.earned += c; else row.spent += c;
    }
    for (const row of out) {
      const x = this.days[row.day]?.drones[id];
      if (!x) continue;
      const worn = x.modules.filter(([t]) => !t.startsWith('cargo pod'));
      Object.assign(row, { credits: x.cents / 100, hull: x.hull, holdUsed: x.holdUsed, hold: x.hold, fuel: x.fuel, cargo: x.cargo,
        modules: worn.length ? worn.reduce((a, [, c]) => a + c, 0) / worn.length : null });
    }
    // Days before it was launched are left out
    const born = list.length ? Math.floor(list[0] / 1440) : out.length;
    return out.slice(born);
  }

  /** The colony's activity by day, for actions that have ended: `fleet|role` → day → minutes by activity */
  private closed = new Map<string, Float64Array[]>();

  private spend(d: Drone, from: number, to: number, kind: number, into: Map<string, Float64Array[]>): void {
    const key = `${d.fleet}|${roleOf(d.identity)}`;
    let days = into.get(key);
    if (!days) into.set(key, days = []);
    for (let t = from; t < to;) {
      const day = Math.floor(t / 1440), next = Math.min(to, (day + 1) * 1440);
      (days[day] ??= new Float64Array(ACTIVITIES.length))[kind] += next - t;
      t = next;
    }
  }

  /** What the colony's drones did each day, as the average number of drones at each activity; for one fleet or role, or all */
  activity(filter: { fleet?: number; role?: string } = {}): { day: number; drones: Partial<Record<Activity, number>> }[] {
    const { sim } = this;
    const now = Math.min(sim.time, sim.end);
    // Actions still going count up to now
    const open = new Map<string, Float64Array[]>();
    for (const [id, list] of this.acts) if (list.length) this.spend(sim.drones[id], list[list.length - 4], now, list[list.length - 1], open);
    const today = Math.min(Math.floor(sim.time / 1440), Math.ceil(sim.end / 1440) - 1);
    const sum: Float64Array[] = [];
    for (const source of [this.closed, open])
      for (const [key, days] of source) {
        const [fleet, role] = key.split('|');
        if (filter.fleet !== undefined && +fleet !== filter.fleet) continue;
        if (filter.role !== undefined && role !== filter.role) continue;
        days.forEach((m, day) => { const s = sum[day] ??= new Float64Array(ACTIVITIES.length); for (let k = 0; k < m.length; k++) s[k] += m[k]; });
      }
    const out = [];
    for (let day = 0; day <= today; day++) {
      const drones: Partial<Record<Activity, number>> = {};
      ACTIVITIES.forEach((k, i) => { const m = sum[day]?.[i] ?? 0; if (m > 0) drones[k] = m / 1440; });
      out.push({ day, drones });
    }
    return out;
  }

  /**
   * Drones inactive all day: idle or stuck for at least 90% of the time they
   * existed that day. Each ended day counts them by how many days in a row they
   * have been inactive, and names the longest. Drones with worn-out hulls are
   * counted apart, since they can do little else.
   */
  inaction(filter: { fleet?: number; role?: string } = {}): InactionDay[] {
    const key = `${this.days.length}|${filter.fleet ?? ''}|${filter.role ?? ''}`;
    if (this.inactionCache?.key === key) return this.inactionCache.days;
    const days = this.days.length;                  // only days that have ended
    const idle = ACTIVITIES.indexOf('idle'), stuck = ACTIVITIES.indexOf('stuck');
    const out: InactionDay[] = [];
    for (let day = 0; day < days; day++) out.push({ day, bands: INACTION_BANDS.map(() => 0), worn: 0, longest: [] });
    for (const [id, list] of this.acts) {
      const d = this.sim.drones[id];
      if (!list.length || !d) continue;
      if (filter.fleet !== undefined && d.fleet !== filter.fleet) continue;
      const role = roleOf(d.identity);
      if (filter.role !== undefined && role !== filter.role) continue;
      // Minutes alive and minutes inactive, day by day
      const alive = new Float64Array(days), still = new Float64Array(days);
      for (let i = 0; i < list.length; i += 4) {
        const from = list[i], to = i + 4 < list.length ? list[i + 4] : days * 1440;
        const kind = list[i + 3], quiet = kind === idle || kind === stuck;
        for (let t = from; t < to && t < days * 1440;) {
          const day = Math.floor(t / 1440), next = Math.min(to, (day + 1) * 1440);
          alive[day] += next - t;
          if (quiet) still[day] += next - t;
          t = next;
        }
      }
      let run = 0;
      for (let day = 0; day < days; day++) {
        if (alive[day] < 360) { run = 0; continue; }                 // launched late in the day
        if (still[day] < 0.9 * alive[day]) { run = 0; continue; }
        run++;
        const row = out[day];
        if ((this.days[day].drones[id]?.hull ?? 1) <= 0) { row.worn++; continue; }
        row.bands[INACTION_BANDS.findIndex(([lo, hi]) => run >= lo && run <= hi)]++;
        row.longest.push({ id, role, days: run });
      }
    }
    for (const row of out) row.longest = row.longest.sort((a, b) => b.days - a.days || a.id - b.id).slice(0, 3);
    this.inactionCache = { key, days: out };
    return out;
  }
  private inactionCache: { key: string; days: InactionDay[] } | null = null;

  /** Minutes a drone spent at each activity between two times (its actions alone, without its trades) */
  timeIn(id: number, from: number, to: number): Partial<Record<Activity, number>> {
    const list = this.acts.get(id) ?? [];
    const now = Math.min(this.sim.time, this.sim.end);
    const out: Partial<Record<Activity, number>> = {};
    for (let i = 0; i < list.length; i += 4) {
      const a = Math.max(from, list[i]), b = Math.min(to, i + 4 < list.length ? list[i + 4] : now);
      if (b > a) { const k = ACTIVITIES[list[i + 3]]; out[k] = (out[k] ?? 0) + b - a; }
    }
    return out;
  }

  logsOf(drone: number, from = 0, to = Infinity): { time: number; text: string }[] {
    return (this.logs.get(drone) ?? []).filter(l => l.time >= from && l.time < to);
  }

  /** Rough size of what's kept, in bytes, to watch how it grows */
  size(): number {
    let n = 0;
    for (const d of this.days) n += d.drones.length * (120 + 24) + d.books.length * 60 + d.reserves.length * 40
      + d.drones.reduce((s, x) => s + (x.cargo.length + x.modules.length) * 40, 0);
    n += this.trades.length * 90;
    for (const l of this.acts.values()) n += l.length * 8;
    for (const l of this.logs.values()) for (const x of l) n += 40 + x.text.length * 2;
    return n;
  }
}

/** Quantiles of (length, weight) pairs: the length below which a share f of the weight lies */
function quantiles(pairs: [number, number][]): (f: number) => number | null {
  const sorted = [...pairs].sort((a, b) => a[0] - b[0]);
  const total = sorted.reduce((t, [, u]) => t + u, 0);
  return f => {
    if (!total) return null;
    let seen = 0;
    for (const [l, u] of sorted) { seen += u; if (seen > f * total) return l; }
    return sorted[sorted.length - 1][0];
  };
}
