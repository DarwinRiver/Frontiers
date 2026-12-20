// A fleet card's level: how far its colony developed in a game of its own.
//
// The levels are a ladder of the scorecard's milestones, in the order a
// colony usually reaches them. A run's level is the highest rung reached
// within LEVEL_DAYS with every rung below it reached too, in a game with one
// fleet and storms on (the workshop's usual game), so levels compare fairly.
//
// The game writes the level into the code as a card field, with a
// fingerprint of the rest of the code and the star system (the seed) it was reached in:
//
//   // @level 6 #1a2b3c4d (25 working drones by day 31, in Silent Cobalt Reach)
//
// Change the code and the fingerprint no longer matches, so the card shows
// no level until the new code earns one. The system lets anyone replay the run.

/** Only milestones reached in this many game days count toward a level */
export const LEVEL_DAYS = 90;

/** The ladder, lowest first: level n is LEVELS[n - 1] */
export const LEVELS: readonly { milestone: string; name: string }[] = [
  { milestone: 'fuel', name: 'First fuel' },
  { milestone: 'part', name: 'First part' },
  { milestone: 'module', name: 'First module' },
  { milestone: 'drone', name: 'First new drone' },
  { milestone: 'drones-10', name: '10 working drones' },
  { milestone: 'drones-25', name: '25 working drones' },
  { milestone: 'mk2', name: 'Mk II module working' },
  { milestone: 'drones-100', name: '100 working drones' },
  { milestone: 'mk3', name: 'Mk III module working' },
  { milestone: 'drones-500', name: '500 working drones' },
];

/** A run's level, from the game minute each milestone was reached (absent: not reached) */
export function levelOf(reached: ReadonlyMap<string, number>): { level: number; day: number } {
  let level = 0, day = 0;
  for (const rung of LEVELS) {
    const time = reached.get(rung.milestone);
    if (time === undefined || time > LEVEL_DAYS * 1440) break;
    level++;
    day = Math.max(day, Math.floor(time / 1440) + 1);
  }
  return { level, day };
}

const LINE = /^[ \t]*\/\/[ \t]*@level\b.*(?:\r?\n|$)/m;

/** The code without its @level line, which is what a level's fingerprint covers */
export function withoutLevel(code: string): string {
  return code.replace(LINE, '');
}

/** FNV-1a, 32 bits, as 8 hex digits */
export function fingerprint(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(16).padStart(8, '0');
}

export interface CardLevel {
  level: number;
  /** Whether it was earned by this code: false once the code has changed */
  valid: boolean;
  /** What the level stands for, such as '25 working drones' */
  name: string;
  /** The rest of the line: when, and in which star system (the seed) */
  note: string;
}

/** The level written in a card's code, if any */
export function cardLevel(code: string): CardLevel | null {
  const line = code.match(LINE)?.[0];
  const m = line?.match(/@level[ \t]+(\d+)[ \t]+#([0-9a-f]{8})[ \t]*(.*)/);
  if (!m) return null;
  const level = Math.min(Number(m[1]), LEVELS.length);
  if (level < 1) return null;
  return { level, valid: m[2] === fingerprint(withoutLevel(code)), name: LEVELS[level - 1].name, note: m[3].replace(/^\(|\)\s*$/g, '').trim() };
}

/**
 * The code with a level written in, in place of any it had. The line goes
 * after the other card fields at the top, or first if there are none.
 */
export function setLevel(code: string, level: number, day: number, seed: string): string {
  const rest = withoutLevel(code);
  const rung = LEVELS[level - 1];
  const line = `// @level ${level} #${fingerprint(rest)} (${rung.name.charAt(0).toLowerCase() + rung.name.slice(1)} by day ${day}, in ${seed})\n`;
  // After the run of "// @field" lines at the top, if there is one
  const top = rest.match(/^(?:[ \t]*\/\/[^\n]*\n)*/)![0];
  const fields = top.split('\n').filter(l => /^[ \t]*\/\/[ \t]*@\w+/.test(l));
  if (!fields.length) return line + rest;
  const lastField = fields[fields.length - 1];
  const at = rest.indexOf(lastField) + lastField.length + 1;
  return rest.slice(0, at) + line + rest.slice(at);
}
