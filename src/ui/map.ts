// The system map (#7), after Ex Machinis's live map (live-map.blade.php):
// the star, orbits, every body, the drones at each as dots around it, and
// flights under way as bowed dashed lines with the drone partway along.
// Bodies nobody has surveyed are drawn dim. It zooms to the colony or shows
// the whole system.
import type { BodyInfo, Tick, WorldView } from '../run/protocol.ts';
import { FLEET_COLOURS, el, tip, type TipLine } from './charts.ts';

const KIND_COLOUR: Record<string, string> = {
  'rocky planet': '#b08968', 'gas giant': '#c9a36b', 'rocky moon': '#9a8f86', 'icy moon': '#9ad1e6',
  'metallic asteroid': '#8a93ad', 'carbonaceous asteroid': '#7d7268', comet: '#a8e0ff',
};

export interface MapState { whole: boolean; picked: number | null }

/** Where each body is drawn: moons pushed out from their planets so they can be seen */
function layout(world: WorldView, side: number): Map<number, { x: number; y: number }> {
  const at = new Map<number, { x: number; y: number }>();
  for (const b of world.bodies) at.set(b.id, { x: b.x, y: b.y });
  for (const b of world.bodies) {
    if (b.parent === undefined) continue;
    const p = world.bodies[b.parent];
    const dx = b.x - p.x, dy = b.y - p.y, d = Math.hypot(dx, dy) || 1;
    const sep = side * 0.035;
    at.set(b.id, { x: p.x + dx / d * sep, y: p.y + dy / d * sep });
  }
  return at;
}

const radius = (b: BodyInfo) => b.kind === 'gas giant' ? 1.6 : b.kind === 'rocky planet' ? 1.15 : b.kind.includes('moon') ? 0.7 : 0.8;

