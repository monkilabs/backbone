import { mutation, internalQuery, internalMutation } from './_generated/server';
import { internal } from './_generated/api';
import { v, ConvexError } from 'convex/values';
import { normalizeAuthEmail } from './authEmail';

// Add your supported locales here, e.g.: ['en', 'es', 'fr']
const SUPPORTED_LOCALES = ['en'] as const;

/** Whether the app has emails in this locale. Anything else is sent in English. */
export function isSupportedLocale(locale: string): boolean {
  return (SUPPORTED_LOCALES as readonly string[]).includes(locale);
}

// RFC 5321's limit on a forward path; anything longer can't receive the email.
export const MAX_EMAIL_LENGTH = 254;
// The row is read by the OTP send that follows within seconds; anything older
// belongs to an abandoned sign-in and only holds an email address.
const LOCALE_TTL_MS = 60 * 60 * 1000;
// Rows deleted per sweep transaction, well inside Convex's per-mutation limits.
const SWEEP_BATCH = 500;

// Public because it runs before sign-in, when there is no identity to check.
// The hourly sweep in crons.ts bounds what an anonymous caller can leave behind.
export const storeLocale = mutation({
  args: { email: v.string(), locale: v.string() },
  handler: async (ctx, { email: typed, locale }) => {
    if (typed.length > MAX_EMAIL_LENGTH) throw new ConvexError('Invalid email');
    // Stored as the code email looks it up: sign-in hands the code senders the
    // address in its one spelling, whatever capitals the user typed.
    const email = normalizeAuthEmail(typed);
    const validLocale = isSupportedLocale(locale) ? locale : 'en';
    const existing = await ctx.db
      .query('emailLocales')
      .withIndex('by_email', (q) => q.eq('email', email))
      .first();
    if (existing) {
      await ctx.db.delete(existing._id);
    }
    await ctx.db.insert('emailLocales', { email, locale: validLocale, createdAt: Date.now() });
  },
});

export const getLocale = internalQuery({
  args: { email: v.string() },
  handler: async (ctx, { email }) => {
    const record = await ctx.db
      .query('emailLocales')
      .withIndex('by_email', (q) => q.eq('email', normalizeAuthEmail(email)))
      .first();
    return record?.locale ?? 'en';
  },
});

export const deleteLocale = internalMutation({
  args: { email: v.string() },
  handler: async (ctx, { email }) => {
    const record = await ctx.db
      .query('emailLocales')
      .withIndex('by_email', (q) => q.eq('email', normalizeAuthEmail(email)))
      .first();
    if (record) {
      await ctx.db.delete(record._id);
    }
  },
});

/** Deletes rows older than an hour, a batch at a time; crons.ts runs it hourly. */
export const sweepStaleLocales = internalMutation({
  args: {},
  handler: async (ctx): Promise<{ deleted: number }> => {
    const cutoff = Date.now() - LOCALE_TTL_MS;
    const stale = await ctx.db
      .query('emailLocales')
      .withIndex('by_createdAt', (q) => q.lt('createdAt', cutoff))
      .take(SWEEP_BATCH);
    for (const row of stale) {
      await ctx.db.delete(row._id);
    }
    // A full batch may have left more behind. Carry on now rather than in an
    // hour, so a caller storing more than a batch an hour can't outpace it.
    if (stale.length === SWEEP_BATCH) {
      await ctx.scheduler.runAfter(0, internal.emailLocale.sweepStaleLocales, {});
    }
    return { deleted: stale.length };
  },
});
