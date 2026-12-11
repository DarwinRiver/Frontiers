// Scenarios: the starting fleet and what it carries, and a suggested length
import type { ModuleType } from './data.ts';

export interface StartingDrone {
  identity: string;
  modules: ModuleType[];
  fuel: number;
  credits: number;
}

export interface Scenario {
  name: string;
  fleet: StartingDrone[];
  /** Suggested run length, in game days; the player chooses */
  days: number;
}

const drone = (identity: string, ...modules: ModuleType[]): StartingDrone =>
  ({ identity, modules: ['engine', ...modules], fuel: 50, credits: 1000 });

/** The gentle default: six drones, each equipped for one part of the economy */
export const FIRST_LANDING: Scenario = {
  name: 'First landing',
  days: 90,
  fleet: [
    drone('explorer', 'scanner', 'scanner', 'cargo pod'),
    drone('miner', 'mining bot', 'mining bot', 'cargo pod'),
    drone('refiner', 'refinery', 'refinery', 'cargo pod'),
    drone('manufacturer', 'fabricator', 'fabricator', 'cargo pod'),
    drone('assembler', 'assembler', 'cargo pod', 'cargo pod'),
    drone('transporter', 'cargo pod', 'cargo pod', 'cargo pod'),
  ],
};