export function drawMap(box: HTMLElement, world: WorldView, t: Tick | null, state: MapState, onPick: (id: number | null) => void): void {
  const here = new Map(t?.here ?? []), stations = new Map(t?.stations ?? []);
  const surveyed = new Set(t?.surveyed ?? [world.arrival]);
  // The view: the whole system, or the places the colony uses (with drones, or surveyed), padded
  const focus = state.whole ? world.bodies
    : world.bodies.filter(b => here.has(b.id) || stations.has(b.id) || surveyed.has(b.id) || b.id === world.arrival
      || (t?.flights ?? []).some(f => f.to === b.id || f.from === b.id));
  const xs = focus.map(b => b.x), ys = focus.map(b => b.y);
  if (state.whole) { xs.push(0); ys.push(0); }
  const pad = state.whole ? 0.6 : 0.5;
  let x0 = Math.min(...xs) - pad, x1 = Math.max(...xs) + pad, y0 = Math.min(...ys) - pad, y1 = Math.max(...ys) + pad;
  const side = Math.max(x1 - x0, y1 - y0, 2);
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  x0 = cx - side / 2; y0 = cy - side / 2;
  const k = side / 100;              // one percent of the view: sizes scale with the zoom
  const at = layout(world, side);

  box.replaceChildren();
  const svg = el('svg', { class: 'live-map', viewBox: `${x0} ${y0} ${side} ${side}`, role: 'img',
    'aria-label': `The ${world.star} system: ${t?.totals.drones ?? 0} drones, ${t?.flying ?? 0} in flight` }, box);
  svg.addEventListener('click', () => onPick(null));
  // Orbits, then the star
  for (const b of world.bodies) if (b.parent === undefined && b.kind !== 'comet')
    el('circle', { class: 'orbit', cx: 0, cy: 0, r: Math.hypot(b.x, b.y), 'stroke-width': 0.15 * k }, svg);
  el('circle', { cx: 0, cy: 0, r: 2 * k, fill: '#ffd27a' }, svg);

  // Flights under way, bowed a little so two ways between a pair don't overlap, with the drone partway along
  const fg = el('g', { class: 'flights' }, svg);
  for (const f of t?.flights ?? []) {
    const a = at.get(f.from)!, b = at.get(f.to)!;
    const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2, dx = b.x - a.x, dy = b.y - a.y;
    const qx = mx - dy * 0.18, qy = my + dx * 0.18;
    el('path', { class: 'flight', d: `M${a.x},${a.y} Q${qx},${qy} ${b.x},${b.y}`, 'stroke-width': 0.3 * k,
      'stroke-dasharray': `${0.5 * k} ${1.2 * k}` }, fg);
    const u = f.progress, v = 1 - u;
    const px = v * v * a.x + 2 * v * u * qx + u * u * b.x, py = v * v * a.y + 2 * v * u * qy + u * u * b.y;
    // With several fleets, each drone in its fleet's colour
    const several = world.fleets.length > 1;
    tip(el('circle', { class: 'drone', cx: px, cy: py, r: 0.6 * k, ...(several ? { style: `fill:${FLEET_COLOURS[f.fleet]}` } : {}) }, fg),
      [`Drone ${f.drone} (${f.role}${several ? `, ${world.fleets[f.fleet]}` : ''})`, `Flying from ${world.bodies[f.from].name} to ${world.bodies[f.to].name}, ${Math.round(u * 100)}% of the way`]);
  }

  // Bodies, each with its drones as dots around it
  for (const b of world.bodies) {
    const p = at.get(b.id)!, r = radius(b) * k, n = here.get(b.id) ?? 0, known = surveyed.has(b.id);
    if (!state.whole && !focus.includes(b) && Math.abs(p.x - cx) > side / 2 + r) continue;
    const g = el('g', { class: 'body' + (state.picked === b.id ? ' picked' : '') }, svg);
    el('circle', { cx: p.x, cy: p.y, r, fill: KIND_COLOUR[b.kind] ?? '#8a93ad', 'fill-opacity': known ? 1 : 0.3,
      stroke: known ? 'none' : (KIND_COLOUR[b.kind] ?? '#8a93ad'), 'stroke-width': 0.2 * k }, g);
    for (let i = 0; i < Math.min(n, 36); i++) {
      const ring = r + (1.1 + 0.9 * Math.floor(i / 12)) * k, a = 2 * Math.PI * (i % 12) / 12 + Math.floor(i / 12) * 0.26;
      el('circle', { class: 'drone', cx: p.x + ring * Math.cos(a), cy: p.y + ring * Math.sin(a), r: 0.45 * k }, g);
    }
    // Stations: squares in a row under the body
    const st = stations.get(b.id) ?? 0;
    for (let i = 0; i < Math.min(st, 8); i++) {
      const s = 1.3 * k;
      el('rect', { class: 'station', x: p.x - (Math.min(st, 8) * 1.8 * k) / 2 + i * 1.8 * k, y: p.y + r + 1.4 * k, width: s, height: s, rx: 0.2 * k }, g);
    }
    // Labels where something is going on, or every planet when showing the whole system
    if (n > 0 || st > 0 || b.id === world.arrival || known || (state.whole && b.parent === undefined)) {
      const text = el('text', { x: p.x + r + 1.2 * k, y: p.y - r - 0.6 * k, 'font-size': 2.8 * k }, g);
      text.textContent = b.name;
      if (n > 0) { const c = el('tspan', { class: 'count' }, text); c.textContent = ' ' + n.toLocaleString('en'); }
    }
    const lines: TipLine[] = [b.name, `${b.kind}${b.id === world.arrival ? ', where the fleet arrived' : ''}`,
      `${n.toLocaleString('en')} ${n === 1 ? 'drone' : 'drones'} here` + (st ? `, ${st} ${st === 1 ? 'station' : 'stations'}` : ''),
      known ? (b.ores.length ? `Surveyed: ${b.ores.join(', ')}` : 'Surveyed: nothing to mine') : 'Not surveyed yet'];
    tip(g, lines);
    g.addEventListener('click', ev => { ev.stopPropagation(); onPick(state.picked === b.id ? null : b.id); });
  }
}
