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
   * the map has its style, whether or not its tiles have come, and again after
   * every restyle, which takes them all away. When it fails, the map stays
   * without them and the error is logged.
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
  /** The map, as soon as it has its style: its tiles, fonts and icons may still be on their way, or never come. */
  map: MlMap | null;
  /** Whether `install` is done with the style the map has. */
  ready: boolean;
  /** Why there is no map: the device has no WebGL 2, the worker's file is missing, or MapLibre refused the style. */
  error: Error | null;
}

/** What MapLibre's error says when its worker does not start, without which it draws no tile and no layer. */
export const WORKER_MISSING = /^Worker failed to load/;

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

interface Live {
  map: MlMap;
  /** The style it has, or is changing into. */
  style: StyleSpecification;
  /** The last style that got the app's layers. */
  dressed: StyleSpecification | null;
  dressing: Promise<void>;
}

/** A MapLibre map in a React component: built with its element, restyled in place, taken down with it. */
export function useMapLibre(options: UseMapLibreOptions): MapLibre {
  const { container, style } = options;
  const [state, setState] = useState<MapLibre>({ map: null, ready: false, error: null });
  const latest = useRef(options);
  useLayoutEffect(() => {
    latest.current = options;
  });

  const live = useRef<Live | null>(null);
  const drawable = container !== null && style !== null;

  useEffect(() => {
    const { style: first, options: mapOptions, bbox, northUp = true, onReconnect = onBackOnline } = latest.current;
    if (!drawable || !container || !first) return;
    registerMapRuntime();

    const giveUp = (cause: unknown) => {
      const error = cause instanceof Error ? cause : new Error(String(cause));
      console.error('[maps] there is no map', error);
      // MapLibre leaves the canvas it could not draw on, and it takes the keyboard's focus.
      container.replaceChildren();
      setState({ map: null, ready: false, error });
    };

    let map: MlMap;
    try {
      map = new MlMap({ ...(northUp ? northUpGestures() : {}), ...mapOptions, container, style: first });
    } catch (cause) {
      giveUp(cause);
      return;
    }
    if (bbox) map.setTransformConstrain(constrainToBbox(map, bbox));
    if (northUp) holdNorthUp(map);
    const current: Live = { map, style: first, dressed: null, dressing: Promise.resolve() };
    live.current = current;

    const stopReconnect = onReconnect(() => reloadBasemap(map));
    const takeDown = () => {
      if (live.current !== current) return;
      live.current = null;
      stopReconnect();
      map.remove();
    };

    let loaded = false;
    map.on('load', () => {
      loaded = true;
    });
    map.on('error', (event) => {
      (latest.current.onError ?? logError)(event);
      // Before the first style, an error is MapLibre refusing it. After it, one error alone means no map: the worker never started.
      if (current.dressed && (loaded || !WORKER_MISSING.test(event.error?.message))) return;
      // Not here, in the middle of what MapLibre is doing.
      queueMicrotask(() => {
        if (live.current !== current) return;
        takeDown();
        giveUp(event.error);
      });
    });
    // Not `load`, which waits for every tile, font and icon: one that hangs would hold back the app's own places.
    map.on('style.load', () => {
      // It comes as well when a lost WebGL context is back, with the app's layers in place.
      if (current.dressed !== current.style) dress(current);
    });

    return () => {
      takeDown();
      setState({ map: null, ready: false, error: null });
    };
  }, [container, drawable]);

  useEffect(() => {
    const current = live.current;
    if (!current || !style || current.style === style) return;
    current.style = style;
    setState((was) => ({ ...was, ready: false }));
    current.map.setStyle(style);
    // MapLibre changes what differs at once, and says so by `style.load`. Without any style yet, it is still loading this one.
    if (current.dressed === style || !current.map.getStyle()) return;
    // It had nothing to change, or refused the style: the app's layers are where they were.
    current.dressed = style;
    finish(current);
  }, [style]);

  /** Puts the app's layers on the style the map has now. */
  function dress(current: Live): void {
    const { map, style } = current;
    const restyled = current.dressed !== null;
    current.dressed = style;
    setState({ map, ready: false, error: null });
    current.dressing = (async () => {
      try {
        await latest.current.install?.(map, restyled);
      } catch (error) {
        console.error('[maps] the layers over the basemap could not be added', error);
      }
    })();
    finish(current);
  }

  /** Says the map is ready once the layers are on, unless it has been given another style or taken down since. */
  function finish(current: Live): void {
    const { map, style, dressing } = current;
    void dressing.then(() => {
      if (live.current === current && current.style === style) setState({ map, ready: true, error: null });
    });
  }

  return state;
}
