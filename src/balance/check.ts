// The static balance check (#6), after Ex Machinis's static_check.py: reads
// the goods, recipes and a scenario, and says what would make a game
// unwinnable or a good pointless, before anything is played.
import { GOODS, MODULE_TYPES, RECIPES, RULES, holdFor, type Good, type ModuleType, type Recipe } from '../engine/data.ts';
import type { Scenario } from '../engine/scenario.ts';
import type { World } from '../engine/world.ts';

/**
 * Goods that have no use yet because the recipes that use them aren't in the
 * game yet (tier 2). Each one here is a known gap, not a mistake.
 */
export const NOT_YET_USED: readonly Good[] = ['silicate', 'carbonite'];

/** What a good is finally for: burned as fuel, used up in repairs, or built into a drone */
const ENDS: readonly Good[] = ['fuel', 'repair kit', 'hull', ...MODULE_TYPES];

const recipesUsing = (g: Good): Recipe[] => Object.values(RECIPES).filter(r => (r.inputs[g] ?? 0) > 0);
const recipeFor = (g: Good): Recipe | undefined => Object.values(RECIPES).find(r => (r.outputs[g] ?? 0) > 0);

/** Goods with no use: nothing turns them, step by step, into fuel or a drone */
export function unusedGoods(): Good[] {
  const useful = new Set<Good>(ENDS);
  for (let changed = true; changed;) {
    changed = false;
    for (const g of Object.keys(GOODS) as Good[]) {
      if (useful.has(g)) continue;
      if (recipesUsing(g).some(r => (Object.keys(r.outputs) as Good[]).some(o => useful.has(o)))) { useful.add(g); changed = true; }
    }
  }
  return (Object.keys(GOODS) as Good[]).filter(g => !useful.has(g));
}

/** Goods nothing makes, mines or holds: no way to have any */
export function unmakeableGoods(ores: readonly Good[]): Good[] {
  return (Object.keys(GOODS) as Good[]).filter(g => !ores.includes(g) && !recipeFor(g));
}

export interface BillOfMaterials {
  /** Raw ore needed */
  ores: Partial<Record<Good, number>>;
  /** Hours of work for each kind of module, with one module */
  hours: Partial<Record<ModuleType, number>>;
  /** Every recipe used, and how many batches */
  batches: Record<string, number>;
}

/** How many steps a good is from ore */
function depth(g: Good): number {
  const r = recipeFor(g);
  return r ? 1 + Math.max(...(Object.keys(r.inputs) as Good[]).map(depth)) : 0;
}

/** Everything it takes to make some goods from ore, in whole batches, each good's batches rounded once */
export function billOf(goods: Partial<Record<Good, number>>): BillOfMaterials {
  const bill: BillOfMaterials = { ores: {}, hours: {}, batches: {} };
  const need = new Map<Good, number>(Object.entries(goods) as [Good, number][]);
  // Finished goods first, so each good's whole demand is known before it is made
  for (;;) {
    const made = [...need.keys()].filter(g => recipeFor(g));
    if (!made.length) break;
    const g = made.sort((a, b) => depth(b) - depth(a))[0];
    const n = need.get(g)!;
    need.delete(g);
    const r = recipeFor(g)!;
    const batches = Math.ceil(n / r.outputs[g]!);
    bill.batches[r.name] = (bill.batches[r.name] ?? 0) + batches;
    bill.hours[r.module] = (bill.hours[r.module] ?? 0) + r.hours * batches;
    for (const [i, k] of Object.entries(r.inputs) as [Good, number][]) need.set(i, (need.get(i) ?? 0) + k * batches);
  }
  for (const [g, n] of need) bill.ores[g] = n;
  return bill;
}

export interface ScenarioCheck {
  problems: string[];
  /** The first fuel and first drone: what they take */
  firstFuel: BillOfMaterials;
  firstDrone: BillOfMaterials;
  /** Hours to the first drone if every step ran at once on the fleet's modules (a floor), and one after another */
  hoursAtBest: number;
  hoursInSeries: number;
}

