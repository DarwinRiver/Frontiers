// The run screen (#7): starts a game in the simulation worker and shows it as
// it runs: headline figures, the map, the event feed, charts that grow a day
// at a time (today's bar hatched), and a drone table with an inspector.
import type { GameEvent } from '../engine/sim.ts';
import type { DroneDetail, FromSim, Speed, Tick, ToSim, WorldView } from '../run/protocol.ts';
import type { Scorecard } from '../run/score.ts';
import { PRICED, type DayRow } from '../run/stats.ts';
import { COLOURS, GREY, STORM, dayName, hbars, legend, lines, num, short, stacked, type Mark, type Series } from './charts.ts';
import { drawMap, type MapState } from './map.ts';

declare const __PROGRAMS__: Record<string, string>;
const PROGRAMS = __PROGRAMS__;
const OWN = 'Your own code';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const SPEEDS: { label: string; speed: Speed }[] = [
  { label: '0.1 day/s', speed: 0.1 }, { label: '1 day/s', speed: 1 }, { label: '10 days/s', speed: 10 }, { label: 'Max', speed: 'max' },
];

let worker: Worker | null = null;
let world: WorldView | null = null;
let rows: DayRow[] = [];
let last: Tick | null = null;
let speed: Speed = 1;
let paused = false;
let dirty = false;
const mapState: MapState = { whole: false, picked: null };
let inspecting: number | null = null;
/** What this run is, for keeping its result */
let setup: { seed: string; days: number; storms: boolean; fleet: string; code: string } | null = null;
let kept = false;

/** A run's result, kept in this browser (no server) */
interface Result { when: number; seed: string; days: number; storms: boolean; fleet: string; code: string; total: number; records: Record<string, number> }
const RESULTS = 'frontiers:results', KEEP = 300;
const results = (): Result[] => { try { return JSON.parse(localStorage.getItem(RESULTS) ?? '[]') as Result[]; } catch { return []; } };
/** A short fingerprint of a fleet's code, so runs of the same code can be told apart */
function fingerprint(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(16).padStart(8, '0');
}

// ---- Setup ------------------------------------------------------------------

const program = $<HTMLSelectElement>('program'), code = $<HTMLTextAreaElement>('code');
for (const name of [...Object.keys(PROGRAMS), OWN]) program.add(new Option(name, name));
const saved = localStorage.getItem('frontiers:code');
code.value = saved ?? PROGRAMS[Object.keys(PROGRAMS)[0]];
program.value = saved ? OWN : Object.keys(PROGRAMS)[0];
program.onchange = () => {
  if (program.value !== OWN) code.value = PROGRAMS[program.value];
  else { code.value = localStorage.getItem('frontiers:code') ?? code.value; $<HTMLDetailsElement>('code-box').open = true; }
};
code.oninput = () => { program.value = OWN; localStorage.setItem('frontiers:code', code.value); };

const speeds = $('speeds');
for (const s of SPEEDS) {
  const b = document.createElement('button');
  b.type = 'button'; b.textContent = s.label;
  b.setAttribute('aria-pressed', String(s.speed === speed));
  b.onclick = () => {
    speed = s.speed;
    for (const x of speeds.children) x.setAttribute('aria-pressed', String(x === b));
    send({ type: 'speed', speed });
  };
  speeds.appendChild(b);
}

$('pause').onclick = () => {
  paused = !paused;
  $('pause').textContent = paused ? 'Resume' : 'Pause';
  send({ type: 'pause', paused });
};
$<HTMLInputElement>('whole').onchange = e => { mapState.whole = (e.target as HTMLInputElement).checked; dirty = true; };
let filterTimer = 0;
$<HTMLInputElement>('filter').oninput = e => {
  clearTimeout(filterTimer);
  const text = (e.target as HTMLInputElement).value;
  filterTimer = window.setTimeout(() => send({ type: 'filter', text }), 150);
};

$('setup').onsubmit = e => { e.preventDefault(); start(); };

function send(m: ToSim): void { worker?.postMessage(m); }

