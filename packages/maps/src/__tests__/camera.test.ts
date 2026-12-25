import { describe, expect, it } from 'vitest';
import { constrainCamera, constrainToBbox, type Camera, type Viewport } from '../camera.js';
import { latOf, lngOf, mercatorX, mercatorY, TILE_SIZE } from '../geo.js';

const town = { west: 10, south: 50, east: 10.2, north: 50.1 };
const middle = { lng: 10.1, lat: latOf((mercatorY(50) + mercatorY(50.1)) / 2) };
const phone: Viewport = { width: 390, height: 780, minZoom: 0, maxZoom: 18 };
const desktop: Viewport = { width: 1280, height: 720, minZoom: 0, maxZoom: 18 };

/** How much of the screen's width and height lies past the rectangle, on the worse side. */
function outside(view: Viewport, { lng, lat, zoom }: Camera): { x: number; y: number } {
  const world = TILE_SIZE * 2 ** zoom;
  const past = (centre: number, low: number, high: number, length: number) => {
    const half = length / world / 2;
    return Math.max(low - (centre - half), centre + half - high) / (2 * half);
  };
  return {
    x: past(mercatorX(lng), mercatorX(town.west), mercatorX(town.east), view.width),
    y: past(mercatorY(lat), mercatorY(town.north), mercatorY(town.south), view.height),
  };
}

describe('constrainCamera', () => {
  it('leaves a camera that is well inside alone', () => {
    const camera = { ...middle, zoom: 15 };
    const held = constrainCamera(town, phone, camera);
    expect(held.lng).toBeCloseTo(camera.lng, 9);
    expect(held.lat).toBeCloseTo(camera.lat, 9);
    expect(held.zoom).toBe(15);
  });

  it.each([['a phone', phone], ['a desktop', desktop]])('stops zooming out on %s when the whole rectangle shows', (_, view) => {
    const { zoom } = constrainCamera(town, view, { ...middle, zoom: 2 });
    const world = TILE_SIZE * 2 ** zoom;
    const width = (mercatorX(town.east) - mercatorX(town.west)) * world;
    const height = (mercatorY(town.south) - mercatorY(town.north)) * world;
    expect(Math.max(width / view.width, height / view.height)).toBeCloseTo(1 / 1.3);
  });

  it.each([['a phone', phone], ['a desktop', desktop]])('shows no more than a sliver past the edge on %s', (_, view) => {
    for (const corner of [{ lng: 9, lat: 51 }, { lng: 12, lat: 49 }]) {
      const past = outside(view, constrainCamera(town, view, { ...corner, zoom: 16 }));
      expect(past.x).toBeCloseTo(0.15);
      expect(past.y).toBeCloseTo(0.15);
    }
  });

  it('lets a rectangle narrower than the screen move about, short of its edge', () => {
    const wide = { width: 2000, height: 700, minZoom: 0, maxZoom: 18 };
    const held = constrainCamera(town, wide, { lng: 9, lat: middle.lat, zoom: 11 });
    const world = TILE_SIZE * 2 ** held.zoom;
    const x = (lng: number) => wide.width / 2 + (mercatorX(lng) - mercatorX(held.lng)) * world;
    // Pushed to the right as far as it goes: a sliver of 15 % is left there.
    expect(x(town.east)).toBeCloseTo(0.85 * wide.width);
    expect(x(town.west)).toBeGreaterThan(0.15 * wide.width);
  });

  it('takes both limits from its options', () => {
    const strict = constrainCamera(town, phone, { lng: 9, lat: 51, zoom: 16 }, { outside: 0 });
    expect(outside(phone, strict).x).toBeCloseTo(0);
    const loose = constrainCamera(town, phone, { ...middle, zoom: 2 }, { zoomSlack: 2.6 });
    const usual = constrainCamera(town, phone, { ...middle, zoom: 2 });
    expect(usual.zoom - loose.zoom).toBeCloseTo(1);
  });

  it("stays within the map's own zooms", () => {
    expect(constrainCamera(town, { ...phone, maxZoom: 17 }, { ...middle, zoom: 20 }).zoom).toBe(17);
    expect(constrainCamera(town, { ...phone, minZoom: 13 }, { ...middle, zoom: 2 }).zoom).toBe(13);
  });

  it('never jumps while zooming past the point where the rectangle fills the screen', () => {
    let last: number | undefined;
    for (let zoom = 9; zoom <= 14; zoom += 0.01) {
      const { lng } = constrainCamera(town, desktop, { lng: 12, lat: middle.lat, zoom });
      if (last !== undefined) expect(Math.abs(lng - last)).toBeLessThan(0.01);
      last = lng;
    }
  });
});

describe('constrainToBbox', () => {
  const mapOf = (width: number, height: number) => ({
    getContainer: () => ({ clientWidth: width, clientHeight: height }) as HTMLElement,
    getMinZoom: () => 0,
    getMaxZoom: () => 18,
  });
  const at = (lng: number, lat: number) => ({ lng, lat }) as Parameters<ReturnType<typeof constrainToBbox>>[0];

  it("reads the screen from the map, in whole pixels as MapLibre does", () => {
    const { center, zoom } = constrainToBbox(mapOf(390.6, 780.2), town)(at(9, 51), 16);
    const expected = constrainCamera(town, phone, { lng: 9, lat: 51, zoom: 16 });
    expect({ lng: center.lng, lat: center.lat, zoom }).toEqual(expected);
  });

  it('counts with the size MapLibre gives an element that has none yet', () => {
    const { center, zoom } = constrainToBbox(mapOf(0, 0), town)(at(9, 51), 2);
    expect([center.lng, center.lat, zoom].every(Number.isFinite)).toBe(true);
    expect(zoom).toBeCloseTo(constrainCamera(town, { ...phone, width: 400, height: 300 }, { lng: 9, lat: 51, zoom: 2 }).zoom);
  });
});
