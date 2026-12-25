'use client';

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { contains, isOnMap, type Bbox, type LatLng } from '../geo.js';
import type { MapPoi } from '../poi.js';
import { basemapStyle, type BasemapConfig } from '../style.js';
import { clusterIndex, type MapMarker } from './clusters.js';
import { MapAttribution } from './map-attribution.js';
import { MapPopup } from './map-popup.js';
import { MarkerLayer, type MarkerLayerHandle } from './marker-layer.js';
import { ENGLISH, type PoiMapMessages } from './messages.js';
import { useMapLibre, type UseMapLibreOptions } from './use-maplibre.js';
import { openingCamera, showView, type PoiMapView } from './view.js';
import { ZoomButtons } from './zoom-buttons.js';

export interface PoiMapProps<P extends MapPoi> {
  /** The places; every id is one place's. Keep the array's identity while nothing changed. */
  pois: readonly P[];
  /** What to draw them on. Keep its identity too: a new one restyles the map, and a new `bbox` or `maxZoom` builds another. */
  basemap: BasemapConfig;
  /** What a screen reader calls the map, such as "Map of cafés". */
  label: string;
  /** What the map shows as it opens. Default: every place in `pois`. */
  view?: PoiMapView;
  /** A new value moves the map to `view` again. A new `pois` or `view` alone does not: the reader may have moved it. */
  viewKey?: string | number;
  /** The place whose popup is open. Leave it out and the map keeps track itself. */
  selectedId?: string | null;
  onSelect?: (poi: P | null) => void;
  /** What a place's popup says. Default: its name, linked to its `href`. `null`: no popups. */
  renderPopup?: ((poi: P, close: () => void) => ReactNode) | null;
  /** Hears the area on screen and how many of `pois` are in it, once the map is at rest, when either has changed. */
  onBoundsChange?: (bounds: Bbox, visibleCount: number) => void;
  /** The words on the map's controls, in the reader's language. Default: English. */
  messages?: Partial<PoiMapMessages>;
  /** What to show under `messages.unavailable` when there is no map, such as the places as a list of links. */
  fallback?: ReactNode;
  className?: string;
  /** More of MapLibre's options, such as `scrollZoom: false`. Read once, as the map is built. */
  mapOptions?: UseMapLibreOptions['options'];
  /** Adds the app's own layers, under the markers (`useMapLibre`). */
  install?: UseMapLibreOptions['install'];
  onError?: UseMapLibreOptions['onError'];
}

/** What has a popup open: a place, or the places of a marker that no zoom takes apart. */
type Open<P extends MapPoi> = { key: string; at: LatLng; poi: P } | { key: string; at: LatLng; places: P[] };

/**
 * Places on a map: grouped where they are close, each with a popup.
 *
 * The markers are buttons over the canvas, not drawings on it, so the keyboard
 * reaches each one and a screen reader says its name. Only those in view are in
 * the page, and grouping keeps those few, however many places there are.
 */
