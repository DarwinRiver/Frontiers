// Fleet cards (#9): a trading-card image of a fleet with its whole program
// stored in a visible "code strip" of small shaded blocks, in Advolition's card
// format (its Code/src/cards.ts). The image shows both sides of the card next
// to each other: the front (name, art, description) and the back (a listing of
// the code above the code strip, which grows to fit). Cards are shared as
// images; loading one in the workshop reads the code back out.
//
// How the code strip works:
// - The code is compressed, followed by a checksum, and split into Reed-Solomon
//   blocks (the error correction QR codes use), so small damage is repaired and
//   anything worse is rejected rather than loaded garbled.
// - Each block of the strip is one of four brightness levels (2 bits). JPEG
//   compression keeps brightness much better than colour, so the strip survives
//   re-compression even though it is tinted to match the card.
// - The bottom row of the strip is a calibration row of all four shades, and the
//   strip sits at a fixed place on the card, so it is found and read correctly
//   even after the image is resized.
// - The header starts "FRN", so an Advolition robot card isn't taken for a fleet.

import { cardLevel, type CardLevel } from './level.ts';

// ------------------------------------------------------------------------
// Card geometry. Each side of the card is 750 x 1050 (2.5 x 3.5 inches at
// 300 dpi); the image shows the front and the back side by side.
// ------------------------------------------------------------------------
export const SIDE = 750;
export const WIDTH = 2 * SIDE, HEIGHT = 1050;
export const LOAD_URL = 'https://ludocia.github.io/Frontiers/';
const CELL = 3;                                   // size of one strip block, in pixels
const MIN_DATA_ROWS = 8;

// Where a card's strip is. The strip is anchored at its bottom edge and grows
// upwards only as far as the code needs. Row 0 (the bottom row) is
// calibration; data rows stack above it.
interface Layout { width: number, height: number, x: number, bottom: number, cols: number, rows: number, maxBlocks: number }
const layout = (width: number, x: number, bottom: number, maxHeight: number): Layout => {
    const cols = Math.floor(690 / CELL), rows = Math.floor(maxHeight / CELL);
    const capacity = Math.floor((cols * (rows - 1)) / 4);
    return { width, height: HEIGHT, x, bottom, cols, rows, maxBlocks: Math.floor((capacity - META_DATA - META_PARITY) / (RS_DATA + RS_PARITY)) };
};
const RS_DATA = 223, RS_PARITY = 32;              // Reed-Solomon (255, 223): fixes 16 bad bytes per block
const META_DATA = 8, META_PARITY = 16;            // a small, heavily protected header
/** Cards made now: the strip fills the back, up to just under the title bar. */
const CARD = layout(WIDTH, SIDE + 30, 966, 864);
const rowTop = (L: Layout, row: number) => L.bottom - (row + 1) * CELL;

const MAGIC = [70, 82, 78, 1];                    // "FRN" + format version 1 (Advolition cards start "ADV")

// Four brightness levels (luma). Symbols use a Gray code, so mixing up two
// neighbouring shades only flips one bit.
const LEVEL_LUMA = [18, 92, 166, 240];
const GRAY = [0, 1, 3, 2];                        // 2-bit value -> level index
const UNGRAY = [0, 1, 3, 2];                      // level index -> 2-bit value

const MAX_PAYLOAD = CARD.maxBlocks * RS_DATA;
/** The most compressed code a card can hold, in bytes. */
export const MAX_PACKED = MAX_PAYLOAD - 4;

// ------------------------------------------------------------------------
// Reed-Solomon over GF(256), polynomial 0x11d ("Reed-Solomon codes for coders").
// Polynomials are arrays with the highest-degree coefficient first.
// ------------------------------------------------------------------------
const EXP = new Uint8Array(512), LOG = new Uint8Array(256);
(() => {
    let x = 1;
    for (let i = 0; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 256) x ^= 0x11d; }
    for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
})();
const gmul = (a: number, b: number) => (a && b) ? EXP[LOG[a] + LOG[b]] : 0;
const gdiv = (a: number, b: number) => a ? EXP[(LOG[a] + 255 - LOG[b]) % 255] : 0;
const gpow = (a: number, n: number) => EXP[(LOG[a] * n) % 255];
const ginv = (a: number) => EXP[255 - LOG[a]];

function polyMul(p: number[], q: number[]) {
    const r = new Array(p.length + q.length - 1).fill(0);
    for (let i = 0; i < p.length; i++) for (let j = 0; j < q.length; j++) r[i + j] ^= gmul(p[i], q[j]);
    return r;
}
function polyEval(p: number[], x: number) {
    let y = p[0];
    for (let i = 1; i < p.length; i++) y = gmul(y, x) ^ p[i];
    return y;
}
function polyAdd(p: number[], q: number[]) {
    const r = new Array(Math.max(p.length, q.length)).fill(0);
    for (let i = 0; i < p.length; i++) r[i + r.length - p.length] = p[i];
    for (let i = 0; i < q.length; i++) r[i + r.length - q.length] ^= q[i];
    return r;
}
const polyScale = (p: number[], x: number) => p.map(c => gmul(c, x));

function rsEncode(data: number[], nsym: number) {
    let gen = [1];
    for (let i = 0; i < nsym; i++) gen = polyMul(gen, [1, EXP[i]]);
    const out = data.concat(new Array(nsym).fill(0));
    for (let i = 0; i < data.length; i++) {
        const c = out[i];
        if (c) for (let j = 1; j < gen.length; j++) out[i + j] ^= gmul(gen[j], c);
    }
    return data.concat(out.slice(data.length));
}

