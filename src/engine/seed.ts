// Seeds (after Descent's): a seed is the name of a star system, any text the
// player likes. The same name always makes the same system, and the same deck
// in it always plays the same game. Capitals, spaces and punctuation don't
// count: "Silent Cobalt Reach!" and "silentcobaltreach" are the same system.

/** The part of a system's name that counts: letters and digits, in lower case */
export function seedKey(text: string): string {
  const key = String(text).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}]/gu, '');
  return key || String(text).trim();
}

// System names: an adjective, a thing and a kind of place, such as "Silent Cobalt Reach"
const WORDS_A = ['Silent', 'Distant', 'Burning', 'Frozen', 'Hidden', 'Ancient', 'Drifting', 'Shattered', 'Forgotten', 'Restless',
  'Gilded', 'Hollow', 'Endless', 'Wandering', 'Bright', 'Pale', 'Crimson', 'Silver', 'Black', 'Golden',
  'Quiet', 'Lonely', 'Broken', 'Sunken', 'Glowing', 'Twin', 'Iron', 'Last', 'Far', 'Northern'];
const WORDS_B = ['Cobalt', 'Ember', 'Crystal', 'Amber', 'Comet', 'Nickel', 'Granite', 'Copper', 'Helium', 'Quartz',
  'Lantern', 'Anvil', 'Falcon', 'Raven', 'Serpent', 'Beacon', 'Harbor', 'Thunder', 'Salt', 'Ash',
  'Velvet', 'Ghost', 'Orchid', 'Mirror', 'Signal', 'Static', 'Cinder', 'Frost', 'Iris', 'Meridian'];
const WORDS_C = ['Reach', 'Drift', 'Expanse', 'Verge', 'Belt', 'Cluster', 'Nebula', 'Deep', 'Gate', 'Halo',
  'Frontier', 'Rift', 'Crown', 'Haven', 'Shoal', 'Marches', 'Basin', 'Spiral', 'Gulf', 'Hollows',
  'Fields', 'Wake', 'Shelf', 'Corona', 'Narrows', 'Tide', 'Spur', 'Crossing', 'Outpost', 'Arm'];

/** A new random system name, easy to say and remember: such as "Silent Cobalt Reach" (27,000 of them) */
export function randomSystemName(random: () => number = Math.random): string {
  const pick = (words: string[]) => words[Math.floor(random() * words.length)];
  return `${pick(WORDS_A)} ${pick(WORDS_B)} ${pick(WORDS_C)}`;
}
