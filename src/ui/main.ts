// The run screen (#7): starts a game in the simulation worker and shows it as
// it runs: headline figures, the map, the event feed, charts that grow a day
// at a time (today's bar hatched), and a drone table with an inspector.
import { situationText } from '../cards/helps.ts';
import { dronePicture, picture } from './pictures.ts';
import { currentPage, go, redirect, initNav, reveal } from './nav.ts';
import { drawTechMap, relayTechMap } from './techmap.ts';
import { describe } from '../cards/cards.ts';
import { cardErrors, hasCompany, type Company, type SampleDeck } from './workshop.ts';
import type { GameEvent } from '../engine/sim.ts';
import { weighted, type FleetDay } from '../run/stats.ts';
import type { CompanyReport, DroneDetail, DroneRow, FromSim, MarketRow, RunChange, Speed, Tick, ToSim, WorldView } from '../run/protocol.ts';
import { MAX_FLEETS } from '../engine/sim.ts';
import { randomSystemName, seedKey } from '../engine/seed.ts';
import type { Scorecard } from '../run/score.ts';
import { PRICED, type DayRow } from '../run/stats.ts';
import { ACTIVITIES, AGE_BANDS, INACTION_BANDS, WAIT_BANDS, type WaitAnswer, type WaitKind, type WaitQuery, type WaitRow } from '../run/history.ts';
import { GOODS, RULES } from '../engine/data.ts';
/** A drone's fuel tank holds this much */
const TANK = RULES.tank;
import { COLOURS, CRITICAL, FLEET_COLOURS, GREY, STORM, VIEWING, dayName, el, hbars, tip, legend, lines, maxOf, num, short, stacked, type Mark, type Series } from './charts.ts';
import { clearPulses, drawMap, stormPulse, type MapState } from './map.ts';
import { initWorkshop } from './workshop.ts';
import * as Stats from './stats.ts';
import type { RunFile } from '../run/runfile.ts';
import { withoutLevel } from '../cards/level.ts';

declare const __PROGRAMS__: Record<string, string>;
declare const __DECKS__: SampleDeck[];
const PROGRAMS = __PROGRAMS__;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
/**
 * The speed slider is logarithmic: each of its 30 steps is about a quarter faster than the one before,
 * from 0.1 to 100 game days a second; its last position runs as fast as the game can
 */
const SPEED_STEPS = 30;
const speedAt = (v: number): Speed => v > SPEED_STEPS ? 'max' : Math.round(10 ** (v / 10 - 1) * 1000) / 1000;
const speedName = (s: Speed): string => s === 'max' ? 'As fast as it goes'
  : `${s < 10 ? Number(s.toPrecision(2)) : Math.round(s)} ${s === 1 ? 'day' : 'days'}/s`;

let worker: Worker | null = null;
let world: WorldView | null = null;
let rows: DayRow[] = [];
/** The day rows the charts show: every day, or up to the day being looked back at (#99) */
let shown: DayRow[] = [];
let last: Tick | null = null;
/** Storms counted so far in the live run, to pulse the map when one strikes */
let stormsSeen = 0;
let speed: Speed = 1;
let paused = false;
let dirty = false;
const mapState: MapState = { picked: null };
let inspecting: number | null = null;
/** The company whose stats page shows (#company), in the game being played */
let companyShown: number | null = null;
/** The past day being looked at, or null for now (#25) */
let viewing: number | null = null;
/** What this run is, for keeping its result */
let setup: { seed: string; days: number | null; storms: boolean; fleet: string; code: string; fleets: number; deck: string; deckKey: string } | null = null;
/** A game is playing (not over) */
let running = false;
/** Looking back is open while the game is paused or over (or before one starts) */
const reviewOpen = (): boolean => !running || paused;
/** For each company in the game, the deck card it plays (null: none, as in a replay): saving that card updates it */
let fromDeck: (number | null)[] = [];
/** Cards launched mid-run, waiting to join: the deck card each is */
let launching: (number | null)[] = [];
/** Changes the player made in this game, kept to save and replay it */
let changes: RunChange[] = [];
/** An update sent to several companies at once: those still to answer, and how they went */
let updating = { left: 0, done: [] as string[], failed: [] as string[] };
let kept = false;

/** A run's result, kept in this browser (no server) */
interface Result { when: number; seed: string; days: number; storms: boolean;
  /** A game with no limit: days is how long it played until it was stopped */
  open?: boolean;
  /** The player changed code or launched cards while it played */
  changed?: boolean; fleet: string; code: string; total: number; records: Record<string, number>;
  /** How many fleets played (1 if left out); with several, `fleet` names them all and `winner` the one that won */
  fleets?: number; winner?: string;
  /** The deck that played (#62): its name, a fingerprint of its cards, starts and days, and each company's line */
  deck?: string; deckKey?: string; companies?: { name: string; points: number; place: number }[] }
const RESULTS = 'frontiers:results', KEEP = 300;
const results = (): Result[] => { try { return JSON.parse(localStorage.getItem(RESULTS) ?? '[]') as Result[]; } catch { return []; } };
/** A short fingerprint of a fleet's code, so runs of the same code can be told apart */
function fingerprint(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(16).padStart(8, '0');
}

// ---- Setup ------------------------------------------------------------------

const workshop = initWorkshop(PROGRAMS, __DECKS__,
  { open: () => running, launch: (c, card) => launchCompany(c, card), update: (card, code, name) => updateCard(card, code, name),
    hasStats: card => !!world && fromDeck.includes(card), stats: card => { const f = fromDeck.indexOf(card); if (f >= 0) openCompany(f); },
    deckChanged: () => { dirty = true; } });

/** The header's company count: those playing in the game under way, or else those in the colony */
function showCompanyCount(): void {
  const playing = running && world ? world.fleets.length : null;
  const n = playing ?? workshop.deck().length;
  const a = $('nav-companies');
  a.textContent = `${n.toLocaleString('en')} ${n === 1 ? 'company' : 'companies'}`;
  a.title = playing !== null ? 'Companies playing in this game: open the colony' : 'Companies in your colony: open it';
}

// The pages, and the lessons page: each sample with its description, to open in the workshop
initNav(page => {
  Stats.track('screen', { name: page });
  // The workshop opens only from the deck, with a card to edit (#78)
  if (page === 'workshop' && !workshop.editing()) { redirect('deck'); return; }
  // A company's stats page opens from its card or the standings, in a game
  if (page === 'company' && (companyShown === null || !world)) { redirect('deck'); return; }
  send({ type: 'company', fleet: page === 'company' ? companyShown : null });
  document.body.classList.toggle('editing', page === 'workshop');
  if (page === 'deck') { workshop.showDeck(); showDeckResults(); }
  if (page === 'library') workshop.showLibrary(); relayTechMap(); dirty = true; });
window.addEventListener('resize', () => { relayTechMap(); dirty = true; });
/** A lessons-page entry: a title, what it is, and a button */
function lessonItem(title: string, text: string, label: string, act: () => void): HTMLLIElement {
  const li = document.createElement('li');
  li.innerHTML = '<h2></h2><p></p>';
  li.querySelector('h2')!.textContent = title;
  li.querySelector('p')!.textContent = text;
  const b = document.createElement('button');
  b.type = 'button'; b.className = 'primary'; b.textContent = label;
  b.onclick = act;
  li.appendChild(b);
  return li;
}
/** A lesson of one company: its card as a deck of its own */
const openCard = (file: string) => { Stats.track('lesson_open', { card: file }); workshop.openSampleCard(file); go('deck'); };
/** A sample company: added to the deck */
const addCard = (file: string) => { Stats.track('sample_add', { card: file }); workshop.addSample(file); go('deck'); };
const openDeck = (name: string) => { Stats.track('lesson_open', { deck: name }); workshop.openSampleDeck(name); go('deck'); };
/** The sample cards' names: the only card names sent with the counts */
const SAMPLE_NAMES = new Set(Object.values(PROGRAMS).map(code => describe(code).name));
// The lessons in order: a lesson of one company is a card, one of several a deck
const lessonNumber = (name: string) => Number(name.match(/^Lesson (\d+)/)?.[1] ?? 0);
const lessons = [
  ...Object.entries(PROGRAMS).filter(([file]) => /^lesson\d+$/.test(file)).map(([file, code]) => {
    const info = describe(code);
    const n = lessonNumber(info.name);
    return { n, li: lessonItem(info.name, info.fields.description ?? info.tagline, 'Open on the Colony page', () => openCard(file)) };
  }),
  ...__DECKS__.filter(d => d.lesson).map(d => ({ n: d.lesson!,
    li: lessonItem(d.name, `${d.description} ${d.cards.length} companies.`, 'Open on the Colony page', () => openDeck(d.name)) })),
].sort((a, b) => a.n - b.n);
$('lessons').replaceChildren(...lessons.map(l => l.li));
$('sample-decks').replaceChildren(...__DECKS__.filter(d => !d.lesson).map(d =>
  lessonItem(d.name, `${d.description} ${d.cards.length} companies.`, 'Open on the Colony page', () => openDeck(d.name))));
// Every other sample card: a company to add to a deck, or to read and change
$('sample-cards').replaceChildren(...Object.entries(PROGRAMS).filter(([file]) => !/^lesson/.test(file) && file !== 'bootstrap').map(([file, code]) => {
  const info = describe(code);
  return lessonItem(info.name, info.fields.description ?? info.tagline, 'Add to the deck', () => addCard(file));
}));

{
  const box = $<HTMLInputElement>('speed-slider');
  box.max = String(SPEED_STEPS + 1);
  box.oninput = () => {
    speed = speedAt(+box.value);
    $('speed-label').textContent = speedName(speed);
    send({ type: 'speed', speed });
  };
}

/** One button: Run starts the deck, then pauses the game and runs it on */
function togglePause(): void {
  paused = !paused;
  $('start').textContent = paused ? 'Run' : 'Pause';
  send({ type: 'pause', paused });
  // Resuming closes looking back: back to the colony as it is now
  if (!paused) { if (viewing !== null) view(null); else lookback(); }
  if (!paused && running) status('Running.');
  dirty = true;
}
$('stop').onclick = () => {
  if (!running) return;
  ($('stop') as HTMLButtonElement).disabled = true;
  status('Stopping…');
  send({ type: 'stop' });
};

// ---- Changing the game while it plays ----------------------------------------------

/** A company's name in the game: its card and the drone it starts with; the same twice is numbered */
/** A company launched mid-game is named by its card; the same card launched again is numbered */
function companyName(card: string): string {
  const base = card, taken = new Set(world?.fleets ?? []);
  if (!taken.has(base)) return base;
  let n = 2;
  while (taken.has(`${base} ${n}`)) n++;
  return `${base} ${n}`;
}

/** Launches a deck's card into the game now, as a new company */
function launchCompany(c: Company, card: number | null): void {
  if (!running || !world) return;
  if ((world.fleets.length + launching.length) >= MAX_FLEETS) { status(`Couldn't launch ${c.name}: a game has at most ${MAX_FLEETS} companies.`); return; }
  const bad = cardErrors(c.code)[0];
  if (bad) { status(`Couldn't launch ${c.name}: ${bad}`); return; }
  launching.push(card);
  status(`Launching ${c.name}…`);
  send({ type: 'add', name: companyName(c.name), start: c.start, source: c.code });
}

/** A deck card was saved while the game plays: every company playing it takes the new code */
function updateCard(card: number, code: string, name: string): void {
  if (!running) return;
  const targets = fromDeck.flatMap((c, i) => (c === card ? [i] : []));
  if (!targets.length) { status(`Saved ${name}. It isn't playing in this game: press Launch now on the Colony page to play it.`); return; }
  const bad = cardErrors(code)[0];
  if (bad) { status(`Saved ${name}, but its companies in the game carry on with the old code: ${bad}`); return; }
  updating = { left: targets.length, done: [], failed: [] };
  // A new name (the card was replaced, or renamed) renames its company in the game
  for (const fleet of targets) send({ type: 'code', fleet, source: code, ...(world!.fleets[fleet] !== name ? { name } : {}) });
  status(`Updating ${targets.length === 1 ? world!.fleets[targets[0]] : `${targets.length} companies`}…`);
}

/** The company filter's choices, after a company joins or is renamed */
function listCompanies(): void {
  const companies = $<HTMLSelectElement>('drone-company');
  companies.hidden = world!.fleets.length < 2;
  options(companies, [['', 'Every company'], ...world!.fleets.map((n, i) => [String(i), n] as [string, string])], companies.value);
}

