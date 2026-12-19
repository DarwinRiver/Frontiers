// A drone: what it is, where it is, and what it holds and knows. Credits are
// kept in hundredths (cents) so sums are exact.
import { GOODS, RULES, holdFor, markOf, workOf, type Good, type ModuleType, type Ore } from './data.ts';

export interface InstalledModule {
  type: ModuleType;
  mk: number;
  /** 1 when new: how well it works. Use wears it down to 0 (RULES.moduleLifeHours; an engine RULES.engineLifeHours) */
  condition: number;
}

/** What a survey shows: every mineable deposit at a place, as it was then */
export interface Survey {
  place: number;
  /** Game minute it was made */
  time: number;
  /** The drone that made it, the only one that may sell it (null: nobody may) */
  maker: number | null;
  deposits: { ore: Ore; abundance: number; reserve: number }[];
}

export class Drone {
  readonly id: number;
  /** Chosen by its launcher, fixed for life; the game gives it no meaning */
  readonly identity: string;
  /** Where it is; null while travelling */
  place: number | null;
  /** Where it's going, while travelling */
  destination: number | null = null;
  /** While travelling: where from, and when it left and arrives (game minutes) */
  from: number | null = null;
  departed = 0;
  arrives = 0;
  /** What it's doing now, in a few words ('mine ferrite', 'wait') */
  doing = 'arriving';
  modules: InstalledModule[];
  cargo = new Map<Good, number>();
  fuel: number;
  cents: number;
  /** Hold space set aside for what an action under way will produce */
  reserved = 0;
  /** The hull's condition: 1 when new, worn down to 0 by use (RULES.hullLifeHours); everything it does is scaled by it */
  hull = 1;
  /** Surveys it knows, by place: made or bought */
  knowledge = new Map<number, Survey>();
  /** A station (#16): 8 slots and a big hold, but it can't take an engine, so it stays where it was launched */
  readonly station: boolean;
  /** A bigger hull, launched from a hull kit II (#18): 6 slots, a bigger hold, a hull that lasts longer */
  readonly big: boolean;
  /** The fleet it belongs to (0 in a game with one), whose program runs it. Other drones can't tell */
  fleet = 0;

  constructor(id: number, identity: string, place: number, modules: ModuleType[], fuel: number, cents: number, station = false, big = false) {
    this.id = id;
    this.station = station;
    this.big = big && !station;
    this.identity = identity;
    this.place = place;
    this.modules = modules.map(type => ({ type, mk: 1, condition: 1 }));
    this.fuel = fuel;
    this.cents = cents;
  }

  /** How many modules of a type it has fitted, worn or not */
  count(type: ModuleType): number { return this.modules.filter(m => m.type === type).length; }
  /** What its modules of a type can do together, in new Mk I modules' worth (a Mk II does more), scaled by its hull; a worn-out one works at RULES.wornWork */
  power(type: ModuleType): number {
    let sum = 0;
    const floor = type === 'engine' ? 0 : RULES.wornWork;
    for (const m of this.modules) if (m.type === type) sum += Math.max(m.condition, floor) * workOf(m.mk);
    return sum * this.hull;
  }
  /** The engine it flies on: the one that makes it fastest (worn engines are slower; a Mk II is faster), or undefined */
  engine(): InstalledModule | undefined {
    let top: InstalledModule | undefined, fastest = 0;
    for (const m of this.modules) {
      if (m.type !== 'engine') continue;
      const speed = m.condition * markOf(m.mk).speed;
      if (!top || speed > fastest) { top = m; fastest = speed; }
    }
    return top;
  }
  has(good: Good): number { return this.cargo.get(good) ?? 0; }
  get hold(): number { return holdFor(this.modules, this.station, this.big); }
  /** How many modules it can fit */
  get slots(): number { return this.station ? RULES.stationSlots : this.big ? RULES.bigSlots : RULES.slots; }
  /** Hours of actions its hull lasts when new */
  get hullLife(): number { return this.big ? RULES.bigHullLifeHours : RULES.hullLifeHours; }
  get holdUsed(): number { let used = 0; for (const [g, n] of this.cargo) used += GOODS[g].bulk * n; return used; }
  get holdFree(): number { return this.hold - this.holdUsed - this.reserved; }

  add(good: Good, n: number): void { if (n !== 0) this.cargo.set(good, this.has(good) + n); if (this.has(good) === 0) this.cargo.delete(good); }
  take(good: Good, n: number): void { this.add(good, -n); }
}
