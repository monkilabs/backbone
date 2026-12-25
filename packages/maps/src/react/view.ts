import type { FitBoundsOptions, LngLatBoundsLike, Map as MlMap, MapOptions } from 'maplibre-gl';
import { bboxOf, isOnMap, type Bbox, type LatLng } from '../geo.js';

/** What the map shows: all of some points, or one spot. */
export type PoiMapView = { fit: readonly LatLng[] } | { center: LatLng; zoom?: number };

/** A town, and one street of it. */
const SPOT_ZOOM = 12;
const PLACE_ZOOM = 14;
/** The nearest a fit goes: two places side by side still show the streets round them. */
const FIT: FitBoundsOptions = { padding: 50, maxZoom: 16 };

type Target = { center: [number, number]; zoom: number } | { bounds: LngLatBoundsLike };

function targetOf(view: PoiMapView, bbox: Bbox): Target {
  if ('center' in view) return { center: [view.center.lng, view.center.lat], zoom: view.zoom ?? SPOT_ZOOM };
  const points = view.fit.filter(isOnMap);
  const [first] = points;
  if (first && points.length === 1) return { center: [first.lng, first.lat], zoom: PLACE_ZOOM };
  const { west, south, east, north } = bboxOf(points) ?? bbox;
  return { bounds: [west, south, east, north] };
}

/** The options a map opens with to show `view`: with no point to fit, the whole area. */
export function openingCamera(view: PoiMapView, bbox: Bbox): Pick<MapOptions, 'center' | 'zoom' | 'bounds' | 'fitBoundsOptions'> {
  const target = targetOf(view, bbox);
  return 'bounds' in target ? { ...target, fitBoundsOptions: FIT } : target;
}

/** Moves a map to `view` at once: it is a new search's results, not a flight there from the last one. */
export function showView(map: MlMap, view: PoiMapView, bbox: Bbox): void {
  const target = targetOf(view, bbox);
  if ('bounds' in target) map.fitBounds(target.bounds, { ...FIT, animate: false });
  else map.jumpTo(target);
}
