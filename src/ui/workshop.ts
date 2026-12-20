// The workshop (#9): write or load a fleet's program, see its card, and save
// it as a card or a .js file. Cards are read and drawn as Advolition's are
// (src/cards/cards.ts); the code is kept in this browser as it's typed.
import * as Cards from '../cards/cards.ts';
import * as Editor from './editor.ts';
import { FLEET_COLOURS } from './charts.ts';
import { FIRST_LANDING } from '../engine/scenario.ts';
import { MAX_FLEETS } from '../engine/sim.ts';
import { withoutLevel } from '../cards/level.ts';
import { deckFileName, readDeck, writeDeck } from '../cards/deckfile.ts';
import { go } from './nav.ts';

const STORE = 'frontiers:code', DECK = 'frontiers:deck', DECK_NAME = 'frontiers:deck-name';
/** The most cards a deck can hold (#62) */
export const MAX_DECK = MAX_FLEETS;
/** The kinds of drone a company can start with: the scenario's starting loadouts */
export const KINDS = FIRST_LANDING.fleet.map(d => d.identity);

/** A card in the deck, one company: its program (null: the workshop's own card, as it stands) */
interface DeckEntry { code: string | null }
/** A company of the deck, ready to play */
export interface Company { name: string; code: string; start: string; day: number }

export const hasFunction = (code: string, name: string): boolean =>
  new RegExp(`\\basync\\s+function\\s+${name}\\s*\\(|\\b(?:const|let|var)\\s+${name}\\s*=\\s*async\\b`).test(code);
/** Whether a card has the function every drone of its company runs */
export const hasCompany = (code: string): boolean => hasFunction(code, 'company');
/** The kinds a card's "// @start" field names ('miner' or 'miner, refiner'), in order */
const namedStarts = (code: string): string[] => (Cards.describe(code).fields.start ?? '').split(/[\s,]+/).filter(Boolean);
/** The kind of drone a card's company starts with: the one its "// @start" field names (the first, if it names more), or a miner */
export const startOf = (code: string): string => namedStarts(code).find(k => KINDS.includes(k)) ?? KINDS[1];
/** A card's company name */
const nameOf = (code: string): string => Cards.describe(code).name;
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

export interface Workshop {
  /** The fleet's program as it stands */
  code(): string;
  /** Its name, from the card's @name field */
  name(): string;
  /** Problems that stop it running (none: []) */
  errors(): string[];
  /** The deck: every company that plays, all from the start (#62) */
  deck(): Company[];
  /** Why the deck can't play (none: []): a card's code, or two cards with one name */
  deckErrors(): string[];
  /** Whether every card in the deck is the workshop's own (a game that can earn it a level) */
  alone(): boolean;
  /** The deck's name */
  deckName(): string;
  /** Replaces the deck with a sample deck, by name */
  openSampleDeck(name: string): void;
  /** Draws the deck again (the workshop's card may have changed) */
  showDeck(): void;
  /** Replaces the fleet's program (as when a run earns its card a level), with a message */
  replace(code: string, message: string): void;
  /** For each card in the deck, whether it is the workshop's own */
  linked(): boolean[];
}

/** The game being played, for launching a deck's card into it */
export interface LiveGame {
  /** Whether a game is playing that can take a new company */
  open(): boolean;
  /** Launches a company into it now */
  launch(c: Company): void;
}

/** Mistakes in a card that stop it running (none: []) */
export const cardErrors = (code: string): string[] => problems(code).errors;

