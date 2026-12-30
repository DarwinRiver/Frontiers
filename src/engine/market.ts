// The market (#4): standing orders and contracts, for a
// closed system with one fleet.
//
// Standing orders. Each drone has at most one sell order and one buy order
// for each good. A sell order offers a good at a price, keeping some back; a
// buy order bids for a good, up to a holding it wants. An order belongs to
// its drone and is open wherever the drone is (not while it travels), so a
// transporter carries its shop with it. Other drones there fill it, even
// while its owner is busy.
//
// Trades are anonymous and at the best price. A drone doesn't choose whom it
// trades with: `buy` takes a good from the cheapest sell orders where it is,
// `sell` fills the dearest buy orders, earliest first at the same price, and
// either can set a price limit. Order books show prices and amounts, never
// whose orders they are. So who gets a scarce good is decided by price, by
// the market, and a free or cheap offer goes to whoever comes first. A
// number is "up to": a drone trades as many as it asked for, the orders have,
// its hold takes and its credits pay for, and fails only when that is none.
//
// Surveys. A drone may offer a survey it made, and only that. A buyer gets a
// copy of the cheapest survey of a place offered where it is, which it can
// use but never sell; the seller keeps its own.
//
// Contracts. A drone posts a contract to have a good delivered where it is,
// by a due date: the price of all of it goes into escrow. Another drone takes
// the best-paying open contract for a good, not knowing whose, putting up the
// deposit it asks; only it may deliver. Each
// delivery is paid from the escrow at once. When all is delivered the
// contract is kept and the deposit goes back. On the due date, whatever
// wasn't delivered is broken: the buyer gets that share of the escrow back,
// and that share of the deposit; the seller gets the rest of its deposit.
//
// No gifts: goods, credits and surveys change hands only this way (and when a
// drone builds another and funds it). Escrows and deposits are credits held,
// so the money supply never changes.
import { GOODS, RULES, isGood, type Good } from './data.ts';
import type { Drone } from './drone.ts';

const MINUTES_A_DAY = 1440;

export type Side = 'sell' | 'buy';

export interface Order {
  id: number;
  drone: number;
  side: Side;
  good: Good | 'survey';
  /** For a survey: the place it covers */
  place?: number;
  /** A unit, in hundredths */
  cents: number;
  /** A sell order keeps this many back */
  keep: number;
  /** A buy order wants to hold up to this many */
  want: number;
  posted: number;
  /**
   * A self-adjusting order (#53): the lowest price an offer may fall to, or
   * the highest a bid may rise to, in hundredths. Absent: its price stays put.
   */
  limit?: number;
  /** A self-adjusting order: when its price last moved (or it was posted) */
  moved?: number;
  /** When it last traded */
  filled?: number;
  /** The price it was posted at, in hundredths */
  start: number;
}

export type Outcome = 'kept' | 'broken' | 'expired' | 'cancelled';

export interface Contract {
  id: number;
  /** The drone that posted it, and where it wants the goods */
  buyer: number;
  place: number;
  good: Good;
  units: number;
  /** A unit, in hundredths */
  cents: number;
  /** What a seller puts up to take it, in hundredths */
  deposit: number;
  due: number;
  seller: number | null;
  delivered: number;
  /** Credits still held for the buyer's payments, and of the seller's deposit */
  escrow: number;
  depositHeld: number;
  posted: number;
  outcome: Outcome | null;
}

/** What a drone sees of an order where it is */
export interface OrderView {
  /** Only on the viewer's own orders */
  id?: number;
  side: Side;
  good: Good | 'survey';
  place?: number;
  price: number;
  /** How many it would trade now (a survey: 1) */
  units: number;
  mine: boolean;
  /** Only on the viewer's own self-adjusting orders: an offer's floor, or a bid's cap */
  floor?: number;
  cap?: number;
}

/** What the market needs from the simulation */
export interface MarketHost {
  readonly drones: readonly Drone[];
  readonly time: number;
  /** The drones at a place (not travelling) */
  dronesAt(place: number): Iterable<Drone>;
  /** A place's name, for the events (falls back to its number) */
  placeName?(place: number): string;
  note(kind: 'traded' | 'survey sold' | 'contract', drone: number, text: string): void;
}

/** A trade at a place: a market trade or a contract delivery */
export interface TradeRecord {
  time: number;
  good: Good;
  units: number;
  /** The price a unit, in hundredths */
  cents: number;
}

