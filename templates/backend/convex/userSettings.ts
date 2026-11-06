import { ConvexError, v } from 'convex/values';
import { query, mutation, internalMutation, internalQuery } from './_generated/server';
import { internal } from './_generated/api';
import { getAuthUserId } from '@convex-dev/auth/server';

/**
 * Get the current user's settings. Returns null if not initialized.
 *
 * Named fields only: the row also holds the password-change code's hash, and
 * returning the whole row once handed the code itself to anyone holding the
 * session, which defeated the email the code is meant to prove access to.
 * `returns` makes Convex refuse a result that grows a field by accident.
 */
export const getSettings = query({
  args: {},
  returns: v.union(
    v.null(),
    v.object({
      locale: v.string(),
      welcomeEmailSent: v.optional(v.boolean()),
      createdAt: v.number(),
    }),
  ),
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) return null;
    const settings = await ctx.db
      .query('userSettings')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .first();
    if (!settings) return null;
    const { locale, welcomeEmailSent, createdAt } = settings;
    return { locale, welcomeEmailSent, createdAt };
  },
});

/**
 * Initialize user settings on first authenticated visit.
 * Idempotent — only creates settings and sends welcome email once.
 */
export const init = mutation({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) throw new ConvexError('Not authenticated');

    const existing = await ctx.db
      .query('userSettings')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .first();

    if (existing) return existing._id;

    const user = await ctx.db.get(userId);
    const userName = user?.name;

    const settingsId = await ctx.db.insert('userSettings', {
      userId,
      locale: 'en',
      welcomeEmailSent: true,
      createdAt: Date.now(),
    });

    await ctx.scheduler.runAfter(0, internal.email.sendTransactionalEmail, {
      userId,
      type: 'welcome',
      data: { name: userName ?? '' },
    });

    return settingsId;
  },
});

/** Get the current user's email address. */
export const getUserEmail = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) return null;
    const user = await ctx.db.get(userId);
    return user?.email ?? null;
  },
});

/**
 * Store the SHA-256 of a password-change code on the user's settings. Only the
 * email carries the code itself, so reading the row never yields it.
 */
export const storePasswordChangeCode = internalMutation({
  args: { userId: v.id('users'), codeHash: v.string(), expiresAt: v.number() },
  handler: async (ctx, { userId, codeHash, expiresAt }) => {
    const settings = await ctx.db
      .query('userSettings')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .first();
    if (!settings) throw new ConvexError('Settings not initialized');
    await ctx.db.patch(settings._id, { passwordChangeCode: codeHash, passwordChangeCodeExpiresAt: expiresAt });
  },
});

/** Read the stored password-change code's hash for a user. */
export const getPasswordChangeCode = internalQuery({
  args: { userId: v.id('users') },
  handler: async (ctx, { userId }) => {
    const settings = await ctx.db
      .query('userSettings')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .first();
    return {
      codeHash: settings?.passwordChangeCode ?? null,
      expiresAt: settings?.passwordChangeCodeExpiresAt ?? 0,
    };
  },
});

/** Clear the password change code after use. */
export const clearPasswordChangeCode = internalMutation({
  args: { userId: v.id('users') },
  handler: async (ctx, { userId }) => {
    const settings = await ctx.db
      .query('userSettings')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .first();
    if (settings) {
      await ctx.db.patch(settings._id, { passwordChangeCode: undefined, passwordChangeCodeExpiresAt: undefined });
    }
  },
});