/**
 * Can the starting fleet make its first fuel and its first new drone (a hull,
 * an engine and a mining bot) with what it carries and knows: the modules, the
 * ore in the arrival body's survey, and holds big enough for each batch?
 */
export function checkScenario(scenario: Scenario, world: World, firstDrone: ModuleType[] = ['engine', 'mining bot']): ScenarioCheck {
  const problems: string[] = [];
  const goods: Partial<Record<Good, number>> = { hull: 1 };
  for (const m of firstDrone) goods[m] = (goods[m] ?? 0) + 1;
  const fuelBill = billOf({ fuel: 10 }), droneBill = billOf(goods);
  const count = (m: ModuleType) => scenario.fleet.reduce((s, d) => s + d.modules.filter(x => x === m).length, 0);

  const arrival = world.bodies[world.arrival];
  for (const [label, bill] of [['first fuel', fuelBill], ['first drone', droneBill]] as const) {
    for (const [ore, n] of Object.entries(bill.ores) as [Good, number][]) {
      const deposit = arrival.deposits.find(d => d.ore === ore);
      if (!deposit) problems.push(`the ${label} needs ${ore}, and the arrival body has none`);
      else if (deposit.reserve < n) problems.push(`the ${label} needs ${n} ${ore}; the arrival body has ${deposit.reserve}`);
    }
    if (Object.keys(bill.ores).length && count('mining bot') === 0) problems.push(`the ${label} needs ore, and no starting drone can mine`);
    for (const m of Object.keys(bill.hours) as ModuleType[])
      if (count(m) === 0) problems.push(`the ${label} needs a ${m}, and no starting drone has one`);
  }
  if (count('assembler') === 0) problems.push('no starting drone can build (an assembler)');

  // Each batch must fit in the hold of a drone with the module that makes it
  for (const name of new Set([...Object.keys(fuelBill.batches), ...Object.keys(droneBill.batches), 'hull'])) {
    const r = RECIPES[name];
    let bulk = 0;
    for (const [g, n] of Object.entries(r.inputs) as [Good, number][]) bulk += GOODS[g].bulk * n;
    const holds = scenario.fleet.filter(d => d.modules.includes(r.module)).map(d => holdFor(d.modules));
    if (holds.length && Math.max(...holds) < bulk) problems.push(`a batch of ${name} takes ${bulk} of hold; the biggest ${r.module} drone holds ${Math.max(...holds)}`);
  }
  // The builder must hold the hull and the new drone's modules
  let parts = GOODS.hull.bulk;
  for (const m of firstDrone) parts += GOODS[m].bulk;
  const builders = scenario.fleet.filter(d => d.modules.includes('assembler')).map(d => holdFor(d.modules));
  if (builders.length && Math.max(...builders) < parts) problems.push(`the first drone's hull and modules take ${parts} of hold; the builder holds ${Math.max(...builders)}`);
  if (firstDrone.length > RULES.slots) problems.push(`a drone takes at most ${RULES.slots} modules`);

  // Time: each module kind's hours over the fleet's modules of that kind, plus mining
  const both: Partial<Record<ModuleType, number>> = {};
  for (const bill of [fuelBill, droneBill])
    for (const [m, h] of Object.entries(bill.hours) as [ModuleType, number][]) both[m] = (both[m] ?? 0) + h;
  let ore = 0;
  for (const bill of [fuelBill, droneBill]) for (const n of Object.values(bill.ores)) ore += n!;
  const rate = arrival.deposits.reduce((s, d) => Math.min(s, d.abundance), Infinity) * Math.max(1, count('mining bot'));
  both['mining bot'] = ore / rate * (RULES.mineMinutes / 60) * Math.max(1, count('mining bot'));
  const steps = (Object.entries(both) as [ModuleType, number][]).map(([m, h]) => h / Math.max(1, count(m)));
  return {
    problems, firstFuel: fuelBill, firstDrone: droneBill,
    hoursAtBest: Math.max(...steps) + RULES.buildMinutes / 60,
    hoursInSeries: steps.reduce((s, h) => s + h, 0) + RULES.buildMinutes / 60,
  };
}
