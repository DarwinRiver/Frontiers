// A card's Settings block (#127, step 3): the numbers at the top of its code that make the
// company what it is, read for the Tweak view and written back when the player saves.
//
//   const SETTINGS = { MARGIN_SELL: 0.04, STALE: 720 };
//   ...
//   const MARGIN_SELL = SETTINGS.MARGIN_SELL ?? 0.15;   // a seller's margin over its costs

export interface Setting {
  name: string;
  value: number;
  /** What the program uses without the setting (the number after "??"), if it says */
  fallback?: number;
  /** What it does: the comment on its line, or the doc comment above it */
  about: string;
}

const BLOCK = /^const SETTINGS = \{([^}\n]*)\};[ \t]*$/m;

/** The card's settings, in order, or null if its code has no Settings block */
export function readSettings(code: string): Setting[] | null {
  const block = code.match(BLOCK);
  if (!block) return null;
  const out: Setting[] = [];
  for (const part of block[1].split(',')) {
    const m = part.trim().match(/^([A-Za-z_$][\w$]*)\s*:\s*(-?\d*\.?\d+(?:e-?\d+)?)$/);
    if (!m) continue;
    const name = m[1], value = Number(m[2]);
    const lines = code.split('\n');
    const at = lines.findIndex(l => new RegExp(`\\b${name} = SETTINGS\\.${name} \\?\\? `).test(l));
    let fallback: number | undefined, about = '';
    if (at >= 0) {
      const line = lines[at];
      // The fallback: a number, or numbers multiplied (24 * 60)
      const f = line.match(new RegExp(`\\b${name} = SETTINGS\\.${name} \\?\\? ([^,;]+)`));
      if (f && /^\s*\d*\.?\d+(\s*\*\s*\d*\.?\d+)*\s*$/.test(f[1])) fallback = f[1].split('*').reduce((p, x) => p * Number(x), 1);
      const comment = line.match(/;\s*\/\/\s*(.+)$/);
      const doc = lines[at - 1]?.match(/^\s*\/\*\*\s*(.*?)\s*\*\/\s*$/);
      about = (comment?.[1] ?? doc?.[1] ?? '').trim();
    }
    out.push({ name, value, fallback, about });
  }
  return out.length ? out : null;
}

/** The card's code with new values in its Settings block (other names are left as they are) */
export function writeSettings(code: string, values: Record<string, number>): string {
  const now = readSettings(code);
  if (!now) return code;
  const line = `const SETTINGS = { ${now.map(s => `${s.name}: ${values[s.name] ?? s.value}`).join(', ')} };`;
  return code.replace(BLOCK, line);
}