/** The simulation made (or couldn't make) a change the player asked for */
function changed(m: Extract<FromSim, { type: 'changed' }>): void {
  const c = m.change;
  if (c.type === 'add') {
    const ours = launching.shift() ?? null;
    if (m.why !== undefined) { status(`Couldn't launch ${c.name}: ${m.why}.`); return; }
    world!.fleets.push(c.name);
    fromDeck.push(ours);
    listCompanies();
    for (const id of ['fleets-card', 'fleet-trade-card', 'fleet-output-card', 'fleet-money-card']) $(id).hidden = world!.fleets.length < 2;
    status(`Launched ${c.name}: it arrives now with its first drone.`);
  } else {
    const was = world?.fleets[c.fleet] ?? `company ${c.fleet + 1}`;
    const renamed = m.why === undefined && c.name !== undefined && c.name !== was;
    if (renamed) { world!.fleets[c.fleet] = c.name!; listCompanies(); }
    (m.why === undefined ? updating.done : updating.failed).push(renamed ? `${c.name} (which took over ${was}'s drones, credits and goods)` : was);
    if (--updating.left <= 0) {
      const { done, failed } = updating;
      status((done.length ? `Updated ${done.length === 1 ? done[0] : `${done.length} companies`}: their drones start the new code as they next act.` : '') +
        (failed.length ? ` Couldn't update ${failed.join(', ')}: ${m.why ?? 'see the events'}. ${failed.length === 1 ? 'It carries' : 'They carry'} on with the old code.` : ''));
    }
    if (m.why !== undefined) return;
  }
  changes.push(c);
  workshop.showDeck();
  dirty = true;
}
let filterTimer = 0;
$<HTMLInputElement>('filter').oninput = e => {
  clearTimeout(filterTimer);
  const text = (e.target as HTMLInputElement).value;
  filterTimer = window.setTimeout(() => send({ type: 'filter', text }), 150);
};
$<HTMLSelectElement>('drone-company').onchange = e => showCompany((e.target as HTMLSelectElement).value === '' ? null : Number((e.target as HTMLSelectElement).value));
/** Shows only one company's drones in the drone table (null: every company) */
/** Opens a company's stats page */
function openCompany(fleet: number): void {
  companyShown = fleet;
  send({ type: 'company', fleet });
  if (currentPage() === 'company') dirty = true; else go('company');
}

/** Opens a drone's own page (not in the menu: reached from its company's page or the drone table on the Star System page) */
function openDrone(id: number): void {
  inspecting = id;
  send({ type: 'inspect', drone: id });
  go('drones', $('inspect'));
}

function showCompany(fleet: number | null): void {
  $<HTMLSelectElement>('drone-company').value = fleet === null ? '' : String(fleet);
  send({ type: 'filter', text: $<HTMLInputElement>('filter').value, fleet });
}

// ---- Looking back (#25) -------------------------------------------------------

const slider = $<HTMLInputElement>('day-slider');
/** Look at the end of a past day, or now (null) */
function view(day: number | null): void {
  if (day !== null && !reviewOpen()) { status('Pause or stop the game to look back at a past day.'); return; }
  const ended = last?.daysEnded ?? 0;
  viewing = day === null || day >= ended ? null : Math.max(0, day);
  slider.value = String(viewing ?? ended);
  send({ type: 'view', day: viewing });
  lookback();
}
function lookback(): void {
  const ended = last?.daysEnded ?? 0;
  slider.max = String(ended);
  if (document.activeElement !== slider) slider.value = String(viewing ?? ended);
  slider.disabled = ended === 0 || !reviewOpen();
  $<HTMLButtonElement>('day-prev').disabled = ended === 0 || viewing === 0;
  $<HTMLButtonElement>('day-next').disabled = viewing === null;
  $('day-label').textContent = viewing === null ? 'Now' : `End of ${dayName(viewing)}`;
  document.body.classList.toggle('viewing', viewing !== null);
}
slider.oninput = () => view(+slider.value);
$('day-prev').onclick = () => view((viewing ?? last?.daysEnded ?? 0) - 1);
$('day-next').onclick = () => view(viewing === null ? null : viewing + 1);
let marketFilter = '';
/** The market being explored (#25) */
let exploring: { place: number; good: string } | null = null;
/** Picks a body on the map, and shows the drones there in the table (null: none) */
function pickBody(id: number | null): void {
  mapState.picked = id;
  const f = $<HTMLInputElement>('filter');
  f.value = id === null ? '' : world!.bodies[id].name;
  send({ type: 'filter', text: f.value });
  dirty = true;
}

/** Opens a good's market: where it trades most, or at home if it hasn't traded yet */
function openMarket(good: string): void {
  if (!world) { go('market'); return; }
  const places = (last?.markets ?? []).filter(m => m.good === good).map(m => m.place);
  explore(places.includes(world.arrival) || !places.length ? world.arrival : places[0], good);
  $<HTMLInputElement>('market-filter').value = good; marketFilter = good;
  go('market', $('explorer-card'));
}

function explore(place: number, good: string): void {
  exploring = { place, good };
  send({ type: 'explore', place, good });
  dirty = true;
}
$<HTMLSelectElement>('ex-place').onchange = e => {
  const place = +(e.target as HTMLSelectElement).value;
  const goods = (last?.markets ?? []).filter(m => m.place === place).map(m => m.good);
  explore(place, exploring && goods.includes(exploring.good) ? exploring.good : goods.sort()[0] ?? 'ferrite');
};
$<HTMLSelectElement>('ex-good').onchange = e => { if (exploring) explore(exploring.place, (e.target as HTMLSelectElement).value); };
$<HTMLInputElement>('market-filter').oninput = e => { marketFilter = (e.target as HTMLInputElement).value.trim().toLowerCase(); dirty = true; };

$('setup').onsubmit = e => { e.preventDefault(); if (running) togglePause(); else start(); };

/** Watch a game: the first step for a new player. It plays the companies already in the colony (or carries on
 *  the game under way) and opens the Star System page to watch it */
function watchGame(): void {
  if (!running) start();
  else if (paused) togglePause();
  if (running) go('colony');
}
for (const b of document.querySelectorAll<HTMLButtonElement>('.watch-game')) b.onclick = watchGame;

function send(m: ToSim): void { worker?.postMessage(m); }

/** The game being played: its recipe */
let recipe: Omit<RunFile, 'result' | 'saved' | 'game' | 'format' | 'version'> | null = null;
let ended: { ended: string } | null = null;
let runStarted = 0;   // performance.now() when the game began (for the counts)

function start(): void {
  // No limit: the game plays on until the player stops it
  const days = null;
  // The deck's companies (#62): each card is one company, named by its card, and all arrive at the start
  const deckErrors = workshop.deckErrors();
  if (deckErrors.length) { status(`Fix the deck first: ${deckErrors[0]}`); go('deck'); return; }
  const fleets = workshop.deck().map(c => ({ name: c.name, source: c.code, start: c.start, day: 0 }));
  const bad = fleets.find(f => !hasCompany(f.source));
  if (bad) { status(`Fix the deck first: ${bad.name} has no company function (async function company(me) { ... }).`); go('deck'); return; }
  // The star system: the name typed, or a new random one (#90); it stays in the box, so Run again plays it again
  const box = $<HTMLInputElement>('seed');
  const system = box.value.trim() || randomSystemName();
  box.value = system;
  shareSystem(system);
  // One scenario, storms always on
  launch({ scenario: 'first-landing', seed: system, days, storms: true, fleets });
}

/** The star system can't change while a game plays: it is the game's seed */
function lockSystem(locked: boolean): void {
  const box = $<HTMLInputElement>('seed');
  box.readOnly = locked;
  box.title = locked ? 'The game being played is in this star system: stop it to pick another' : box.dataset.title ?? '';
  $<HTMLButtonElement>('dice').disabled = locked;
}
$<HTMLInputElement>('seed').dataset.title = $<HTMLInputElement>('seed').title;

/** Puts the star system in the page's address, so a link to the page shares it */
function shareSystem(system: string): void {
  const url = new URL(location.href);
  url.searchParams.delete('seed');
  url.searchParams.set('system', system);
  history.replaceState(history.state, '', url);
}
// A link can name the system (older links: ?seed=); the dice picks a new one
{
  const params = new URLSearchParams(location.search);
  const named = params.get('system') ?? params.get('seed');
  if (named) $<HTMLInputElement>('seed').value = named;
  $('dice').onclick = () => { $<HTMLInputElement>('seed').value = randomSystemName(); };
}

/** Plays the deck */
function launch(r: NonNullable<typeof recipe>): void {
  recipe = r;
  ended = null;
  running = true;
  lockSystem(true);
  fromDeck = workshop.deck().map(c => c.card).slice(0, r.fleets.length);
  launching = []; changes = [];
  companyShown = null;
  if (currentPage() === 'company') go('deck');
  ($('stop') as HTMLButtonElement).disabled = false;
  if (currentPage() === 'home' || currentPage() === 'deck') go('colony');
  worker?.terminate();
  shownFindings = '';
  world = null; rows = []; shown = []; feedShown = null; last = null; stormsSeen = 0; clearPulses(); paused = false; inspecting = null; viewing = null; exploring = null; activityFilter = {}; waitQuery = { kind: 'drone' }; mapState.picked = null;
  lookback();
  $('feed').replaceChildren();
  $('inspect').innerHTML = '<h2>Drone</h2><p class="note">Open a drone from its company\'s page (Stats on its card) or from the drone table on the Star System page.</p>';
  droneTitle('Drone');
  $<HTMLInputElement>('filter').value = '';
  $('start').textContent = 'Pause';
  status('Starting…');
  worker = new Worker(new URL('./sim.js', import.meta.url), { type: 'module', name: 'simulation' });
  worker.onmessage = e => receive(e.data as FromSim);
  worker.onerror = e => status(`The simulation failed: ${e.message}`);
  const { days, fleets } = r;
  setup = { seed: r.seed, days, storms: r.storms,
    fleet: fleets.map(f => f.name).join(' vs '), code: fingerprint(fleets.map(f => withoutLevel(f.source)).join('\u0000')), fleets: fleets.length,
    deck: workshop.deckName(), deckKey: deckKey(fleets.map(f => ({ code: f.source, start: f.start ?? '', day: f.day ?? 0 }))) };
  kept = false;
  const several = fleets.length > 1;
  for (const id of ['fleets-card', 'fleet-trade-card', 'fleet-output-card', 'fleet-money-card']) $(id).hidden = !several;
  const samples = fleets.filter(f => SAMPLE_NAMES.has(f.name)).map(f => f.name);
  runStarted = performance.now();
  Stats.track('run_start', { companies: fleets.length, samples: samples.length, sample_names: samples,
    own: fleets.length - samples.length, again: !!r.changes || r.stopRound !== undefined });
  send({ type: 'start', seed: setup.seed, days, fleets, speed, storms: setup.storms,
    ...(r.changes ? { changes: r.changes } : {}), ...(r.stopRound !== undefined ? { stopRound: r.stopRound } : {}) });
  showResults(null);
  workshop.showDeck();
}

function status(text: string): void { $('status').textContent = text; }

// ---- Messages ---------------------------------------------------------------

