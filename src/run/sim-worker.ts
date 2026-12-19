// The simulation worker (#7): runs the game, with the player's program in its
// own fleet worker, at the speed the run screen asks for, and sends the page
// what changed a few times a second.
import { FIRST_LANDING } from '../engine/scenario.ts';
import { Sim } from '../engine/sim.ts';
import { runFleets } from '../fleet/host.ts';
import { browserWorker } from './browser.ts';
import { LiveView, worldView } from './live.ts';
import type { FromSim, Speed, ToSim } from './protocol.ts';
import { Scorer } from './score.ts';
import { History } from './history.ts';
import { RunStats } from './stats.ts';

const scope = self as unknown as { postMessage(m: FromSim): void; onmessage: ((e: MessageEvent<ToSim>) => void) | null };
const post = (m: FromSim) => scope.postMessage(m);
const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));
const TICK_MS = 200;

let speed: Speed = 1;
let paused = false;
let view: LiveView | null = null;
let started = false;
/** When the pace was last set: real ms and game minutes */
let pace = { real: 0, game: 0 };
let lastTick = 0;
let sim: Sim | null = null;

function tick(): void {
  if (!view) return;
  post(view.tick(paused));
  lastTick = performance.now();
}

function repace(): void { pace = { real: performance.now(), game: sim?.time ?? 0 }; }

scope.onmessage = e => {
  const m = e.data;
  if (m.type === 'start' && !started) { started = true; speed = m.speed; void run(m); }
  else if (m.type === 'speed') { speed = m.speed; repace(); }
  else if (m.type === 'pause') { paused = m.paused; repace(); tick(); }
  else if (m.type === 'inspect' && view) { view.inspecting = m.drone; tick(); }
  else if (m.type === 'filter' && view) { view.filter = m.text; if (m.fleet !== undefined) view.fleet = m.fleet; tick(); }
  else if (m.type === 'view' && view) { view.viewing = m.day; tick(); }
  else if (m.type === 'activity' && view) { view.activityOf = { fleet: m.fleet, role: m.role }; tick(); }
  else if (m.type === 'waits' && view) { view.waitQuery = m.query; tick(); }
  else if (m.type === 'explore' && view) { view.exploring = m.place === null ? null : { place: m.place, good: m.good }; tick(); }
};

async function run(m: Extract<ToSim, { type: 'start' }>): Promise<void> {
  try {
    sim = new Sim({ seed: m.seed, scenario: FIRST_LANDING, days: m.days, companies: m.fleets.map(f => ({ start: f.start, day: f.day })), ...(m.storms ? {} : { shocks: null }) });
    const stats = new RunStats(sim);
    const scorer = new Scorer(sim, stats);
    const history = new History(sim);
    view = new LiveView(sim, stats, scorer, history);
    view.names = m.fleets.map(f => f.name);
    post({ type: 'world', world: worldView(sim, m.fleets.map(f => f.name)) });
    repace();
    tick();
    const report = await runFleets(sim, m.fleets.map(f => f.source), {
      newWorker: () => browserWorker(new URL('./fleet.js', import.meta.url)),
      timeLimit: 1000,
      onLog: line => history.log(line.drone, line.time, line.text),
      onRound: async s => {
        stats.update();
        history.update();
        scorer.update();
        // Paused: wait, still answering the page (inspect, filter)
        while (paused) await sleep(50);
        if (speed !== 'max') {
          // At most this far ahead of the clock the player chose
          for (;;) {
            const due = pace.real + (s.time - pace.game) / 1440 / (speed as number) * 1000;
            const now = performance.now();
            if (now - lastTick >= TICK_MS) tick();
            if (due <= now || paused || (speed as Speed) === 'max') break;
            await sleep(Math.min(50, due - now));
          }
          while (paused) await sleep(50);
        } else if (performance.now() - lastTick >= TICK_MS) {
          tick();
          await sleep(0);       // let the page's messages in
        }
      },
    });
    stats.update();
    history.update();
    scorer.update();
    tick();
    post({ type: 'done', ended: report.ended, why: report.why, decisions: report.decisions, ms: report.ms,
      stopped: report.stopped.map(s => ({ drone: s.drone, why: s.why })), fleets: report.fleets.map(f => (f.why ? { why: f.why } : {})) });
  } catch (err) {
    post({ type: 'error', why: err instanceof Error ? err.message : String(err) });
  }
}
