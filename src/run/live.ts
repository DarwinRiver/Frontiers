// The run screen's view of a running game, built in the simulation worker (#7)
import { goodOf } from '../engine/data.ts';
import type { Drone } from '../engine/drone.ts';
import type { GameEvent, Sim } from '../engine/sim.ts';
import { findings, type Finding } from './findings.ts';
import type { DroneDay, History, WaitAnswer, WaitQuery } from './history.ts';
import type { DroneDetail, DroneRow, Flight, MarketRow, Tick, WorldView } from './protocol.ts';
import type { Scorer } from './score.ts';
import { roleOf, type RunStats } from './stats.ts';

const MAX_FLIGHTS = 300, MAX_ROWS = 300, MAX_EVENTS = 200, LOGS_KEPT = 40;

export function worldView(sim: Sim, fleets: string[] = ['Fleet']): WorldView {
  const { world } = sim;
  return {
    star: world.star, arrival: world.arrival, end: sim.end, fleets,
    bodies: world.bodies.map(b => ({ id: b.id, name: b.name, kind: b.kind, x: b.x, y: b.y, parent: b.parent,
      ores: b.deposits.map(d => d.ore) })),
  };
}

/** Builds ticks: what changed since the last one */
export class LiveView {
  private sim: Sim;
  private stats: RunStats;
  private sentRows = 0;
  private sentEvents = 0;
  inspecting: number | null = null;
  filter = '';
  /** Only this company's drones in the table (#62); null: every company */
  fleet: number | null = null;
  /** Each company's name, for findings */
  names: string[] = [];
  /** The past day being looked at, or null for now */
  viewing: number | null = null;
  /** The market being explored */
  exploring: { place: number; good: string } | null = null;
  /** Findings, worked out again only when a day ends */
  private found: { days: number; list: Finding[] } = { days: -1, list: [] };
  /** Which drones the activity chart covers */
  activityOf: { fleet?: number; role?: string } = {};
  /** The latency question being asked */
  waitQuery: WaitQuery = { kind: 'drone' };

  private scorer: Scorer;
  private history: History;

  constructor(sim: Sim, stats: RunStats, scorer: Scorer, history: History) {
    this.sim = sim; this.stats = stats; this.scorer = scorer; this.history = history;
  }

  /** The last answer to the latency question, kept while look-back is closed */
  private lastWaits: WaitAnswer | null = null;

  /**
   * What the page shows now. Looking back (past days, the explorers, what went
   * wrong, wait times) is only worked out with `review`: while the game is
   * paused or over
   */
  tick(paused: boolean, review = true): Tick {
    const { sim, stats, history } = this;
    if (!review || (this.viewing !== null && this.viewing >= history.days.length)) this.viewing = null;
    if (review || !this.lastWaits) this.lastWaits = history.waits(this.waitQuery);
    const base = { type: 'tick' as const, time: sim.time, rows: [] as Tick['rows'], current: stats.current(), roles: [...stats.roles],
      surveyed: [...sim.surveyed], events: [] as GameEvent[], score: this.scorer.card(), paused, review, daysEnded: history.days.length,
      explorer: review && this.exploring ? { ...this.exploring, days: history.market(this.exploring.place, this.exploring.good),
        flows: history.flows(this.exploring.place, this.exploring.good) } : null,
      markets: history.markets(), activity: review ? history.activity(this.activityOf) : [], inaction: review ? history.inaction(this.activityOf) : [],
      waitOverview: review ? history.overview() : [], waits: this.lastWaits, findings: review ? this.findings() : [],
      droneHistory: review && this.inspecting !== null && sim.drones[this.inspecting] ? { id: this.inspecting, days: history.drone(this.inspecting) } : null,
      stock: this.stock(), made: { ...sim.stats.made }, mined: { ...sim.stats.mined } };
    base.rows = stats.rows.slice(this.sentRows);
    this.sentRows = stats.rows.length;
    // Only the latest events, if very many came at once
    base.events = sim.events.slice(Math.max(this.sentEvents, sim.events.length - MAX_EVENTS));
    this.sentEvents = sim.events.length;
    return this.viewing === null ? { ...base, ...this.now() } : { ...base, ...this.past(this.viewing) };
  }

  /** How many of each good exist now: in working drones' holds, and fitted as modules */
  private stock(): Record<string, number> {
    const n: Record<string, number> = {};
    for (const d of this.sim.drones) {
      if (d.hull <= 0) continue;
      for (const [g, u] of d.cargo) n[g] = (n[g] ?? 0) + u;
      for (const m of d.modules) { const g = goodOf(m.type, m.mk); n[g] = (n[g] ?? 0) + 1; }
    }
    return n;
  }

  private findings(): Finding[] {
    if (this.found.days !== this.history.days.length) this.found = { days: this.history.days.length, list: findings(this.sim, this.history, this.stats.rows, this.names) };
    return this.found.list;
  }

