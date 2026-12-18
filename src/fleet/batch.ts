// The host's side of a round (#5): what each woken drone is sent.
import { GOODS, RECIPES, RULES } from '../engine/data.ts';
import type { Drone } from '../engine/drone.ts';
import type { Sim, Wake } from '../engine/sim.ts';
import type { Bar, Quote } from '../engine/market.ts';
import type { BarView, BookEntry, ContractEntry, MarketNews, OwnContract, OwnOrder, PlaceView, QuoteView, Round, TradeEntry, WakeView, WorldInfo } from './protocol.ts';

/** What the fleet was last sent of what seldom changes */
export interface Sent {
  /** Each drone's surveys, modules and record */
  drones: Map<number, { surveys: number; modules: string; record: string }>;
  /** The game hour the quotes everywhere were last sent, and each place's quotes then */
  hour: number;
  quotes: Map<number, string>;
  /** For each `place:good`, the start day of the last day and week bars sent */
  days: Map<string, number>;
  weeks: Map<string, number>;
  /** The market's change number when bars were last sent */
  changes: number;
}

export function newSent(): Sent {
  return { drones: new Map(), hour: -1, quotes: new Map(), days: new Map(), weeks: new Map(), changes: 0 };
}

/** How often the quotes everywhere are brought up to date, in game minutes */
export const QUOTE_MINUTES = 60;

const credits = (c: number) => c / 100;

export function worldInfo(sim: Sim): WorldInfo {
  const w = sim.world;
  return {
    seed: w.seed, star: w.star, arrival: w.arrival,
    bodies: w.bodies.map(b => {
      const v: WorldInfo['bodies'][number] = { id: b.id, name: b.name, kind: b.kind, x: b.x, y: b.y };
      if (b.parent !== undefined) v.parent = b.parent;
      return v;
    }),
    goods: structuredClone(GOODS), recipes: structuredClone(RECIPES) as Record<string, unknown>,
    rules: { ...RULES } as Record<string, number>, days: sim.end / 1440,
  };
}

/** A place's book and contracts, with which entries are whose (kept on the host's side) */
interface Snapshot {
  view: PlaceView;
  ordersBy: Map<number, number[]>;
  contractsBy: Map<number, number[]>;
}

/** A place's trades over the last day, newest first, at most TRADES_A_GOOD of each good */
const TRADES_A_GOOD = 20;
function tradesView(sim: Sim, place: number): { trades?: TradeEntry[] } {
  const list = sim.market.tradesAt(place);
  if (!list.length) return {};
  const out: TradeEntry[] = [], count: Record<string, number> = {};
  for (let i = list.length - 1; i >= 0; i--) {
    const t = list[i];
    if ((count[t.good] = (count[t.good] ?? 0) + 1) > TRADES_A_GOOD) continue;
    out.push({ good: t.good, units: t.units, price: credits(t.cents), ago: sim.time - t.time });
  }
  return { trades: out };
}

function snapshot(sim: Sim, place: number): Snapshot {
  const m = sim.market;
  const open: { drone: number; side: 'sell' | 'buy'; cents: number; posted: number; id: number; entry: BookEntry }[] = [];
  for (const owner of sim.dronesAt(place))
    for (const o of m.ordersOf(owner.id)) {
      const units = m.available(o);
      if (units <= 0) continue;
      const entry: BookEntry = { side: o.side, good: o.good, price: credits(o.cents), units };
      if (o.place !== undefined) entry.place = o.place;
      open.push({ drone: o.drone, side: o.side, cents: o.cents, posted: o.posted, id: o.id, entry });
    }
  open.sort((a, b) => a.side !== b.side ? (a.side === 'sell' ? -1 : 1)
    : (a.side === 'sell' ? a.cents - b.cents : b.cents - a.cents) || a.posted - b.posted || a.id - b.id);
  const ordersBy = new Map<number, number[]>();
  open.forEach((o, i) => { const l = ordersBy.get(o.drone); if (l) l.push(i); else ordersBy.set(o.drone, [i]); });
  const contracts = m.openAt(place);
  const contractsBy = new Map<number, number[]>();
  contracts.forEach((k, i) => { const l = contractsBy.get(k.buyer); if (l) l.push(i); else contractsBy.set(k.buyer, [i]); });
  return {
    view: {
      orders: open.map(o => o.entry),
      contracts: contracts.map((k): ContractEntry => ({ good: k.good, units: k.units, price: credits(k.cents),
        deposit: credits(k.deposit), dueIn: (k.due - sim.time) / 1440 })),
      ...tradesView(sim, place),
    },
    ordersBy, contractsBy,
  };
}