/** A trade as the run's history records it (#25): who traded, which the drones themselves never see */
export interface TradeNote {
  time: number;
  place: number;
  good: Good | 'survey';
  units: number;
  /** The price a unit, in hundredths */
  cents: number;
  buyer: number;
  seller: number;
  /** How it was made: at the market, by contract delivery, or a survey sale (`survey` is the place it covers) */
  how: 'market' | 'contract' | 'survey';
  survey?: number;
  /** The standing order it filled (a market trade or survey sale) */
  order?: number;
}

/** How long a place remembers its trades, in game minutes */
export const HISTORY_MINUTES = 1440;

/** A summary of a good's trades at a place over a day or a week (prices in hundredths) */
export interface Bar {
  /** The game day it starts on */
  day: number;
  units: number;
  /** Credits traded, in hundredths */
  value: number;
  low: number;
  high: number;
  first: number;
  last: number;
}

/** How many days of day bars a place keeps (week bars are kept for the whole run) */
export const DAY_BARS = 30;

/** The best prices for a good at a place (in hundredths), and how many are offered or wanted at them */
export interface Quote {
  bid?: number;
  bidUnits?: number;
  ask?: number;
  askUnits?: number;
}

export interface MarketStats {
  trades: number;
  /** Credits traded, in hundredths (contract deliveries included) */
  volume: number;
  traded: Record<string, number>;
  /** The last price each good traded at, in hundredths */
  lastPrice: Record<string, number>;
  /** Credits paid for each good, in hundredths (with traded: the average price) */
  value: Record<string, number>;
  surveysSold: number;
  contracts: Record<Outcome | 'posted', number>;
  /** Credits each fleet's drones traded, in hundredths: a trade counts for the buyer's fleet and the seller's */
  byFleet: Record<number, number>;
  /** Credits traded between drones of different fleets, in hundredths */
  between: number;
}

type Done = { ok: true; [k: string]: unknown } | { why: string };

const cents = (credits: unknown): number => typeof credits === 'number' && Number.isFinite(credits) ? Math.round(credits * 100) : NaN;
const credits = (c: number): number => c / 100;
const whole = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n);

/** A good's order book at a place: the best bid and ask (hundredths) with the units at each, and all units wanted and offered */
export interface Depth { bid?: number; bidUnits?: number; ask?: number; askUnits?: number; offered: number; wanted: number }

export class Market {
  readonly orders = new Map<number, Order>();
  readonly contracts = new Map<number, Contract>();
  readonly stats: MarketStats = { trades: 0, volume: 0, traded: {}, lastPrice: {}, value: {}, surveysSold: 0,
    contracts: { posted: 0, kept: 0, broken: 0, expired: 0, cancelled: 0 }, byFleet: {}, between: 0 };
  /** Each drone's open contracts (as buyer or seller), and its record as a seller */
  private readonly parties = new Map<number, Set<Contract>>();
  private readonly records = new Map<number, { kept: number; broken: number }>();
  /** Each drone's orders, by id */
  private readonly byDrone = new Map<number, Map<number, Order>>();
  /** Each place's trades over the last HISTORY_MINUTES, oldest first */
  private readonly history = new Map<number, TradeRecord[]>();
  /** Each place's day and week bars, by good */
  private readonly bars = new Map<number, Map<Good, { days: Bar[]; weeks: Bar[] }>>();
  /** When each place's bars of each good last changed, as `place:good` → a change number */
  private touched = new Map<string, number>();
  /** Counts changes to bars, so each reader can ask what changed since it last looked */
  changes = 0;
  /** Called with every trade, for the run's history */
  onTrade: ((t: TradeNote) => void) | null = null;
  private nextOrder = 1;
  private adjustedHour = -1;
  private nextContract = 1;
  private host: MarketHost;

  constructor(host: MarketHost) { this.host = host; }

  /** Credits held in contracts, in hundredths */
  get held(): number {
    let sum = 0;
    for (const c of this.contracts.values()) if (!c.outcome) sum += c.escrow + c.depositHeld;
    return sum;
  }

  // ---- Standing orders ----------------------------------------------------