function receive(m: FromSim): void {
  if (m.type === 'world') {
    world = m.world;
    const companies = $<HTMLSelectElement>('drone-company');
    companies.hidden = world.fleets.length < 2;
    options(companies, [['', 'Every company'], ...world.fleets.map((n, i) => [String(i), n] as [string, string])], '');
    $('map-title').textContent = `${m.world.system}: the star ${m.world.star}`;
    workshop.showDeck();
    dirty = true;
  } else if (m.type === 'tick') {
    for (const r of m.rows) rows.push(r);
    // A storm while watching the run live: a pulse of light from the star
    if (m.viewing === null) {
      if (m.totals.storms > stormsSeen) stormPulse();
      stormsSeen = m.totals.storms;
    }
    last = m;
    addEvents(m.events);
    // A company's program was stopped while the game plays: say so now, as the game may wait for a fix
    if (running) for (const e of m.events) {
      const stop = e.kind === 'stopped' && e.drone === -1 && e.text.match(/^company (\d+) stopped: (.*)$/s);
      if (stop) status(`${world?.fleets[Number(stop[1]) - 1] ?? `Company ${stop[1]}`} was stopped: ${stop[2]}. Fix its card (Edit on the Colony page) and press Save to start it again, or press Stop.`);
    }
    dirty = true;
  } else if (m.type === 'changed') changed(m);
  else if (m.type === 'done') {
    running = false;
    lockSystem(false);
    ($('stop') as HTMLButtonElement).disabled = true;
    paused = false;
    $('start').textContent = 'Run';
    // What the player changed while it played, and where they stopped it
    if (recipe) {
      if (changes.length) recipe.changes = changes;
      if (m.ended === 'player') recipe.stopRound = m.rounds;
    }
    workshop.showDeck();
    const names = world?.fleets ?? [];
    const why = names.length > 1
      ? (m.ended === 'player' ? `You stopped the game on ${dayName(Math.floor((last?.time ?? 0) / 1440))}.` : m.ended === 'stopped' ? 'Every company was stopped.' : m.ended === 'idle' ? 'Every drone stopped: nothing has anything to do.' : 'The run is over.') +
        m.fleets.map((f, i) => f.why ? ` ${names[i]} was stopped: ${f.why}.` : '').join('')
      : m.ended === 'player' ? `You stopped the game on ${dayName(Math.floor((last?.time ?? 0) / 1440))}.`
      : m.ended === 'time' ? 'The run is over.' : m.ended === 'idle' ? 'Every drone stopped: nothing has anything to do.' : `The company was stopped: ${m.why}`;
    if ((m.ended === 'time' || m.ended === 'player') && last) keep(last.score);
    ended = { ended: m.ended };
    const score = last?.score;
    Stats.track('run_end', { ended: m.ended, companies: names.length, day: Math.floor((last?.time ?? 0) / 1440),
      drones: last?.totals.drones ?? 0, launched: last?.totals.launched ?? 0, trades: last?.totals.trades ?? 0,
      score: score?.total ?? 0, milestones: score?.milestones.filter(ms => ms.time !== undefined).length ?? 0,
      stopped_drones: m.stopped.length, stopped_companies: m.fleets.filter(f => f.why).length,
      seconds: Math.round((performance.now() - runStarted) / 1000) });
    if (m.ended !== 'error') Stats.askFeedback('run_end', 'How was that game?');
    status(`${why} ${num(m.decisions)} decisions in ${(m.ms / 1000).toFixed(1)} s` +
      (m.stopped.length ? `; ${m.stopped.length} ${m.stopped.length === 1 ? 'drone' : 'drones'} stopped by mistakes (see the events)` : '') + '.' +
      ' Look back with the slider, or press Run to play the deck again.');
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
  showCompanyCount();
  if (currentPage() === 'industry') drawTechMap($('techmap'), last, openMarket);
  if (!world) return;
  let t = last;
  const day = t ? t.time / 1440 : 0;
  if (t && !paused && $('status').textContent?.startsWith('Starting')) status('Running.');
  if (t && paused && running && !/^(Updated|Launched|Couldn't)/.test($('status').textContent ?? '')) status('Paused. Look back now: the day slider, the explorers and "Why it stalled" are open until you press Run.');
  document.body.classList.toggle('live', !reviewOpen());
  document.body.classList.toggle('looking-back', reviewOpen());
  const len = setup?.days ?? null;
  $('nav-run').textContent = `${ended ? 'Run over' : paused ? 'Paused' : 'Running'}: ${dayName(len ? Math.min(Math.floor(day), len - 1) : Math.floor(day))}${len ? ` of ${len}` : ''}`;
  tiles(t);
  drawMap($('map'), world, t, mapState, id => { pickBody(id); if (id !== null) reveal($('drones').closest('.card')!, 'nearest'); });
  if (!t) return;
  lookback();
  // Looking back (#99): the charts end on the day being looked at, as they were then
  shown = t.viewing === null ? rows : rows.slice(0, t.viewing + 1);
  if (t.viewing !== null && rows[t.viewing]) t = { ...t, current: rows[t.viewing] };
  pastFeed(t);
  whenWords(t.viewing);
  charts(t);
  scorecard(t.score);
  table(t);
  market(t);
  explorer(t);
  activityChart(t);
  inactionChart(t);
  waitsCard(t);
  findingsPanel(t);
  inspector(t.inspect);
  if (currentPage() === 'drones') droneExplorer(t);
  if (currentPage() === 'company') companyPage(t);
}

// ---- A company's stats page --------------------------------------------------

function cells(tr: HTMLTableRowElement, items: [string, string?][]): void {
  for (const [text, cls] of items) {
    const td = document.createElement('td');
    td.textContent = text; if (cls) td.className = cls;
    tr.appendChild(td);
  }
}

function droneRows(body: Element, list: DroneRow[]): void {
  body.replaceChildren(...list.map(d => {
    const tr = document.createElement('tr');
    tr.className = 'link' + (d.hull <= 0 ? ' worn' : '');
    tr.tabIndex = 0;
    tr.title = `Open drone ${d.id}'s page`;
    cells(tr, [[String(d.id), 'n'], [d.identity], [d.where], [d.hull <= 0 ? 'worn out' : d.doing], [`${Math.round(d.hull * 100)}%`, 'n'],
      [d.modules === null ? '–' : `${Math.round(d.modules * 100)}%`, 'n'], [d.credits.toFixed(2), 'n']]);
    tr.onclick = () => openDrone(d.id);
    tr.onkeydown = e => { if (e.key === 'Enter') openDrone(d.id); };
    return tr;
  }));
}

function companyPage(t: Tick): void {
  const f = companyShown;
  if (f === null || !world) return;
  const name = world.fleets[f] ?? `Company ${f + 1}`;
  $('co-name').textContent = name;
  $('co-swatch').style.background = FLEET_COLOURS[f];
  document.title = `${name} · Frontiers`;
  const r: CompanyReport | null = t.company && t.company.fleet === f ? t.company : null;
  const standing = t.score.fleets?.find(s => s.fleet === f);
  $('co-sub').textContent = `${dayName(t.viewing ?? Math.floor(t.time / 1440))}${standing ? `: ${ordinal(standing.place)} of ${world.fleets.length} companies, ${num(standing.points)} points` : ''}. Its drones, and how it trades in the colony's market.`;
  const items: [string, string][] = r ? [
    [num(r.working), 'working drones'], [num(r.launched), 'drones in all'], [short(r.credits), 'credits held'],
    [`${Math.round(r.share * 100)}%`, "of the colony's trade"], [num(r.goods.length), 'goods traded'], [num(r.orders.length), 'standing orders'],
  ] : [['…', 'loading']];
  $('co-tiles').replaceChildren(...items.map(([v, k]) => {
    const d = document.createElement('div');
    d.className = 'tile';
    d.innerHTML = '<div class="v"></div><div class="k"></div>';
    d.querySelector('.v')!.textContent = v;
    d.querySelector('.k')!.textContent = k;
    return d;
  }));

  // Day by day: its own figures (a lone company's are the colony's)
  const all = shown.length && t.current.day <= shown[shown.length - 1].day ? shown : [...shown, t.current];
  const partial = t.current.partial ? t.current.day : -1;
  const marks: Mark[] = all.filter(x => x.storms > 0).map(x => ({ day: x.day, label: 'Storm', colour: STORM, text: 'a solar storm damaged modules' }));
  const day = (pick: (x: FleetDay) => number) => all.map(x => {
    const fd: FleetDay = x.fleets?.[f] ?? (world!.fleets.length === 1
      ? { drones: x.drones, money: Object.values(x.money).reduce((a, v) => a + v, 0), volume: x.volume, output: weighted(x.made) }
      : { drones: 0, money: 0, volume: 0, output: 0 });
    return { day: x.day, values: [pick(fd)] };
  });
  const colour = FLEET_COLOURS[f];
  if (!busy('ch-co-drones')) stacked($('ch-co-drones'), day(x => x.drones), [{ name: 'Working drones', colour }], { partial, marks, unitWord: 'drones', minStep: 1 });
  if (!busy('ch-co-money')) lines($('ch-co-money'), [{ name: 'Credits held', colour, points: day(x => x.money).map(p => ({ day: p.day, v: p.values[0] })) }],
    { first: 0, last: Math.max(t.current.day, 1), marks, fmt: v => short(v) });
  if (!busy('ch-co-volume')) stacked($('ch-co-volume'), day(x => x.volume), [{ name: 'Credits traded', colour }], { partial, marks, unitWord: 'credits', empty: 'No trades yet.' });
  if (!busy('ch-co-output')) stacked($('ch-co-output'), day(x => x.output), [{ name: 'Output', colour }], { partial, marks, unitWord: 'units', empty: 'Nothing made yet.' });
  if (!r) return;

  const each = (credits: number, units: number) => units ? (credits / units).toFixed(2) : '–';
  $('co-goods').querySelector('tbody')!.replaceChildren(...r.goods.map(g => {
    const tr = document.createElement('tr');
    const survey = g.good === 'survey';
    cells(tr, [[survey ? 'surveys' : g.good], [num(g.bought), 'n'], [each(g.paid, g.bought), 'n'], [num(g.sold), 'n'], [each(g.earned, g.sold), 'n'],
      [g.market ? g.market.toFixed(2) : '–', 'n'], [g.own ? num(g.own) : '', 'n'], [(g.earned - g.paid >= 0 ? '+' : '') + short(g.earned - g.paid), 'n']]);
    if (!survey) {
      tr.className = 'link'; tr.tabIndex = 0; tr.title = `Open the market for ${g.good}`;
      tr.onclick = () => openMarket(g.good);
      tr.onkeydown = e => { if (e.key === 'Enter') openMarket(g.good); };
    }
    return tr;
  }));
  const net = r.goods.reduce((a, g) => a + g.earned - g.paid, 0);
  $('co-goods-note').textContent = r.goods.length ? `Altogether it has ${net >= 0 ? 'earned' : 'spent'} ${short(Math.abs(net))} credits more than it ${net >= 0 ? 'spent' : 'earned'} in the market.` : 'It has made no trades yet.';

  $('co-partners').querySelector('tbody')!.replaceChildren(...r.partners.sort((a, b) => (b.sold + b.bought) - (a.sold + a.bought)).map(p => {
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    const sw = document.createElement('span');
    sw.className = 'swatch'; sw.style.background = FLEET_COLOURS[p.fleet];
    if (p.fleet === f) td.append(sw, 'its own drones');
    else {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'link'; b.textContent = world!.fleets[p.fleet] ?? `Company ${p.fleet + 1}`;
      b.onclick = () => openCompany(p.fleet);
      td.append(sw, b);
    }
    tr.appendChild(td);
    cells(tr, [[short(p.sold), 'n'], [short(p.bought), 'n']]);
    return tr;
  }));

  holdChart('co-hold', r.holdings, marks, 'What its drones held');

  $('co-orders').querySelector('tbody')!.replaceChildren(...r.orders.map(o => {
    const tr = document.createElement('tr');
    tr.className = 'link'; tr.tabIndex = 0; tr.title = `Open drone ${o.drone}'s page`;
    cells(tr, [[String(o.drone), 'n'], [o.side === 'sell' ? 'offer' : 'bid'], [o.good], [o.place], [o.price.toFixed(2), 'n'], [num(o.units), 'n']]);
    tr.onclick = () => openDrone(o.drone);
    return tr;
  }));
  $('co-orders-note').textContent = r.orders.length ? '' : 'None of its drones has a standing order now.';
  droneRows($('co-drones').querySelector('tbody')!, r.drones);
  const worn = r.launched - r.working;
  $('co-drones-note').textContent = `${num(r.working)} working${worn ? `, ${num(worn)} worn out` : ''}${r.drones.length < r.launched ? ` (the first ${r.drones.length} shown)` : ''}.`;
}

const ordinal = (n: number) => `${n}${n % 10 === 1 && n % 100 !== 11 ? 'st' : n % 10 === 2 && n % 100 !== 12 ? 'nd' : n % 10 === 3 && n % 100 !== 13 ? 'rd' : 'th'}`;

function tiles(t: Tick | null): void {
  const past = t && t.viewing !== null ? rows.find(r => r.day === t.viewing) : undefined;
  const today = past ?? t?.current;
  const when = past ? 'that day' : 'today';
  const items: [string, string][] = [
    [t && world ? dayName(t.viewing ?? (setup?.days ? Math.min(Math.floor(t.time / 1440), setup.days - 1) : Math.floor(t.time / 1440))) : '–',
      past ? `looking back${setup?.days ? ` (of ${setup.days})` : ''}` : setup?.days ? `of ${setup.days}` : 'no limit'],
    [num(t?.score.total ?? 0), (world?.fleets.length ?? 1) > 1 ? 'colony points' : 'points'],
    ...(t?.score.fleets && t.score.fleets.length > 1 ? [[world!.fleets[t.score.fleets.find(s => s.place === 1)!.fleet] ?? '–', 'leads'] as [string, string]] : []),
    [num(t?.totals.drones ?? 6), (t?.totals.drones ?? 6) === 1 ? 'working drone' : 'working drones'],
    [num(t?.totals.launched ?? 0), 'launched'],
    [num(today?.trades ?? 0), `trades ${when}`],
    [short(today?.volume ?? 0), `credits traded ${when}`],
    [num(t?.totals.surveys ?? 0), t?.totals.surveys === 1 ? 'survey made' : 'surveys made'],
    [num(t?.totals.storms ?? 0), t?.totals.storms === 1 ? 'solar storm' : 'solar storms'],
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
  // A chart not drawn yet is drawn, even under the pointer (as when a page opens under it)
  return !!box.firstChild && (box.matches(':hover') || document.activeElement === box);
}

function charts(t: Tick): void {
  // The day so far, unless the run is over and it's the last row already
  const all = shown.length && t.current.day <= shown[shown.length - 1].day ? shown : [...shown, t.current];
  const partial = t.current.partial ? t.current.day : -1;
  const first = 0, lastDay = Math.max(t.current.day, 1);
  const marks: Mark[] = all.filter(r => r.storms > 0).map(r => ({ day: r.day, label: 'Storm', colour: STORM,
    text: r.storms === 1 ? 'a solar storm damaged modules' : `${r.storms} solar storms damaged modules` }));
  if (t.viewing !== null) marks.push({ day: t.viewing, label: 'Viewing', colour: VIEWING, text: 'the day you are looking back at' });
  // Charts of how things stand show the day being looked at
  const at = (t.viewing !== null ? rows.find(r => r.day === t.viewing) : undefined) ?? t.current;

  // Drones by role: the first six roles in their colours, the rest as "other"
  const named = t.roles.slice(0, COLOURS.length), more = t.roles.length > COLOURS.length;
  const roleSeries: Series[] = [...named.map(r => ({ name: r, colour: roleColour(r) })), ...(more ? [{ name: 'other', colour: GREY }] : [])];
  legend($('lg-roles'), roleSeries);
  if (!busy('ch-roles')) stacked($('ch-roles'), all.map(r => ({ day: r.day, values: [
    ...named.map(x => r.byRole[x] ?? 0),
    ...(more ? [Object.entries(r.byRole).filter(([x]) => !named.includes(x)).reduce((s, [, n]) => s + n, 0)] : []),
  ] })), roleSeries, { partial, marks, unitWord: 'drones', minStep: 1 });

  if (!busy('ch-volume')) stacked($('ch-volume'), all.map(r => ({ day: r.day, values: [r.volume] })),
    [{ name: 'Credits traded', colour: COLOURS[0] }], { partial, marks, empty: 'No trades yet.' });

  const priceSeries = PRICED.map((g, i) => ({ name: g, colour: COLOURS[i] }));
  legend($('lg-prices'), priceSeries.map(s => ({ ...s, kind: 'line' as const })));
  if (!busy('ch-prices')) lines($('ch-prices'), priceSeries.map(s => ({ ...s, points: shown.map(r => ({ day: r.day, v: r.price[s.name] ?? null })) })),
    { first, last: Math.max(1, shown.length - 1), marks, empty: 'Prices appear once a day of trading is over.', fmt: v => v.toFixed(2) });

  if (!busy('ch-money')) {
    const money = Object.entries(at.money).filter(([, c]) => c > 0.005).sort((a, b) => b[1] - a[1]);
    hbars($('ch-money'), money.map(([role, c]) => ({ label: role, colour: roleColour(role), segs: [c] })),
      [{ name: 'Credits', colour: COLOURS[0] }], { fmt: v => short(v) });
  }

  const kind = (g: string) => (GOODS as Record<string, { kind: string } | undefined>)[g]?.kind;
  const groups: [string, (g: string) => boolean][] = [
    ['refined (metal, fuel, silicon, ...)', g => kind(g) === 'refined'],
    ['parts (plates, circuits, chips, ...)', g => kind(g) === 'part'],
    ['equipment (modules, hull kits)', g => kind(g) === 'equipment'],
  ];
  const madeSeries = groups.map(([name], i) => ({ name, colour: COLOURS[i] }));
  legend($('lg-made'), madeSeries);
  if (!busy('ch-made')) stacked($('ch-made'), all.map(r => ({ day: r.day, values: groups.map(([, is]) =>
    Object.entries(r.made).filter(([g]) => is(g)).reduce((s, [, n]) => s + n, 0)) })), madeSeries,
  { partial, marks, unitWord: 'units', empty: 'Nothing made yet.' });

  if (world && world.fleets.length > 1) {
    // Companies past the sixth share one grey "Other companies" series, so colours stay readable (#62)
    const named = Math.min(world.fleets.length, COLOURS.length);
    const fleetSeries = [...world.fleets.slice(0, named).map((name, i) => ({ name, colour: FLEET_COLOURS[i] })),
      ...(world.fleets.length > named ? [{ name: world.fleets.length - named === 1 ? world.fleets[named] : `${world.fleets.length - named} other companies`, colour: GREY }] : [])];
    const byCompany = (pick: (f: FleetDay) => number) => all.map(r => {
      const v = world!.fleets.map((_, i) => r.fleets?.[i] ? pick(r.fleets[i]) : 0);
      return { day: r.day, values: [...v.slice(0, named), ...(v.length > named ? [v.slice(named).reduce((a, x) => a + x, 0)] : [])] };
    });
    for (const id of ['lg-fleets', 'lg-fleet-trade', 'lg-fleet-output']) legend($(id), fleetSeries);
    if (!busy('ch-fleets')) stacked($('ch-fleets'), byCompany(f => f.drones), fleetSeries, { partial, marks, unitWord: 'drones', minStep: 1 });
    if (!busy('ch-fleet-trade')) stacked($('ch-fleet-trade'), byCompany(f => f.volume), fleetSeries, { partial, marks, unitWord: 'credits', empty: 'No trades yet.' });
    if (!busy('ch-fleet-output')) stacked($('ch-fleet-output'), byCompany(f => f.output), fleetSeries, { partial, marks, unitWord: 'units', empty: 'Nothing made yet.' });
    if (!busy('ch-fleet-money')) hbars($('ch-fleet-money'), world.fleets.map((name, i) => ({ label: name, colour: FLEET_COLOURS[i],
      segs: [at.fleets?.[i]?.money ?? 0] })), [{ name: 'Credits', colour: COLOURS[0] }], { fmt: v => short(v) });
  }

  const ores = ['ferrite', 'ice', 'silicate', 'carbonite', 'iridite', 'helion'];
  const oreSeries = ores.map((o, i) => ({ name: o, colour: COLOURS[i] }));
  legend($('lg-ore'), oreSeries.map(s => ({ ...s, kind: 'line' as const })));
  if (!busy('ch-ore')) lines($('ch-ore'), oreSeries.map(s => ({ ...s, points: all.map(r => ({ day: r.day, v: r.reserve[s.name] ?? 0 })) })),
    { first, last: lastDay, marks });
}

const feed = () => $('feed');
/** Words that say "now", or name the day being looked back at */
function whenWords(day: number | null): void {
  for (const el of document.querySelectorAll<HTMLElement>('[data-past]'))
    el.textContent = day === null ? el.dataset.now! : el.dataset.past!.replace('{day}', dayName(day));
}
/** Which day's events the look-back feed shows */
let feedShown: number | null = null;
/** Looking back: the events up to the end of that day, in place of the live feed */
function pastFeed(t: Tick): void {
  const past = t.viewing !== null;
  $('feed').hidden = past;
  $('feed-past').hidden = !past;
  $('feed-title').textContent = past ? `Events to the end of ${dayName(t.viewing!)}` : 'Events';
  if (!past) { feedShown = null; return; }
  if (feedShown === t.viewing || !t.pastEvents) return;
  feedShown = t.viewing;
  $('feed-past').replaceChildren(...[...t.pastEvents].reverse().map(eventItem));
}
function eventItem(e: GameEvent): HTMLLIElement {
  const li = document.createElement('li');
  li.className = e.kind;
  const t = document.createElement('time');
  const d = Math.floor(e.time / 1440), h = Math.floor(e.time % 1440 / 60);
  t.textContent = `${dayName(d)} ${String(h).padStart(2, '0')}h`;
  const s = document.createElement('span');
  s.textContent = e.text;
  li.append(t, s);
  return li;
}
function addEvents(events: GameEvent[]): void {
  if (!events.length) return;
  const list = feed();
  const items = events.filter(e => e.kind !== 'traded').map(eventItem);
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
    tr.children[1].prepend(picture(dronePicture(r.identity), 'thumb'));
    if (world && world.fleets.length > 1) {
      // Which fleet it's in: a swatch before its identity
      const sw = document.createElement('span');
      sw.className = 'swatch'; sw.style.background = FLEET_COLOURS[r.fleet];
      sw.title = world.fleets[r.fleet];
      tr.children[1].prepend(sw);
    }
    tr.onclick = () => openDrone(r.id);
    return tr;
  }));
  $('table-note').textContent = t.tableTotal > t.table.length ? `Showing ${t.table.length} of ${num(t.tableTotal)} drones: filter to find others.`
    : `${num(t.tableTotal)} ${t.tableTotal === 1 ? 'drone' : 'drones'}.`;
}

function market(t: Tick): void {
  const past = t.viewing !== null;
  $('market-title').textContent = past ? `Market on ${dayName(t.viewing!)}` : 'Market today';
  const f = marketFilter;
  const list = f ? t.market.filter(r => r.good.toLowerCase().includes(f) || r.place.toLowerCase().includes(f)) : t.market;
  const money = (v?: number) => v === undefined ? '–' : v.toFixed(2);
  const quote = (units?: number, price?: number) => price === undefined ? '–' : `${num(units ?? 0)} for ${price.toFixed(2)}`;
  const body = document.querySelector('#market tbody')!;
  body.replaceChildren(...list.map((r: MarketRow) => {
    const tr = document.createElement('tr');
    // Wanted but none offered, or offered and nothing sold: where a market gets stuck
    const stuck = (r.wanted > 0 && r.offered === 0) || (r.offered > 0 && r.units === 0);
    for (const [v, cls, tip] of [[r.place, ''], [r.good, ''], [r.units ? num(r.units) : '–', 'n'], [money(r.average), 'n'],
      [r.low === undefined ? '–' : r.low === r.high ? money(r.low) : `${money(r.low)}–${money(r.high)}`, 'n'],
      // The best bid and ask with the units at that price: "5 for 67.93"; all units wanted or offered in the tooltip
      [quote(r.bidUnits, r.bid), r.wanted && !r.offered ? 'n want' : 'n', r.wanted ? `${num(r.wanted)} wanted in all` : ''],
      [quote(r.askUnits, r.ask), r.offered && !r.units ? 'n want' : 'n', r.offered ? `${num(r.offered)} offered in all` : '']] as [string, string, string?][]) {
      const td = document.createElement('td');
      td.textContent = v; td.className = cls;
      if (tip) td.title = tip;
      tr.appendChild(td);
    }
    if (stuck) tr.title = r.wanted > 0 && r.offered === 0 ? 'Wanted, but none offered' : 'Offered, but none sold';
    const place = world!.bodies.find(b => b.name === r.place)?.id;
    if (place !== undefined) {
      if (exploring && exploring.place === place && exploring.good === r.good) tr.classList.add('picked');
      tr.onclick = () => { explore(place, r.good); reveal($('explorer-card'), 'nearest'); };
    }
    return tr;
  }));
  $('market-note').textContent = list.length ? (past
    ? `What traded on ${dayName(t.viewing!)} at each place, and each order book at the end of that day. Amber: wanted but none offered, or offered and none sold.`
    : 'What traded today at each place, and each order book now. Amber: wanted but none offered, or offered and none sold.')
    : past ? 'Nothing traded or on offer that day.' : 'Nothing traded or on offer yet today.';
}

/** Fills a select with options, keeping it alone if they haven't changed */
function options(select: HTMLSelectElement, items: [string, string][], value: string): void {
  const key = items.map(([v, l]) => `${v}=${l}`).join('|');
  if (select.dataset.key !== key) {
    select.replaceChildren(...items.map(([v, l]) => { const o = document.createElement('option'); o.value = v; o.textContent = l; return o; }));
    select.dataset.key = key;
  }
  if (document.activeElement !== select) select.value = value;
}

function explorer(t: Tick): void {
  if (!world) return;
  // Start with the busiest good at the arrival body once there is a market to explore
  if (!exploring && t.markets.length) {
    const home = t.markets.filter(m => m.place === world!.arrival).map(m => m.good);
    const traded = (g: string) => t.market.find(r => r.place === world!.bodies[world!.arrival].name && r.good === g)?.units ?? 0;
    const good = home.includes('ferrite') ? 'ferrite' : home.sort((a, b) => traded(b) - traded(a))[0];
    if (good) explore(world.arrival, good);
  }
  const places = [...new Set(t.markets.map(m => m.place))].sort((a, b) => a - b);
  const ex = exploring;
  options($('ex-place'), places.map(p => [String(p), world!.bodies[p].name]), ex ? String(ex.place) : '');
  options($('ex-good'), t.markets.filter(m => m.place === ex?.place).map(m => m.good).sort().map(g => [g, g]), ex?.good ?? '');
  const data = t.explorer && ex && t.explorer.place === ex.place && t.explorer.good === ex.good ? t.explorer.days : null;
  if (!data) return;
  const marks: Mark[] = shown.filter(r => r.storms > 0).map(r => ({ day: r.day, label: 'Storm', colour: STORM, text: 'solar storm' }));
  if (t.viewing !== null) marks.push({ day: t.viewing, label: 'Viewing', colour: VIEWING, text: 'the day you are looking back at' });
  const first = 0, lastDay = Math.max(1, data.length - 1);
  const partial = t.current.partial ? t.current.day : -1;
  // The average paid is drawn last, on top of the bid and ask it often meets
  const priceSeries = [{ name: 'best bid', colour: COLOURS[2] }, { name: 'best ask', colour: COLOURS[1] }, { name: 'average paid', colour: COLOURS[0] }];
  legend($('lg-ex-price'), priceSeries.map(s => ({ ...s, kind: 'line' as const })));
  const fmt = (v: number) => v.toFixed(2);
  if (!busy('ch-ex-price')) lines($('ch-ex-price'), [
    { ...priceSeries[0], points: data.map(d => ({ day: d.day, v: d.bid ?? null })) },
    { ...priceSeries[1], points: data.map(d => ({ day: d.day, v: d.ask ?? null })) },
    { ...priceSeries[2], points: data.map(d => ({ day: d.day, v: d.average ?? null })) },
  ], { first, last: lastDay, marks, fmt, empty: 'Never traded or quoted here.' });
  if (!busy('ch-ex-units')) stacked($('ch-ex-units'), data.map(d => ({ day: d.day, values: [d.units] })),
    [{ name: 'Units traded', colour: COLOURS[0] }], { partial, marks, unitWord: 'units', empty: 'Never traded here.' });
  const bookSeries = [{ name: 'wanted', colour: COLOURS[3] }, { name: 'offered', colour: COLOURS[4] }];
  legend($('lg-ex-book'), bookSeries.map(s => ({ ...s, kind: 'line' as const })));
  const ended = data.filter(d => d.offered !== undefined);
  if (!busy('ch-ex-book')) lines($('ch-ex-book'), [
    { ...bookSeries[0], points: ended.map(d => ({ day: d.day, v: d.wanted! })) },
    { ...bookSeries[1], points: ended.map(d => ({ day: d.day, v: d.offered! })) },
  ], { first, last: lastDay, marks, empty: 'The book appears once a day is over.' });
  // In words: where this market got stuck
  const lastTrade = [...data].reverse().find(d => d.units > 0);
  const unsold = ended.filter(d => d.offered! > 0 && d.units === 0).length;
  const unmet = ended.filter(d => d.wanted! > 0 && d.offered === 0).length;
  const crossed = ended.filter(d => d.bid !== undefined && d.ask !== undefined && d.bid >= d.ask).length;
  const parts = [lastTrade ? `Last traded on ${dayName(lastTrade.day)} at ${fmt(lastTrade.average!)}.` : 'Never traded here.',
    `Offered but none sold on ${unsold} of ${ended.length} days; wanted but none offered on ${unmet}.`];
  if (crossed) parts.push(`On ${crossed} days the best bid was at or above the best ask at the end of the day: a buyer and a seller both waited, because orders fill only when a drone buys or sells.`);
  $('ex-note').textContent = `${ex!.good} at ${world.bodies[ex!.place].name}: ${parts.join(' ')}`;
  // Who traded it, by the functions sellers and buyers run
  const flows = t.explorer!.flows;
  const body = $('ex-flows').querySelector('tbody')!;
  const fkey = JSON.stringify([ex!.place, ex!.good, flows.map(f => [f.seller, f.buyer, f.units])]);
  if (body.dataset.key !== fkey) {
    body.dataset.key = fkey;
    body.replaceChildren(...(flows.length ? flows.slice(0, 12).map(f => {
      const tr = document.createElement('tr');
      for (const [text, cls] of [[f.seller, ''], [f.buyer, ''], [num(f.units), 'n'], [num(f.trades), 'n'], [f.average.toFixed(2), 'n'], [dayName(f.last), '']])
        { const td = document.createElement('td'); td.textContent = text; if (cls) td.className = cls; tr.append(td); }
      return tr;
    }) : [Object.assign(document.createElement('tr'), { innerHTML: '<td colspan="6" class="note">Never traded here.</td>' })]));
  }
}

/** How a drone spends its time, in stacking order (checked with the palette validator, neighbours apart):
 *  the categorical colours, stuck in the critical red with its own label, and idle a neutral grey */
const ACTIVITY_COLOURS: Record<string, string> = { travel: COLOURS[0], mine: COLOURS[1], make: COLOURS[2], trade: COLOURS[3], survey: COLOURS[5],
  stuck: CRITICAL, idle: '#8b8f9c' };

let activityFilter: { fleet?: number; role?: string } = {};
function setActivity(): void {
  const f = $<HTMLSelectElement>('act-fleet').value, r = $<HTMLSelectElement>('act-role').value;
  activityFilter = { ...(f ? { fleet: +f } : {}), ...(r ? { role: r } : {}) };
  send({ type: 'activity', ...activityFilter });
}
$<HTMLSelectElement>('act-fleet').onchange = setActivity;
$<HTMLSelectElement>('act-role').onchange = setActivity;

const SEVERITY = { serious: '● Serious', warning: '▲ Warning', note: 'ℹ Note' } as const;
let shownFindings = '';
function findingsPanel(t: Tick): void {
  const key = JSON.stringify(t.findings);
  if (key === shownFindings) return;
  shownFindings = key;
  $('findings-note').textContent = t.findings.length
    ? 'Likely causes, found in the run\'s history. Each points to where to look: the explorers show the detail.'
    : t.daysEnded < 3 ? 'Likely causes of a stall appear here once a few days have passed.' : 'Nothing looks wrong so far.';
  // On the overview, a pointer to them
  const worst = t.findings[0];
  $('findings-link').innerHTML = worst
    ? `<a href="#diagnostics">${t.findings.length} ${t.findings.length === 1 ? 'problem' : 'problems'} found</a>, the worst: ${esc(worst.title)}.`
    : '';
  $('findings').replaceChildren(...t.findings.map(f => {
    const li = document.createElement('li');
    li.className = `f-${f.severity}`;
    const head = document.createElement('div');
    const sev = document.createElement('span'); sev.className = 'sev'; sev.textContent = SEVERITY[f.severity];
    const title = document.createElement('span'); title.className = 'title'; title.textContent = f.title;
    head.append(sev, title);
    const p = document.createElement('p'); p.textContent = f.detail;
    li.append(head, p);
    for (const l of f.links) {
      const b = document.createElement('button');
      b.type = 'button';
      if (l.kind === 'day') { b.textContent = `Look at ${dayName(l.day)}`; b.onclick = () => view(l.day); }
      else if (l.kind === 'drone') {
        b.textContent = `Follow drone ${l.drone}`;
        b.onclick = () => {
          inspecting = l.drone; send({ type: 'inspect', drone: l.drone });
          reveal($('drone-explorer'), 'start');
        };
      } else if (l.kind === 'market') {
        b.textContent = `Explore ${l.good} at ${world!.bodies[l.place].name}`;
        b.onclick = () => { explore(l.place, l.good); reveal($('explorer-card'), 'start'); };
      } else if (l.kind === 'waits') {
        const q = l.query, where = q.place !== undefined && world ? ` at ${world.bodies[q.place].name}` : '';
        const noun = q.kind === 'drone' ? (q.role ? `idle ${q.role}s` : 'idle drones') : q.kind === 'bid' ? `bids for ${q.good}${where}`
          : q.kind === 'offer' ? `offers of ${q.good}${where}` : q.kind === 'resource' ? `unused ${q.good ?? 'goods'}`
          : q.kind === 'deposit' ? `untapped ${q.good ?? ''} deposits` : q.kind === 'equipment' ? `unused ${q.good ?? 'module'}s` : 'unsurveyed bodies';
        b.textContent = `Wait times: ${noun}`;
        b.onclick = () => askWaits(l.query);
      } else if (l.kind === 'library') {
        // The library's shelves, narrowed to the companies that help (#127)
        b.textContent = 'Find a company that helps'; b.className = 'help-link';
        b.title = `Companies in the library that help when ${situationText(l)}`;
        b.onclick = () => { workshop.showLibrary(l); go('library'); };
      } else if (l.kind === 'company') {
        b.textContent = `Show the drones of ${world?.fleets[l.fleet] ?? `company ${l.fleet + 1}`}`;
        b.onclick = () => { showCompany(l.fleet); reveal(document.querySelector('.drones-card')!, 'start'); };
      } else {
        b.textContent = `Show ${l.role}s`;
        b.onclick = () => {
          $<HTMLSelectElement>('act-role').value = l.role; setActivity();
          reveal(document.querySelector('.activity-card')!, 'start');
        };
      }
      li.appendChild(b);
    }
    return li;
  }));
}

function activityChart(t: Tick): void {
  const several = (world?.fleets.length ?? 1) > 1;
  $('act-fleet').hidden = !several;
  if (several) options($('act-fleet'), [['', 'All companies'], ...world!.fleets.map((n, i) => [String(i), n] as [string, string])],
    activityFilter.fleet === undefined ? '' : String(activityFilter.fleet));
  options($('act-role'), [['', 'All drones'], ...t.roles.map(r => [r, `${r}s`] as [string, string])], activityFilter.role ?? '');
  const days = t.activity;
  const kinds = ACTIVITIES.filter(k => days.some(x => (x.drones[k] ?? 0) > 0));
  const series = kinds.map(k => ({ name: k, colour: ACTIVITY_COLOURS[k] }));
  legend($('lg-act'), series);
  const marks: Mark[] = shown.filter(r => r.storms > 0).map(r => ({ day: r.day, label: 'Storm', colour: STORM, text: 'solar storm' }));
  if (t.viewing !== null) marks.push({ day: t.viewing, label: 'Viewing', colour: VIEWING, text: 'the day you are looking back at' });
  if (!busy('ch-act')) stacked($('ch-act'), days.map(x => ({ day: x.day, values: kinds.map(k => x.drones[k] ?? 0) })), series,
    { partial: t.current.partial ? t.current.day : -1, marks, unitWord: 'drones', fmt: v => v.toFixed(1), empty: 'No actions yet.' });
  // In words: when the drones stopped working
  const ended = days.filter(x => !(t.current.partial && x.day === t.current.day));
  const share = (x: typeof days[0]) => {
    const all = Object.values(x.drones).reduce((a, b) => a + b!, 0);
    return all ? ((x.drones.stuck ?? 0) + (x.drones.idle ?? 0)) / all : 0;
  };
  const from = ended.findIndex((x, i) => ended.slice(i).every(y => share(y) > 0.5));
  const worst = [...ended].sort((a, b) => (b.drones.stuck ?? 0) - (a.drones.stuck ?? 0))[0];
  const who = activityFilter.role ? `${activityFilter.role}s` : 'drones';
  $('act-note').textContent = 'Drones at each activity, averaged over each day. Stuck: an action failed, or it waited with its hold full.' +
    (from >= 0 && ended.length > 2 ? ` From ${dayName(ended[from].day)} on, the ${who} were stuck or idle more than half the time.` : '') +
    (worst && (worst.drones.stuck ?? 0) >= 1 ? ` Most stuck: ${dayName(worst.day)} (${worst.drones.stuck!.toFixed(1)} ${who} on average).` : '');
}

// ---- How long things wait (latency) ------------------------------------------

let waitQuery: WaitQuery = { kind: 'drone' };
const WAIT_ENDS: Record<WaitKind, string> = { drone: 'to work again', bid: 'to be filled', offer: 'to sell', body: 'to be surveyed',
  equipment: 'to be used again', resource: 'to be used', deposit: 'to be mined' };
const WAIT_DEFINE: Record<WaitKind, string> = {
  drone: 'A drone waits from when it goes idle or gets stuck (an action failed, or it waited with a full hold) until it next works.',
  bid: 'A bid waits from when it is open where its drone is (with credits and room to buy) until its next trade. It lapses if its drone flies off, runs out of credits or room; a bid cancelled and posted again within 2 hours (a new price) keeps waiting.',
  offer: 'An offer waits from when it is open where its drone is (with goods to sell) until its next sale. It lapses if its drone flies off or uses the goods itself; an offer cancelled and posted again within 2 hours (a new price) keeps waiting.',
  body: 'A body waits from the start of the run until a drone first surveys it. The arrival body is surveyed from the start and left out.',
  equipment: 'A fitted module (not a cargo pod) waits from the end of its drone\'s last action that used it until the next: engines are used by travel, mining bots by mining, scanners by surveys, and refineries, fabricators and assemblers by making. It ends otherwise if it is taken out while unused.',
  resource: 'Goods wait, a unit at a time, from being mined or made until they are used: made into something, burned as fuel, fitted, or launched as a drone. Selling them doesn\'t end the wait: the buyer takes the oldest ones on. Scrapped goods end otherwise. Counted in units, by where they were made and who holds them now.',
  deposit: 'A deposit waits from its body\'s first survey until a drone first mines it. The arrival body\'s deposits are known from the start.',
};
/** A length of game time in words */
function span(m: number): string {
  const n = (v: number, digits: number) => v.toFixed(digits).replace(/\.0$/, '');
  if (m < 60) return `${Math.round(m)} min`;
  if (m < 1440) return `${n(m / 60, m < 600 ? 1 : 0)} h`;
  const d = n(m / 1440, m < 14400 ? 1 : 0);
  return `${d} ${d === '1' ? 'day' : 'days'}`;
}
let waitsAsked = false;
function sendWaits(): void { send({ type: 'waits', query: waitQuery }); }
/** Asks a latency question and brings its answer into view */
function askWaits(q: WaitQuery): void {
  waitQuery = q; sendWaits();
  $<HTMLSelectElement>('wq-kind').value = q.kind;
  reveal($('wq-ask'), 'start');
}

const OVERVIEW_NAMES: Record<WaitKind, [string, string]> = {
  drone: ['Drones idle or stuck', 'drone-days'], equipment: ['Modules unused', 'module-days'], resource: ['Goods not used', 'unit-days'],
  bid: ['Bids not filled', 'bid-days'], offer: ['Offers not sold', 'offer-days'], deposit: ['Deposits not mined', 'deposit-days'],
  body: ['Bodies not surveyed', 'body-days'],
};
/** A question's subject in a few words: "fuel at Dralorpe belt A", "refiners", "gas giants" */
function subject(q: WaitQuery): string {
  if (q.role !== undefined) return `${q.role}s`;
  if (q.bodyKind !== undefined) return `${q.bodyKind}s`;
  if (q.good === undefined) return '';
  return q.place !== undefined && world ? `${q.good} ${q.kind === 'resource' ? 'made at' : 'at'} ${world.bodies[q.place].name}` : q.good;
}
let overviewKey = '';
function waitOverview(rowsIn: WaitRow[]): void {
  const key = JSON.stringify(rowsIn.map(r => [r.kind, r.open, r.ended, r.lost, r.trend.length]));
  if (key === overviewKey) return;
  overviewKey = key;
  const days = (m: number) => num(Math.round(m / 1440));
  $('wq-overview').querySelector('tbody')!.replaceChildren(...rowsIn.map(r => {
    const [name, unit] = OVERVIEW_NAMES[r.kind];
    const tr = document.createElement('tr');
    const td = (text: string, cls = '') => { const c = document.createElement('td'); c.textContent = text; if (cls) c.className = cls; tr.append(c); return c; };
    td(name);
    td(num(r.open), 'num');
    td(r.median === null ? '–' : span(r.median), 'num');
    td(r.p90 === null ? '–' : span(r.p90), 'num');
    // How many waited at each day's end: a small line, the latest day dotted
    const cell = td('');
    const w = 120, h = 26, hi = Math.max(1, maxOf(r.trend));
    const svg = el('svg', { width: w, height: h, viewBox: `0 0 ${w} ${h}`, role: 'img',
      'aria-label': r.trend.length ? `Waiting at each day's end: up to ${num(hi)}, ${num(r.trend[r.trend.length - 1])} on the last day` : 'No days ended yet' });
    if (r.trend.length) {
      const x = (i: number) => r.trend.length === 1 ? w / 2 : 3 + i * (w - 6) / (r.trend.length - 1);
      const y = (v: number) => h - 3 - v / hi * (h - 6);
      // A long game's days thinned to about one point a pixel, keeping each stretch's highest
      const step = Math.max(1, Math.ceil(r.trend.length / w));
      const pts: string[] = [];
      for (let i = 0; i < r.trend.length; i += step) pts.push(`${x(Math.min(i + step - 1, r.trend.length - 1))},${y(maxOf(r.trend.slice(i, i + step)))}`);
      el('polyline', { points: pts.join(' '), fill: 'none', stroke: COLOURS[0], 'stroke-width': 2, 'stroke-linejoin': 'round' }, svg);
      el('circle', { cx: x(r.trend.length - 1), cy: y(r.trend[r.trend.length - 1]), r: 3, fill: COLOURS[0] }, svg);
      tip(svg, () => [`${name}: waiting at each day's end`, `Most: ${num(hi)}`, `${dayName(r.trend.length - 1)}: ${num(r.trend[r.trend.length - 1])}`]);
    }
    cell.append(svg);
    td(`${days(r.lost)} ${unit}`, 'num');
    // What lost the most: a button that asks about it
    const why = td('', 'why');
    const what = r.top && r.top.lost > 0 ? subject(r.top.query) : '';
    if (what) {
      const b2 = document.createElement('button'); b2.type = 'button';
      b2.textContent = `${what}: ${days(r.top!.lost)} (${r.lost ? Math.round(r.top!.lost / r.lost * 100) : 0}%)`;
      b2.title = `Ask how long ${name.toLowerCase()} wait, for ${what}`;
      b2.onclick = () => askWaits(r.top!.query);
      why.append(b2);
    }
    const ask = td('');
    const b = document.createElement('button'); b.type = 'button';
    b.textContent = 'Ask'; b.title = `How long do ${name.toLowerCase()} wait?`;
    b.onclick = () => askWaits({ kind: r.kind });
    ask.append(b);
    return tr;
  }));
}
$<HTMLSelectElement>('wq-kind').onchange = ev => { waitQuery = { kind: (ev.target as HTMLSelectElement).value as WaitKind }; sendWaits(); };

/** A menu in the question; changing it changes one part of the query */
function waitSelect(id: string, label: string, items: [string, string][], value: string, set: (v: string) => void): HTMLSelectElement {
  let s = document.getElementById(id) as HTMLSelectElement | null;
  if (!s) {
    s = document.createElement('select');
    s.id = id; s.setAttribute('aria-label', label);
    s.onchange = () => { set(s!.value); sendWaits(); };
  }
  options(s, items, value);
  return s;
}

function waitsCard(t: Tick): void {
  waitOverview(t.waitOverview);
  const a = t.waits, q = waitQuery, kind = q.kind;
  // An answer to an earlier question (the new one is still on its way): ask again, and don't show it
  if (JSON.stringify(a.query) !== JSON.stringify(q)) {
    $('wq-answer').textContent = 'Working it out…';
    if (!waitsAsked) { waitsAsked = true; setTimeout(() => { waitsAsked = false; sendWaits(); }, 250); }
    return;
  }
  const kindSel = $<HTMLSelectElement>('wq-kind');
  if (document.activeElement !== kindSel) kindSel.value = kind;
  // The rest of the question, by what is asked about
  const parts: HTMLElement[] = [];
  const several = (world?.fleets.length ?? 1) > 1;
  const pick = (k: keyof WaitQuery, v: string, num = false) => {
    const next = { ...waitQuery } as Record<string, unknown>;
    if (v === '') delete next[k]; else next[k] = num ? +v : v;
    waitQuery = next as unknown as WaitQuery;
  };
  if (kind === 'resource') {
    parts.push(waitSelect('wq-good', 'Which good', [['', 'of every kind'], ...a.goods.map(g => [g, `that are ${g}`] as [string, string])], q.good ?? '', v => pick('good', v)));
    parts.push(waitSelect('wq-place', 'Made where', [['', 'made anywhere'], ...a.places.map(p => [String(p), `made at ${world!.bodies[p].name}`] as [string, string])],
      q.place === undefined ? '' : String(q.place), v => pick('place', v, true)));
  }
  if (kind === 'equipment')
    parts.push(waitSelect('wq-good', 'Which modules', [['', 'of every type'], ...a.goods.map(g => [g, `that are ${g}s`] as [string, string])], q.good ?? '', v => pick('good', v)));
  if (kind === 'deposit')
    parts.push(waitSelect('wq-good', 'Which ore', [['', 'of every ore'], ...a.goods.map(g => [g, `of ${g}`] as [string, string])], q.good ?? '', v => pick('good', v)));
  if (kind === 'bid' || kind === 'offer') {
    parts.push(waitSelect('wq-good', 'Which good', [['', 'for any good'], ...a.goods.map(g => [g, `for ${g}`] as [string, string])], q.good ?? '', v => pick('good', v)));
    parts.push(waitSelect('wq-place', 'Where', [['', 'anywhere'], ...a.places.map(p => [String(p), `at ${world!.bodies[p].name}`] as [string, string])],
      q.place === undefined ? '' : String(q.place), v => pick('place', v, true)));
  }
  if (kind !== 'body' && kind !== 'deposit') {
    const [anyRole, role] = kind === 'drone' ? ['of every function', (r: string) => `that are ${r}s`]
      : kind === 'resource' ? ['held by any drone', (r: string) => `held by ${r}s`]
      : kind === 'equipment' ? ['on any drone', (r: string) => `on ${r}s`] : ['by any drone', (r: string) => `by ${r}s`];
    parts.push(waitSelect('wq-role', 'Which drones', [['', anyRole], ...a.roles.map(r => [r, role(r)] as [string, string])], q.role ?? '', v => pick('role', v)));
    if (several) parts.push(waitSelect('wq-fleet', 'Which company', [['', 'in any company'], ...world!.fleets.map((n, i) => [String(i), `in ${n}`] as [string, string])],
      q.fleet === undefined ? '' : String(q.fleet), v => pick('fleet', v, true)));
  } else parts.push(waitSelect('wq-bodykind', 'Which bodies', [['', 'of every kind'], ...a.bodyKinds.map(k => [k, `that are ${k}s`] as [string, string])],
    q.bodyKind ?? '', v => pick('bodyKind', v)));
  const box = $('wq-filters');
  if (box.children.length !== parts.length || parts.some((p, i) => box.children[i] !== p)) box.replaceChildren(...parts);
  $('wq-end').textContent = WAIT_ENDS[kind];
  $('wq-define').textContent = WAIT_DEFINE[kind];
  $('wq-answer').textContent = waitAnswer(a);

  // How long they waited, by band: ended done, ended otherwise, and still waiting (how long so far)
  const doneName = { drone: 'worked again', bid: 'filled', offer: 'sold', body: 'surveyed', equipment: 'used again', resource: 'used', deposit: 'mined' }[kind];
  const otherName = kind === 'resource' ? 'scrapped' : kind === 'equipment' ? 'taken out' : 'cancelled or lapsed';
  const series = [{ name: doneName, colour: COLOURS[0] }, { name: otherName, colour: GREY }, { name: 'still waiting (so far)', colour: COLOURS[0] }];
  const used = [a.done > 0, a.cancelled + a.lapsed > 0, a.open > 0];
  legend($('lg-waits'), series.map((s, i) => ({ ...s, ...(i === 2 ? { kind: 'hatch' as const } : {}) })).filter((_, i) => used[i]));
  if (!busy('ch-waits')) hbars($('ch-waits'), WAIT_BANDS.map(([label], i) => ({ label, segs: [a.bands[i].done, a.bands[i].ended, a.bands[i].open] })),
    series, { hatched: [2], total: true, fmt: v => num(v), empty: 'Nothing has waited yet.' });
  if (a.done + a.cancelled + a.lapsed + a.open === 0) $('ch-waits').replaceChildren(Object.assign(document.createElement('p'), { className: 'note', textContent: 'Nothing has waited yet.' }));

  // Over the run: how many were waiting at each day's end, by how long so far
  const marks: Mark[] = shown.filter(r => r.storms > 0).map(r => ({ day: r.day, label: 'Storm', colour: STORM, text: 'solar storm' }));
  if (t.viewing !== null) marks.push({ day: t.viewing, label: 'Viewing', colour: VIEWING, text: 'the day you are looking back at' });
  const ageSeries: Series[] = AGE_BANDS.map(([name], i) => ({ name, colour: INACTION_COLOURS[i] }));
  legend($('lg-waits-age'), ageSeries);
  if (!busy('ch-waits-age')) stacked($('ch-waits-age'), a.byDay.map(x => ({ day: x.day, values: x.bands })), ageSeries,
    { marks, unitWord: kind === 'resource' ? 'units waiting' : 'waiting', fmt: v => num(v), empty: 'Nothing was waiting at the end of a day.', onPick: day => view(day) });
  // And how long waits took, by the day they started (in hours)
  const speed = [{ name: 'median', colour: COLOURS[0] }, { name: '1 in 10 took longer than', colour: COLOURS[1] }];
  legend($('lg-waits-start'), speed.map(s => ({ ...s, kind: 'line' as const })));
  const last = Math.max(a.byDay.length - 1, maxOf(a.byStart.map(x => x.day)), 0);
  // Every day, with a gap where no wait that started then has ended
  const byDay = new Map(a.byStart.map(x => [x.day, x]));
  const pts = (f: (x: WaitAnswer['byStart'][0]) => number) => Array.from({ length: last + 1 }, (_, day) => {
    const x = byDay.get(day);
    return { day, v: x ? f(x) / 60 : null };
  });
  // The median drawn last, so it shows where the two meet
  if (!busy('ch-waits-start')) lines($('ch-waits-start'), [{ ...speed[1], points: pts(x => x.p90) }, { ...speed[0], points: pts(x => x.median) }],
    { first: 0, last, marks, fmt: v => span(v * 60), empty: 'Nothing has finished waiting yet.' });
  $('wq-start-note').textContent = 'In hours. Of the waits that started each day and have ended, half took less than the median, and 1 in 10 longer than the other line. ' +
    'A gap: none that started that day has ended. Recent days look quicker: their long waits haven\'t ended yet.';

  // The longest waits, each with a way to look closer
  const list = $('wq-longest');
  const key = JSON.stringify([q, a.longest, a.now]);
  if (list.dataset.key === key) return;
  list.dataset.key = key;
  list.replaceChildren(...a.longest.map(l => {
    const li = document.createElement('li');
    const len = span((l.end ?? a.now) - l.start);
    const when = l.end === null ? `still waiting, since ${dayName(Math.floor(l.start / 1440))}` : `${dayName(Math.floor(l.start / 1440))} to ${dayName(Math.floor(l.end / 1440))}${l.how !== 'done' ? `, then ${l.how}` : ''}`;
    const what = kind === 'body' ? world!.bodies[l.who].name
      : kind === 'deposit' ? `${l.good} on ${world!.bodies[l.who].name}`
      : kind === 'drone' ? `Drone ${l.who} (${l.role})`
      : kind === 'equipment' ? `Drone ${l.who} (${l.role}): its ${l.good}`
      : kind === 'resource' ? `${num(l.units ?? 1)} ${l.good} made at ${world!.bodies[l.place!].name}, held by drone ${l.who} (${l.role})`
      : `Drone ${l.who} (${l.role}): ${kind === 'bid' ? 'bid' : 'offer'} for ${l.good} at ${world!.bodies[l.place!].name}`;
    li.append(`${what}: ${len}, ${when}`);
    const button = (text: string, go: () => void) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = text; b.onclick = go; li.append(b); };
    if (kind === 'body' || kind === 'deposit') button('Show on the map', () => { pickBody(l.who); reveal($('map'), 'center'); });
    else {
      button(`Follow drone ${l.who}`, () => {
        inspecting = l.who; send({ type: 'inspect', drone: l.who });
        reveal($('drone-explorer'), 'start');
      });
      if (l.good !== undefined && l.place !== undefined && kind !== 'equipment')
        button(`Explore ${l.good}`, () => { explore(l.place!, l.good!); reveal($('explorer-card'), 'start'); });
    }
    return li;
  }));
}

