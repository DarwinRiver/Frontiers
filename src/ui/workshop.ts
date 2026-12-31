// The deck and the workshop (#9, #62, #78). The deck is the player's cards,
// each one company. The workshop edits one of them: the player opens it from
// the deck (Edit, or a new card) and leaves by saving the card back to the
// deck or cancelling. Cards are read and drawn by
// src/cards/cards.ts; the deck and a card being edited are kept in this
// browser as they change.
import * as Cards from '../cards/cards.ts';
import * as Editor from './editor.ts';
import { parse } from 'acorn';
import { FLEET_COLOURS } from './charts.ts';
import { FIRST_LANDING } from '../engine/scenario.ts';
import { MAX_FLEETS } from '../engine/sim.ts';
import { deckFileName, readDeck, writeDeck } from '../cards/deckfile.ts';
import { currentPage, go } from './nav.ts';
import * as Stats from './stats.ts';
import { withoutLevel } from '../cards/level.ts';
import { readSettings, writeSettings } from '../cards/settings.ts';
import { deleteCard, keepStorage, listCards, putCard, type MyCard } from './mycards.ts';
import { helpsText, helpsWith, situationText, type Situation } from '../cards/helps.ts';

const STORE = 'frontiers:code', EDITING = 'frontiers:editing', DECK = 'frontiers:deck', DECK_NAME = 'frontiers:deck-name';
/** The most cards a deck can hold (#62) */
export const MAX_DECK = MAX_FLEETS;
/** The kinds of drone a company can start with: the scenario's starting loadouts */
export const KINDS = FIRST_LANDING.fleet.map(d => d.identity);

/** A card in the deck, one company: a number that stays with it while it is in the deck, and its program */
interface DeckEntry { id: number; code: string }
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
  /** The deck: every company that plays, all from the start, with its card's number (#62) */
  deck(): (Company & { card: number })[];
  /** Why the deck can't play (none: []): a card's code, or two cards with one name */
  deckErrors(): string[];
  /** The deck's name */
  deckName(): string;
  /** Replaces the deck with a sample deck, by name */
  openSampleDeck(name: string): void;
  /** Replaces the deck with one card, by sample name (a lesson of one company) */
  openSampleCard(name: string): void;
  /** Adds a sample card to the deck, by sample name; says why not (or '') */
  addSample(name: string): string;
  /** Draws the deck again */
  showDeck(): void;
  /** Draws the library's shelves (the first time) and marks the cards in the colony; with a situation, shows only the companies that help with it */
  showLibrary(helping?: Situation): void;
  /** Whether a card is open in the workshop */
  editing(): boolean;
  /** A deck card's code, by its number (undefined: no longer in the deck) */
  cardCode(card: number): string | undefined;
  /** Replaces a deck card's code (as when a run earns it a level) */
  setCard(card: number, code: string): void;
}

/** The game being played, for launching a deck's card into it */
export interface LiveGame {
  /** Whether a game is playing that can take a new company */
  open(): boolean;
  /** Launches a deck's card into it now, as a new company */
  launch(c: Company, card: number): void;
  /** A deck's card was saved while the game plays: the companies playing it take the new code */
  update(card: number, code: string, name: string): void;
  /** Whether the game being played (or last played) has this card's company, so its stats page can open */
  hasStats?(card: number): boolean;
  /** Opens the stats page of this card's company */
  stats?(card: number): void;
  /** The deck changed (a card added, removed or replaced) */
  deckChanged?(): void;
}

/** Mistakes in a card that stop it running (none: []) */
export const cardErrors = (code: string): string[] => problems(code).errors;

