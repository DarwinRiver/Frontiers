// The workshop (#9): write or load a fleet's program, see its card, and save
// it as a card or a .js file. Cards are read and drawn as Advolition's are
// (src/cards/cards.ts); the code is kept in this browser as it's typed.
import * as Cards from '../cards/cards.ts';
import * as Editor from './editor.ts';
import { FLEET_COLOURS } from './charts.ts';
import { FIRST_LANDING } from '../engine/scenario.ts';

const STORE = 'frontiers:code', RIVALS = 'frontiers:rivals';
/** Rivals a game can have besides the player's own fleet */
export const MAX_RIVALS = 3;

/** Another fleet in the game: its name and program */
export interface Rival { name: string; code: string }
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

export interface Workshop {
  /** The fleet's program as it stands */
  code(): string;
  /** Its name, from the card's @name field */
  name(): string;
  /** Problems that stop it running (none: []) */
  errors(): string[];
  /** The rival fleets chosen for the game */
  rivals(): Rival[];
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
  // Every starting drone runs the function its identity names
  const has = (name: string) => new RegExp(`\\basync\\s+function\\s+${name}\\s*\\(|\\b(?:const|let|var)\\s+${name}\\s*=\\s*async\\b`).test(code);
  const missing = [...new Set(FIRST_LANDING.fleet.map(d => d.identity.split(':')[0]))].filter(n => !has(n));
  if (missing.length) errors.push(`Each starting drone runs the function named by its identity. Add ${missing.map(n => `async function ${n}(me)`).join(', ')}.`);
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
    textarea.value = code;
    Editor.refresh(textarea);
    notice = { text: message, kind: 'ok' };
    changed();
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

  // ---- Rival fleets ---------------------------------------------------------

  let rivals: Rival[] = [];
  try { rivals = (JSON.parse(localStorage.getItem(RIVALS) ?? '[]') as Rival[]).filter(r => typeof r?.code === 'string').slice(0, MAX_RIVALS); } catch { rivals = []; }
  const rivalSelect = $<HTMLSelectElement>('add-rival');
  for (const [file, code] of Object.entries(samples)) rivalSelect.add(new Option(Cards.describe(code).name, file));
  rivalSelect.add(new Option('From a card or .js file…', '__file'));
  const rivalFile = $<HTMLInputElement>('rival-file');

  function showRivals(): void {
    try { localStorage.setItem(RIVALS, JSON.stringify(rivals)); } catch { /* not kept */ }
    $('rivals').replaceChildren(...rivals.map((r, i) => {
      const li = document.createElement('li');
      const sw = document.createElement('span');
      sw.className = 'swatch'; sw.style.background = FLEET_COLOURS[i + 1];
      const name = document.createElement('span');
      name.className = 'name'; name.textContent = `Fleet ${i + 2}: ${r.name}`;
      const bad = problems(r.code).errors[0];
      if (bad) { name.textContent += ` (can't run: ${bad})`; li.className = 'error'; }
      const remove = document.createElement('button');
      remove.type = 'button'; remove.textContent = 'Remove'; remove.setAttribute('aria-label', `Remove ${r.name}`);
      remove.onclick = () => { rivals.splice(i, 1); showRivals(); };
      li.append(sw, name, remove);
      return li;
    }));
    rivalSelect.disabled = rivals.length >= MAX_RIVALS;
    rivalSelect.options[0].text = rivals.length >= MAX_RIVALS ? `at most ${MAX_RIVALS} rivals` : 'a rival fleet…';
  }
  function addRival(code: string, message: string): void {
    if (rivals.length >= MAX_RIVALS) return;
    rivals.push({ name: Cards.describe(code).name, code });
    notice = { text: message, kind: 'ok' };
    showChecks();
    showRivals();
  }
  rivalSelect.onchange = () => {
    const v = rivalSelect.value;
    rivalSelect.value = '';
    if (v === '__file') rivalFile.click();
    else if (v) addRival(samples[v], `Added the sample fleet ${Cards.describe(samples[v]).name} as a rival.`);
  };
  rivalFile.onchange = async () => {
    const file = rivalFile.files?.[0];
    rivalFile.value = '';
    if (!file) return;
    const code = await readCode(file);
    if (code !== null) addRival(code, `Added ${file.name} as a rival. Read its code before you run it.`);
  };
  showRivals();

  return {
    code: () => textarea.value,
    name: () => Cards.describe(textarea.value).name,
    errors: () => current.errors,
    rivals: () => rivals.map(r => ({ ...r })),
    replace: (code, message) => load(code, message),
  };
}
