import { v } from 'convex/values';
import { internalAction, internalQuery } from './_generated/server';
import { internal } from './_generated/api';
import { welcomeEmail } from '../packages/email/src/templates';
import { sendEmail } from '../packages/email/src/resend';

/** Resolve the user's preferred locale from userSettings, falling back to 'en'. */
export const getUserLocale = internalQuery({
  args: { userId: v.id('users') },
  handler: async (ctx, { userId }) => {
    const settings = await ctx.db
      .query('userSettings')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .first();
    return settings?.locale ?? 'en';
  },
});

/** Resolve the user's email address from the auth users table. */
export const getUserEmailInternal = internalQuery({
  args: { userId: v.id('users') },
  handler: async (ctx, { userId }) => {
    const user = await ctx.db.get(userId);
    return user?.email as string | undefined;
  },
});

/**
 * Send a transactional email to a user.
 * Resolves the user's email and locale automatically.
 */
export const sendTransactionalEmail = internalAction({
  args: {
    userId: v.id('users'),
    type: v.union(
      v.literal('welcome'),
    ),
    data: v.optional(v.object({
      name: v.optional(v.string()),
    })),
    /**
     * Which email this is, for a caller that tries it again (a sweep's row
     * id, a webhook event's id): `sendEmail`'s `idempotencyKey`. Resend then
     * sends it once, however many tries reach it within 24 hours. The welcome
     * email is scheduled once and needs none.
     */
    idempotencyKey: v.optional(v.string()),
  },
  handler: async (ctx, { userId, type, data, idempotencyKey }) => {
    const email = await ctx.runQuery(internal.email.getUserEmailInternal, { userId });
    if (!email) {
      console.warn(`[Email] No email found for user ${userId}, skipping ${type} email`);
      return;
    }

    const locale = await ctx.runQuery(internal.email.getUserLocale, { userId });

    const getTemplate = (): { subject: string; html: string } => {
      switch (type) {
        case 'welcome':
          return welcomeEmail(data?.name ?? '', locale);
      }
    };
    const template = getTemplate();

    const apiKey = process.env.AUTH_RESEND_KEY;
    const from = process.env.AUTH_EMAIL_FROM ?? 'noreply@example.com';
    if (!apiKey) {
      console.error('[Email] AUTH_RESEND_KEY not set, cannot send email');
      return;
    }

    await sendEmail({
      to: email,
      subject: template.subject,
      html: template.html,
      apiKey,
      from,
      idempotencyKey,
    });
    console.log(`[Email] Sent ${type} email to user ${userId}`);
  },
});
