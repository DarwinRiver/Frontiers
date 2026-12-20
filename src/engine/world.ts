// The system generator: a star, its planets and moons, asteroid clusters and
// comets, each with deposits of ore. Bodies sit at fixed places (orbits
// aren't simulated); travel depends on the distance between them.
import { seedKey } from './seed.ts';
import { Rng } from './rng.ts';
import type { Ore } from './data.ts';

export type BodyKind =
  | 'rocky planet' | 'gas giant' | 'rocky moon' | 'icy moon'
  | 'metallic asteroid' | 'carbonaceous asteroid' | 'comet';

export interface Deposit {
  ore: Ore;
  /** Units one Mk I mining bot takes in a one-hour run */
  abundance: number;
  /** Units left; refills slowly up to max */
  reserve: number;
  max: number;
  refillPerDay: number;
  /** When reserve was last brought up to date (game minutes) */
  updated: number;
}

export interface Body {
  id: number;
  name: string;
  kind: BodyKind;
  /** Position in AU, the star at (0, 0) */
  x: number;
  y: number;
  /** For a moon, the planet it orbits */
  parent?: number;
  deposits: Deposit[];
}

export interface World {
  seed: string;
  /** The system's name, as the player wrote it (the seed); `seed` is the part of it that counts */
  system: string;
  star: string;
  bodies: Body[];
  /** Where the first drones arrive: already surveyed */
  arrival: number;
}

const SYLLABLES = ['ka', 've', 'lor', 'an', 'thi', 'mar', 'su', 'dra', 'nel', 'oro', 'cy', 'ten', 'ra', 'vos', 'ilu', 'pe'];
const ROMAN = ['I', 'II', 'III', 'IV'];

// What each kind of body holds: [ore, abundance range, reserve range, refill a day]
type Spec = [Ore, [number, number], [number, number], number, number?];   // last: chance it's there
const DEPOSITS: Record<BodyKind, Spec[]> = {
  'rocky planet': [['ferrite', [3, 6], [20000, 60000], 60], ['silicate', [4, 8], [20000, 60000], 60]],
  'gas giant': [],
  'rocky moon': [['ferrite', [2, 5], [5000, 15000], 20], ['silicate', [3, 6], [5000, 15000], 20]],
  'icy moon': [['ice', [4, 8], [8000, 20000], 30], ['silicate', [1, 3], [3000, 8000], 10, 0.5]],
  'metallic asteroid': [['ferrite', [5, 9], [3000, 10000], 10]],
  'carbonaceous asteroid': [['carbonite', [4, 7], [3000, 8000], 10], ['ice', [2, 4], [2000, 5000], 5]],
  'comet': [['ice', [6, 10], [6000, 15000], 0], ['carbonite', [2, 4], [2000, 5000], 0]],
};

function deposits(rng: Rng, kind: BodyKind): Deposit[] {
  const out: Deposit[] = [];
  for (const [ore, [a0, a1], [r0, r1], refill, chance = 1] of DEPOSITS[kind]) {
    if (!rng.chance(chance)) continue;
    const max = Math.round(rng.range(r0, r1) / 100) * 100;
    out.push({ ore, abundance: rng.int(a0, a1), reserve: max, max, refillPerDay: refill, updated: 0 });
  }
  return out;
}

function name(rng: Rng): string {
  const n = rng.int(2, 3);
  let s = '';
  for (let i = 0; i < n; i++) s += rng.pick(SYLLABLES);
  return s[0].toUpperCase() + s.slice(1);
}

