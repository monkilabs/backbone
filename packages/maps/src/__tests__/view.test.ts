import type { Map as MlMap } from 'maplibre-gl';
import { describe, expect, it, vi } from 'vitest';
import { openingCamera, showView } from '../react/view.js';

const bbox = { west: 10, south: 50, east: 10.2, north: 50.1 };
const a = { lat: 50.05, lng: 10.1 };
const b = { lat: 50.02, lng: 10.15 };

describe('openingCamera', () => {
  it('fits every point', () => {
    expect(openingCamera({ fit: [a, b] }, bbox)).toMatchObject({ bounds: [10.1, 50.02, 10.15, 50.05], fitBoundsOptions: { maxZoom: 16 } });
  });

  it('opens on the only point close enough to see its street', () => {
    expect(openingCamera({ fit: [a] }, bbox)).toEqual({ center: [10.1, 50.05], zoom: 14 });
  });

  it('opens on the whole area when there is no point, or none with a position', () => {
    expect(openingCamera({ fit: [] }, bbox)).toMatchObject({ bounds: [10, 50, 10.2, 50.1] });
    expect(openingCamera({ fit: [{ lat: Number.NaN, lng: 10 }] }, bbox)).toMatchObject({ bounds: [10, 50, 10.2, 50.1] });
  });

  it('opens on a spot, at its own zoom or a town wide', () => {
    expect(openingCamera({ center: a, zoom: 16 }, bbox)).toEqual({ center: [10.1, 50.05], zoom: 16 });
    expect(openingCamera({ center: a }, bbox)).toEqual({ center: [10.1, 50.05], zoom: 12 });
  });
});

describe('showView', () => {
  it('moves the map there at once', () => {
    const map = { fitBounds: vi.fn(), jumpTo: vi.fn() };
    showView(map as unknown as MlMap, { fit: [a, b] }, bbox);
    expect(map.fitBounds).toHaveBeenCalledWith([10.1, 50.02, 10.15, 50.05], expect.objectContaining({ animate: false }));
    showView(map as unknown as MlMap, { center: a }, bbox);
    expect(map.jumpTo).toHaveBeenCalledWith({ center: [10.1, 50.05], zoom: 12 });
  });
});