  offer(d: Drone, good: unknown, price: unknown, keep: unknown = 0, place?: unknown, floor?: unknown): Done {
    const c = cents(price);
    if (!(c >= 0)) return { why: 'the price must be a number, 0 or more' };
    const limit = floor === undefined || floor === null ? undefined : cents(floor);
    if (limit !== undefined && !(limit >= 0 && limit <= c)) return { why: 'floor must be a number from 0 up to the price' };
    if (good === 'survey') {
      if (!whole(place) || !d.knowledge.has(place)) return { why: 'it has no survey of that place' };
      if (d.knowledge.get(place)!.maker !== d.id) return { why: 'only the drone that made a survey may sell it' };
      return this.post(d, 'sell', 'survey', c, 0, 0, place);
    }
    if (!isGood(good)) return { why: `${JSON.stringify(good)} isn't a good` };
    if (!whole(keep) || keep < 0) return { why: 'keep must be a whole number, 0 or more' };
    return this.post(d, 'sell', good, c, keep, 0, undefined, limit);
  }

  bid(d: Drone, good: unknown, price: unknown, want: unknown, cap?: unknown): Done {
    const c = cents(price);
    if (!(c >= 0)) return { why: 'the price must be a number, 0 or more' };
    if (!isGood(good)) return { why: `${JSON.stringify(good)} isn't a good (surveys are bought from offers)` };
    if (!whole(want) || want < 1) return { why: 'want must be a whole number, at least 1' };
    const limit = cap === undefined || cap === null ? undefined : cents(cap);
    if (limit !== undefined && !(limit >= c)) return { why: 'cap must be a number, at least the price' };
    return this.post(d, 'buy', good, c, 0, want, undefined, limit);
  }

  /** A drone's own orders */
  ordersOf(drone: number): Iterable<Order> {
    return this.byDrone.get(drone)?.values() ?? [];
  }

  private post(d: Drone, side: Side, good: Good | 'survey', c: number, keep: number, want: number, place?: number, limit?: number): Done {
    // One order a drone for each good and side (and survey place): posting again changes it
    for (const o of this.ordersOf(d.id))
      if (o.side === side && o.good === good && o.place === place) {
        // The same self-adjusting order posted again (to cover what's been mined since, say) keeps its moved price
        if (limit !== undefined && limit === o.limit && c === o.start) { Object.assign(o, { keep, want }); return { ok: true, order: o.id }; }
        Object.assign(o, { cents: c, keep, want, posted: this.host.time, start: c });
        if (limit === undefined) { delete o.limit; delete o.moved; } else { o.limit = limit; o.moved = this.host.time; }
        return { ok: true, order: o.id };
      }
    const o: Order = { id: this.nextOrder++, drone: d.id, side, good, cents: c, keep, want, posted: this.host.time, start: c };
    if (place !== undefined) o.place = place;
    if (limit !== undefined) { o.limit = limit; o.moved = this.host.time; }
    this.orders.set(o.id, o);
    let mine = this.byDrone.get(d.id);
    if (!mine) this.byDrone.set(d.id, mine = new Map());
    mine.set(o.id, o);
    return { ok: true, order: o.id };
  }

  cancel(d: Drone, id: unknown): Done {
    const o = this.orders.get(id as number);
    if (!o || o.drone !== d.id) return { why: 'it has no such order' };
    this.orders.delete(o.id);
    this.byDrone.get(d.id)!.delete(o.id);
    return { ok: true };
  }

  /** How many an order would trade now */
  available(o: Order): number {
    const owner = this.host.drones[o.drone];
    if (o.good === 'survey') {
      // A maker that has since bought a newer survey of the place has nothing of its own to sell
      return owner.knowledge.get(o.place!)?.maker === owner.id ? 1 : 0;
    }
    if (o.side === 'sell') return Math.max(0, owner.has(o.good) - o.keep);
    const room = Math.floor(owner.holdFree / GOODS[o.good].bulk);
    const afford = o.cents > 0 ? Math.floor(owner.cents / o.cents) : Infinity;
    return Math.max(0, Math.min(o.want - owner.has(o.good), room, afford));
  }

  /** The open orders where a place is, of one side and good, best first (best price, then earliest) */
  book(place: number, side: Side, good: Good | 'survey', except: number): Order[] {
    const out: Order[] = [];
    for (const owner of this.host.dronesAt(place)) {
      if (owner.id === except) continue;
      for (const o of this.ordersOf(owner.id))
        if (o.side === side && o.good === good && this.available(o) > 0) out.push(o);
    }
    return out.sort((a, b) => (side === 'sell' ? a.cents - b.cents : b.cents - a.cents) || a.posted - b.posted || a.id - b.id);
  }

