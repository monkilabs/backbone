import { LngLat, type Map as MlMap, type TransformConstrainFunction } from 'maplibre-gl';
import { latOf, lngOf, mercatorX, mercatorY, TILE_SIZE, type Bbox, type LatLng } from './geo.js';

export interface ConstrainOptions {
  /**
   * How much further out than "the whole rectangle just fits" the camera may
   * go, as a scale. Default 1.3: enough to see it beside a panel, not enough
   * to turn it into a stamp on an empty page.
   */
  zoomSlack?: number;
  /** How much of a screen side may lie outside the rectangle. Default 0.15. */
  outside?: number;
}

/** What the constraint needs to know about the screen. */
export interface Viewport {
  width: number;
  height: number;
  minZoom: number;
  maxZoom: number;
}

export interface Camera extends LatLng {
  zoom: number;
}

const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));

/**
 * The nearest camera that stays on the rectangle, by two rules. The zoom never
 * drops below the level at which the whole rectangle fits the screen, with a
 * little slack. And the view never shows more than a sliver past its edge,
 * unless the screen is simply bigger than the rectangle is.
 *
 * MapLibre's own `maxBounds` either lets a wide screen zoom out until it is
 * mostly empty, or refuses to show the whole rectangle.
 */
export function constrainCamera(
  bbox: Bbox,
  view: Viewport,
  camera: Camera,
  { zoomSlack = 1.3, outside = 0.15 }: ConstrainOptions = {},
): Camera {
  const x0 = mercatorX(bbox.west);
  const x1 = mercatorX(bbox.east);
  const y0 = mercatorY(bbox.north);
  const y1 = mercatorY(bbox.south);

  const fitScale = Math.min(view.width / (x1 - x0), view.height / (y1 - y0));
  const fitZoom = Math.log2(fitScale / TILE_SIZE) - Math.log2(zoomSlack);
  const zoom = clamp(Math.max(camera.zoom, fitZoom), view.minZoom, view.maxZoom);

  const world = TILE_SIZE * 2 ** zoom;
  return {
    lng: lngOf(along(mercatorX(camera.lng), x0, x1, view.width / world, outside)),
    lat: latOf(along(mercatorY(camera.lat), y0, y1, view.height / world, outside)),
    zoom,
  };
}

/**
 * Where the centre of a screen `span` wide may lie along one axis from `low`
 * to `high`. With the two centres together there is `room` to move either way:
 * on a narrow screen, until a sliver shows past the edge; on a wide one, until
 * the sliver on the near side is all that is left. The two meet at zero, so
 * zooming through the boundary never makes the view jump.
 */
function along(centre: number, low: number, high: number, span: number, outside: number): number {
  const middle = (low + high) / 2;
  const room = Math.abs((high - low) / 2 + outside * span - span / 2);
  return clamp(centre, middle - room, middle + room);
}

/**
 * Keeps a map's camera on a rectangle: `map.setTransformConstrain(constrainToBbox(map, bbox))`.
 *
 * The screen is read from the container the way MapLibre reads it: whole
 * pixels, and 400 × 300 while it has no size. MapLibre calls the constraint as
 * soon as it is set, before the first frame.
 */
export function constrainToBbox(
  map: Pick<MlMap, 'getContainer' | 'getMinZoom' | 'getMaxZoom'>,
  bbox: Bbox,
  options?: ConstrainOptions,
): TransformConstrainFunction {
  return (lngLat, zoom) => {
    const element = map.getContainer();
    const view: Viewport = {
      width: Math.floor(element.clientWidth) || 400,
      height: Math.floor(element.clientHeight) || 300,
      minZoom: map.getMinZoom(),
      maxZoom: map.getMaxZoom(),
    };
    const camera = constrainCamera(bbox, view, { lng: lngLat.lng, lat: lngLat.lat, zoom }, options);
    return { center: new LngLat(camera.lng, camera.lat), zoom: camera.zoom };
  };
}