/** Builds a round's message; `sent` remembers what each drone was last sent of what seldom changes */
export function roundMessage(sim: Sim, wakes: Wake[], sent: Sent): Round {
  const snaps = new Map<number, Snapshot>();
  const places: Record<number, PlaceView> = {};
  const out: WakeView[] = [];
  for (const { drone: d, result } of wakes) {
    const place = d.place!;
    let snap = snaps.get(place);
    if (!snap) { snap = snapshot(sim, place); snaps.set(place, snap); places[place] = snap.view; }
    const v: WakeView = { result, state: state(sim, d) };
    const mine = snap.ordersBy.get(d.id), theirs = snap.contractsBy.get(d.id);
    if (mine) v.ownOrders = mine;
    if (theirs) v.ownContracts = theirs;
    const orders = ownOrders(sim, d), contracts = ownContracts(sim, d);
    if (orders.length) v.orders = orders;
    if (contracts.length) v.contracts = contracts;
    let last = sent.drones.get(d.id);
    if (!last) sent.drones.set(d.id, last = { surveys: -1, modules: '', record: '' });
    // Surveys only change by being made or bought, each newer than the last
    // of its place: their count and times tell whether anything changed
    let mark = d.knowledge.size * 1e9;
    for (const s of d.knowledge.values()) mark += s.time;
    if (last.surveys !== mark) { last.surveys = mark; v.surveys = [...d.knowledge.values()]; }
    let modules = '';
    for (const m of d.modules) modules += `${m.type}${m.mk}:${m.condition},`;
    if (last.modules !== modules) { last.modules = modules; v.state.modules = d.modules.map(m => ({ ...m })); }
    const record = sim.market.record(d.id), r = `${record.kept},${record.broken}`;
    if (last.record !== r) { last.record = r; v.state.record = record; }
    out.push(v);
  }
  const round: Round = { type: 'round', time: sim.time, places, wakes: out };
  const market = marketNews(sim, sent);
  if (market) round.market = market;
  return round;
}

const barView = (b: Bar): BarView => ({ day: b.day, units: b.units, average: Math.round(b.value / b.units) / 100,
  low: credits(b.low), high: credits(b.high), first: credits(b.first), last: credits(b.last) });

function quoteView(q: Quote): QuoteView {
  const v: QuoteView = {};
  if (q.bid !== undefined) { v.bid = credits(q.bid); v.bidUnits = q.bidUnits; }
  if (q.ask !== undefined) { v.ask = credits(q.ask); v.askUnits = q.askUnits; }
  return v;
}

/** The bars that changed since the last round, and every game hour the quotes everywhere that changed */
function marketNews(sim: Sim, sent: Sent): MarketNews | null {
  const news: MarketNews = {};
  const bars: NonNullable<MarketNews['bars']> = [];
  const changed = sim.market.changedSince(sent.changes);
  sent.changes = sim.market.changes;
  for (const [place, good] of changed) {
    const key = `${place}:${good}`, b = sim.market.barsAt(place, good);
    // Every bar since the last sent, so a day that closed between rounds isn't missed
    const fromDay = sent.days.get(key) ?? -1, fromWeek = sent.weeks.get(key) ?? -1;
    for (const bar of b.days) if (bar.day >= fromDay) bars.push([place, good, 'day', barView(bar)]);
    for (const bar of b.weeks) if (bar.day >= fromWeek) bars.push([place, good, 'week', barView(bar)]);
    if (b.days.length) sent.days.set(key, b.days[b.days.length - 1].day);
    if (b.weeks.length) sent.weeks.set(key, b.weeks[b.weeks.length - 1].day);
  }
  if (bars.length) news.bars = bars;
  const hour = Math.floor(sim.time / QUOTE_MINUTES);
  if (hour !== sent.hour) {
    sent.hour = hour;
    const quotes: NonNullable<MarketNews['quotes']> = {};
    let any = false;
    for (const body of sim.world.bodies) {
      const view: Record<string, QuoteView> = {};
      for (const [good, q] of Object.entries(sim.market.quotesAt(body.id))) view[good] = quoteView(q!);
      const text = JSON.stringify(view);
      if ((sent.quotes.get(body.id) ?? '{}') === text) continue;
      sent.quotes.set(body.id, text);
      quotes[body.id] = view;
      any = true;
    }
    if (any) news.quotes = quotes;
    news.quoted = sim.time;          // the quotes not sent are still right as of now
  }
  return news.bars || news.quoted !== undefined ? news : null;
}

function state(sim: Sim, d: Drone): WakeView['state'] {
  return {
    id: d.id, identity: d.identity, place: d.place!, time: sim.time, fuel: d.fuel, credits: credits(d.cents),
    hold: d.hold, holdFree: d.holdFree, cargo: Object.fromEntries(d.cargo), hull: d.hull,
    ...(d.station ? { station: true } : {}),
    ...(d.big ? { big: true } : {}),
    slots: d.slots,
  };
}

function ownOrders(sim: Sim, d: Drone): OwnOrder[] {
  const out: OwnOrder[] = [];
  for (const o of sim.market.ordersOf(d.id)) {
    const v: OwnOrder = { id: o.id, side: o.side, good: o.good, price: credits(o.cents), keep: o.keep, want: o.want, units: sim.market.available(o) };
    if (o.place !== undefined) v.place = o.place;
    if (o.limit !== undefined) v[o.side === 'sell' ? 'floor' : 'cap'] = credits(o.limit);
    out.push(v);
  }
  return out;
}

function ownContracts(sim: Sim, d: Drone): OwnContract[] {
  const out: OwnContract[] = [];
  for (const k of sim.market.contractsOf(d.id))
    out.push({ id: k.id, role: k.buyer === d.id ? 'buyer' : 'seller', good: k.good, place: k.place, units: k.units,
      delivered: k.delivered, price: credits(k.cents), deposit: credits(k.deposit), dueIn: (k.due - sim.time) / 1440, taken: k.seller !== null });
  return out;
}
