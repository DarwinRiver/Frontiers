// A deck file (#62): a named deck of company cards, with each card's code, the
// kind of drone it starts with and the day it arrives. Cards are shared as
// images; a deck is shared as this one file, so it carries its cards' code.
import { MAX_FLEETS } from '../engine/sim.ts';
import { RUN_FORMAT } from '../run/runfile.ts';

export const DECK_FORMAT = 'frontiers-deck';

export interface DeckCard { name: string; code: string; start: string; day: number }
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
 * the deck it was played with. `kinds` are the kinds of drone a card may start with.
 */
export function readDeck(text: string, kinds: readonly string[]): { name: string; cards: DeckCard[] } | { why: string } {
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
    cards = (Array.isArray(data.fleets) ? data.fleets : []).map((f: any) => f && ({ name: f.name, code: f.source, start: f.start, day: f.day ?? 0 }));
  } else return { why: 'it isn\'t a Frontiers deck or saved run' };
  if (!cards.length || cards.length > MAX_FLEETS) return { why: `it has ${cards.length} cards; a deck has 1 to ${MAX_FLEETS}` };
  const out: DeckCard[] = [];
  for (const [i, c] of (cards as any[]).entries()) {
    if (!c || typeof c.code !== 'string' || !c.code.trim()) return { why: `card ${i + 1} has no code` };
    if (!kinds.includes(c.start)) return { why: `card ${i + 1} starts with ${c.start === undefined ? 'no drone' : `"${String(c.start)}"`}; it should be one of ${kinds.join(', ')}` };
    if (!Number.isInteger(c.day) || c.day < 0 || c.day > 3650) return { why: `card ${i + 1} arrives on day ${String(c.day)}; it should be a whole number from 0 to 3650` };
    out.push({ name: typeof c.name === 'string' ? c.name : `Card ${i + 1}`, code: c.code, start: c.start, day: c.day });
  }
  return { name, cards: out };
}

/** A file name for a deck: <name>.deck.json */
export const deckFileName = (name: string): string =>
  `${name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 40) || 'deck'}.deck.json`;
