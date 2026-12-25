import type { Feature, FeatureCollection, Point } from 'geojson';
import { isOnMap, type LatLng } from './geo.js';

/** A place on the map. An app's own type may have more fields. */
export interface MapPoi extends LatLng {
  id: string;
  /** What the place is called, in the reader's language: its marker's accessible name. */
  name: string;
  /** What kind of place it is; styles its marker. */
  category?: string;
  /** What the app knows about it, such as `visited`; styles its marker. */
  state?: string;
  /** The place's own page. */
  href?: string;
}

export type PoiProperties = Pick<MapPoi, 'id' | 'name' | 'category' | 'state' | 'href'>;

function propertiesOf({ id, name, category, state, href }: MapPoi): PoiProperties {
  return {
    id,
    name,
    ...(category === undefined ? {} : { category }),
    ...(state === undefined ? {} : { state }),
    ...(href === undefined ? {} : { href }),
  };
}

/**
 * Places as the data of a GeoJSON source. `properties` says what a layer's
 * expressions can read; without it they get the fields of `MapPoi`.
 *
 * A place with no position the map can draw is left out.
 */
export function toFeatureCollection<P extends MapPoi>(pois: readonly P[]): FeatureCollection<Point, PoiProperties>;
export function toFeatureCollection<P extends LatLng, Properties extends object>(
  pois: readonly P[],
  properties: (poi: P) => Properties,
): FeatureCollection<Point, Properties>;
export function toFeatureCollection(
  pois: readonly MapPoi[],
  properties: (poi: MapPoi) => object = propertiesOf,
): FeatureCollection<Point, object> {
  return {
    type: 'FeatureCollection',
    features: pois.filter(isOnMap).map(
      (poi): Feature<Point, object> => ({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [poi.lng, poi.lat] },
        properties: properties(poi),
      }),
    ),
  };
}
