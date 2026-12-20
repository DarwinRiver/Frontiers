// Scoring (#8): milestones, each worth more the earlier it's reached, and
// records of how big, busy and varied the colony is. No browser code, so it
// runs in the simulation worker, the balance tool and tests.
import { GOODS, type Good } from '../engine/data.ts';
import type { Sim } from '../engine/sim.ts';
import { weighted, type RunStats } from './stats.ts';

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

export class Scorer {
  private sim: Sim;
  private stats: RunStats;
  private reached = new Map<string, number>();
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
    const { sim, stats } = this;
    const milestones: MilestoneScore[] = MILESTONES.map(m => {
      const time = this.reached.get(m.id);
      return { id: m.id, name: m.name, max: m.points, points: time === undefined ? 0 : this.worth(m.points, time),
        ...(time === undefined ? {} : { time }), ...(m.locked ? { locked: m.locked } : {}) };
    });

    // Market volume and output: a day's average over the last tenth of the days so far
    const rows = stats.rows;
    const last = rows.slice(-Math.max(1, Math.ceil(rows.length / 10)));
    const avg = (f: (r: (typeof rows)[number]) => number) => last.length ? last.reduce((a, r) => a + f(r), 0) / last.length : 0;
    const volume = avg(r => r.volume);
    const output = avg(r => weighted(r.made));

    const working = this.countWorking();
    const places = new Set<number>();
    for (const d of sim.drones) if (d.hull > 0 && d.place !== null) places.add(d.place);
    const others = sim.surveyed.size - (sim.surveyed.has(sim.world.arrival) ? 1 : 0);
    const variety = Object.values(sim.stats.made).filter(k => k > 0).length;
    // Highest tier of goods made
    const tier = Math.max(0, ...Object.keys(sim.stats.made).filter(g => sim.stats.made[g] > 0).map(g => GOODS[g as Good]?.tier ?? 1));

    const records: RecordScore[] = [
      { id: 'population', name: 'Population', how: 'working drones now; 100 points each time the starting six double',
        value: working, shown: `${n(working)} drones`, points: doubling(working, 6) },
      { id: 'volume', name: 'Market volume', how: 'credits traded a day, over the last tenth of the run; 100 points a doubling of 100',
        value: volume, shown: `${n(volume)} credits a day`, points: doubling(volume, 100) },
      { id: 'output', name: 'Output', how: 'goods made a day, weighted by tier, over the last tenth of the run; 100 points a doubling of 50',
        value: output, shown: `${n(output)} a day`, points: doubling(output, 50) },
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
    const card: Scorecard = { total, milestones, records, final: sim.over };
    card.fleets = this.standings(last);
    return card;
  }

  /**
   * Each company's standing: its working drones (100 points each time the
   * drones it started with double), the credits it holds, the credits it
   * trades and the goods it makes a day (over the last tenth of the run), and
   * the highest tier it has made, each scored as the colony's records are
   */
  private standings(last: RunStats['rows']): FleetStanding[] {
    const { sim } = this;
    const out: FleetStanding[] = [];
    for (let f = 0; f < sim.fleets; f++) {
      let working = 0, cents = 0;
      for (const d of sim.drones) if (d.fleet === f) { if (isWorking(d)) working++; cents += d.cents + (sim.launching.get(d.id) ?? 0); }
      const credits = cents / 100;
      const started = sim.companies[f].start === undefined ? sim.scenario.fleet.length : 1;
      const avg = (pick: (fd: NonNullable<RunStats['rows'][number]['fleets']>[number]) => number) =>
        last.length ? last.reduce((a, r) => a + (r.fleets?.[f] ? pick(r.fleets[f]) : 0), 0) / last.length : 0;
      const volume = avg(fd => fd.volume), output = avg(fd => fd.output);
      const made = sim.stats.madeBy[f] ?? {};
      const tier = Math.max(0, ...Object.keys(made).filter(g => made[g] > 0).map(g => GOODS[g as Good]?.tier ?? 1));
      const records: RecordScore[] = [
        { id: 'population', name: 'Population', how: `its working drones; 100 points each time the ${started === 1 ? 'drone it started with doubles' : `${started} drones it started with double`}`,
          value: working, shown: `${n(working)} drones`, points: doubling(working, started) },
        { id: 'wealth', name: 'Wealth', how: 'credits its drones hold; 100 points a doubling of 1,000',
          value: credits, shown: `${n(credits)} credits`, points: doubling(credits, 1000) },
        { id: 'trade', name: 'Trade', how: 'credits its drones trade a day, over the last tenth of the run; 100 points a doubling of 50',
          value: volume, shown: `${n(volume)} credits a day`, points: doubling(volume, 50) },
        { id: 'output', name: 'Output', how: 'goods its drones make a day, weighted by tier, over the last tenth of the run; 100 points a doubling of 25',
          value: output, shown: `${n(output)} a day`, points: doubling(output, 25) },
        { id: 'tech', name: 'Tech level', how: 'highest tier of goods it has made; 100 points a tier',
          value: tier, shown: `tier ${tier}`, points: 100 * tier },
      ];
      out.push({ fleet: f, arrived: sim.companies[f].day ?? 0, started, place: 0, points: records.reduce((a, r) => a + r.points, 0), records });
    }
    for (const s of out) s.place = 1 + out.filter(o => o.points > s.points).length;
    return out;
  }
}
