// The workshop (#9): write or load a fleet's program, see its card, and save
// it as a card or a .js file. Cards are read and drawn as Advolition's are
// (src/cards/cards.ts); the code is kept in this browser as it's typed.
import * as Cards from '../cards/cards.ts';
import * as Editor from './editor.ts';

const STORE = 'frontiers:code';
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

export interface Workshop {
  /** The fleet's program as it stands */
  code(): string;
  /** Its name, from the card's @name field */
  name(): string;
  /** Problems that stop it running (none: []) */
  errors(): string[];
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
  if (!/\basync\s+function\s+drone\s*\(|\b(?:const|let|var)\s+drone\s*=\s*async\b/.test(code)) {
    errors.push('The code needs an async function drone(me): every drone runs it.');
  }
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

  async function loadFile(file: File): Promise<void> {
    if (file.type.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp)$/i.test(file.name)) {
      notice = { text: `Reading ${file.name}…`, kind: 'ok' }; showChecks();
      let image: ImageBitmap;
      try { image = await createImageBitmap(file); } catch { fail(`${file.name} couldn't be opened as an image.`); return; }
      const result = await Cards.read(image);
      if (!result.ok) { fail(`${file.name}: ${result.reason}`); return; }
      const repaired = result.fixed ? ` ${result.fixed} damaged bytes were repaired.` : '';
      load(result.code, `Loaded the card ${file.name}.${repaired} Read the code before you run it.`);
    } else {
      const text = await file.text();
      if (!/\bdrone\b/.test(text)) { fail(`${file.name} doesn't look like a fleet program: it should have an async function drone(me).`); return; }
      load(text, `Loaded ${file.name}.`);
    }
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

  return {
    code: () => textarea.value,
    name: () => Cards.describe(textarea.value).name,
    errors: () => current.errors,
  };
}
