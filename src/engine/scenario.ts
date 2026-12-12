// Scenarios: the starting fleet and what it carries, and a suggested length
import type { ModuleType } from './data.ts';

export interface StartingDrone {
  identity: string;
  modules: ModuleType[];
  fuel: number;
  credits: number;
}

/**
 * Solar storms. The first strikes after `everyDays`, then one every half to
 * one and a half times that, at random. A storm strikes one place where drones
 * are (more likely the more drones there). Each module of each drone there,
 * apart from cargo pods, is hit with chance `hit`, losing between damage[0]
 * and damage[1] of its condition, and drones waiting there wake. Storms keep
 * a stalled colony from freezing: damaged modules must be replaced.
 */
export interface Shocks {
  everyDays: number;
  damage: [number, number];
  hit: number;
}

export interface Scenario {
  name: string;
  fleet: StartingDrone[];
  /** Suggested run length, in game days; the player chooses */
  days: number;
  /** Solar storms (none if left out) */
  shocks?: Shocks;
}

const drone = (identity: string, ...modules: ModuleType[]): StartingDrone =>
  ({ identity, modules: ['engine', ...modules], fuel: 50, credits: 1000 });

/** The gentle default: six drones, each equipped for one part of the economy */
export const FIRST_LANDING: Scenario = {
  name: 'First landing',
  days: 90,
  shocks: { everyDays: 10, damage: [0.05, 0.25], hit: 0.5 },
  fleet: [
    drone('explorer', 'scanner', 'scanner', 'cargo pod'),
    drone('miner', 'mining bot', 'mining bot', 'cargo pod'),
    drone('refiner', 'refinery', 'refinery', 'cargo pod'),
    drone('manufacturer', 'fabricator', 'fabricator', 'cargo pod'),
    drone('assembler', 'assembler', 'cargo pod', 'cargo pod'),
    drone('transporter', 'cargo pod', 'cargo pod', 'cargo pod'),
  ],
};
