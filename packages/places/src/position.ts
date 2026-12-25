/** Where something is, in degrees (WGS 84). */
export interface Position {
  lat: number;
  lng: number;
}

/**
 * Whether these are coordinates of somewhere on Earth: two finite numbers in
 * range. For a row's edge, where a feed, a form or an older row may hold
 * anything. `0, 0` passes, being a real point in the sea: a feed that writes it
 * for "unknown" is for its own app to refuse.
 */
export function isPosition(at: { lat?: unknown; lng?: unknown } | null | undefined): at is Position {
  return within(at?.lat, 90) && within(at?.lng, 180);
}

const within = (degrees: unknown, limit: number): boolean => typeof degrees === 'number' && Math.abs(degrees) <= limit;
