import { ConvexError } from 'convex/values';
import type { DatabaseReader, DatabaseWriter } from './_generated/server';

/**
 * The longest window any caller uses (password-reset emails count per day).
 * `rateLimit.sweepExpiredAttempts` deletes rows whose window started before it,
 * since those counters reset on their next use anyway.
 */
export const MAX_RATE_LIMIT_WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * Increments a fixed-window rate-limit counter stored in `rateLimitAttempts`:
 * the window opens at the first attempt and the count resets once `windowMs`
 * has passed. Throws ConvexError({ code: 'RateLimited' }) once the caller
 * exceeds `maxAttempts` within that window.
 *
 * A mutation that goes on to throw for the caller's mistake (a wrong code, say)
 * must not count here: Convex rolls the whole mutation back, the count with it,
 * so a wrong guess would never count. Count from an action instead, through
 * `rateLimit.guard`, before the check that may fail.
 *
 * @param identifier  Opaque string that scopes the counter (e.g. `'otp-reset:EMAIL'`).
 * @param maxAttempts Maximum number of allowed attempts per window.
 * @param windowMs    Window duration in milliseconds.
 */
export async function checkAndIncrementRateLimit(
  db: DatabaseWriter,
  identifier: string,
  maxAttempts: number,
  windowMs: number,
): Promise<void> {
  if ((await rateLimitWaitMs(db, identifier, maxAttempts, windowMs)) > 0) {
    throw new ConvexError({ code: 'RateLimited', message: 'Too many attempts. Please try again later.' });
  }
  await countRateLimitAttempt(db, identifier, windowMs);
}

/**
 * How long, in milliseconds, before `identifier` allows another attempt: 0 while
 * its window has room or has passed. Reads only; `countRateLimitAttempt` counts.
 */
export async function rateLimitWaitMs(
  db: DatabaseReader,
  identifier: string,
  maxAttempts: number,
  windowMs: number,
): Promise<number> {
  assertSweepKeepsWindow(windowMs);
  const counter = await findCounter(db, identifier);
  if (!counter || counter.count < maxAttempts) return 0;
  return Math.max(0, counter.windowStart + windowMs - Date.now());
}

/** Counts one attempt against `identifier`, opening a new window when none is open. */
export async function countRateLimitAttempt(db: DatabaseWriter, identifier: string, windowMs: number): Promise<void> {
  assertSweepKeepsWindow(windowMs);
  const now = Date.now();
  const counter = await findCounter(db, identifier);
  if (!counter) {
    await db.insert('rateLimitAttempts', { identifier, windowStart: now, count: 1 });
  } else if (now - counter.windowStart < windowMs) {
    await db.patch(counter._id, { count: counter.count + 1 });
  } else {
    await db.patch(counter._id, { windowStart: now, count: 1 });
  }
}

function assertSweepKeepsWindow(windowMs: number): void {
  if (windowMs > MAX_RATE_LIMIT_WINDOW_MS) {
    // The sweep would delete the row mid-window and silently reset the limit.
    throw new Error(`Rate-limit window ${windowMs} ms exceeds MAX_RATE_LIMIT_WINDOW_MS`);
  }
}

function findCounter(db: DatabaseReader, identifier: string) {
  return db
    .query('rateLimitAttempts')
    .withIndex('by_identifier', (q) => q.eq('identifier', identifier))
    .first();
}