/** The answer to a latency question, in words */
function waitAnswer(a: WaitAnswer): string {
  const k = a.query.kind;
  const total = a.done + a.cancelled + a.lapsed + a.open;
  if (!total) return k === 'body' ? 'Every body here was surveyed from the start.' : k === 'deposit' ? 'No deposit has been found yet.' : 'Nothing has waited yet.';
  const spread = (after: string) => a.median === null ? '' : `half within ${span(a.median)}${after}, 1 in 10 after more than ${span(a.p90!)}`;
  const longOpen = a.longest.find(l => l.end === null);
  const whose = (l: NonNullable<typeof longOpen>) => k === 'body' ? world!.bodies[l.who].name
    : k === 'deposit' ? `the ${l.good} on ${world!.bodies[l.who].name}`
    : k === 'equipment' ? `drone ${l.who}'s ${l.good} (a ${l.role})`
    : k === 'resource' ? `${num(l.units ?? 1)} ${l.good} held by drone ${l.who} (a ${l.role})`
    : k === 'drone' ? `drone ${l.who} (${l.role})` : `drone ${l.who}'s ${l.good} ${k} (a ${l.role})`;
  const oldest = longOpen ? ` The longest so far: ${whose(longOpen)}, ${span(a.now - longOpen.start)}.` : '';
  const times = (n: number) => n === 1 ? 'once' : `${num(n)} times`;
  if (k === 'drone')
    return (a.done ? `Drones went back to work ${times(a.done)} after stopping: ${spread('')}.` : 'No drone has gone back to work after stopping yet.') +
      (a.open ? ` ${num(a.open)} ${a.open === 1 ? 'is' : 'are'} idle or stuck now.${oldest}` : '');
  if (k === 'deposit')
    return `${num(a.done)} of ${num(total)} known deposits have been mined${a.done ? `: ${spread(' of being found')}` : ''}.` +
      (a.open ? ` ${num(a.open)} ${a.open === 1 ? 'has' : 'have'} not been mined yet.${oldest}` : '');
  if (k === 'equipment')
    return (a.done ? `Modules were used again ${times(a.done)} after a pause: ${spread('')}.` : 'No module has been used again yet.') +
      (a.lapsed ? ` ${num(a.lapsed)} ${a.lapsed === 1 ? 'was' : 'were'} taken out unused.` : '') +
      (a.open ? ` ${num(a.open)} ${a.open === 1 ? 'is' : 'are'} unused now.${oldest}` : '');
  if (k === 'resource')
    return (a.done ? `${num(a.done)} units were used: ${spread(' of being made')}.` : 'No goods have been used yet.') +
      (a.lapsed ? ` ${num(a.lapsed)} ${a.lapsed === 1 ? 'was' : 'were'} scrapped.` : '') +
      (a.open ? ` ${num(a.open)} ${a.open === 1 ? 'unit is' : 'units are'} waiting now.${oldest}` : '');
  if (k === 'body')
    return `${num(a.done)} of ${num(total)} bodies have been surveyed${a.done ? `: ${spread(' of the start')}` : ''}.` +
      (a.open ? ` ${num(a.open)} ${a.open === 1 ? 'has' : 'have'} not been surveyed yet.` : '');
  const noun = k === 'bid' ? 'Bids were filled' : 'Offers sold';
  return (a.done ? `${noun} ${times(a.done)}: ${spread(k === 'bid' ? ' of being posted' : ' of being offered')}.` : `No ${k} has ${k === 'bid' ? 'been filled' : 'sold'} yet.`) +
    (a.cancelled + a.lapsed ? ` ${num(a.cancelled)} ${a.cancelled === 1 ? 'was' : 'were'} cancelled and ${num(a.lapsed)} lapsed before a trade.` : '') +
    (a.open ? ` ${num(a.open)} ${a.open === 1 ? 'is' : 'are'} waiting now.${oldest}` : '');
}

