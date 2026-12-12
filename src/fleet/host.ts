// Running a game (#5): the simulation on this side, the player's program in
// its fleet worker. Each round the host sends the woken drones, waits for
// their next actions (up to a time limit) and gives them to the engine.
import { Rng } from '../engine/rng.ts';
import type { Action, Sim } from '../engine/sim.ts';
import { roundMessage, worldInfo, type Sent } from './batch.ts';
import type { FromWorker, ToWorker } from './protocol.ts';

/** A worker as the host sees it: a Web Worker or a Node worker thread */
export interface WorkerLike {
  post(m: ToWorker): void;
  onMessage(f: (m: FromWorker) => void): void;
  onError(f: (why: string) => void): void;
  terminate(): void;
}

export interface RunOptions {
  /** Starts the fleet worker (worker.ts) */
  newWorker: () => WorkerLike;
  /** How long the program may take to load, and to decide a round, in ms */
  timeLimit?: number;
  /** Called after each round, e.g. to draw; the run waits for it */
  onRound?: (sim: Sim) => void | Promise<void>;
  /** Most log lines kept */
  maxLogs?: number;
  /** Called with each line a drone logs (console.log) */
  onLog?: (line: LogLine) => void;
}

export interface LogLine { time: number; drone: number; text: string }

export interface RunReport {
  /** 'time': the run's length was reached; 'idle': no drone has anything to do; 'stopped': the program was stopped */
  ended: 'time' | 'idle' | 'stopped';
  /** Why the program was stopped */
  why?: string;
  rounds: number;
  /** Actions the program chose */
  decisions: number;
  /** Drones whose programs stopped, and why */
  stopped: { drone: number; time: number; why: string }[];
  logs: LogLine[];
  ms: number;
}

export async function runFleet(sim: Sim, source: string, options: RunOptions): Promise<RunReport> {
  const { newWorker, timeLimit = 2000, onRound, maxLogs = 10000, onLog } = options;
  const started = performance.now();
  const report: RunReport = { ended: 'time', rounds: 0, decisions: 0, stopped: [], logs: [], ms: 0 };
  const worker = newWorker();
  let waiting: ((m: FromWorker) => void) | null = null;
  let crashed: ((why: string) => void) | null = null;
  worker.onMessage(m => { const w = waiting; waiting = null; w?.(m); });
  worker.onError(why => crashed?.(why));

  // Which drone is running, written by the worker where this side can read
  // it even while the worker is stuck (where shared memory is allowed)
  const shared = typeof SharedArrayBuffer === 'function' && (globalThis as { crossOriginIsolated?: boolean }).crossOriginIsolated !== false
    ? new SharedArrayBuffer(4) : undefined;
  const runningCell = shared ? new Int32Array(shared) : null;
  if (runningCell) runningCell[0] = -1;

  const ask = (m: ToWorker, what: string): Promise<FromWorker> => new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      const who = runningCell && runningCell[0] >= 0 ? `drone ${runningCell[0]}` : 'a drone';
      reject(new Error(what === 'load'
        ? `the program took longer than ${timeLimit} ms to load (an endless loop?)`
        : `${who} took longer than ${timeLimit} ms to decide what to do (an endless loop?), so the fleet was stopped`));
    }, timeLimit);
    waiting = r => { clearTimeout(timer); resolve(r); };
    crashed = why => { clearTimeout(timer); reject(new Error(`the program's worker failed: ${why}`)); };
    worker.post(m);
  });

  const stopped = new Set<number>();
  const idle = (): Action => ({ type: 'wait', minutes: sim.end - sim.time + 1 });
  const sent: Sent = new Map();
  try {
    const seed = Math.floor(new Rng(`${sim.world.seed}:fleet`).next() * 2 ** 32);
    const ready = await ask({ type: 'init', source, seed, world: worldInfo(sim), running: shared }, 'load');
    if (ready.type === 'ready' && ready.error) throw new Error(ready.error);
    for (;;) {
      const wakes = sim.nextRound();
      if (wakes.length === 0) { report.ended = sim.time >= sim.end || sim.over ? 'time' : 'idle'; break; }
      report.rounds++;
      // Drones whose programs stopped are not sent: they wait out the run
      const live = wakes.filter(w => !stopped.has(w.drone.id));
      for (const w of wakes) if (stopped.has(w.drone.id)) sim.act(w.drone.id, idle());
      if (live.length) {
        const reply = await ask(JSON.stringify(roundMessage(sim, live, sent)), 'round');
        report.decisions += live.length;
        if (reply.type !== 'actions') throw new Error('the worker replied out of turn');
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
        live.forEach((w, i) => {
          const a = reply.actions[i];
          sim.act(w.drone.id, a && !stopped.has(w.drone.id) ? a : idle());
        });
      }
      if (onRound) await onRound(sim);
    }
    if (report.ended === 'time' && stopped.size === sim.drones.length) report.ended = 'idle';
  } catch (e) {
    report.ended = 'stopped';
    report.why = e instanceof Error ? e.message : String(e);
  } finally {
    worker.terminate();
    report.ms = performance.now() - started;
  }
  return report;
}
