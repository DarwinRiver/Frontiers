// The run screen's chart kit (#7), ported from Ex Machinis's ex-charts
// (resources/views/partials/ex-charts.blade.php): inline SVG, axes on game
// days, a tooltip on every mark, a hover rule (or arrow keys) on day charts,
// event marks (solar storms) as dashed lines, and today's bars hatched
// because the day isn't over. The colours pass the colour-blindness checks
// against the dark panel (dataviz validator: all six pass on #1d2029).

const SVG = 'http://www.w3.org/2000/svg';
/** Categorical, in a fixed order: a role or good keeps its colour */
export const COLOURS = ['#3987e5', '#d95926', '#199e70', '#c98500', '#d55181', '#9085e9'];
export const GREY = '#6b7283';
/** Reserved for something gone wrong (a drone stuck), always with its label */
export const CRITICAL = '#e66767';
/** Each fleet's colour, in fleet order (the categorical palette's first four) */
/** A colour for each fleet or company: the first six have their own, the rest are grey */
export const FLEET_COLOURS: readonly string[] = [...COLOURS, ...Array(14).fill(GREY)];
const GRID = '#34353f', AXIS = '#828590';
export const STORM = '#e0a43a';
/** The day being looked back at (#25) */
export const VIEWING = '#c8cad3';

export const num = (v: number | null | undefined): string => v === null || v === undefined ? '–' : Math.round(v).toLocaleString('en');
export const short = (v: number): string => {
  const a = Math.abs(v);
  if (a >= 1e6) return (v / 1e6).toLocaleString('en', { maximumFractionDigits: 1 }) + 'M';
  if (a >= 1e4) return (v / 1e3).toLocaleString('en', { maximumFractionDigits: 1 }) + 'k';
  if (a < 1e-9) return '0';
  return v.toLocaleString('en', { maximumFractionDigits: a < 10 ? 2 : 0 });
};
export const dayName = (d: number): string => `Day ${d + 1}`;

type Attrs = Record<string, string | number>;
export function el<K extends keyof SVGElementTagNameMap>(name: K, attrs: Attrs, parent?: Element): SVGElementTagNameMap[K] {
  const e = document.createElementNS(SVG, name);
  for (const k in attrs) e.setAttribute(k, String(attrs[k]));
  if (parent) parent.appendChild(e);
  return e;
}

// ---- Tooltips ---------------------------------------------------------------

export type TipLine = string | { colour?: string; text: string } | { image: string };
let tipBox: HTMLDivElement | null = null;
function tipNode(): HTMLDivElement {
  if (!tipBox) { tipBox = document.createElement('div'); tipBox.className = 'ex-tip'; tipBox.hidden = true; document.body.appendChild(tipBox); }
  return tipBox;
}
export function showTip(lines: TipLine[], x: number, y: number): void {
  const t = tipNode();
  t.replaceChildren();
  for (const l of lines) {
    const d = document.createElement('div');
    if (typeof l === 'object' && 'image' in l) {
      const i = document.createElement('img');
      i.src = l.image; i.alt = ''; i.className = 'tip-pic';
      d.appendChild(i);
    } else if (typeof l === 'object') {
      if (l.colour) { const i = document.createElement('i'); i.style.background = l.colour; d.appendChild(i); }
      d.appendChild(document.createTextNode(l.text));
    } else d.textContent = l;
    t.appendChild(d);
  }
  t.hidden = false;
  const w = t.offsetWidth, h = t.offsetHeight;
  t.style.left = Math.max(8, Math.min(window.innerWidth - w - 8, x + 14)) + 'px';
  t.style.top = (y + 14 + h > window.innerHeight ? y - h - 10 : y + 14) + 'px';
}
export function hideTip(): void { if (tipBox) tipBox.hidden = true; }
/** A mark's tooltip on hover and on touch */
export function tip<T extends Element>(node: T, lines: TipLine[] | (() => TipLine[])): T {
  node.addEventListener('pointermove', ev => { const e = ev as PointerEvent; showTip(typeof lines === 'function' ? lines() : lines, e.clientX, e.clientY); });
  node.addEventListener('pointerleave', hideTip);
  return node;
}

// ---- Frames -----------------------------------------------------------------