  /**
   * The order book where a place is, as a drone there sees it: prices and
   * amounts, but not whose orders they are. Its own orders are marked, with
   * their numbers, so it can change or cancel them.
   */
  ordersAt(place: number, viewer?: number): OrderView[] {
    const open: Order[] = [];
    for (const owner of this.host.dronesAt(place))
      for (const o of this.ordersOf(owner.id)) if (this.available(o) > 0) open.push(o);
    open.sort((a, b) => a.side !== b.side ? (a.side === 'sell' ? -1 : 1)
      : (a.side === 'sell' ? a.cents - b.cents : b.cents - a.cents) || a.posted - b.posted || a.id - b.id);
    return open.map(o => {
      const v: OrderView = { side: o.side, good: o.good, price: credits(o.cents), units: this.available(o), mine: o.drone === viewer };
      if (o.place !== undefined) v.place = o.place;
      if (v.mine) {
        v.id = o.id;
        if (o.limit !== undefined) v[o.side === 'sell' ? 'floor' : 'cap'] = credits(o.limit);
      }
      return v;
    });
  }

  /**
   * `d` buys up to n of a good where it is, paying at most `max` a unit. The
   * market fills it from the cheapest sell orders there, earliest first at
   * the same price; a drone can't choose whom it buys from.
   */
  buy(d: Drone, good: unknown, n?: unknown, max?: unknown): Done {
    if (!isGood(good)) return { why: good === 'survey' ? 'surveys are bought with buySurvey(place)' : `${JSON.stringify(good)} isn't a good` };
    const limit = this.limit(max, Infinity);
    if (typeof limit !== 'number') return limit;
    if (n !== undefined && (!whole(n) || n < 1)) return { why: 'the number must be a whole number, at least 1' };
    const want = (n as number | undefined) ?? Infinity;
    const book = this.book(d.place!, 'sell', good, d.id);
    if (!book.length) return { why: `nobody here is selling ${good}` };
    if (book[0].cents > limit) return { why: `nobody here sells ${good} for ${credits(limit).toFixed(2)} or less: the lowest price is ${credits(book[0].cents).toFixed(2)}` };
    const bulk = GOODS[good].bulk;
    let got = 0, total = 0, why = '';
    for (const o of book) {
      if (o.cents > limit || got >= want) break;
      const room = Math.floor(d.holdFree / bulk), afford = o.cents > 0 ? Math.floor(d.cents / o.cents) : Infinity;
      if (room <= 0) { why = `its hold has no room for ${good}`; break; }
      if (afford <= 0) { why = `it has only ${credits(d.cents).toFixed(2)} credits`; break; }
      const k = Math.min(want - got, this.available(o), room, afford);
      this.trade(this.host.drones[o.drone], d, good, k, o.cents, o.id);
      got += k; total += k * o.cents;
    }
    if (!got) return { why };
    return { ok: true, good, units: got, total: credits(total), price: credits(Math.round(total / got)) };
  }

  /**
   * `d` sells up to n of a good where it is, for at least `min` a unit, into
   * the dearest buy orders there, earliest first at the same price.
   */
  sell(d: Drone, good: unknown, n?: unknown, min?: unknown): Done {
    if (!isGood(good)) return { why: `${JSON.stringify(good)} isn't a good` };
    const limit = this.limit(min, 0);
    if (typeof limit !== 'number') return limit;
    if (n !== undefined && (!whole(n) || n < 1)) return { why: 'the number must be a whole number, at least 1' };
    if (!d.has(good)) return { why: `it has no ${good}` };
    const want = Math.min((n as number | undefined) ?? Infinity, d.has(good));
    const book = this.book(d.place!, 'buy', good, d.id);
    if (!book.length) return { why: `nobody here is buying ${good}` };
    if (book[0].cents < limit) return { why: `nobody here pays ${credits(limit).toFixed(2)} or more for ${good}: the highest bid is ${credits(book[0].cents).toFixed(2)}` };
    let sold = 0, total = 0;
    for (const o of book) {
      if (o.cents < limit || sold >= want) break;
      const k = Math.min(want - sold, this.available(o));
      this.trade(d, this.host.drones[o.drone], good, k, o.cents, o.id);
      sold += k; total += k * o.cents;
    }
    return { ok: true, good, units: sold, total: credits(total), price: credits(Math.round(total / sold)) };
  }

