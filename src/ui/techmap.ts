// The Industry page: every
// pathway from the ores drones dig to the equipment they build, worked out
// from the game's own recipes. Columns run from ores through refined goods and
// parts to each mark of equipment, so every line runs left to right. Each item
// shows how many exist now; hovering one traces what it's made from and what
// it goes into, and clicking one opens its market. Each line is as thick and
// bright as the amount that has gone along it: the units of the input used up
// making the output, over the run so far. Goods made or mined in the last
// three days light up, and dots run from input to output along the lines into
// them, faster on the busier ones.
import { GOODS, ORES, RECIPES, type Good, type Recipe } from '../engine/data.ts';
import type { Tick } from '../run/protocol.ts';
import { el, num } from './charts.ts';

const KIND_NAME = { ore: 'Ore', refined: 'Refined', part: 'Part', equipment: 'Equipment' } as const;

/** The recipe that makes each good */
const MAKER = new Map<string, Recipe>();
for (const r of Object.values(RECIPES)) for (const g of Object.keys(r.outputs)) MAKER.set(g, r);

/** Each good's step: ores 0, anything made one past its furthest input */
const STEP = new Map<string, number>();
function step(g: string): number {
  if (STEP.has(g)) return STEP.get(g)!;
  const r = MAKER.get(g);
  const s = !r ? 0 : 1 + Math.max(...Object.keys(r.inputs).map(step));
  STEP.set(g, s);
  return s;
}
const ALL = (Object.keys(GOODS) as Good[]).filter(g => ORES.includes(g as never) || MAKER.has(g));
/** The columns: by kind, then by step or mark, so every line runs left to right */
const HEADINGS = ['Ores', 'Refined', 'Refined further', 'Parts', 'Advanced parts', 'Equipment Mk I', 'Equipment Mk II', 'Equipment Mk III'];
function column(g: Good): number {
  const { kind, tier } = GOODS[g];
  return kind === 'ore' ? 0 : kind === 'refined' ? (step(g) === 1 ? 1 : 2) : kind === 'part' ? (tier >= 3 ? 4 : 3) : 4 + Math.min(tier, 3);
}
const COLUMNS: string[][] = HEADINGS.map(() => []);
for (const g of ALL) COLUMNS[column(g)].push(g);

/** What each good goes into */
const USED_IN = new Map<string, string[]>();
for (const g of ALL) for (const i of Object.keys(MAKER.get(g)?.inputs ?? {})) USED_IN.set(i, [...(USED_IN.get(i) ?? []), g]);

/** Everything a good is made from, all the way back to ore */
function upstream(g: string, into = new Set<string>()): Set<string> {
  for (const i of Object.keys(MAKER.get(g)?.inputs ?? {})) if (!into.has(i)) { into.add(i); upstream(i, into); }
  return into;
}

function recipeLine(g: string): string {
  const r = MAKER.get(g);
  if (!r) return 'Mined from deposits';
  const ins = Object.entries(r.inputs).map(([i, n]) => `${n} ${i}`).join(' + ');
  const out = Object.entries(r.outputs).map(([o, n]) => `${n} ${o}`).join(' + ');
  return `${ins} → ${out}, on ${/^[aeiou]/.test(r.module) ? 'an' : 'a'} ${r.module} in ${r.hours} h`;
}

interface Built { box: HTMLElement; items: Map<string, HTMLAnchorElement>; svg: SVGSVGElement; paths: { from: string; to: string; path: SVGPathElement; dots: SVGPathElement }[]; width: number }
let built: Built | null = null;

function build(box: HTMLElement, onPick: (good: string) => void): Built {
  box.replaceChildren();
  const cols = document.createElement('div');
  cols.className = 'tm-cols';
  box.appendChild(cols);
  const svg = el('svg', { class: 'tm-lines', 'aria-hidden': 'true' }, cols) as SVGSVGElement;
  const items = new Map<string, HTMLAnchorElement>();
  COLUMNS.forEach((goods, i) => {
    const col = document.createElement('div');
    col.className = 'tm-col';
    const h = document.createElement('h3');
    h.textContent = HEADINGS[i];
    col.appendChild(h);
    for (const g of goods) {
      const a = document.createElement('a');
      a.href = '#market';
      a.className = `tm-item k-${GOODS[g as Good].kind}`;
      a.dataset.good = g;
      a.innerHTML = '<span class="tm-name"></span><span class="tm-n">0</span><span class="tm-made"></span>';
      a.querySelector('.tm-name')!.textContent = g;
      a.onclick = ev => { ev.preventDefault(); onPick(g); };
      a.onpointerenter = () => highlight(g);
      a.onpointerleave = () => highlight(null);
      a.onfocus = () => highlight(g);
      a.onblur = () => highlight(null);
      col.appendChild(a);
      items.set(g, a);
    }
    cols.appendChild(col);
  });
  const paths: Built['paths'] = [];
  const edges: [string, string][] = [];
  for (const g of ALL) for (const i of Object.keys(MAKER.get(g)?.inputs ?? {})) edges.push([i, g]);
  // The lines first, then the running dots over them all
  for (const [i, g] of edges) paths.push({ from: i, to: g, path: el('path', {}, svg) as SVGPathElement, dots: null as unknown as SVGPathElement });
  for (const p of paths) p.dots = el('path', { class: 'tm-flow' }, svg) as SVGPathElement;
  return { box, items, svg, paths, width: 0 };
}

