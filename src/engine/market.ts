// The market (#4): standing orders and contracts, after Ex Machinis's, for a
// closed system with one company.
//
// Standing orders. Each drone has at most one sell order and one buy order
// for each good. A sell order offers a good at a price, keeping some back; a
// buy order bids for a good, up to a holding it wants. An order belongs to
// its drone and is open wherever the drone is (not while it travels), so a
// transporter carries its shop with it. Other drones there fill it, even
// while its owner is busy: `buy` takes from a sell order, `sell` fills a buy
// order. The goods and credits change hands at once. A number is "up to":
// a drone trades as many as it asked for, the order has, its hold takes and
// its credits pay for, and fails only when that is none.
//
// Surveys. A drone may offer a survey it made, and only that. A buyer gets a
// copy, which it can use but never sell; the seller keeps its own.
//
// Contracts. A drone posts a contract to have a good delivered where it is,
// by a due date: the price of all of it goes into escrow. Another drone takes
// it, putting up the deposit the contract asks; only it may deliver. Each
// delivery is paid from the escrow at once. When all is delivered the
// contract is kept and the deposit goes back. On the due date, whatever
// wasn't delivered is broken: the buyer gets that share of the escrow back,
// and that share of the deposit; the seller gets the rest of its deposit.
//
// No gifts: goods, credits and surveys change hands only this way (and when a
// drone builds another and funds it). Escrows and deposits are credits held,
// so the money supply never changes.
import { GOODS, isGood, type Good } from './data.ts';
import type { Drone, Survey } from './drone.ts';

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
  id: number;
  drone: number;
  side: Side;
  good: Good | 'survey';
  place?: number;
  price: number;
  /** How many it would trade now (a survey: 1) */
  units: number;
  mine: boolean;
}

/** What the market needs from the simulation */
export interface MarketHost {
  readonly drones: readonly Drone[];
  readonly time: number;
  note(kind: 'traded' | 'survey sold' | 'contract', drone: number, text: string): void;
}

export interface MarketStats {
  trades: number;
  /** Credits traded, in hundredths (contract deliveries included) */
  volume: number;
  traded: Record<string, number>;
  /** The last price each good traded at, in hundredths */
  lastPrice: Record<string, number>;
  surveysSold: number;
  contracts: Record<Outcome | 'posted', number>;
}

type Done = { ok: true; [k: string]: unknown } | { why: string };

const cents = (credits: unknown): number => typeof credits === 'number' && Number.isFinite(credits) ? Math.round(credits * 100) : NaN;
const credits = (c: number): number => c / 100;
const whole = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n);

export class Market {
  readonly orders = new Map<number, Order>();
  readonly contracts = new Map<number, Contract>();
  readonly stats: MarketStats = { trades: 0, volume: 0, traded: {}, lastPrice: {}, surveysSold: 0,
    contracts: { posted: 0, kept: 0, broken: 0, expired: 0, cancelled: 0 } };
  private nextOrder = 1;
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

  offer(d: Drone, good: unknown, price: unknown, keep: unknown = 0, place?: unknown): Done {
    const c = cents(price);
    if (!(c >= 0)) return { why: 'the price must be a number, 0 or more' };
    if (good === 'survey') {
      if (!whole(place) || !d.knowledge.has(place)) return { why: 'it has no survey of that place' };
      if (d.knowledge.get(place)!.maker !== d.id) return { why: 'only the drone that made a survey may sell it' };
      return this.post(d, 'sell', 'survey', c, 0, 0, place);
    }
    if (!isGood(good)) return { why: `${JSON.stringify(good)} isn't a good` };
    if (!whole(keep) || keep < 0) return { why: 'keep must be a whole number, 0 or more' };
    return this.post(d, 'sell', good, c, keep, 0);
  }

  bid(d: Drone, good: unknown, price: unknown, want: unknown): Done {
    const c = cents(price);
    if (!(c >= 0)) return { why: 'the price must be a number, 0 or more' };
    if (!isGood(good)) return { why: `${JSON.stringify(good)} isn't a good (surveys are bought from offers)` };
    if (!whole(want) || want < 1) return { why: 'want must be a whole number, at least 1' };
    return this.post(d, 'buy', good, c, 0, want);
  }

