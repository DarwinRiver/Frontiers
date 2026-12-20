import { MAX_FLEETS } from '../engine/sim.ts';
import type { RunChange } from './protocol.ts';
// A saved run (#25): everything needed to play the same run again. The game
// is deterministic, so a run is saved as its recipe (scenario, seed, length,
// storms and each fleet's program) and its result, not as its history: the
// file stays small, and opening it replays the run and rebuilds the history
// for the explorers. If the game has changed since, the replay may differ,
// which the saved result shows.

export const RUN_FORMAT = 'frontiers-run';

export interface RunFile {
  format: typeof RUN_FORMAT;
  version: 1;
  /** The build of the game it was played with */
  game: string;
  /** When it was saved (ISO time) */
  saved: string;
  scenario: string;
  seed: string;
  /** Its length in days; null: no limit (it ran until the player stopped it) */
  days: number | null;
  storms: boolean;
  /** The companies of the deck, in order (#62); one with no start is a whole starting fleet, as runs saved before decks were */
  fleets: { name: string; source: string; start?: string; day?: number }[];
  /** Changes the player made while it played (code updated, cards launched), by round: a replay makes them again */
  changes?: RunChange[];
  /** The player stopped it after this many rounds: a replay stops there too */
  stopRound?: number;
  /** How it ended, to check a replay against */
  result?: { points: number; ended: string; drones: number; trades: number };
}

/** Reads a run file, or says what's wrong with it */
export function parseRunFile(text: string): RunFile | { why: string } {
  let data: unknown;
  try { data = JSON.parse(text); } catch { return { why: 'it isn\'t a saved run (not JSON)' }; }
  const r = data as Partial<RunFile>;
  if (!r || typeof r !== 'object' || r.format !== RUN_FORMAT) return { why: 'it isn\'t a saved Frontiers run' };
  if (r.version !== 1) return { why: `it was saved by a newer version of the game (format ${String(r.version)})` };
  if (typeof r.seed !== 'string' || !(r.days === null || (typeof r.days === 'number' && r.days >= 1 && r.days <= 3650)) || typeof r.storms !== 'boolean')
    return { why: 'its seed, length or storms are missing' };
  if (r.changes !== undefined && !(Array.isArray(r.changes) && r.changes.every(c => c && Number.isInteger(c.round) && c.round >= 0 && typeof c.source === 'string'
    && (c.type === 'code' ? Number.isInteger(c.fleet) && (c.name === undefined || typeof c.name === 'string') : c.type === 'add' && typeof c.name === 'string' && typeof c.start === 'string'))))
    return { why: 'its changes made during play are unreadable' };
  if (r.stopRound !== undefined && !(Number.isInteger(r.stopRound) && r.stopRound >= 0)) return { why: 'the round it was stopped at is unreadable' };
  if (!Array.isArray(r.fleets) || !r.fleets.length || r.fleets.length > MAX_FLEETS ||
    !r.fleets.every(f => f && typeof f.name === 'string' && typeof f.source === 'string'
      && (f.start === undefined || typeof f.start === 'string') && (f.day === undefined || (Number.isInteger(f.day) && f.day >= 0))))
    return { why: `its companies are missing or not 1 to ${MAX_FLEETS}` };
  return { ...r, scenario: typeof r.scenario === 'string' ? r.scenario : 'first-landing', game: String(r.game ?? '?'), saved: String(r.saved ?? '') } as RunFile;
}

/** A file name for a run: frontiers-<fleets>-seed-<seed>-<days>d.json */
export function runFileName(r: RunFile): string {
  const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'fleet';
  return `frontiers-${r.fleets.map(f => slug(f.name)).join('-vs-')}-seed-${slug(r.seed)}-${r.days === null ? 'open' : `${r.days}d`}.json`;
}
