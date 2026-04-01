import { ConvexError, v } from 'convex/values';
import { query, mutation, internalMutation, internalQuery } from './_generated/server';
import { internal } from './_generated/api';
import { getAuthUserId } from '@convex-dev/auth/server';

/** Get the current user's settings. Returns null if not initialized. */
export const getSettings = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) return null;
    return await ctx.db
      .query('userSettings')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .first();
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

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const user = await ctx.db.get(userId);
    const userName = (user as any)?.name as string | undefined;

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
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return (user as any)?.email as string | null ?? null;
  },
});

/** Store a temporary password change OTP on the user's settings. */
export const storePasswordChangeCode = internalMutation({
  args: { userId: v.id('users'), code: v.string(), expiresAt: v.number() },
  handler: async (ctx, { userId, code, expiresAt }) => {
    const settings = await ctx.db
      .query('userSettings')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .first();
    if (settings) {
      await ctx.db.patch(settings._id, { passwordChangeCode: code, passwordChangeCodeExpiresAt: expiresAt });
    }
  },
});

/** Read the stored password change code for a user. */
export const getPasswordChangeCode = internalQuery({
  args: { userId: v.id('users') },
  handler: async (ctx, { userId }) => {
    const settings = await ctx.db
      .query('userSettings')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .first();
    return {
      code: settings?.passwordChangeCode ?? null,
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

/** Update the password hash in the authAccounts table. */
export const updatePasswordHash = internalMutation({
  args: { email: v.string(), newSecret: v.string() },
  handler: async (ctx, { email, newSecret }) => {
    const account = await ctx.db
      .query('authAccounts')
      .withIndex('providerAndAccountId', (q) =>
        q.eq('provider', 'password').eq('providerAccountId', email)
      )
      .first();
    if (!account) throw new ConvexError('Account not found');
    await ctx.db.patch(account._id, { secret: newSecret });
  },
});
