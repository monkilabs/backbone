import { describe, expect, it } from 'vitest';
import { toFeatureCollection, type MapPoi } from '../poi.js';

const bakery: MapPoi = { id: 'bakery', name: 'Bakery', lat: 50.05, lng: 10.1, category: 'shop' };

describe('toFeatureCollection', () => {
  it('puts the longitude first, as GeoJSON does, and keeps the fields a layer reads', () => {
    expect(toFeatureCollection([{ ...bakery, secret: 'not on the map' } as MapPoi])).toEqual({
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [10.1, 50.05] },
          properties: { id: 'bakery', name: 'Bakery', category: 'shop' },
        },
      ],
    });
  });

  it('takes the properties the app makes', () => {
    const { features } = toFeatureCollection([bakery], ({ id }) => ({ id, open: true }));
    expect(features[0]?.properties).toEqual({ id: 'bakery', open: true });
  });

  it('leaves out a place that has no position', () => {
    const lost = { ...bakery, id: 'lost', lat: Number.NaN };
    const swapped = { ...bakery, id: 'swapped', lat: 120, lng: 50 };
    expect(toFeatureCollection([lost, bakery, swapped]).features.map(({ properties }) => properties.id)).toEqual(['bakery']);
  });
});
