// Cards once carried a level: a `// @level` line the game wrote into a card's code after a
// game, shown as a badge on the card. Levels are gone. Older cards may still hold the line:
// it is dropped when a card is loaded, and left out of a deck's fingerprint.

const LINE = /^[ \t]*\/\/[ \t]*@level\b.*(?:\r?\n|$)/m;

/** The code without an old @level line */
export function withoutLevel(code: string): string {
  return code.replace(LINE, '');
}