export function PoiMap<P extends MapPoi>({
  pois,
  basemap,
  label,
  view = { fit: pois },
  viewKey,
  selectedId,
  onSelect,
  renderPopup,
  onBoundsChange,
  messages,
  fallback,
  className,
  mapOptions,
  install,
  onError,
}: PoiMapProps<P>): ReactNode {
  const text = { ...ENGLISH, ...messages };
  const { bbox, maxZoom, theme } = basemap;
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  const style = useMemo(() => basemapStyle(basemap), [basemap]);
  const { map, error } = useMapLibre({
    container,
    style,
    bbox,
    options: {
      ...openingCamera(view, bbox),
      maxZoom,
      // A copy of the world would show the places a second time.
      renderWorldCopies: false,
      attributionControl: false,
      ...mapOptions,
      locale: { 'Map.Title': label, ...mapOptions?.locale },
    },
    install,
    onError,
  });

  const index = useMemo(() => clusterIndex(pois, maxZoom), [pois, maxZoom]);
  const byId = useMemo(() => new Map(pois.map((poi) => [poi.id, poi])), [pois]);

  /* ---- The camera ------------------------------------------------------- */

  // The key of the view the map shows: the one it opened with, then each one asked for since.
  const shownKey = useRef(viewKey);
  const latest = useRef({ view, onBoundsChange });
  useEffect(() => {
    latest.current = { view, onBoundsChange };
  });

  useEffect(() => {
    if (!map || shownKey.current === viewKey) return;
    shownKey.current = viewKey;
    showView(map, latest.current.view, bbox);
  }, [map, viewKey, bbox]);

  const reported = useRef('');
  useEffect(() => {
    if (!map) return;
    const report = () => {
      const seen = map.getBounds();
      const bounds: Bbox = { west: seen.getWest(), south: seen.getSouth(), east: seen.getEast(), north: seen.getNorth() };
      const count = pois.filter((poi) => contains(bounds, poi)).length;
      const news = [...Object.values(bounds), count].join();
      if (news === reported.current) return;
      reported.current = news;
      latest.current.onBoundsChange?.(bounds, count);
    };
    report();
    map.on('moveend', report);
    return () => {
      map.off('moveend', report);
    };
  }, [map, pois]);

  /* ---- What is open ------------------------------------------------------ */

  const [ownSelected, setOwnSelected] = useState<string | null>(null);
  const [list, setList] = useState<{ at: LatLng; ids: string[] } | null>(null);
  const openId = selectedId === undefined ? ownSelected : selectedId;
  // A place takes over from a list, whoever chose it.
  if (openId !== null && list) setList(null);
  const open = openPopup();

  function openPopup(): Open<P> | null {
    const poi = openId === null ? undefined : byId.get(openId);
    if (poi) return renderPopup !== null && isOnMap(poi) ? { key: `poi-${poi.id}`, at: poi, poi } : null;
    const places = list?.ids.flatMap((id) => byId.get(id) ?? []) ?? [];
    return list && places.length > 0 ? { key: `list-${list.ids.join()}`, at: list.at, places } : null;
  }

  const layer = useRef<MarkerLayerHandle>(null);
  const end = useRef<HTMLSpanElement>(null);
  // Whether the reader opened what is open, and so goes into it. The app may open a popup at any time.
  const [entering, setEntering] = useState(false);

  const select = (poi: P | null) => {
    setOwnSelected(poi?.id ?? null);
    onSelect?.(poi);
  };

  const choose = (poi: P) => {
    setEntering(true);
    select(poi);
  };

  const deselect = () => {
    setEntering(false);
    setList(null);
    if (openId !== null) select(null);
  };
  const close = () => {
    if (open) deselect();
  };

  // What was open, and whether the keyboard was in it as it went.
  const shown = useRef<Open<P> | null>(null);
  const hadFocus = useRef(false);
  useLayoutEffect(() => {
    const was = shown.current;
    shown.current = open;
    if (!was || was.key === open?.key) return;
    // Its place went, and nobody closed it. Still selected, it would open by itself when the place comes back.
    if (!open && ('poi' in was ? openId === was.poi.id && renderPopup !== null : list !== null)) deselect();
    // Back to the marker it came from, to what stands there now, or to the map, unless another popup takes the keyboard.
    if (hadFocus.current && !(open && entering)) layer.current?.focusOn(('poi' in was ? [was.poi] : was.places).map(({ id }) => id));
    hadFocus.current = false;
  });

  /*
   * A new area takes the map down, with whatever the keyboard was on, and
   * builds another. Until that is there, the element round both has the focus,
   * which would otherwise fall back to the top of the page.
   */
  const root = useRef<HTMLDivElement>(null);
  const inside = useRef(false);
  const leftPlaces = useRef<string[]>([]);
  useLayoutEffect(() => {
    if (!inside.current || document.activeElement !== document.body) return;
    leftPlaces.current = layer.current?.focused() ?? [];
    root.current?.focus({ preventScroll: true });
  });
  useLayoutEffect(() => {
    if (!map) {
      // What is open comes back with the next map, and takes the keyboard only if it had it.
      setEntering(hadFocus.current);
    } else if (document.activeElement === root.current && !(open && entering)) {
      layer.current?.focusOn(leftPlaces.current);
    }
  }, [map]);

  const activate = (marker: MapMarker<P>) => {
    if (marker.kind === 'poi') {
      choose(marker.poi);
      return;
    }
    const ids = marker.places().map(({ id }) => id);
    const zoom = marker.expansionZoom();
    const at: LatLng = { lat: marker.lat, lng: marker.lng };
    if (map && zoom <= map.getMaxZoom()) {
      map.easeTo({ center: [at.lng, at.lat], zoom });
      layer.current?.focusOn(ids);
      return;
    }
    setEntering(true);
    if (openId !== null) select(null);
    setList({ at, ids });
  };

  const closeRef = useRef(close);
  useEffect(() => {
    closeRef.current = close;
  });
  useEffect(() => {
    if (!map) return;
    // The canvas itself: a marker's click passes through the same element.
    const onClick = (event: { originalEvent: { target: EventTarget | null } }) => {
      if (event.originalEvent.target === map.getCanvas()) closeRef.current();
    };
    map.on('click', onClick);
    return () => {
      map.off('click', onClick);
    };
  }, [map]);

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || !open) return;
    // It closes the popup, not also a dialog the map may be in.
    event.stopPropagation();
    close();
  };

  return (
    <div
      ref={root}
      tabIndex={-1}
      className={className ? `mk-map ${className}` : 'mk-map'}
      data-theme={theme}
      aria-busy={!map && !error}
      onKeyDown={onKeyDown}
      onFocus={() => {
        inside.current = true;
      }}
      onBlur={() => {
        inside.current = false;
      }}
    >
      <button type="button" className="mk-map__skip" onClick={() => end.current?.focus()}>
        {text.skip}
      </button>
      <div key={[...Object.values(bbox), maxZoom].join()} ref={setContainer} className="mk-map__canvas" />
      <div className={error ? 'mk-map__unavailable' : undefined}>
        {/* Here before it has something to say: a region that comes with its words is often not read out. */}
        <div role="status">{error && text.unavailable}</div>
        {error && fallback}
      </div>
      {map && (
        <>
          <MarkerLayer
            ref={layer}
            map={map}
            index={index}
            selectedId={openId}
            hasPopups={renderPopup !== null}
            nameCluster={text.places}
            onActivate={activate}
          />
          {open && (
            <MapPopup
              key={open.key}
              map={map}
              at={open.at}
              onPin={'poi' in open}
              label={'poi' in open ? open.poi.name : text.places(open.places.length)}
              closeLabel={text.closePopup}
              onClose={close}
              takeFocus={entering}
              hadFocus={hadFocus}
            >
              {'places' in open ? (
                <PlaceList places={open.places} onChoose={choose} />
              ) : renderPopup ? (
                renderPopup(open.poi, close)
              ) : (
                <PlaceName poi={open.poi} />
              )}
            </MapPopup>
          )}
          <ZoomButtons map={map} bbox={bbox} zoomIn={text.zoomIn} zoomOut={text.zoomOut} />
        </>
      )}
      {!error && <MapAttribution />}
      <span ref={end} tabIndex={-1} />
    </div>
  );
}

function PlaceName({ poi }: { poi: MapPoi }): ReactNode {
  return <p className="mk-map__name">{poi.href ? <a href={poi.href}>{poi.name}</a> : poi.name}</p>;
}

function PlaceList<P extends MapPoi>({ places, onChoose }: { places: readonly P[]; onChoose: (poi: P) => void }): ReactNode {
  return (
    <ul className="mk-map__list">
      {places.map((poi) => (
        <li key={poi.id}>
          <button type="button" onClick={() => onChoose(poi)}>
            {poi.name}
          </button>
        </li>
      ))}
    </ul>
  );
}
