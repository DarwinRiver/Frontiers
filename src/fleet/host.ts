// Running a game (#5, #22): the simulation on this side, each fleet's program
// in its own fleet worker. Each round the host sends each fleet its woken
// drones, waits for their next actions (up to a time limit, all fleets at
// once) and gives them to the engine in drone order, so a run is repeatable.
import { Rng } from '../engine/rng.ts';
import type { Action, Sim, Wake } from '../engine/sim.ts';
import { newSent, roundMessage, worldInfo } from './batch.ts';
import type { FromWorker, ToWorker } from './protocol.ts';

/** A worker as the host sees it: a Web Worker or a Node worker thread */
export interface WorkerLike {
  post(m: ToWorker): void;
  onMessage(f: (m: FromWorker) => void): void;
  onError(f: (why: string) => void): void;
  terminate(): void;
}

export interface RunOptions {
  /** Starts a fleet worker (worker.ts) */
  newWorker: () => WorkerLike;
  /** How long the program may take to load, and to decide a round, in ms */
  timeLimit?: number;
  /** Called after each round, e.g. to draw; the run waits for it */
  onRound?: (sim: Sim) => void | Promise<void>;
  /** Most log lines kept */
  maxLogs?: number;
  /** Called with each line a drone logs (console.log) */
  onLog?: (line: LogLine) => void;
  /** The player steering the run while it plays: changes between rounds, and stopping */
  control?: RunControl;
}

/**
 * A change the player makes mid-run, between rounds: a company's program
 * replaced, or a new company launched with its card. A saved run keeps each
 * with the round it was made before, so a replay makes it at the same point
 */
export type LiveChange =
  | { type: 'code'; fleet: number; source: string }
  | { type: 'add'; start: string; source: string };

export interface RunControl {
  /** Changes to make before round `round` (0 for the first); called before every round */
  take(round: number): LiveChange[];
  /** Whether the player has stopped the run */
  stopped(): boolean;
  /** Told how each change went: the company it changed or added, or why it couldn't be made */
  applied?(change: LiveChange, round: number, result: { fleet: number } | { why: string }): void;
  /** Every company's program has stopped: resolves when the player has a change ready, or stops the run (left out: the run ends) */
  idle?(): Promise<void>;
}

export interface LogLine { time: number; drone: number; text: string }

export interface RunReport {
  /** 'time': the run's length was reached; 'idle': no drone has anything to do; 'stopped': every fleet's program was stopped; 'player': the player stopped it */
  ended: 'time' | 'idle' | 'stopped' | 'player';
  /** Why the program was stopped (with several fleets: the first fleet stopped) */
  why?: string;
  rounds: number;
  /** Actions the programs chose */
  decisions: number;
  /** Drones whose programs stopped, and why */
  stopped: { drone: number; time: number; why: string }[];
  /** Each fleet: why and when its program was stopped, if it was */
  fleets: { why?: string; time?: number }[];
  logs: LogLine[];
  ms: number;
}

/** One fleet's worker, and asking it things */
class FleetConn {
  readonly worker: WorkerLike;
  readonly sent = newSent();
  /** Which drone is running, written by the worker where this side can read it even while the worker is stuck (where shared memory is allowed) */
  readonly shared: SharedArrayBuffer | undefined;
  private readonly runningCell: Int32Array | null;
  private waiting: ((m: FromWorker) => void) | null = null;
  private crashed: ((why: string) => void) | null = null;
  why?: string;
  private readonly timeLimit: number;

  constructor(newWorker: () => WorkerLike, timeLimit: number) {
    this.timeLimit = timeLimit;
    this.worker = newWorker();
    this.worker.onMessage(m => { const w = this.waiting; this.waiting = null; w?.(m); });
    this.worker.onError(why => this.crashed?.(why));
    this.shared = typeof SharedArrayBuffer === 'function' && (globalThis as { crossOriginIsolated?: boolean }).crossOriginIsolated !== false
      ? new SharedArrayBuffer(4) : undefined;
    this.runningCell = this.shared ? new Int32Array(this.shared) : null;
    if (this.runningCell) this.runningCell[0] = -1;
  }

  ask(m: ToWorker, what: 'load' | 'round'): Promise<FromWorker> {
    const { timeLimit, runningCell } = this;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const who = runningCell && runningCell[0] >= 0 ? `drone ${runningCell[0]}` : 'a drone';
        reject(new Error(what === 'load'
          ? `the program took longer than ${timeLimit} ms to load (an endless loop?)`
          : `${who} took longer than ${timeLimit} ms to decide what to do (an endless loop?), so the fleet was stopped`));
      }, timeLimit);
      this.waiting = r => { clearTimeout(timer); resolve(r); };
      this.crashed = why => { clearTimeout(timer); reject(new Error(`the program's worker failed: ${why}`)); };
      this.worker.post(m);
    });
  }
}

/** Runs a game with one fleet */
export function runFleet(sim: Sim, source: string, options: RunOptions): Promise<RunReport> {
  return runFleets(sim, [source], options);
}

