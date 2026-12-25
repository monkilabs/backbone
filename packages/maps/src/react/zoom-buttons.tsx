'use client';

import type { Map as MlMap } from 'maplibre-gl';
import { useEffect, useState, type ReactNode } from 'react';
import { constrainToBbox } from '../camera.js';
import type { Bbox } from '../geo.js';
import { Icon } from './icon.js';

export function ZoomButtons({ map, bbox, zoomIn, zoomOut }: { map: MlMap; bbox: Bbox; zoomIn: string; zoomOut: string }): ReactNode {
  const [end, setEnd] = useState<'in' | 'out' | null>(null);
  useEffect(() => {
    const constrain = constrainToBbox(map, bbox);
    const onMove = () => {
      const zoom = map.getZoom();
      const furthest = constrain(map.getCenter(), map.getMinZoom()).zoom;
      setEnd(zoom >= map.getMaxZoom() ? 'in' : zoom <= furthest + 0.001 ? 'out' : null);
    };
    onMove();
    map.on('moveend', onMove);
    return () => {
      map.off('moveend', onMove);
    };
  }, [map, bbox]);

  // `aria-disabled` rather than `disabled`, which would drop the keyboard's focus at the last step.
  return (
    <div className="mk-map__zoom">
      <button type="button" aria-label={zoomIn} aria-disabled={end === 'in'} onClick={() => map.zoomIn()}>
        <Icon path="M10 4v12M4 10h12" />
      </button>
      <button type="button" aria-label={zoomOut} aria-disabled={end === 'out'} onClick={() => map.zoomOut()}>
        <Icon path="M4 10h12" />
      </button>
    </div>
  );
}
