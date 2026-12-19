// The workshop (#9): write or load a fleet's program, see its card, and save
// it as a card or a .js file. Cards are read and drawn as Advolition's are
// (src/cards/cards.ts); the code is kept in this browser as it's typed.
import * as Cards from '../cards/cards.ts';
import * as Editor from './editor.ts';
import { FLEET_COLOURS } from './charts.ts';
import { FIRST_LANDING } from '../engine/scenario.ts';
import { MAX_FLEETS } from '../engine/sim.ts';
import { withoutLevel } from '../cards/level.ts';

const STORE = 'frontiers:code', DECK = 'frontiers:deck';
/** The most cards a deck can hold (#62) */
export const MAX_DECK = MAX_FLEETS;
/** The kinds of drone a company can start with: the scenario's starting loadouts */
export const KINDS = FIRST_LANDING.fleet.map(d => d.identity);

/** A card in the deck: its program (null: the workshop's own card, as it stands), the drone it starts with and the day it arrives */
interface DeckEntry { code: string | null; start: string; day: number }
/** A company of the deck, ready to play */
export interface Company { name: string; code: string; start: string; day: number }

export const hasFunction = (code: string, name: string): boolean =>
  new RegExp(`\\basync\\s+function\\s+${name}\\s*\\(|\\b(?:const|let|var)\\s+${name}\\s*=\\s*async\\b`).test(code);
/** The starting kinds a card has a function for */
export const kindsOf = (code: string): string[] => KINDS.filter(k => hasFunction(code, k));
/** The drone a card starts with: its "// @start" field, or the first kind it has a function for */
export function startOf(code: string): string {
  const named = Cards.describe(code).fields.start?.trim();
  const kinds = kindsOf(code);
  return named && kinds.includes(named) ? named : kinds[0] ?? KINDS[1];
}
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

export interface Workshop {
  /** The fleet's program as it stands */
  code(): string;
  /** Its name, from the card's @name field */
  name(): string;
  /** Problems that stop it running (none: []) */
  errors(): string[];
  /** The deck: every company that plays, in order (#62) */
  deck(): Company[];
  /** Whether every card in the deck is the workshop's own (a game that can earn it a level) */
  alone(): boolean;
  /** Replaces the fleet's program (as when a run earns its card a level), with a message */
  replace(code: string, message: string): void;
}

/** Finds mistakes that stop the code running at all, without running it */
function problems(code: string): { errors: string[]; warnings: string[] } {
  const errors: string[] = [], warnings: string[] = [];
  try {
    // Only parsed, never called: a syntax error shows here, before a run
    new Function(code);
  } catch (e) {
    errors.push(`The code can't run: ${e instanceof Error ? e.message : String(e)}.`);
  }
  // A company starts with one drone, which runs the function its kind names
  if (!kindsOf(code).length) errors.push(`A company starts with one drone, which runs the function named by its kind. Add one of ${KINDS.map(n => `async function ${n}(me)`).join(', ')}.`);
  const named = Cards.describe(code).fields.start?.trim();
  if (named && !kindsOf(code).includes(named)) warnings.push(`"// @start ${named}" names no starting drone it has a function for (${KINDS.join(', ')}).`);
  warnings.push(...Cards.fieldWarnings(code));
  if (!Cards.describe(code).fields.name) warnings.push('Give your fleet a name with a "// @name" line at the very top, so its card and results show it.');
  return { errors, warnings };
}