/** The system a seed names: the seed is the system's name (#90), and only its letters and digits count */
export function generateWorld(seed: string | number): World {
  const key = seedKey(String(seed));
  const rng = new Rng(key).fork('world');
  const star = name(rng);
  const bodies: Body[] = [];
  const place = (r: number) => { const a = rng.range(0, 2 * Math.PI); return { x: r * Math.cos(a), y: r * Math.sin(a) }; };
  const add = (b: Omit<Body, 'id' | 'deposits'>) => {
    const body: Body = { ...b, id: bodies.length, deposits: deposits(rng, b.kind) };
    bodies.push(body);
    return body;
  };

  // Planets, inner rocky and outer gas giants, with an asteroid belt between
  const planets = rng.int(3, 6);
  const snowLine = 2.7;
  let r = rng.range(0.35, 0.6);
  let letter = 0;
  let beltDone = false;
  const belt = () => {
    beltDone = true;
    const clusters = rng.int(2, 3);
    for (let i = 0; i < clusters; i++)
      add({ name: `${star} belt ${'ABC'[i]}`, kind: rng.chance(0.6) ? 'metallic asteroid' : 'carbonaceous asteroid', ...place(rng.range(2.1, 3.3)) });
  };
  for (let i = 0; i < planets; i++) {
    if (!beltDone && r > snowLine) belt();
    const giant = r > snowLine;
    const planet = add({ name: `${star} ${'bcdefgh'[letter++]}`, kind: giant ? 'gas giant' : 'rocky planet', ...place(r) });
    const moons = giant ? rng.int(1, 2) : (r > 1 && rng.chance(0.4) ? 1 : 0);
    for (let m = 0; m < moons; m++) {
      const a = rng.range(0, 2 * Math.PI), d = rng.range(0.005, 0.02);
      add({ name: `${planet.name} ${ROMAN[m]}`, kind: giant ? 'icy moon' : 'rocky moon',
        x: planet.x + d * Math.cos(a), y: planet.y + d * Math.sin(a), parent: planet.id });
    }
    r *= rng.range(1.5, 1.9);
  }
  if (!beltDone) belt();
  const comets = rng.int(1, 2);
  for (let i = 0; i < comets; i++) add({ name: `Comet ${star} ${i + 1}`, kind: 'comet', ...place(rng.range(5, 9)) });

  // The arrival point: a metallic asteroid. In the gentle default it also has
  // some ice, so the first fuel can be made where the drones arrive.
  let arrival = bodies.find(b => b.kind === 'metallic asteroid');
  if (!arrival) {
    arrival = bodies.find(b => b.kind === 'carbonaceous asteroid')!;
    arrival.kind = 'metallic asteroid';
    arrival.deposits = deposits(rng, 'metallic asteroid');
  }
  if (!arrival.deposits.some(d => d.ore === 'ice')) {
    const max = Math.round(rng.range(3000, 6000) / 100) * 100;
    arrival.deposits.push({ ore: 'ice', abundance: rng.int(3, 5), reserve: max, max, refillPerDay: 5, updated: 0 });
  }
  // And a little of each tier-2 ore: enough to start tier 2 without a long
  // first trip, but slow to mine and soon gone, so bigger deposits farther
  // out are still worth finding.
  for (const ore of ['silicate', 'carbonite'] as const) {
    if (arrival.deposits.some(d => d.ore === ore)) continue;
    const max = Math.round(rng.range(1500, 3000) / 100) * 100;
    arrival.deposits.push({ ore, abundance: rng.int(2, 3), reserve: max, max, refillPerDay: 2, updated: 0 });
  }
  rareOres(new Rng(key).fork('tier 3'), bodies, arrival.id);
  return { seed: key, system: String(seed).trim() || key, star, bodies, arrival: arrival.id };
}

/**
 * Tier-3 ores (#18), placed with their own random numbers so the rest of
 * the world is as it was: helion on every gas giant (far out), iridite on
 * about one metallic asteroid in four (never the arrival body), and on at
 * least one body in every system: if no asteroid got any, the farthest
 * rocky body from the arrival has a little.
 */
function rareOres(rng: Rng, bodies: Body[], arrival: number): void {
  const add = (b: Body, ore: Ore, abundance: [number, number], reserve: [number, number], refill: number) => {
    const max = Math.round(rng.range(reserve[0], reserve[1]) / 100) * 100;
    b.deposits.push({ ore, abundance: rng.int(abundance[0], abundance[1]), reserve: max, max, refillPerDay: refill, updated: 0 });
  };
  for (const b of bodies) {
    if (b.kind === 'gas giant') add(b, 'helion', [3, 6], [20000, 50000], 40);
    if (b.kind === 'metallic asteroid' && b.id !== arrival && rng.chance(0.25)) add(b, 'iridite', [2, 4], [2000, 5000], 0);
  }
  // Every system has some of each: else on the farthest body of a likely kind
  const home = bodies[arrival];
  const farthest = (kinds: string[]) => bodies.filter(b => b.id !== arrival && kinds.includes(b.kind))
    .sort((a, b) => Math.hypot(b.x - home.x, b.y - home.y) - Math.hypot(a.x - home.x, a.y - home.y))[0];
  if (!bodies.some(b => b.deposits.some(d => d.ore === 'iridite'))) {
    const far = farthest(['metallic asteroid', 'rocky moon', 'rocky planet']);
    if (far) add(far, 'iridite', [2, 3], [2000, 4000], 0);
  }
  if (!bodies.some(b => b.deposits.some(d => d.ore === 'helion'))) {
    const far = farthest(['icy moon', 'comet']);
    if (far) add(far, 'helion', [2, 4], [5000, 10000], 0);
  }
}

/** Distance in AU between two bodies */
export function distance(world: World, a: number, b: number): number {
  const p = world.bodies[a], q = world.bodies[b];
  return Math.hypot(p.x - q.x, p.y - q.y);
}

/** Brings a deposit's reserve up to date, refilling it for the time passed */
export function settle(deposit: Deposit, now: number): void {
  if (now > deposit.updated) {
    deposit.reserve = Math.min(deposit.max, deposit.reserve + deposit.refillPerDay * (now - deposit.updated) / 1440);
    deposit.updated = now;
  }
}
