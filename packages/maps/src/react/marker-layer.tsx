'use client';

import type { Map as MlMap } from 'maplibre-gl';
import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from 'react';
import { createPortal } from 'react-dom';
import type { MapPoi } from '../poi.js';
import type { ClusterIndex, MapMarker } from './clusters.js';
import { mayTakeFocus } from './focus.js';

/** Half a cluster, and all of a pin, which stands on its tip, in CSS px: the sizes in styles.css. */
export const HALF = 22;
export const PIN = 44;

export interface MarkerLayerHandle {
  /**
   * Puts the keyboard on the marker that holds one of these places, once the
   * map is at rest, or on the map itself when none in view does.
   */
  focusOn: (ids: Iterable<string>) => void;
  /** The places of the marker the keyboard is on, or was on when the marker went. */
  focused: () => string[];
}

export interface MarkerLayerProps<P extends MapPoi> {
  ref: Ref<MarkerLayerHandle>;
  map: MlMap;
  index: ClusterIndex<P>;
  selectedId: string | null;
  /** Whether activating a place opens a popup, rather than only selecting it. */
  hasPopups: boolean;
  nameCluster: (count: number) => string;
  onActivate: (marker: MapMarker<P>) => void;
}

/** The markers in view, as buttons over the map that move with it. */
export function MarkerLayer<P extends MapPoi>({ ref, map, index, selectedId, hasPopups, nameCluster, onActivate }: MarkerLayerProps<P>): ReactNode {
  const layer = useRef<HTMLDivElement>(null);
  const elements = useRef(new Map<string, HTMLElement>());
  // There from the first render, for the keyboard that waits for one of them.
  const [markers, setMarkers] = useState(() => markersInView(map, index));
  const drawn = useRef(markers);

  const place = useCallback(() => {
    for (const marker of drawn.current) {
      const { x, y } = map.project([marker.lng, marker.lat]);
      const element = elements.current.get(marker.key);
      // Set here, not by React: it changes on every frame the map moves, and nothing else of a marker does.
      if (element) element.style.transform = `translate(${x - HALF}px, ${y - (marker.kind === 'poi' ? PIN : HALF)}px)`;
    }
  }, [map]);

  useEffect(() => {
    const onMove = () => {
      const next = markersInView(map, index);
      setMarkers((was) => (sameMarkers(was, next) ? was : next));
      place();
    };
    onMove();
    map.on('move', onMove);
    return () => {
      map.off('move', onMove);
    };
  }, [map, index, place]);

  /*
   * A marker goes when the map moves, and focus on an element that goes falls
   * back to the top of the page. So whoever was on a marker is taken to the
   * one that now holds any of its places: the cluster it joined, or the first
   * of those the cluster came apart into.
   */
  const focused = useRef<MapMarker<P> | null>(null);
  const wanted = useRef<ReadonlySet<string> | null>(null);

  const settleFocus = useCallback(() => {
    const ids = wanted.current;
    if (!ids || map.isMoving()) return;
    wanted.current = null;
    // The reader may have gone elsewhere by now.
    if (!mayTakeFocus(layer.current)) return;
    const holder = drawn.current.find((marker) => marker.places().some((poi) => ids.has(poi.id)));
    const target = (holder && elements.current.get(holder.key)) ?? map.getCanvas();
    target.focus({ preventScroll: true });
  }, [map]);

  useImperativeHandle(ref, () => ({
    focusOn(ids) {
      wanted.current = new Set(ids);
      settleFocus();
    },
    focused: () => focused.current?.places().map((poi) => poi.id) ?? [],
  }));

  useLayoutEffect(() => {
    drawn.current = markers;
    place();
    const was = focused.current;
    if (was && !elements.current.has(was.key)) {
      focused.current = null;
      wanted.current ??= new Set(was.places().map((poi) => poi.id));
    }
    settleFocus();
  }, [markers, place, settleFocus]);

  useEffect(() => {
    map.on('moveend', settleFocus);
    return () => {
      map.off('moveend', settleFocus);
    };
  }, [map, settleFocus]);

  // In the element MapLibre listens on, so that a drag or a wheel that starts on a marker moves the map.
  return createPortal(
    <div ref={layer} className="mk-map__markers">
      {markers.map((marker) => (
        <button
          key={marker.key}
          ref={(element) => {
            if (element) elements.current.set(marker.key, element);
            return () => void elements.current.delete(marker.key);
          }}
          type="button"
          onClick={() => onActivate(marker)}
          onFocus={() => {
            focused.current = marker;
          }}
          onBlur={() => {
            focused.current = null;
          }}
          {...(marker.kind === 'poi' ? poiProps(marker.poi, marker.poi.id === selectedId, hasPopups) : clusterProps(nameCluster(marker.count)))}
        >
          {marker.kind === 'poi' ? <Pin /> : <span aria-hidden="true">{marker.short}</span>}
        </button>
      ))}
    </div>,
    map.getCanvasContainer(),
  );
}

function poiProps({ name, category, state }: MapPoi, selected: boolean, hasPopups: boolean) {
  return {
    className: 'mk-map__marker mk-map__marker--poi',
    'aria-label': name,
    ...(hasPopups ? { 'aria-haspopup': 'dialog' as const, 'aria-expanded': selected } : { 'aria-pressed': selected }),
    'data-category': category,
    'data-state': state,
    'data-selected': selected || undefined,
  };
}

const clusterProps = (name: string) => ({ className: 'mk-map__marker mk-map__marker--cluster', 'aria-label': name });

function Pin(): ReactNode {
  return (
    <svg viewBox="0 0 30 40" width="30" height="40" aria-hidden="true">
      <path d="M15 1.5C7.5 1.5 1.5 7.4 1.5 14.8 1.5 24.5 15 38.5 15 38.5s13.5-14 13.5-23.7C28.5 7.4 22.5 1.5 15 1.5z" />
      <circle cx="15" cy="14.5" r="5" />
    </svg>
  );
}

/** Every marker that shows some of itself. Wholly past an edge, it would be a stop of the keyboard that nobody sees. */
function markersInView<P extends MapPoi>(map: MlMap, index: ClusterIndex<P>): Array<MapMarker<P>> {
  const { clientWidth: width, clientHeight: height } = map.getContainer();
  const northWest = map.unproject([-HALF, -HALF]);
  const southEast = map.unproject([width + HALF, height + PIN]);
  return index
    .markersIn({ west: northWest.lng, south: southEast.lat, east: southEast.lng, north: northWest.lat }, map.getZoom())
    .filter(({ kind, lng, lat }) => {
      const { y } = map.project([lng, lat]);
      return kind === 'poi' ? y > 0 : y < height + HALF;
    });
}

/** The same markers for the same places: an app that has learnt more about a place hands over a new object. */
function sameMarkers<P extends MapPoi>(a: ReadonlyArray<MapMarker<P>>, b: ReadonlyArray<MapMarker<P>>): boolean {
  return a.length === b.length && a.every((marker, i) => isSame(marker, b[i]));
}

function isSame<P extends MapPoi>(a: MapMarker<P>, b: MapMarker<P> | undefined): boolean {
  if (a.kind === 'poi') return b?.kind === 'poi' && a.poi === b.poi;
  // A cluster's id is its place in one index: in the next one it may be other places.
  return b?.kind === 'cluster' && a.key === b.key && a.lat === b.lat && a.lng === b.lng && a.index === b.index;
}
