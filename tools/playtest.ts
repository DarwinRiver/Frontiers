// Plays fleet programs headless, the way the run screen does, and prints what
// a player sees at the end: the scorecard, the milestones with the day each
// was reached, the "what went wrong" findings and the end of each fleet's log.
//
//   node tools/playtest.ts [--days=90] [--seed=1] [--calm] [--log=N] fleet.js [rival.js ...]
//
// Storms are on, as in the workshop; --calm turns them off. --log=N prints each
// drone's last N log lines (1 by default).
import { readFileSync } from 'node:fs';
import { FIRST_LANDING, Sim } from '../src/engine/index.ts';
import { runFleets } from '../src/fleet/host.ts';
import { nodeWorker } from '../src/fleet/node.ts';
import { RunStats } from '../src/run/stats.ts';
import { Scorer } from '../src/run/score.ts';
import { History } from '../src/run/history.ts';
import { findings } from '../src/run/findings.ts';

const args = process.argv.slice(2);
const opt = (name: string, d: string) => args.find(a => a.startsWith(`--${name}=`))?.split('=')[1] ?? d;
const files = args.filter(a => !a.startsWith('--'));
if (!files.length) { console.error('usage: node tools/playtest.ts [--days=90] [--seed=1] [--calm] [--log=N] fleet.js [rival.js ...]'); process.exit(2); }
const days = +opt('days', '90'), seed = opt('seed', '1'), lines = Math.max(1, +opt('log', '1'));
const sim = new Sim({ seed, scenario: FIRST_LANDING, days, fleets: files.length, ...(args.includes('--calm') ? { shocks: null } : {}) });
const stats = new RunStats(sim), scorer = new Scorer(sim, stats), history = new History(sim);
const logs: string[][] = files.map(() => []);
const report = await runFleets(sim, files.map(f => readFileSync(f, 'utf8')), {
  newWorker: nodeWorker, timeLimit: 10000,
  onLog: line => { history.log(line.drone, line.time, line.text); const f = sim.drones[line.drone]?.fleet ?? 0; logs[f].push(`day ${(line.time / 1440).toFixed(1)} drone ${line.drone}: ${line.text}`); },
  onRound: () => { stats.update(); history.update(); scorer.update(); },
});
stats.update(); history.update(); scorer.update();

const card = scorer.card();
console.log(`=== ${files.join(' vs ')}: ${days} days, seed ${seed}: ended by ${report.ended}${report.why ? ` (${report.why})` : ''}`);
for (const s of report.stopped) console.log(`stopped: drone ${s.drone}: ${s.why}`);
console.log(`score ${Math.round(card.total)}`);
for (const r of card.records) console.log(`  ${r.name}: ${r.shown} (${r.points} points)`);
console.log('milestones:');
for (const m of card.milestones) console.log(`  ${m.time !== undefined ? `day ${String(Math.floor(m.time / 1440) + 1).padStart(3)}` : m.locked ? 'locked ' : 'not yet'}  ${m.name}${m.time !== undefined ? ` (+${m.points})` : ''}`);
const roles: Record<string, number> = {};
for (const d of sim.drones) { const k = d.identity.split(':')[0] + (d.hull <= 0 ? ' (worn out)' : ''); roles[k] = (roles[k] ?? 0) + 1; }
console.log('drones: ' + Object.entries(roles).map(([k, n]) => `${n} ${k}`).join(', '));
const money: Record<string, number> = {};
let all = 0;
for (const d of sim.drones) { const k = d.identity.split(':')[0]; money[k] = (money[k] ?? 0) + d.cents; all += d.cents; }
console.log('money: ' + Object.entries(money).sort((x, y) => y[1] - x[1]).map(([k, c]) => `${k} ${Math.round(100 * c / Math.max(1, all))}%`).join(', '));
console.log(`surveys sold: ${sim.market.stats.surveysSold}`);
console.log('what went wrong:');
for (const f of findings(sim, history, stats.rows).slice(0, 8)) console.log(`  [${f.severity}] day ${f.day + 1}: ${f.title}: ${f.detail}`);
if (card.fleets) {
  console.log('fleets:');
  for (const st of card.fleets) console.log(`  ${st.place === 1 ? 'WINNER ' : `place ${st.place} `}${files[st.fleet]}: ${st.points} points (${st.records.map(r => `${r.name} ${r.shown}`).join(', ')})`);
}
files.forEach((f, i) => {
  // Each drone's last line, so one chatty drone can't hide the rest
  const last = new Map<string, string[]>();
  for (const l of logs[i]) { const k = l.split(':')[0].replace(/^day [0-9.]+ /, ''); last.set(k, [...(last.get(k) ?? []), l].slice(-lines)); }
  console.log(`log of ${f} (each drone's last ${lines === 1 ? 'line' : `${lines} lines`}):`);
  for (const ls of last.values()) for (const l of ls) console.log('  ' + l);
});
process.exit(0);