  /**
   * `d` buys a copy of a survey of a place from the cheapest offer where it
   * is (the newest survey, at the same price). It can use the copy but not sell it.
   */
  buySurvey(d: Drone, place: unknown, max?: unknown): Done {
    if (!whole(place)) return { why: `there is no place ${JSON.stringify(place)}` };
    const limit = this.limit(max, Infinity);
    if (typeof limit !== 'number') return limit;
    const have = d.knowledge.get(place);
    const offers = this.book(d.place!, 'sell', 'survey', d.id).filter(o => o.place === place);
    if (!offers.length) return { why: 'nobody here is selling a survey of that place' };
    const newer = offers.filter(o => !have || this.host.drones[o.drone].knowledge.get(place)!.time > have.time);
    if (!newer.length) return { why: 'it already knows that place as recently as any survey offered here' };
    const time = (o: Order) => this.host.drones[o.drone].knowledge.get(place)!.time;
    newer.sort((a, b) => a.cents - b.cents || time(b) - time(a) || a.posted - b.posted || a.id - b.id);
    const o = newer[0];
    if (o.cents > limit) return { why: `nobody here sells that survey for ${credits(limit).toFixed(2)} or less: the lowest price is ${credits(o.cents).toFixed(2)}` };
    if (d.cents < o.cents) return { why: `it has only ${credits(d.cents).toFixed(2)} credits` };
    const seller = this.host.drones[o.drone], theirs = seller.knowledge.get(place)!;
    d.knowledge.set(place, { ...theirs, deposits: theirs.deposits.map(x => ({ ...x })) });
    this.pay(d, seller, o.cents);
    this.stats.surveysSold++;
    this.onTrade?.({ time: this.host.time, place: d.place!, good: 'survey', units: 1, cents: o.cents, buyer: d.id, seller: seller.id, how: 'survey', survey: place, order: o.id });
    this.host.note('survey sold', seller.id, `drone ${seller.id} sold its survey of ${this.host.placeName?.(place) ?? `place ${place}`} to drone ${d.id} for ${credits(o.cents).toFixed(2)}`);
    return { ok: true, survey: place, time: theirs.time, price: credits(o.cents) };
  }

  /** A price limit in hundredths (`fallback` when there is none) */
  private limit(price: unknown, fallback: number): number | { why: string } {
    if (price === undefined || price === null) return fallback;
    const c = cents(price);
    return c >= 0 ? c : { why: 'the price limit must be a number, 0 or more' };
  }

  private trade(seller: Drone, buyer: Drone, good: Good, n: number, c: number, order: number): void {
    seller.take(good, n);
    buyer.add(good, n);
    this.pay(buyer, seller, c * n);
    this.stats.trades++;
    this.stats.traded[good] = (this.stats.traded[good] ?? 0) + n;
    this.stats.value[good] = (this.stats.value[good] ?? 0) + c * n;
    this.stats.lastPrice[good] = c;
    this.remember(buyer.place!, good, n, c);
    const o = this.orders.get(order);
    if (o) o.filled = this.host.time;
    this.onTrade?.({ time: this.host.time, place: buyer.place!, good, units: n, cents: c, buyer: buyer.id, seller: seller.id, how: 'market', order });
  }

  private remember(place: number, good: Good, units: number, c: number): void {
    let list = this.history.get(place);
    if (!list) this.history.set(place, list = []);
    list.push({ time: this.host.time, good, units, cents: c });
    this.prune(list);
    let byGood = this.bars.get(place);
    if (!byGood) this.bars.set(place, byGood = new Map());
    let b = byGood.get(good);
    if (!b) byGood.set(good, b = { days: [], weeks: [] });
    const day = Math.floor(this.host.time / 1440);
    addToBar(b.days, day, units, c);
    addToBar(b.weeks, day - day % 7, units, c);
    while (b.days.length && b.days[0].day <= day - DAY_BARS) b.days.shift();
    this.touched.set(`${place}:${good}`, ++this.changes);
  }

  /** A good's day bars (the last DAY_BARS days) and week bars (the whole run) at a place, oldest first */
  barsAt(place: number, good: Good): { days: readonly Bar[]; weeks: readonly Bar[] } {
    const b = this.bars.get(place)?.get(good);
    if (!b) return { days: [], weeks: [] };
    const today = Math.floor(this.host.time / 1440);
    while (b.days.length && b.days[0].day <= today - DAY_BARS) b.days.shift();
    return b;
  }

  /** The places and goods whose bars changed after change number `since` (see `changes`) */
  changedSince(since: number): [number, Good][] {
    const out: [number, Good][] = [];
    for (const [k, n] of this.touched) if (n > since) { const i = k.indexOf(':'); out.push([+k.slice(0, i), k.slice(i + 1) as Good]); }
    return out;
  }

