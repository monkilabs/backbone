'use client';

import { Map as MlMap, type ErrorEvent, type MapOptions, type StyleSpecification, type VectorTileSource } from 'maplibre-gl';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { constrainToBbox } from '../camera.js';
import type { Bbox } from '../geo.js';
import { holdNorthUp, northUpGestures } from '../gestures.js';
import { registerMapRuntime } from '../runtime.js';

export interface UseMapLibreOptions {
  /**
   * The element the map is built in, from a callback ref kept in state:
   * `const [container, setContainer] = useState(null)`, `<div ref={setContainer}>`.
   *
   * The element rather than a ref object, because nothing re-renders when a
   * ref's `.current` is set, and a map whose element mounts late would never
   * be built. A new element builds a new map: a `key` on it is how to start over.
   */
  container: HTMLElement | null;
  /**
   * The style to draw, null while there is none. Keep its identity between
   * renders (`useMemo`): a new one restyles the map in place, with its camera
   * and its tiles, which is how a theme changes.
   */
  style: StyleSpecification | null;
  /** The rest of MapLibre's options. Read once, as the map is built. */
  options?: Omit<MapOptions, 'container' | 'style'>;
  /** The area the camera stays on (`constrainToBbox`). Read once, as the map is built. */
  bbox?: Bbox;
  /** Whether the map stays north up and flat (`northUpGestures`). Default true. Read once, as the map is built. */
  northUp?: boolean;
  /**
   * Adds the app's sources, images and layers over the basemap. Called when
   * the map has loaded and again after every restyle, which takes them all
   * away. When it fails, the map stays without them and the error is logged.
   */
  install?: (map: MlMap, restyled: boolean) => void | Promise<void>;
  /** Hears what MapLibre could not do, such as load a tile. Default: the console. */
  onError?: (event: ErrorEvent) => void;
  /**
   * Subscribes to the moment the basemap is worth asking for again, and
   * returns the unsubscribe. Default: the browser is back online.
   */
  onReconnect?: (reload: () => void) => () => void;
}

export interface MapLibre {
  /** The map, once it has loaded and `install` is done with it. */
  map: MlMap | null;
  /** False again while the map changes its style. */
  ready: boolean;
  /** Why there is no map, on a device that cannot draw one: MapLibre needs WebGL 2. */
  error: Error | null;
}

const logError = (event: ErrorEvent): void => console.error('[maplibre]', event.error?.message ?? event);

function onBackOnline(reload: () => void): () => void {
  window.addEventListener('online', reload);
  return () => window.removeEventListener('online', reload);
}

/** Reads the basemap again: a file whose header never came from the start, any other its tiles. */
function reloadBasemap(map: MlMap): void {
  for (const [id, spec] of Object.entries(map.getStyle()?.sources ?? {})) {
    if (!('url' in spec) || !spec.url?.startsWith('pmtiles://')) continue;
    const source = map.getSource<VectorTileSource>(id);
    if (source?.tiles) map.refreshTiles(id);
    else source?.setUrl(spec.url);
  }
}

/** A MapLibre map in a React component: built with its element, restyled in place, taken down with it. */
export function useMapLibre(options: UseMapLibreOptions): MapLibre {
  const { container, style } = options;
  const [state, setState] = useState<MapLibre>({ map: null, ready: false, error: null });
  const latest = useRef(options);
  useLayoutEffect(() => {
    latest.current = options;
  });

  // The live map and the style it has, or is changing into.
  const live = useRef<{ map: MlMap; style: StyleSpecification; dressed: boolean } | null>(null);
  const drawable = container !== null && style !== null;

  useEffect(() => {
    const { style: first, options: mapOptions, bbox, northUp = true, onReconnect = onBackOnline } = latest.current;
    if (!drawable || !container || !first) return;
    registerMapRuntime();

    let map: MlMap;
    try {
      map = new MlMap({ ...(northUp ? northUpGestures() : {}), ...mapOptions, container, style: first });
    } catch (cause) {
      const error = cause instanceof Error ? cause : new Error(String(cause));
      console.error('[maps] this device cannot draw the map', error);
      // MapLibre leaves the canvas it could not draw on, and it takes the keyboard's focus.
      container.replaceChildren();
      setState({ map: null, ready: false, error });
      return;
    }
    if (bbox) map.setTransformConstrain(constrainToBbox(map, bbox));
    if (northUp) holdNorthUp(map);
    live.current = { map, style: first, dressed: false };

    map.on('error', (event) => {
      (latest.current.onError ?? logError)(event);
      // A source that failed is done loading, but MapLibre fires `load` only on
      // a frame drawn after that, and a map with nothing else to draw would
      // wait for one for ever: without a basemap, the app's layers never went on.
      map.triggerRepaint();
    });
    map.on('load', () => void dress(map, first));
    const stopReconnect = onReconnect(() => reloadBasemap(map));

    return () => {
      stopReconnect();
      live.current = null;
      map.remove();
      setState({ map: null, ready: false, error: null });
    };
  }, [container, drawable]);

  useEffect(() => {
    const current = live.current;
    if (!current || !style || current.style === style) return;
    const { map } = current;
    current.style = style;
    setState((was) => ({ ...was, ready: false }));
    map.setStyle(style);
    // Not `styledata`: it fires while the new style is still being built, and
    // asking a half-changed map for a source throws. `idle` is the first
    // moment the map is whole again.
    map.once('idle', () => void dress(map, style));
  }, [style]);

  /** Puts the app's layers on, unless the map has been given another style or taken down since. */
  async function dress(map: MlMap, style: StyleSpecification): Promise<void> {
    const current = live.current;
    if (current?.map !== map || current.style !== style) return;
    const restyled = current.dressed;
    current.dressed = true;
    try {
      await latest.current.install?.(map, restyled);
    } catch (error) {
      console.error('[maps] the layers over the basemap could not be added', error);
    }
    if (live.current === current && current.style === style) setState({ map, ready: true, error: null });
  }

  return state;
}