/** Repairs a block. Returns its data and how many bytes were fixed, or null if it can't be repaired. */
function rsDecode(input: number[], nsym: number): { data: number[], fixed: number } | null {
    const msg = input.slice();
    const synd = [0];
    let bad = false;
    for (let i = 0; i < nsym; i++) { const v = polyEval(msg, EXP[i]); synd.push(v); if (v) bad = true; }
    if (!bad) return { data: msg.slice(0, msg.length - nsym), fixed: 0 };

    // Berlekamp-Massey: the error locator polynomial.
    let errLoc = [1], oldLoc = [1];
    for (let i = 0; i < nsym; i++) {
        const K = i + 1;
        let delta = synd[K];
        for (let j = 1; j < errLoc.length; j++) delta ^= gmul(errLoc[errLoc.length - 1 - j], synd[K - j]);
        oldLoc = oldLoc.concat([0]);
        if (delta) {
            if (oldLoc.length > errLoc.length) { const newLoc = polyScale(oldLoc, delta); oldLoc = polyScale(errLoc, ginv(delta)); errLoc = newLoc; }
            errLoc = polyAdd(errLoc, polyScale(oldLoc, delta));
        }
    }
    while (errLoc.length && errLoc[0] === 0) errLoc.shift();
    const errs = errLoc.length - 1;
    if (errs * 2 > nsym) return null;

    // Chien search: which bytes are wrong.
    const rev = errLoc.slice().reverse(), pos: number[] = [];
    for (let i = 0; i < msg.length; i++) if (polyEval(rev, gpow(2, i)) === 0) pos.push(msg.length - 1 - i);
    if (pos.length !== errs) return null;

    // Forney: the size of each error.
    const coef = pos.map(p => msg.length - 1 - p);
    let errataLoc = [1];
    for (const c of coef) errataLoc = polyMul(errataLoc, polyAdd([1], [gpow(2, c), 0]));
    const prod = polyMul(synd.slice().reverse(), errataLoc);
    const evaluator = prod.slice(Math.max(0, prod.length - errataLoc.length));
    const X = coef.map(c => gpow(2, c));
    for (let i = 0; i < X.length; i++) {
        const xiInv = ginv(X[i]);
        let prime = 1;
        for (let j = 0; j < X.length; j++) if (j !== i) prime = gmul(prime, 1 ^ gmul(xiInv, X[j]));
        if (!prime) return null;
        msg[pos[i]] ^= gdiv(gmul(X[i], polyEval(evaluator, xiInv)), prime);
    }
    for (let i = 0; i < nsym; i++) if (polyEval(msg, EXP[i])) return null;
    return { data: msg.slice(0, msg.length - nsym), fixed: errs };
}

