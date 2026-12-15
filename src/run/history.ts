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
import type { TradeNote } from '../engine/market.ts';
import type { Sim } from '../engine/sim.ts';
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
}

/** A good's book at a place at the end of a day */
export interface BookDay {
  place: number;
  good: Good;
  bid?: number;
  ask?: number;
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
    sim.onAct = (d, _action, doing, why) => this.act(d, doing, why);
    sim.market.onTrade = t => this.trade(t);
  }

  private intern(s: string): number {
    let i = this.index.get(s);
    if (i === undefined) { i = this.strings.length; this.strings.push(s); this.index.set(s, i); }
    return i;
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
      modules: d.modules.map(m => [m.mk >= 2 ? `${m.type} II` : m.type, m.condition] as [string, number]),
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
      Object.assign(row, { credits: x.cents / 100, hull: x.hull, holdUsed: x.holdUsed, hold: x.hold, fuel: x.fuel,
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