export function initWorkshop(samples: Record<string, string>, onChange: () => void): Workshop {
  const textarea = $<HTMLTextAreaElement>('code');
  // The editor takes the textarea inside it, so put it where the textarea was
  const place = textarea.parentNode!, after = textarea.nextSibling;
  place.insertBefore(Editor.attach(textarea), after);
  const canvas = $<HTMLCanvasElement>('card');
  const checks = $('checks');
  let current = { errors: [] as string[], warnings: [] as string[] };
  let notice: { text: string; kind: 'ok' | 'error' } | null = null;
  let drawTimer = 0, drawing = Promise.resolve();

  const sample = $<HTMLSelectElement>('sample');
  for (const [file, code] of Object.entries(samples)) sample.add(new Option(Cards.describe(code).name, file));

  function showChecks(): void {
    const items: [string, string][] = [
      ...(notice ? [[notice.text, notice.kind] as [string, string]] : []),
      ...current.errors.map(e => [e, 'error'] as [string, string]),
      ...current.warnings.map(w => [w, 'warn'] as [string, string]),
    ];
    checks.replaceChildren(...items.map(([text, kind]) => {
      const li = document.createElement('li');
      li.className = kind; li.textContent = text;
      return li;
    }));
  }

  function drawCard(): void {
    const code = textarea.value;
    drawing = drawing.then(async () => {
      try {
        const { packed } = await Cards.draw(canvas, code);
        $('card-note').textContent = `Its front, and its code on the back: ${packed.raw.toLocaleString('en')} bytes of code use ` +
          `${Math.max(1, Math.round(100 * packed.packed / Cards.MAX_PACKED))}% of the card.`;
      } catch (e) {
        $('card-note').textContent = e instanceof Error ? e.message : String(e);
      }
    });
  }

  /** Call after the code changes, from typing or loading */
  function changed(keep = true): void {
    if (keep) { try { localStorage.setItem(STORE, textarea.value); } catch { /* not kept: the code still runs */ } }
    current = problems(textarea.value);
    $('fleet-name').textContent = Cards.describe(textarea.value).name;
    showChecks();
    clearTimeout(drawTimer);
    drawTimer = window.setTimeout(drawCard, 300);
    onChange();
  }

  function load(code: string, message: string): void {
    const fresh = withoutLevel(code) !== withoutLevel(textarea.value);
    textarea.value = code;
    Editor.refresh(textarea);
    notice = { text: message, kind: 'ok' };
    changed();
    // A different card: a deck of only the workshop's card starts again from it
    if (fresh && typeof showDeck === 'function' && deck.every(e => e.code === null)) { deck = startingDeck(); showDeck(); }
  }

  function fail(message: string): void {
    notice = { text: message, kind: 'error' };
    showChecks();
  }

  /** Reads a fleet's program from a card image or a .js file, or says why it can't (null) */
  async function readCode(file: File): Promise<string | null> {
    if (file.type.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp)$/i.test(file.name)) {
      notice = { text: `Reading ${file.name}…`, kind: 'ok' }; showChecks();
      let image: ImageBitmap;
      try { image = await createImageBitmap(file); } catch { fail(`${file.name} couldn't be opened as an image.`); return null; }
      const result = await Cards.read(image);
      if (!result.ok) { fail(`${file.name}: ${result.reason}`); return null; }
      lastRepaired = result.fixed ? ` ${result.fixed} damaged bytes were repaired.` : '';
      return result.code;
    }
    const text = await file.text();
    if (!/\basync\s+function\b|=\s*async\b/.test(text)) { fail(`${file.name} doesn't look like a fleet program: it should have an async function for each kind of drone, such as async function miner(me).`); return null; }
    lastRepaired = '';
    return text;
  }
  let lastRepaired = '';

  async function loadFile(file: File): Promise<void> {
    const code = await readCode(file);
    if (code === null) return;
    const card = file.type.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp)$/i.test(file.name);
    load(code, card ? `Loaded the card ${file.name}.${lastRepaired} Read the code before you run it.` : `Loaded ${file.name}.`);
  }

  function download(blob: Blob, name: string): void {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }
  const fileName = () => Cards.describe(textarea.value).name.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').toLowerCase() || 'fleet';

  // ---- Wiring --------------------------------------------------------------

  textarea.addEventListener('input', () => { notice = null; changed(); });
  sample.onchange = () => {
    if (!sample.value) return;
    load(samples[sample.value], `Loaded the sample fleet ${Cards.describe(samples[sample.value]).name}.`);
    sample.value = '';
  };
  const input = $<HTMLInputElement>('file');
  $('open').onclick = () => input.click();
  input.onchange = () => { if (input.files?.[0]) void loadFile(input.files[0]); input.value = ''; };
  $('save-js').onclick = () => download(new Blob([textarea.value], { type: 'text/javascript' }), `${fileName()}.js`);
  $('save-card').onclick = async () => {
    const c = document.createElement('canvas');
    try { await Cards.draw(c, textarea.value); } catch (e) { fail(e instanceof Error ? e.message : String(e)); return; }
    c.toBlob(blob => {
      if (!blob) return;
      download(blob, `${fileName()}.png`);
      notice = { text: 'Card saved. Share the PNG file itself: sites that shrink or heavily re-compress images can damage the code strip.', kind: 'ok' };
      showChecks();
    }, 'image/png');
  };

  // Drop or paste a card or a .js file anywhere in the workshop
  const drop = $('drop');
  const hasFiles = (e: DragEvent) => [...(e.dataTransfer?.types ?? [])].includes('Files');
  drop.addEventListener('dragover', e => { if (!hasFiles(e)) return; e.preventDefault(); drop.classList.add('drop'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('drop'));
  drop.addEventListener('drop', e => {
    drop.classList.remove('drop');
    const file = e.dataTransfer?.files[0];
    if (!file) return;
    e.preventDefault();
    void loadFile(file);
  });
  document.addEventListener('paste', e => {
    const file = [...(e.clipboardData?.files ?? [])][0];
    if (!file || !$<HTMLDetailsElement>('workshop').open) return;
    e.preventDefault();
    void loadFile(file);
  });

  // Start from the code kept in this browser, or the first sample
  textarea.value = localStorage.getItem(STORE) ?? Object.values(samples)[0] ?? '';
  Editor.refresh(textarea);
  changed(false);

  // ---- The deck (#62) --------------------------------------------------------

  /** One company per kind of drone the workshop's card has a function for, all at the start: a whole colony from one card */
  const startingDeck = (): DeckEntry[] => (kindsOf(textarea.value).length ? kindsOf(textarea.value) : [startOf(textarea.value)]).map(start => ({ code: null, start, day: 0 }));
  let deck: DeckEntry[] = [];
  try {
    deck = (JSON.parse(localStorage.getItem(DECK) ?? '[]') as DeckEntry[])
      .filter(e => (e?.code === null || typeof e?.code === 'string') && KINDS.includes(e.start) && Number.isInteger(e.day) && e.day >= 0).slice(0, MAX_DECK);
  } catch { deck = []; }
  if (!deck.length) deck = startingDeck();
  const codeOf = (e: DeckEntry) => e.code ?? textarea.value;
  const addSelect = $<HTMLSelectElement>('add-card');
  addSelect.add(new Option('This card (the workshop\'s)', '__self'));
  for (const [file, code] of Object.entries(samples)) addSelect.add(new Option(Cards.describe(code).name, file));
  addSelect.add(new Option('From a card or .js file…', '__file'));
  const deckFile = $<HTMLInputElement>('deck-file');

  function showDeck(): void {
    try { localStorage.setItem(DECK, JSON.stringify(deck)); } catch { /* not kept */ }
    $('deck').replaceChildren(...deck.map((e, i) => {
      const code = codeOf(e);
      const li = document.createElement('li');
      const sw = document.createElement('span');
      sw.className = 'swatch'; sw.style.background = FLEET_COLOURS[i];
      const name = document.createElement('span');
      name.className = 'name'; name.textContent = `${i + 1}. ${Cards.describe(code).name}${e.code === null ? ' (this card)' : ''}`;
      const start = document.createElement('select');
      start.setAttribute('aria-label', `Company ${i + 1} starts with`);
      for (const k of kindsOf(code).length ? kindsOf(code) : [e.start]) start.add(new Option(k, k));
      start.value = e.start;
      start.onchange = () => { e.start = start.value; showDeck(); };
      const day = document.createElement('input');
      day.type = 'number'; day.min = '0'; day.max = '3650'; day.value = String(e.day); day.className = 'day';
      day.setAttribute('aria-label', `Company ${i + 1} arrives on day`);
      day.onchange = () => { e.day = Math.max(0, Math.min(3650, Math.round(Number(day.value) || 0))); showDeck(); };
      const when = document.createElement('label');
      when.append('day ', day);
      const remove = document.createElement('button');
      remove.type = 'button'; remove.textContent = 'Remove'; remove.disabled = deck.length === 1;
      remove.setAttribute('aria-label', `Remove company ${i + 1}`);
      remove.onclick = () => { deck.splice(i, 1); showDeck(); };
      const bad = problems(code).errors[0] ?? (hasFunction(code, e.start) ? undefined : `it has no ${e.start} function`);
      if (bad) { name.textContent += ` (can't run: ${bad})`; li.className = 'error'; }
      li.append(sw, name, start, when, remove);
      return li;
    }));
    addSelect.disabled = deck.length >= MAX_DECK;
    addSelect.options[0].text = deck.length >= MAX_DECK ? `at most ${MAX_DECK} cards` : 'a card…';
    $('deck-note').textContent = `${deck.length} ${deck.length === 1 ? 'company' : 'companies'}, ${deck.filter(e => !e.day).length} at the start.`;
  }
  function addCard(code: string | null, message: string): void {
    if (deck.length >= MAX_DECK) return;
    deck.push({ code, start: startOf(code ?? textarea.value), day: 0 });
    notice = { text: message, kind: 'ok' };
    showChecks();
    showDeck();
  }
  addSelect.onchange = () => {
    const v = addSelect.value;
    addSelect.value = '';
    if (v === '__file') deckFile.click();
    else if (v === '__self') addCard(null, 'Added this card to the deck again.');
    else if (v) addCard(samples[v], `Added the sample ${Cards.describe(samples[v]).name} to the deck.`);
  };
  deckFile.onchange = async () => {
    const file = deckFile.files?.[0];
    deckFile.value = '';
    if (!file) return;
    const code = await readCode(file);
    if (code !== null) addCard(code, `Added ${file.name} to the deck. Read its code before you run it.`);
  };
  $('deck-reset').onclick = () => { deck = startingDeck(); showDeck(); };
  showDeck();

  return {
    code: () => textarea.value,
    name: () => Cards.describe(textarea.value).name,
    errors: () => current.errors,
    deck: () => deck.map(e => ({ name: Cards.describe(codeOf(e)).name, code: codeOf(e), start: e.start, day: e.day })),
    alone: () => deck.every(e => e.code === null),
    replace: (code, message) => load(code, message),
  };
}
