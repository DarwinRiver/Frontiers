// Messages between the run screen (the page) and the simulation worker (#7)
import type { GameEvent } from '../engine/sim.ts';
import type { Scorecard } from './score.ts';
import type { DayRow } from './stats.ts';

/** daysPerSecond: game days a real second, or 'max' for as fast as it goes */
export type Speed = number | 'max';

export type ToSim =
  | { type: 'start'; seed: string; days: number; fleets: { name: string; source: string }[]; speed: Speed; storms: boolean }
  | { type: 'speed'; speed: Speed }
  | { type: 'pause'; paused: boolean }
  | { type: 'inspect'; drone: number | null }
  | { type: 'filter'; text: string };

export interface BodyInfo {
  id: number; name: string; kind: string; x: number; y: number; parent?: number;
  ores: string[];
}

export interface WorldView { star: string; arrival: number; bodies: BodyInfo[]; end: number; /** Each fleet's name, in fleet order */ fleets: string[] }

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
  score: Scorecard;
  paused: boolean;
}

export type FromSim =
  | { type: 'world'; world: WorldView }
  | Tick
  | { type: 'done'; ended: string; why?: string; decisions: number; ms: number; stopped: { drone: number; why: string }[];
      /** Each fleet: why its program was stopped, if it was */
      fleets: { why?: string }[] }
  | { type: 'error'; why: string };
