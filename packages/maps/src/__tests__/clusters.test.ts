import { describe, expect, it } from 'vitest';
import type { MapPoi } from '../poi.js';
import { clusterIndex, type MapMarker } from '../react/clusters.js';

const world = { west: -180, south: -85, east: 180, north: 85 };
const poi = (id: string, lat: number, lng: number): MapPoi => ({ id, name: id, lat, lng });
const names = (markers: Array<MapMarker<MapPoi>>) => markers.map((marker) => marker.places().map(({ id }) => id).sort().join('+'));

describe('clusterIndex', () => {
  const pois = [poi('a', 50.05, 10.1), poi('b', 50.0501, 10.1001), poi('c', 50.09, 10.18)];

  it('groups places that would overlap, and takes them apart further in', () => {
    const index = clusterIndex(pois, 18);
    expect(names(index.markersIn(world, 2))).toEqual(['a+b+c']);
    expect(names(index.markersIn(world, 14))).toEqual(['c', 'a+b']);
    expect(names(index.markersIn(world, 18))).toEqual(['c', 'b', 'a']);
  });

  it('gives each place back as the object the app handed in', () => {
    const [marker] = clusterIndex([pois[0]!], 18).markersIn(world, 10);
    expect(marker).toMatchObject({ kind: 'poi', key: 'poi-a', lat: 50.05, lng: 10.1 });
    expect(marker?.kind === 'poi' && marker.poi).toBe(pois[0]);
  });

  it('knows the zoom at which a cluster comes apart', () => {
    const index = clusterIndex(pois, 18);
    const [cluster] = index.markersIn(world, 2);
    if (cluster?.kind !== 'cluster') throw new Error('not a cluster');
    expect(cluster.count).toBe(3);
    const zoom = cluster.expansionZoom();
    expect(index.markersIn(world, zoom - 1)).toHaveLength(1);
    expect(index.markersIn(world, zoom).length).toBeGreaterThan(1);
  });

  it('keeps places at one address together at the deepest zoom, and says that no zoom parts them', () => {
    const [cluster, ...rest] = clusterIndex([poi('a', 50.05, 10.1), poi('b', 50.05, 10.1)], 17.5).markersIn(world, 17.5);
    if (cluster?.kind !== 'cluster') throw new Error('not a cluster');
    expect(rest).toEqual([]);
    expect(cluster.expansionZoom()).toBeGreaterThan(17.5);
    expect(cluster.places().map(({ id }) => id).sort()).toEqual(['a', 'b']);
  });

  it('goes from north to south, whatever order the places came in', () => {
    const spread = [poi('south', 10, 0), poi('north', 60, 0), poi('middle-east', 40, 50), poi('middle-west', 40, -50)];
    expect(names(clusterIndex(spread, 18).markersIn(world, 5))).toEqual(['north', 'middle-west', 'middle-east', 'south']);
  });

  it('writes a large count short', () => {
    const many = Array.from({ length: 1300 }, (_, i) => poi(String(i), 50, 10));
    expect(clusterIndex(many, 18).markersIn(world, 5)[0]).toMatchObject({ count: 1300, short: '1.3k' });
  });

  it('leaves out a place that has no position', () => {
    expect(names(clusterIndex([poi('lost', Number.NaN, 10), pois[0]!], 18).markersIn(world, 5))).toEqual(['a']);
  });
});
