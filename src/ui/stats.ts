// Gameplay counts and feedback for Darwin River (index.html loads
// https://darwinriver.github.io/feedback/dr-feedback.js, which sets window.DR).
// When it hasn't loaded (offline, a local build), every call does nothing.
// What is recorded, and how players turn it off: https://darwinriver.github.io/privacy.html
//
// Only small numbers and fixed names are sent: never code, and never the name
// of a player's own card or deck (sample names are fine).

type Value = number | string | boolean | (number | string)[];
export type Props = Record<string, Value>;

interface DarwinRiver {
  track(event: string, props?: Props): void;
  askFeedback(opts: { context: string; question: string }): boolean;
}

function dr(): DarwinRiver | undefined {
  return (globalThis as { DR?: DarwinRiver }).DR;
}

export function track(event: string, props: Props = {}): void {
  try { dr()?.track(event, props); } catch { /* counting must never break the game */ }
}

/** Offers the feedback panel at a natural pause; dr-feedback.js decides whether to show it (rarely) */
export function askFeedback(context: string, question: string): void {
  try { dr()?.askFeedback({ context, question }); } catch { /* as above */ }
}
