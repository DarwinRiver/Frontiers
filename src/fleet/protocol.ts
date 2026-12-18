// What the host (the simulation's side) and the fleet worker say to each
// other (#5). Each round the host sends one batch: the drones woken, each
// with its result and what it can see, and the order books where they are,
// sent once for each place. The worker replies with each drone's next action.
// A round is sent as JSON text: for many small objects that is several times
// faster than the structured clone postMessage would otherwise make.
import type { Action, Result } from '../engine/sim.ts';
import type { InstalledModule, Survey } from '../engine/drone.ts';
import type { BodyKind } from '../engine/world.ts';

/** Sent once: what every drone knows of the system and the rules */
export interface WorldInfo {
  seed: string;
  star: string;
  arrival: number;
  bodies: { id: number; name: string; kind: BodyKind; x: number; y: number; parent?: number }[];
  goods: Record<string, { tier: number; bulk: number; kind: string }>;
  recipes: Record<string, unknown>;
  rules: Record<string, number>;
  /** The run's length, in game days */
  days: number;
}

/** A drone's own state when it wakes */
export interface DroneState {
  id: number;
  identity: string;
  place: number;
  /** Game minutes since arrival */
  time: number;
  fuel: number;
  credits: number;
  hold: number;
  holdFree: number;
  cargo: Record<string, number>;
  /** The hull's condition: 1 new, 0 worn out (everything it does is scaled by it) */
  hull: number;
  /** A station: 8 slots, a big hold, no engine (left out for a drone) */
  station?: boolean;
  /** A big drone, launched from a hull kit II: 6 slots, a bigger hold, a longer-lasting hull (left out otherwise) */
  big?: boolean;
  /** How many modules it can fit: 4, 6 for a big drone, 8 for a station */
  slots: number;
  /** Left out when unchanged since it last woke */
  modules?: InstalledModule[];
  record?: { kept: number; broken: number };
}

/** An order in a place's book, as anyone sees it: not whose it is */
export interface BookEntry {
  side: 'sell' | 'buy';
  good: string;
  /** For a survey: the place it covers */
  place?: number;
  price: number;
  units: number;
}

/** An open contract in a place's list, as anyone sees it */
export interface ContractEntry {
  good: string;
  units: number;
  price: number;
  deposit: number;
  dueIn: number;
}

/** A trade at a place, as anyone there sees it: not who traded */
export interface TradeEntry {
  good: string;
  units: number;
  price: number;
  /** Game minutes since it happened */
  ago: number;
}

export interface PlaceView {
  orders: BookEntry[];
  contracts: ContractEntry[];
  /** Trades there over the last game day, newest first (at most 20 a good) */
  trades?: TradeEntry[];
}

/** One of the drone's own orders */
export interface OwnOrder {
  id: number;
  side: 'sell' | 'buy';
  good: string;
  place?: number;
  price: number;
  keep: number;
  want: number;
  /** How many it would trade now */
  units: number;
  /** A self-adjusting offer's floor, or bid's cap */
  floor?: number;
  cap?: number;
}

/** One of the drone's own open contracts */
export interface OwnContract {
  id: number;
  role: 'buyer' | 'seller';
  good: string;
  place: number;
  units: number;
  delivered: number;
  price: number;
  deposit: number;
  dueIn: number;
  taken: boolean;
}

export interface WakeView {
  result: Result;
  state: DroneState;
  // Each list is left out when empty
  /** Which entries of its place's book and contract list are its own */
  ownOrders?: number[];
  ownContracts?: number[];
  orders?: OwnOrder[];
  contracts?: OwnContract[];
  /** Every survey it knows, when that has changed since it last woke */
  surveys?: Survey[];
}

export type ToWorker =
  | { type: 'init'; source: string; seed: number; world: WorldInfo; running?: SharedArrayBuffer; /** The identities of the fleet's starting drones, whose functions the program must have */ starting?: string[] }
  | Round
  /** A Round, as JSON */
  | string;

/** A summary of a good's trades at a place over a day or a week */
export interface BarView {
  /** The game day it starts on */
  day: number;
  units: number;
  /** The average price, weighted by units */
  average: number;
  low: number;
  high: number;
  first: number;
  last: number;
}

/** The best prices for a good at a place, and how many are offered or wanted at them */
export interface QuoteView {
  bid?: number;
  bidUnits?: number;
  ask?: number;
  askUnits?: number;
}

/** What changed in the markets everywhere since the last round */
export interface MarketNews {
  /** Bars that changed: [place, good, 'day' or 'week', bar] */
  bars?: [number, string, 'day' | 'week', BarView][];
  /** Each place whose quotes changed, with all its quotes */
  quotes?: Record<number, Record<string, QuoteView>>;
  /** When the quotes everywhere were last brought up to date (every game hour) */
  quoted?: number;
}

export interface Round { type: 'round'; time: number; places: Record<number, PlaceView>; wakes: WakeView[]; market?: MarketNews }

export type FromWorker =
  | { type: 'ready'; error?: string }
  | { type: 'actions'; actions: (Action | null)[]; logs: [number, string][]; errors: [number, string][] };
