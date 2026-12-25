import type { MapOptions } from 'maplibre-gl';

/**
 * How far, in CSS px, a finger may slide before the map pans. Until then the
 * map stays where it is, so a thumb that wavers on a tap does not drag it from
 * under what it is picking. A mouse keeps MapLibre's own 3 px.
 */
export const TOUCH_SLOP = 8;
const MOUSE_SLOP = 3;

type Media = (query: string) => { matches: boolean };

/** Whether this device's main pointer is a finger. */
export function fingerPointer(
  media: Media | undefined = typeof matchMedia === 'function' ? (query) => matchMedia(query) : undefined,
): boolean {
  return media?.('(pointer: coarse)').matches ?? false;
}

/**
 * The gesture options of a map that stays north up and flat: one finger pans,
 * two pinch, nothing turns or tilts it. Pair with `holdNorthUp`, which takes
 * the turning out of the handlers that options cannot reach.
 */
export function northUpGestures(finger = fingerPointer()): Pick<MapOptions, 'dragRotate' | 'touchPitch' | 'clickTolerance'> {
  return { dragRotate: false, touchPitch: false, clickTolerance: finger ? TOUCH_SLOP : MOUSE_SLOP };
}

export interface Turnable {
  touchZoomRotate: { disableRotation(): void };
  keyboard: { disableRotation(): void };
}

/** Two fingers still pinch and the arrow keys still pan; neither turns the map any more. */
export function holdNorthUp(map: Turnable): void {
  map.touchZoomRotate.disableRotation();
  map.keyboard.disableRotation();
}
