import { namedFlavor } from '@protomaps/basemaps';
import { validateStyleMin } from '@maplibre/maplibre-gl-style-spec';
import { describe, expect, it } from 'vitest';
import { BASEMAP_FAR_SOURCE, BASEMAP_SOURCE, basemapStyle, HANDOVER_ZOOM } from '../style.js';

const base = { tilesUrl: 'https://tiles.example.com/north/basemap.pmtiles', assetsUrl: '/map', theme: 'light', origin: 'https://example.com' } as const;
const farTilesUrl = 'https://tiles.example.com/north/basemap-far.pmtiles';

const background = (style: ReturnType<typeof basemapStyle>) => style.layers.find(({ id }) => id === 'background')?.paint;

describe('basemapStyle', () => {
  it.each(['light', 'dark'] as const)('is a style MapLibre accepts, in the %s theme, with one extract and with two', (theme) => {
    for (const far of [undefined, farTilesUrl]) {
      expect(validateStyleMin(basemapStyle({ ...base, theme, farTilesUrl: far }))).toEqual([]);
    }
  });

  it('reads every file from the app and its tiles host, and none from a third party', () => {
    const text = JSON.stringify({ ...basemapStyle({ ...base, farTilesUrl, attribution: '' }) });
    const hosts = new Set([...text.matchAll(/https?:\/\/([^/"]+)/g)].map(([, host]) => host));
    expect([...hosts].sort()).toEqual(['example.com', 'tiles.example.com']);
  });

  it('gives MapLibre full addresses for the fonts and icons', () => {
    const { glyphs, sprite } = basemapStyle(base);
    expect(glyphs).toBe('https://example.com/map/fonts/{fontstack}/{range}.pbf');
    expect(sprite).toBe('https://example.com/map/sprites/v4/light');
    expect(basemapStyle({ ...base, theme: 'dark', assetsUrl: 'https://cdn.example.com/map/' }).sprite).toBe('https://cdn.example.com/map/sprites/v4/dark');
  });

  it("draws Protomaps' neutral palettes, and the app's own colours over them", () => {
    expect(background(basemapStyle(base))).toEqual({ 'background-color': namedFlavor('light').background });
    expect(background(basemapStyle({ ...base, theme: 'dark' }))).toEqual({ 'background-color': namedFlavor('dark').background });

    const colors = { dark: { background: '#101820' } };
    expect(background(basemapStyle({ ...base, theme: 'dark', colors }))).toEqual({ 'background-color': '#101820' });
    expect(background(basemapStyle({ ...base, colors }))).toEqual({ 'background-color': namedFlavor('light').background });
  });

  it('labels in the language asked for', () => {
    expect(JSON.stringify(basemapStyle(base).layers)).toContain('name:en');
    expect(JSON.stringify(basemapStyle({ ...base, lang: 'de' }).layers)).toContain('name:de');
  });

  it("leaves out the basemap's own places and house numbers, unless told otherwise", () => {
    const ids = (omitLayers?: string[]) => basemapStyle({ ...base, ...(omitLayers && { omitLayers }) }).layers.map(({ id }) => id);
    expect(ids()).not.toContain('pois');
    expect(ids()).not.toContain('address_label');
    expect(ids([])).toContain('pois');
    expect(ids(['buildings'])).not.toContain('buildings');
  });

  // MapLibre's control credits only the sources drawn at the current zoom, and far out that is one of the two alone.
  it('credits OpenStreetMap at every zoom, with one extract and with two', () => {
    for (const far of [undefined, farTilesUrl]) {
      const sources = Object.values(basemapStyle({ ...base, farTilesUrl: far }).sources);
      expect(sources).toHaveLength(far ? 2 : 1);
      for (const source of sources) expect(source).toMatchObject({ attribution: expect.stringContaining('https://www.openstreetmap.org/copyright') });
    }
  });

  it('draws each of two extracts in its own zooms, and nothing twice', () => {
    const { layers, sources } = basemapStyle({ ...base, farTilesUrl });
    expect(Object.keys(sources)).toEqual([BASEMAP_SOURCE, BASEMAP_FAR_SOURCE]);
    expect(new Set(layers.map(({ id }) => id)).size).toBe(layers.length);
    for (const layer of layers) {
      if (layer.id.startsWith('far-')) expect(layer.maxzoom).toBeLessThanOrEqual(HANDOVER_ZOOM);
      else expect(layer.minzoom).toBeGreaterThanOrEqual(HANDOVER_ZOOM);
      if ('source' in layer) expect(layer.source).toBe(layer.id.startsWith('far-') ? BASEMAP_FAR_SOURCE : BASEMAP_SOURCE);
    }
  });

  it('draws the one extract in every zoom', () => {
    const { layers, sources } = basemapStyle(base);
    expect(Object.keys(sources)).toEqual([BASEMAP_SOURCE]);
    expect(layers.some(({ minzoom }) => minzoom === undefined || minzoom === 0)).toBe(true);
  });
});