/** Finds mistakes that stop the code running at all, without running it */
function problems(code: string): { errors: string[]; warnings: string[]; line?: number } {
  const errors: string[] = [], warnings: string[] = [];
  let line: number | undefined;
  try {
    // Only parsed, never called: a syntax error shows here, before a run
    new Function(code);
  } catch (e) {
    const what = e instanceof Error ? e.message : String(e);
    // The browser's message says what is wrong but not where: the parser finds the line
    const at = syntaxAt(code);
    line = at?.line;
    errors.push(at ? `Line ${at.line}, column ${at.column}: ${what}. The code can't run until this is fixed.`
      : `The code can't run: ${what}.`);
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
  return { errors, warnings, line };
}

/** Where a syntax error is (lines and columns counted from 1), or null if the parser finds none */
export function syntaxAt(code: string): { line: number; column: number } | null {
  try { parse(code, { ecmaVersion: 'latest', allowReturnOutsideFunction: true, allowAwaitOutsideFunction: true }); return null; }
  catch (e) {
    const loc = (e as { loc?: { line: number; column: number } }).loc;
    return loc ? { line: loc.line, column: loc.column + 1 } : null;
  }
}

/** A new card's code: a company that starts with a miner and does nothing yet */
export const NEW_CARD = `// @name My company
// @description What the company does, in a sentence or two.
// @start miner

// Every drone of the company runs this function for its whole life
async function company(me) {
  await me.wait(24);
}
`;

/** A sample deck (#62): its cards' code (a lesson's deck has its lesson's number) */
export interface SampleDeck { name: string; description: string; lesson?: number; cards: { id: string; code: string; start: string; day: number }[] }

export function initWorkshop(samples: Record<string, string>, sampleDecks: SampleDeck[] = [], live?: LiveGame): Workshop {
  const textarea = $<HTMLTextAreaElement>('code');
  // The editor takes the textarea inside it, so put it where the textarea was
  const place = textarea.parentNode!, after = textarea.nextSibling;
  place.insertBefore(Editor.attach(textarea), after);
  const canvas = $<HTMLCanvasElement>('card');
  const checks = $('checks');
  let current: { errors: string[]; warnings: string[]; line?: number } = { errors: [], warnings: [] };
  let notice: { text: string; kind: 'ok' | 'error' } | null = null;
  let drawTimer = 0, drawing = Promise.resolve();

  const sample = $<HTMLSelectElement>('sample');
  for (const [file, code] of Object.entries(samples)) if (file !== 'bootstrap') sample.add(new Option(Cards.describe(code).name, file));

  function showChecks(): void {
    const items: [string, string][] = [
      ...(notice ? [[notice.text, notice.kind] as [string, string]] : []),
      ...current.errors.map(e => [e, 'error'] as [string, string]),
      ...current.warnings.map(w => [w, 'warn'] as [string, string]),
    ];
    checks.replaceChildren(...items.map(([text, kind]) => {
      const li = document.createElement('li');
      li.className = kind; li.textContent = text;
      // A syntax error's line: a button that selects it in the editor
      const line = current.line;
      if (line !== undefined && text.startsWith(`Line ${line},`)) {
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'go-line'; b.textContent = `Go to line ${line}`;
        b.onclick = () => Editor.goToLine(textarea, line);
        li.append(' ', b);
      }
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

  // ---- The deck ---------------------------------------------------------------

  // The library (#127): the sample companies, not the lessons' cards, on shelves by the kind of drone each starts with
  const SHELVES: { kind: string; name: string; what: string }[] = [
    { kind: 'explorer', name: 'Explorers', what: 'Survey the bodies of the system and sell what they find to the miners.' },
    { kind: 'miner', name: 'Miners', what: 'Dig ore and sell it: the start of every supply chain.' },
    { kind: 'refiner', name: 'Refiners', what: 'Turn ore into metal, water, silicon, fuel and the rest.' },
    { kind: 'manufacturer', name: 'Manufacturers', what: 'Make parts, then equipment modules from them.' },
    { kind: 'assembler', name: 'Assemblers', what: 'Build new drones from hull kits and modules, and sell them.' },
    { kind: 'transporter', name: 'Transporters and traders', what: 'Carry goods to where they sell, and trade between places.' },
  ];
  /** What a library card shows, read from its code */
  const shelfCard = (code: string, id: string) => {
    const info = Cards.describe(code);
    return { id, code, name: info.name, start: startOf(code), traits: info.traits, description: info.fields.description ?? info.tagline ?? '',
      designer: info.fields.designer ?? info.fields.author ?? '', helps: info.fields.helps ?? '' };
  };
  const library = Object.entries(samples).filter(([id]) => !/^lesson|^bootstrap$/.test(id)).map(([id, code]) => shelfCard(code, id));
  /** My cards: the player's own shelf, kept in this browser (loaded when the library first shows) */
  let mine: MyCard[] = [];

  let nextId = 1;
  // An old card's @level line goes (levels are gone)
  const entry = (code: string): DeckEntry => ({ id: nextId++, code: withoutLevel(code) });
  /** Cards as a deck, each company once (a deck kept by an older version could hold one card several times) */
  const asDeck = (codes: string[]): DeckEntry[] => {
    const seen = new Set<string>(), out: DeckEntry[] = [];
    for (const c of codes) {
      const n = nameOf(c);
      if (!seen.has(n) && out.length < MAX_DECK) { seen.add(n); out.push(entry(c)); }
    }
    return out;
  };
  // The first time, a deck that grows a colony: the Specialists
  const firstDeck = sampleDecks.find(d => d.name === 'Specialists');
  let deck: DeckEntry[] = [];
  try {
    // An older version kept the workshop's own card apart, as a card with no code in the deck
    const own = localStorage.getItem(STORE);
    deck = asDeck((JSON.parse(localStorage.getItem(DECK) ?? '[]') as { code: string | null }[])
      .map(e => (e?.code === null ? own : e?.code)).filter((c): c is string => typeof c === 'string'));
  } catch { deck = []; }
  if (!deck.length) deck = firstDeck ? asDeck(firstDeck.cards.map(c => c.code)) : [entry(NEW_CARD)];
  const keepDeck = () => { try { localStorage.setItem(DECK, JSON.stringify(deck.map(e => ({ code: e.code })))); } catch { /* not kept */ } };
  const byId = (id: number) => deck.find(e => e.id === id);

  /** Why a deck's card can't play: its code, or a name another card in the deck has too */
  const deckProblem = (i: number): string | undefined => {
    const code = deck[i].code;
    const bad = problems(code).errors[0];
    if (bad) return bad;
    const n = nameOf(code);
    if (deck.some((e, j) => j !== i && nameOf(e.code) === n)) return `another card in the deck is also named ${n}: each company needs a name of its own (its "// @name" line).`;
    return undefined;
  };
  // The blank card at the end of the deck: its + opens the ways to add cards
  const addSelect = $<HTMLSelectElement>('add-card');
  for (const [file, code] of Object.entries(samples)) if (file !== 'bootstrap') addSelect.add(new Option(Cards.describe(code).name, file));
  const deckFile = $<HTMLInputElement>('deck-file');
  const addBox = $('deck-add'), addMenu = $('deck-add-menu'), plus = $<HTMLButtonElement>('deck-plus');
  const openAdd = (open: boolean) => {
    addMenu.hidden = !open; addBox.classList.toggle('open', open);
    plus.setAttribute('aria-expanded', String(open));
    if (open) $<HTMLButtonElement>('deck-import').focus(); else plus.focus();
  };
  plus.onclick = () => openAdd(true);
  $('deck-add-close').onclick = () => openAdd(false);
  $('deck-import').onclick = () => deckFile.click();
  $('deck-new').onclick = () => { Stats.track('card_new'); openAdd(false); edit(null); };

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

  /**
   * A card's whole image, both sides, as the PNG that carries its program (drawn once per program):
   * shown full size on the Colony page, so copying or saving it from the browser gives a card that loads
   */
  const images = new Map<string, Promise<{ blob: Blob; url: string } | null>>();
  function cardImage(code: string): Promise<{ blob: Blob; url: string } | null> {
    let image = images.get(code);
    if (!image) {
      image = (async () => {
        const c = document.createElement('canvas');
        await Cards.draw(c, code);
        const blob = await new Promise<Blob | null>(done => c.toBlob(done, 'image/png'));
        return blob ? { blob, url: URL.createObjectURL(blob) } : null;
      })().catch(() => null);
      images.set(code, image);
    }
    return image;
  }
  /**
   * Lets go of the images of cards no longer in the deck, a minute later: a picture of the
   * card drawn just before may still be loading from it, and the card may come straight back
   */
  const forgetting = new Set<string>();
  function forgetImages(): void {
    const kept = new Set([...deck.map(e => e.code), ...library.map(c => c.code), ...mine.map(c => c.code)]);
    for (const code of images.keys()) if (!kept.has(code) && !forgetting.has(code)) forgetting.add(code), setTimeout(() => {
      forgetting.delete(code);
      const image = images.get(code);
      if (!image || deck.some(e => e.code === code)) return;
      images.delete(code);
      void image.then(i => i && URL.revokeObjectURL(i.url));
    }, 60_000);
  }
  const cardFile = (code: string) => `${nameOf(code).replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').toLowerCase() || 'company'}.png`;
  /** Copies a card's image to the clipboard, to paste into a message or document */
  async function copyCard(code: string): Promise<void> {
    try {
      const image = cardImage(code).then(i => { if (!i) throw new Error('the card could not be drawn'); return i.blob; });
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': image })]);
      tell(`Copied the card ${nameOf(code)}: paste it into a message or document. Its code is in the picture, so anyone can load it on the Colony page.`);
    } catch (e) {
      tell(`Couldn't copy ${nameOf(code)} (${e instanceof Error ? e.message : String(e)}): right-click the card and choose Copy image, or Save card.`, 'error');
    }
  }
  /** Shares a card's image with the device's share sheet, where the browser has one */
  const canShareFiles = () => typeof navigator.canShare === 'function' && navigator.canShare({ files: [new File([new Blob()], 'card.png', { type: 'image/png' })] });
  async function shareCard(code: string): Promise<void> {
    const image = await cardImage(code);
    if (!image) return;
    try { await navigator.share({ files: [new File([image.blob], cardFile(code), { type: 'image/png' })], title: nameOf(code) }); }
    catch (e) { if (!(e instanceof DOMException && e.name === 'AbortError')) tell(`Couldn't share ${nameOf(code)}: right-click the card and choose Copy image instead.`, 'error'); }
  }

  /** A mouse (or other fine pointer that can hover): the card's back shows on hover, as in the robot game's gallery */
  const MOUSE = matchMedia('(hover: hover) and (pointer: fine)');
  /** The cards turned to their backs, kept when the deck is drawn again */
  const turned = new Set<number>();
  function showDeck(): void {
    keepDeck();
    forgetImages();
    $('deck').replaceChildren(...deck.map((e, i) => {
      const code = e.code;
      const li = document.createElement('li');
      li.className = 'deck-card';
      li.style.setProperty('--company', FLEET_COLOURS[i]);
      // The card shows one side at a time: touching the front pans to the back (its code strip)
      // and downloads the card, the picture that carries its program; touching again turns it back
      const view = document.createElement('button');
      view.type = 'button'; view.className = 'card-view';
      view.title = MOUSE.matches ? 'The back holds the card\'s program: click to download the card' : 'Turn the card over (turning it to the back also downloads the card)';
      const img = document.createElement('img');
      img.className = 'deck-image'; img.alt = `The card ${nameOf(code)}, front and back`;
      void cardImage(code).then(i => { if (i) img.src = i.url; });
      view.append(img);
      const label = (back: boolean) => view.setAttribute('aria-label', MOUSE.matches ? `Download the card ${nameOf(code)} (its back shows its program)`
        : back ? `Turn the card ${nameOf(code)} back to its front` : `Turn over the card ${nameOf(code)} and download it`);
      if (turned.has(e.id)) view.classList.add('back');
      label(turned.has(e.id));
      view.onclick = () => {
        // With a mouse the back already shows on hover, so a click just downloads; a tap turns the card, and turning it to the back downloads it
        const back = MOUSE.matches || view.classList.toggle('back');
        if (!MOUSE.matches) { if (back) turned.add(e.id); else turned.delete(e.id); label(back); }
        if (back) void cardImage(code).then(i => {
          if (!i) return;
          const link = document.createElement('a');
          link.href = i.url; link.download = cardFile(code); link.click();
          tell(`Downloaded the card ${nameOf(code)} as ${cardFile(code)}: share the picture itself, and anyone can load it as the card.`);
        });
      };
      const head = document.createElement('div');
      head.className = 'deck-head';
      const sw = document.createElement('span');
      sw.className = 'swatch'; sw.style.background = FLEET_COLOURS[i];
      const name = document.createElement('span');
      name.className = 'name'; name.textContent = `${i + 1}. ${nameOf(code)}`;
      head.append(sw, name);
      if (editingId === e.id) { const tag = document.createElement('small'); tag.textContent = 'open in the workshop'; head.append(tag); }
      const button = (text: string, label: string, act: () => void, disabled = false) => {
        const b = document.createElement('button');
        b.type = 'button'; b.textContent = text; b.disabled = disabled;
        b.setAttribute('aria-label', label); b.onclick = act;
        return b;
      };
      const tools = document.createElement('div');
      tools.className = 'deck-tools';
      tools.append(
        button('Edit', `Edit ${nameOf(code)} in the workshop`, () => edit(e.id)),
        button('Stats', live?.hasStats?.(e.id) ? `See ${nameOf(code)}'s stats in this game` : `${nameOf(code)} hasn't played yet: run the deck to see its stats`,
          () => live?.stats?.(e.id), !live?.hasStats?.(e.id)),
        ...(readSettings(code) ? [button('Tweak', `Change ${nameOf(code)}'s settings`, () => { tweaking = tweaking === e.id ? null : e.id; showDeck(); }, editingId === e.id)] : []),
        button('Replace', `Replace ${nameOf(code)} with another card`, () => { choosing = choosing === e.id ? null : e.id; showDeck(); }, editingId === e.id),
        button('Remove', `Remove ${nameOf(code)} from the deck`, () => { deck.splice(i, 1); showDeck(); }, deck.length === 1 || editingId === e.id),
      );
      // While a game plays, any card can join it now as a new company
      if (live?.open()) tools.append(button('Launch now', `Launch ${nameOf(code)} into the game now`,
        () => live.launch({ name: nameOf(code), code, start: startOf(code), day: 0 }, e.id), !!problems(code).errors[0]));
      const share = document.createElement('div');
      share.className = 'deck-tools deck-share';
      share.append(button('Copy card', `Copy the card ${nameOf(code)} to paste it elsewhere`, () => void copyCard(code)));
      if (canShareFiles()) share.append(button('Share…', `Share the card ${nameOf(code)}`, () => void shareCard(code)));
      li.append(view, head, tools, share);
      // Tweak: the numbers in the card's Settings block, each with what it does
      if (tweaking === e.id) li.append(tweakBox(e));
      // Replace's choices: a card from the player's computer, or a sample
      if (choosing === e.id) {
        const box = document.createElement('div');
        box.className = 'deck-replace';
        const fromFile = button('From your computer…', `Replace ${nameOf(code)} with a card image or .js file from your computer`, () => { replacing = e.id; replaceFile.click(); });
        fromFile.className = 'primary';
        const pick = document.createElement('select');
        pick.setAttribute('aria-label', `Replace ${nameOf(code)} with a sample card`);
        pick.add(new Option('With a sample card…', ''));
        for (const [file, c] of Object.entries(samples)) if (file !== 'bootstrap' && c !== code) pick.add(new Option(Cards.describe(c).name, file));
        pick.onchange = () => { if (pick.value) replaceWith(e.id, samples[pick.value], `the sample ${nameOf(samples[pick.value])}`); };
        box.append(fromFile, pick, button('Cancel', 'Keep the card', () => { choosing = null; showDeck(); }));
        li.append(box);
      }
      const bad = deckProblem(i);
      if (bad) {
        li.classList.add('error');
        const why = document.createElement('p');
        why.className = 'deck-why'; why.textContent = `Can't run: ${bad}`;
        li.append(why);
      }
      return li;
    }));
    // A full deck has no blank card to add to
    addBox.hidden = deck.length >= MAX_DECK;
    const note = $('deck-note');
    const counts = deck.length === 1 ? '1 company.' : `${deck.length} companies, all arriving together at the start.`;
    note.textContent = deckMessage ? `${deckMessage.text} ${counts}` : counts;
    note.className = `note${deckMessage?.kind === 'error' ? ' error' : ''}`;
    markLibrary();
    live?.deckChanged?.();
  }

  // ---- The library (#127) -------------------------------------------------------
  // The sample companies (not the lessons' cards), on shelves by the kind of drone each starts with

  let shelfPicked = '';
  /** Only the cards in the colony ('in'), only those not in it ('out'), or all ('') */
  let wherePicked: '' | 'in' | 'out' = '';
  /** A stall's situation the library is narrowed to (from "Why it stalled"), or null for every company */
  let situation: Situation | null = null;
  const libNote = (text: string, kind: 'ok' | 'error' = 'ok') => { const n = $('lib-note'); n.textContent = text; n.className = `note${kind === 'error' ? ' error' : ''}`; };
  /** Adds a library card to the colony; while a game plays it joins the game now, as a new company */
  function addFromLibrary(code: string): void {
    const n = nameOf(code);
    if (deck.length >= MAX_DECK) { libNote(`Your colony is full (${MAX_DECK} companies): remove or replace one on the Colony page first.`, 'error'); return; }
    if (deck.some(e => nameOf(e.code) === n)) { libNote(`${n} is already in your colony.`, 'error'); return; }
    const playing = !!live?.open();
    addCard(code, playing ? `Added ${n} to the colony, and launched it into the game.` : `Added ${n} to the colony.`);
    if (playing) live!.launch({ name: n, code, start: startOf(code), day: 0 }, deck[deck.length - 1].id);
    libNote(playing ? `Added ${n}: it joins the game now with one drone and 1,000 credits.` : `Added ${n} to your colony. It arrives with the others when the game starts.`);
    showDeck();
  }
  /** Takes a library company out of the colony; a game under way keeps playing it */
  function removeFromLibrary(n: string): void {
    const i = deck.findIndex(e => nameOf(e.code) === n);
    if (i < 0 || deck.length === 1 || editingId === deck[i].id) return;
    deck.splice(i, 1);
    libNote(live?.open() ? `Removed ${n} from your colony. It keeps playing in this game, and won't be in the next one.` : `Removed ${n} from your colony.`);
    showDeck();
  }
  /** A library card: its picture (turning over to its code), name, traits, description, what it helps with, and its buttons */
  function libCard(c: ReturnType<typeof shelfCard>, shelf: string, extra: HTMLElement[] = []): HTMLLIElement {
    const li = document.createElement('li');
    li.className = 'lib-card'; li.dataset.name = c.name;
    li.dataset.text = [c.name, c.description, c.designer, shelf, helpsText(c.helps), ...c.traits].join(' ').toLowerCase();
    li.dataset.helps = c.helps;
    const view = document.createElement('button');
    view.type = 'button'; view.className = 'card-view';
    view.setAttribute('aria-label', `Turn over the card ${c.name} (its back shows its program)`);
    view.title = MOUSE.matches ? 'Its back shows its program' : 'Turn the card over';
    const img = document.createElement('img');
    img.className = 'deck-image'; img.alt = `The card ${c.name}, front and back`; img.loading = 'lazy';
    void cardImage(c.code).then(i => { if (i) img.src = i.url; });
    view.append(img);
    view.onclick = () => { if (!MOUSE.matches) view.classList.toggle('back'); };
    const name = document.createElement('h3'); name.textContent = c.name;
    const traits = document.createElement('p'); traits.className = 'lib-traits';
    traits.append(...c.traits.map(t => { const x = document.createElement('span'); x.textContent = t; return x; }));
    const desc = document.createElement('p'); desc.className = 'lib-desc'; desc.textContent = c.description;
    const helps = document.createElement('p'); helps.className = 'lib-helps'; helps.textContent = helpsText(c.helps);
    const add = document.createElement('button');
    add.type = 'button'; add.className = 'primary lib-add';
    add.onclick = () => addFromLibrary(c.code);
    const remove = document.createElement('button');
    remove.type = 'button'; remove.className = 'lib-remove'; remove.textContent = 'Remove from colony';
    remove.setAttribute('aria-label', `Remove ${c.name} from your colony`);
    remove.onclick = () => removeFromLibrary(c.name);
    const buttons = document.createElement('div'); buttons.className = 'lib-buttons';
    buttons.append(add, remove);
    buttons.append(...extra);
    li.append(view, name, traits, desc, ...(helps.textContent ? [helps] : []), buttons);
    return li;
  }
  /** Draws the shelves (once: the library doesn't change), then marks what's in the colony */
  let shelvesDrawn = false;
  function drawLibrary(): void {
    if (shelvesDrawn) return;
    shelvesDrawn = true;
    const picks = $('lib-picks');
    const pick = (kind: string, text: string) => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'chip'; b.textContent = text; b.dataset.kind = kind;
      b.onclick = () => { shelfPicked = kind; filterLibrary(); };
      return b;
    };
    picks.replaceChildren(pick('', 'All'), pick('mine', 'My cards'), ...SHELVES.map(sh => pick(sh.kind, sh.name)));
    $('lib-clear').onclick = () => { situation = null; filterLibrary(); };
    for (const b of document.querySelectorAll<HTMLButtonElement>('#lib-where .chip')) b.onclick = () => { wherePicked = b.dataset.where as typeof wherePicked; filterLibrary(); };
    $('lib-search').oninput = filterLibrary;
    $('lib-shelves').replaceChildren(...SHELVES.map(sh => {
      const section = document.createElement('section');
      section.className = 'lib-shelf'; section.dataset.kind = sh.kind;
      const h = document.createElement('h2'); h.textContent = sh.name;
      const what = document.createElement('p'); what.className = 'note'; what.textContent = sh.what;
      const row = document.createElement('ol'); row.className = 'lib-row';
      for (const c of library.filter(x => x.start === sh.kind)) {
        const li = libCard(c, sh.name);
        row.append(li);
      }
      section.append(h, what, row);
      return section;
    }));
    $('lib-shelves').prepend(mineShelf());
    filterLibrary();
    void loadMine();
  }

  // ---- My cards (#127, step 4) --------------------------------------------------
  // The player's own shelf: card pictures and programs from their computer, and cards
  // kept from their colony, stored in this browser, with a nudge to keep downloaded copies

  const mineMessage = (text: string, kind: 'ok' | 'error' = 'ok') => libNote(text, kind);
  async function loadMine(): Promise<void> {
    try { mine = await listCards(); } catch (e) { mine = []; mineMessage(`Your saved cards couldn't be read in this browser (${e instanceof Error ? e.message : String(e)}).`, 'error'); }
    drawMine();
  }
  /** Keeps cards on My cards: a card with the same name as one there replaces it (a new version) */
  async function keepCards(codes: string[], from: string): Promise<void> {
    const kept: string[] = [];
    for (const code of codes) {
      const n = nameOf(code), same = mine.find(c => nameOf(c.code) === n);
      if (same && same.code === code) continue;
      await putCard(same ? { ...same, code, backedUp: false } : { code, added: Date.now(), backedUp: false });
      kept.push(n);
    }
    void keepStorage();
    await loadMine();
    mineMessage(kept.length ? `Kept ${kept.join(', ')} on My cards${from}. They're stored in this browser only: download a copy to keep them safe.`
      : 'Those cards are already on My cards.');
  }
  /** Downloads one of My cards as its picture, which holds its program, and notes that it's backed up */
  async function downloadMine(c: MyCard): Promise<void> {
    const image = await cardImage(c.code);
    if (!image) { mineMessage(`${nameOf(c.code)} couldn't be drawn to download.`, 'error'); return; }
    download(image.blob, cardFile(c.code));
    await putCard({ ...c, backedUp: true });
    await loadMine();
    mineMessage(`Downloaded ${cardFile(c.code)}. Keep it somewhere safe: it loads back as the card.`);
  }
  /** Downloads every one of My cards as one deck file, which Add cards from your computer (or Open a deck) loads back */
  async function downloadAllMine(): Promise<void> {
    if (!mine.length) return;
    const text = writeDeck('My cards', mine.map(c => ({ name: nameOf(c.code), code: c.code })));
    download(new Blob([text], { type: 'application/json' }), 'my-cards.json');
    for (const c of mine) if (!c.backedUp) await putCard({ ...c, backedUp: true });
    await loadMine();
    mineMessage(`Downloaded my-cards.json with all ${mine.length} of your cards. Keep it somewhere safe: Add cards from your computer loads it back.`);
  }
  const mineFile = document.createElement('input');
  mineFile.type = 'file'; mineFile.multiple = true; mineFile.hidden = true;
  mineFile.accept = 'image/*,.png,.js,.json,application/json,text/javascript';
  mineFile.onchange = async () => {
    const files = [...(mineFile.files ?? [])];
    mineFile.value = '';
    const codes: string[] = [], refused: string[] = [];
    for (const file of files) {
      if (/\.json$/i.test(file.name) || file.type === 'application/json') {
        const d = readDeck(await file.text());
        if ('why' in d) refused.push(`${file.name} (${d.why})`); else codes.push(...d.cards.map(c => c.code));
        continue;
      }
      const code = await readCode(file);
      if (code === null) refused.push(`${file.name} (${(notice?.text ?? 'it isn\'t a card').replace(/^[^:]*: /, '')})`); else codes.push(code);
    }
    if (codes.length) await keepCards(codes, '');
    if (refused.length) mineMessage(`Couldn't read ${refused.join('; ')}.`, 'error');
  };
  /** The My cards shelf, with its warning and its buttons; its cards are drawn by drawMine */
  function mineShelf(): HTMLElement {
    const section = document.createElement('section');
    section.className = 'lib-shelf lib-mine'; section.dataset.kind = 'mine';
    const h = document.createElement('h2'); h.textContent = 'My cards';
    const what = document.createElement('p'); what.className = 'note';
    what.textContent = 'Your own cards: pictures and programs from your computer, and cards kept from your colony.';
    const warn = document.createElement('p'); warn.className = 'lib-warning'; warn.id = 'mine-warning';
    const tools = document.createElement('div'); tools.className = 'lib-buttons lib-mine-tools';
    const fromFile = document.createElement('button');
    fromFile.type = 'button'; fromFile.className = 'primary'; fromFile.textContent = 'Add cards from your computer…';
    fromFile.onclick = () => mineFile.click();
    const keep = document.createElement('select'); keep.id = 'mine-keep';
    keep.setAttribute('aria-label', 'Keep a card from your colony on My cards');
    keep.onfocus = () => fillKeep(keep);
    keep.onmousedown = () => fillKeep(keep);
    keep.onchange = () => {
      const v = keep.value; keep.value = '';
      if (v === 'all') void keepCards(deck.map(e => e.code), ' from your colony');
      else { const e = byId(Number(v)); if (e) void keepCards([e.code], ' from your colony'); }
    };
    fillKeep(keep);
    const all = document.createElement('button');
    all.type = 'button'; all.id = 'mine-download-all'; all.textContent = 'Download all (backup)';
    all.onclick = () => void downloadAllMine();
    tools.append(fromFile, keep, all, mineFile);
    const row = document.createElement('ol'); row.className = 'lib-row'; row.id = 'mine-row';
    const empty = document.createElement('p'); empty.className = 'note'; empty.id = 'mine-empty';
    empty.textContent = 'No cards here yet. Add card pictures from your computer, or keep cards from your colony.';
    section.append(h, what, warn, tools, empty, row);
    return section;
  }
  function fillKeep(keep: HTMLSelectElement): void {
    keep.replaceChildren(new Option('Keep a card from your colony…', ''), new Option('Every card in your colony', 'all'),
      ...deck.map(e => new Option(nameOf(e.code), String(e.id))));
  }
  /** Draws My cards' cards, and says how many aren't backed up */
  function drawMine(): void {
    const row = document.getElementById('mine-row');
    if (!row) return;
    row.replaceChildren(...mine.map(c => {
      const dl = document.createElement('button');
      dl.type = 'button'; dl.className = 'mine-download'; dl.textContent = 'Download';
      dl.setAttribute('aria-label', `Download ${nameOf(c.code)} as a card picture`);
      dl.onclick = () => void downloadMine(c);
      const del = document.createElement('button');
      del.type = 'button'; del.className = 'mine-delete'; del.textContent = 'Delete';
      del.setAttribute('aria-label', `Delete ${nameOf(c.code)} from My cards`);
      del.onclick = async () => {
        if (!c.backedUp && !confirm(`Delete ${nameOf(c.code)} from My cards? It hasn't been downloaded, so this is the only copy in this browser.`)) return;
        await deleteCard(c.id); await loadMine(); mineMessage(`Deleted ${nameOf(c.code)} from My cards.`);
      };
      const li = libCard(shelfCard(c.code, `mine-${c.id}`), 'My cards', [dl, del]);
      li.classList.add('mine');
      if (!c.backedUp) {
        const tag = document.createElement('p'); tag.className = 'lib-unsaved'; tag.textContent = 'Not backed up: download it';
        li.insertBefore(tag, li.querySelector('.lib-buttons'));
      }
      return li;
    }));
    document.getElementById('mine-empty')!.hidden = mine.length > 0;
    (document.getElementById('mine-download-all') as HTMLButtonElement).disabled = !mine.length;
    const unsaved = mine.filter(c => !c.backedUp).length;
    const warn = document.getElementById('mine-warning')!;
    warn.textContent = 'These cards are kept in this browser only. Clearing the site\'s data, a private window, or (in Safari) weeks without a visit can erase them, so keep a downloaded copy of every card on your computer.' +
      (unsaved ? ` ${unsaved === 1 ? '1 card isn\'t' : `${unsaved} cards aren't`} backed up yet.` : mine.length ? ' Every card here is backed up.' : '');
    warn.classList.toggle('urgent', unsaved > 0);
    markLibrary();
  }
  function filterLibrary(): void {
    const words = ($<HTMLInputElement>('lib-search').value ?? '').toLowerCase().split(/\s+/).filter(Boolean);
    for (const b of document.querySelectorAll<HTMLButtonElement>('#lib-picks .chip')) b.setAttribute('aria-pressed', String(b.dataset.kind === shelfPicked));
    for (const b of document.querySelectorAll<HTMLButtonElement>('#lib-where .chip')) b.setAttribute('aria-pressed', String(b.dataset.where === wherePicked));
    let shown = 0;
    for (const sh of document.querySelectorAll<HTMLElement>('.lib-shelf')) {
      let here = 0;
      for (const li of sh.querySelectorAll<HTMLElement>('.lib-card')) {
        const inColony = li.classList.contains('in-colony');
        const ok = words.every(w => li.dataset.text!.includes(w)) && (!situation || helpsWith(li.dataset.helps, situation))
          && (wherePicked === '' || (wherePicked === 'in') === inColony);
        li.hidden = !ok; if (ok) here++;
      }
      const open = sh.dataset.kind === 'mine' && !words.length && !situation && !wherePicked;
      sh.hidden = (here === 0 && !open) || (!!shelfPicked && sh.dataset.kind !== shelfPicked);
      if (!sh.hidden) shown += here;
    }
    // Narrowed to a stall's situation: say so, with a way back to every company
    $('lib-helping').hidden = !situation;
    if (situation) $('lib-helping-text').textContent = `Companies that help when ${situationText(situation)}.`;
    if (!shown) libNote(situation ? 'No company in the library helps with this yet.' : wherePicked === 'in' && !words.length ? 'None of the library\'s companies is in your colony.' : 'No company in the library matches.');
    else if (/^No company in the library|^None of the library/.test($('lib-note').textContent ?? '')) libNote('');
  }
  /** Marks the library's cards already in the colony, and says what Add does now */
  function markLibrary(): void {
    if (!shelvesDrawn) return;
    const inColony = new Set(deck.map(e => nameOf(e.code)));
    const playing = !!live?.open();
    for (const li of document.querySelectorAll<HTMLElement>('.lib-card')) {
      const n = li.dataset.name!, b = li.querySelector<HTMLButtonElement>('.lib-add')!, r = li.querySelector<HTMLButtonElement>('.lib-remove')!;
      const has = inColony.has(n);
      li.classList.toggle('in-colony', has);
      b.disabled = has;
      b.textContent = has ? 'In your colony' : playing ? 'Add to the game' : 'Add to colony';
      b.setAttribute('aria-label', has ? `${n} is in your colony` : playing ? `Add ${n} to your colony and launch it into the game now` : `Add ${n} to your colony`);
      // Remove: not the colony's last company, nor one open in the workshop
      const e = deck.find(x => nameOf(x.code) === n);
      r.hidden = !has;
      r.disabled = !e || deck.length === 1 || editingId === e.id;
      r.title = deck.length === 1 ? 'The colony needs at least one company' : '';
    }
    // The in-or-out filter follows the colony as it changes
    filterLibrary();
  }

  /** The card whose Tweak view is open */
  let tweaking: number | null = null;
  /** A card's Tweak view: its Settings as number fields, saved back into its code */
  function tweakBox(e: DeckEntry): HTMLElement {
    const settings = readSettings(e.code) ?? [];
    const box = document.createElement('form');
    box.className = 'deck-tweak';
    box.setAttribute('aria-label', `${nameOf(e.code)}'s settings`);
    const intro = document.createElement('p');
    intro.className = 'note';
    intro.textContent = 'The numbers that make this company what it is. Change them and press Save.';
    box.append(intro);
    const inputs = settings.map(s => {
      const row = document.createElement('label');
      row.className = 'tweak-row';
      const name = document.createElement('code'); name.textContent = s.name;
      const input = document.createElement('input');
      input.type = 'number'; input.step = 'any'; input.required = true; input.value = String(s.value); input.name = s.name;
      const about = document.createElement('span'); about.className = 'tweak-about';
      about.textContent = (s.about ? s.about.charAt(0).toUpperCase() + s.about.slice(1) + '.' : '') + (s.fallback !== undefined ? ` The program it's built on uses ${s.fallback}.` : '');
      row.append(name, input, about);
      box.append(row);
      return input;
    });
    const buttons = document.createElement('div'); buttons.className = 'deck-tools';
    const save = document.createElement('button'); save.type = 'submit'; save.className = 'primary'; save.textContent = 'Save';
    const reset = document.createElement('button'); reset.type = 'button'; reset.textContent = 'Use the program\'s numbers';
    reset.title = 'Fill in the numbers the program it\'s built on uses';
    reset.disabled = settings.every(s => s.fallback === undefined);
    reset.onclick = () => settings.forEach((s, i) => { if (s.fallback !== undefined) inputs[i].value = String(s.fallback); });
    const cancel = document.createElement('button'); cancel.type = 'button'; cancel.textContent = 'Cancel';
    cancel.onclick = () => { tweaking = null; showDeck(); };
    buttons.append(save, reset, cancel);
    box.append(buttons);
    box.onsubmit = ev => {
      ev.preventDefault();
      const values: Record<string, number> = {};
      for (const input of inputs) {
        const v = Number(input.value);
        if (input.value.trim() === '' || !Number.isFinite(v)) { tell(`${input.name} needs a number.`, 'error'); input.focus(); return; }
        values[input.name] = v;
      }
      const code = writeSettings(e.code, values);
      tweaking = null;
      if (code === e.code) { tell(`${nameOf(e.code)}'s settings are as they were.`); return; }
      e.code = code;
      const changed = settings.filter(s => values[s.name] !== s.value).map(s => `${s.name} ${s.value} → ${values[s.name]}`).join(', ');
      if (live?.open()) { live.update(e.id, code, nameOf(code)); tell(`Saved ${nameOf(code)}'s settings (${changed}): its drones in the game use them as they next act.`); }
      else tell(`Saved ${nameOf(code)}'s settings (${changed}).`);
    };
    return box;
  }

  /** Adds a card to the deck, unless the deck is full or already has a company of that name; says why not (or '') */
  function addCard(code: string, message: string): string {
    if (deck.length >= MAX_DECK) return `A deck holds at most ${MAX_DECK} cards.`;
    const n = nameOf(code);
    if (deck.some(e => nameOf(e.code) === n)) {
      const why = `The deck already has ${n}. Every card in a deck is a different company: to play another like it, edit a copy and give it a name of its own.`;
      tell(why, 'error');
      return why;
    }
    deck.push(entry(code));
    tell(message);
    return '';
  }
  addSelect.onchange = () => {
    const v = addSelect.value;
    addSelect.value = '';
    if (v && !addCard(samples[v], `Added the sample ${nameOf(samples[v])} to the deck.`)) openAdd(false);
  };
  /** Imports every chosen card image or .js file into the deck, in order, and says what came of each */
  deckFile.onchange = async () => {
    const files = [...(deckFile.files ?? [])];
    deckFile.value = '';
    if (!files.length) return;
    const added: string[] = [], refused: string[] = [];
    for (const file of files) {
      const code = await readCode(file);
      if (code === null) { refused.push(`${file.name} (${(notice?.text ?? 'it isn\'t a card').replace(/^[^:]*: /, '')})`); continue; }
      const why = addCard(code, '');
      if (why) refused.push(`${file.name} (${why})`); else added.push(nameOf(code));
    }
    const parts: string[] = [];
    if (added.length) parts.push(`Added ${added.join(', ')} to the deck. Read a card's code before you run it.`);
    if (refused.length) parts.push(`Couldn't add ${refused.join('; ')}`);
    tell(parts.join(' '), refused.length ? 'error' : 'ok');
    if (added.length) openAdd(false);
  };
  /**
   * Replace: another card takes this one's place in the deck. While a game
   * plays, the company playing it takes the new card's name and code, and
   * carries on with the drones, credits and goods it had.
   */
  const replaceFile = $<HTMLInputElement>('replace-file');
  let replacing: number | null = null;
  /** The card whose Replace choices are open */
  let choosing: number | null = null;
  replaceFile.onchange = async () => {
    const file = replaceFile.files?.[0], id = replacing;
    replaceFile.value = ''; replacing = null;
    const e = id === null ? undefined : byId(id);
    if (!file || !e) return;
    const code = await readCode(file);
    if (code === null) { tell(`${file.name} couldn't replace ${nameOf(e.code)}: ${(notice?.text ?? 'it isn\'t a card').replace(/^[^:]*: /, '')}`, 'error'); return; }
    replaceWith(e.id, code, file.name);
  };
  /** Puts a card (its code, from `from`) in place of the deck's card `id`, and in play hands that card's company to it */
  function replaceWith(id: number, code: string, from: string): void {
    const e = byId(id);
    if (!e) return;
    const old = nameOf(e.code), n = nameOf(code);
    if (deck.some(x => x !== e && nameOf(x.code) === n)) { tell(`${from} couldn't replace ${old}: the deck already has another card named ${n}.`, 'error'); return; }
    if (code === e.code) { tell(`${from} is the same card as ${old}: nothing to replace.`); return; }
    choosing = null;
    e.code = code;
    if (live?.open()) {
      live.update(e.id, code, n);
      tell(n === old ? `Replaced ${old} with a new version of it: in the game, its drones start the new code as they next act.`
        : `Replaced ${old} with ${n}: in the game, ${n} takes over ${old}'s drones, credits and goods, and its drones start the new code as they next act.`);
    } else tell(`Replaced ${old} with ${n} in the deck.`);
  }

  /** Replaces the deck with a sample deck */
  function openSampleDeck(name: string): void {
    const d = sampleDecks.find(x => x.name === name);
    if (!d || !leaveWorkshop()) return;
    deck = asDeck(d.cards.map(c => c.code));
    deckName.value = d.name; deckName.dispatchEvent(new Event('input'));
    tell(`Opened the sample deck ${d.name}: ${d.description}`);
  }
  const sampleDeck = $<HTMLSelectElement>('sample-deck');
  for (const d of sampleDecks) sampleDeck.add(new Option(d.name, d.name));
  sampleDeck.onchange = () => { const v = sampleDeck.value; sampleDeck.value = ''; if (v) openSampleDeck(v); };
  $('save-deck').onclick = () => {
    Stats.track('deck_save', { cards: deck.length });
    const text = writeDeck(nameOfDeck(), deck.map(e => ({ name: nameOf(e.code), code: e.code })));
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
    if (!leaveWorkshop()) return;
    deck = read.cards.map(c => entry(c.code));
    if (read.name) { deckName.value = read.name; deckName.dispatchEvent(new Event('input')); }
    tell(`Opened ${file.name}. Read its cards' code before you run it.`);
  };

  // ---- The workshop: one deck card open at a time -------------------------------

  /** The card open in the workshop: its number in the deck (null: a new card), and its code when opened */
  let editingId: number | null | undefined;   // undefined: nothing open
  let opened = '';

  /** Call after the code changes, from typing or loading */
  function changed(): void {
    try { localStorage.setItem(STORE, textarea.value); } catch { /* not kept */ }
    current = problems(textarea.value);
    $('fleet-name').textContent = nameOf(textarea.value);
    showChecks();
    clearTimeout(drawTimer);
    drawTimer = window.setTimeout(drawCard, 300);
  }

  function load(code: string, message: string): void {
    textarea.value = code;
    Editor.refresh(textarea);
    notice = { text: message, kind: 'ok' };
    changed();
  }

  /** Opens a deck card in the workshop (null: a new card) */
  function edit(id: number | null): void {
    if (editingId !== undefined && editingId !== id && !leaveWorkshop()) return;
    if (editingId === id && id !== null) { go('workshop'); return; }
    const code = id === null ? NEW_CARD : byId(id)?.code;
    if (code === undefined) return;
    editingId = id; opened = code;
    try { localStorage.setItem(EDITING, JSON.stringify(id === null ? 'new' : deck.findIndex(e => e.id === id))); } catch { /* not kept */ }
    load(code, id === null
      ? 'A new card. Give the company a name, say what it does, write its program, and press Save to add it to the deck.'
      : `Editing ${nameOf(code)}. Press Save to keep your changes in the deck, or Cancel to leave the card as it was.`);
    showDeck();
    go('workshop');
  }

  /** Closes the workshop, losing its changes; asks first if there are any. Whether it closed (or nothing was open) */
  function leaveWorkshop(): boolean {
    if (editingId === undefined) return true;
    if (textarea.value !== opened && !confirm(`Discard your changes to ${nameOf(textarea.value)}?`)) return false;
    close();
    return true;
  }
  function close(): void {
    editingId = undefined; opened = '';
    try { localStorage.removeItem(EDITING); localStorage.removeItem(STORE); } catch { /* not kept */ }
    notice = null;
    showDeck();
  }

  $('cancel-edit').onclick = () => {
    const name = nameOf(opened || textarea.value);
    if (!leaveWorkshop()) return;
    tell(`Left ${name} as it was.`);
    go('deck');
  };
  $('save-edit').onclick = () => {
    if (editingId === undefined) return;
    Stats.track('card_save', { new: editingId === null });
    const code = textarea.value, n = nameOf(code);
    const clash = deck.find(e => e.id !== editingId && nameOf(e.code) === n);
    if (clash) { fail(`The deck already has a card named ${n}. Every card in a deck is a different company: give this one a name of its own in its "// @name" line.`); return; }
    let message: string;
    if (editingId === null) {
      if (deck.length >= MAX_DECK) { fail(`The deck already holds ${MAX_DECK} cards: remove one on the Colony page first.`); return; }
      deck.push(entry(code));
      message = `Added ${n} to the deck.`;
    } else {
      const e = byId(editingId);
      if (!e) { fail('That card is no longer in the deck.'); return; }
      const was = e.code;
      e.code = code;
      message = was === code ? `${n} is unchanged.` : `Saved ${n}.`;
      // While a game plays, the companies playing this card take the new code
      if (was !== code && live?.open()) { live.update(e.id, code, n); message += ' Its companies in the game start the new code as their drones next act.'; }
    }
    const bad = problems(code).errors[0];
    if (bad) message += ` It can't run yet: ${bad}`;
    close();
    tell(message, bad ? 'error' : undefined);
    go('deck');
  };

  function fail(message: string): void {
    notice = { text: message, kind: 'error' };
    showChecks();
  }

  /** Reads a company's program from a card image or a .js file, or says why it can't (null) */
  async function readCode(file: File): Promise<string | null> {
    if (file.type.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp)$/i.test(file.name)) {
      notice = { text: `Reading ${file.name}…`, kind: 'ok' }; showChecks();
      let image: ImageBitmap;
      try { image = await createImageBitmap(file); } catch { fail(`${file.name} couldn't be opened as an image.`); return null; }
      const result = await Cards.read(image);
      if (!result.ok) { fail(`${file.name}: ${result.reason}`); return null; }
      lastRepaired = result.fixed ? ` ${result.fixed} damaged bytes were repaired.` : '';
      return withoutLevel(result.code);
    }
    const text = await file.text();
    if (!/\basync\s+function\b|=\s*async\b/.test(text)) { fail(`${file.name} doesn't look like a company's program: it should have an async function company(me).`); return null; }
    lastRepaired = '';
    return withoutLevel(text);
  }
  let lastRepaired = '';

  async function loadFile(file: File): Promise<void> {
    const code = await readCode(file);
    if (code === null) return;
    const card = file.type.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp)$/i.test(file.name);
    load(code, card ? `Loaded the card ${file.name} in place of this one.${lastRepaired} Read the code before you save it.` : `Loaded ${file.name} in place of this card.`);
  }

  function download(blob: Blob, name: string): void {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }
  const fileName = () => nameOf(textarea.value).replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').toLowerCase() || 'company';

  textarea.addEventListener('input', () => { notice = null; changed(); });
  sample.onchange = () => {
    if (!sample.value) return;
    load(samples[sample.value], `Loaded the sample ${nameOf(samples[sample.value])} in place of this card. Press Save to keep it.`);
    sample.value = '';
  };
  const input = $<HTMLInputElement>('file');
  $('open').onclick = () => input.click();
  input.onchange = () => { if (input.files?.[0]) void loadFile(input.files[0]); input.value = ''; };
  $('save-js').onclick = () => download(new Blob([textarea.value], { type: 'text/javascript' }), `${fileName()}.js`);
  $('save-card').onclick = async () => {
    Stats.track('card_download');
    const c = document.createElement('canvas');
    try { await Cards.draw(c, textarea.value); } catch (e) { fail(e instanceof Error ? e.message : String(e)); return; }
    c.toBlob(blob => {
      if (!blob) return;
      download(blob, `${fileName()}.png`);
      notice = { text: 'Card downloaded. Share the PNG file itself: sites that shrink or heavily re-compress images can damage the code strip.', kind: 'ok' };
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
    if (!file || currentPage() !== 'workshop' || editingId === undefined) return;
    e.preventDefault();
    void loadFile(file);
  });

  // A card that was open when the page was last left opens again, with its changes
  try {
    const was = JSON.parse(localStorage.getItem(EDITING) ?? 'null') as number | 'new' | null;
    const draft = localStorage.getItem(STORE);
    if (was !== null && draft !== null && (was === 'new' || deck[was])) {
      editingId = was === 'new' ? null : deck[was].id;
      opened = was === 'new' ? NEW_CARD : deck[was].code;
      load(draft, `Editing ${nameOf(draft)}, with the changes you hadn't saved. Press Save to keep them in the deck, or Cancel.`);
    }
  } catch { /* nothing open */ }
  showDeck();

  return {
    deck: () => deck.map(e => ({ name: nameOf(e.code), code: e.code, start: startOf(e.code), day: 0, card: e.id })),
    deckErrors: () => deck.flatMap((e, i) => { const why = deckProblem(i); return why ? [`${nameOf(e.code)}: ${why}`] : []; }),
    showDeck,
    showLibrary: helping => {
      drawLibrary();
      if (helping) { situation = helping; shelfPicked = ''; $<HTMLInputElement>('lib-search').value = ''; filterLibrary(); }
      markLibrary();
    },
    deckName: () => nameOfDeck(),
    openSampleDeck,
    openSampleCard: name => {
      if (!samples[name] || !leaveWorkshop()) return;
      deck = [entry(samples[name])];
      deckName.value = nameOf(samples[name]); deckName.dispatchEvent(new Event('input'));
      tell(`Opened ${nameOf(samples[name])} as a deck of its own. Press Run to play it, or Edit to change it.`);
    },
    addSample: name => (samples[name] ? addCard(samples[name], `Added the sample ${nameOf(samples[name])} to the deck.`) : ''),
    editing: () => editingId !== undefined,
    cardCode: id => byId(id)?.code,
    setCard: (id, code) => {
      const e = byId(id);
      if (!e) return;
      e.code = code;
      showDeck();
    },
  };
}
