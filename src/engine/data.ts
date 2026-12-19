// The game's goods, recipes and modules: tier 1 (Mk I modules), tier 2
// (#15: silicon, polymer, chips, tanks, bearings and Mk II modules) and
// tier 3 (#18: iridite and helion, alloy, ceramic, processors, drives, Mk III
// modules and the bigger hull kit II).
// Numbers are starting points for tuning.

export type Ore = 'ferrite' | 'ice' | 'silicate' | 'carbonite' | 'iridite' | 'helion';
export type ModuleType = 'engine' | 'scanner' | 'mining bot' | 'refinery' | 'fabricator' | 'assembler' | 'cargo pod';
/** A Mk II module, as a good: its type and " II" */
export type ModuleII = `${ModuleType} II`;
/** A Mk III module, as a good: its type and " III" */
export type ModuleIII = `${ModuleType} III`;
export type Good =
  | Ore
  | 'metal' | 'water' | 'fuel' | 'silicon' | 'polymer' | 'alloy' | 'ceramic'
  | 'plate' | 'circuit' | 'chip' | 'tank' | 'bearing' | 'processor' | 'drive'
  | 'hull kit' | 'hull kit II' | 'station frame'
  | ModuleType | ModuleII | ModuleIII;

export const ORES: readonly Ore[] = ['ferrite', 'ice', 'silicate', 'carbonite', 'iridite', 'helion'];
export const MODULE_TYPES: readonly ModuleType[] = ['engine', 'scanner', 'mining bot', 'refinery', 'fabricator', 'assembler', 'cargo pod'];
export const MODULES_II: readonly ModuleII[] = MODULE_TYPES.map(t => `${t} II` as ModuleII);
export const MODULES_III: readonly ModuleIII[] = MODULE_TYPES.map(t => `${t} III` as ModuleIII);
/** What a launch can start from: a drone's hull kit, the bigger hull kit II, or a station frame */
export const FRAMES = ['hull kit', 'hull kit II', 'station frame'] as const;
export type Frame = typeof FRAMES[number];

export interface GoodInfo {
  tier: number;
  /** Units of hold space one takes */
  bulk: number;
  kind: 'ore' | 'refined' | 'part' | 'equipment';
}

const ore = (tier: number): GoodInfo => ({ tier, bulk: 1, kind: 'ore' });
const module = (bulk = 10, tier = 1): GoodInfo => ({ tier, bulk, kind: 'equipment' });

export const GOODS: Readonly<Record<Good, GoodInfo>> = {
  ferrite: ore(1), ice: ore(1), silicate: ore(2), carbonite: ore(2), iridite: ore(3), helion: ore(3),
  metal: { tier: 1, bulk: 1, kind: 'refined' },
  water: { tier: 1, bulk: 1, kind: 'refined' },
  fuel: { tier: 1, bulk: 1, kind: 'refined' },
  silicon: { tier: 2, bulk: 1, kind: 'refined' },
  polymer: { tier: 2, bulk: 1, kind: 'refined' },
  alloy: { tier: 3, bulk: 1, kind: 'refined' },
  ceramic: { tier: 3, bulk: 1, kind: 'refined' },
  plate: { tier: 1, bulk: 1, kind: 'part' },
  circuit: { tier: 1, bulk: 1, kind: 'part' },
  chip: { tier: 2, bulk: 1, kind: 'part' },
  tank: { tier: 2, bulk: 1, kind: 'part' },
  bearing: { tier: 2, bulk: 1, kind: 'part' },
  processor: { tier: 3, bulk: 1, kind: 'part' },
  drive: { tier: 3, bulk: 2, kind: 'part' },
  'hull kit': module(30),
  'hull kit II': module(40, 3),
  'station frame': module(50, 2),
  engine: module(), scanner: module(), 'mining bot': module(), refinery: module(),
  fabricator: module(), assembler: module(), 'cargo pod': module(),
  'engine II': module(10, 2), 'scanner II': module(10, 2), 'mining bot II': module(10, 2), 'refinery II': module(10, 2),
  'fabricator II': module(10, 2), 'assembler II': module(10, 2), 'cargo pod II': module(10, 2),
  'engine III': module(10, 3), 'scanner III': module(10, 3), 'mining bot III': module(10, 3), 'refinery III': module(10, 3),
  'fabricator III': module(10, 3), 'assembler III': module(10, 3), 'cargo pod III': module(10, 3),
};