// Days in a row inactive: one hue, darker to lighter as the run gets longer (it stands out against the dark panel)
const INACTION_COLOURS = ['#1757ac', '#257de0', '#519ced', '#84b9f3', '#cce3fd'];
const bandName = ([lo, hi]: [number, number]) => lo === hi ? `${lo} day` : hi === Infinity ? `${lo}+ days` : `${lo}–${hi} days`;

function inactionChart(t: Tick): void {
  const days = t.inaction;
  const series: Series[] = INACTION_BANDS.map((b, i) => ({ name: bandName(b), colour: INACTION_COLOURS[i] }));
  const worn = days.some(x => x.worn > 0);
  if (worn) series.push({ name: 'worn-out hull', colour: GREY });
  legend($('lg-idle'), series);
  const marks: Mark[] = shown.filter(r => r.storms > 0).map(r => ({ day: r.day, label: 'Storm', colour: STORM, text: 'solar storm' }));
  if (t.viewing !== null) marks.push({ day: t.viewing, label: 'Viewing', colour: VIEWING, text: 'the day you are looking back at' });
  const byDay = new Map(days.map(x => [x.day, x]));
  if (!busy('ch-idle')) stacked($('ch-idle'), days.map(x => ({ day: x.day, values: worn ? [...x.bands, x.worn] : x.bands })), series, {
    marks, unitWord: 'drones', fmt: v => String(v), empty: 'No drone has been inactive for a whole day.',
    more: day => {
      const x = byDay.get(day);
      return x?.longest.length ? ['Longest: ' + x.longest.map(l => `drone ${l.id} (${l.role}, ${l.days} d)`).join(', ')] : [];
    },
    onPick: day => {
      const top = byDay.get(day)?.longest[0];
      view(day);
      if (top) { inspecting = top.id; send({ type: 'inspect', drone: top.id }); reveal($('drone-explorer'), 'start'); }
    },
  });
  // In words: how many drones sat out the last day, and for how long
  const lastDay = days[days.length - 1];
  const who = activityFilter.role ? `${activityFilter.role}s` : 'drones';
  let note = 'Drones idle or stuck all day, by how many days in a row. Click a day to look back at it and follow the drone inactive longest.';
  if (lastDay) {
    const n = lastDay.bands.reduce((a, b) => a + b, 0), long = lastDay.bands.slice(2).reduce((a, b) => a + b, 0);
    if (n) note += ` On ${dayName(lastDay.day)}, ${n} ${who} were inactive` + (long ? `, ${long} of them for 4 days or more` : '') + '.';
    if (lastDay.longest[0]) note += ` Longest: drone ${lastDay.longest[0].id} (${lastDay.longest[0].role}), ${lastDay.longest[0].days} days.`;
    if (lastDay.worn) note += ` ${lastDay.worn} more have worn-out hulls.`;
  }
  $('idle-note').textContent = note;
}