  /** The best bid and offer for each good at a place (surveys left out) */
  quotesAt(place: number): Partial<Record<Good, Quote>> {
    const out: Partial<Record<Good, Quote>> = {};
    for (const owner of this.host.dronesAt(place))
      for (const o of this.ordersOf(owner.id)) {
        if (o.good === 'survey') continue;
        const units = this.available(o);
        if (units <= 0) continue;
        const q = out[o.good] ??= {};
        if (o.side === 'sell') {
          if (q.ask === undefined || o.cents < q.ask) { q.ask = o.cents; q.askUnits = units; }
          else if (o.cents === q.ask) q.askUnits! += units;
        } else {
          if (q.bid === undefined || o.cents > q.bid) { q.bid = o.cents; q.bidUnits = units; }
          else if (o.cents === q.bid) q.bidUnits! += units;
        }
      }
    return out;
  }

  /** Each good's book at a place, for the run's history: best bid and ask, and all the units offered and wanted */
  depthAt(place: number): Partial<Record<Good, Depth>> {
    const out: Partial<Record<Good, Depth>> = {};
    for (const owner of this.host.dronesAt(place))
      for (const o of this.ordersOf(owner.id)) {
        if (o.good === 'survey') continue;
        const units = this.available(o);
        if (units <= 0) continue;
        const q = out[o.good] ??= { offered: 0, wanted: 0 };
        // The best price, and the units at it
        if (o.side === 'sell') {
          q.offered += units;
          if (q.ask === undefined || o.cents < q.ask) { q.ask = o.cents; q.askUnits = units; } else if (o.cents === q.ask) q.askUnits! += units;
        } else {
          q.wanted += units;
          if (q.bid === undefined || o.cents > q.bid) { q.bid = o.cents; q.bidUnits = units; } else if (o.cents === q.bid) q.bidUnits! += units;
        }
      }
    return out;
  }

  private prune(list: TradeRecord[]): void {
    const since = this.host.time - HISTORY_MINUTES;
    let i = 0;
    while (i < list.length && list[i].time <= since) i++;
    if (i) list.splice(0, i);
  }

  /** A place's trades over the last game day, oldest first */
  tradesAt(place: number): readonly TradeRecord[] {
    const list = this.history.get(place);
    if (!list) return [];
    this.prune(list);
    return list;
  }

  private pay(from: Drone, to: Drone, c: number): void {
    from.cents -= c;
    to.cents += c;
    this.counted(from, to, c);
  }

  /** Counts a payment in the market's volume, overall and by fleet */
  private counted(buyer: Drone, seller: Drone, c: number): void {
    const s = this.stats;
    s.volume += c;
    s.byFleet[buyer.fleet] = (s.byFleet[buyer.fleet] ?? 0) + c;
    s.byFleet[seller.fleet] = (s.byFleet[seller.fleet] ?? 0) + c;
    if (buyer.fleet !== seller.fleet) s.between += c;
  }

  // ---- Contracts ----------------------------------------------------------

  postContract(d: Drone, good: unknown, units: unknown, price: unknown, days: unknown, deposit: unknown = 0): Done {
    if (!isGood(good)) return { why: `${JSON.stringify(good)} isn't a good` };
    if (!whole(units) || units < 1) return { why: 'units must be a whole number, at least 1' };
    const c = cents(price), dep = cents(deposit);
    if (!(c >= 0)) return { why: 'the price must be a number, 0 or more' };
    if (!(dep >= 0)) return { why: 'the deposit must be a number, 0 or more' };
    if (!(typeof days === 'number' && days > 0)) return { why: 'days must be a number above 0' };
    if (d.cents < c * units) return { why: `it has only ${credits(d.cents).toFixed(2)} credits: the contract holds ${credits(c * units).toFixed(2)}` };
    d.cents -= c * units;
    const k: Contract = { id: this.nextContract++, buyer: d.id, place: d.place!, good, units, cents: c, deposit: dep,
      due: this.host.time + Math.round(days * 1440), seller: null, delivered: 0, escrow: c * units, depositHeld: 0,
      posted: this.host.time, outcome: null };
    this.contracts.set(k.id, k);
    this.join(d.id, k);
    this.stats.contracts.posted++;
    return { ok: true, contract: k.id };
  }