export const isGood = (name: unknown): name is Good => typeof name === 'string' && Object.hasOwn(GOODS, name);
export const isModuleType = (name: unknown): name is ModuleType => typeof name === 'string' && (MODULE_TYPES as readonly string[]).includes(name);

/** The module a good fits as: its type and mark ('engine II': engine, Mk 2), or null if it isn't a module */
export function moduleOf(good: unknown): { type: ModuleType; mk: number } | null {
  if (isModuleType(good)) return { type: good, mk: 1 };
  if (typeof good === 'string' && good.endsWith(' III') && isModuleType(good.slice(0, -4))) return { type: good.slice(0, -4) as ModuleType, mk: 3 };
  if (typeof good === 'string' && good.endsWith(' II') && isModuleType(good.slice(0, -3))) return { type: good.slice(0, -3) as ModuleType, mk: 2 };
  return null;
}
/** The good a module is ('engine', 'engine II') */
export const goodOf = (type: ModuleType, mk: number): Good => (mk >= 3 ? `${type} III` : mk >= 2 ? `${type} II` : type) as Good;

/**
 * What a Mk II module does better than a Mk I (#15). A mining bot, scanner,
 * refinery, fabricator or assembler works `work` times as fast; an engine
 * flies `speed` times as fast, burns `fuel` times the fuel and lasts `life`
 * times as long; a cargo pod holds `podHold`.
 */
export const MK2 = { work: 1.5, speed: 1.25, fuel: 0.6, life: 1.5, podHold: 200 } as const;
/** What a Mk III module does (#18), in the same terms: twice a Mk I's work */
export const MK3 = { work: 2, speed: 1.5, fuel: 0.5, life: 2, podHold: 300 } as const;
/** A mark's figures (a Mk I: work, speed, fuel and life 1; its pod holds RULES.podHold) */
export const markOf = (mk: number): { work: number; speed: number; fuel: number; life: number; podHold: number } =>
  mk >= 3 ? MK3 : mk >= 2 ? MK2 : { work: 1, speed: 1, fuel: 1, life: 1, podHold: 100 };
/** How much a module of a mark does at work, against a new Mk I */
export const workOf = (mk: number): number => markOf(mk).work;

/** One batch of a recipe: what goes in, what comes out, and how long it takes with one module */
export interface Recipe {
  name: string;
  module: 'refinery' | 'fabricator' | 'assembler';
  inputs: Partial<Record<Good, number>>;
  outputs: Partial<Record<Good, number>>;
  hours: number;
}

const recipe = (name: string, module: Recipe['module'], inputs: Recipe['inputs'], outputs: Recipe['outputs'], hours: number): Recipe =>
  ({ name, module, inputs, outputs, hours });

