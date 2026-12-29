// Scoring (#8): milestones, each worth more the earlier it's reached, and
// records of how big, busy and varied the colony is. No browser code, so it
// runs in the simulation worker, the balance tool and tests.
import { GOODS, type Good } from '../engine/data.ts';
import type { Sim } from '../engine/sim.ts';
import type { DaySnapshot, DroneDay } from './history.ts';
import { tierOf, weighted, type DayRow, type RunStats } from './stats.ts';

/** A milestone reached at the very end of a run is still worth this share of its points */
export const LATE_SHARE = 0.25;
/** A game with no limit scores its milestones as if it were this many days long */
export const OPEN_SCORE_DAYS = 365;

interface MilestoneDef {
  id: string;
  name: string;
  /** Points if reached at the start of the run */
  points: number;
  /** Not in this version of the game yet: why */
  locked?: string;
  reached?: (s: Sim, working: number) => boolean;
}

const made = (s: Sim, kind: string): boolean =>
  Object.keys(s.stats.made).some(g => GOODS[g as Good]?.kind === kind && s.stats.made[g] > 0);

const population = (n: number, points: number): MilestoneDef =>
  ({ id: `drones-${n}`, name: `${n.toLocaleString('en')} working drones`, points, reached: (_s, w) => w >= n });

export const MILESTONES: readonly MilestoneDef[] = [
  { id: 'fuel', name: 'First fuel refined', points: 50, reached: s => (s.stats.made.fuel ?? 0) > 0 },
  { id: 'part', name: 'First part made', points: 50, reached: s => made(s, 'part') },
  { id: 'module', name: 'First module made', points: 50, reached: s => made(s, 'equipment') },
  { id: 'survey', name: 'First survey sold', points: 50, reached: s => s.market.stats.surveysSold > 0 },
  { id: 'drone', name: 'First new drone', points: 100, reached: s => s.stats.launched > 0 },
  population(10, 100),
  population(25, 150),
  population(100, 200),
  population(500, 250),
  population(1000, 300),
  { id: 'all-surveyed', name: 'Every body surveyed', points: 150, reached: s => s.surveyed.size === s.world.bodies.length },
  { id: 'station', name: 'First station', points: 100, reached: s => s.drones.some(d => d.station) },
  { id: 'mk2', name: 'First Mk II module working', points: 200,
    reached: s => s.drones.some(d => d.hull > 0 && d.modules.some(m => m.mk >= 2 && m.condition > 0)) },
  { id: 'mk3', name: 'First Mk III module working', points: 300,
    reached: s => s.drones.some(d => d.hull > 0 && d.modules.some(m => m.mk >= 3 && m.condition > 0)) },
  { id: 'big-hull', name: 'First big drone', points: 150, reached: s => s.drones.some(d => d.big) },
];

export interface MilestoneScore {
  id: string; name: string;
  /** Its points if reached at the start */
  max: number;
  /** Points it earned (0 until reached) */
  points: number;
  /** The game minute it was reached */
  time?: number;
  locked?: string;
}

export interface RecordScore {
  id: string; name: string;
  /** What it measures, for the scorecard */
  how: string;
  value: number;
  /** The value shown, with its unit */
  shown: string;
  points: number;
}

export interface Scorecard {
  total: number;
  milestones: MilestoneScore[];
  records: RecordScore[];
  /** The scorecard is final: the run is over */
  final: boolean;
  /** Each company's own line (#62), in deck order: what it has built, scored as the colony's records are */
  fleets?: FleetStanding[];
}

/** One company's standing (#22, #62) */
export interface FleetStanding {
  fleet: number;
  /** The day it arrived */
  arrived: number;
  /** Drones it started with */
  started: number;
  /** 1 for the leader; fleets with the same points share a place */
  place: number;
  points: number;
  records: RecordScore[];
}

/**
 * Most records score 100 points for each doubling: 100 × log2(1 + value / unit).
 * The unit is about what the starting fleet manages, so doubling the colony is
 * always worth the same, whether from 6 drones to 12 or from 500 to 1,000.
 */
const doubling = (value: number, unit: number): number => Math.round(100 * Math.log2(1 + Math.max(0, value) / unit));

const n = (v: number, digits = 0): string => v.toLocaleString('en', { maximumFractionDigits: digits });