/** Even ticks from lo to hi: a round step, about n of them */
export function ticks(lo: number, hi: number, n: number, minStep = 0): number[] {
  if (hi <= lo) hi = lo + 1;
  const raw = (hi - lo) / Math.max(1, n), p = Math.pow(10, Math.floor(Math.log10(raw))), m = raw / p;
  const step = Math.max(minStep, (m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10) * p);
  const a = Math.floor(lo / step) * step, b = Math.ceil(hi / step) * step, out: number[] = [];
  for (let v = a; v <= b + step / 2; v += step) out.push(Math.round(v * 1e6) / 1e6);
  return out;
}

function svgIn(box: HTMLElement, H: number) {
  box.replaceChildren();
  const W = Math.max(260, box.clientWidth);
  return { W, H, svg: el('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': box.getAttribute('aria-label') ?? '' }, box) };
}

/** Nothing to draw: one line saying so, not an empty chart */
export function empty(box: HTMLElement, text: string): void {
  box.replaceChildren();
  const d = document.createElement('p'); d.className = 'ex-none'; d.textContent = text; box.appendChild(d);
}

/** An event on a day chart: a dashed line, labelled at the top; the day's tooltip says what happened */
export interface Mark { day: number; label: string; text: string; colour: string }

export interface FrameOptions {
  H?: number; lo?: number; hi: number; n?: number; minStep?: number;
  yFmt?: (v: number) => string; unit?: string; marks?: Mark[];
}

interface Frame {
  svg: SVGSVGElement; W: number; H: number; T: number; B: number; L: number; R: number; bottom: number;
  x: (d: number) => number; y: (v: number) => number; day: (px: number) => number;
  slot: number; first: number; last: number;
  marks: { front(): void; lines(day: number): TipLine[] } | null;
}

/** Axes over game days [first, last] and y from lo to hi with even ticks */
function frame(box: HTMLElement, first: number, last: number, opts: FrameOptions): Frame {
  const { W, H, svg } = svgIn(box, opts.H ?? 200);
  const T = 16, B = 22, R = 10, L = 52;
  const tk = ticks(opts.lo ?? 0, Math.max(opts.hi, (opts.lo ?? 0) + (opts.minStep || 1)), opts.n ?? 4, opts.minStep);
  const lo = tk[0], hi = tk[tk.length - 1];
  const span = Math.max(1, last - first);
  const slot = (W - L - R) / (span + 1);
  const x = (d: number) => L + slot / 2 + (d - first) * slot;
  const y = (v: number) => T + (hi - v) / (hi - lo) * (H - T - B);
  const fmt = opts.yFmt ?? short;
  for (const t of tk) {
    el('line', { x1: L, x2: W - R, y1: y(t), y2: y(t), stroke: t === 0 && lo < 0 ? AXIS : GRID }, svg);
    el('text', { x: L - 6, y: y(t), dy: '0.32em', 'text-anchor': 'end' }, svg).textContent = fmt(t);
  }
  if (opts.unit) el('text', { x: L - 6, y: 4, 'text-anchor': 'end' }, svg).textContent = opts.unit;
  const every = Math.max(1, Math.ceil((span + 1) / (W < 480 ? 4 : 8)));
  let clear = Infinity;
  for (let d = last; d >= first; d -= every) {   // from the newest day back, so today is always labelled
    const lab = el('text', { x: x(d), y: H - 5, 'text-anchor': 'middle' }, svg);
    lab.textContent = dayName(d);
    const w = lab.getComputedTextLength();
    let left = x(d) - w / 2, right = x(d) + w / 2;
    if (right > W) { lab.setAttribute('text-anchor', 'end'); lab.setAttribute('x', String(W)); left = W - w; right = W; }
    if (right > clear) { lab.remove(); continue; }
    clear = left - 8;
  }
  const day = (px: number) => Math.max(first, Math.min(last, Math.round(first + (px - L - slot / 2) / slot)));
  const f: Frame = { svg, W, H, T, B, L, R, x, y, day, slot, first, last, bottom: H - B, marks: null };
  f.marks = opts.marks?.length ? markLayer(f, opts.marks) : null;
  return f;
}