export const RECIPES: Readonly<Record<string, Recipe>> = Object.fromEntries([
  // Refining: 10 units a batch
  recipe('metal', 'refinery', { ferrite: 20 }, { metal: 10 }, 1),
  recipe('water', 'refinery', { ice: 10 }, { water: 10 }, 0.5),
  recipe('fuel', 'refinery', { water: 10 }, { fuel: 10 }, 1),
  // Parts
  recipe('plate', 'fabricator', { metal: 2 }, { plate: 1 }, 0.25),
  recipe('circuit', 'fabricator', { metal: 3 }, { circuit: 1 }, 0.5),
  // Tier 2: silicon from silicate; polymer from carbonite and water
  recipe('silicon', 'refinery', { silicate: 20 }, { silicon: 10 }, 1.5),
  recipe('polymer', 'refinery', { carbonite: 10, water: 10 }, { polymer: 10 }, 1.5),
  recipe('chip', 'fabricator', { silicon: 2, metal: 1 }, { chip: 1 }, 0.5),
  recipe('tank', 'fabricator', { polymer: 3, metal: 2 }, { tank: 1 }, 0.5),
  recipe('bearing', 'fabricator', { metal: 2, polymer: 1 }, { bearing: 1 }, 0.25),
  // Equipment
  recipe('hull kit', 'assembler', { plate: 10, circuit: 2 }, { 'hull kit': 1 }, 8),
  recipe('engine', 'assembler', { plate: 4, circuit: 2 }, { engine: 1 }, 4),
  recipe('scanner', 'assembler', { plate: 1, circuit: 3 }, { scanner: 1 }, 4),
  recipe('mining bot', 'assembler', { plate: 4, circuit: 1 }, { 'mining bot': 1 }, 4),
  recipe('refinery', 'assembler', { plate: 4, circuit: 2 }, { refinery: 1 }, 4),
  recipe('fabricator', 'assembler', { plate: 3, circuit: 3 }, { fabricator: 1 }, 4),
  recipe('assembler', 'assembler', { plate: 5, circuit: 4 }, { assembler: 1 }, 6),
  recipe('cargo pod', 'assembler', { plate: 4 }, { 'cargo pod': 1 }, 2),
  // A station frame (#16): launched like a hull kit, it stays where it's launched
  recipe('station frame', 'assembler', { plate: 20, chip: 2, tank: 4, bearing: 4 }, { 'station frame': 1 }, 12),
  // Mk II modules: tier-2 parts
  recipe('engine II', 'assembler', { plate: 4, chip: 2, tank: 2, bearing: 2 }, { 'engine II': 1 }, 6),
  recipe('scanner II', 'assembler', { plate: 1, chip: 4 }, { 'scanner II': 1 }, 6),
  recipe('mining bot II', 'assembler', { plate: 4, chip: 1, bearing: 3 }, { 'mining bot II': 1 }, 6),
  recipe('refinery II', 'assembler', { plate: 4, chip: 2, tank: 2 }, { 'refinery II': 1 }, 6),
  recipe('fabricator II', 'assembler', { plate: 3, chip: 3, bearing: 2 }, { 'fabricator II': 1 }, 6),
  recipe('assembler II', 'assembler', { plate: 5, chip: 4, bearing: 2 }, { 'assembler II': 1 }, 8),
  recipe('cargo pod II', 'assembler', { plate: 4, tank: 3 }, { 'cargo pod II': 1 }, 3),
  // Tier 3 (#18): rare ores (iridite on a few metallic asteroids, helion on gas giants)
  recipe('alloy', 'refinery', { iridite: 5, metal: 5 }, { alloy: 5 }, 2),
  recipe('ceramic', 'refinery', { silicon: 4, iridite: 2 }, { ceramic: 4 }, 2),
  recipe('processor', 'fabricator', { chip: 2, ceramic: 1, alloy: 1 }, { processor: 2 }, 1),
  recipe('drive', 'fabricator', { alloy: 2, tank: 1, helion: 5 }, { drive: 1 }, 1),
  // Mk III modules: tier-3 parts (#46: cheap enough for a colony of about 50 drones to reach)
  recipe('engine III', 'assembler', { alloy: 2, processor: 1, drive: 1 }, { 'engine III': 1 }, 8),
  recipe('scanner III', 'assembler', { alloy: 1, processor: 1 }, { 'scanner III': 1 }, 8),
  recipe('mining bot III', 'assembler', { alloy: 2, processor: 1, bearing: 1 }, { 'mining bot III': 1 }, 8),
  recipe('refinery III', 'assembler', { alloy: 2, processor: 1, tank: 1, ceramic: 1 }, { 'refinery III': 1 }, 8),
  recipe('fabricator III', 'assembler', { alloy: 2, processor: 1, bearing: 1 }, { 'fabricator III': 1 }, 8),
  recipe('assembler III', 'assembler', { alloy: 2, processor: 1, bearing: 2 }, { 'assembler III': 1 }, 10),
  recipe('cargo pod III', 'assembler', { alloy: 2, ceramic: 1 }, { 'cargo pod III': 1 }, 4),
  // The bigger hull: 6 slots, a bigger hold and a longer life
  recipe('hull kit II', 'assembler', { alloy: 4, plate: 10, processor: 1 }, { 'hull kit II': 1 }, 12),
].map(r => [r.name, r]));

