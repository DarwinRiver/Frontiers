// The game's goods, recipes and modules (first playable version: tier 1,
// with the tier-2 ores so explorers can find them). Numbers are starting
// points for tuning (#6).

export type Ore = 'ferrite' | 'ice' | 'silicate' | 'carbonite';
export type ModuleType = 'engine' | 'scanner' | 'mining bot' | 'refinery' | 'fabricator' | 'assembler' | 'cargo pod';
export type Good =
  | Ore
  | 'metal' | 'water' | 'fuel'
  | 'plate' | 'circuit'
  | 'repair kit'
  | 'hull'
  | ModuleType;

export const ORES: readonly Ore[] = ['ferrite', 'ice', 'silicate', 'carbonite'];
export const MODULE_TYPES: readonly ModuleType[] = ['engine', 'scanner', 'mining bot', 'refinery', 'fabricator', 'assembler', 'cargo pod'];

export interface GoodInfo {
  tier: number;
  /** Units of hold space one takes */
  bulk: number;
  kind: 'ore' | 'refined' | 'part' | 'equipment';
}

const ore = (tier: number): GoodInfo => ({ tier, bulk: 1, kind: 'ore' });
const module = (bulk = 10): GoodInfo => ({ tier: 1, bulk, kind: 'equipment' });

export const GOODS: Readonly<Record<Good, GoodInfo>> = {
  ferrite: ore(1), ice: ore(1), silicate: ore(2), carbonite: ore(2),
  metal: { tier: 1, bulk: 1, kind: 'refined' },
  water: { tier: 1, bulk: 1, kind: 'refined' },
  fuel: { tier: 1, bulk: 1, kind: 'refined' },
  plate: { tier: 1, bulk: 1, kind: 'part' },
  circuit: { tier: 1, bulk: 1, kind: 'part' },
  'repair kit': { tier: 1, bulk: 1, kind: 'part' },
  hull: module(30),
  engine: module(), scanner: module(), 'mining bot': module(), refinery: module(),
  fabricator: module(), assembler: module(), 'cargo pod': module(),
};

export const isGood = (name: unknown): name is Good => typeof name === 'string' && Object.hasOwn(GOODS, name);
export const isModuleType = (name: unknown): name is ModuleType => typeof name === 'string' && (MODULE_TYPES as readonly string[]).includes(name);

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
  // Equipment
  recipe('hull', 'assembler', { plate: 10, circuit: 2 }, { hull: 1 }, 8),
  recipe('engine', 'assembler', { plate: 4, circuit: 2 }, { engine: 1 }, 4),
  recipe('scanner', 'assembler', { plate: 1, circuit: 3 }, { scanner: 1 }, 4),
  recipe('mining bot', 'assembler', { plate: 4, circuit: 1 }, { 'mining bot': 1 }, 4),
  recipe('refinery', 'assembler', { plate: 4, circuit: 2 }, { refinery: 1 }, 4),
  recipe('fabricator', 'assembler', { plate: 3, circuit: 3 }, { fabricator: 1 }, 4),
  recipe('assembler', 'assembler', { plate: 5, circuit: 4 }, { assembler: 1 }, 6),
  recipe('cargo pod', 'assembler', { plate: 4 }, { 'cargo pod': 1 }, 2),
  // Upkeep: a kit repairs one module (see RULES.moduleLifeHours)
  recipe('repair kit', 'assembler', { plate: 2, circuit: 1 }, { 'repair kit': 1 }, 1),
].map(r => [r.name, r]));

/** Hulls, tanks, speeds and rates (Mk I) */
export const RULES = {
  slots: 4,
  baseHold: 100,
  podHold: 100,
  tank: 50,
  /** Travel: AU a game day with an engine, and fuel an AU */
  auPerDay: 0.5,
  fuelPerAu: 2,
  /** The shortest trip, in game minutes (between a planet and its moon) */
  minTripMinutes: 60,
  /** One mining run: an hour; each mining bot takes the deposit's abundance */
  mineMinutes: 60,
  /** One survey with one scanner */
  surveyMinutes: 6 * 60,
  /** Building a drone from a hull and its modules */
  buildMinutes: 24 * 60,
  refuelMinutes: 10,
  /** Posting, cancelling or filling an order, and each contract step */
  tradeMinutes: 1,
  /** What a failed action costs, so a drone can't fail for free in a loop */
  failMinutes: 1,
  identityLength: 64,
  /**
   * Wear: hours of work a module lasts from new (an engine: hours of
   * travel). Each hour of use takes 1/moduleLifeHours off its condition; at
   * 0 it stops working until repaired. Cargo pods don't wear.
   */
  moduleLifeHours: 400,
  /**
   * Aging: days a module lasts doing nothing. Every module but a cargo pod
   * also loses 1/moduleLifeDays a day, working or not, so every drone needs
   * repairs sooner or later, and the credits it holds come back into use.
   */
  moduleLifeDays: 60,
  /** Repairing a module with a repair kit, which restores it to new */
  repairMinutes: 30,
} as const;

/** Hold space a drone has, from its cargo pods */
export const holdFor = (modules: readonly ModuleType[]): number =>
  RULES.baseHold + RULES.podHold * modules.filter(m => m === 'cargo pod').length;