// ------------------------------------------------------------------------
// Packing the code into bytes, and back.
// ------------------------------------------------------------------------
function crc32(bytes: Uint8Array) {
    let crc = 0xffffffff;
    for (const b of bytes) {
        let c = (crc ^ b) & 0xff;
        for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
        crc = (crc >>> 8) ^ c;
    }
    return (crc ^ 0xffffffff) >>> 0;
}
async function deflate(bytes: Uint8Array) {
    return new Uint8Array(await new Response(new Blob([bytes as BlobPart]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer());
}
async function inflate(bytes: Uint8Array) {
    return new Uint8Array(await new Response(new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
}

// Every byte is XORed with a fixed pseudo-random stream before it is drawn
// (and again after it is read), so runs of identical bytes don't show up as
// stripes. QR codes use masks for the same reason.
function scramble(bytes: number[]) {
    let s = 0x46524e31;
    return bytes.map(b => {
        s = (s + 0x6D2B79F5) >>> 0;
        let t = Math.imul(s ^ (s >>> 15), 1 | s);
        t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
        return b ^ (((t ^ (t >>> 14)) >>> 0) & 255);
    });
}

export interface Packed { bytes: number[], blocks: number, packed: number, raw: number }

/** Packs code for a card. Throws if it is too big to fit. */
export async function pack(code: string): Promise<Packed> {
    const text = new TextEncoder().encode(code);
    const packed = await deflate(text);
    const crc = crc32(text);
    const payload = Array.from(packed).concat([crc >>> 24, (crc >>> 16) & 255, (crc >>> 8) & 255, crc & 255]);
    if (payload.length > MAX_PAYLOAD) {
        throw new Error(`This script is too big to fit on a card: it packs to ${packed.length.toLocaleString()} bytes, and a card holds ${MAX_PACKED.toLocaleString()}. It can still run.`);
    }
    const blocks = Math.ceil(payload.length / RS_DATA);
    const out = rsEncode([...MAGIC, blocks, packed.length >> 8, packed.length & 255, 0], META_PARITY);
    // Encode each block, then interleave so a damaged patch is spread over many blocks.
    const encoded: number[][] = [];
    for (let b = 0; b < blocks; b++) {
        const chunk = payload.slice(b * RS_DATA, (b + 1) * RS_DATA);
        while (chunk.length < RS_DATA) chunk.push(0);
        encoded.push(rsEncode(chunk, RS_PARITY));
    }
    for (let i = 0; i < 255; i++) for (let b = 0; b < blocks; b++) out.push(encoded[b][i]);
    return { bytes: out, blocks, packed: packed.length, raw: text.length };
}

export type ReadResult = { ok: true, code: string, fixed: number } | { ok: false, reason: string };

async function unpack(bytes: number[], maxBlocks: number): Promise<ReadResult> {
    const meta = rsDecode(bytes.slice(0, META_DATA + META_PARITY), META_PARITY);
    if (!meta || MAGIC.some((m, i) => meta.data[i] !== m)) return { ok: false, reason: 'No Frontiers code strip was found on this image.' };
    const blocks = meta.data[4], length = (meta.data[5] << 8) | meta.data[6];
    if (!blocks || blocks > maxBlocks) return { ok: false, reason: "The card's code strip is damaged." };
    const body = bytes.slice(META_DATA + META_PARITY);
    let packed: number[] = [], fixed = meta.fixed;
    for (let b = 0; b < blocks; b++) {
        const block: number[] = [];
        for (let i = 0; i < 255; i++) block.push(body[i * blocks + b]);
        const r = rsDecode(block, RS_PARITY);
        if (!r) return { ok: false, reason: "The card's code strip is too damaged to repair. The image was probably re-compressed or shrunk too much; try the original image." };
        fixed += r.fixed;
        packed = packed.concat(r.data);
    }
    const c = packed.slice(length, length + 4);
    const crc = ((c[0] << 24) | (c[1] << 16) | (c[2] << 8) | c[3]) >>> 0;
    let text: Uint8Array;
    try { text = await inflate(new Uint8Array(packed.slice(0, length))); }
    catch (e) { return { ok: false, reason: "The card's code could not be unpacked." }; }
    if (crc32(text) !== crc) return { ok: false, reason: "The card's code failed its checksum, so it wasn't loaded." };
    return { ok: true, code: new TextDecoder('utf-8', { ignoreBOM: true }).decode(text), fixed };
}

// ------------------------------------------------------------------------
// What the card shows about a fleet, read from its code.
// ------------------------------------------------------------------------
export interface FleetInfo {
    name: string,
    tagline: string,
    abilities: string[],
    traits: string[],
    fields: { [key: string]: string },
    lines: number,
}

// A fleet's name: its "// @name" field, or else "Unnamed Fleet".
function fleetName(code: string): string {
    const named = code.match(/^\s*\/\/\s*@name\s+(\S.*)$/m);
    if (named) return named[1].trim() || 'Unnamed Fleet';
    return 'Unnamed Fleet';
}

// The card fields a fleet's code can set.
export const FIELDS = ['name', 'description', 'designer', 'author', 'version', 'colour', 'color', 'traits', 'start', 'level'];

// Card fields in the code that aren't known (probably misspelled), each
// with the known field it most likely meant, if one is close.
export function unknownFields(code: string): { field: string, meant: string }[] {
    const distance = (a: string, b: string) => {
        const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
        for (let j = 1; j <= b.length; j++) d[0][j] = j;
        for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++)
            d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        return d[a.length][b.length];
    };
    return Object.keys(describe(code).fields).filter(f => !FIELDS.includes(f)).map(field => {
        const best = FIELDS.map(k => ({ k, d: distance(field, k) })).sort((x, y) => x.d - y.d)[0];
        return { field, meant: best.d <= 2 ? best.k : '' };
    });
}

// Problems with a fleet's card fields, in words (none: []).
// A name cut to 30 characters, at the end of a word where there is one.
function shortName(name: string): string {
    if (name.length <= 30) return name;
    const cut = name.slice(0, 31), space = cut.lastIndexOf(' ');
    return (space >= 15 ? cut.slice(0, space) : name.slice(0, 30)).trim();
}

export function fieldWarnings(code: string): string[] {
    const warnings: string[] = [];
    const unknown = unknownFields(code).map(u => `"@${u.field}"${u.meant ? ` (did you mean @${u.meant}?)` : ''}`);
    if (unknown.length) warnings.push(`This code has a card field the game doesn't know: ${unknown.join(', ')}. The fields are @${FIELDS.filter(f => f !== 'color' && f !== 'author').join(', @')}.`);
    const fields = describe(code).fields;
    const colour = (fields.colour || fields.color || '').trim();
    if (colour && !Object.prototype.hasOwnProperty.call(COLOURS, colour.toLowerCase()))
        warnings.push(`"@colour ${colour}" isn't one of the card colours, so a colour is picked for it. The colours are ${Object.keys(COLOURS).join(', ')}.`);
    const name = (fields.name || '').replace(/\s+/g, ' ').trim();
    if (name.length > 30) warnings.push(`The @name is longer than 30 characters, so it is cut to "${shortName(name)}".`);
    if (!fields.name && /\/\*[\s\S]*?@name\b[\s\S]*?\*\//.test(code))
        warnings.push('Card fields such as @name only count in // comment lines at the very top of the code, not inside /* */.');
    return warnings;
}

/**
 * Reads what the card shows from the comment block at the top of the code: the
 * fields "// @name", "// @description", "// @designer" (or "// @author"),
 * "// @version", "// @colour" and "// @traits", a tagline (the first comment
 * line) and a numbered list of abilities. Without @traits, traits are guessed
 * from the code.
 */
export function describe(code: string): FleetInfo {
    const className = fleetName(code);
    const header: string[] = [];
    for (const line of code.split('\n')) {
        const t = line.trim();
        if (t.startsWith('//')) header.push(t.replace(/^\/\/\s*/, ''));
        else if (!t) header.push('');      // a blank line ends a description, as a blank comment line does
        else break;
    }
    // A description or traits list can continue on the following comment
    // lines, up to a blank one; the other fields are one line each.
    const fields: { [key: string]: string } = {};
    let field: string | null = null;
    for (const l of header) {
        const m = l.match(/^@(\w+)\s*(.*)$/);
        if (m) { field = m[1].toLowerCase(); fields[field] = m[2].trim(); if (!['description', 'traits'].includes(field)) field = null; }
        else if (field && l) fields[field] += ' ' + l;
        else field = null;
    }
    if (!fields.designer && fields.author) fields.designer = fields.author;
    // The fleet's name: its "// @name" field.
    const name = shortName((fields.name || '').replace(/\s+/g, ' ').trim()) || className;
    const plain = header.filter(l => l && !/^@\w+/.test(l));
    const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    let tagline = (plain[0] || '').replace(new RegExp('^(' + escape(name) + '|' + escape(className) + '):\\s*', 'iu'), '');
    tagline = tagline.charAt(0).toUpperCase() + tagline.slice(1);
    const abilities: string[] = [];
    let inAbility = false;
    for (const l of header) {
        if (/^\d+\.\s/.test(l)) { abilities.push(l.replace(/^\d+\.\s*/, '')); inAbility = true; }
        else if (inAbility && l) abilities[abilities.length - 1] += ' ' + l;
        else inAbility = false;
    }
    // Trait badges: the code's "// @traits" field (a comma-separated
    // list), or else guessed from the code, the most telling first.
    let traits: string[] = [];
    if (fields.traits) traits = fields.traits.split(',').map(t => t.trim()).filter(t => t).slice(0, 6);
    else {
        const uses = (re: RegExp) => re.test(code);
        if (uses(/\.survey\(|offerSurvey\(/)) traits.push('Explorer');
        if (uses(/\.mine\(/)) traits.push('Miner');
        if (uses(/\.make\(['"](?:fuel|metal|water)/)) traits.push('Refiner');
        if (uses(/\.make\(['"](?:plate|circuit)/)) traits.push('Manufacturer');
        if (uses(/\.make\(/) && uses(/hull kit|engine|mining bot|assembler/)) traits.push('Assembler');
        if (uses(/\.launch\(/)) traits.push('Builder');
        if (uses(/\.(?:offer|bid)\(/)) traits.push('Trader');
        if (uses(/\.contract\(|\.deliver\(/)) traits.push('Contractor');
        if (uses(/\.wait\([^)]*\{/)) traits.push('Patient');
        traits = traits.slice(0, 6);
    }
    return { name, tagline, abilities, traits, fields, lines: code.split('\n').length };
}

// ------------------------------------------------------------------------
// Drawing.
// ------------------------------------------------------------------------
function hashString(s: string) {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
}
const hsl = (h: number, s: number, l: number) => `hsl(${h},${s}%,${l}%)`;

/**
 * The card colours: hues spaced so that each looks different (an evenly
 * spread hue would come out green far too often, because a wide band of
 * hues all looks green).
 */
export const COLOURS: { [name: string]: number } = {
    red: 0, vermilion: 18, orange: 34, gold: 50, lime: 85, green: 135, teal: 172,
    cyan: 192, sky: 210, blue: 232, indigo: 255, violet: 278, magenta: 305, pink: 332,
};

/**
 * The card's colour (its hue, 0-359): the one named by the code's
 * "// @colour" field, or else one picked from its name and designer (so it
 * stays the same when the code is edited).
 */
export function hueOf(code: string) {
    const fields = describe(code).fields;
    const named = (fields.colour || fields.color || "").trim().toLowerCase();
    if (Object.prototype.hasOwnProperty.call(COLOURS, named)) return COLOURS[named];
    const hues = Object.values(COLOURS);
    return hues[hashString(fleetName(code) + '|' + (fields.designer || '')) % hues.length];
}

// An RGB colour of exactly the given luma, in the card's hue.
function stripColour(hue: number, luma: number) {
    const c = document.createElement('canvas').getContext('2d') as CanvasRenderingContext2D;
    c.fillStyle = hsl(hue, 55, 50);
    c.fillRect(0, 0, 1, 1);
    const [r, g, b] = c.getImageData(0, 0, 1, 1).data;
    const base = 0.299 * r + 0.587 * g + 0.114 * b;
    let k: number;
    if (luma <= base) { k = luma / base; return [r * k, g * k, b * k].map(Math.round); }
    k = (luma - base) / (255 - base);
    return [r + (255 - r) * k, g + (255 - g) * k, b + (255 - b) * k].map(Math.round);
}

// Draws one line of text no wider than maxW: the font shrinks down to
// minSize, and then the text is cut short with "…".
function fitText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, maxW: number, font: (size: number) => string, size: number, minSize: number) {
    ctx.font = font(size);
    while (size > minSize && ctx.measureText(text).width > maxW) ctx.font = font(--size);
    if (ctx.measureText(text).width > maxW) {
        while (text && ctx.measureText(text + '…').width > maxW) text = text.slice(0, -1);
        text += '…';
    }
    ctx.fillText(text, x, y);
}

function wrapText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, maxW: number, lineH: number, maxLines: number) {
    const words = text.split(/\s+/);
    let line = '', lines = 0;
    for (let i = 0; i < words.length; i++) {
        const test = line ? line + ' ' + words[i] : words[i];
        if (ctx.measureText(test).width > maxW && line) {
            if (lines === maxLines - 1) {
                while (ctx.measureText(line + '…').width > maxW) line = line.slice(0, -1);
                ctx.fillText(line + '…', x, y);
                return y + lineH;
            }
            ctx.fillText(line, x, y, maxW); y += lineH; lines++; line = words[i];
        } else line = test;
    }
    if (line) { ctx.fillText(line, x, y, maxW); y += lineH; }
    return y;
}

// The fleet's art: its drones arriving at a new star. It is drawn from the
// fleet's name and designer (not its whole code), so it stays the same when the
// code is edited, and every fleet's system looks different.
function drawFleetArt(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, seed: number, hue: number) {
    const rnd = (n: number) => { seed = Math.imul(seed ^ (seed >>> 15), 2246822507) >>> 0; seed = (seed ^ (seed >>> 13)) >>> 0; return (seed % 10000) / 10000 * n; };
    const bg = ctx.createLinearGradient(x, y, x + w, y + h);
    bg.addColorStop(0, hsl(hue, 35, 10)); bg.addColorStop(1, hsl((hue + 40) % 360, 40, 4));
    ctx.fillStyle = bg; ctx.fillRect(x, y, w, h);
    for (let k = 0; k < 140; k++) {                       // background stars
        ctx.globalAlpha = 0.25 + rnd(0.6);
        ctx.fillStyle = '#fff'; ctx.fillRect(x + rnd(w), y + rnd(h), 1 + rnd(1.5), 1 + rnd(1.5));
    }
    ctx.globalAlpha = 1;
    // The star, off to one side, and its orbits
    const sx = x + w * (0.22 + rnd(0.18)), sy = y + h * (0.3 + rnd(0.4));
    const starHue = [48, 30, 205, 12][Math.floor(rnd(4))];
    const glow = ctx.createRadialGradient(sx, sy, 4, sx, sy, 130);
    glow.addColorStop(0, hsl(starHue, 100, 85)); glow.addColorStop(0.25, hsl(starHue, 90, 60)); glow.addColorStop(1, 'transparent');
    ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(sx, sy, 130, 0, 7); ctx.fill();
    ctx.fillStyle = hsl(starHue, 100, 90); ctx.beginPath(); ctx.arc(sx, sy, 26, 0, 7); ctx.fill();
    const tilt = 0.35 + rnd(0.2), planets: [number, number, number][] = [];
    for (let k = 0; k < 4; k++) {
        const r = 95 + k * (75 + rnd(30));
        ctx.strokeStyle = hsl(hue, 30, 30); ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.ellipse(sx, sy, r, r * tilt, 0, 0, 7); ctx.stroke();
        const a = rnd(Math.PI * 2), size = 7 + rnd(16);
        planets.push([sx + r * Math.cos(a), sy + r * tilt * Math.sin(a), size]);
    }
    for (const [px, py, size] of planets) {
        const g = ctx.createRadialGradient(px - size / 3, py - size / 3, 1, px, py, size);
        g.addColorStop(0, hsl((hue + 140 + rnd(120)) % 360, 35, 70)); g.addColorStop(1, hsl((hue + 140) % 360, 30, 20));
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(px, py, size, 0, 7); ctx.fill();
    }
    // The fleet: drones streaming in from the right edge towards one planet
    const [tx, ty] = planets[Math.floor(rnd(planets.length))];
    const drones = 9 + Math.floor(rnd(9));
    for (let k = 0; k < drones; k++) {
        const t = k / drones, spread = 40 + t * 120;
        const dx = tx + (x + w - tx) * t + rnd(spread) - spread / 2 + 20, dy = ty + (y + h * 0.15 - ty) * t + rnd(spread) - spread / 2 + 30;
        const angle = Math.atan2(ty - dy, tx - dx), size = 7 + rnd(5);
        ctx.save(); ctx.translate(dx, dy); ctx.rotate(angle);
        const trail = ctx.createLinearGradient(-size * 6, 0, 0, 0);
        trail.addColorStop(0, 'transparent'); trail.addColorStop(1, hsl(hue, 90, 65));
        ctx.fillStyle = trail; ctx.fillRect(-size * 6, -1.5, size * 6, 3);
        ctx.beginPath(); ctx.moveTo(size * 1.4, 0); ctx.lineTo(-size, size * 0.8); ctx.lineTo(-size * 0.5, 0); ctx.lineTo(-size, -size * 0.8); ctx.closePath();
        ctx.fillStyle = hsl(hue, 70, 70); ctx.fill();
        ctx.lineWidth = 1.5; ctx.strokeStyle = 'rgba(0,0,0,0.6)'; ctx.stroke();
        ctx.restore();
    }
}

/**
 * Draws a fleet's card onto a canvas, with its code in the code strip.
 * Throws if the code is too big to fit on a card.
 */
export async function draw(canvas: HTMLCanvasElement, code: string) {
    const packed = await pack(code);
    const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
    canvas.width = WIDTH; canvas.height = HEIGHT;
    const info = describe(code);
    const seed = hashString(code), hue = hueOf(code);
    const artSeed = hashString(info.name + '|' + (info.fields.designer || ''));   // the portrait survives edits
    const cardID = crc32(new TextEncoder().encode(code)).toString(16).toUpperCase().padStart(8, '0');

    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, WIDTH, HEIGHT);
    drawFront(ctx, info, packed, artSeed, hue, cardID);
    const level = cardLevel(code);
    if (level?.valid) drawLevel(ctx, level, hue);
    ctx.save(); ctx.translate(SIDE, 0);
    const stripTop = drawBackFrame(ctx, info, packed, hue, cardID, code);
    ctx.restore();
    drawStrip(ctx, packed, seed, hue, stripTop);
    return { info, packed, hue };
}

// The level the fleet's colony reached (see level.ts): a badge in the art window's top corner.
function drawLevel(ctx: CanvasRenderingContext2D, level: CardLevel, hue: number) {
    const w = 190, h = 92, x = SIDE - 30 - 14 - w, y = 114 + 14;
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.6)'; ctx.shadowBlur = 12;
    ctx.fillStyle = 'rgba(12,12,12,0.85)'; ctx.beginPath(); ctx.roundRect(x, y, w, h, 14); ctx.fill();
    ctx.restore();
    ctx.lineWidth = 3; ctx.strokeStyle = hsl(hue, 80, 65); ctx.beginPath(); ctx.roundRect(x, y, w, h, 14); ctx.stroke();
    ctx.textAlign = 'left'; ctx.fillStyle = hsl(hue, 80, 78); ctx.font = 'bold 18px Arial';
    ctx.fillText('LEVEL', x + 16, y + 30);
    ctx.textAlign = 'right'; ctx.fillStyle = '#fff'; ctx.font = 'bold 48px Arial';
    ctx.fillText(String(level.level), x + w - 16, y + 50);
    ctx.textAlign = 'left'; ctx.fillStyle = '#ddd';
    fitText(ctx, level.name, x + 16, y + h - 14, w - 32, size => `${size}px Arial`, 17, 11);
}

// A card side's frame, background and footer (where to load the card).
function drawSideFrame(ctx: CanvasRenderingContext2D, hue: number) {
    ctx.beginPath(); ctx.roundRect(6, 6, SIDE - 12, HEIGHT - 12, 34);
    const frame = ctx.createLinearGradient(0, 0, SIDE, HEIGHT);
    frame.addColorStop(0, hsl(hue, 55, 45)); frame.addColorStop(1, hsl((hue + 40) % 360, 55, 28));
    ctx.fillStyle = frame; ctx.fill();
    ctx.beginPath(); ctx.roundRect(22, 22, SIDE - 44, HEIGHT - 44, 22); ctx.fillStyle = '#141414'; ctx.fill();

    const y = CARD.bottom + 12;
    ctx.fillStyle = hsl(hue, 45, 22); ctx.beginPath(); ctx.roundRect(30, y, SIDE - 60, 38, 10); ctx.fill();
    ctx.font = 'bold 19px Arial'; ctx.textAlign = 'left';
    const lead = 'Load this card at ';
    const startX = SIDE / 2 - (ctx.measureText(lead).width + ctx.measureText(LOAD_URL).width) / 2;
    ctx.fillStyle = '#fff'; ctx.fillText(lead, startX, y + 26);
    ctx.fillStyle = hsl(hue, 85, 78); ctx.fillText(LOAD_URL, startX + ctx.measureText(lead).width, y + 26);
}

function drawFront(ctx: CanvasRenderingContext2D, info: FleetInfo, packed: Packed, seed: number, hue: number, cardID: string) {
    drawSideFrame(ctx, hue);

    // Title bar
    ctx.fillStyle = hsl(hue, 45, 22); ctx.beginPath(); ctx.roundRect(30, 30, SIDE - 60, 74, 14); ctx.fill();
    ctx.font = 'bold 20px Arial'; ctx.textAlign = 'right'; ctx.fillStyle = hsl(hue, 80, 80);
    ctx.fillText('FRONTIERS', SIDE - 48, 74);
    const nameSpace = SIDE - 96 - ctx.measureText('FRONTIERS').width - 24;
    ctx.textAlign = 'left'; ctx.fillStyle = '#fff';
    fitText(ctx, info.name, 48, 80, nameSpace, size => `bold ${size}px Arial`, 40, 24);

    // Art window
    ctx.save(); ctx.beginPath(); ctx.roundRect(30, 114, SIDE - 60, 380, 14); ctx.clip();
    drawFleetArt(ctx, 30, 114, SIDE - 60, 380, seed, hue);
    ctx.restore();
    ctx.lineWidth = 3; ctx.strokeStyle = hsl(hue, 50, 40); ctx.beginPath(); ctx.roundRect(30, 114, SIDE - 60, 380, 14); ctx.stroke();

    // Trait badges
    let tx = 30;
    ctx.font = 'bold 17px Arial'; ctx.textAlign = 'left';
    for (const t of info.traits) {
        const w = ctx.measureText(t).width + 26;
        if (tx + w > SIDE - 30) break;
        ctx.fillStyle = hsl(hue, 50, 28); ctx.beginPath(); ctx.roundRect(tx, 512, w, 32, 16); ctx.fill();
        ctx.fillStyle = '#fff'; ctx.fillText(t, tx + 13, 534);
        tx += w + 8;
    }

    // Text box
    const boxBottom = 880;
    ctx.fillStyle = '#1e1e1e'; ctx.beginPath(); ctx.roundRect(30, 556, SIDE - 60, boxBottom - 556, 12); ctx.fill();
    let y = 588;
    const f = info.fields;
    ctx.textAlign = 'left';
    if (f.description || f.designer || f.version) {
        // The code's special fields: description, designer and version.
        const details = [['Designed by', f.designer], ['Version', f.version]].filter(([, v]) => v);
        const detailSpace = details.length ? details.length * 26 + 14 : 0;
        if (f.description) {
            ctx.fillStyle = '#eee'; ctx.font = 'italic 20px Georgia, serif';
            y = wrapText(ctx, f.description, 48, y, SIDE - 96, 26, Math.max(1, Math.floor((boxBottom - y - detailSpace) / 26))) + 8;
        }
        for (const [label, value] of details) {
            ctx.font = 'bold 17px Arial'; ctx.fillStyle = hsl(hue, 70, 65); ctx.fillText(label, 48, y);
            const lw = ctx.measureText(label + '  ').width;
            ctx.fillStyle = '#e6e6e6';
            fitText(ctx, value, 48 + lw, y, SIDE - 96 - lw, size => `${size}px Arial`, 17, 13);
            y += 26;
        }
    } else {
        // Otherwise: the first comment line and the numbered list.
        ctx.fillStyle = '#eee'; ctx.font = 'italic 19px Georgia, serif';
        if (info.tagline) y = wrapText(ctx, info.tagline, 48, y, SIDE - 96, 24, 2) + 6;
        ctx.font = '17px Arial';
        for (const a of info.abilities) {
            if (y + 22 > boxBottom) break;
            ctx.fillStyle = hsl(hue, 70, 65); ctx.fillText('◆', 48, y);
            ctx.fillStyle = '#cfcfcf';
            y = wrapText(ctx, a, 72, y, SIDE - 120, 22, Math.floor((boxBottom - y) / 22) > 3 ? 2 : 1);
        }
    }

    // Stats panel
    ctx.fillStyle = hsl(hue, 30, 15); ctx.beginPath(); ctx.roundRect(30, 892, SIDE - 60, 66, 12); ctx.fill();
    ctx.font = 'bold 14px Arial'; ctx.fillStyle = hsl(hue, 60, 70); ctx.textAlign = 'left';
    ctx.fillText(`CARD ID ${cardID}`, 48, 918);
    ctx.textAlign = 'right'; ctx.fillStyle = '#bdbdbd';
    ctx.fillText('Full code on the back ▸', SIDE - 48, 918);
    ctx.textAlign = 'left'; ctx.font = '15px Arial'; ctx.fillStyle = '#d8d8d8';
    ctx.fillText(`${info.lines.toLocaleString()} lines · ${packed.raw.toLocaleString()} bytes of code · uses ${Math.max(1, Math.round(100 * packed.packed / MAX_PACKED))}% of the card`, 48, 944);
}

// The back: frame, title bar and a listing of the code above the strip.
// Returns the top of the strip.
function drawBackFrame(ctx: CanvasRenderingContext2D, info: FleetInfo, packed: Packed, hue: number, cardID: string, code: string) {
    drawSideFrame(ctx, hue);

    ctx.fillStyle = hsl(hue, 45, 22); ctx.beginPath(); ctx.roundRect(30, 30, SIDE - 60, 54, 14); ctx.fill();
    ctx.font = 'bold 15px Arial'; ctx.textAlign = 'right'; ctx.fillStyle = hsl(hue, 80, 80);
    ctx.fillText(`CARD ID ${cardID}`, SIDE - 48, 63);
    const idWidth = ctx.measureText(`CARD ID ${cardID}`).width;
    ctx.textAlign = 'left'; ctx.fillStyle = '#fff';
    fitText(ctx, `${info.name} · source code`, 48, 64, SIDE - 120 - idWidth, size => `bold ${size}px Arial`, 22, 14);

    const rows = stripRows(packed);
    const stripTop = rowTop(CARD, rows - 1);

    // The code itself, as far as it fits above the strip.
    const listTop = 100, listBottom = stripTop - 40;
    if (listBottom - listTop > 40) {
        ctx.fillStyle = '#0d0d0d'; ctx.beginPath(); ctx.roundRect(30, listTop, SIDE - 60, listBottom - listTop, 10); ctx.fill();
        ctx.save(); ctx.beginPath(); ctx.rect(30, listTop, SIDE - 60, listBottom - listTop); ctx.clip();
        const lineH = 13, lines = code.replace(/\t/g, '    ').split('\n');
        const fits = Math.floor((listBottom - listTop - 16) / lineH);
        ctx.font = '11px ui-monospace, Menlo, Consolas, monospace'; ctx.textAlign = 'left';
        for (let n = 0; n < Math.min(fits, lines.length); n++) {
            const line = (n === fits - 1 && lines.length > fits) ? `… ${(lines.length - n).toLocaleString()} more lines in the code strip` : lines[n];
            ctx.fillStyle = /^\s*\/\//.test(line) ? '#6a9955' : '#c8c8c8';
            ctx.fillText(line, 44, listTop + 18 + n * lineH);
        }
        ctx.restore();
    }

    // Strip caption
    ctx.font = 'bold 13px Arial'; ctx.fillStyle = '#9a9a9a'; ctx.textAlign = 'left';
    ctx.fillText('CODE STRIP', 30, stripTop - 10);
    ctx.textAlign = 'right';
    ctx.fillText(`${info.lines.toLocaleString()} lines · ${packed.raw.toLocaleString()} bytes · packed ${packed.packed.toLocaleString()} of ${MAX_PACKED.toLocaleString()}`, SIDE - 30, stripTop - 10);
    return stripTop;
}

// How many strip rows (calibration included) a packed code needs.
function stripRows(packed: Packed) {
    return 1 + Math.max(MIN_DATA_ROWS, Math.ceil(packed.bytes.length * 4 / CARD.cols));
}

// The code strip: calibration row at the bottom, data rows stacked upwards,
// then random shades to fill out the last row.
function drawStrip(ctx: CanvasRenderingContext2D, packed: Packed, seed: number, hue: number, stripTop: number) {
    const symbols: number[] = [];
    for (const byte of scramble(packed.bytes)) for (let s = 6; s >= 0; s -= 2) symbols.push(GRAY[(byte >> s) & 3]);
    const rows = stripRows(packed), cols = CARD.cols;
    const levels = LEVEL_LUMA.map(l => stripColour(hue, l));
    const img = ctx.createImageData(cols * CELL, rows * CELL);
    const fill = (col: number, row: number, level: number) => {
        const [r, g, b] = levels[level], top = (rows - 1 - row) * CELL;
        for (let dy = 0; dy < CELL; dy++) for (let dx = 0; dx < CELL; dx++) {
            const p = ((top + dy) * cols * CELL + col * CELL + dx) * 4;
            img.data[p] = r; img.data[p + 1] = g; img.data[p + 2] = b; img.data[p + 3] = 255;
        }
    };
    let k = 0, filler = seed;
    const nextFiller = () => {
        filler = (filler + 0x6D2B79F5) >>> 0;
        let t = Math.imul(filler ^ (filler >>> 15), 1 | filler);
        t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
        return ((t ^ (t >>> 14)) >>> 0) % 4;
    };
    for (let row = 0; row < rows; row++) for (let col = 0; col < cols; col++) {
        if (row === 0) fill(col, row, Math.floor(col / 2) % 4);
        else if (k < symbols.length) fill(col, row, symbols[k++]);
        else fill(col, row, nextFiller());
    }
    ctx.putImageData(img, CARD.x, stripTop);
    ctx.lineWidth = 2; ctx.strokeStyle = hsl(hue, 50, 40);
    ctx.strokeRect(CARD.x - 3, stripTop - 3, cols * CELL + 6, rows * CELL + 6);
}

/**
 * Reads the code back out of a card image (an <img>, ImageBitmap or canvas).
 * The strip is found by scaling its position to the image's size. If that
 * fails, nearby framings are tried too, so a card with a thin border around
 * it, or slightly cropped or shifted, still loads.
 */
export async function read(source: CanvasImageSource & { width: number, height: number }): Promise<ReadResult> {
    const w = source.width, h = source.height;
    if (!w || !h) return { ok: false, reason: "This image couldn't be read." };
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const ctx = c.getContext('2d') as CanvasRenderingContext2D;
    ctx.drawImage(source, 0, 0);
    const data = ctx.getImageData(0, 0, w, h).data;

    // A portrait image may be just the back of a card.
    const portrait = Math.abs(w / h - SIDE / HEIGHT) < Math.abs(w / h - WIDTH / HEIGHT);
    const layouts = [CARD];
    const basesFor = (): Frame[] => portrait ? [[-w, 0, 2 * w, h]] : [[0, 0, w, h]];

    // A framing that is nearly right can find the strip's header but misread
    // the rows further down, so keep looking until the whole code checks out.
    let found: ReadResult | null = null;
    const tryAll = async (angle: number, bases: (L: Layout) => Frame[], reach: number) => {
        for (const L of layouts) for (const base of bases(L)) for (const [left, top, cw, ch] of framings(base, L, reach)) {
            if (cw < L.width / 4 || ch < L.height / 4) continue;
            const result = await readAt(L, data, w, h, left, top, cw / L.width, ch / L.height, angle);
            if (result && result.ok) return result;
            if (result && !found) found = result;
        }
        return null;
    };

    // First as it is: allowing for a border, crop or shift.
    const straight = await tryAll(0, basesFor, 16);
    if (straight) return straight;

    // Then turned slightly, as when a photo or scan is a little crooked. The
    // card either fills the image (rotated in place) or sits inside the
    // larger canvas the rotation made.
    for (const angle of [0.5, -0.5, 1, -1, 1.5, -1.5, 2, -2, 3, -3]) {
        const a = angle * Math.PI / 180, cos = Math.cos(a), sin = Math.abs(Math.sin(a));
        const inner: Frame = [0, 0, (w * cos - h * sin) / Math.cos(2 * a), (h * cos - w * sin) / Math.cos(2 * a)];
        inner[0] = (w - inner[2]) / 2; inner[1] = (h - inner[3]) / 2;
        const result = await tryAll(a, () => [...basesFor(), inner], 6);
        if (result) return result;
    }
    return found || { ok: false, reason: 'No Frontiers code strip was found on this image.' };
}

// [left, top, card width, card height] in image pixels.
type Frame = [number, number, number, number];

// Framings near a base one: the base itself, then a border (or crop) on
// every side, or the card shifted, by up to `reach` card pixels, nearest first.
function framings(base: Frame, L: Layout, reach: number): Frame[] {
    const [l, t, cw, ch] = base;
    const list: Frame[] = [base];
    const unit = cw / L.width;                        // one card pixel
    const steps: number[] = [];
    for (let d = 1; d <= Math.max(1, Math.round(reach * unit)); d++) steps.push(d, -d);
    const pairs: [number, number][] = [];
    for (const a of [0, ...steps]) for (const b of [0, ...steps]) if (a || b) pairs.push([a, b]);
    pairs.sort((p, q) => Math.abs(p[0]) + Math.abs(p[1]) - Math.abs(q[0]) - Math.abs(q[1]));
    for (const [a, b] of pairs) {
        list.push([l + a, t + b, cw - 2 * a, ch - 2 * b]);
        list.push([l + a, t + b, cw, ch]);
    }
    return list;
}

// Reads the strip, taking the card to sit at (left, top) in the image at the
// given scale. Returns null if no strip header is found there.
// If the image is turned by `angle` (radians, clockwise) around its centre,
// each sample point is turned the same way.
async function readAt(L: Layout, data: Uint8ClampedArray, w: number, h: number, left: number, top: number, sx: number, sy: number, angle = 0): Promise<ReadResult | null> {
    // Brightness at the centre of a block, averaged over a small patch
    // (just the centre pixel when turned, since the edges are blurred).
    const r = angle ? 0 : Math.max(0, Math.floor(Math.min(sx, sy) * CELL / 2 - 0.5));
    const cos = Math.cos(angle), sin = Math.sin(angle);
    const luma = (col: number, row: number) => {
        let cx = left + (L.x + (col + 0.5) * CELL) * sx, cy = top + (rowTop(L, row) + 0.5 * CELL) * sy;
        if (angle) {
            const dx = cx - w / 2, dy = cy - h / 2;
            cx = w / 2 + dx * cos - dy * sin; cy = h / 2 + dx * sin + dy * cos;
        }
        let sum = 0, n = 0;
        for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
            const px = Math.min(w - 1, Math.max(0, Math.round(cx + dx - 0.5)));
            const py = Math.min(h - 1, Math.max(0, Math.round(cy + dy - 0.5)));
            const p = (py * w + px) * 4;
            sum += 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
            n++;
        }
        return sum / n;
    };

    // Calibrate: the measured brightness of each of the four shades.
    const seen: number[][] = [[], [], [], []];
    for (let col = 0; col < L.cols; col++) seen[Math.floor(col / 2) % 4].push(luma(col, 0));
    const ref = seen.map(v => { v.sort((a, b) => a - b); return v[Math.floor(v.length / 2)]; });
    if (!(ref[0] < ref[1] && ref[1] < ref[2] && ref[2] < ref[3])) return null;   // not a calibration row
    const nearest = (v: number) => { let best = 0; for (let i = 1; i < 4; i++) if (Math.abs(v - ref[i]) < Math.abs(v - ref[best])) best = i; return best; };

    // Read upwards. The first data row holds the protected header, which says
    // how many blocks follow, so only the rows actually used are read.
    const symbols: number[] = [];
    const readRow = (row: number) => { for (let col = 0; col < L.cols; col++) symbols.push(UNGRAY[nearest(luma(col, row))]); };
    const toBytes = () => {
        const out: number[] = [];
        for (let i = 0; i + 3 < symbols.length; i += 4) out.push((symbols[i] << 6) | (symbols[i + 1] << 4) | (symbols[i + 2] << 2) | symbols[i + 3]);
        return scramble(out);
    };
    readRow(1);
    const meta = rsDecode(toBytes().slice(0, META_DATA + META_PARITY), META_PARITY);
    if (!meta || MAGIC.some((m, i) => meta.data[i] !== m)) return null;
    const needed = (META_DATA + META_PARITY + Math.min(meta.data[4], L.maxBlocks) * (RS_DATA + RS_PARITY)) * 4;
    for (let row = 2; symbols.length < needed && row < L.rows; row++) readRow(row);
    return unpack(toBytes(), L.maxBlocks);
}
