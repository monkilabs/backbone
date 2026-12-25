import Supercluster from 'supercluster';
import type { Bbox, LatLng } from '../geo.js';
import { toFeatureCollection, type MapPoi } from '../poi.js';

/** What stands at one spot of the map: a place, or several too close to tell apart at this zoom. */
export type MapMarker<P extends MapPoi> =
  | (LatLng & { key: string; kind: 'poi'; poi: P; places: () => P[] })
  | (LatLng & {
      key: string;
      kind: 'cluster';
      count: number;
      /** The count as it fits in a marker, such as `1.3k`. */
      short: string;
      /** The zoom at which it comes apart. Past the camera's deepest one when its places share a spot. */
      expansionZoom: () => number;
      places: () => P[];
      /** Which index it is of: in another one its key is another cluster. */
      index: object;
    });

export interface ClusterIndex<P extends MapPoi> {
  /** The markers in a rectangle at a zoom, north to south: the order the keyboard goes through them. */
  markersIn(bbox: Bbox, zoom: number): Array<MapMarker<P>>;
}

/** How near two markers may come, in CSS px, before they become one. */
export const CLUSTER_RADIUS = 60;

/**
 * Places grouped by distance at every zoom up to `maxZoom`, the camera's
 * deepest: two places at one address never come apart, and as one marker they
 * can still be listed.
 */
export function clusterIndex<P extends MapPoi>(pois: readonly P[], maxZoom: number): ClusterIndex<P> {
  const index = new Supercluster<{ poi: P }, object>({ radius: CLUSTER_RADIUS, maxZoom: Math.ceil(maxZoom), map: () => ({}) });
  index.load(toFeatureCollection(pois, (poi) => ({ poi })).features);

  return {
    markersIn({ west, south, east, north }, zoom) {
      const found = index.getClusters([west, south, east, north], Math.floor(zoom));
      return found
        .map((feature): MapMarker<P> => {
          const { properties } = feature;
          if ('poi' in properties) {
            const { poi } = properties;
            return { key: `poi-${poi.id}`, kind: 'poi', poi, lat: poi.lat, lng: poi.lng, places: () => [poi] };
          }
          const [lng = 0, lat = 0] = feature.geometry.coordinates;
          const id = properties.cluster_id;
          return {
            key: `cluster-${id}`,
            kind: 'cluster',
            count: properties.point_count,
            short: String(properties.point_count_abbreviated),
            lat,
            lng,
            index,
            expansionZoom: () => index.getClusterExpansionZoom(id),
            places: () => index.getLeaves(id, Infinity).map((leaf) => leaf.properties.poi),
          };
        })
        .sort((a, b) => b.lat - a.lat || a.lng - b.lng || (a.key < b.key ? -1 : 1));
    },
  };
}
