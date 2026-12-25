import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bboxOfGeoJson, formatBbox, parseBbox } from '../cli/area.js';
import { assetFiles, parseRanges, run as assets } from '../cli/assets.js';
import { planCuts, resolveBuild, run as cut } from '../cli/cut.js';
import { UsageError } from '../cli/usage.js';
import { padBbox } from '../geo.js';
import { basemapStyle, HANDOVER_ZOOM } from '../style.js';

const town = { west: 10, south: 50, east: 10.2, north: 50.1 };

describe('the area', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'maps-area-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));
  const geoJson = (content: object): string => {
    const file = join(dir, 'area.geojson');
    writeFileSync(file, JSON.stringify(content));
    return file;
  };

  it('is west,south,east,north', () => {
    expect(parseBbox('10,50,10.2,50.1')).toEqual(town);
    expect(parseBbox(formatBbox(town))).toEqual(town);
  });

  it.each(['10,50,10.2', '10,50,10.2,50.1,1', '10,50,,50.1', 'north', '10,50,10.2,95', '50.1,10,50,10.2', '10,50.1,10.2,50'])('is not %s', (text) => {
    expect(() => parseBbox(text)).toThrow(UsageError);
  });

  it("is the rectangle round a file's shapes, whatever they are", () => {
    const ring = [[10, 50], [10.2, 50.02], [10.1, 50.1], [10, 50]];
    const polygon = { type: 'Polygon', coordinates: [ring] };
    const feature = { type: 'Feature', properties: { coordinates: 'not these' }, geometry: polygon };
    for (const shape of [polygon, feature, { type: 'FeatureCollection', features: [feature] }, { type: 'GeometryCollection', geometries: [polygon] }]) {
      expect(bboxOfGeoJson(geoJson(shape))).toEqual(town);
    }
  });

  it('reads a border of very many points', () => {
    const line = Array.from({ length: 200_000 }, (_, i) => [10 + (i % 3) / 10, 50]);
    expect(bboxOfGeoJson(geoJson({ type: 'LineString', coordinates: line }))).toMatchObject({ west: 10, east: 10.2 });
  });

  it('is not a file without any', () => {
    expect(() => bboxOfGeoJson(geoJson({ type: 'FeatureCollection', features: [] }))).toThrow('has no coordinates');
  });
});

describe('planCuts', () => {
  it('is one file with every zoom, reaching a little past the area', () => {
    expect(planCuts(town, {})).toEqual([{ file: 'basemap.pmtiles', bbox: padBbox(town, 5), minZoom: 0, maxZoom: 15 }]);
  });

  it('is two that meet where the style hands over', () => {
    const [near, far] = planCuts(town, { padKm: 2, farKm: 50, maxZoom: 14 });
    expect(near).toEqual({ file: 'basemap.pmtiles', bbox: padBbox(town, 2), minZoom: HANDOVER_ZOOM, maxZoom: 14 });
    expect(far).toEqual({ file: 'basemap-far.pmtiles', bbox: padBbox(town, 50), minZoom: 0, maxZoom: HANDOVER_ZOOM - 1 });
  });

  it('refuses a near file that would have no zooms', () => {
    expect(() => planCuts(town, { farKm: 50, maxZoom: 12 })).toThrow(UsageError);
  });
});

describe('resolveBuild', () => {
  const load = (async () => Response.json([{ key: '20270101.pmtiles' }, { key: '20270102.pmtiles' }])) as typeof fetch;

  it('is the newest, or the one named', async () => {
    expect(await resolveBuild(undefined, load)).toBe('20270102.pmtiles');
    expect(await resolveBuild('20270101.pmtiles', load)).toBe('20270101.pmtiles');
  });

  it('says which there are when the one named is gone', async () => {
    await expect(resolveBuild('20260101.pmtiles', load)).rejects.toThrow('20270101.pmtiles, 20270102.pmtiles');
  });

  it('stops when the list cannot be read', async () => {
    await expect(resolveBuild(undefined, (async () => new Response('', { status: 503 })) as typeof fetch)).rejects.toThrow('503');
  });
});

