'use client';

import type { Map as MlMap } from 'maplibre-gl';
import { useCallback, useEffect, useLayoutEffect, useRef, type ReactNode, type RefObject } from 'react';
import type { LatLng } from '../geo.js';
import { Icon } from './icon.js';
import { HALF, PIN } from './marker-layer.js';
import { panToShow, popupPosition, popupSide, type Anchor } from './placement.js';

export interface MapPopupProps {
  ref: RefObject<HTMLDivElement | null>;
  map: MlMap;
  at: LatLng;
  /** Whether it belongs to a pin, which stands on its spot, or to a cluster, whose middle is there. */
  onPin: boolean;
  /** Names the dialog. */
  label: string;
  closeLabel: string;
  onClose: () => void;
  /** Read as it opens: true takes the keyboard into it. */
  takeFocus: boolean;
  children: ReactNode;
}

/** A dialog beside its marker, which moves with the map and moves the map when it would be cut off. */
export function MapPopup({ ref, map, at: { lat, lng }, onPin, label, closeLabel, onClose, takeFocus, children }: MapPopupProps): ReactNode {
  const side = useRef<'above' | 'below'>('above');

  const anchor = useCallback((): Anchor => {
    const { x, y } = map.project([lng, lat]);
    return onPin ? { x, top: y - PIN, bottom: y } : { x, top: y - HALF, bottom: y + HALF };
  }, [map, lat, lng, onPin]);

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const size = () => ({ width: element.offsetWidth, height: element.offsetHeight });
    const place = () => {
      const { x, y } = popupPosition(anchor(), size(), side.current);
      element.style.transform = `translate(${x}px, ${y}px)`;
    };
    // The side is chosen as it opens and grows, not as the map moves: it would jump over its marker under a finger.
    const fit = () => {
      const { clientWidth: width, clientHeight: height } = map.getContainer();
      side.current = popupSide(anchor(), size(), { width, height });
      place();
      const [x, y] = panToShow(popupPosition(anchor(), size(), side.current), size(), { width, height });
      if ((x !== 0 || y !== 0) && !map.isMoving()) map.panBy([x, y]);
    };
    fit();
    map.on('move', place);
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(fit);
    observer?.observe(element);
    return () => {
      map.off('move', place);
      observer?.disconnect();
    };
  }, [map, ref, anchor]);

  const opensWithFocus = useRef(takeFocus);
  useEffect(() => {
    if (opensWithFocus.current) ref.current?.focus({ preventScroll: true });
  }, [ref]);

  return (
    <div ref={ref} role="dialog" aria-label={label} tabIndex={-1} className="mk-map__popup">
      <button type="button" className="mk-map__close" aria-label={closeLabel} onClick={onClose}>
        <Icon path="M5 5l10 10M15 5L5 15" />
      </button>
      <div className="mk-map__popup-body">{children}</div>
    </div>
  );
}