/** A working drone: its hull isn't worn out and it has something to work with besides an engine (a station counts) */
export const isWorking = (d: Sim['drones'][number]): boolean => d.hull > 0 && d.modules.some(m => m.type !== 'engine');

/** Steady trade (#94): a day counts if the colony traded at least this share of its best week's daily pace so far */
export const STEADY_SHARE = 0.1;
/** Days in a month, for the units of the records over the whole game */
const MONTH = 30;

/** A company's figures for its standing */
interface Standing { f: number; working: number; credits: number; volume: number; output: number; tier: number }

/** Credits traded, goods made (weighted by tier) and days of steady trade over some day rows, the colony's and each company's (#94) */
export function totals(rows: DayRow[]): { volume: number; output: number; steady: number; fleetVolume: number[]; fleetOutput: number[] } {
  const s = { volume: 0, output: 0, steady: 0, fleetVolume: [] as number[], fleetOutput: [] as number[] };
  let bestWeek = 0;
  rows.forEach((r, i) => {
    s.volume += r.volume;
    s.output += weighted(r.made);
    let week = 0;
    for (let k = Math.max(0, i - 6); k <= i; k++) week += rows[k].volume;
    bestWeek = Math.max(bestWeek, week / Math.min(7, i + 1));
    if (r.volume > 0 && r.volume >= bestWeek * STEADY_SHARE) s.steady++;
    r.fleets?.forEach((fd, f) => {
      s.fleetVolume[f] = (s.fleetVolume[f] ?? 0) + fd.volume;
      s.fleetOutput[f] = (s.fleetOutput[f] ?? 0) + fd.output;
    });
  });
  return s;
}

export class Scorer {
  private sim: Sim;
  private stats: RunStats;
  private reached = new Map<string, number>();
  /**
   * Running totals over the whole game's finished days (#94): credits traded and goods made, the
   * colony's and each company's, and the days of steady trade. A stall stops them growing but
   * takes nothing away, and a long, busy game earns more than a short one
   */
  private counted = 0;
  private sum = { volume: 0, output: 0, steady: 0, bestWeek: 0, fleetVolume: [] as number[], fleetOutput: [] as number[] };
  private countedHour = -1;
  private working = 0;
  /** The length milestones are scored against: the run's, or OPEN_SCORE_DAYS with no limit (fixed at the start, so stopping a run changes no points) */
  private readonly horizon: number;

  constructor(sim: Sim, stats: RunStats) {
    this.sim = sim;
    this.stats = stats;
    this.horizon = Number.isFinite(sim.end) ? sim.end : OPEN_SCORE_DAYS * 1440;
  }

  /** Points a milestone earns if reached at game minute `time` */
  worth(points: number, time: number): number {
    const share = Math.min(1, Math.max(0, time / this.horizon));
    return Math.round(points * (1 - (1 - LATE_SHARE) * share));
  }

  /** Checks for milestones reached: call after each round */
  update(): void {
    const { sim } = this;
    // A drone starts working once it has fitted a work module: count about once a game hour
    const hour = Math.floor(sim.time / 60);
    if (hour !== this.countedHour) {
      this.countedHour = hour;
      this.working = this.countWorking();
    }
    for (const m of MILESTONES) {
      if (m.locked || this.reached.has(m.id) || !m.reached!(sim, this.working)) continue;
      this.reached.set(m.id, sim.time);
      sim.note('milestone', -1, `milestone: ${m.name.charAt(0).toLowerCase() + m.name.slice(1)} (+${this.worth(m.points, sim.time)} points)`);
    }
  }

  private countWorking(): number {
    let w = 0;
    for (const d of this.sim.drones) if (isWorking(d)) w++;
    return w;
  }