function start(): void {
  worker?.terminate();
  world = null; rows = []; last = null; paused = false; inspecting = null; mapState.picked = null;
  $('pause').textContent = 'Pause';
  ($('pause') as HTMLButtonElement).disabled = false;
  $('feed').replaceChildren();
  $('inspect').innerHTML = '<h2>Drone</h2><p class="note">Click a drone in the table to see inside it.</p>';
  $<HTMLInputElement>('filter').value = '';
  $('start').textContent = 'Restart';
  status('Starting…');
  worker = new Worker(new URL('./sim.js', import.meta.url), { type: 'module', name: 'simulation' });
  worker.onmessage = e => receive(e.data as FromSim);
  worker.onerror = e => status(`The simulation failed: ${e.message}`);
  const days = Math.max(1, Math.min(3650, Number($<HTMLInputElement>('days').value) || 90));
  setup = { seed: $<HTMLInputElement>('seed').value || '1', days, storms: $<HTMLInputElement>('storms').checked,
    fleet: program.value, code: fingerprint(code.value) };
  kept = false;
  send({ type: 'start', seed: setup.seed, days, source: code.value, speed, storms: setup.storms });
  showResults(null);
}

function status(text: string): void { $('status').textContent = text; }

// ---- Messages ---------------------------------------------------------------

function receive(m: FromSim): void {
  if (m.type === 'world') {
    world = m.world;
    $('map-title').textContent = `The ${m.world.star} system`;
    dirty = true;
  } else if (m.type === 'tick') {
    rows.push(...m.rows);
    last = m;
    addEvents(m.events);
    dirty = true;
  } else if (m.type === 'done') {
    ($('pause') as HTMLButtonElement).disabled = true;
    const why = m.ended === 'time' ? 'The run is over.' : m.ended === 'idle' ? 'Every drone stopped: nothing has anything to do.' : `The fleet was stopped: ${m.why}`;
    if (m.ended === 'time' && last) keep(last.score);
    status(`${why} ${num(m.decisions)} decisions in ${(m.ms / 1000).toFixed(1)} s` +
      (m.stopped.length ? `; ${m.stopped.length} drones stopped by mistakes (see the events)` : '') + '.');
  } else if (m.type === 'error') status(`The game couldn't run: ${m.why}`);
}