/**
 * What was held, day by day: stacked bars of the units of each good at the end of each day, the goods
 * held most in colours of their own and the rest as other goods (`id`: the chart is ch-id, its legend lg-id)
 */
function holdChart(id: string, days: { day: number; cargo: [string, number][] }[], marks: Mark[], whose: string): void {
  const held = new Map<string, number>();
  for (const x of days) for (const [g, n] of x.cargo) held.set(g, (held.get(g) ?? 0) + n);
  const goods = [...held].sort((a, b) => b[1] - a[1]).map(([g]) => g);
  const named = goods.length > COLOURS.length ? goods.slice(0, COLOURS.length - 1) : goods;
  const rest = goods.length > named.length;
  const series = [...named.map((g, i) => ({ name: g, colour: COLOURS[i] })), ...(rest ? [{ name: 'other goods', colour: GREY }] : [])];
  legend($(`lg-${id}`), series);
  if (busy(`ch-${id}`)) return;
  stacked($(`ch-${id}`), days.map(x => {
    const c = new Map(x.cargo);
    const values = named.map(g => c.get(g) ?? 0);
    if (rest) values.push([...c].filter(([g]) => !named.includes(g)).reduce((a, [, n]) => a + n, 0));
    return { day: x.day, values };
  }), series, { partial: -1, marks, unitWord: 'units', minStep: 1,
    empty: days.length ? `${whose} held nothing at the end of any day.` : `${whose} appears once a day is over.` });
}

