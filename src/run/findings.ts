// "What went wrong" (#25): scans the run's history for the usual reasons a
// colony stalls, and points to the day and the drones, goods or places
// involved, so a player knows where to look and what to change.
//
// Each finding is a likely cause, not a verdict: the explorers show the
// detail. They are worked out from the days that have ended.
import type { Need } from '../cards/helps.ts';
import type { Sim } from '../engine/sim.ts';
import type { History, WaitQuery } from './history.ts';
import { roleOf, type DayRow } from './stats.ts';

export type Severity = 'serious' | 'warning' | 'note';

/** Where in the run screen a finding points */
export type Link =
  | { kind: 'day'; day: number }
  | { kind: 'drone'; drone: number; day?: number }
  | { kind: 'market'; place: number; good: string; day?: number }
  | { kind: 'role'; role: string }
  | { kind: 'waits'; query: WaitQuery }
  | { kind: 'company'; fleet: number }
  /** The library's companies that help with this (#127) */
  | { kind: 'library'; need: Need; good?: string };

export interface Finding {
  id: string;
  severity: Severity;
  /** The day it started (0-based) */
  day: number;
  title: string;
  detail: string;
  links: Link[];
}

const ORDER: Record<Severity, number> = { serious: 0, warning: 1, note: 2 };
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const dayName = (d: number) => `Day ${d + 1}`;