  /**
   * `d` takes the best-paying open contract for a good where it is, paying at
   * least `min` a unit, putting up its deposit. It can't choose whose.
   */
  takeContract(d: Drone, good: unknown, min?: unknown): Done {
    if (!isGood(good)) return { why: `${JSON.stringify(good)} isn't a good` };
    const limit = this.limit(min, 0);
    if (typeof limit !== 'number') return limit;
    const open = this.openAt(d.place!).filter(k => k.good === good && k.buyer !== d.id);
    if (!open.length) return { why: `there is no open contract for ${good} here` };
    if (open[0].cents < limit) return { why: `no contract here pays ${credits(limit).toFixed(2)} or more for ${good}: the best pays ${credits(open[0].cents).toFixed(2)}` };
    const k = open.find(k => k.cents >= limit && k.deposit <= d.cents);
    if (!k) return { why: `it has only ${credits(d.cents).toFixed(2)} credits, too little for the deposit` };
    d.cents -= k.deposit;
    k.depositHeld = k.deposit;
    k.seller = d.id;
    this.join(d.id, k);
    return { ok: true, contract: k.id, units: k.units, price: credits(k.cents), deposit: credits(k.deposit), dueIn: (k.due - this.host.time) / 1440 };
  }

  /** Open contracts posted where a place is that nobody has taken: best-paying first, then the earliest due */
  openAt(place: number): Contract[] {
    const out = [];
    for (const k of this.contracts.values())
      if (!k.outcome && k.seller === null && k.place === place && k.due > this.host.time) out.push(k);
    return out.sort((a, b) => b.cents - a.cents || a.due - b.due || a.id - b.id);
  }

  deliver(d: Drone, id: unknown, n: unknown): Done {
    const k = this.contracts.get(id as number);
    if (!k || k.outcome || k.seller !== d.id) return { why: 'it has taken no open contract with that number' };
    if (d.place !== k.place) return { why: 'the contract is delivered where it was posted' };
    const buyer = this.host.drones[k.buyer];
    if (buyer.place !== k.place) return { why: 'the buyer is not here to take delivery' };
    const left = k.units - k.delivered;
    const m = n === undefined ? Math.min(left, d.has(k.good)) : n;
    if (!whole(m) || m < 1) return { why: 'the number must be a whole number, at least 1' };
    if (m > left) return { why: `only ${left} are left to deliver` };
    if (d.has(k.good) < m) return { why: `it has only ${d.has(k.good)} ${k.good}` };
    if (buyer.holdFree < GOODS[k.good].bulk * m) return { why: 'the buyer has no room for them' };
    d.take(k.good, m);
    buyer.add(k.good, m);
    k.delivered += m;
    k.escrow -= k.cents * m;
    d.cents += k.cents * m;
    this.counted(buyer, d, k.cents * m);
    this.stats.traded[k.good] = (this.stats.traded[k.good] ?? 0) + m;
    this.stats.value[k.good] = (this.stats.value[k.good] ?? 0) + k.cents * m;
    this.stats.lastPrice[k.good] = k.cents;
    this.remember(k.place, k.good, m, k.cents);
    this.onTrade?.({ time: this.host.time, place: k.place, good: k.good, units: m, cents: k.cents, buyer: buyer.id, seller: d.id, how: 'contract' });
    if (k.delivered === k.units) this.settle(k);
    return { ok: true, contract: k.id, delivered: m, left: k.units - k.delivered };
  }

  cancelContract(d: Drone, id: unknown): Done {
    const k = this.contracts.get(id as number);
    if (!k || k.outcome) return { why: 'there is no open contract with that number' };
    if (k.buyer === d.id && k.seller === null) { this.settle(k, 'cancelled'); return { ok: true }; }
    // The seller gives up: settled as if due now
    if (k.seller === d.id) { this.settle(k); return { ok: true }; }
    return { why: k.buyer === d.id ? 'a contract someone has taken can only be given up by its seller' : 'it is not part of that contract' };
  }

  /**
   * Each game hour, the standing orders. First the self-adjusting ones (#53)
   * move: RULES.adjustStep each game day, toward the other side after a day
   * one didn't trade (an offer down to its floor, a bid up to its cap) and
   * away after a day it did. Then orders that cross are matched: an order
   * that meets the best order on the other side where its drone is trades at
   * that order's price, as if its drone had bought or sold. The newest order
   * goes first, so an order that was there first trades at its own price.
   * Without this, an offer and a bid could cross for good: an offer posted
   * before its drone had anything to sell, or a bid posted before its drone
   * could pay, meets the other side later, when neither drone is buying or
   * selling.
   */
  /** Whether any standing order is open, to be matched on the hour */
  adjusting(): boolean {
    for (const o of this.orders.values()) if (o.good !== 'survey') return true;
    return false;
  }

