// Messages between the run screen (the page) and the simulation worker (#7)
import type { GameEvent } from '../engine/sim.ts';
import type { Scorecard } from './score.ts';
import type { Finding } from './findings.ts';
import type { Activity, DroneHistoryDay, Flow, InactionDay, MarketDay, WaitAnswer, WaitQuery, WaitRow } from './history.ts';
import type { DayRow } from './stats.ts';

/** daysPerSecond: game days a real second, or 'max' for as fast as it goes */
export type Speed = number | 'max';

/**
 * A change the player made mid-run (a company's code updated, or a card
 * launched as a new company), with the round it was made before: a saved run
 * keeps them, so a replay makes each at the same point
 */
export type RunChange =
  | { round: number; type: 'code'; fleet: number; source: string; /** The company's name from now on, when it changed (a card replaced, or renamed) */ name?: string }
  | { round: number; type: 'add'; name: string; start: string; source: string };

export type ToSim =
  /** days: null for no limit (until the player stops it); changes: a replay's recorded changes */
  | { type: 'start'; seed: string; days: number | null; fleets: { name: string; source: string; start?: string; day?: number }[]; speed: Speed; storms: boolean; changes?: RunChange[]; /** A replay of a run the player stopped: the rounds it had played */ stopRound?: number }
  /** The player stops the run */
  | { type: 'stop' }
  /** A company's code, updated mid-run; with a name, the company is renamed too (its card was replaced, or renamed) */
  | { type: 'code'; fleet: number; source: string; name?: string }
  /** A card launched mid-run, as a new company */
  | { type: 'add'; name: string; start: string; source: string }
  | { type: 'speed'; speed: Speed }
  | { type: 'pause'; paused: boolean }
  | { type: 'inspect'; drone: number | null }
  /** The company whose stats page is open, or null */
  | { type: 'company'; fleet: number | null }
  | { type: 'filter'; text: string; fleet?: number | null }
  /** Look back at the end of a past day (0-based), or null for now (#25) */
  | { type: 'view'; day: number | null }
  /** Follow a good's market at a place over the run, or stop (#25) */
  | { type: 'explore'; place: number; good: string } | { type: 'explore'; place: null }
  /** Which drones the activity chart covers: a fleet, a role, or all */
  | { type: 'activity'; fleet?: number; role?: string }
  /** The latency question to answer */
  | { type: 'waits'; query: WaitQuery };

export interface BodyInfo {
  id: number; name: string; kind: string; x: number; y: number; parent?: number;
  ores: string[];
}

export interface WorldView { /** The system's name: the seed */ system: string; star: string; arrival: number; bodies: BodyInfo[]; end: number; /** Each fleet's name, in fleet order */ fleets: string[] }

export interface Flight { drone: number; role: string; fleet: number; from: number; to: number; progress: number }

/** One line of the drone table */
export interface DroneRow {
  id: number; identity: string; role: string; fleet: number;
  /** Where it is, or where it's going */
  where: string;
  doing: string; hull: number; credits: number;
  /** Its modules' average condition (cargo pods left out), or null with none */
  modules: number | null;
}

export interface DroneDetail extends DroneRow {
  fuel: number; hold: number; holdUsed: number;
  modulesList: { type: string; condition: number }[];
  cargo: Record<string, number>;
  surveys: { place: string; mine: boolean }[];
  record: { kept: number; broken: number };
  logs: { time: number; text: string }[];
  events: GameEvent[];
  /** What it started that day, newest first, and why any failed */
  actions: { time: number; doing: string; why?: string }[];
  /** Its trades that day, newest first: with is the other drone, which drones themselves never learn */
  trades: { time: number; side: 'bought' | 'sold'; good: string; units: number; price: number; with: number; how: string }[];
  /** Everything it has bought and sold, the whole game: units, and credits */
  lifetime: { bought: number; spent: number; sold: number; earned: number; trades: number };
}

/** A company's trading in one good, the whole game so far */
export interface CompanyGood {
  good: string;
  /** Units it bought and the credits it paid; units it sold and the credits it got */
  bought: number; paid: number; sold: number; earned: number;
  /** Units that changed hands between its own drones (in bought and sold too) */
  own: number;
  /** The good's average price in all the colony's trades */
  market: number;
}

