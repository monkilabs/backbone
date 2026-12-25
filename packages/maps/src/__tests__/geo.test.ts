import { describe, expect, it } from 'vitest';
import { bboxOf, contains, isOnMap, latOf, lngOf, mercatorX, mercatorY, padBbox } from '../geo.js';

const town = { west: 10, south: 50, east: 10.2, north: 50.1 };

describe('positions and rectangles', () => {
  it('knows a position the map can draw', () => {
    expect(isOnMap({ lat: 50, lng: 10 })).toBe(true);
    expect(isOnMap({ lat: 0, lng: 0 })).toBe(true);
    expect(isOnMap({ lat: Number.NaN, lng: 10 })).toBe(false);
    expect(isOnMap({ lat: 95, lng: 10 })).toBe(false);
    expect(isOnMap({ lat: 50, lng: 181 })).toBe(false);
  });

  it('finds the rectangle round points, and none for no points', () => {
    expect(bboxOf([{ lat: 50.1, lng: 10 }, { lat: 50, lng: 10.2 }, { lat: 50.05, lng: 10.1 }])).toEqual(town);
    expect(bboxOf([])).toBeUndefined();
  });

  it('counts the edge as inside', () => {
    expect(contains(town, { lat: 50, lng: 10 })).toBe(true);
    expect(contains(town, { lat: 49.999, lng: 10.1 })).toBe(false);
    expect(contains(town, { lat: 50.05, lng: 10.21 })).toBe(false);
  });

  it('grows a rectangle by the same distance on every side', () => {
    const { west, south, east, north } = padBbox(town, 11.1);
    expect(north - town.north).toBeCloseTo(0.1);
    expect(town.south - south).toBeCloseTo(0.1);
    // A degree of longitude is shorter this far north.
    expect(east - town.east).toBeCloseTo(0.1 / Math.cos((50.05 * Math.PI) / 180));
    expect(town.west - west).toBeCloseTo(east - town.east);
  });

  it('goes to the unit square and back', () => {
    expect(mercatorX(0)).toBe(0.5);
    expect(mercatorY(0)).toBeCloseTo(0.5);
    expect(mercatorY(50)).toBeLessThan(0.5);
    for (const lat of [-80, 0, 50.05]) expect(latOf(mercatorY(lat))).toBeCloseTo(lat);
    expect(lngOf(mercatorX(10.1))).toBeCloseTo(10.1);
  });
});
