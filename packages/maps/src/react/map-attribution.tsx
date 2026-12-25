import type { ReactNode } from 'react';
import { BASEMAP_CREDITS, type Credit } from '../credit.js';

export interface MapAttributionProps {
  credits?: readonly Credit[];
  className?: string;
}

/**
 * Whose map it is, always in view, as links the keyboard reaches. `<PoiMap>`
 * has one; a map drawn with `useMapLibre` shows either this or MapLibre's own
 * control.
 */
export function MapAttribution({ credits = BASEMAP_CREDITS, className }: MapAttributionProps): ReactNode {
  return (
    <p className={className ? `mk-map__credit ${className}` : 'mk-map__credit'}>
      {credits.map(({ label, href }, i) => (
        <span key={href}>
          {i > 0 && ' © '}
          <a href={href}>{label}</a>
        </span>
      ))}
    </p>
  );
}
