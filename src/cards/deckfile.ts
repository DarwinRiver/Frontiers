// A deck file (#62): a named deck of company cards, with each card's code.
// Every card is one company, which starts with the kind of drone its
// "// @start" line names, and all of them arrive together at the start.
// Cards are shared as images; a deck is shared as this one file, so it
// carries its cards' code.
import { MAX_FLEETS } from '../engine/sim.ts';
import { RUN_FORMAT } from '../run/runfile.ts';

export const DECK_FORMAT = 'frontiers-deck';

export interface DeckCard { name: string; code: string }
export interface DeckFile {
  format: typeof DECK_FORMAT;
  version: 1;
  name: string;
  /** When it was saved (ISO time) */
  saved: string;
  cards: DeckCard[];
}

export function writeDeck(name: string, cards: DeckCard[], saved = new Date().toISOString()): string {
  const file: DeckFile = { format: DECK_FORMAT, version: 1, name, saved, cards };
  return JSON.stringify(file, null, 1);
}

/**
 * Reads a deck file, or says what's wrong with it. A saved run (#25) reads as
 * the deck it was played with. Older files' starting kinds and arrival days
 * are left out: a card says what it starts with, and every company arrives
 * at the start.
 */
export function readDeck(text: string): { name: string; cards: DeckCard[] } | { why: string } {
  let data: any;
  try { data = JSON.parse(text); } catch { return { why: 'it isn\'t a deck (not JSON)' }; }
  if (!data || typeof data !== 'object') return { why: 'it isn\'t a deck' };
  let name: string, cards: unknown[];
  if (data.format === DECK_FORMAT) {
    if (data.version !== 1) return { why: `it was saved by a newer version of the game (format ${String(data.version)})` };
    name = typeof data.name === 'string' ? data.name : '';
    cards = Array.isArray(data.cards) ? data.cards : [];
  } else if (data.format === RUN_FORMAT) {
    name = `Deck of a saved run (seed ${String(data.seed)})`;
    cards = (Array.isArray(data.fleets) ? data.fleets : []).map((f: any) => f && ({ name: f.name, code: f.source }));
  } else return { why: 'it isn\'t a Frontiers deck or saved run' };
  if (!cards.length || cards.length > MAX_FLEETS) return { why: `it has ${cards.length} cards; a deck has 1 to ${MAX_FLEETS}` };
  const out: DeckCard[] = [];
  for (const [i, c] of (cards as any[]).entries()) {
    if (!c || typeof c.code !== 'string' || !c.code.trim()) return { why: `card ${i + 1} has no code` };
    out.push({ name: typeof c.name === 'string' ? c.name : `Card ${i + 1}`, code: c.code });
  }
  return { name, cards: out };
}

/** A file name for a deck: <name>.deck.json */
export const deckFileName = (name: string): string =>
  `${name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 40) || 'deck'}.deck.json`;