/** Runs a game with a program for each of the sim's fleets (sources[f] runs fleet f) */
export async function runFleets(sim: Sim, sources: string[], options: RunOptions): Promise<RunReport> {
  const { newWorker, timeLimit = 2000, onRound, maxLogs = 10000, onLog, control } = options;
  if (sources.length !== sim.fleets) throw new Error(`the game has ${sim.fleets} fleets but ${sources.length} programs`);
  const started = performance.now();
  const report: RunReport = { ended: 'time', rounds: 0, decisions: 0, stopped: [], fleets: sources.map(() => ({})), logs: [], ms: 0 };
  const conns: FleetConn[] = [];
  const stopped = new Set<number>();
  // A stopped drone waits, a day at a time, until the run ends or its company's code is updated
  const idle = (): Action => ({ type: 'wait', minutes: Math.min(sim.end - sim.time + 1, 1440) });
  const stopFleet = (f: number, e: unknown) => {
    const c = conns[f];
    if (c.why !== undefined) return;
    c.why = e instanceof Error ? e.message : String(e);
    report.fleets[f] = { why: c.why, time: sim.time };
    if (report.why === undefined) report.why = c.why;
    c.worker.terminate();
    if (sim.fleets > 1) sim.note('stopped', -1, `company ${f + 1} stopped: ${c.why}`);
  };
  const live = () => conns.some(c => c.why === undefined);
  const world = worldInfo(sim);
  /** Loads a program into a company's worker; throws why it can't */
  const load = async (c: FleetConn, f: number, source: string, start: string | undefined) => {
    const seed = Math.floor(new Rng(f === 0 ? `${sim.world.seed}:fleet` : `${sim.world.seed}:fleet:${f}`).next() * 2 ** 32);
    // The drones it starts with, now or when it arrives later
    const starting = start !== undefined ? [start] : sim.scenario.fleet.map(x => x.identity);
    const ready = await c.ask({ type: 'init', source, seed, world, running: c.shared, starting }, 'load');
    if (ready.type === 'ready' && ready.error) throw new Error(ready.error);
  };
  /** The player's changes before this round: a new program for a company, or a new company */
  const change = async () => {
    for (const ch of control?.take(report.rounds) ?? []) {
      const c = new FleetConn(newWorker, timeLimit);
      try {
        if (ch.type === 'code' && !(Number.isInteger(ch.fleet) && ch.fleet >= 0 && ch.fleet < sim.fleets)) throw new Error(`there is no company ${ch.fleet + 1}`);
        const f = ch.type === 'code' ? ch.fleet : sim.fleets;
        // The new program loads first: if it can't, nothing changes
        await load(c, f, ch.source, ch.type === 'code' ? sim.companies[f].start : ch.start);
        if (ch.type === 'add') {
          sim.addCompany(ch.start);
          conns.push(c);
          report.fleets.push({});
          sim.note('changed', -1, `company ${f + 1} joined the game`);
        } else {
          const old = conns[f];
          if (old.why === undefined) old.worker.terminate();
          conns[f] = c;
          report.fleets[f] = {};
          // Its drones start the new program: those that were stopped, or waiting, now; the rest when they finish what they're doing
          for (const d of sim.drones) if (d.fleet === f) { stopped.delete(d.id); sim.wakeEarly(d.id); }
          sim.note('changed', -1, `company ${f + 1}'s program was updated`);
        }
        control?.applied?.(ch, report.rounds, { fleet: f });
      } catch (e) {
        c.worker.terminate();
        control?.applied?.(ch, report.rounds, { why: e instanceof Error ? e.message : String(e) });
      }
    }
  };
  try {
    for (let f = 0; f < sources.length; f++) conns.push(new FleetConn(newWorker, timeLimit));
    await Promise.all(conns.map(async (c, f) => {
      try { await load(c, f, sources[f], sim.companies[f].start); } catch (e) { stopFleet(f, e); }
    }));
    for (;;) {
      if (control?.stopped()) { sim.halt(); report.ended = 'player'; break; }
      await change();
      if (!live()) {
        // Every program has stopped: the player can still fix one, or stop
        if (!control?.idle) break;
        await control.idle();
        continue;
      }
      const wakes = sim.nextRound();
      if (wakes.length === 0) { report.ended = sim.time >= sim.end || sim.over ? 'time' : 'idle'; break; }
      report.rounds++;
      // Each fleet's woken drones; drones whose programs stopped wait out the run
      const byFleet: Wake[][] = conns.map(() => []);
      for (const w of wakes) {
        const f = w.drone.fleet;
        if (!stopped.has(w.drone.id) && conns[f].why === undefined) byFleet[f].push(w);
      }
      const replies = await Promise.all(conns.map(async (c, f) => {
        if (!byFleet[f].length) return null;
        try {
          const reply = await c.ask(JSON.stringify(roundMessage(sim, byFleet[f], c.sent)), 'round');
          if (reply.type !== 'actions') throw new Error('the worker replied out of turn');
          return reply;
        } catch (e) { stopFleet(f, e); return null; }
      }));
      const chosen = new Map<number, Action>();
      replies.forEach((reply, f) => {
        if (!reply) return;
        report.decisions += byFleet[f].length;
        for (const [drone, why] of reply.errors) {
          stopped.add(drone);
          report.stopped.push({ drone, time: sim.time, why });
          sim.note('stopped', drone, `drone ${drone} stopped: ${why}`);
        }
        for (const [drone, text] of reply.logs) {
          const line = { time: sim.time, drone, text };
          if (report.logs.length < maxLogs) report.logs.push(line);
          onLog?.(line);
        }
        byFleet[f].forEach((w, i) => { const a = reply.actions[i]; if (a) chosen.set(w.drone.id, a); });
      });
      // In drone order, whatever order the fleets answered in
      for (const w of wakes) {
        const a = chosen.get(w.drone.id);
        sim.act(w.drone.id, a && !stopped.has(w.drone.id) ? a : idle());
      }
      if (onRound) await onRound(sim);
    }
    if (report.ended === 'player') { /* stopped by the player */ }
    else if (!live()) report.ended = 'stopped';
    else if (report.ended === 'time' && stopped.size === sim.drones.length) report.ended = 'idle';
  } catch (e) {
    report.ended = 'stopped';
    report.why = e instanceof Error ? e.message : String(e);
  } finally {
    for (const c of conns) if (c.why === undefined) c.worker.terminate();
    report.ms = performance.now() - started;
  }
  return report;
}
