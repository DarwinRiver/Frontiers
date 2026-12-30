// The sample cards and decks (#62, #75), for the build and the tests.
//
// Every sample card is one company: a name of its own, a short description of
// how it behaves, and one kind of drone it starts with ("// @start"). Some are
// sample programs as they are (Lessons 1 and 4); the rest are named companies
// made from the programs in samples/companies.json: the program with its own
// name, description and starting kind written into its card fields.
import { readFileSync, readdirSync } from 'node:fs';

const root = new URL('../', import.meta.url).pathname;

/** The sample programs, by the name companies.json and the decks use */
export const PROGRAM_FILES: Record<string, string> = {
  lesson1: 'samples/lesson1-one-drone.js', lesson2: 'samples/lesson2-trading.js', lesson3: 'samples/lesson3-upgrading.js',
  lesson4: 'samples/lesson4-company.js', specialist: 'samples/specialist.js', starter: 'samples/starter.js', trader: 'samples/trader.js',
};
/** Programs that are a card as they stand: they start with one kind */
const AS_THEY_ARE = ['lesson1', 'lesson4'];

export interface NamedCompany { id: string; from: string; start: string; name: string; description: string; colour?: string; traits?: string; helps?: string;
  /** Numbers that make this company different from the program it's built on: a Settings block at the top of its code */
  settings?: Record<string, number> }

/** A program with a card field set: the line replaced where it is, or added after the name */
function setField(code: string, field: string, value: string): string {
  const line = new RegExp(`^// @${field}\\b.*$`, 'm');
  if (line.test(code)) return code.replace(line, `// @${field} ${value}`);
  return code.replace(/^\/\/ @name\b.*$/m, m => `${m}\n// @${field} ${value}`);
}

/**
 * A program with a Settings block (#127): the numbers worth changing, together where a reader
 * finds them first, just after the card's header. Each setting's own line in the program reads
 * it from there, so the program is otherwise the one the company is built on.
 */
export function withSettings(code: string, settings: Record<string, number>): string {
  let out = code;
  for (const name of Object.keys(settings)) {
    const decl = new RegExp(`^(const\\b[^\\n]*?\\b${name}) = `, 'm');
    if (!decl.test(out)) throw new Error(`no top-level "const ${name} = ..." to take a setting`);
    out = out.replace(decl, `$1 = SETTINGS.${name} ?? `);
  }
  const lines = out.split('\n');
  const first = lines.findIndex(l => l.trim() && !l.trim().startsWith('//'));
  const block = ['// ---- Settings ----------------------------------------------------------------',
    '// The numbers that make this company what it is. Change them to try another way of doing its job.',
    `const SETTINGS = { ${Object.entries(settings).map(([k, v]) => `${k}: ${v}`).join(', ')} };`, ''];
  lines.splice(first, 0, ...block);
  return lines.join('\n');
}

/** A sample program as a named company's card */
export function asCompany(code: string, c: NamedCompany): string {
  let out = c.settings ? withSettings(code, c.settings) : code;
  for (const [field, value] of [['name', c.name], ['description', c.description], ['start', c.start], ['colour', c.colour], ['traits', c.traits], ['helps', c.helps]] as const)
    if (value !== undefined) out = setField(out, field, value);
  return out;
}

export interface SampleDeck { name: string; description: string; lesson?: number; cards: { id: string; code: string; start: string; day: number }[] }

const startOf = (code: string) => code.match(/^\/\/ @start (\S+)\s*$/m)?.[1];

/** The sample cards, by id (lessons first), and the sample decks */
export function loadSamples(): { programs: Record<string, string>; decks: SampleDeck[] } {
  const source = Object.fromEntries(Object.entries(PROGRAM_FILES).map(([id, f]) => [id, readFileSync(root + f, 'utf8')]));
  const named = (JSON.parse(readFileSync(root + 'samples/companies.json', 'utf8')) as { companies: NamedCompany[] }).companies;
  const programs: Record<string, string> = {};
  const add = (id: string, code: string) => {
    if (programs[id]) throw new Error(`two sample cards are called ${id}`);
    programs[id] = code;
  };
  // Lessons first, in order, then the companies as companies.json lists them
  add('lesson1', source.lesson1);
  for (const c of named.filter(c => c.from.startsWith('lesson') && c.from < 'lesson4')) add(c.id, asCompany(source[c.from], c));
  add('lesson4', source.lesson4);
  for (const c of named.filter(c => !(c.from.startsWith('lesson') && c.from < 'lesson4'))) {
    if (!source[c.from]) throw new Error(`samples/companies.json: ${c.id} is made from "${c.from}", which isn't a sample program`);
    add(c.id, asCompany(source[c.from], c));
  }
  for (const id of AS_THEY_ARE) if (!startOf(source[id])) throw new Error(`${PROGRAM_FILES[id]} should start with one kind of drone`);
  add('bootstrap', readFileSync(root + 'test/programs/bootstrap.js', 'utf8'));

  const decks = readdirSync(root + 'samples/decks').filter(f => f.endsWith('.json')).sort().map(f => {
    const d = JSON.parse(readFileSync(root + 'samples/decks/' + f, 'utf8')) as { name: string; description: string; lesson?: number; cards: string[] };
    return { name: d.name, description: d.description, ...(d.lesson ? { lesson: d.lesson } : {}), cards: d.cards.map(id => {
      if (!programs[id]) throw new Error(`samples/decks/${f}: no sample card "${id}"`);
      return { id, code: programs[id], start: startOf(programs[id]) ?? 'miner', day: 0 };
    }) };
  }).sort((a, b) => (a.lesson ?? 99) - (b.lesson ?? 99) || a.cards.length - b.cards.length);   // lessons, then the smallest deck first
  return { programs, decks };
}