/** Draws marks behind a chart's data; front() draws their labels over it, lines(day) is for the tooltip */
function markLayer(f: Frame, marks: Mark[]) {
  const shown = marks.filter(m => m.day >= f.first && m.day <= f.last);
  if (!shown.length) return null;
  const g = el('g', { class: 'ex-marks' }, f.svg);
  for (const m of shown) {
    const px = f.x(m.day);
    el('line', { x1: px, x2: px, y1: f.T, y2: f.bottom, stroke: m.colour, 'stroke-width': 1, 'stroke-dasharray': '4 3', 'stroke-opacity': 0.85 }, g);
  }
  const lo = f.L, hi = f.W - f.R;
  function front() {
    // Each label in the first of a few rows where it doesn't touch another, or left off
    const rows: [number, number][][] = [[], []];
    const fg = el('g', {}, f.svg);
    for (const m of shown) {
      const px = f.x(m.day);
      const t = el('text', { class: 'ex-mark', y: 0 }, fg);
      t.style.fill = m.colour;
      t.textContent = m.label;
      const w = t.getComputedTextLength();
      let anchor = 'start', left = px + 3;
      if (px + 3 + w > hi) { anchor = 'end'; left = px - 3 - w; }
      if (left < lo) left = lo;
      const r = rows.findIndex(row => row.every(([a, b]) => left + w + 6 < a || left > b + 6));
      if (r < 0) { t.remove(); continue; }
      rows[r].push([left, left + w]);
      t.setAttribute('text-anchor', anchor);
      t.setAttribute('x', String(anchor === 'end' ? left + w : left));
      t.setAttribute('y', String(f.T + 10 + r * 13));
    }
  }
  const near = Math.max(0, Math.round(6 / Math.max(1, f.slot)));
  const lines = (day: number): TipLine[] => shown.filter(m => Math.abs(m.day - day) <= near)
    .map(m => ({ colour: m.colour, text: `${m.label}${m.day !== day ? ` (${dayName(m.day)})` : ''}: ${m.text}` }));
  return { front, lines };
}

/** Hover and arrow keys over a day chart: a rule, and the day's lines */
function dayHover(box: HTMLElement, f: Frame, linesFor: (day: number) => TipLine[]): void {
  f.marks?.front();
  const rule = el('line', { y1: f.T, y2: f.H - f.B, stroke: AXIS, visibility: 'hidden' }, f.svg);
  const hit = el('rect', { x: f.L, y: 0, width: f.W - f.L - f.R, height: f.H - f.B, fill: 'transparent' }, f.svg);
  const at = (d: number, cx: number, cy: number) => {
    d = Math.max(f.first, Math.min(f.last, d));
    rule.setAttribute('x1', String(f.x(d))); rule.setAttribute('x2', String(f.x(d))); rule.setAttribute('visibility', 'visible');
    showTip([...linesFor(d), ...(f.marks ? f.marks.lines(d) : [])], cx, cy);
    box.dataset.day = String(d);
  };
  const point = (ev: Event) => {
    const e = ev as PointerEvent, r = f.svg.getBoundingClientRect();
    at(f.day((e.clientX - r.left) / r.width * f.W), e.clientX, e.clientY);
  };
  hit.addEventListener('pointermove', point);
  hit.addEventListener('pointerdown', point);   // a tap on a phone
  const off = () => { hideTip(); rule.setAttribute('visibility', 'hidden'); delete box.dataset.day; };
  hit.addEventListener('pointerleave', off);
  box.tabIndex = 0;
  box.onkeydown = ev => {
    if (ev.key !== 'ArrowLeft' && ev.key !== 'ArrowRight') return;
    ev.preventDefault();
    const d = (box.dataset.day === undefined ? f.last : Number(box.dataset.day)) + (ev.key === 'ArrowLeft' ? -1 : 1);
    const r = box.getBoundingClientRect();
    at(d, r.left + f.x(Math.max(f.first, Math.min(f.last, d))) / f.W * r.width, r.top + 20);
  };
  box.onblur = off;
}

// ---- Marks ------------------------------------------------------------------

function bar(svg: SVGSVGElement, x: number, w: number, y0: number, y1: number, fill: string, extra: Attrs = {}) {
  const top = Math.min(y0, y1), h = Math.abs(y1 - y0);
  if (h <= 0) return null;
  return el('rect', { x: x - w / 2, y: top, width: w, height: Math.max(0.75, h), rx: Math.min(2, w / 3), fill, ...extra }, svg);
}