// Redraw at most once a frame, and only when something changed
function frame(): void {
  if (dirty) { dirty = false; render(); }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// ---- Drawing ----------------------------------------------------------------

/** Colours follow the entity: roles in the order the colony first had them; past six, grey "other" */
function roleColour(role: string): string {
  const i = last?.roles.indexOf(role) ?? -1;
  return i >= 0 && i < COLOURS.length ? COLOURS[i] : GREY;
}

function render(): void {
  if (!world) return;
  const t = last;
  const day = t ? t.time / 1440 : 0;
  if (t && !paused && $('status').textContent?.startsWith('Starting')) status('Running.');
  if (t && paused) status('Paused.');
  $('progress-bar').style.width = `${Math.min(100, day / (world.end / 1440) * 100)}%`;
  tiles(t);
  drawMap($('map'), world, t, mapState, id => {
    mapState.picked = id;
    const f = $<HTMLInputElement>('filter');
    f.value = id === null ? '' : world!.bodies[id].name;
    send({ type: 'filter', text: f.value });
    dirty = true;
  });
  if (!t) return;
  charts(t);
  scorecard(t.score);
  table(t);
  inspector(t.inspect);
}

function tiles(t: Tick | null): void {
  const today = t?.current;
  const items: [string, string][] = [
    [t && world ? dayName(Math.min(Math.floor(t.time / 1440), Math.ceil(world.end / 1440) - 1)) : '–', `of ${world ? Math.round(world.end / 1440) : '–'}`],
    [num(t?.score.total ?? 0), 'points'],
    [num(t?.totals.drones ?? 6), 'working drones'],
    [num(t?.totals.launched ?? 0), 'launched'],
    [num(today?.trades ?? 0), 'trades today'],
    [short(today?.volume ?? 0), 'credits traded today'],
    [num(t?.totals.surveys ?? 0), 'surveys made'],
    [num(t?.totals.storms ?? 0), 'solar storms'],
  ];
  $('tiles').replaceChildren(...items.map(([v, k]) => {
    const d = document.createElement('div');
    d.className = 'tile';
    d.innerHTML = '<div class="v"></div><div class="k"></div>';
    d.querySelector('.v')!.textContent = v;
    d.querySelector('.k')!.textContent = k;
    return d;
  }));
}

/** A chart box is left alone while the pointer or keyboard is on it, so its tooltip stays put */
function busy(id: string): boolean {
  const box = $(id);
  return box.matches(':hover') || document.activeElement === box;
}

function charts(t: Tick): void {
  // The day so far, unless the run is over and it's the last row already
  const all = rows.length && t.current.day <= rows[rows.length - 1].day ? rows : [...rows, t.current];
  const partial = t.current.partial ? t.current.day : -1;
  const first = 0, lastDay = Math.max(t.current.day, 1);
  const marks: Mark[] = all.filter(r => r.storms > 0).map(r => ({ day: r.day, label: 'Storm', colour: STORM,
    text: r.storms === 1 ? 'a solar storm damaged modules' : `${r.storms} solar storms damaged modules` }));

  // Drones by role: the first six roles in their colours, the rest as "other"
  const shown = t.roles.slice(0, COLOURS.length), more = t.roles.length > COLOURS.length;
  const roleSeries: Series[] = [...shown.map(r => ({ name: r, colour: roleColour(r) })), ...(more ? [{ name: 'other', colour: GREY }] : [])];
  legend($('lg-roles'), roleSeries);
  if (!busy('ch-roles')) stacked($('ch-roles'), all.map(r => ({ day: r.day, values: [
    ...shown.map(x => r.byRole[x] ?? 0),
    ...(more ? [Object.entries(r.byRole).filter(([x]) => !shown.includes(x)).reduce((s, [, n]) => s + n, 0)] : []),
  ] })), roleSeries, { partial, marks, unitWord: 'drones', minStep: 1 });

  if (!busy('ch-volume')) stacked($('ch-volume'), all.map(r => ({ day: r.day, values: [r.volume] })),
    [{ name: 'Credits traded', colour: COLOURS[0] }], { partial, marks, empty: 'No trades yet.' });

  const priceSeries = PRICED.map((g, i) => ({ name: g, colour: COLOURS[i] }));
  legend($('lg-prices'), priceSeries.map(s => ({ ...s, kind: 'line' as const })));
  if (!busy('ch-prices')) lines($('ch-prices'), priceSeries.map(s => ({ ...s, points: rows.map(r => ({ day: r.day, v: r.price[s.name] ?? null })) })),
    { first, last: Math.max(1, rows.length - 1), marks, empty: 'Prices appear once a day of trading is over.', fmt: v => v.toFixed(2) });

  if (!busy('ch-money')) {
    const money = Object.entries(t.current.money).filter(([, c]) => c > 0.005).sort((a, b) => b[1] - a[1]);
    hbars($('ch-money'), money.map(([role, c]) => ({ label: role, colour: roleColour(role), segs: [c] })),
      [{ name: 'Credits', colour: COLOURS[0] }], { fmt: v => short(v) });
  }

  const groups: [string, (g: string) => boolean][] = [
    ['refined (metal, water, fuel)', g => ['metal', 'water', 'fuel'].includes(g)],
    ['parts (plates, circuits)', g => ['plate', 'circuit'].includes(g)],
    ['equipment (modules, hull kits)', g => !['metal', 'water', 'fuel', 'plate', 'circuit'].includes(g)],
  ];
  const madeSeries = groups.map(([name], i) => ({ name, colour: COLOURS[i] }));
  legend($('lg-made'), madeSeries);
  if (!busy('ch-made')) stacked($('ch-made'), all.map(r => ({ day: r.day, values: groups.map(([, is]) =>
    Object.entries(r.made).filter(([g]) => is(g)).reduce((s, [, n]) => s + n, 0)) })), madeSeries,
  { partial, marks, unitWord: 'units', empty: 'Nothing made yet.' });

  const ores = ['ferrite', 'ice', 'silicate', 'carbonite'];
  const oreSeries = ores.map((o, i) => ({ name: o, colour: COLOURS[i] }));
  legend($('lg-ore'), oreSeries.map(s => ({ ...s, kind: 'line' as const })));
  if (!busy('ch-ore')) lines($('ch-ore'), oreSeries.map(s => ({ ...s, points: all.map(r => ({ day: r.day, v: r.reserve[s.name] ?? 0 })) })),
    { first, last: lastDay, marks });
}

const feed = () => $('feed');
function addEvents(events: GameEvent[]): void {
  if (!events.length) return;
  const list = feed();
  const items = events.filter(e => e.kind !== 'traded').map(e => {
    const li = document.createElement('li');
    li.className = e.kind;
    const t = document.createElement('time');
    const d = Math.floor(e.time / 1440), h = Math.floor(e.time % 1440 / 60);
    t.textContent = `${dayName(d)} ${String(h).padStart(2, '0')}h`;
    const s = document.createElement('span');
    s.textContent = e.text;
    li.append(t, s);
    return li;
  });
  list.prepend(...items.reverse());
  while (list.children.length > 300) list.lastElementChild!.remove();
}

function table(t: Tick): void {
  const body = document.querySelector('#drones tbody')!;
  const pct = (v: number | null) => v === null ? '–' : `${Math.round(v * 100)}%`;
  body.replaceChildren(...t.table.map(r => {
    const tr = document.createElement('tr');
    if (r.id === inspecting) tr.className = 'picked';
    for (const [v, cls] of [[r.id, 'n'], [r.identity, ''], [r.where, ''], [r.doing, ''], [pct(r.hull), 'n'], [pct(r.modules), 'n'],
      [r.credits.toFixed(2), 'n']] as [string | number, string][]) {
      const td = document.createElement('td');
      td.textContent = String(v);
      if (cls) td.className = cls;
      tr.appendChild(td);
    }
    tr.onclick = () => { inspecting = r.id; send({ type: 'inspect', drone: r.id }); };
    return tr;
  }));
  $('table-note').textContent = t.tableTotal > t.table.length ? `Showing ${t.table.length} of ${num(t.tableTotal)} drones: filter to find others.`
    : `${num(t.tableTotal)} drones.`;
}

function meter(v: number): string {
  const cls = v <= 0 ? 'out' : v < 0.4 ? 'low' : '';
  return `<span class="meter"><i class="${cls}" style="width:${Math.round(v * 100)}%"></i></span>${Math.round(v * 100)}%`;
}
const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

function inspector(d: DroneDetail | null): void {
  if (!d) return;
  const box = $('inspect');
  const cargo = Object.entries(d.cargo).map(([g, n]) => `${esc(g)} ${num(n)}`).join(', ') || 'empty';
  box.innerHTML = `<h2>Drone ${d.id}: ${esc(d.identity)}</h2>
    <dl>
      <dt>Where</dt><dd>${esc(d.where)}</dd>
      <dt>Doing</dt><dd>${esc(d.doing)}</dd>
      <dt>Hull</dt><dd>${meter(d.hull)}</dd>
      <dt>Credits</dt><dd>${d.credits.toFixed(2)}</dd>
      <dt>Fuel</dt><dd>${num(d.fuel)} in the tank</dd>
      <dt>Hold</dt><dd>${num(d.holdUsed)} of ${num(d.hold)}: ${cargo}</dd>
      <dt>Contracts</dt><dd>${d.record.kept} kept, ${d.record.broken} broken</dd>
    </dl>
    <h3>Modules</h3><ul>${d.modulesList.map(m => `<li>${esc(m.type)} ${m.type === 'cargo pod' ? '' : meter(m.condition)}</li>`).join('') || '<li>none fitted</li>'}</ul>
    <h3>Surveys it knows</h3><ul>${d.surveys.map(s => `<li>${esc(s.place)}${s.mine ? ' (its own: it may sell it)' : ''}</li>`).join('') || '<li>none</li>'}</ul>
    <h3>Its log</h3><div class="logs">${d.logs.map(l => `${dayName(Math.floor(l.time / 1440))}: ${esc(l.text)}`).join('<br>') || 'Nothing logged (console.log in its program).'}</div>
    <h3>Its events</h3><ul>${d.events.map(e => `<li>${dayName(Math.floor(e.time / 1440))}: ${esc(e.text)}</li>`).join('') || '<li>none yet</li>'}</ul>`;
}

// ---- Score ------------------------------------------------------------------

function scorecard(card: Scorecard): void {
  $('score-total').textContent = num(card.total);
  $('score-state').textContent = card.final ? 'final' : 'so far';
  $('milestones').replaceChildren(...card.milestones.map(m => {
    const li = document.createElement('li');
    const done = m.time !== undefined;
    li.className = m.locked ? 'locked' : done ? 'done' : 'open';
    const cells = [done ? '✓' : m.locked ? '–' : '○', m.name,
      done ? dayName(Math.floor(m.time! / 1440)) : m.locked ?? '',
      done ? `+${num(m.points)}` : m.locked ? '' : `up to ${num(m.max)}`];
    li.replaceChildren(...cells.map((text, i) => {
      const span = document.createElement('span');
      span.className = ['mark', 'name', 'when', 'pts'][i];
      span.textContent = text;
      return span;
    }));
    return li;
  }));
  $('records').querySelector('tbody')!.replaceChildren(...card.records.map(r => {
    const tr = document.createElement('tr');
    tr.title = r.how;
    for (const [text, cls] of [[r.name, ''], [r.shown, ''], [num(r.points), 'n']]) {
      const td = document.createElement('td');
      td.textContent = text; if (cls) td.className = cls;
      tr.appendChild(td);
    }
    return tr;
  }));
}

/** Keeps a finished run's result in this browser */
function keep(card: Scorecard): void {
  if (!setup || kept) return;
  kept = true;
  const r: Result = { when: Date.now(), ...setup, total: card.total,
    records: Object.fromEntries(card.records.map(x => [x.id, x.points])) };
  const all = [...results(), r].slice(-KEEP);
  try { localStorage.setItem(RESULTS, JSON.stringify(all)); } catch { /* storage full or off: the result just isn't kept */ }
  showResults(r);
}

/** Earlier runs of the same seed, length and storms, best first */
function showResults(now: Result | null): void {
  if (!setup) return;
  const s = setup;
  const same = results().filter(r => r.seed === s.seed && r.days === s.days && r.storms === s.storms)
    .sort((a, b) => b.total - a.total);
  const rank = now ? same.findIndex(r => r.when === now.when) : -1;
  $('results-note').textContent = same.length
    ? `Seed ${s.seed}, ${s.days} days, storms ${s.storms ? 'on' : 'off'}: ${same.length} ${same.length === 1 ? 'run' : 'runs'} kept in this browser` +
      (now ? `; this run places ${same.filter(r => r.total > now.total).length + 1}` +
        (same.filter(r => r.total === now.total).length > 1 ? ' (tied).' : '.') : '.')
    : `No earlier runs of seed ${s.seed}, ${s.days} days, storms ${s.storms ? 'on' : 'off'} in this browser.`;
  const shown = same.slice(0, 8);
  if (rank >= 8) shown.push(same[rank]);
  $('results').querySelector('tbody')!.replaceChildren(...shown.map(r => {
    const tr = document.createElement('tr');
    if (now && r.when === now.when) tr.className = 'this';
    const when = new Date(r.when).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    for (const [text, cls] of [[when, ''], [`${r.fleet} (${r.code.slice(0, 4)})`, ''], [num(r.total), 'n']]) {
      const td = document.createElement('td');
      td.textContent = text; if (cls) td.className = cls;
      tr.appendChild(td);
    }
    return tr;
  }));
}