/** Every finding for the days that have ended, most serious first */
export function findings(sim: Sim, history: History, rows: DayRow[], names: string[] = []): Finding[] {
  const days = history.days.length;
  if (days < 3) return [];
  const out: Finding[] = [];
  const place = (p: number) => sim.world.bodies[p].name;
  const role = (id: number) => roleOf(sim.drones[id].identity);

  // ---- Trade collapsed: the last days' trading far below its best week ----
  {
    const week = (i: number) => rows.slice(Math.max(0, i - 6), i + 1).reduce((a, r) => a + r.trades, 0) / Math.min(7, i + 1);
    let best = 0, bestDay = 0;
    for (let i = 0; i < rows.length; i++) if (week(i) > best) { best = week(i); bestDay = i; }
    const recent = rows.slice(-3).reduce((a, r) => a + r.trades, 0) / Math.min(3, rows.length);
    if (best >= 5 && recent <= best * 0.25 && rows.length - bestDay > 3) {
      // The first day after the best week from which it stayed low
      let from = rows.length - 1;
      while (from > bestDay && rows[from - 1].trades <= best * 0.4) from--;
      out.push({ id: 'trade', severity: recent < 1 ? 'serious' : 'warning', day: from,
        title: recent < 1 ? `Trade stopped from ${dayName(from)}` : `Trade fell by ${Math.round((1 - recent / best) * 100)}% from ${dayName(from)}`,
        detail: `At its best (the week to ${dayName(bestDay)}) the colony made ${best.toFixed(0)} trades a day; over the last days, ${recent.toFixed(1)}. The findings below are the likely reasons.`,
        links: [{ kind: 'day', day: from }] });
    }
  }

  // ---- Full holds: drones that can't buy or make anything more ----
  {
    const fullOn = (d: number) => history.days[d].drones.filter(x => x.hold > 0 && x.hull > 0 && x.holdUsed >= x.hold * 0.9 && !sim.drones[x.id].station);
    const last = fullOn(days - 1);
    if (last.length >= 2) {
      let from = days - 1;
      while (from > 0 && fullOn(from - 1).length >= Math.max(2, last.length / 2)) from--;
      const roles = new Map<string, number>(), goods = new Map<string, number>();
      for (const x of last) {
        roles.set(role(x.id), (roles.get(role(x.id)) ?? 0) + 1);
        for (const [g, n] of x.cargo) goods.set(g, (goods.get(g) ?? 0) + n);
      }
      const top = [...goods].sort((a, b) => b[1] - a[1]).slice(0, 3);
      const home = last[0].place ?? sim.world.arrival;
      const working = history.days[days - 1].drones.filter(x => x.hull > 0).length;
      out.push({ id: 'full', severity: last.length >= working / 4 ? 'serious' : 'warning', day: from,
        title: `${plural(last.length, 'drone')} with full holds`,
        detail: `${[...roles].map(([r, n]) => plural(n, r)).join(', ')} were left with their holds at least 90% full, mostly with ${top.map(([g, n]) => `${g} (${Math.round(n)})`).join(', ')}. ` +
          'A drone with a full hold can\'t buy or make anything. Selling what doesn\'t sell for less, making only what is wanted, or scrapping can make room.',
        links: [{ kind: 'drone', drone: last[0].id, day: days - 1 }, ...top.slice(0, 2).map(([g]) => ({ kind: 'market' as const, place: home, good: g })), { kind: 'day', day: from },
          { kind: 'waits', query: { kind: 'resource', good: top[0][0] } }] });
    }
  }

  // ---- Markets stuck: wanted but never offered, offered but never sold, buyers and sellers waiting ----
  {
    type Run = { place: number; good: string; from: number; length: number; units: number };
    const wanted: Run[] = [], unsold: Run[] = [], crossed: Run[] = [], standoff: (Run & { bid: number; ask: number })[] = [];
    for (const { place: p, good } of history.markets()) {
      const series = history.market(p, good).slice(0, days);
      const longest = (test: (i: number) => boolean, units: (i: number) => number): Run | null => {
        let best: Run | null = null;
        for (let i = 0; i < series.length;) {
          if (!test(i)) { i++; continue; }
          let j = i, u = 0;
          while (j < series.length && test(j)) { u = Math.max(u, units(j)); j++; }
          if (!best || j - i > best.length) best = { place: p, good, from: i, length: j - i, units: u };
          i = j;
        }
        return best;
      };
      const w = longest(i => (series[i].wanted ?? 0) > 0 && (series[i].offered ?? 0) === 0, i => series[i].wanted ?? 0);
      if (w && w.length >= 3) wanted.push(w);
      const u = longest(i => (series[i].offered ?? 0) > 0 && series[i].units === 0, i => series[i].offered ?? 0);
      if (u && u.length >= 5) unsold.push(u);
      const c = longest(i => series[i].bid !== undefined && series[i].ask !== undefined && series[i].bid! >= series[i].ask!, () => 0);
      if (c && c.length >= 2) crossed.push(c);
      // A standoff (#94): a buyer and a seller both there, the bid under the ask, and nothing traded
      const s = longest(i => series[i].bid !== undefined && series[i].ask !== undefined && series[i].bid! < series[i].ask! && series[i].units === 0,
        i => series[i].offered ?? 0);
      if (s && s.length >= 5) {
        const span = series.slice(s.from, s.from + s.length);
        standoff.push({ ...s, bid: span.reduce((m, x) => Math.max(m, x.bid!), -Infinity), ask: span.reduce((m, x) => Math.min(m, x.ask!), Infinity) });
      }
    }
    // One run a good (the longest, wherever it was): the lists below name each good once
    const oncePerGood = <T extends Run>(runs: T[]): T[] => runs.filter((r, i) => runs.findIndex(x => x.good === r.good) === i);
    const byLength = (a: Run, b: Run) => b.length - a.length || b.units - a.units;
    wanted.sort(byLength); unsold.sort(byLength); crossed.sort(byLength); standoff.sort(byLength);
    wanted.splice(0, wanted.length, ...oncePerGood(wanted));
    unsold.splice(0, unsold.length, ...oncePerGood(unsold));
    standoff.splice(0, standoff.length, ...oncePerGood(standoff));
    if (standoff.length) {
      const s = standoff[0];
      // Where the money was meanwhile: the share the richest few drones held at the standoff's end
      const at = history.days[Math.min(days - 1, s.from + s.length - 1)];
      const held = at.drones.map(x => x.cents).sort((a, b) => b - a), all = held.reduce((a, b) => a + b, 0);
      const few = held.slice(0, 3).reduce((a, b) => a + b, 0);
      out.push({ id: 'standoff', severity: s.length >= days / 3 ? 'serious' : 'warning', day: s.from,
        title: `Price standoff over ${s.good} for ${plural(s.length, 'day')}`,
        detail: `From ${dayName(s.from)}, buyers at ${place(s.place)} bid at most ${s.bid.toFixed(2)} for ${s.good} while sellers asked at least ${s.ask.toFixed(2)}, and none traded.` +
          (standoff.length > 1 ? ` Also in a standoff: ${standoff.slice(1, 4).map(x => `${x.good} (${plural(x.length, 'day')})`).join(', ')}.` : '') +
          (all > 0 ? ` Meanwhile the three richest drones held ${Math.round(100 * few / all)}% of the money.` : '') +
          ' Neither side moves on its own: a seller that lowers its price after days without a sale (what it holds is already made), or a buyer that pays more when it is short, ends it.',
        links: [{ kind: 'market', place: s.place, good: s.good, day: s.from }, ...standoff.slice(1, 3).map(x => ({ kind: 'market' as const, place: x.place, good: x.good })),
          { kind: 'waits', query: { kind: 'offer', good: s.good, place: s.place } }] });
    }
    if (wanted.length) {
      const w = wanted[0];
      out.push({ id: 'wanted', severity: w.length >= days / 3 ? 'serious' : 'warning', day: w.from,
        title: `${w.good} wanted but not offered for ${plural(w.length, 'day')}`,
        detail: `From ${dayName(w.from)}, drones at ${place(w.place)} bid for up to ${Math.round(w.units)} ${w.good}, and none was offered.` +
          (wanted.length > 1 ? ` Also wanted and not offered: ${wanted.slice(1, 4).map(x => `${x.good} (${plural(x.length, 'day')})`).join(', ')}.` : '') +
          ' Something upstream isn\'t making it, or a maker can\'t get its inputs.',
        links: [{ kind: 'market', place: w.place, good: w.good, day: w.from }, ...wanted.slice(1, 3).map(x => ({ kind: 'market' as const, place: x.place, good: x.good })),
          { kind: 'waits', query: { kind: 'bid', good: w.good, place: w.place } },
          { kind: 'library', need: 'wanted', good: w.good },
          // Unsold somewhere else while wanted here: a hauler would help too
          ...(unsold.some(u => u.good === w.good && u.place !== w.place) ? [{ kind: 'library' as const, need: 'stranded' as const }] : [])] });
    }
    if (unsold.length) {
      const u = unsold[0];
      out.push({ id: 'unsold', severity: u.length >= days / 3 ? 'warning' : 'note', day: u.from,
        title: `${u.good} offered but not sold for ${plural(u.length, 'day')}`,
        detail: `From ${dayName(u.from)}, up to ${Math.round(u.units)} ${u.good} sat on offer at ${place(u.place)} with no buyer.` +
          (unsold.length > 1 ? ` Also unsold: ${unsold.slice(1, 4).map(x => `${x.good} (${plural(x.length, 'day')})`).join(', ')}.` : '') +
          ' Either it costs more than buyers will pay, or more is made than is used.',
        links: [{ kind: 'market', place: u.place, good: u.good, day: u.from }, ...unsold.slice(1, 3).map(x => ({ kind: 'market' as const, place: x.place, good: x.good })),
          { kind: 'waits', query: { kind: 'offer', good: u.good, place: u.place } },
          { kind: 'library', need: 'unsold', good: u.good },
          ...(wanted.some(w => w.good === u.good && w.place !== u.place) ? [{ kind: 'library' as const, need: 'stranded' as const }] : [])] });
    }
    if (crossed.length) {
      const c = crossed[0];
      out.push({ id: 'crossed', severity: 'note', day: c.from,
        title: `Buyers and sellers of ${c.good} waited at matching prices`,
        detail: `On ${plural(c.length, 'day')} from ${dayName(c.from)}, the best bid for ${c.good} at ${place(c.place)} was at or above the best ask at the end of the day. ` +
          'Orders fill only when a drone buys or sells: a buyer that posts a bid and waits won\'t take an offer already there.',
        links: [{ kind: 'market', place: c.place, good: c.good, day: c.from }] });
    }
  }

  // ---- Ore running out where the colony mines ----
  {
    const start = history.days[0].reserves, end = history.days[days - 1].reserves;
    for (let i = 0; i < end.length; i++) {
      const [body, ore, left] = end[i];
      const max = sim.world.bodies[body].deposits.find(x => x.ore === ore)?.max ?? start[i][2];
      if (!sim.surveyed.has(body) || max <= 0 || left > max * 0.1 || start[i][2] - left < max * 0.5) continue;
      let from = 0;
      while (from < days - 1 && history.days[from].reserves[i][2] > max * 0.1) from++;
      out.push({ id: `ore-${body}-${ore}`, severity: 'warning', day: from,
        title: `${ore} at ${place(body)} ran low on ${dayName(from)}`,
        detail: `Of ${Math.round(max)} ${ore}, ${Math.round(left)} is left. Deposits refill slowly: mining has to move to other bodies, which needs surveys (bought or made) and engines that last the trip.`,
        links: [{ kind: 'market', place: sim.world.arrival, good: ore, day: from }, { kind: 'day', day: from }, { kind: 'waits', query: { kind: 'deposit', good: ore } }] });
    }
  }

  // ---- Money held by few ----
  {
    const snap = history.days[days - 1].drones;
    const total = snap.reduce((a, x) => a + x.cents, 0);
    const working = snap.filter(x => x.hull > 0).length;
    if (total > 0 && working >= 8) {
      const sorted = [...snap].sort((a, b) => b.cents - a.cents);
      const few = Math.max(1, Math.round(snap.length / 10));
      const share = sorted.slice(0, few).reduce((a, x) => a + x.cents, 0) / total;
      if (share >= 0.5) {
        const roles = new Map<string, number>();
        for (const x of sorted.slice(0, few)) roles.set(role(x.id), (roles.get(role(x.id)) ?? 0) + 1);
        out.push({ id: 'money', severity: share >= 0.7 ? 'serious' : 'warning', day: days - 1,
          title: `${plural(few, 'drone')} ${few === 1 ? 'holds' : 'hold'} ${Math.round(share * 100)}% of the money`,
          detail: `The richest tenth of the drones (${[...roles].map(([r, n]) => plural(n, r)).join(', ')}) hold most of the colony's fixed money supply, so the rest can't buy. Money that isn't spent on inputs, wages for others' work or new drones stops the economy.`,
          links: sorted.slice(0, 2).map(x => ({ kind: 'drone' as const, drone: x.id })) });
      }
    }
  }

  // ---- Drones stuck or idle with money: the last few days ----
  {
    const from = Math.max(0, days - 5) * 1440, to = days * 1440;
    const stuck: { id: number; share: number }[] = [];
    let idleCents = 0;
    const snap = history.days[days - 1].drones;
    for (const x of snap) {
      if (x.hull <= 0 || sim.drones[x.id].station) continue;
      const t = history.timeIn(x.id, from, to);
      const all = Object.values(t).reduce((a, m) => a + m!, 0);
      if (!all) continue;
      if ((t.stuck ?? 0) / all >= 0.5) stuck.push({ id: x.id, share: (t.stuck ?? 0) / all });
      if ((t.idle ?? 0) / all >= 0.95) idleCents += x.cents;
    }
    if (stuck.length) {
      stuck.sort((a, b) => b.share - a.share);
      const roles = new Map<string, number>();
      for (const s of stuck) roles.set(role(s.id), (roles.get(role(s.id)) ?? 0) + 1);
      const top = [...roles].sort((a, b) => b[1] - a[1])[0][0];
      out.push({ id: 'stuck', severity: stuck.length >= snap.length / 4 ? 'serious' : 'warning', day: Math.max(0, days - 5),
        title: `${plural(stuck.length, 'drone')} stuck most of the last days`,
        detail: `${[...roles].map(([r, n]) => plural(n, r)).join(', ')} spent over half their time on failed actions or waiting with full holds. The drone explorer shows when each got stuck; its log and failed actions say why.`,
        links: [...stuck.slice(0, 2).map(s => ({ kind: 'drone' as const, drone: s.id })), { kind: 'role', role: top }, { kind: 'waits', query: { kind: 'drone', role: top } }] });
    }
    const total = sim.moneySupply;
    if (idleCents >= total * 0.3) {
      out.push({ id: 'idle-money', severity: 'warning', day: Math.max(0, days - 5),
        title: `Idle drones hold ${Math.round(idleCents / total * 100)}% of the money`,
        detail: 'Drones that did nothing over the last days hold this much of the colony\'s credits. Waiting for a price that never comes takes their money out of the economy.',
        links: [{ kind: 'day', day: days - 1 }] });
    }
  }

  // ---- The colony's makers: only an assembler makes modules and hull kits ----
  {
    const working = (x: { hull: number }) => x.hull > 0;
    const assemblers = (snap: typeof history.days[number]) =>
      snap.drones.filter(working).flatMap(x => x.modules.filter(([g]) => g.split(' ')[0] === 'assembler').map(([, c]) => ({ id: x.id, c })));
    const live = (snap: typeof history.days[number]) => assemblers(snap).filter(a => a.c > 0);
    const end = history.days[days - 1];
    // The first day from which no assembler module had any life left
    let from = -1;
    for (let i = days - 1; i >= 0 && live(history.days[i]).length === 0; i--) from = i;
    // A colony that never had an assembler (a lesson's lone miner, say) isn't missing one: it never meant to make modules
    const everHad = history.days.some(snap => snap.drones.some(x => x.modules.some(([g]) => g.split(' ')[0] === 'assembler')));
    if (!everHad) { /* nothing to say */ }
    else if (from >= 0) {
      const worn = assemblers(end);
      out.push({ id: 'no-assembler', severity: 'serious', day: from,
        title: `No working assembler module from ${dayName(from)}`,
        detail: 'Only an assembler makes modules and hull kits, and only an assembler makes another assembler: from this day no module or hull kit could be made again, so worn modules couldn\'t be replaced and no drone launched. Make a spare assembler before the last one wears out.',
        links: [...worn.slice(0, 2).map(a => ({ kind: 'drone' as const, drone: a.id, day: from })), { kind: 'library', need: 'no assembler' }] });
    } else {
      const left = live(end);
      if (left.length === 1 && left[0].c < 0.3) {
        out.push({ id: 'last-assembler', severity: 'warning', day: days - 1,
          title: `Only one working assembler module, at ${left[0].c.toFixed(2)}`,
          detail: 'Only an assembler makes modules and hull kits, and only an assembler makes another assembler. When this one wears out, no module or hull kit can be made again.',
          links: [{ kind: 'drone', drone: left[0].id }, { kind: 'library', need: 'no assembler' }] });
      }
    }
    // Drones with nothing to work with: new drones start with empty slots and buy their own modules
    const empty = end.drones.filter(x => working(x) && !x.modules.some(([g]) => !g.startsWith('engine')));
    if (empty.length >= 2) {
      const roles = new Map<string, number>();
      for (const x of empty) roles.set(role(x.id), (roles.get(role(x.id)) ?? 0) + 1);
      out.push({ id: 'empty', severity: empty.length >= end.drones.filter(working).length / 4 ? 'serious' : 'warning', day: days - 1,
        title: `${plural(empty.length, 'drone')} with nothing to work with`,
        detail: `${[...roles].map(([r, n]) => plural(n, r)).join(', ')} were left with no module besides an engine, so they can't mine, make or carry anything. A new drone starts with empty slots and must buy its modules: someone has to make and offer them, and it needs the credits to pay.`,
        links: [...roles.keys()].slice(0, 2).map(r => ({ kind: 'role' as const, role: r })) });
    }
  }

  // ---- Programs that stopped, and worn-out drones ----
  {
    const stopped = sim.events.filter(e => e.kind === 'stopped' && e.time < days * 1440);
    if (stopped.length) {
      const first = stopped[0];
      out.push({ id: 'stopped', severity: 'serious', day: Math.floor(first.time / 1440),
        title: `${plural(stopped.length, 'drone')} stopped by a mistake in the program`,
        detail: `The first: ${first.text}. A stopped drone does nothing more for the rest of the run.`,
        links: stopped.slice(0, 2).map(e => ({ kind: 'drone' as const, drone: e.drone, day: Math.floor(e.time / 1440) })) });
    }
    const snap = history.days[days - 1].drones;
    const worn = snap.filter(x => x.hull <= 0);
    if (worn.length && worn.length >= snap.length / 5) {
      out.push({ id: 'worn', severity: 'warning', day: days - 1,
        title: `${plural(worn.length, 'drone')} worn out`,
        detail: 'Hulls wear as drones work and can\'t be repaired: a fleet has to launch successors (and hand on their credits) to keep going.',
        links: worn.slice(0, 2).map(x => ({ kind: 'drone' as const, drone: x.id })) });
    }
  }

  // ---- Companies in trouble (#62): one finding for each kind, naming every company it applies to ----
  if (sim.fleets > 1) {
    const name = (f: number) => names[f] ?? `company ${f + 1}`;
    const list = (fs: number[]) => fs.length <= 3 ? fs.map(name).join(', ').replace(/, ([^,]*)$/, ' and $1') : `${fs.slice(0, 3).map(name).join(', ')} and ${fs.length - 3} more`;
    const arrived = (f: number) => sim.companies[f].day ?? 0;
    const at = (d: number, f: number) => rows[d]?.fleets?.[f];
    const end = rows.length - 1;
    const gone: { f: number; day: number }[] = [], silent: number[] = [], quiet: { f: number; day: number }[] = [], small: number[] = [];
    for (let f = 0; f < sim.fleets; f++) {
      const from = arrived(f);
      if (end - from < 3) continue;
      const span = rows.slice(from).map(r => r.fleets?.[f]);
      const peak = span.reduce((m, x) => Math.max(m, x?.drones ?? 0), 0);
      if (peak > 0 && (at(end, f)?.drones ?? 0) === 0) {
        let d = end;
        while (d > from && (at(d - 1, f)?.drones ?? 0) === 0) d--;
        gone.push({ f, day: d });
        continue;
      }
      const traded = span.reduce((a, x) => a + (x?.volume ?? 0), 0);
      if (traded === 0) { silent.push(f); continue; }
      if (end - from >= 10 && rows.slice(-5).every(r => (r.fleets?.[f]?.volume ?? 0) === 0)) {
        let d = end;
        while (d > from && (at(d - 1, f)?.volume ?? 0) === 0) d--;
        quiet.push({ f, day: d });
      }
      if (end - from >= 30 && peak <= 1) small.push(f);
    }
    if (gone.length) out.push({ id: 'company-gone', severity: 'serious', day: Math.min(...gone.map(g => g.day)),
      title: `${list(gone.map(g => g.f))} ${gone.length === 1 ? 'has' : 'have'} no working drones left`,
      detail: `${gone.map(g => `${name(g.f)} from ${dayName(g.day)}`).join('; ')}. Without a working drone a company's program has nothing to run: its drones wore out or never fitted a module besides an engine, and none launched a successor.`,
      links: gone.slice(0, 2).flatMap(g => [{ kind: 'company' as const, fleet: g.f }, { kind: 'day' as const, day: g.day }]) });
    if (silent.length) out.push({ id: 'company-silent', severity: 'warning', day: Math.min(...silent.map(arrived)),
      title: `${list(silent)} never traded`,
      detail: `Since ${silent.length === 1 ? 'it' : 'they'} arrived, no drone of ${silent.length === 1 ? 'this company' : 'these companies'} has bought or sold anything. A company grows only by trading: its card may be waiting for prices it never sees, or for goods no one in this deck makes.`,
      links: silent.slice(0, 3).map(f => ({ kind: 'company' as const, fleet: f })) });
    if (quiet.length) out.push({ id: 'company-quiet', severity: 'warning', day: Math.min(...quiet.map(q => q.day)),
      title: `${list(quiet.map(q => q.f))} stopped trading`,
      detail: `${quiet.map(q => `${name(q.f)} from ${dayName(q.day)}`).join('; ')}: no trades for at least the last five days, after trading earlier.`,
      links: quiet.slice(0, 2).flatMap(q => [{ kind: 'company' as const, fleet: q.f }, { kind: 'day' as const, day: q.day }]) });
    // One company holding most of the money: the others can't buy from it, or sell to each other
    const held = Array.from({ length: sim.fleets }, (_, f) => at(end, f)?.money ?? 0);
    const total = held.reduce((x, y) => x + y, 0);
    const richest = held.indexOf(Math.max(...held));
    if (total > 0 && sim.fleets >= 3 && held[richest] / total >= 0.6) {
      let d = end;
      while (d > 0 && (rows[d - 1]?.fleets?.[richest]?.money ?? 0) / Math.max(1, rows[d - 1].fleets!.reduce((x, y) => x + y.money, 0)) >= 0.5) d--;
      out.push({ id: 'company-money', severity: held[richest] / total >= 0.75 ? 'serious' : 'warning', day: d,
        title: `${name(richest)} holds ${Math.round(held[richest] / total * 100)}% of the money`,
        detail: `Since ${dayName(d)} one company has held over half of the colony's credits, so the companies it buys from are too poor to buy their own inputs. Credits only work while they move: a company that earns more than it spends should spend its surplus, by growing, replacing worn modules early, upgrading, or selling for less. The Specialist card's SPENDING notes show one way.`,
        links: [{ kind: 'company', fleet: richest }, { kind: 'day', day: d }] });
    }
    if (small.length) out.push({ id: 'company-small', severity: 'note', day: end,
      title: `${list(small)} never grew past one drone`,
      detail: 'A company grows by launching drones from hull kits it buys; one that never does stays as small as it arrived.',
      links: small.slice(0, 3).map(f => ({ kind: 'company' as const, fleet: f })) });
  }

  // Trade stopping is the headline; the rest are its likely causes
  return out.sort((a, b) => +(b.id === 'trade') - +(a.id === 'trade') || ORDER[a.severity] - ORDER[b.severity] || a.day - b.day);
}