/** Lays the lines between items; again whenever the page's width changes */
function layLines(b: Built): void {
  const cols = b.svg.parentElement!;
  const base = cols.getBoundingClientRect();
  if (!base.width || base.width === b.width) return;
  b.width = base.width;
  b.svg.setAttribute('width', String(cols.scrollWidth));
  b.svg.setAttribute('height', String(cols.scrollHeight));
  for (const { from, to, path, dots } of b.paths) {
    const r1 = b.items.get(from)!.getBoundingClientRect(), r2 = b.items.get(to)!.getBoundingClientRect();
    const x1 = r1.right - base.left, y1 = r1.top + r1.height / 2 - base.top, x2 = r2.left - base.left, y2 = r2.top + r2.height / 2 - base.top;
    const dx = Math.max(24, (x2 - x1) / 2);
    path.setAttribute('d', `M${x1},${y1} C${x1 + dx},${y1} ${x2 - dx},${y2} ${x2},${y2}`);
    dots.setAttribute('d', path.getAttribute('d')!);
  }
}

/** What each item is made from and goes into, shown above the chart while it's hovered (no pop-up: it would hide the chart) */
const details = new Map<string, string>();

function highlight(g: string | null): void {
  if (!built) return;
  const info = document.getElementById('tm-info');
  if (info) {
    info.replaceChildren();
    if (g) { const b = document.createElement('strong'); b.textContent = g; info.append(b, ` ${details.get(g) ?? ''}`); }
    else info.textContent = 'Hover an item to trace what it\'s made from and what it goes into; click it to open its market.';
  }
  const up = g ? upstream(g) : new Set<string>();
  const down = new Set(g ? USED_IN.get(g) ?? [] : []);
  built.box.classList.toggle('tracing', !!g);
  for (const [k, a] of built.items) {
    a.classList.toggle('on', k === g);
    a.classList.toggle('up', up.has(k));
    a.classList.toggle('down', down.has(k));
  }
  for (const { from, to, path, dots } of built.paths) {
    const on = !g ? '' : (to === g || (up.has(to) && (up.has(from)))) ? 'up' : from === g ? 'down' : '';
    path.classList.toggle('up', on === 'up');
    path.classList.toggle('down', on === 'down');
    dots.classList.toggle('lit', on !== '');
  }
}

/** Draws the Industry page, or refreshes its numbers */
export function drawTechMap(box: HTMLElement, t: Tick | null, onPick: (good: string) => void): void {
  if (!built || built.box !== box || !box.firstChild) built = build(box, onPick);
  const b = built;
  // The units that went along each line: the input used up by the runs that made the output
  const flow = (from: string, to: string): number => {
    const r = MAKER.get(to)!;
    return (t?.made[to] ?? 0) / (r.outputs[to as Good] ?? 1) * (r.inputs[from as Good] ?? 0);
  };
  const flows = b.paths.map(p => flow(p.from, p.to));
  const top = Math.max(1, ...flows);
  const active = new Set(t?.active ?? []);
  b.paths.forEach(({ path, dots }, i) => {
    const f = flows[i] > 0 ? Math.log1p(flows[i]) / Math.log1p(top) : 0;
    // A line into a good made lately is solid, as thick and bright as what has gone along it, with dots
    // running along it (sized to the line, quicker the more has flowed). Once production stops it goes
    // back to a thin dotted line, as before it was ever used.
    const live = flows[i] > 0 && active.has(b.paths[i].to);
    path.style.strokeWidth = String(live ? 1.2 + 5.3 * f : 1);
    path.style.setProperty('--f', live ? f.toFixed(3) : '0');
    path.classList.toggle('unused', !live);
    path.classList.toggle('active', live);
    dots.style.display = live ? '' : 'none';
    dots.style.strokeWidth = (1.4 + 2.6 * f).toFixed(2);
    const secs = (2.6 - 1.4 * f).toFixed(1) + 's';
    if (dots.style.animationDuration !== secs) dots.style.animationDuration = secs;
  });
  const usedIn = (g: string) => (USED_IN.get(g) ?? []).map(o => { const u = Math.round(flow(g, o)); return u ? `${o} (${num(u)} used)` : o; });
  for (const [g, a] of b.items) {
    const n = t?.stock[g] ?? 0;
    const made = (ORES as readonly string[]).includes(g) ? t?.mined[g] ?? 0 : t?.made[g] ?? 0;
    a.querySelector('.tm-n')!.textContent = num(Math.round(n));
    a.querySelector('.tm-made')!.textContent = t ? `${(ORES as readonly string[]).includes(g) ? 'mined' : 'made'} ${num(Math.round(made))}` : '';
    a.classList.toggle('none', !t || (n === 0 && made === 0));
    a.classList.toggle('active', active.has(g));
    details.set(g, `${KIND_NAME[GOODS[g as Good].kind]}. ${recipeLine(g)}.` + (USED_IN.get(g) ? ` Goes into ${usedIn(g).join(', ')}.` : ''));
  }
  layLines(b);
}

/** Forgets the line layout, so the next draw lays the lines again (the page was shown or resized) */
export function relayTechMap(): void { if (built) built.width = 0; }