function droneExplorer(t: Tick): void {
  const h = t.droneHistory;
  $('dx-charts').hidden = !h;
  if (!h || !h.days.length) return;
  $('dx-title').textContent = 'Over the run';
  const days = h.days;
  const marks: Mark[] = shown.filter(r => r.storms > 0).map(r => ({ day: r.day, label: 'Storm', colour: STORM, text: 'solar storm' }));
  if (t.viewing !== null) marks.push({ day: t.viewing, label: 'Viewing', colour: VIEWING, text: 'the day you are looking back at' });
  const first = days[0].day, lastDay = Math.max(first + 1, days[days.length - 1].day);
  const partial = t.current.partial ? t.current.day : -1;
  const kinds = ACTIVITIES.filter(k => days.some(x => (x.activity[k] ?? 0) > 0));
  const actSeries = kinds.map(k => ({ name: k, colour: ACTIVITY_COLOURS[k] }));
  legend($('lg-dx-act'), actSeries);
  if (!busy('ch-dx-act')) stacked($('ch-dx-act'), days.map(x => ({ day: x.day, values: kinds.map(k => (x.activity[k] ?? 0) / 60) })), actSeries,
    { partial, marks, unitWord: 'hours', fmt: v => v.toFixed(1), empty: 'No actions yet.' });
  const ended = days.filter(x => x.credits !== undefined);
  const moneySeries = [{ name: 'held', colour: COLOURS[0] }, { name: 'earned', colour: COLOURS[2] }, { name: 'spent', colour: COLOURS[1] }];
  legend($('lg-dx-money'), moneySeries.map(x => ({ ...x, kind: 'line' as const })));
  if (!busy('ch-dx-money')) lines($('ch-dx-money'), [
    { ...moneySeries[0], points: ended.map(x => ({ day: x.day, v: x.credits! })) },
    { ...moneySeries[1], points: days.map(x => ({ day: x.day, v: x.earned })) },
    { ...moneySeries[2], points: days.map(x => ({ day: x.day, v: x.spent })) },
  ], { first, last: lastDay, marks, fmt: v => v.toFixed(2) });
  const wearSeries = [{ name: 'hull', colour: COLOURS[0] }, { name: 'modules', colour: COLOURS[1] }];
  legend($('lg-dx-wear'), wearSeries.map(x => ({ ...x, kind: 'line' as const })));
  if (!busy('ch-dx-wear')) lines($('ch-dx-wear'), [
    { ...wearSeries[0], points: ended.map(x => ({ day: x.day, v: x.hull! * 100 })) },
    { ...wearSeries[1], points: ended.map(x => ({ day: x.day, v: x.modules === null || x.modules === undefined ? null : x.modules * 100 })) },
  ], { first, last: lastDay, marks, fmt: v => `${Math.round(v)}%`, empty: 'Its condition appears once a day is over.' });
  holdChart('dx-hold', ended.map(x => ({ day: x.day, cargo: x.cargo ?? [] })), marks, 'Its hold');
  // The tank, apart from the hold: what refuelling filled and flying burned
  const tankSeries = [{ name: 'fuel in the tank', colour: COLOURS[0] }];
  legend($('lg-dx-tank'), tankSeries.map(x => ({ ...x, kind: 'line' as const })));
  if (!busy('ch-dx-tank')) lines($('ch-dx-tank'), [{ ...tankSeries[0], points: ended.map(x => ({ day: x.day, v: x.fuel ?? null })) }],
    { first, last: lastDay, marks, fmt: v => `${Math.round(v)} of ${TANK}`, empty: 'Its tank appears once a day is over.' });
  // In words: where its time and money went
  const total: Record<string, number> = {};
  for (const x of days) for (const [k, m] of Object.entries(x.activity)) total[k] = (total[k] ?? 0) + m!;
  const all = Object.values(total).reduce((a, b) => a + b, 0) || 1;
  const share = Object.entries(total).sort((a, b) => b[1] - a[1]).filter(([, m]) => m / all >= 0.01)
    .map(([k, m]) => `${k} ${Math.round(m / all * 100)}%`).join(', ');
  const worst = [...days].sort((a, b) => (b.activity.stuck ?? 0) - (a.activity.stuck ?? 0))[0];
  const earned = days.reduce((a, x) => a + x.earned, 0), spent = days.reduce((a, x) => a + x.spent, 0);
  $('dx-note').textContent = `Since ${dayName(first)}: ${share}. Earned ${short(earned)} credits and spent ${short(spent)}.` +
    ((worst.activity.stuck ?? 0) >= 120 ? ` Most stuck on ${dayName(worst.day)} (${((worst.activity.stuck ?? 0) / 60).toFixed(1)} hours).` : '');
}