  /** The colony as it is now */
  private now() {
    const { sim } = this;
    const here = new Map<number, number>(), stations = new Map<number, number>();
    const flights: Flight[] = [];
    let flying = 0;
    for (const d of sim.drones) {
      if (d.station) stations.set(d.place!, (stations.get(d.place!) ?? 0) + 1);
      else if (d.place !== null) here.set(d.place, (here.get(d.place) ?? 0) + 1);
      else if (d.destination !== null && d.from !== null) {
        flying++;
        if (flights.length < MAX_FLIGHTS) flights.push({ drone: d.id, role: roleOf(d.identity), fleet: d.fleet, from: d.from, to: d.destination,
          progress: Math.min(1, Math.max(0, (sim.time - d.departed) / Math.max(1, d.arrives - d.departed))) });
      }
    }
    const f = this.filter.trim().toLowerCase();
    const { bodies } = sim.world;
    const placeOf = (d: Drone) => (bodies[d.place ?? d.destination ?? -1]?.name ?? '').toLowerCase();
    const matching = sim.drones.filter(d => (this.fleet === null || d.fleet === this.fleet) &&
      (!f || String(d.id) === f || d.identity.toLowerCase().includes(f) || d.doing.includes(f) || placeOf(d) === f));
    const m = sim.market.stats;
    const today = Math.min(Math.floor(sim.time / 1440), Math.ceil(sim.end / 1440) - 1);
    return {
      here: [...here], stations: [...stations], flights, flying,
      totals: {
        drones: sim.drones.filter(d => d.hull > 0).length, launched: sim.stats.launched, trades: m.trades,
        volume: m.volume / 100, storms: sim.stats.storms, surveys: sim.stats.surveys, money: sim.moneySupply / 100,
      },
      table: matching.slice(0, MAX_ROWS).map(d => this.row(d)), tableTotal: matching.length,
      inspect: this.inspecting === null || !sim.drones[this.inspecting] ? null : this.detail(sim.drones[this.inspecting]),
      viewing: null,
      market: this.market(today, null),
    };
  }

  /** The colony at the end of a past day, from the history */
  private past(day: number) {
    const { sim, history, stats } = this;
    const snap = history.days[day];
    const { bodies } = sim.world;
    const here = new Map<number, number>(), stations = new Map<number, number>();
    let flying = 0;
    for (const x of snap.drones) {
      const d = sim.drones[x.id];
      if (d.station) stations.set(x.place!, (stations.get(x.place!) ?? 0) + 1);
      else if (x.place !== null) here.set(x.place, (here.get(x.place) ?? 0) + 1);
      else flying++;
    }
    const f = this.filter.trim().toLowerCase();
    const placeOf = (x: DroneDay) => (bodies[x.place ?? x.dest ?? -1]?.name ?? '').toLowerCase();
    const matching = snap.drones.filter(x => (this.fleet === null || sim.drones[x.id].fleet === this.fleet) &&
      (!f || String(x.id) === f || sim.drones[x.id].identity.toLowerCase().includes(f) || x.doing.includes(f) || placeOf(x) === f));
    const row = stats.rows[day];
    const end = (day + 1) * 1440;
    const before = history.trades.filter(t => t.time < end);
    const picked = this.inspecting === null ? undefined : snap.drones.find(x => x.id === this.inspecting);
    return {
      here: [...here], stations: [...stations], flights: [] as Flight[], flying,
      totals: {
        drones: row?.drones ?? snap.drones.filter(x => x.hull > 0).length,
        launched: snap.drones.length - (sim.drones.length - sim.stats.launched),
        trades: before.length, volume: before.reduce((v, t) => v + t.units * t.cents, 0) / 100,
        storms: sim.events.filter(e => e.kind === 'storm' && e.time < end).length,
        surveys: sim.events.filter(e => e.kind === 'surveyed' && e.time < end).length,
        money: sim.moneySupply / 100,
      },
      table: matching.slice(0, MAX_ROWS).map(x => this.pastRow(x)), tableTotal: matching.length,
      inspect: picked ? this.pastDetail(picked, day) : null,
      viewing: day,
      market: this.market(day, snap),
    };
  }

  private pastRow(x: DroneDay): DroneRow {
    const d = this.sim.drones[x.id];
    const { bodies } = this.sim.world;
    const worn = x.modules.filter(([t]) => !t.startsWith('cargo pod'));
    return {
      id: x.id, identity: d.identity, role: roleOf(d.identity), fleet: d.fleet,
      where: x.place !== null ? bodies[x.place].name : `→ ${bodies[x.dest ?? 0]?.name ?? '?'}`,
      doing: x.doing, hull: x.hull, credits: x.cents / 100,
      modules: worn.length ? worn.reduce((s, [, c]) => s + c, 0) / worn.length : null,
    };
  }

