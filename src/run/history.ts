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

/** One action a drone started */
export interface ActionNote { time: number; doing: string; why?: string }

export class History {
  private sim: Sim;
  readonly days: DaySnapshot[] = [];
  readonly trades: TradeNote[] = [];
  /** Each drone's actions as [time, doing, why] with strings interned: why is -1 for none */
  private acts = new Map<number, number[]>();
  private strings: string[] = [];
  private index = new Map<string, number>();
  private logs = new Map<number, { time: number; text: string }[]>();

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
    list.push(this.sim.time, this.intern(doing), why === null ? -1 : this.intern(why));
  }

  private trade(t: TradeNote): void { this.trades.push(t); }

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
    for (let i = 0; i < list.length; i += 3) {
      const time = list[i];
      if (time < from) continue;
      if (time >= to) break;
      out.push(list[i + 2] < 0 ? { time, doing: this.strings[list[i + 1]] } : { time, doing: this.strings[list[i + 1]], why: this.strings[list[i + 2]] });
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
