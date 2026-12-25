import { readFileSync } from 'node:fs';
import { bboxOf, isOnMap, type Bbox, type LatLng } from '../geo.js';
import { UsageError } from './usage.js';

/** `west,south,east,north`, the order the pmtiles tool and GeoJSON use. */
export function parseBbox(text: string): Bbox {
  const [west, south, east, north, ...rest] = text.split(',').map((part) => (part.trim() === '' ? NaN : Number(part)));
  const bbox = { west: west ?? NaN, south: south ?? NaN, east: east ?? NaN, north: north ?? NaN };
  const corners = [
    { lat: bbox.south, lng: bbox.west },
    { lat: bbox.north, lng: bbox.east },
  ];
  if (rest.length > 0 || !corners.every(isOnMap)) throw new UsageError(`--bbox takes west,south,east,north in degrees, not "${text}"`);
  if (bbox.west >= bbox.east || bbox.south >= bbox.north) {
    throw new UsageError(`--bbox ${text} is empty: the order is west,south,east,north`);
  }
  return bbox;
}

export const formatBbox = ({ west, south, east, north }: Bbox): string => [west, south, east, north].map((side) => side.toFixed(4)).join(',');

/** The rectangle round a GeoJSON file's shapes, such as a town's border. */
export function bboxOfGeoJson(file: string): Bbox {
  const points: LatLng[] = [];
  collect(JSON.parse(readFileSync(file, 'utf8')), points);
  const bbox = bboxOf(points);
  if (!bbox) throw new UsageError(`${file} has no coordinates`);
  return bbox;
}

function collect(node: unknown, points: LatLng[]): void {
  if (Array.isArray(node)) {
    const [lng, lat] = node;
    if (typeof lng === 'number' && typeof lat === 'number') points.push({ lng, lat });
    else for (const child of node) collect(child, points);
  } else if (typeof node === 'object' && node !== null) {
    for (const key of ['features', 'geometry', 'geometries', 'coordinates'] as const) {
      if (key in node) collect((node as Record<string, unknown>)[key], points);
    }
  }
}