  /** The scorecard as it stands (final once the run is over) */
  card(): Scorecard {
    const { sim } = this;
    // Market volume, output and steady trade: over the whole game's finished days
    this.tally();
    const places = new Set<number>();
    for (const d of sim.drones) if (d.hull > 0 && d.place !== null) places.add(d.place);
    const fleets: Standing[] = [];
    for (let f = 0; f < sim.fleets; f++) {
      let working = 0, cents = 0;
      for (const d of sim.drones) if (d.fleet === f) { if (isWorking(d)) working++; cents += d.cents + (sim.launching.get(d.id) ?? 0); }
      fleets.push({ f, working, credits: cents / 100, volume: this.sum.fleetVolume[f] ?? 0, output: this.sum.fleetOutput[f] ?? 0,
        tier: tierOf(sim.stats.madeBy[f] ?? {}) });
    }
    return this.compose({ time: Infinity, working: this.countWorking(), volume: this.sum.volume, output: this.sum.output, steady: this.sum.steady,
      surveyed: sim.surveyed, reach: places.size, made: sim.stats.made, fleets, final: sim.over });
  }

  /**
   * The scorecard as it stood at the end of a past day (#99), from that day's
   * snapshot, the day rows up to it and when each body was first surveyed
   */
  cardAt(day: number, snap: DaySnapshot, surveyedAt: Map<number, number>): Scorecard {
    const { sim } = this, end = (day + 1) * 1440;
    const rows = this.stats.rows.slice(0, day + 1);
    const t = totals(rows);
    const made: Record<string, number> = {};
    for (const r of rows) for (const [g, n] of Object.entries(r.made)) made[g] = (made[g] ?? 0) + n;
    const working = (x: DroneDay) => x.hull > 0 && x.modules.some(([g]) => !g.startsWith('engine'));
    const places = new Set<number>();
    for (const x of snap.drones) if (x.hull > 0 && x.place !== null) places.add(x.place);
    const surveyed = new Set([...surveyedAt].filter(([, at]) => at < end).map(([b]) => b));
    const last = rows[rows.length - 1];
    const fleets: Standing[] = [];
    for (let f = 0; f < sim.fleets; f++) {
      if ((sim.companies[f].day ?? 0) > day) continue;       // not yet arrived
      let n = 0, cents = 0;
      for (const x of snap.drones) if (sim.drones[x.id].fleet === f) { if (working(x)) n++; cents += x.cents; }
      fleets.push({ f, working: n, credits: cents / 100, volume: t.fleetVolume[f] ?? 0, output: t.fleetOutput[f] ?? 0,
        tier: last?.fleets?.[f]?.tier ?? (sim.fleets === 1 ? tierOf(made) : 0) });
    }
    return this.compose({ time: end, working: snap.drones.filter(working).length, volume: t.volume, output: t.output, steady: t.steady,
      surveyed, reach: places.size, made, fleets, final: false });
  }

  /** A scorecard from the colony's figures: milestones reached before `time` count */
  private compose(v: { time: number; working: number; volume: number; output: number; steady: number; surveyed: Set<number>;
    reach: number; made: Record<string, number>; fleets: Standing[]; final: boolean }): Scorecard {
    const { sim } = this;
    const milestones: MilestoneScore[] = MILESTONES.map(m => {
      const at = this.reached.get(m.id);
      const time = at !== undefined && at < v.time ? at : undefined;
      return { id: m.id, name: m.name, max: m.points, points: time === undefined ? 0 : this.worth(m.points, time),
        ...(time === undefined ? {} : { time }), ...(m.locked ? { locked: m.locked } : {}) };
    });
    const { working, volume, output, steady } = v;
    const others = v.surveyed.size - (v.surveyed.has(sim.world.arrival) ? 1 : 0);
    const variety = Object.values(v.made).filter(k => k > 0).length;
    // Highest tier of goods made
    const tier = tierOf(v.made);
    const places = { size: v.reach };

    const records: RecordScore[] = [
      { id: 'population', name: 'Population', how: 'working drones now; 100 points each time the starting six double',
        value: working, shown: `${n(working)} ${working === 1 ? 'drone' : 'drones'}`, points: doubling(working, 6) },
      { id: 'volume', name: 'Market volume', how: 'credits traded over the whole game; 100 points a doubling of 3,000 (a month at 100 a day)',
        value: volume, shown: `${n(volume)} credits`, points: doubling(volume, 100 * MONTH) },
      { id: 'output', name: 'Output', how: 'goods made over the whole game, weighted by tier; 100 points a doubling of 1,500 (a month at 50 a day)',
        value: output, shown: `${n(output)} goods`, points: doubling(output, 50 * MONTH) },
      { id: 'steady', name: 'Steady trade', how: `days the colony traded at least a tenth of its best week's pace so far; 100 points a doubling of ${MONTH} days`,
        value: steady, shown: `${n(steady)} ${steady === 1 ? 'day' : 'days'}`, points: doubling(steady, MONTH) },
      { id: 'knowledge', name: 'Knowledge', how: 'bodies surveyed besides the arrival body; 100 points a doubling',
        value: others, shown: `${others} of ${sim.world.bodies.length - 1}`, points: doubling(others, 1) },
      { id: 'reach', name: 'Reach', how: 'bodies with a working drone; 100 points a doubling',
        value: places.size, shown: `${places.size} ${places.size === 1 ? 'body' : 'bodies'}`, points: doubling(places.size, 1) },
      { id: 'variety', name: 'Variety', how: 'kinds of goods made; 100 points a doubling of 3',
        value: variety, shown: `${variety} goods`, points: doubling(variety, 3) },
      { id: 'tech', name: 'Tech level', how: 'highest tier of goods made; 100 points a tier',
        value: tier, shown: `tier ${tier}`, points: 100 * tier },
    ];
    const total = milestones.reduce((a, m) => a + m.points, 0) + records.reduce((a, r) => a + r.points, 0);
    const card: Scorecard = { total, milestones, records, final: v.final };
    card.fleets = this.standings(v.fleets);
    return card;
  }

