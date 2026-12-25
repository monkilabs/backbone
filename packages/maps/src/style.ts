import { layers, namedFlavor, type Flavor } from '@protomaps/basemaps';
import type { StyleSpecification } from 'maplibre-gl';
import { attributionHtml } from './credit.js';
import type { Bbox } from './geo.js';

export type MapTheme = 'light' | 'dark';

/** The basemap's colours, as `@protomaps/basemaps` names them (`earth`, `water`, `major`…). */
export type BasemapColors = Partial<Flavor>;

export interface BasemapStyleOptions {
  /** The extract to draw: a `.pmtiles` file, on this origin or another. */
  tilesUrl: string;
  /**
   * A second extract with only the zooms below 13, cut much wider. One extract
   * has to choose between detail and reach: cut to the area at zoom 15 it runs
   * out at the edge of a wide screen, cut wide it is too big to serve. With
   * two, each is drawn in its own zooms.
   */
  farTilesUrl?: string;
  /** Where the fonts and icons are: the folder `monkilabs-basemap assets` fills, `/map` or a full address. */
  assetsUrl: string;
  theme: MapTheme;
  /** The app's own colours, over Protomaps' neutral light and dark palettes. */
  colors?: Partial<Record<MapTheme, BasemapColors>>;
  /** The language of the labels, as OpenStreetMap tags it (`name:cs` is `cs`). Default `en`. */
  lang?: string;
  /**
   * Basemap layers to leave out. Default: the icon of every shop and office,
   * which nobody could tell from the app's own markers, and house numbers.
   */
  omitLayers?: readonly string[];
  /** The credit in MapLibre's own attribution control, as HTML. */
  attribution?: string;
  /** What a relative `assetsUrl` is relative to: MapLibre wants a full address. Default: the page's origin. */
  origin?: string;
}

/**
 * An app's basemap: what to draw, and how far the camera may go. Without
 * `attribution`: `<PoiMap>` shows its own credit, not MapLibre's.
 */
export interface BasemapConfig extends Omit<BasemapStyleOptions, 'attribution'> {
  /** The area the camera stays on. The extract must reach a little past it. */
  bbox: Bbox;
  /** The deepest zoom of the camera. Past the extract's own (15) its tiles are drawn larger. */
  maxZoom: number;
}

/**
 * The zoom at which the map hands over from the far extract to the near one:
 * `monkilabs-basemap cut --far-km` cuts the two at it. A layer is drawn while
 * minzoom ≤ zoom < maxzoom, so nothing is drawn twice.
 */
export const HANDOVER_ZOOM = 13;

/** The ids of the basemap's sources, for a layer of the app's own to refer to. */
export const BASEMAP_SOURCE = 'protomaps';
export const BASEMAP_FAR_SOURCE = 'protomaps-far';

const OMITTED = ['pois', 'address_label'];

export function basemapStyle({
  tilesUrl,
  farTilesUrl,
  assetsUrl,
  theme,
  colors,
  lang = 'en',
  omitLayers = OMITTED,
  attribution = attributionHtml(),
  origin = typeof window === 'undefined' ? '' : window.location.origin,
}: BasemapStyleOptions): StyleSpecification {
  const flavor: Flavor = { ...namedFlavor(theme), ...colors?.[theme] };
  const basemap = () => layers(BASEMAP_SOURCE, flavor, { lang }).filter((layer) => !omitLayers.includes(layer.id));

  const sources: StyleSpecification['sources'] = {
    [BASEMAP_SOURCE]: { type: 'vector', url: `pmtiles://${tilesUrl}`, attribution },
  };
  let stack = basemap();
  if (farTilesUrl) {
    // The same credit: MapLibre's control shows it for the sources in use only, and once.
    sources[BASEMAP_FAR_SOURCE] = { type: 'vector', url: `pmtiles://${farTilesUrl}`, attribution };
    const far = basemap().map((layer) => ({
      ...layer,
      id: `far-${layer.id}`,
      source: BASEMAP_FAR_SOURCE,
      maxzoom: Math.min(layer.maxzoom ?? 24, HANDOVER_ZOOM),
    }));
    const near = stack.map((layer) => ({ ...layer, minzoom: Math.max(layer.minzoom ?? 0, HANDOVER_ZOOM) }));
    stack = [...far, ...near];
  }

  const assets = `${/^\/(?!\/)/.test(assetsUrl) ? origin : ''}${assetsUrl.replace(/\/+$/, '')}`;
  return {
    version: 8,
    glyphs: `${assets}/fonts/{fontstack}/{range}.pbf`,
    sprite: `${assets}/sprites/v4/${theme}`,
    sources,
    layers: stack,
  };
}
