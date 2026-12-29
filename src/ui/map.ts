// The system map (#7):
// the star, orbits, every body, the drones at each as dots around it, and
// flights under way as bowed dashed lines with the drone partway along.
// Bodies nobody has surveyed are drawn dim. It always shows the whole system.
import type { BodyInfo, Tick, WorldView } from '../run/protocol.ts';
import { FLEET_COLOURS, el, tip, type TipLine } from './charts.ts';
import { bodyPicture, dronePicture } from './pictures.ts';

const KIND_COLOUR: Record<string, string> = {
  'rocky planet': '#b08968', 'gas giant': '#c9a36b', 'rocky moon': '#9a8f86', 'icy moon': '#9ad1e6',
  'metallic asteroid': '#8a93ad', 'carbonaceous asteroid': '#7d7268', comet: '#a8e0ff',
};

export interface MapState { picked: number | null }

// Solar storms: a faint ring of light that spreads out from the star. The map
// is redrawn several times a second, so each pulse is drawn again with its
// animation started that long ago, and carries on smoothly.
const PULSE_MS = 2600;
let pulses: number[] = [];
/** A storm has struck: send a pulse out from the star */
export function stormPulse(): void {
  const now = performance.now();
  pulses = pulses.filter(p => now - p < PULSE_MS);
  if (pulses.length < 3) pulses.push(now);     // a burst of storms at top speed shows as a few rings, not a flood
}
export function clearPulses(): void { pulses = []; }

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

interface Box { left: number; right: number; top: number; bottom: number }

const radius = (b: BodyInfo) => b.kind === 'gas giant' ? 1.6 : b.kind === 'rocky planet' ? 1.15 : b.kind.includes('moon') ? 0.7 : 0.8;