  private post(d: Drone, side: Side, good: Good | 'survey', c: number, keep: number, want: number, place?: number): Done {
    // One order a drone for each good and side (and survey place): posting again changes it
    for (const o of this.orders.values())
      if (o.drone === d.id && o.side === side && o.good === good && o.place === place) {
        Object.assign(o, { cents: c, keep, want, posted: this.host.time });
        return { ok: true, order: o.id };
      }
    const o: Order = { id: this.nextOrder++, drone: d.id, side, good, cents: c, keep, want, posted: this.host.time };
    if (place !== undefined) o.place = place;
    this.orders.set(o.id, o);
    return { ok: true, order: o.id };
  }

  cancel(d: Drone, id: unknown): Done {
    const o = this.orders.get(id as number);
    if (!o || o.drone !== d.id) return { why: 'it has no such order' };
    this.orders.delete(o.id);
    return { ok: true };
  }

  /** How many an order would trade now */
  available(o: Order): number {
    const owner = this.host.drones[o.drone];
    if (o.good === 'survey') return 1;
    if (o.side === 'sell') return Math.max(0, owner.has(o.good) - o.keep);
    const room = Math.floor(owner.holdFree / GOODS[o.good].bulk);
    const afford = o.cents > 0 ? Math.floor(owner.cents / o.cents) : Infinity;
    return Math.max(0, Math.min(o.want - owner.has(o.good), room, afford));
  }

  /** The orders open where a place is, best first: sell orders cheapest, buy orders dearest */
  ordersAt(place: number, viewer?: number): OrderView[] {
    const out: OrderView[] = [];
    for (const o of this.orders.values()) {
      const owner = this.host.drones[o.drone];
      if (owner.place !== place) continue;
      const units = this.available(o);
      if (units <= 0) continue;
      const v: OrderView = { id: o.id, drone: o.drone, side: o.side, good: o.good, price: credits(o.cents), units, mine: o.drone === viewer };
      if (o.place !== undefined) v.place = o.place;
      out.push(v);
    }
    return out.sort((a, b) => a.side === b.side ? (a.side === 'sell' ? a.price - b.price : b.price - a.price) || a.id - b.id : a.side === 'sell' ? -1 : 1);
  }

  /** `d` buys n from a sell order where it is (a survey: one copy) */
  buy(d: Drone, id: unknown, n: unknown): Done {
    const o = this.openOrder(d, id, 'sell');
    if ('why' in o) return o;
    const seller = this.host.drones[o.drone];
    if (o.good === 'survey') {
      const have = d.knowledge.get(o.place!), theirs = seller.knowledge.get(o.place!)!;
      if (theirs.maker !== seller.id) return { why: 'that survey is no longer its maker\'s to sell' };
      if (have && have.time >= theirs.time) return { why: 'it already knows that place as recently' };
      if (d.cents < o.cents) return { why: `it has only ${credits(d.cents).toFixed(2)} credits` };
      // A copy the buyer can use but not sell (its maker stays the seller)
      const copy: Survey = { ...theirs, deposits: theirs.deposits.map(x => ({ ...x })) };
      d.knowledge.set(o.place!, copy);
      this.pay(d, seller, o.cents);
      this.stats.surveysSold++;
      this.host.note('survey sold', seller.id, `drone ${seller.id} sold its survey of place ${o.place} to drone ${d.id} for ${credits(o.cents).toFixed(2)}`);
      return { ok: true, survey: o.place, price: credits(o.cents) };
    }
    const good = o.good;
    // Up to n: as many as the order has, the hold takes and the credits pay for
    const k = this.count(n, [
      [this.available(o), 'that order has nothing to trade now'],
      [Math.floor(d.holdFree / GOODS[good].bulk), `its hold has no room for ${good}`],
      [o.cents > 0 ? Math.floor(d.cents / o.cents) : Infinity, `it has only ${credits(d.cents).toFixed(2)} credits`],
    ]);
    if (typeof k !== 'number') return k;
    return this.trade(seller, d, good, k, o.cents);
  }

