import { describe, expect, it } from 'vitest';
import { resolveTilesUrl } from '../tiles-url.js';

const path = '/areas/north/basemap.pmtiles';

describe('resolveTilesUrl', () => {
  it('keeps the path on the app itself while there is no tiles host', () => {
    expect(resolveTilesUrl(path)).toBe(path);
    expect(resolveTilesUrl(path, { tilesUrl: '', localPrefix: '/areas/' })).toBe(path);
  });

  it('reads it from the tiles host, without the folder it has in the app', () => {
    const options = { tilesUrl: 'https://tiles.example.com', localPrefix: '/areas/' };
    expect(resolveTilesUrl(path, options)).toBe('https://tiles.example.com/north/basemap.pmtiles');
    expect(resolveTilesUrl(path, { tilesUrl: 'https://tiles.example.com' })).toBe('https://tiles.example.com/areas/north/basemap.pmtiles');
  });

  it('never doubles the slash between the two', () => {
    expect(resolveTilesUrl(path, { tilesUrl: 'https://tiles.example.com//', localPrefix: '/areas' })).toBe('https://tiles.example.com/north/basemap.pmtiles');
  });

  it('leaves an address that is already whole, and a path from elsewhere', () => {
    const options = { tilesUrl: 'https://tiles.example.com', localPrefix: '/areas/' };
    for (const other of ['https://other.example.com/a.pmtiles', '//other.example.com/a.pmtiles', '/public/a.pmtiles']) {
      expect(resolveTilesUrl(other, options)).toBe(other);
    }
    expect(resolveTilesUrl('//other.example.com/a.pmtiles', { tilesUrl: 'https://tiles.example.com' })).toBe('//other.example.com/a.pmtiles');
  });
});
