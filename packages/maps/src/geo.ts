/**
 * Every position and rectangle in this package has named fields. Libraries
 * disagree on the order (Leaflet: lat, lng; GeoJSON and MapLibre: lng, lat;
 * bounding boxes: three conventions), and a pair in the wrong order still
 * draws a map, of somewhere else.
 */

export interface LatLng {
  lat: number;
  lng: number;
}

/** A rectangle in degrees. */
export interface Bbox {
  west: number;
  south: number;
  east: number;
  north: number;
}

/** Whether a position is one Web Mercator can draw. */
export function isOnMap({ lat, lng }: LatLng): boolean {
  return Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
}

export function contains(bbox: Bbox, { lat, lng }: LatLng): boolean {
  return lng >= bbox.west && lng <= bbox.east && lat >= bbox.south && lat <= bbox.north;
}

/** The smallest rectangle round every point; undefined for none. */
export function bboxOf(points: readonly LatLng[]): Bbox | undefined {
  let box: Bbox | undefined;
  for (const { lat, lng } of points) {
    if (!box) box = { west: lng, south: lat, east: lng, north: lat };
    box.west = Math.min(box.west, lng);
    box.south = Math.min(box.south, lat);
    box.east = Math.max(box.east, lng);
    box.north = Math.max(box.north, lat);
  }
  return box;
}

/** The rectangle grown by a distance on every side. */
export function padBbox({ west, south, east, north }: Bbox, km: number): Bbox {
  const lat = km / 111;
  const lng = lat / Math.cos((((south + north) / 2) * Math.PI) / 180);
  return { west: west - lng, south: south - lat, east: east + lng, north: north + lat };
}

/*
 * Web Mercator in the unit square, the coordinates MapLibre's camera works in.
 * Written out rather than imported, so what uses it is plain arithmetic that a
 * test can run without a map.
 */
export const mercatorX = (lng: number): number => (180 + lng) / 360;
export const mercatorY = (lat: number): number =>
  (180 - (180 / Math.PI) * Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360))) / 360;
export const lngOf = (x: number): number => x * 360 - 180;
export const latOf = (y: number): number =>
  (360 / Math.PI) * Math.atan(Math.exp(((180 - y * 360) * Math.PI) / 180)) - 90;

/** MapLibre's world is `512 · 2^zoom` pixels wide. */
export const TILE_SIZE = 512;
