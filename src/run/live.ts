// The run screen's view of a running game, built in the simulation worker (#7)
import { goodOf } from '../engine/data.ts';
import type { Drone } from '../engine/drone.ts';
import type { Depth } from '../engine/market.ts';
import type { GameEvent, Sim } from '../engine/sim.ts';
import { findings, type Finding } from './findings.ts';
import type { Activity, DaySnapshot, DroneDay, History, WaitAnswer, WaitQuery } from './history.ts';
import type { CompanyGood, CompanyReport, DroneDetail, DroneRow, Flight, MarketRow, Tick, WorldView } from './protocol.ts';
import type { Scorer } from './score.ts';
import { roleOf, type RunStats } from './stats.ts';

const MAX_FLIGHTS = 300, MAX_ROWS = 300, MAX_EVENTS = 200, LOGS_KEPT = 40;

export function worldView(sim: Sim, fleets: string[] = ['Fleet']): WorldView {
  const { world } = sim;
  return {
    system: world.system, star: world.star, arrival: world.arrival, end: sim.end, fleets,
    bodies: world.bodies.map(b => ({ id: b.id, name: b.name, kind: b.kind, x: b.x, y: b.y, parent: b.parent,
      ores: b.deposits.map(d => d.ore) })),
  };
}

/** Trading totals: by company and good, between companies, by good, by drone, and in all */
interface TradeTotals {
  done: number; byFleet: Map<number, Map<string, CompanyGood>>; between: Map<string, number>;
  byGood: Map<string, { units: number; value: number }>; byDrone: Map<number, { bought: number; spent: number; sold: number; earned: number; trades: number }>; all: number;
}
const newTotals = (): TradeTotals => ({ done: 0, byFleet: new Map(), between: new Map(), byGood: new Map(), byDrone: new Map(), all: 0 });

/** How many of each good there were in working drones' holds and fitted as modules, from a day's snapshot */
function stockOf(drones: DroneDay[]): Record<string, number> {
  const n: Record<string, number> = {};
  for (const x of drones) {
    if (x.hull <= 0) continue;
    for (const [g, u] of x.cargo) n[g] = (n[g] ?? 0) + u;
    for (const [g] of x.modules) n[g] = (n[g] ?? 0) + 1;
  }
  return n;
}

/** Builds ticks: what changed since the last one */
/** How many days back a good counts as being made or mined lately */
const ACTIVE_DAYS = 3;

