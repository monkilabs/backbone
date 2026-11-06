import { v, ConvexError } from 'convex/values';
import { query, mutation, internalMutation } from './_generated/server';
import { getAuthUserId } from '@convex-dev/auth/server';

export const getUserPlan = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) return null;
    const plan = await ctx.db
      .query('plans')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .first();
    if (plan === null) return null;
    const isEffectivePro =
      plan.plan === 'pro' &&
      plan.status === 'active' &&
      (!plan.cancelledAt || (plan.periodEndsAt != null && plan.periodEndsAt > Date.now()));
    const isEffectivePaid = isEffectivePro;
    return { ...plan, isEffectivePro, isEffectivePaid };
  },
});

export const cancelPlan = mutation({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) throw new ConvexError('Not authenticated');
    const plan = await ctx.db
      .query('plans')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .first();
    if (!plan) throw new ConvexError('No plan found');
    if (plan.plan !== 'pro') throw new ConvexError('Only paid plans can be cancelled');
    if (plan.cancelledAt) throw new ConvexError('Plan is already cancelled');
    // Cancelling here would only mark our row; Stripe would keep charging.
    // Send Stripe subscribers to the billing portal (stripe.createPortalSession)
    // instead, which ends the subscription at Stripe (tinybear MON-588).
    if (plan.stripeSubscriptionId) throw new ConvexError('Cancel this subscription in the billing portal');

    // Set cancellation date; pro features remain until periodEndsAt
    const periodEndsAt = plan.periodEndsAt ?? Date.now() + 30 * 24 * 60 * 60 * 1000;
    await ctx.db.patch(plan._id, {
      cancelledAt: Date.now(),
      periodEndsAt,
    });
  },
});

// Internal only — will be called from Stripe webhook handler.
export const upgradePlan = internalMutation({
  args: {
    userId: v.id('users'),
    plan: v.literal('pro'),
    interval: v.optional(v.union(v.literal('monthly'), v.literal('yearly'))),
    stripeCustomerId: v.string(),
    stripeSubscriptionId: v.string(),
    periodEndsAt: v.optional(v.number()),
  },
  handler: async (ctx, { userId, plan, interval, stripeCustomerId, stripeSubscriptionId, periodEndsAt }) => {
    const existing = await ctx.db
      .query('plans')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .first();

    const now = Date.now();
    const effectivePeriodEnd = periodEndsAt ?? now + 30 * 24 * 60 * 60 * 1000;

    if (existing) {
      await ctx.db.patch(existing._id, {
        plan,
        interval,
        status: 'active',
        periodEndsAt: effectivePeriodEnd,
        cancelledAt: undefined,
        stripeCustomerId,
        stripeSubscriptionId,
      });
    } else {
      await ctx.db.insert('plans', {
        userId,
        plan,
        interval,
        status: 'active',
        periodEndsAt: effectivePeriodEnd,
        createdAt: now,
        stripeCustomerId,
        stripeSubscriptionId,
      });
    }
  },
});

export const downgradeExpiredPlan = internalMutation({
  args: { stripeSubscriptionId: v.string() },
  handler: async (ctx, { stripeSubscriptionId }) => {
    const plan = await ctx.db
      .query('plans')
      .filter((q) => q.eq(q.field('stripeSubscriptionId'), stripeSubscriptionId))
      .first();
    if (!plan) return;
    await ctx.db.patch(plan._id, {
      plan: 'free',
      status: 'expired',
      stripeSubscriptionId: undefined,
    });
  },
});

export const markSubscriptionCancelled = internalMutation({
  args: {
    stripeSubscriptionId: v.string(),
    cancelledAt: v.optional(v.number()),  // undefined = reactivated
    periodEndsAt: v.optional(v.number()), // update period end from Stripe
  },
  handler: async (ctx, { stripeSubscriptionId, cancelledAt, periodEndsAt }) => {
    const plan = await ctx.db
      .query('plans')
      .filter((q) => q.eq(q.field('stripeSubscriptionId'), stripeSubscriptionId))
      .first();
    if (!plan) return;
    await ctx.db.patch(plan._id, {
      cancelledAt,
      ...(periodEndsAt !== undefined ? { periodEndsAt } : {}),
    });
  },
});