describe('cut', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'maps-cut-'));
    vi.spyOn(console, 'log').mockImplementation(() => {});
    // Stands in for the pmtiles tool: `extract <source> <file> …` writes the file, and fails halfway through the one named by FAILS.
    const tool = join(dir, 'pmtiles');
    writeFileSync(tool, '#!/bin/sh\n[ "$1" = version ] && exit 0\nprintf "cut from $2" > "$3"\ncase "$3" in *"$FAILS"*) exit 1;; esac\n', { mode: 0o755 });
    vi.stubEnv('PMTILES', tool);
    vi.stubEnv('FAILS', 'none of them');
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    rmSync(dir, { recursive: true, force: true });
  });
  const folder = () => join(dir, 'north');
  const both = (source: string) => cut([folder(), '--bbox', '10,50,10.2,50.1', '--far-km', '50', '--source', source]);
  const contents = () => Object.fromEntries(readdirSync(folder()).map((name) => [name, readFileSync(join(folder(), name), 'utf8')]));

  it('puts both files in the folder, and nothing else', async () => {
    await both('monday');
    expect(contents()).toEqual({ 'basemap.pmtiles': 'cut from monday', 'basemap-far.pmtiles': 'cut from monday' });
    await both('tuesday');
    expect(contents()).toEqual({ 'basemap.pmtiles': 'cut from tuesday', 'basemap-far.pmtiles': 'cut from tuesday' });
  });

  // One new and one old would meet at a seam, and nothing would say so.
  it.each(['basemap.pmtiles', 'basemap-far.pmtiles'])('leaves both files as they were when %s cannot be cut', async (name) => {
    await both('monday');
    vi.stubEnv('FAILS', name);
    await expect(both('tuesday')).rejects.toThrow(`could not cut ${name}`);
    expect(contents()).toEqual({ 'basemap.pmtiles': 'cut from monday', 'basemap-far.pmtiles': 'cut from monday' });
  });
});

describe('assets', () => {
  const paths = assetFiles().map(({ path }) => path);

  it.each(['light', 'dark'] as const)('has every font and icon file the %s style asks for', (theme) => {
    const style = basemapStyle({ tilesUrl: '/basemap.pmtiles', assetsUrl: '/map', origin: 'https://example.com', theme });
    // They stand in lists and in expressions. The Devanagari one is left out on purpose, as the README says.
    const fonts = new Set(JSON.stringify(style.layers).match(/Noto Sans [^"]+/g)?.filter((font) => !font.includes('Devanagari')));
    expect(fonts.size).toBeGreaterThan(1);
    for (const font of fonts) expect(paths).toContain(`fonts/${font}/0-255.pbf`);
    for (const end of ['.json', '.png', '@2x.json', '@2x.png']) expect(paths).toContain(`sprites/v4/${theme}${end}`);
    expect(style.glyphs).toBe('https://example.com/map/fonts/{fontstack}/{range}.pbf');
  });

  it('comes with the licences, and from fixed versions', () => {
    expect(paths).toEqual(expect.arrayContaining(['fonts/OFL.txt', 'sprites/LICENSE.md']));
    for (const { url } of assetFiles()) expect(url).toMatch(/^https:\/\/raw\.githubusercontent\.com\/[\w-]+\/[\w-]+\/[0-9a-f]{40}\//);
  });

  describe('as they are fetched', () => {
    let dir: string;
    beforeEach(() => {
      dir = mkdtempSync(join(tmpdir(), 'maps-assets-'));
      vi.spyOn(console, 'log').mockImplementation(() => {});
    });
    afterEach(() => {
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
      rmSync(dir, { recursive: true, force: true });
    });

    it('are written with their licences', async () => {
      vi.stubGlobal('fetch', async (url: string) => new Response(`from ${url}`));
      await assets([dir]);
      const written = readdirSync(dir, { recursive: true, encoding: 'utf8' });
      expect(written).toEqual(expect.arrayContaining(paths));
      expect(readFileSync(join(dir, 'fonts/OFL.txt'), 'utf8')).toMatch(/^from https:.*OFL\.txt$/);
      expect(readFileSync(join(dir, 'sprites/LICENSE.md'), 'utf8')).toMatch(/^from https:.*LICENSE\.md$/);
    });

    it('stop at an answer that is not the file, and do not write it', async () => {
      vi.stubGlobal('fetch', async (url: string) => (url.endsWith('OFL.txt') ? new Response('Not here', { status: 404 }) : new Response('a file')));
      await expect(assets([dir])).rejects.toThrow(/OFL\.txt answered 404/);
      expect(existsSync(join(dir, 'fonts/OFL.txt'))).toBe(false);
    });
  });

  it('adds the alphabets asked for to every font, once', () => {
    const more = assetFiles(parseRanges('1024-1279, 0-255')).map(({ path }) => path);
    expect(new Set(more).size).toBe(more.length);
    expect(more.filter((path) => path.endsWith('/1024-1279.pbf'))).toHaveLength(3);
    expect(() => parseRanges('1000-1279')).toThrow(UsageError);
    expect(() => parseRanges('1024')).toThrow(UsageError);
  });
});