/** At work, rather than waiting, idle or stuck: the drones the map lights up */
const BUSY = new Set<Activity>(['mine', 'make', 'trade', 'survey']);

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
  private found: { days: number; upTo: number; list: Finding[] } = { days: -1, upTo: -1, list: [] };
  /** Which drones the activity chart covers */
  activityOf: { fleet?: number; role?: string } = {};
  /** The latency question being asked */
  waitQuery: WaitQuery = { kind: 'drone' };
  /** The company whose stats page is open */
  company: number | null = null;
  /** Trading totals, kept up as trades come in: by company and good, between companies, by good, and by drone */
  private totals = newTotals();
  /** The same up to the end of a past day being looked at */
  private pastTotals: { end: number; t: TradeTotals } | null = null;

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
    // Looking back at a past day (#99): everything is as it stood at that day's end
    const day = this.viewing, snap = day === null ? null : history.days[day];
    const upTo = day === null ? history.days.length : day + 1, end = day === null ? Infinity : (day + 1) * 1440;
    const cut = <T>(list: T[]) => day === null ? list : list.slice(0, upTo);
    if (review || !this.lastWaits) this.lastWaits = history.waits(this.waitQuery, upTo);
    const sums = day === null ? null : this.sumsTo(upTo);
    const base = { type: 'tick' as const, time: sim.time, rows: [] as Tick['rows'], current: stats.current(), roles: [...stats.roles],
      surveyed: day === null ? [...sim.surveyed] : [...history.surveyedAt].filter(([, at]) => at < end).map(([b]) => b),
      events: [] as GameEvent[], score: snap ? this.scorer.cardAt(day!, snap, history.surveyedAt) : this.scorer.card(), paused, review, daysEnded: history.days.length,
      explorer: review && this.exploring ? { ...this.exploring, days: cut(history.market(this.exploring.place, this.exploring.good)),
        flows: history.flows(this.exploring.place, this.exploring.good, end) } : null,
      markets: history.markets(), activity: review ? cut(history.activity(this.activityOf)) : [], inaction: review ? cut(history.inaction(this.activityOf)) : [],
      waitOverview: review ? history.overview(upTo) : [], waits: this.lastWaits, findings: review ? this.findings(upTo) : [],
      droneHistory: this.inspecting !== null && sim.drones[this.inspecting]
        ? { id: this.inspecting, days: history.drone(this.inspecting).filter(d => day === null || d.day <= day) } : null,
      stock: snap ? stockOf(snap.drones) : this.stock(), made: sums ? sums.made : { ...sim.stats.made }, mined: sums ? sums.mined : { ...sim.stats.mined },
      active: this.activeTo(upTo, day === null),
      company: this.company === null || this.company >= sim.fleets ? null : snap ? this.companyReportAt(this.company, day!, snap) : this.companyReport(this.company) };
    base.rows = stats.rows.slice(this.sentRows);
    this.sentRows = stats.rows.length;
    // Only the latest events, if very many came at once
    base.events = sim.events.slice(Math.max(this.sentEvents, sim.events.length - MAX_EVENTS));
    this.sentEvents = sim.events.length;
    if (day !== null) (base as Partial<Tick>).pastEvents = this.eventsTo(end);
    return this.viewing === null ? { ...base, ...this.now() } : { ...base, ...this.past(this.viewing) };
  }

  /** Goods made and ore mined by the end of the first `upTo` days, from the day rows */
  private sums: { upTo: number; rows: number; made: Record<string, number>; mined: Record<string, number> } | null = null;
  private sumsTo(upTo: number): { made: Record<string, number>; mined: Record<string, number> } {
    if (this.sums?.upTo === upTo && this.sums.rows === this.stats.rows.length) return this.sums;
    const made: Record<string, number> = {}, mined: Record<string, number> = {};
    for (const r of this.stats.rows.slice(0, upTo)) {
      for (const [g, n] of Object.entries(r.made)) made[g] = (made[g] ?? 0) + n;
      for (const [g, n] of Object.entries(r.mined ?? {})) mined[g] = (mined[g] ?? 0) + n;
    }
    this.sums = { upTo, rows: this.stats.rows.length, made, mined };
    return this.sums;
  }

  /**
   * Goods made or mined lately (the Industry page lights them up): over the
   * last ACTIVE_DAYS days that ended by `upTo`, and the day under way when live
   */
  private activeTo(upTo: number, live: boolean): string[] {
    const on = new Set<string>();
    for (const r of this.stats.rows.slice(Math.max(0, upTo - ACTIVE_DAYS), upTo)) {
      for (const [g, n] of Object.entries(r.made)) if (n > 0) on.add(g);
      for (const [g, n] of Object.entries(r.mined ?? {})) if (n > 0) on.add(g);
    }
    if (live) {
      const sums = this.sumsTo(this.stats.rows.length), stats = this.sim.stats;
      for (const [g, n] of Object.entries(stats.made)) if (n > (sums.made[g] ?? 0)) on.add(g);
      for (const [g, n] of Object.entries(stats.mined)) if (n > (sums.mined[g] ?? 0)) on.add(g);
    }
    return [...on];
  }

  /** Adds the trades made since last time to the running totals */
  private tally(): void { this.tallyInto(this.totals, this.history.trades.length); }

  /** Trading totals up to a time: the end of a past day */
  private totalsTo(end: number): TradeTotals {
    if (this.pastTotals?.end === end) return this.pastTotals.t;
    const t = newTotals();
    let n = 0;
    while (n < this.history.trades.length && this.history.trades[n].time < end) n++;
    this.tallyInto(t, n);
    this.pastTotals = { end, t };
    return t;
  }

  /** Adds trades to some totals, up to (not including) trade `limit` */
  private tallyInto(T: TradeTotals, limit: number): void {
    const { sim, history } = this;
    for (; T.done < limit; T.done++) {
      const t = history.trades[T.done];
      const good = t.how === 'survey' ? 'survey' : t.good;
      const value = t.units * t.cents / 100;
      const bf = sim.drones[t.buyer].fleet, sf = sim.drones[t.seller].fleet;
      const row = (f: number) => {
        let goods = T.byFleet.get(f);
        if (!goods) T.byFleet.set(f, goods = new Map());
        let r = goods.get(good);
        if (!r) goods.set(good, r = { good, bought: 0, paid: 0, sold: 0, earned: 0, own: 0, market: 0 });
        return r;
      };
      const b = row(bf); b.bought += t.units; b.paid += value;
      const s = row(sf); s.sold += t.units; s.earned += value;
      if (bf === sf) b.own += t.units;
      T.between.set(`${sf} ${bf}`, (T.between.get(`${sf} ${bf}`) ?? 0) + value);
      const g = T.byGood.get(good) ?? { units: 0, value: 0 };
      g.units += t.units; g.value += value; T.byGood.set(good, g);
      T.all += value;
      for (const [id, side] of [[t.buyer, 'b'], [t.seller, 's']] as const) {
        const d = T.byDrone.get(id) ?? { bought: 0, spent: 0, sold: 0, earned: 0, trades: 0 };
        if (side === 'b') { d.bought += t.units; d.spent += value; } else { d.sold += t.units; d.earned += value; }
        d.trades++; T.byDrone.set(id, d);
      }
    }
  }

  /** A company's stats page as it stood at the end of a past day (#99): from that day's snapshot and the trades up to then */
  private companyReportAt(f: number, day: number, snap: DaySnapshot): CompanyReport {
    const { sim } = this, T = this.totalsTo((day + 1) * 1440);
    const mine = snap.drones.filter(x => sim.drones[x.id].fleet === f);
    const working = mine.filter(x => x.hull > 0);
    const orders: CompanyReport['orders'] = [];
    for (const x of working) for (const [side, good, cents, units, body] of x.orders ?? []) {
      if (orders.length >= 300) break;
      const at = body ?? x.place;
      orders.push({ drone: x.id, side, good: body !== undefined ? `survey of ${sim.world.bodies[body].name}` : good,
        place: at === null ? 'travelling' : sim.world.bodies[at].name, price: cents / 100, units });
    }
    return {
      ...this.trading(f, T), fleet: f,
      drones: [...working, ...mine.filter(x => x.hull <= 0)].slice(0, MAX_ROWS).map(x => this.pastRow(x)),
      working: working.length, launched: mine.length,
      credits: working.reduce((a, x) => a + x.cents, 0) / 100,
      holdings: this.holdingsTo(f, day + 1), orders,
    };
  }

  /** What a company's working drones held at the end of each of the first `upTo` days (ended days don't change, so they're kept) */
  private held = new Map<number, CompanyReport['holdings']>();
  private holdingsTo(f: number, upTo: number): CompanyReport['holdings'] {
    let rows = this.held.get(f);
    if (!rows) this.held.set(f, rows = []);
    const { sim, history } = this;
    for (let day = rows.length; day < history.days.length; day++) {
      const n = new Map<string, number>();
      for (const x of history.days[day].drones) {
        if (x.hull <= 0 || sim.drones[x.id].fleet !== f) continue;
        for (const [g, u] of x.cargo) n.set(g, (n.get(g) ?? 0) + u);
      }
      rows.push({ day, cargo: [...n] });
    }
    return rows.slice(0, upTo);
  }

  /** A company's trading in some totals: by good, with each company, and its share of the colony's */
  private trading(f: number, T: TradeTotals): Pick<CompanyReport, 'goods' | 'partners' | 'share'> {
    const { sim } = this;
    const goods = [...(T.byFleet.get(f)?.values() ?? [])].map(r => {
      const g = T.byGood.get(r.good)!;
      return { ...r, market: g.units ? g.value / g.units : 0 };
    }).sort((a, b) => (b.paid + b.earned) - (a.paid + a.earned));
    const partners: CompanyReport['partners'] = [];
    for (let o = 0; o < sim.fleets; o++) {
      const sold = T.between.get(`${f} ${o}`) ?? 0, bought = T.between.get(`${o} ${f}`) ?? 0;
      if (sold || bought) partners.push({ fleet: o, sold, bought });
    }
    const ownTrade = goods.reduce((a, r) => a + r.paid + r.earned, 0) - (T.between.get(`${f} ${f}`) ?? 0);
    // Its part in the colony's trade: what it bought or sold, counting a trade between its own drones once
    return { goods, partners, share: T.all ? ownTrade / T.all : 0 };
  }

  /** A company's stats page: its drones, holdings, trading by good and with each company, and its orders now */
  private companyReport(f: number): CompanyReport {
    const { sim } = this, T = this.totals;
    this.tally();
    const mine = sim.drones.filter(d => d.fleet === f);
    const working = mine.filter(d => d.hull > 0);
    const orders: CompanyReport['orders'] = [];
    for (const d of working) for (const o of sim.market.ordersOf(d.id)) {
      if (orders.length >= 300) break;
      const units = sim.market.available(o);
      const at = o.good === 'survey' ? o.place! : d.place;
      orders.push({ drone: d.id, side: o.side, good: o.good === 'survey' ? `survey of ${sim.world.bodies[o.place!].name}` : o.good,
        place: at === null ? 'travelling' : sim.world.bodies[at].name, price: o.cents / 100, units });
    }
    return {
      ...this.trading(f, T), fleet: f,
      drones: [...working, ...mine.filter(d => d.hull <= 0)].slice(0, MAX_ROWS).map(d => this.row(d)),
      working: working.length, launched: mine.length,
      credits: working.reduce((a, d) => a + d.cents, 0) / 100,
      holdings: this.holdingsTo(f, this.history.days.length), orders,
    };
  }

  /** A drone's trading over the game, up to now or the end of a past day */
  private lifetime(id: number, end = Infinity) {
    let T = this.totals;
    if (end === Infinity) this.tally(); else T = this.totalsTo(end);
    return { ...(T.byDrone.get(id) ?? { bought: 0, spent: 0, sold: 0, earned: 0, trades: 0 }) };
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

  /** What went wrong, from the first `upTo` days (#99: as it looked at the end of a past day) */
  private findings(upTo: number): Finding[] {
    const { history } = this;
    if (this.found.days !== history.days.length || this.found.upTo !== upTo)
      this.found = { days: history.days.length, upTo, list: findings(this.sim, history.asOf(upTo), this.stats.rows.slice(0, upTo), this.names) };
    return this.found.list;
  }

  /** The colony as it is now */
  private now() {
    const { sim } = this;
    const here = new Map<number, number>(), stations = new Map<number, number>(), busy = new Map<number, number>();
    const flights: Flight[] = [];
    let flying = 0;
    for (const d of sim.drones) {
      if (d.station) stations.set(d.place!, (stations.get(d.place!) ?? 0) + 1);
      else if (d.place !== null) {
        here.set(d.place, (here.get(d.place) ?? 0) + 1);
        if (d.hull > 0 && BUSY.has(this.history.activityAt(d.id) ?? 'idle')) busy.set(d.place, (busy.get(d.place) ?? 0) + 1);
      }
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
      here: [...here], stations: [...stations], busy: [...busy], flights, flying,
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
    const here = new Map<number, number>(), stations = new Map<number, number>(), busy = new Map<number, number>();
    let flying = 0;
    for (const x of snap.drones) {
      const d = sim.drones[x.id];
      if (d.station) stations.set(x.place!, (stations.get(x.place!) ?? 0) + 1);
      else if (x.place !== null) {
        here.set(x.place, (here.get(x.place) ?? 0) + 1);
        if (x.hull > 0 && BUSY.has(history.activityAt(x.id, (day + 1) * 1440 - 1) ?? 'idle')) busy.set(x.place, (busy.get(x.place) ?? 0) + 1);
      }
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
      here: [...here], stations: [...stations], busy: [...busy], flights: [] as Flight[], flying,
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
      record: this.recordTo(d.id, to),
      lifetime: this.lifetime(d.id, to),
      ...this.dayOf(d.id, from, to),
    };
  }

  /** The last few hundred events before a time, trades left out, oldest first */
  private eventsTo(end: number): GameEvent[] {
    const { events } = this.sim, out: GameEvent[] = [];
    let lo = 0, hi = events.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (events[mid].time < end) lo = mid + 1; else hi = mid; }
    for (let i = lo - 1; i >= 0 && out.length < 300; i--) if (events[i].kind !== 'traded') out.push(events[i]);
    return out.reverse();
  }

  /** A drone's record as a seller on contracts, up to a time: from the contract events */
  private recordTo(id: number, to: number): { kept: number; broken: number } {
    const r = { kept: 0, broken: 0 };
    for (const e of this.sim.events) {
      if (e.time >= to) break;
      if (e.kind !== 'contract' || e.drone !== id) continue;
      if (/: kept \(/.test(e.text)) r.kept++; else if (/: broken \(/.test(e.text)) r.broken++;
    }
    return r;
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
  private market(day: number, snap: { books: ({ place: number; good: string } & Depth)[] } | null): MarketRow[] {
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
      if (b.bid !== undefined) { r.bid = b.bid / 100; r.bidUnits = b.bidUnits; }
      if (b.ask !== undefined) { r.ask = b.ask / 100; r.askUnits = b.askUnits; }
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
      lifetime: this.lifetime(d.id),
      logs: this.history.logsOf(d.id).slice(-LOGS_KEPT).reverse(),
      events,
      actions: today.actions,
      trades: today.trades,
    };
  }
}