  /** Adds the days finished since the last call to the running totals */
  private tally(): void {
    const rows = this.stats.rows, s = this.sum;
    for (; this.counted < rows.length; this.counted++) {
      const i = this.counted, r = rows[i];
      s.volume += r.volume;
      s.output += weighted(r.made);
      // The best week so far (a week's daily average), and whether this day kept up a tenth of it
      let week = 0;
      for (let k = Math.max(0, i - 6); k <= i; k++) week += rows[k].volume;
      s.bestWeek = Math.max(s.bestWeek, week / Math.min(7, i + 1));
      if (r.volume > 0 && r.volume >= s.bestWeek * STEADY_SHARE) s.steady++;
      r.fleets?.forEach((fd, f) => {
        s.fleetVolume[f] = (s.fleetVolume[f] ?? 0) + fd.volume;
        s.fleetOutput[f] = (s.fleetOutput[f] ?? 0) + fd.output;
      });
    }
  }

  /**
   * Each company's standing: its working drones (100 points each time the
   * drones it started with double), the credits it holds, the credits it has
   * traded and the goods it has made over the whole game, and the highest
   * tier it has made, each scored as the colony's records are
   */
  private standings(list: Standing[]): FleetStanding[] {
    const { sim } = this;
    const out: FleetStanding[] = [];
    for (const { f, working, credits, volume, output, tier } of list) {
      const started = sim.companies[f].start === undefined ? sim.scenario.fleet.length : 1;
      const records: RecordScore[] = [
        { id: 'population', name: 'Population', how: `its working drones; 100 points each time the ${started === 1 ? 'drone it started with doubles' : `${started} drones it started with double`}`,
          value: working, shown: `${n(working)} ${working === 1 ? 'drone' : 'drones'}`, points: doubling(working, started) },
        { id: 'wealth', name: 'Wealth', how: 'credits its drones hold; 100 points a doubling of 1,000',
          value: credits, shown: `${n(credits)} credits`, points: doubling(credits, 1000) },
        { id: 'trade', name: 'Trade', how: 'credits its drones have traded over the whole game; 100 points a doubling of 1,500 (a month at 50 a day)',
          value: volume, shown: `${n(volume)} credits`, points: doubling(volume, 50 * MONTH) },
        { id: 'output', name: 'Output', how: 'goods its drones have made over the whole game, weighted by tier; 100 points a doubling of 750 (a month at 25 a day)',
          value: output, shown: `${n(output)} goods`, points: doubling(output, 25 * MONTH) },
        { id: 'tech', name: 'Tech level', how: 'highest tier of goods it has made; 100 points a tier',
          value: tier, shown: `tier ${tier}`, points: 100 * tier },
      ];
      out.push({ fleet: f, arrived: sim.companies[f].day ?? 0, started, place: 0, points: records.reduce((a, r) => a + r.points, 0), records });
    }
    for (const s of out) s.place = 1 + out.filter(o => o.points > s.points).length;
    return out;
  }
}
