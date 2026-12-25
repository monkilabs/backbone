/**
 * The arithmetic of a fixed-window rate limit. The app keeps the table, reads
 * and writes the row in one mutation, and sweeps old rows. What the whole must do
 * is `@monkilabs/backbone/specs/rate-limit`, with tests to run against it.
 */

/** A counter's row. One small document holds the whole state. */
export type RateWindow = {
  /** When the window opened, in epoch ms. */
  windowStart: number;
  /** Attempts counted in it. */
  count: number;
};

/** At most `max` attempts per `windowMs`: none at all with a `max` of 0. */
export type RateLimit = { windowMs: number; max: number };

/**
 * Every comparison with NaN is false, and a window of NaN ms would be over at
 * once: a limit that reckons on with a bad number lets everybody in. So it throws.
 */
function assertUsable(current: RateWindow | null, now: number, { windowMs, max }: RateLimit): void {
  const numbers = { now, windowMs, max, ...(current && { windowStart: current.windowStart, count: current.count }) };
  for (const [name, value] of Object.entries(numbers)) {
    if (!Number.isFinite(value)) throw new Error(`A rate limit needs a finite number for ${name}, got ${String(value)}`);
  }
  if (windowMs <= 0) throw new Error(`A rate limit needs a window longer than ${windowMs} ms`);
}

/**
 * Decides one attempt, and says what to store. A refusal leaves the window as it
 * was, so whoever keeps trying does not push the end of it back. Throws for a
 * number that is not finite.
 */
export function evaluateRateLimit(current: RateWindow | null, now: number, limit: RateLimit): { allowed: boolean; next: RateWindow } {
  assertUsable(current, now, limit);
  const { windowMs, max } = limit;
  const open = current !== null && now - current.windowStart < windowMs ? current : { windowStart: now, count: 0 };
  const count = open.count + 1;
  if (count > max) return { allowed: false, next: current ?? open };
  return { allowed: true, next: { windowStart: open.windowStart, count } };
}

/** Milliseconds until the next attempt would be allowed: 0 while the window has room or is over, and `Infinity` when `max` allows none, ever. */
export function rateLimitWaitMs(current: RateWindow | null, now: number, limit: RateLimit): number {
  assertUsable(current, now, limit);
  const { windowMs, max } = limit;
  if (max < 1) return Infinity;
  if (current === null || current.count + 1 <= max) return 0;
  return Math.max(0, current.windowStart + windowMs - now);
}

/**
 * Throws for a window longer than `longestWindowMs`, the age at which the app's
 * sweep deletes a counter: the sweep would delete it in mid-window and hand out
 * the attempts again. Call it before counting.
 */
export function assertWindowKept(windowMs: number, longestWindowMs: number): void {
  if (!(windowMs <= longestWindowMs)) throw new Error(`A rate-limit window of ${windowMs} ms is longer than the ${longestWindowMs} ms a counter is kept`);
}
