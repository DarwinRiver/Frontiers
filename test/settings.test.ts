// A card's Settings block, read for the Tweak view and written back (#127, step 3)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readSettings, writeSettings } from '../src/cards/settings.ts';
import { loadSamples } from '../tools/samples.ts';

const code = `// @name X
const SETTINGS = { A: 0.5, B: 720 };
/** How many to keep */
const A = SETTINGS.A ?? 1, C = 3;
const B = SETTINGS.B ?? 24 * 60;   // minutes to wait
async function company(me) {}
`;

test('reads each setting with its fallback and what it does', () => {
  assert.deepEqual(readSettings(code), [
    { name: 'A', value: 0.5, fallback: 1, about: 'How many to keep' },
    { name: 'B', value: 720, fallback: 1440, about: 'minutes to wait' },
  ]);
  assert.equal(readSettings('async function company(me) {}'), null);
});

test('writes new values into the block and nowhere else', () => {
  const out = writeSettings(code, { B: 60 });
  assert.match(out, /^const SETTINGS = \{ A: 0\.5, B: 60 \};$/m);
  assert.equal(out.replace(/^const SETTINGS.*$/m, ''), code.replace(/^const SETTINGS.*$/m, ''));
});

test('every library company with a Settings block can be tweaked', () => {
  const { programs } = loadSamples();
  const tweakable = Object.entries(programs).filter(([, c]) => readSettings(c));
  assert.ok(tweakable.length >= 10, `${tweakable.length} tweakable`);
  for (const [id, c] of tweakable) for (const s of readSettings(c)!) assert.ok(s.about && s.fallback !== undefined, `${id} ${s.name}`);
});