/** Hulls, tanks, speeds and rates (Mk I) */
export const RULES = {
  slots: 4,
  baseHold: 100,
  /** A station (#16): more slots and a bigger hold, but no engine: it stays where it's launched */
  stationSlots: 8,
  stationHold: 1000,
  /** A drone launched from a hull kit II (#18): more slots, a bigger hold, a longer-lasting hull */
  bigSlots: 6,
  bigHold: 150,
  bigHullLifeHours: 3000,
  podHold: 100,
  tank: 50,
  /** Travel: AU a game day with an engine, and fuel an AU */
  auPerDay: 2,
  fuelPerAu: 2,
  /** The shortest trip, in game minutes (between a planet and its moon) */
  minTripMinutes: 60,
  /** One mining run: an hour; each mining bot takes the deposit's abundance */
  mineMinutes: 60,
  /** One survey with one scanner */
  surveyMinutes: 6 * 60,
  /**
   * Launching a new drone from a hull kit in the hold. Any drone can; the new
   * drone starts with empty slots and an empty tank, and buys its own
   * modules and fuel on the market with the credits its launcher gives it.
   */
  launchMinutes: 60,
  refuelMinutes: 10,
  /** How far a self-adjusting order moves its price each game day (#53) */
  adjustStep: 0.1,
  /** Posting, cancelling or filling an order, and each contract step */
  tradeMinutes: 1,
  /** What a failed action costs, so a drone can't fail for free in a loop */
  failMinutes: 1,
  identityLength: 64,
  /**
   * Wear: a module's condition starts at 1 and is how well it works (a
   * mining bot at 0.6 mines 60% as much). Each hour of work takes
   * 1/moduleLifeHours off (an engine: 1/engineLifeHours each hour of travel). Wear comes only
   * from use: an idle or dormant module doesn't wear. Cargo pods don't wear.
   * A worn module is replaced with a new one (install).
   */
  moduleLifeHours: 400,
  /**
   * A worn-out work module (a scanner, mining bot, refinery, fabricator or
   * assembler) still works, at this fraction of a new one's speed, and wears
   * no further (#53). So no chain of tools locks for good: a manufacturer
   * whose fabricators are worn out still makes circuits, slowly, for the
   * assembler that makes its new fabricator. Engines don't limp.
   */
  wornWork: 0.2,
  /** A mining bot wears faster than other modules: miners have to keep buying new ones */
  miningBotLifeHours: 400,
  /**
   * Mining without a survey of the place: the drone digs blind, getting this
   * share of what it would with one (and it can't tell beforehand whether the
   * ore is there). A survey is worth buying.
   */
  blindMining: 0.5,
  /** An engine lasts longer: hours of travel, so that reaching other bodies pays (#10) */
  engineLifeHours: 1200,
  /**
   * A hull wears 1/hullLifeHours for each hour of actions its drone takes
   * (waiting doesn't count), and everything its drone does is scaled by its
   * condition. It can't be replaced: drones must launch new drones to keep
   * the colony going. At 0 a drone can still trade and launch, but not work.
   */
  hullLifeHours: 2000,
  /** Fitting a module from the hold (or taking one out) */
  installMinutes: 60,
} as const;

/** Hold space a drone has, from its cargo pods (a module given as its type is Mk I) */
export const holdFor = (modules: readonly (ModuleType | { type: ModuleType; mk: number })[], station = false, big = false): number => {
  let hold = station ? RULES.stationHold : big ? RULES.bigHold : RULES.baseHold;
  for (const m of modules) {
    const { type, mk } = typeof m === 'string' ? { type: m, mk: 1 } : m;
    if (type === 'cargo pod') hold += mk >= 2 ? markOf(mk).podHold : RULES.podHold;
  }
  return hold;
};
