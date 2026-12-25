'use client';

import type { Map as MlMap } from 'maplibre-gl';
import { useCallback, useEffect, useLayoutEffect, useRef, type ReactNode, type RefObject } from 'react';
import type { LatLng } from '../geo.js';
import { mayTakeFocus } from './focus.js';
import { Icon } from './icon.js';
import { HALF, PIN } from './marker-layer.js';
import { heldIn, panToShow, popupPosition, popupSide, roomIn, type Anchor, type Side } from './placement.js';

export interface MapPopupProps {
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
  /** Written as it goes: whether the keyboard was in it, which nobody can tell once it is gone. */
  hadFocus: RefObject<boolean>;
  children: ReactNode;
}

/**
 * A dialog beside its marker. It moves with the map, and moves the map as it
 * opens to have room. When its marker goes past an edge, behind the zoom
 * buttons or to the credit, it does not follow: all of it stays in view, and so
 * do they.
 */
export function MapPopup({ map, at: { lat, lng }, onPin, label, closeLabel, onClose, takeFocus, hadFocus, children }: MapPopupProps): ReactNode {
  const ref = useRef<HTMLDivElement>(null);
  const side = useRef<Side>('above');

  const anchor = useCallback((): Anchor => {
    const { x, y } = map.project([lng, lat]);
    return onPin ? { x, top: y - PIN, bottom: y } : { x, top: y - HALF, bottom: y + HALF };
  }, [map, lat, lng, onPin]);

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const size = () => ({ width: element.offsetWidth, height: element.offsetHeight });
    const beside = (name: string) => {
      const part = element.parentElement?.querySelector<HTMLElement>(`:scope > .mk-map__${name}`);
      // An app may hide it.
      return part?.offsetWidth ? part : undefined;
    };
    const room = () => {
      const { clientWidth: width, clientHeight: height } = map.getContainer();
      // Measured, not known: the credit has two lines on a narrow map.
      return roomIn({ width, height }, { buttonsLeft: beside('zoom')?.offsetLeft, creditTop: beside('credit')?.offsetTop });
    };
    const place = () => {
      const { x, y } = heldIn(popupPosition(anchor(), size(), side.current), size(), room());
      element.style.transform = `translate(${x}px, ${y}px)`;
    };
    // The side is chosen while the map is at rest: under a finger the popup would jump over its marker.
    const settle = () => {
      const { top, bottom } = room();
      element.style.setProperty('--_room', `${bottom - top}px`);
      side.current = popupSide(anchor(), size(), room(), side.current);
      place();
    };
    const fit = () => {
      settle();
      const [x, y] = panToShow(popupPosition(anchor(), size(), side.current), size(), room());
      if ((x !== 0 || y !== 0) && !map.isMoving()) map.panBy([x, y]);
    };
    fit();
    map.on('move', place);
    map.on('moveend', settle);
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(fit);
    observer?.observe(element);
    return () => {
      map.off('move', place);
      map.off('moveend', settle);
      observer?.disconnect();
    };
  }, [map, anchor]);

  const opensWithFocus = useRef(takeFocus);
  useEffect(() => {
    if (opensWithFocus.current && mayTakeFocus(ref.current)) ref.current?.focus({ preventScroll: true });
  }, []);

  useLayoutEffect(() => {
    const element = ref.current;
    return () => {
      hadFocus.current = element?.contains(document.activeElement) ?? false;
    };
  }, [hadFocus]);

  // What the keyboard was on can go from a popup that stays, such as one place of a list.
  const inside = useRef(false);
  useLayoutEffect(() => {
    if (inside.current && document.activeElement === document.body) ref.current?.focus({ preventScroll: true });
  });

  return (
    <div
      ref={ref}
      role="dialog"
      aria-label={label}
      tabIndex={-1}
      className="mk-map__popup"
      onFocus={() => {
        inside.current = true;
      }}
      onBlur={() => {
        inside.current = false;
      }}
    >
      <button type="button" className="mk-map__close" aria-label={closeLabel} onClick={onClose}>
        <Icon path="M5 5l10 10M15 5L5 15" />
      </button>
      <div className="mk-map__popup-body">{children}</div>
    </div>
  );
}
