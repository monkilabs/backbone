import { mutation, internalQuery, internalMutation } from './_generated/server';
import { v } from 'convex/values';

// Add your supported locales here, e.g.: ['en', 'es', 'fr']
const SUPPORTED_LOCALES = ['en'] as const;

export const storeLocale = mutation({
  args: { email: v.string(), locale: v.string() },
  handler: async (ctx, { email, locale }) => {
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