  private pastDetail(x: DroneDay, day: number): DroneDetail {
    const { sim } = this;
    const d = sim.drones[x.id];
    const from = day * 1440, to = from + 1440;
    return {
      ...this.pastRow(x), fuel: x.fuel, hold: x.hold, holdUsed: x.holdUsed,
      modulesList: x.modules.map(([type, condition]) => ({ type, condition })),
      cargo: Object.fromEntries(x.cargo),
      surveys: [...d.knowledge.values()].filter(s => s.time < to).map(s => ({ place: sim.world.bodies[s.place].name, mine: s.maker === d.id })),
      record: sim.market.record(d.id),
      ...this.dayOf(d.id, from, to),
    };
  }

  /** A drone's log, events, actions and trades over a span of time, newest first */
  private dayOf(id: number, from: number, to: number) {
    const { sim, history } = this;
    const events: GameEvent[] = [];
    for (let i = sim.events.length - 1; i >= 0 && events.length < 50; i--) {
      const e = sim.events[i];
      if (e.drone === id && e.time >= from && e.time < to) events.push(e);
    }
    const trades = history.tradesOn(Math.floor(from / 1440)).filter(t => t.buyer === id || t.seller === id).reverse().slice(0, 200)
      .map(t => ({ time: t.time, side: t.buyer === id ? 'bought' as const : 'sold' as const, good: t.how === 'survey' ? `survey of ${sim.world.bodies[t.survey!].name}` : t.good,
        units: t.units, price: t.cents / 100, with: t.buyer === id ? t.seller : t.buyer, how: t.how }));
    return {
      logs: history.logsOf(id, from, to).reverse().slice(0, LOGS_KEPT * 5),
      events,
      actions: history.actions(id, from, to).reverse().slice(0, 300),
      trades,
    };
  }

  /** Each good's market at each place over a day: what traded, and the book at its end (now, for today) */
  private market(day: number, snap: { books: { place: number; good: string; bid?: number; ask?: number; offered: number; wanted: number }[] } | null): MarketRow[] {
    const { sim, history } = this;
    const rows = new Map<string, MarketRow>();
    const key = (place: number, good: string) => `${place} ${good}`;
    const get = (place: number, good: string) => {
      let r = rows.get(key(place, good));
      if (!r) rows.set(key(place, good), r = { place: sim.world.bodies[place].name, good, units: 0, offered: 0, wanted: 0 });
      return r;
    };
    let value = new Map<MarketRow, number>();
    for (const t of history.tradesOn(day)) {
      if (t.how === 'survey') continue;
      const r = get(t.place, t.good);
      const c = t.cents / 100;
      r.units += t.units;
      value.set(r, (value.get(r) ?? 0) + c * t.units);
      r.low = r.low === undefined ? c : Math.min(r.low, c);
      r.high = r.high === undefined ? c : Math.max(r.high, c);
    }
    for (const [r, v] of value) r.average = v / r.units;
    value = new Map();
    let books = snap?.books;
    if (!books) {
      books = [];
      const places = new Set<number>();
      for (const d of sim.drones) if (d.place !== null) places.add(d.place);
      for (const place of places) for (const [good, q] of Object.entries(sim.market.depthAt(place))) books.push({ place, good, ...q! });
    }
    for (const b of books) {
      const r = get(b.place, b.good);
      if (b.bid !== undefined) r.bid = b.bid / 100;
      if (b.ask !== undefined) r.ask = b.ask / 100;
      r.offered = b.offered; r.wanted = b.wanted;
    }
    return [...rows.values()].sort((a, b) => a.place.localeCompare(b.place) || a.good.localeCompare(b.good));
  }

  private row(d: Drone): DroneRow {
    const { bodies } = this.sim.world;
    const worn = d.modules.filter(x => x.type !== 'cargo pod');
    return {
      id: d.id, identity: d.identity, role: roleOf(d.identity), fleet: d.fleet,
      where: d.place !== null ? bodies[d.place].name : `→ ${bodies[d.destination ?? 0]?.name ?? '?'}`,
      doing: d.doing, hull: d.hull, credits: d.cents / 100,
      modules: worn.length ? worn.reduce((s, x) => s + x.condition, 0) / worn.length : null,
    };
  }

  private detail(d: Drone): DroneDetail {
    const { sim } = this;
    const from = Math.floor(sim.time / 1440) * 1440;
    const today = this.dayOf(d.id, from, Infinity);
    const events: GameEvent[] = [];
    for (let i = sim.events.length - 1; i >= 0 && events.length < 20; i--) if (sim.events[i].drone === d.id) events.push(sim.events[i]);
    return {
      ...this.row(d), fuel: d.fuel, hold: d.hold, holdUsed: d.holdUsed,
      modulesList: d.modules.map(x => ({ type: goodOf(x.type, x.mk), condition: x.condition })),
      cargo: Object.fromEntries(d.cargo),
      surveys: [...d.knowledge.values()].map(s => ({ place: sim.world.bodies[s.place].name, mine: s.maker === d.id })),
      record: sim.market.record(d.id),
      logs: this.history.logsOf(d.id).slice(-LOGS_KEPT).reverse(),
      events,
      actions: today.actions,
      trades: today.trades,
    };
  }
}