// Today's game day isn't over: its bars are faded and hatched, and its tooltip says so
let hatchN = 0;
/** The id of a chart's hatch pattern, made the first time it's needed */
function hatchIn(svg: SVGSVGElement): string {
  let id = svg.dataset.hatch;
  if (!id) {
    id = svg.dataset.hatch = 'ex-hatch-' + (++hatchN);
    const p = el('pattern', { id, width: 5, height: 5, patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(45)' }, el('defs', {}, svg));
    el('line', { x1: 0, y1: 0, x2: 0, y2: 5, stroke: '#e9e9ef', 'stroke-width': 1.5, 'stroke-opacity': 0.55 }, p);
  }
  return id;
}
function partialBar(svg: SVGSVGElement, x: number, w: number, y0: number, y1: number, fill: string) {
  const r = bar(svg, x, w, y0, y1, fill, { 'fill-opacity': 0.45 });
  if (!r) return r;
  el('rect', { x: x - w / 2, y: Math.min(y0, y1), width: w, height: Math.max(0.75, Math.abs(y1 - y0)), fill: `url(#${hatchIn(svg)})` }, svg);
  return r;
}
const SO_FAR = ' (so far: the day isn\'t over)';

export interface Series { name: string; colour: string }
export interface StackedOptions extends Partial<FrameOptions> {
  partial?: number; empty?: string; unitWord?: string; fmt?: (v: number) => string;
  /** More lines for a day's tooltip */
  more?: (day: number) => TipLine[];
  /** Called when a day is clicked */
  onPick?: (day: number) => void;
}

/** Stacked bars a day: days [{day, values: [..by series]}] */
export function stacked(box: HTMLElement, days: { day: number; values: number[] }[], series: Series[], opts: StackedOptions): void {
  if (!days.length || !days.some(d => d.values.some(v => v > 0))) return empty(box, opts.empty ?? 'Nothing yet.');
  const fmt = opts.fmt ?? num;
  const f = frame(box, days[0].day, days[days.length - 1].day,
    { ...opts, hi: Math.max(...days.map(d => d.values.reduce((a, b) => a + b, 0))) });
  const w = Math.max(1, Math.min(24, f.slot - 2));
  for (const d of days) {
    let acc = 0;
    d.values.forEach((v, i) => {
      if (v <= 0) return;
      const y0 = f.y(acc), y1 = f.y(acc + v);
      // a gap between segments where there is room
      (d.day === opts.partial ? partialBar : bar)(f.svg, f.x(d.day), w, y0 - (acc > 0 && y0 - y1 > 3 ? 1 : 0), y1, series[i].colour);
      acc += v;
    });
  }
  const byDay = new Map(days.map(d => [d.day, d]));
  dayHover(box, f, day => {
    const d = byDay.get(day);
    const lines: TipLine[] = [dayName(day) + (day === opts.partial ? SO_FAR : '')];
    series.forEach((s, i) => { if (d?.values[i]) lines.push({ colour: s.colour, text: `${s.name}: ${fmt(d.values[i])}` }); });
    if (d && series.length > 1) lines.push('Total: ' + fmt(d.values.reduce((a, b) => a + b, 0)) + (opts.unitWord ? ' ' + opts.unitWord : ''));
    if (opts.more) lines.push(...opts.more(day));
    return lines;
  });
  if (opts.onPick) {
    const pick = opts.onPick;
    box.style.cursor = 'pointer';
    box.onclick = () => { if (box.dataset.day !== undefined) pick(Number(box.dataset.day)); };
    const keys = box.onkeydown;
    box.onkeydown = ev => { if (ev.key === 'Enter' && box.dataset.day !== undefined) pick(Number(box.dataset.day)); else keys?.call(box, ev); };
  }
}

export interface LineSeries extends Series { points: { day: number; v: number | null }[] }
export interface LinesOptions extends Partial<FrameOptions> { first: number; last: number; empty?: string; fmt?: (v: number) => string }

/** Lines a day; a gap where a series has no figure */
export function lines(box: HTMLElement, series: LineSeries[], opts: LinesOptions): void {
  const all = series.flatMap(s => s.points.map(p => p.v)).filter((v): v is number => v !== null);
  if (!all.length) return empty(box, opts.empty ?? 'Nothing yet.');
  const fmt = opts.fmt ?? num;
  let lo = Math.min(...all), hi = Math.max(...all);
  if (lo >= 0) lo = 0;
  if (hi === lo) hi = lo + 1;
  const f = frame(box, opts.first, opts.last, { ...opts, lo, hi });
  for (const s of series) {
    let path = '', prev = false;
    for (const p of s.points) {
      if (p.v === null) { prev = false; continue; }
      path += (prev ? 'L' : 'M') + f.x(p.day) + ',' + f.y(p.v); prev = true;
    }
    el('path', { d: path, fill: 'none', stroke: s.colour, 'stroke-width': 2, 'stroke-linejoin': 'round' }, f.svg);
    // A lone point (a day's figure with none either side) wouldn't show as a line: a dot
    s.points.forEach((p, i) => {
      if (p.v === null || s.points[i - 1]?.v != null || s.points[i + 1]?.v != null) return;
      el('circle', { cx: f.x(p.day), cy: f.y(p.v), r: 4, fill: s.colour, stroke: 'var(--panel)', 'stroke-width': 2 }, f.svg);
    });
  }
  dayHover(box, f, day => {
    const out: TipLine[] = [dayName(day)];
    for (const s of series) {
      const p = s.points.find(q => q.day === day);
      out.push({ colour: s.colour, text: `${s.name}: ${p && p.v !== null ? fmt(p.v) : 'no figure'}` });
    }
    return out;
  });
}

/** Horizontal bars: rows [{label, segs: [v...]}], one colour a segment */
export function hbars(box: HTMLElement, rows: { label: string; colour?: string; segs: number[] }[], segs: Series[], opts: { empty?: string; fmt?: (v: number) => string; total?: boolean; hatched?: number[] }): void {
  if (!rows.length) return empty(box, opts.empty ?? 'Nothing yet.');
  const fmt = opts.fmt ?? num;
  const rh = 26, H = rows.length * rh + 22;
  const { W, svg } = svgIn(box, H);
  const probe = el('text', { class: 'ex-strong' }, svg);
  let lw = 40;
  for (const r of rows) { probe.textContent = r.label; lw = Math.max(lw, probe.getComputedTextLength()); }
  probe.remove();
  lw = Math.min(lw + 10, W * 0.38);
  const max = Math.max(1, ...rows.map(r => r.segs.reduce((a, b) => a + b, 0)));
  const tk = ticks(0, max, W < 480 ? 2 : 4), top = tk[tk.length - 1];
  const X = (v: number) => lw + v / top * (W - lw - 14);
  for (const t of tk) {
    el('line', { x1: X(t), x2: X(t), y1: 0, y2: H - 18, stroke: GRID }, svg);
    el('text', { x: X(t), y: H - 4, 'text-anchor': 'middle' }, svg).textContent = short(t);
  }
  rows.forEach((r, i) => {
    const y = i * rh + 4;
    const lab = el('text', { x: lw - 8, y: y + 13, 'text-anchor': 'end', class: 'ex-strong' }, svg);
    let name = r.label;
    lab.textContent = name;
    while (lab.getComputedTextLength() > lw - 10 && name.length > 3) { name = name.slice(0, -2); lab.textContent = name + '…'; }
    let acc = 0;
    r.segs.forEach((v, j) => {
      if (v <= 0) return;
      const x0 = X(acc) + (acc > 0 ? 1 : 0), x1 = X(acc + v);
      const hatch = opts.hatched?.includes(j);
      el('rect', { x: x0, y: y + 2, width: Math.max(0.75, x1 - x0), height: 16, rx: 2, fill: r.colour ?? segs[j].colour, ...(hatch ? { 'fill-opacity': 0.45 } : {}) }, svg);
      if (hatch) el('rect', { x: x0, y: y + 2, width: Math.max(0.75, x1 - x0), height: 16, rx: 2, fill: `url(#${hatchIn(svg)})` }, svg);
      acc += v;
    });
    const hit = el('rect', { x: 0, y, width: W, height: rh - 2, fill: 'transparent' }, svg);
    tip(hit, [r.label, ...r.segs.map((v, j) => ({ colour: r.colour ?? segs[j].colour, text: `${segs[j].name}: ${fmt(v)}` })),
      ...(opts.total ? ['Total: ' + fmt(r.segs.reduce((a, b) => a + b, 0))] : [])]);
  });
}

export function legend(box: HTMLElement, items: { name: string; colour: string; kind?: 'line' | 'dot' | 'hatch' }[]): void {
  box.replaceChildren();
  for (const it of items) {
    const s = document.createElement('span'), i = document.createElement('i');
    if (it.kind) i.className = 'ex-' + it.kind;
    i.style.background = it.colour;
    s.appendChild(i); s.appendChild(document.createTextNode(it.name)); box.appendChild(s);
  }
}