export function drawMap(box: HTMLElement, world: WorldView, t: Tick | null, state: MapState, onPick: (id: number | null) => void): void {
  const here = new Map(t?.here ?? []), stations = new Map(t?.stations ?? []), busy = new Map(t?.busy ?? []);
  const surveyed = new Set(t?.surveyed ?? [world.arrival]);
  // The view: the whole system, star and every body, padded
  const xs = [0, ...world.bodies.map(b => b.x)], ys = [0, ...world.bodies.map(b => b.y)];
  const pad = 0.6;
  let x0 = Math.min(...xs) - pad, x1 = Math.max(...xs) + pad, y0 = Math.min(...ys) - pad, y1 = Math.max(...ys) + pad;
  const side = Math.max(x1 - x0, y1 - y0, 2);
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  x0 = cx - side / 2; y0 = cy - side / 2;
  const k = side / 100;              // one percent of the view: sizes scale with the zoom
  const at = layout(world, side);

  box.replaceChildren();
  const svg = el('svg', { class: 'live-map', viewBox: `${x0} ${y0} ${side} ${side}`, role: 'img',
    'aria-label': `${world.system}, around the star ${world.star}: ${t?.totals.drones ?? 0} working drones, ${t?.flying ?? 0} in flight` }, box);
  svg.addEventListener('click', () => onPick(null));
  // Orbits, then the star
  for (const b of world.bodies) if (b.parent === undefined && b.kind !== 'comet')
    el('circle', { class: 'orbit', cx: 0, cy: 0, r: Math.hypot(b.x, b.y), 'stroke-width': 0.15 * k }, svg);
  el('circle', { cx: 0, cy: 0, r: 2 * k, fill: '#ffd27a' }, svg);
  const now = performance.now();
  pulses = pulses.filter(p => now - p < PULSE_MS);
  if (pulses.length) {
    // Far enough to pass the edge of the view
    const reach = Math.max(...[[x0, y0], [x0 + side, y0], [x0, y0 + side], [x0 + side, y0 + side]].map(([x, y]) => Math.hypot(x, y)));
    const grad = el('radialGradient', { id: 'storm-glow' }, el('defs', {}, svg));
    for (const [offset, opacity] of [[0, 0], [0.72, 0], [0.93, 0.55], [1, 0]] as const)
      el('stop', { offset, 'stop-color': '#ffd27a', 'stop-opacity': opacity }, grad);
    for (const p of pulses)
      el('circle', { class: 'storm-pulse', cx: 0, cy: 0, r: reach, fill: 'url(#storm-glow)',
        style: `animation-duration:${PULSE_MS}ms;animation-delay:${-(now - p)}ms` }, svg);
  }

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
    tip(el('circle', { class: 'drone in-flight', cx: px, cy: py, r: 0.45 * k, ...(several ? { style: `fill:${FLEET_COLOURS[f.fleet]}` } : {}) }, fg),
      [`Drone ${f.drone} (${f.role}${several ? `, ${world.fleets[f.fleet]}` : ''})`, { image: dronePicture(f.role) }, `Flying from ${world.bodies[f.from].name} to ${world.bodies[f.to].name}, ${Math.round(u * 100)}% of the way`]);
  }

  // Bodies, each with its drones as dots around it; busiest first, so their labels get the best spots
  const placed: Box[] = [];
  for (const b of [...world.bodies].sort((p, q) => (here.get(q.id) ?? 0) - (here.get(p.id) ?? 0) || Number(q.parent === undefined) - Number(p.parent === undefined))) {
    const p = at.get(b.id)!, r = radius(b) * k, n = here.get(b.id) ?? 0, known = surveyed.has(b.id), working = Math.min(n, busy.get(b.id) ?? 0);
    const g = el('g', { class: 'body' + (state.picked === b.id ? ' picked' : '') }, svg);
    el('circle', { cx: p.x, cy: p.y, r, fill: KIND_COLOUR[b.kind] ?? '#8a93ad', 'fill-opacity': known ? 1 : 0.3,
      stroke: known ? 'none' : (KIND_COLOUR[b.kind] ?? '#8a93ad'), 'stroke-width': 0.2 * k }, g);
    for (let i = 0; i < Math.min(n, 36); i++) {
      const ring = r + (1.1 + 0.9 * Math.floor(i / 12)) * k, a = 2 * Math.PI * (i % 12) / 12 + Math.floor(i / 12) * 0.26;
      // The drones at work first, lit; the rest waiting, idle or stuck, dim
      el('circle', { class: i < working ? 'drone busy' : 'drone', cx: p.x + ring * Math.cos(a), cy: p.y + ring * Math.sin(a), r: 0.45 * k }, g);
    }
    // Stations: squares in a row under the body
    const st = stations.get(b.id) ?? 0;
    for (let i = 0; i < Math.min(st, 8); i++) {
      const s = 1.3 * k;
      el('rect', { class: 'station', x: p.x - (Math.min(st, 8) * 1.8 * k) / 2 + i * 1.8 * k, y: p.y + r + 1.4 * k, width: s, height: s, rx: 0.2 * k }, g);
    }
    // Labels where something is going on, and on every planet: beside the body, on whichever
    // side is free of the labels already placed and inside the view
    if (n > 0 || st > 0 || b.id === world.arrival || known || b.parent === undefined) {
      const words = b.name + (n > 0 ? ' ' + n.toLocaleString('en') : '');
      const size = 2.8 * k, w = words.length * size * 0.56, h = size;
      const spots = [
        { x: p.x + r + 1.2 * k, y: p.y - r - 0.6 * k, anchor: 'start' }, { x: p.x - r - 1.2 * k, y: p.y - r - 0.6 * k, anchor: 'end' },
        { x: p.x + r + 1.2 * k, y: p.y + r + h + 0.4 * k, anchor: 'start' }, { x: p.x - r - 1.2 * k, y: p.y + r + h + 0.4 * k, anchor: 'end' },
      ].map(o => ({ ...o, box: { left: o.anchor === 'start' ? o.x : o.x - w, right: o.anchor === 'start' ? o.x + w : o.x, top: o.y - h, bottom: o.y + 0.25 * h } }));
      const inside = (q: Box) => q.left >= x0 && q.right <= x0 + side && q.top >= y0 && q.bottom <= y0 + side;
      const clear = (q: Box) => !placed.some(o => q.left < o.right && q.right > o.left && q.top < o.bottom && q.bottom > o.top);
      const spot = spots.find(o => inside(o.box) && clear(o.box)) ?? spots.find(o => inside(o.box)) ?? spots[0];
      placed.push(spot.box);
      const text = el('text', { x: spot.x, y: spot.y, 'font-size': size, 'text-anchor': spot.anchor }, g);
      text.textContent = b.name;
      if (n > 0) { const c = el('tspan', { class: 'count' }, text); c.textContent = ' ' + n.toLocaleString('en'); }
    }
    const lines: TipLine[] = [b.name, { image: bodyPicture(b) }, `${b.kind}${b.id === world.arrival ? ', where the fleet arrived' : ''}`,
      `${n.toLocaleString('en')} ${n === 1 ? 'drone' : 'drones'} here` + (n ? `, ${working.toLocaleString('en')} at work` : '') + (st ? `, ${st} ${st === 1 ? 'station' : 'stations'}` : ''),
      known ? (b.ores.length ? `Surveyed: ${b.ores.join(', ')}` : 'Surveyed: nothing to mine') : 'Not surveyed yet'];
    tip(g, lines);
    g.addEventListener('click', ev => { ev.stopPropagation(); onPick(state.picked === b.id ? null : b.id); });
  }
}
