import { v } from 'convex/values';
import { internalMutation } from './_generated/server';
import { internal } from './_generated/api';
import { checkAndIncrementRateLimit, MAX_RATE_LIMIT_WINDOW_MS } from './rateLimitUtils';

const SWEEP_BATCH = 500;

/**
 * `checkAndIncrementRateLimit` for actions, which have no `ctx.db`:
 * `await ctx.runMutation(internal.rateLimit.guard, { … })`. Its own
 * transaction, so the attempt stays counted even when the action then fails.
 */
export const guard = internalMutation({
  args: {
    identifier: v.string(),
    maxAttempts: v.number(),
    windowMs: v.number(),
  },
  handler: async (ctx, { identifier, maxAttempts, windowMs }) => {
    await checkAndIncrementRateLimit(ctx.db, identifier, maxAttempts, windowMs);
  },
});

/**
 * Delete counters whose window started more than a day ago. They reset on their
 * next use anyway, and the email-keyed ones hold addresses of people who may
 * never have made an account. Runs hourly from crons.ts; a full batch schedules
 * the next one straight away.
 */
export const sweepExpiredAttempts = internalMutation({
  args: {},
  handler: async (ctx): Promise<{ deleted: number }> => {
    const cutoff = Date.now() - MAX_RATE_LIMIT_WINDOW_MS;
    const expired = await ctx.db
      .query('rateLimitAttempts')
      .withIndex('by_window_start', (q) => q.lt('windowStart', cutoff))
      .take(SWEEP_BATCH);
    for (const row of expired) {
      await ctx.db.delete(row._id);
    }
    if (expired.length === SWEEP_BATCH) {
      await ctx.scheduler.runAfter(0, internal.rateLimit.sweepExpiredAttempts, {});
    }
    return { deleted: expired.length };
  },
});