/** A company's stats page (#company): its drones and how it trades */
export interface CompanyReport {
  fleet: number;
  /** Its drones, working ones first; worn ones too */
  drones: DroneRow[];
  working: number; launched: number;
  credits: number;
  /** What its working drones held at the end of each day: units of each good (a drone's fitted modules are on its own page) */
  holdings: { day: number; cargo: [string, number][] }[];
  goods: CompanyGood[];
  /** Credits it got from and paid to each company (its own: trades between its drones) */
  partners: { fleet: number; sold: number; bought: number }[];
  /** Its drones' standing orders now */
  orders: { drone: number; side: 'sell' | 'buy'; good: string; place: string; price: number; units: number }[];
  /** Share of the colony's trade, in credits, the whole game */
  share: number;
}

/** A good's market at a place over a day: what traded, and the book at the end of it */
export interface MarketRow {
  place: string; good: string;
  /** Units traded that day, and their average, low and high price */
  units: number; average?: number; low?: number; high?: number;
  /** Best bid and ask, and all units offered and wanted, at the end of the day (now, for today) */
  bid?: number; ask?: number; offered: number; wanted: number;
  /** Units at the best bid and ask */
  bidUnits?: number; askUnits?: number;
}

export interface Totals {
  drones: number; launched: number; trades: number; volume: number; storms: number; surveys: number; money: number;
}

export interface Tick {
  type: 'tick';
  time: number;
  /** Rows of days finished since the last tick */
  rows: DayRow[];
  current: DayRow;
  roles: string[];
  /** Drones at each place: [place, count] */
  here: [number, number][];
  /** Stations at each place: [place, count] */
  stations: [number, number][];
  /** Of the drones at each place, how many are at work (mining, making, trading or surveying): [place, count] */
  busy: [number, number][];
  flights: Flight[];
  /** How many drones are flying (flights lists at most a few hundred) */
  flying: number;
  surveyed: number[];
  events: GameEvent[];
  totals: Totals;
  table: DroneRow[];
  /** Drones that match the table's filter (the table shows the first few hundred) */
  tableTotal: number;
  inspect: DroneDetail | null;
  /** The company whose stats page is open */
  company: CompanyReport | null;
  score: Scorecard;
  /** The past day being looked at, or null for now: the map, tiles, table, inspector and market show that day */
  viewing: number | null;
  /** Looking back: the events up to the end of the day being looked at, oldest first (at most a few hundred, trades left out) */
  pastEvents?: GameEvent[];
  /** Days that have ended, which can be looked at */
  daysEnded: number;
  market: MarketRow[];
  /** The market being explored, day by day, and the places and goods there are to choose from */
  explorer: { place: number; good: string; days: MarketDay[]; flows: Flow[] } | null;
  markets: { place: number; good: string }[];
  /** How many of each good exist now, in working drones' holds and fitted as modules */
  stock: Record<string, number>;
  /** Goods made, and ores mined, over the whole run */
  made: Record<string, number>;
  mined: Record<string, number>;
  /** Goods made or mined in the last 3 days (to the viewed day's end, or now) */
  active: string[];
  /** The inspected drone over the run, day by day (#25) */
  droneHistory: { id: number; days: DroneHistoryDay[] } | null;
  /** What the drones did each day: the average number at each activity */
  activity: { day: number; drones: Partial<Record<Activity, number>> }[];
  /** Drones inactive all day, by how many days in a row; for the same drones as the activity chart */
  inaction: InactionDay[];
  /** The answer to the latency question being asked */
  waits: WaitAnswer;
  /** Every kind of wait at a glance */
  waitOverview: WaitRow[];
  /** What went wrong: likely causes of a stall, from the days that have ended (#25) */
  findings: Finding[];
  paused: boolean;
  /** Looking back is open (the game is paused or over): past days, the explorers, what went wrong and wait times are filled in only then */
  review: boolean;
}

export type FromSim =
  | { type: 'world'; world: WorldView }
  | Tick
  | { type: 'done'; /** Rounds played */ rounds: number; ended: string; why?: string; decisions: number; ms: number; stopped: { drone: number; why: string }[];
      /** Each fleet: why its program was stopped, if it was */
      fleets: { why?: string }[] }
  /** A change the player asked for: made (with the company it changed or added), or why not */
  | { type: 'changed'; change: RunChange; fleet?: number; why?: string }
  | { type: 'error'; why: string };