/** Finds mistakes that stop the code running at all, without running it */
function problems(code: string): { errors: string[]; warnings: string[] } {
  const errors: string[] = [], warnings: string[] = [];
  try {
    // Only parsed, never called: a syntax error shows here, before a run
    new Function(code);
  } catch (e) {
    errors.push(`The code can't run: ${e instanceof Error ? e.message : String(e)}.`);
  }
  // Every drone of the company runs company(me)
  if (!hasCompany(code)) {
    // An older card, with a function for each kind of drone: the line that plays it as before
    const jobs = KINDS.filter(k => hasFunction(code, k));
    errors.push(jobs.length
      ? `Every drone of a company now runs its company function, and this card has none. To keep handing each drone the function its identity names, add: const JOBS = { ${jobs.join(', ')} }; async function company(me) { await JOBS[me.identity.split(':')[0]](me); }`
      : 'Every drone of a company runs its company function. Add async function company(me) { ... }.');
  }
  const named = namedStarts(code), unknown = named.filter(k => !KINDS.includes(k));
  if (unknown.length) warnings.push(`"// @start" names ${unknown.map(k => `"${k}"`).join(', ')}: a company can start with ${KINDS.join(', ')}.`);
  else if (named.length > 1) warnings.push(`"// @start" names ${named.length} kinds, but a card is one company: it starts with a ${startOf(code)}. Make a card for each company.`);
  else if (!named.length) warnings.push(`Say which drone the company starts with in a "// @start" line, such as "// @start refiner". Without one, it starts with a miner.`);
  warnings.push(...Cards.fieldWarnings(code));
  const fields = Cards.describe(code).fields;
  if (!fields.name) warnings.push('Give your company a name of its own with a "// @name" line at the very top, so its card and results show it.');
  if (!fields.description) warnings.push('Say how your company behaves in a short "// @description" line, so players choosing cards for a deck know what it does.');
  return { errors, warnings };
}

/** A sample deck (#62): its cards' code (a lesson's deck has its lesson's number) */
export interface SampleDeck { name: string; description: string; lesson?: number; cards: { id: string; code: string; start: string; day: number }[] }