  adjust(time: number): void {
    const hour = Math.floor(time / 60);
    if (hour === this.adjustedHour) return;
    this.adjustedHour = hour;
    for (const o of this.orders.values()) {
      if (o.limit === undefined || o.good === 'survey') continue;
      if (this.host.drones[o.drone].place === null) continue;
      const sell = o.side === 'sell';
      while (time - o.moved! >= MINUTES_A_DAY) {
        const traded = o.filled !== undefined && o.filled > o.moved!;
        const toward = sell ? !traded : traded;
        const step = Math.max(1, Math.round(o.cents * RULES.adjustStep));
        o.cents = toward ? o.cents - step : o.cents + step;
        o.cents = sell ? Math.max(o.limit, o.cents) : Math.min(o.limit, Math.max(0, o.cents));
        o.moved! += MINUTES_A_DAY;
      }
    }
    const newest = [...this.orders.values()].filter(o => o.good !== 'survey')
      .sort((a, b) => b.posted - a.posted || b.id - a.id);
    for (const o of newest) {
      if (!this.orders.has(o.id)) continue;
      const d = this.host.drones[o.drone];
      if (d.place === null || this.available(o) <= 0) continue;
      const sell = o.side === 'sell';
      const good = o.good as Good;
      const other = this.book(d.place, sell ? 'buy' : 'sell', good, d.id)[0];
      if (!other || (sell ? other.cents < o.cents : other.cents > o.cents)) continue;
      const r = sell ? this.sell(d, good, this.available(o), credits(o.cents)) : this.buy(d, good, this.available(o), credits(o.cents));
      if ('ok' in r) o.filled = this.host.time;
    }
  }

  /** Settles every contract due by `time` */
  settleDue(time: number): void {
    for (const k of this.contracts.values()) if (!k.outcome && k.due <= time) this.settle(k);
  }

  private settle(k: Contract, outcome?: Outcome): void {
    const buyer = this.host.drones[k.buyer];
    if (k.seller === null) {
      buyer.cents += k.escrow;
      k.outcome = outcome ?? 'expired';
    } else {
      const seller = this.host.drones[k.seller];
      const short = k.units - k.delivered;
      const forfeit = Math.floor(k.depositHeld * short / k.units);
      buyer.cents += k.escrow + forfeit;
      seller.cents += k.depositHeld - forfeit;
      k.outcome = short === 0 ? 'kept' : 'broken';
    }
    k.escrow = 0;
    k.depositHeld = 0;
    this.stats.contracts[k.outcome]++;
    this.parties.get(k.buyer)?.delete(k);
    if (k.seller !== null) {
      this.parties.get(k.seller)?.delete(k);
      const r = this.record(k.seller);
      if (k.outcome === 'kept') r.kept++; else r.broken++;
      this.records.set(k.seller, r);
    }
    if (k.seller !== null) this.host.note('contract', k.seller, `contract ${k.id} for ${k.units} ${k.good}: ${k.outcome} (${k.delivered} delivered)`);
  }

  /** A drone's record as a seller on contracts: kept and broken */
  record(drone: number): { kept: number; broken: number } {
    return { ...(this.records.get(drone) ?? { kept: 0, broken: 0 }) };
  }

  /** A drone's open contracts, as buyer or seller */
  contractsOf(drone: number): Iterable<Contract> {
    return this.parties.get(drone)?.values() ?? [];
  }

  private join(drone: number, k: Contract): void {
    let set = this.parties.get(drone);
    if (!set) this.parties.set(drone, set = new Set());
    set.add(k);
  }

  /** Open contracts where a place is that nobody has taken, best-paying first; not whose they are */
  contractsAt(place: number, viewer?: number): { good: Good; units: number; price: number; deposit: number; dueIn: number; mine: boolean; id?: number }[] {
    return this.openAt(place).map(k => {
      const v: { good: Good; units: number; price: number; deposit: number; dueIn: number; mine: boolean; id?: number } =
        { good: k.good, units: k.units, price: credits(k.cents), deposit: credits(k.deposit), dueIn: (k.due - this.host.time) / 1440, mine: k.buyer === viewer };
      if (v.mine) v.id = k.id;
      return v;
    });
  }
}

function addToBar(list: Bar[], day: number, units: number, c: number): void {
  let b = list[list.length - 1];
  if (!b || b.day !== day) list.push(b = { day, units: 0, value: 0, low: c, high: c, first: c, last: c });
  b.units += units;
  b.value += units * c;
  if (c < b.low) b.low = c;
  if (c > b.high) b.high = c;
  b.last = c;
}