function meter(v: number): string {
  const cls = v <= 0 ? 'out' : v < 0.4 ? 'low' : '';
  return `<span class="meter"><i class="${cls}" style="width:${Math.round(v * 100)}%"></i></span>${Math.round(v * 100)}%`;
}
const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** The drone page's title, and the browser tab's while it shows: the drone's name */
function droneTitle(name: string): void {
  $('drone-title').textContent = name;
  $('page-drones').dataset.title = name;
  if (currentPage() === 'drones') document.title = `${name} · Frontiers`;
}

function inspector(d: DroneDetail | null): void {
  if (!d) return;
  const box = $('inspect');
  droneTitle(`Drone ${d.id}: ${d.identity}`);
  const cargo = Object.entries(d.cargo).map(([g, n]) => `${esc(g)} ${num(n)}`).join(', ') || 'empty';
  const fleet = world ? `<dt>Company</dt><dd><span class="swatch" style="background:${FLEET_COLOURS[d.fleet]}"></span><a href="#company" class="company-link" title="Open ${esc(world.fleets[d.fleet])}'s page">${esc(world.fleets[d.fleet])}</a></dd>` : '';
  const when = viewing === null ? 'today' : `on ${dayName(viewing)}`;
  const clock = (time: number) => `${dayName(Math.floor(time / 1440))} ${String(Math.floor(time % 1440 / 60)).padStart(2, '0')}:${String(time % 60).padStart(2, '0')}`;
  const acts = d.actions.map(a => `<li${a.why ? ' class="failed"' : ''}>${clock(a.time)} ${a.why ? `${esc(a.doing)} failed: ${esc(a.why)}` : esc(a.doing)}</li>`).join('');
  const trades = d.trades.map(x => `<li>${clock(x.time)} ${x.side} ${x.units > 1 || !x.good.startsWith('survey') ? `${num(x.units)} ` : ''}${esc(x.good)} at ${x.price.toFixed(2)} ${x.side === 'bought' ? 'from' : 'to'} drone ${x.with}${x.how === 'contract' ? ' (contract)' : ''}</li>`).join('');
  box.innerHTML = `<img class="portrait" src="${dronePicture(d.identity)}" alt="">
    <h2>Inside it ${viewing === null ? 'now' : `<span class="note">at the end of ${dayName(viewing)}</span>`}</h2>
    <dl>${fleet}
      <dt>Where</dt><dd>${esc(d.where)}</dd>
      <dt>Doing</dt><dd>${esc(d.doing)}</dd>
      <dt>Hull</dt><dd>${meter(d.hull)}</dd>
      <dt>Credits</dt><dd>${d.credits.toFixed(2)}</dd>
      <dt>Fuel</dt><dd>${num(d.fuel)} in the tank</dd>
      <dt>Hold</dt><dd>${num(d.holdUsed)} of ${num(d.hold)}: ${cargo}</dd>
      <dt>Contracts</dt><dd>${d.record.kept} kept, ${d.record.broken} broken</dd>
      <dt>Traded so far</dt><dd>bought ${num(d.lifetime.bought)} units for ${short(d.lifetime.spent)}, sold ${num(d.lifetime.sold)} for ${short(d.lifetime.earned)} (${num(d.lifetime.trades)} trades)</dd>
    </dl>
    <h3>Modules</h3><ul>${d.modulesList.map(m => `<li>${esc(m.type)} ${m.type.startsWith('cargo pod') ? '' : meter(m.condition)}</li>`).join('') || '<li>none fitted</li>'}</ul>
    <h3>Surveys it knows</h3><ul>${d.surveys.map(s => `<li>${esc(s.place)}${s.mine ? ' (its own: it may sell it)' : ''}</li>`).join('') || '<li>none</li>'}</ul>
    <h3>What it did ${when}</h3><ol class="acts">${acts || '<li>nothing started</li>'}</ol>
    <h3>Its trades ${when}</h3><ol class="acts">${trades || '<li>none</li>'}</ol>
    <h3>Its log</h3><div class="logs">${d.logs.map(l => `${dayName(Math.floor(l.time / 1440))}: ${esc(l.text)}`).join('<br>') || 'Nothing logged (console.log in its program).'}</div>
    <h3>Its events</h3><ul>${d.events.map(e => `<li>${dayName(Math.floor(e.time / 1440))}: ${esc(e.text)}</li>`).join('') || '<li>none yet</li>'}</ul>`;
  const link = box.querySelector<HTMLAnchorElement>('.company-link');
  if (link) link.onclick = e => { e.preventDefault(); openCompany(d.fleet); };
}

// ---- Score ------------------------------------------------------------------

function scorecard(card: Scorecard): void {
  $('score-total').textContent = num(card.total);
  $('score-state').textContent = viewing !== null ? `at the end of ${dayName(viewing)}` : card.final ? 'final' : 'so far';
  $('milestones-note').textContent = setup && setup.days === null
    ? 'Full points if reached at the start, a quarter after a year (no limit: scored as if 365 days long)'
    : 'Full points if reached at the start, a quarter at the end';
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
  if (card.fleets && world) {
    const order = [...card.fleets].sort((a, b) => a.place - b.place || a.fleet - b.fleet);
    const nowDay = last ? Math.floor(last.time / 1440) : 0;
    $('standings').querySelector('tbody')!.replaceChildren(...order.map(s => {
      const tr = document.createElement('tr');
      const rec = (id: string) => s.records.find(r => r.id === id);
      const value = (id: string) => rec(id)?.value ?? 0;
      const due = s.arrived > nowDay && !card.final;
      if (due) tr.className = 'due';
      for (const [text, cls] of [[String(s.place), 'n'], [world!.fleets[s.fleet], ''], [due ? `day ${s.arrived} (due)` : `day ${s.arrived}`, 'n'],
        [num(value('population')), 'n'], [short(value('wealth')), 'n'], [short(value('trade')), 'n'], [num(value('output')), 'n'],
        [String(value('tech')), 'n'], [num(s.points), 'n']]) {
        const td = document.createElement('td');
        td.textContent = text; if (cls) td.className = cls;
        tr.appendChild(td);
      }
      const sw = document.createElement('span');
      sw.className = 'swatch'; sw.style.background = FLEET_COLOURS[s.fleet];
      // The company's name opens its stats page
      const link = document.createElement('button');
      link.type = 'button'; link.className = 'company-link'; link.textContent = world!.fleets[s.fleet];
      link.title = `Open ${world!.fleets[s.fleet]}'s stats`;
      link.onclick = () => openCompany(s.fleet);
      tr.children[1].replaceChildren(sw, link);
      return tr;
    }));
  }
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
  const played = Math.max(1, Math.ceil((last?.time ?? 0) / 1440));
  const r: Result = { when: Date.now(), ...setup, days: setup.days ?? played, total: card.total,
    records: Object.fromEntries(card.records.map(x => [x.id, x.points])),
    ...(setup.days === null ? { open: true } : {}), ...(changes.length ? { changed: true } : {}) };
  if (card.fleets && world) {
    r.winner = card.fleets.filter(s => s.place === 1).map(s => world!.fleets[s.fleet]).join(' and ');
    r.companies = card.fleets.map(s => ({ name: world!.fleets[s.fleet], points: s.points, place: s.place }));
  }
  const all = [...results(), r].slice(-KEEP);
  try { localStorage.setItem(RESULTS, JSON.stringify(all)); } catch { /* storage full or off: the result just isn't kept */ }
  showResults(r);
  showDeckResults();
}

/** A result's leading company, with its points */
function best(r: Result): string {
  const top = r.companies?.length ? r.companies.reduce((a, c) => c.points > a.points ? c : a) : null;
  return top ? `${top.name}, ${num(top.points)}` : r.winner ?? '';
}

/** A fingerprint of a deck: its cards' code (levels left out), starts and days */
function deckKey(deck: { code: string; start: string; day: number }[]): string {
  return fingerprint(deck.map(c => `${withoutLevel(c.code)}\u0001${c.start}\u0001${c.day}`).join('\u0000'));
}

/** On the Colony page: this deck's earlier runs, best first, whatever their seed */
function showDeckResults(): void {
  const key = deckKey(workshop.deck());
  const mine = results().filter(r => r.deckKey === key).sort((a, b) => b.total - a.total);
  $('deck-results-note').textContent = mine.length
    ? `${mine.length} ${mine.length === 1 ? 'run' : 'runs'} of this deck, as it stands now, kept in this browser. Best first.`
    : 'No runs of this deck, as it stands now, in this browser yet. Press Run above.';
  $('deck-results').hidden = !mine.length;
  $('deck-results').querySelector('tbody')!.replaceChildren(...mine.slice(0, 12).map(r => {
    const tr = document.createElement('tr');
    const when = new Date(r.when).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    for (const [text, cls] of [[when, ''], [r.seed, ''], [num(r.days) + (r.open ? ' (no limit)' : ''), 'n'], [r.storms ? 'on' : 'off', ''], [best(r) + (r.changed ? ' (changed in play)' : ''), ''], [num(r.total), 'n']]) {
      const td = document.createElement('td');
      td.textContent = text; if (cls) td.className = cls;
      tr.appendChild(td);
    }
    return tr;
  }));
}

/** Earlier runs of the same seed, length and storms, best first */
function showResults(now: Result | null): void {
  if (!setup) return;
  const s = setup;
  // A game with no limit is compared with other games with no limit, however long each played
  const same = results().filter(r => seedKey(r.seed) === seedKey(s.seed) && r.storms === s.storms && (s.days === null ? r.open : !r.open && r.days === s.days))
    .sort((a, b) => b.total - a.total);
  const length = s.days === null ? 'no limit' : `${s.days} days`;
  const rank = now ? same.findIndex(r => r.when === now.when) : -1;
  $('results-note').textContent = same.length
    ? `${s.seed}, ${length}, storms ${s.storms ? 'on' : 'off'}: ${same.length} ${same.length === 1 ? 'run' : 'runs'} kept in this browser` +
      (now ? `; this run places ${same.filter(r => r.total > now.total).length + 1}` +
        (same.filter(r => r.total === now.total).length > 1 ? ' (tied).' : '.') : '.')
    : `No earlier runs in ${s.seed}, ${length}, storms ${s.storms ? 'on' : 'off'} in this browser.`;
  const shown = same.slice(0, 8);
  if (rank >= 8) shown.push(same[rank]);
  $('results').querySelector('tbody')!.replaceChildren(...shown.map(r => {
    const tr = document.createElement('tr');
    if (now && r.when === now.when) tr.className = 'this';
    const when = new Date(r.when).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    for (const [text, cls] of [[when, ''], [(r.deck ?? `${r.fleet} (${r.code.slice(0, 4)})`) + (r.open ? `, ${num(r.days)} days` : '') + (r.changed ? ' (changed in play)' : ''), ''], [best(r), ''], [num(r.total), 'n']]) {
      const td = document.createElement('td');
      td.textContent = text; if (cls) td.className = cls;
      tr.appendChild(td);
    }
    return tr;
  }));
}
