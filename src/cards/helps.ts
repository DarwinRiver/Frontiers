// What a company helps with (#127): a card's "// @helps" field, a comma-separated list of
// situations it fixes, which "Why it stalled" links to the library's matching companies.
//
//   wanted <goods>   it supplies these when buyers want them and nobody offers any
//   unsold <goods>   it buys these when they pile up unsold
//   no assembler     it builds assemblers, the only drones that make modules and new drones
//   stranded         it carries goods from where they sit unsold to where they are wanted
//   no surveys       it surveys bodies, so miners dig at full rate
//
// <goods> are goods (fuel, metal), or a whole kind: ore, refined, parts, equipment.
import { GOODS, type Good } from '../engine/data.ts';

export type Need = 'wanted' | 'unsold' | 'no assembler' | 'stranded' | 'no surveys';
/** A situation in a stalled colony: a need, and for wanted or unsold, the good */
export interface Situation { need: Need; good?: string }
interface Clause { need: Need; goods: Set<string> }

const KINDS: Record<string, string> = { ore: 'ore', ores: 'ore', refined: 'refined', part: 'part', parts: 'part', equipment: 'equipment', modules: 'equipment' };
const KIND_NAMES: Record<string, string> = { ore: 'ore', refined: 'refined goods', part: 'parts', equipment: 'equipment' };
const goodsOf = (word: string): string[] => KINDS[word] ? (Object.keys(GOODS) as Good[]).filter(g => GOODS[g].kind === KINDS[word]) : word in GOODS ? [word] : [];

/** The situations a card's @helps field names (unknown words are left out) */
export function parseHelps(field: string | undefined): Clause[] {
  const out: Clause[] = [];
  for (const part of (field ?? '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean)) {
    const m = part.match(/^(wanted|unsold)\s+(.+)$/);
    if (m) {
      // A good's name can have a space in it (mining bot, hull kit): match the longest names first
      const goods = new Set<string>();
      let rest = ` ${m[2]} `;
      for (const name of [...Object.keys(GOODS), ...Object.keys(KINDS)].sort((a, b) => b.length - a.length))
        if (rest.includes(` ${name} `)) { for (const g of goodsOf(name)) goods.add(g); rest = rest.replace(` ${name} `, ' '); }
      if (goods.size) out.push({ need: m[1] as Need, goods });
    } else if (['no assembler', 'stranded', 'no surveys'].includes(part)) out.push({ need: part as Need, goods: new Set() });
  }
  return out;
}

/** Whether a card's @helps field covers a situation */
export const helpsWith = (field: string | undefined, s: Situation): boolean =>
  parseHelps(field).some(c => c.need === s.need && (s.good === undefined || c.goods.has(s.good)));

/** The words of a goods list (kinds named as kinds, other goods by name), and whether they take a plural verb */
function goodsPhrase(goods: Set<string>): { text: string; many: boolean } {
  const text = goodsWords(goods);
  return { text, many: / or /.test(text) || /s$/.test(text) };
}
function goodsWords(goods: Set<string>): string {
  const words: string[] = [], left = new Set(goods);
  for (const kind of Object.keys(KIND_NAMES)) {
    const all = goodsOf(kind);
    if (all.every(g => left.has(g))) { words.push(KIND_NAMES[kind]); for (const g of all) left.delete(g); }
  }
  words.push(...left);
  return words.length > 1 ? `${words.slice(0, -1).join(', ')} or ${words[words.length - 1]}` : words[0] ?? '';
}

/** A situation in words: "fuel is wanted and nobody offers any" */
export function situationText(s: Situation): string {
  const goods = s.good ? new Set([s.good]) : new Set<string>();
  return s.need === 'wanted' ? `${goodsWords(goods) || 'a good'} is wanted and nobody offers any`
    : s.need === 'unsold' ? `${goodsWords(goods) || 'a good'} piles up unsold`
    : s.need === 'no assembler' ? 'no assembler is left to build modules and drones'
    : s.need === 'stranded' ? 'goods sit unsold in one place while buyers want them in another'
    : 'miners dig blind, without surveys';
}

/** A card's @helps field in words, for the library: "Helps when ore is wanted and nobody offers any; ..." */
export function helpsText(field: string | undefined): string {
  const parts = parseHelps(field).map(c => {
    const g = goodsPhrase(c.goods);
    return c.need === 'wanted' ? `${g.text} ${g.many ? 'are' : 'is'} wanted and nobody offers any`
      : c.need === 'unsold' ? `${g.text} ${g.many ? 'pile' : 'piles'} up unsold`
      : situationText({ need: c.need });
  });
  return parts.length ? `Helps when ${parts.join('; ')}.` : '';
}
