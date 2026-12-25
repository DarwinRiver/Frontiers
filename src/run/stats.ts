// What the run screen charts (#7): one row a game day, worked out from the
// engine's running totals. No browser code, so it runs in the simulation
// worker and in tests.
import { GOODS, ORES, type Good } from '../engine/data.ts';
import type { Sim } from '../engine/sim.ts';

/** A drone's role, as the run screen groups drones: its identity up to the first ':' */
export const roleOf = (identity: string): string => (identity.split(':')[0] || 'unnamed').slice(0, 24);

/** The goods whose prices are charted (in this order, so each keeps its colour) */
export const PRICED = ['ice', 'ferrite', 'fuel', 'metal', 'plate', 'circuit'] as const;

export interface DayRow {
  /** Day d covers game minutes [d × 1440, (d + 1) × 1440) */
  day: number;
  /** The day isn't over yet */
  partial?: boolean;
  /** Drones whose hulls still work, at the end of the day */
  drones: number;
  /** Of those, by role */
  byRole: Record<string, number>;
  /** Drones launched that day */
  launched: number;
  trades: number;
  /** Credits traded that day */
  volume: number;
  /** The average price each good traded at that day (only goods that traded) */
  price: Record<string, number>;
  /** Goods made that day */
  made: Record<string, number>;
  /** Ore mined that day */
  mined?: Record<string, number>;
  /** Credits held, by role, at the end of the day */
  money: Record<string, number>;
  /** Ore left in the deposits some drone has surveyed */
  reserve: Record<string, number>;
  storms: number;
  /** Each fleet, in a game with several (#22) */
  fleets?: FleetDay[];
}

/** One fleet's day */
export interface FleetDay {
  /** Its drones whose hulls still work, at the end of the day */
  drones: number;
  /** Credits its drones hold at the end of the day */
  money: number;
  /** Credits its drones traded that day (as buyer or seller) */
  volume: number;
  /** Goods its drones made that day, weighted by tier */
  output: number;
  /** The highest tier of goods it has made by the end of the day */
  tier?: number;
}

/** The highest tier among goods made (0 if none) */
export const tierOf = (made: Record<string, number>): number =>
  Object.entries(made).reduce((t, [g, k]) => k > 0 ? Math.max(t, GOODS[g as Good]?.tier ?? 1) : t, 0);

/** Goods made, weighted by tier */
export const weighted = (made: Record<string, number>): number =>
  Object.entries(made).reduce((a, [g, k]) => a + k * (GOODS[g as Good]?.tier ?? 1), 0);

interface Totals {
  launched: number; trades: number; volume: number; storms: number;
  traded: Record<string, number>; value: Record<string, number>; made: Record<string, number>; mined: Record<string, number>;
  /** Each fleet's credits traded (hundredths) and tier-weighted goods made */
  fleetVolume: number[]; fleetOutput: number[];
}

export class RunStats {
  readonly rows: DayRow[] = [];
  /** Roles in the order first seen, so each keeps its colour */
  readonly roles: string[] = [];
  private base: Totals;
  private sim: Sim;

  constructor(sim: Sim) {
    this.sim = sim;
    this.base = this.totals();
    for (const d of sim.drones) this.role(d.identity);
  }

  private role(identity: string): string {
    const r = roleOf(identity);
    if (!this.roles.includes(r)) this.roles.push(r);
    return r;
  }

  private totals(): Totals {
    const { sim } = this;
    const m = sim.market.stats;
    const fleets = [...Array(sim.fleets).keys()];
    return { launched: sim.stats.launched, trades: m.trades, volume: m.volume, storms: sim.stats.storms,
      traded: { ...m.traded }, value: { ...m.value }, made: { ...sim.stats.made }, mined: { ...sim.stats.mined },
      fleetVolume: fleets.map(f => m.byFleet[f] ?? 0), fleetOutput: fleets.map(f => weighted(sim.stats.madeBy[f] ?? {})) };
  }

  /** Brings the rows up to the sim's time: call after each round */
  update(): void {
    // Once the run is over, every day up to its end is complete.
    const today = this.sim.over ? Math.ceil(this.sim.end / 1440) : this.dayOf(this.sim.time);
    while (this.rows.length < today) {
      // Everything since the last row belongs to the first day not yet written
      // (days pass in one round only when every drone sleeps through them)
      const now = this.totals();
      this.rows.push(this.row(this.rows.length, now));
      this.base = now;
    }
  }

  /** The day so far (once the run is over, its last day) */
  current(): DayRow {
    const day = this.dayOf(this.sim.time);
    if ((this.sim.over || day >= Math.ceil(this.sim.end / 1440)) && this.rows.length) return this.rows[this.rows.length - 1];
    return { ...this.row(day, this.totals()), partial: true };
  }

  private dayOf(time: number): number { return Math.min(Math.floor(time / 1440), Math.ceil(this.sim.end / 1440)); }

  private row(day: number, now: Totals): DayRow {
    const { sim, base } = this;
    const byRole: Record<string, number> = {}, money: Record<string, number> = {};
    let drones = 0;
    for (const d of sim.drones) {
      const r = this.role(d.identity);
      money[r] = (money[r] ?? 0) + (d.cents + (sim.launching.get(d.id) ?? 0)) / 100;   // with what it's giving a drone it's launching
      if (d.hull > 0) { drones++; byRole[r] = (byRole[r] ?? 0) + 1; }
    }
    if (sim.market.held > 0) money['in contracts'] = sim.market.held / 100;   // escrow and deposits, nobody's yet
    const price: Record<string, number> = {};
    for (const g of Object.keys(now.traded)) {
      const n = now.traded[g] - (base.traded[g] ?? 0);
      if (n > 0) price[g] = (now.value[g] - (base.value[g] ?? 0)) / 100 / n;
    }
    const made: Record<string, number> = {};
    for (const g of Object.keys(now.made)) {
      const n = now.made[g] - (base.made[g] ?? 0);
      if (n > 0) made[g] = n;
    }
    const mined: Record<string, number> = {};
    for (const g of Object.keys(now.mined)) {
      const n = now.mined[g] - (base.mined[g] ?? 0);
      if (n > 0) mined[g] = n;
    }
    const reserve: Record<string, number> = {};
    for (const ore of ORES) reserve[ore] = 0;
    for (const id of sim.surveyed) for (const x of sim.world.bodies[id].deposits) {
      // As it stands now, refilled for the time since it was last mined
      reserve[x.ore] += Math.min(x.max, x.reserve + x.refillPerDay * Math.max(0, sim.time - x.updated) / 1440);
    }
    for (const ore of ORES) reserve[ore] = Math.round(reserve[ore]);
    const row: DayRow = {
      day, drones, byRole, launched: now.launched - base.launched, trades: now.trades - base.trades,
      volume: (now.volume - base.volume) / 100, price, made, mined, money, reserve, storms: now.storms - base.storms,
    };
    if (sim.fleets > 1) {
      const fleets: FleetDay[] = now.fleetVolume.map((v, f) => ({ drones: 0, money: 0,
        volume: (v - (base.fleetVolume[f] ?? 0)) / 100, output: now.fleetOutput[f] - (base.fleetOutput[f] ?? 0), tier: tierOf(sim.stats.madeBy[f] ?? {}) }));
      for (const d of sim.drones) {
        const fd = fleets[d.fleet];
        fd.money += (d.cents + (sim.launching.get(d.id) ?? 0)) / 100;
        if (d.hull > 0) fd.drones++;
      }
      row.fleets = fleets;
    }
    return row;
  }
}
