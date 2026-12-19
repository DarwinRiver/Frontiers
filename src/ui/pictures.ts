// Pictures rendered with the Ex Machinis render toolkit (tools/render/frontiers.py):
// a portrait for each kind of drone the samples use, three of each kind of body,
// and wide header scenes. Files live in img/, which the build copies to the site.
import { roleOf } from '../run/stats.ts';

/** Drone kinds with their own picture; any other kind gets a plain hull */
const DRONES = new Set(['explorer', 'miner', 'refiner', 'manufacturer', 'assembler', 'transporter', 'prospector']);

/** The picture of a drone with this identity */
export function dronePicture(identity: string): string {
  if (/:station\b/.test(identity)) return 'img/drones/station.webp';
  const role = roleOf(identity);
  return `img/drones/${DRONES.has(role) ? role : 'drone'}.webp`;
}

/** The picture of a body: one of three for its kind, always the same one for the same body */
export function bodyPicture(body: { id: number; kind: string }): string {
  return `img/bodies/${body.kind.replace(/ /g, '-')}-${body.id % 3}.webp`;
}

/** An <img> of a picture, loaded only when it's shown */
export function picture(src: string, cls: string, alt = ''): HTMLImageElement {
  const i = document.createElement('img');
  i.src = src; i.className = cls; i.alt = alt; i.loading = 'lazy'; i.decoding = 'async';
  return i;
}
