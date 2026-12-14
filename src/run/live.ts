// The run screen's view of a running game, built in the simulation worker (#7)
import type { Drone } from '../engine/drone.ts';
import type { GameEvent, Sim } from '../engine/sim.ts';
import type { DroneDetail, DroneRow, Flight, Tick, WorldView } from './protocol.ts';
import type { Scorer } from './score.ts';
import { roleOf, type RunStats } from './stats.ts';

const MAX_FLIGHTS = 300, MAX_ROWS = 300, MAX_EVENTS = 200, LOGS_KEPT = 40;

export function worldView(sim: Sim, fleets: string[] = ['Fleet']): WorldView {
  const { world } = sim;
  return {
    star: world.star, arrival: world.arrival, end: sim.end, fleets,
    bodies: world.bodies.map(b => ({ id: b.id, name: b.name, kind: b.kind, x: b.x, y: b.y, parent: b.parent,
      ores: b.deposits.map(d => d.ore) })),
  };
}

/** Builds ticks: what changed since the last one */
export class LiveView {
  private sim: Sim;
  private stats: RunStats;
  private sentRows = 0;
  private sentEvents = 0;
  /** Each drone's last few log lines */
  private logs = new Map<number, { time: number; text: string }[]>();
  inspecting: number | null = null;
  filter = '';

  private scorer: Scorer;

  constructor(sim: Sim, stats: RunStats, scorer: Scorer) { this.sim = sim; this.stats = stats; this.scorer = scorer; }

  log(drone: number, time: number, text: string): void {
    let list = this.logs.get(drone);
    if (!list) this.logs.set(drone, list = []);
    list.push({ time, text });
    if (list.length > LOGS_KEPT) list.shift();
  }

  tick(paused: boolean): Tick {
    const { sim, stats } = this;
    const here = new Map<number, number>(), stations = new Map<number, number>();
    const flights: Flight[] = [];
    let flying = 0;
    for (const d of sim.drones) {
      if (d.station) stations.set(d.place!, (stations.get(d.place!) ?? 0) + 1);
      else if (d.place !== null) here.set(d.place, (here.get(d.place) ?? 0) + 1);
      else if (d.destination !== null && d.from !== null) {
        flying++;
        if (flights.length < MAX_FLIGHTS) flights.push({ drone: d.id, role: roleOf(d.identity), fleet: d.fleet, from: d.from, to: d.destination,
          progress: Math.min(1, Math.max(0, (sim.time - d.departed) / Math.max(1, d.arrives - d.departed))) });
      }
    }
    const rows = stats.rows.slice(this.sentRows);
    this.sentRows = stats.rows.length;
    // Only the latest events, if very many came at once
    const events = sim.events.slice(Math.max(this.sentEvents, sim.events.length - MAX_EVENTS));
    this.sentEvents = sim.events.length;
    const f = this.filter.trim().toLowerCase();
    const { bodies } = sim.world;
    const placeOf = (d: Drone) => (bodies[d.place ?? d.destination ?? -1]?.name ?? '').toLowerCase();
    const matching = f ? sim.drones.filter(d => String(d.id) === f || d.identity.toLowerCase().includes(f) || d.doing.includes(f) || placeOf(d) === f)
      : sim.drones;
    const m = sim.market.stats;
    return {
      type: 'tick', time: sim.time, rows, current: stats.current(), roles: [...stats.roles],
      here: [...here], stations: [...stations], flights, flying, surveyed: [...sim.surveyed], events,
      totals: {
        drones: sim.drones.filter(d => d.hull > 0).length, launched: sim.stats.launched, trades: m.trades,
        volume: m.volume / 100, storms: sim.stats.storms, surveys: sim.stats.surveys, money: sim.moneySupply / 100,
      },
      table: matching.slice(0, MAX_ROWS).map(d => this.row(d)), tableTotal: matching.length,
      inspect: this.inspecting === null || !sim.drones[this.inspecting] ? null : this.detail(sim.drones[this.inspecting]),
      score: this.scorer.card(),
      paused,
    };
  }

  private row(d: Drone): DroneRow {
    const { bodies } = this.sim.world;
    const worn = d.modules.filter(x => x.type !== 'cargo pod');
    return {
      id: d.id, identity: d.identity, role: roleOf(d.identity), fleet: d.fleet,
      where: d.place !== null ? bodies[d.place].name : `→ ${bodies[d.destination ?? 0]?.name ?? '?'}`,
      doing: d.doing, hull: d.hull, credits: d.cents / 100,
      modules: worn.length ? worn.reduce((s, x) => s + x.condition, 0) / worn.length : null,
    };
  }

  private detail(d: Drone): DroneDetail {
    const { sim } = this;
    const events: GameEvent[] = [];
    for (let i = sim.events.length - 1; i >= 0 && events.length < 20; i--) if (sim.events[i].drone === d.id) events.push(sim.events[i]);
    return {
      ...this.row(d), fuel: d.fuel, hold: d.hold, holdUsed: d.holdUsed,
      modulesList: d.modules.map(x => ({ type: x.mk >= 2 ? `${x.type} II` : x.type, condition: x.condition })),
      cargo: Object.fromEntries(d.cargo),
      surveys: [...d.knowledge.values()].map(s => ({ place: sim.world.bodies[s.place].name, mine: s.maker === d.id })),
      record: sim.market.record(d.id),
      logs: [...(this.logs.get(d.id) ?? [])].reverse(),
      events,
    };
  }
}
