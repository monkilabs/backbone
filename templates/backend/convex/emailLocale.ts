import { mutation, internalQuery, internalMutation } from './_generated/server';
import { v, ConvexError } from 'convex/values';

// Add your supported locales here, e.g.: ['en', 'es', 'fr']
const SUPPORTED_LOCALES = ['en'] as const;

// RFC 5321's limit on a forward path; anything longer can't receive the email.
const MAX_EMAIL_LENGTH = 254;
// The row is read by the OTP send that follows within seconds; anything older
// belongs to an abandoned sign-in and only holds an email address.
const LOCALE_TTL_MS = 60 * 60 * 1000;

// Public because it runs before sign-in, when there is no identity to check.
// The hourly sweep in crons.ts bounds what an anonymous caller can leave behind.
export const storeLocale = mutation({
  args: { email: v.string(), locale: v.string() },
  handler: async (ctx, { email, locale }) => {
    if (email.length > MAX_EMAIL_LENGTH) throw new ConvexError('Invalid email');
    const validLocale = (SUPPORTED_LOCALES as readonly string[]).includes(locale) ? locale : 'en';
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
      .withIndex('by_email', (q) => q.eq('email', email))
      .first();
    return record?.locale ?? 'en';
  },
});

export const deleteLocale = internalMutation({
  args: { email: v.string() },
  handler: async (ctx, { email }) => {
    const record = await ctx.db
      .query('emailLocales')
      .withIndex('by_email', (q) => q.eq('email', email))
      .first();
    if (record) {
      await ctx.db.delete(record._id);
    }
  },
});

/** Deletes rows older than an hour, at most 500 a run; crons.ts runs it hourly. */
export const sweepStaleLocales = internalMutation({
  args: {},
  handler: async (ctx) => {
    const cutoff = Date.now() - LOCALE_TTL_MS;
    const stale = await ctx.db
      .query('emailLocales')
      .withIndex('by_createdAt', (q) => q.lt('createdAt', cutoff))
      .take(500);
    for (const row of stale) {
      await ctx.db.delete(row._id);
    }
    return { deleted: stale.length };
  },
});
