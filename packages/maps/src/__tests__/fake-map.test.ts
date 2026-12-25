// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { constrainToBbox } from '../camera.js';
import { WORKER_MISSING } from '../react/use-maplibre.js';
import { fake, FakeMap, resetMapLibre } from '../test/index.js';

beforeEach(() => resetMapLibre());
const make = (options = {}) => new FakeMap({ container: document.createElement('div'), ...options });

describe('the stand-in for maplibre-gl', () => {
  it('has only what the real library has, so that no test passes on a method that is not there', async () => {
    // By its path: the bare name is the stand-in here.
    // @ts-expect-error -- the file has no types of its own
    const real = (await import('../../node_modules/maplibre-gl/dist/maplibre-gl.mjs')) as Record<string, unknown>;
    const own = await import('../test/index.js');
    const helpers = ['fake', 'resetMapLibre', 'FakeMap'];
    expect(Object.keys(own).filter((name) => !helpers.includes(name) && !(name in real))).toEqual([]);

    const map = make();
    const known = ['options', 'turns', 'listeners', 'canvasContainer', 'canvas', 'styleName', 'styled', 'sources', 'layers', 'center', 'zoom', 'constrain', 'start', 'wear', 'constructor'];
    const members = new Set([...Object.getOwnPropertyNames(FakeMap.prototype), ...Object.getOwnPropertyNames(map)]);
    const methods = (real['Map'] as { prototype: object }).prototype;
    // Handlers the real map makes in its constructor, which needs WebGL.
    const handlers = ['touchZoomRotate', 'keyboard'];
    expect([...members].filter((name) => !known.includes(name) && !handlers.includes(name) && !(name in methods))).toEqual([]);
  });

  it('projects and unprojects with real arithmetic', () => {
    const map = make({ center: [10.1, 50.05], zoom: 12 });
    expect(map.project([10.1, 50.05])).toEqual({ x: 400, y: 300 });
    const back = map.unproject(map.project([10.15, 50.07]));
    expect(back.lng).toBeCloseTo(10.15);
    expect(back.lat).toBeCloseTo(50.07);
    expect(map.getBounds().contains([10.1, 50.05])).toBe(true);
  });

  it('fits bounds, and holds a constraint', () => {
    const map = make({ bounds: [10, 50, 10.2, 50.05], fitBoundsOptions: { padding: 50 } });
    expect(map.project([10, 50]).x).toBeCloseTo(50);
    expect(map.project([10.2, 50]).x).toBeCloseTo(750);
    map.setTransformConstrain(constrainToBbox(map as never, { west: 10, south: 50, east: 10.2, north: 50.1 }) as never);
    map.jumpTo({ center: [30, 50.05], zoom: 14 });
    expect(map.getCenter().lng).toBeLessThan(10.2);
  });

  it('loses the sources and layers an app added when its style changes', async () => {
    const map = make({ style: { sources: { basemap: {} }, layers: [{ id: 'land' }] } });
    expect(map.getStyle()).toBeUndefined();
    await Promise.resolve();
    map.addSource('own', {}).addLayer({ id: 'own' }, 'land');
    expect(map.getStyle()?.layers.map(({ id }) => id)).toEqual(['own', 'land']);
    const [styled, idle] = [vi.fn(), vi.fn()];
    map.on('style.load', styled);
    map.once('idle', idle);
    map.setStyle({ sources: {}, layers: [{ id: 'water' }] });
    expect(styled).toHaveBeenCalledOnce();
    await Promise.resolve();
    expect(map.getSource('own')).toBeUndefined();
    expect(map.getStyle()?.layers).toEqual([{ id: 'water' }]);
    expect(idle).toHaveBeenCalledOnce();
    map.setStyle({ sources: {}, layers: [{ id: 'water' }] });
    expect(styled).toHaveBeenCalledOnce();
  });

  /** What a map fires from the moment it is made. */
  const events = async () => {
    const fired: string[] = [];
    const map = make();
    for (const type of ['style.load', 'load']) map.on(type, () => void fired.push(type));
    map.on('error', ({ error }) => void fired.push((error as Error).message));
    await Promise.resolve();
    return fired;
  };

  it('has its style before it has loaded, and never loads without its worker or its tiles', async () => {
    expect(await events()).toEqual(['style.load', 'load']);
    fake.tiles = false;
    expect(await events()).toEqual(['style.load']);
    fake.worker = false;
    const [styled, error, ...rest] = await events();
    expect([styled, rest]).toEqual(['style.load', []]);
    // `useMapLibre` knows a missing worker by these words, so they have to be the library's.
    expect(readFileSync('node_modules/maplibre-gl/dist/maplibre-gl.mjs', 'utf8')).toContain(error);
    expect(error).toMatch(WORKER_MISSING);
    fake.style = false;
    expect(await events()).toEqual([expect.stringContaining('missing required property')]);
  });

  it('throws where there is no WebGL, and forgets a removed map', () => {
    const map = make();
    expect(fake.maps).toEqual([map]);
    map.remove();
    expect(fake.maps).toEqual([]);
    fake.webgl = false;
    expect(() => make()).toThrow('WebGL');
  });
});