  /** `d` sells n into a buy order where it is */
  sell(d: Drone, id: unknown, n: unknown): Done {
    const o = this.openOrder(d, id, 'buy');
    if ('why' in o) return o;
    const good = o.good as Good;
    // Up to n: as many as the order wants and the drone has
    const k = this.count(n, [
      [this.available(o), 'that order has nothing to trade now'],
      [d.has(good), `it has no ${good}`],
    ]);
    if (typeof k !== 'number') return k;
    return this.trade(d, this.host.drones[o.drone], good, k, o.cents);
  }

  private openOrder(d: Drone, id: unknown, side: Side): Order | { why: string } {
    const o = this.orders.get(id as number);
    if (!o || o.side !== side) return { why: `there is no ${side} order ${JSON.stringify(id)}` };
    if (o.drone === d.id) return { why: 'that is its own order' };
    if (this.host.drones[o.drone].place !== d.place) return { why: 'that order is not where it is' };
    return o;
  }

  /** Up to n (all there is, if n is left out), within each limit; the first limit at 0 says why not */
  private count(n: unknown, limits: [number, string][]): number | { why: string } {
    if (n !== undefined && (!whole(n) || n < 1)) return { why: 'the number must be a whole number, at least 1' };
    let k = n === undefined ? Infinity : n;
    for (const [limit, why] of limits) {
      if (limit <= 0) return { why };
      k = Math.min(k, limit);
    }
    return k;
  }

  private trade(seller: Drone, buyer: Drone, good: Good, n: number, c: number): Done {
    seller.take(good, n);
    buyer.add(good, n);
    this.pay(buyer, seller, c * n);
    this.stats.trades++;
    this.stats.traded[good] = (this.stats.traded[good] ?? 0) + n;
    this.stats.lastPrice[good] = c;
    return { ok: true, good, units: n, price: credits(c), total: credits(c * n) };
  }

  private pay(from: Drone, to: Drone, c: number): void {
    from.cents -= c;
    to.cents += c;
    this.stats.volume += c;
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
    this.stats.contracts.posted++;
    return { ok: true, contract: k.id };
  }

  takeContract(d: Drone, id: unknown): Done {
    const k = this.contracts.get(id as number);
    if (!k || k.outcome || k.seller !== null || k.due <= this.host.time) return { why: 'there is no open contract to take with that number' };
    if (k.buyer === d.id) return { why: 'that is its own contract' };
    if (d.place !== k.place) return { why: 'contracts are taken where they are posted' };
    if (d.cents < k.deposit) return { why: `the deposit is ${credits(k.deposit).toFixed(2)}; it has ${credits(d.cents).toFixed(2)}` };
    d.cents -= k.deposit;
    k.depositHeld = k.deposit;
    k.seller = d.id;
    return { ok: true, contract: k.id };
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
    this.stats.volume += k.cents * m;
    this.stats.traded[k.good] = (this.stats.traded[k.good] ?? 0) + m;
    this.stats.lastPrice[k.good] = k.cents;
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
    if (k.seller !== null) this.host.note('contract', k.seller, `contract ${k.id} for ${k.units} ${k.good}: ${k.outcome} (${k.delivered} delivered)`);
  }

  /** A drone's record as a seller on contracts: kept and broken */
  record(drone: number): { kept: number; broken: number } {
    let kept = 0, broken = 0;
    for (const k of this.contracts.values()) if (k.seller === drone) { if (k.outcome === 'kept') kept++; else if (k.outcome === 'broken') broken++; }
    return { kept, broken };
  }

  /** Open contracts where a place is that nobody has taken, best price first */
  contractsAt(place: number): (Pick<Contract, 'id' | 'buyer' | 'good' | 'units'> & { price: number; deposit: number; dueIn: number })[] {
    const out = [];
    for (const k of this.contracts.values())
      if (!k.outcome && k.seller === null && k.place === place && k.due > this.host.time)
        out.push({ id: k.id, buyer: k.buyer, good: k.good, units: k.units, price: credits(k.cents), deposit: credits(k.deposit),
          dueIn: (k.due - this.host.time) / 1440 });
    return out.sort((a, b) => b.price - a.price || a.id - b.id);
  }
}