export function initWorkshop(samples: Record<string, string>, onChange: () => void, sampleDecks: SampleDeck[] = [], live?: LiveGame): Workshop {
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

  let editing = false;
  function load(code: string, message: string): void {
    const fresh = withoutLevel(code) !== withoutLevel(textarea.value);
    textarea.value = code;
    Editor.refresh(textarea);
    notice = { text: message, kind: 'ok' };
    changed();
    // A different card: a deck of only the workshop's card starts again from it
    if (fresh && !editing && typeof showDeck === 'function' && deck.every(e => e.code === null)) { deck = startingDeck(); showDeck(); }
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

  // Start from the code kept in this browser; the first time, from a deck that grows a colony (#75):
  // the Specialists, with the workshop holding its miner
  const firstDeck = sampleDecks.find(d => d.name === 'Specialists');
  const firstCard = firstDeck?.cards.find(c => c.start === 'miner')?.code;
  const firstTime = localStorage.getItem(STORE) === null;
  textarea.value = localStorage.getItem(STORE) ?? firstCard ?? Object.values(samples)[0] ?? '';
  Editor.refresh(textarea);
  changed(false);

  // ---- The deck (#62) --------------------------------------------------------

  /** A deck of the workshop's card alone: one company */
  const startingDeck = (): DeckEntry[] => [{ code: null }];
  const codeOf = (e: DeckEntry) => e.code ?? textarea.value;
  /** Cards as a deck, the workshop's own linked to it, each company once (a deck kept by an older version could hold one card several times) */
  const asDeck = (codes: (string | null)[]): DeckEntry[] => {
    const seen = new Set<string>(), out: DeckEntry[] = [];
    for (const c of codes) {
      const e = { code: c === textarea.value ? null : c }, n = nameOf(codeOf(e));
      if (!seen.has(n) && out.length < MAX_DECK) { seen.add(n); out.push(e); }
    }
    return out;
  };
  let deck: DeckEntry[] = [];
  try {
    deck = asDeck((JSON.parse(localStorage.getItem(DECK) ?? '[]') as DeckEntry[])
      .filter(e => e?.code === null || typeof e?.code === 'string').map(e => e.code));
  } catch { deck = []; }
  if (!deck.length) deck = firstTime && firstDeck ? asDeck(firstDeck.cards.map(c => c.code)) : startingDeck();
  /** Why a deck's card can't play: its code, or a name another card in the deck has too */
  const deckProblem = (i: number): string | undefined => {
    const code = codeOf(deck[i]);
    const bad = problems(code).errors[0];
    if (bad) return bad;
    const n = nameOf(code);
    if (deck.some((e, j) => j !== i && nameOf(codeOf(e)) === n)) return `another card in the deck is also named ${n}: each company needs a name of its own (its "// @name" line).`;
    return undefined;
  };
  const addSelect = $<HTMLSelectElement>('add-card');
  addSelect.add(new Option('This card (the workshop\'s)', '__self'));
  for (const [file, code] of Object.entries(samples)) addSelect.add(new Option(Cards.describe(code).name, file));
  addSelect.add(new Option('From a card or .js file…', '__file'));
  const deckFile = $<HTMLInputElement>('deck-file');

  const deckName = $<HTMLInputElement>('deck-name');
  deckName.value = localStorage.getItem(DECK_NAME) ?? '';
  const nameOfDeck = () => deckName.value.trim() || 'My deck';
  deckName.oninput = () => {
    try { localStorage.setItem(DECK_NAME, deckName.value); } catch { /* not kept */ }
    $('deck-title').textContent = nameOfDeck();
  };
  $('deck-title').textContent = nameOfDeck();
  let deckMessage: { text: string; kind: 'ok' | 'error' } | null = null;
  const tell = (text: string, kind: 'ok' | 'error' = 'ok') => { deckMessage = { text, kind }; showDeck(); };

  /** The front of a card, small, for the deck (drawn once per program) */
  const fronts = new Map<string, Promise<string>>();
  function front(code: string): Promise<string> {
    let url = fronts.get(code);
    if (!url) {
      url = (async () => {
        const full = document.createElement('canvas');
        await Cards.draw(full, code);
        const small = document.createElement('canvas');
        small.width = Cards.SIDE / 2.5; small.height = Cards.HEIGHT / 2.5;
        small.getContext('2d')!.drawImage(full, 0, 0, Cards.SIDE, Cards.HEIGHT, 0, 0, small.width, small.height);
        return small.toDataURL('image/webp', 0.85);
      })().catch(() => '');
      fronts.set(code, url);
    }
    return url;
  }

  function showDeck(): void {
    try { localStorage.setItem(DECK, JSON.stringify(deck)); } catch { /* not kept */ }
    $('deck').replaceChildren(...deck.map((e, i) => {
      const code = codeOf(e);
      const li = document.createElement('li');
      li.className = 'deck-card';
      li.style.setProperty('--company', FLEET_COLOURS[i]);
      const img = document.createElement('img');
      img.className = 'deck-front'; img.alt = `The card ${Cards.describe(code).name}`;
      void front(code).then(url => { if (url) img.src = url; });
      const head = document.createElement('div');
      head.className = 'deck-head';
      const sw = document.createElement('span');
      sw.className = 'swatch'; sw.style.background = FLEET_COLOURS[i];
      const name = document.createElement('span');
      name.className = 'name'; name.textContent = `${i + 1}. ${Cards.describe(code).name}`;
      head.append(sw, name);
      if (e.code === null) { const tag = document.createElement('small'); tag.textContent = 'the workshop\'s card'; head.append(tag); }
      const button = (text: string, label: string, act: () => void, disabled = false) => {
        const b = document.createElement('button');
        b.type = 'button'; b.textContent = text; b.disabled = disabled;
        b.setAttribute('aria-label', label); b.onclick = act;
        return b;
      };
      const tools = document.createElement('div');
      tools.className = 'deck-tools';
      tools.append(
        button('Edit', `Open ${nameOf(code)} in the workshop`, () => editCard(i), e.code === null),
        button('Remove', `Remove ${nameOf(code)} from the deck`, () => { deck.splice(i, 1); showDeck(); }, deck.length === 1),
      );
      const bad = deckProblem(i);
      // While a game plays, any card can join it now as a new company
      if (live?.open()) tools.append(button('Launch now', `Launch ${nameOf(code)} into the game now`,
        () => live.launch({ name: nameOf(code), code, start: startOf(code), day: 0 }), !!problems(code).errors[0]));
      li.append(img, head, tools);
      if (bad) {
        li.classList.add('error');
        const why = document.createElement('p');
        why.className = 'deck-why'; why.textContent = `Can't run: ${bad}`;
        li.append(why);
      }
      return li;
    }));
    addSelect.disabled = deck.length >= MAX_DECK;
    addSelect.options[0].text = deck.length >= MAX_DECK ? `at most ${MAX_DECK} cards` : 'a card…';
    const note = $('deck-note');
    const counts = deck.length === 1 ? '1 company.' : `${deck.length} companies, all arriving together at the start.`;
    note.textContent = deckMessage ? `${deckMessage.text} ${counts}` : counts;
    note.className = `note${deckMessage?.kind === 'error' ? ' error' : ''}`;
  }
  /** Opens a deck's card in the workshop; the workshop's card it replaces stays in the deck as it was */
  function editCard(i: number): void {
    const code = deck[i].code;
    if (code === null) return;
    const was = textarea.value;
    for (const e of deck) if (e.code === null) e.code = was;
    deck[i].code = null;
    editing = true;
    load(code, `Opened ${Cards.describe(code).name} from the deck. Changes you make here play in the deck.`);
    editing = false;
    showDeck();
    go('workshop');
  }
  function addCard(code: string | null, message: string): void {
    if (deck.length >= MAX_DECK) return;
    const n = nameOf(code ?? textarea.value);
    if (deck.some(e => nameOf(codeOf(e)) === n)) { tell(`The deck already has ${n}. Every card in a deck is a different company: to play another like it, give a copy a name of its own in the workshop.`, 'error'); return; }
    deck.push({ code });
    tell(message);
  }
  addSelect.onchange = () => {
    const v = addSelect.value;
    addSelect.value = '';
    if (v === '__file') deckFile.click();
    else if (v === '__self') addCard(null, 'Added the workshop\'s card to the deck.');
    else if (v) addCard(samples[v], `Added the sample ${Cards.describe(samples[v]).name} to the deck.`);
  };
  deckFile.onchange = async () => {
    const file = deckFile.files?.[0];
    deckFile.value = '';
    if (!file) return;
    const code = await readCode(file);
    if (code !== null) addCard(code, `Added ${file.name} to the deck. Read its code before you run it.`);
    else tell(`${file.name} couldn't be added: ${notice?.text ?? 'it isn\'t a card'}`, 'error');
  };
  /** Replaces the deck with a sample deck; a card that is the workshop's own stays linked to it */
  function openSampleDeck(name: string): void {
    const d = sampleDecks.find(x => x.name === name);
    if (!d) return;
    deck = asDeck(d.cards.map(c => c.code));
    deckName.value = d.name; deckName.dispatchEvent(new Event('input'));
    tell(`Opened the sample deck ${d.name}: ${d.description}`);
  }
  const sampleDeck = $<HTMLSelectElement>('sample-deck');
  for (const d of sampleDecks) sampleDeck.add(new Option(d.name, d.name));
  sampleDeck.onchange = () => { const v = sampleDeck.value; sampleDeck.value = ''; if (v) openSampleDeck(v); };
  $('deck-reset').onclick = () => { deck = startingDeck(); tell('The deck starts again from the workshop\'s card.'); };
  $('save-deck').onclick = () => {
    const text = writeDeck(nameOfDeck(), deck.map(e => ({ name: nameOf(codeOf(e)), code: codeOf(e) })));
    download(new Blob([text], { type: 'application/json' }), deckFileName(nameOfDeck()));
    tell(`Saved ${deckFileName(nameOfDeck())}.`);
  };
  const deckInput = $<HTMLInputElement>('deck-input');
  $('open-deck').onclick = () => deckInput.click();
  deckInput.onchange = async () => {
    const file = deckInput.files?.[0];
    deckInput.value = '';
    if (!file) return;
    const read = readDeck(await file.text());
    if ('why' in read) { tell(`${file.name} couldn't be opened: ${read.why}.`, 'error'); return; }
    // A card in the deck file that is the workshop's own stays linked to it
    deck = read.cards.map(c => ({ code: c.code === textarea.value ? null : c.code }));
    if (read.name) { deckName.value = read.name; deckName.dispatchEvent(new Event('input')); }
    tell(`Opened ${file.name}. Read its cards' code before you run it.`);
  };
  showDeck();

  return {
    code: () => textarea.value,
    name: () => Cards.describe(textarea.value).name,
    errors: () => current.errors,
    deck: () => deck.map(e => ({ name: nameOf(codeOf(e)), code: codeOf(e), start: startOf(codeOf(e)), day: 0 })),
    deckErrors: () => deck.flatMap((e, i) => { const why = deckProblem(i); return why ? [`${nameOf(codeOf(e))}: ${why}`] : []; }),
    alone: () => deck.every(e => e.code === null),
    showDeck,
    deckName: () => nameOfDeck(),
    openSampleDeck,
    replace: (code, message) => load(code, message),
    linked: () => deck.map(e => e.code === null),
  };
}
