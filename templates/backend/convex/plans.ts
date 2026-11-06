import { v, ConvexError } from 'convex/values';
import { query, mutation, internalMutation, type QueryCtx } from './_generated/server';
import type { Doc } from './_generated/dataModel';
import { getAuthUserId } from '@convex-dev/auth/server';

type PlanState = Pick<Doc<'plans'>, 'plan' | 'status' | 'cancelledAt' | 'periodEndsAt'>;

/**
 * Whether the row grants the paid plan right now. A cancelled plan keeps it
 * until its paid period ends. A renewing one is not checked against
 * `periodEndsAt`: Stripe ends it with `customer.subscription.deleted` (or a
 * status that ends it), and a renewal webhook that arrives late must not lock
 * a paying customer out.
 */
export function isEffectivePro(plan: PlanState, now: number = Date.now()): boolean {
  return (
    plan.plan === 'pro' &&
    plan.status === 'active' &&
    (!plan.cancelledAt || (plan.periodEndsAt != null && plan.periodEndsAt > now))
  );
}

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
    const isPro = isEffectivePro(plan);
    return { ...plan, isEffectivePro: isPro, isEffectivePaid: isPro };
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
    // instead, which ends the subscription at Stripe.
    if (plan.stripeSubscriptionId) throw new ConvexError('Cancel this subscription in the billing portal');

    // Set cancellation date; pro features remain until periodEndsAt
    const periodEndsAt = plan.periodEndsAt ?? Date.now() + 30 * 24 * 60 * 60 * 1000;
    await ctx.db.patch(plan._id, {
      cancelledAt: Date.now(),
      periodEndsAt,
    });
  },
});

/**
 * When the webhook read the subscription from Stripe (`stripeSyncedAt`, taken
 * before the request; see `readSubscription` in stripe.ts). Two deliveries can
 * read the subscription in one order and write in the other, so a write
 * carrying an older read than the row already holds for that subscription is
 * skipped. A read from the same millisecond is applied.
 */
const syncedAt = v.number();

function holdsNewerRead(plan: Doc<'plans'>, stripeSyncedAt: number): boolean {
  return plan.stripeSyncedAt !== undefined && plan.stripeSyncedAt > stripeSyncedAt;
}

/**
 * `checkout.session.completed` for a subscription Stripe is collecting for:
 * the plan is paid. Returns false, writing nothing, when the row already holds
 * a newer read of the same subscription.
 */
export const upgradePlan = internalMutation({
  args: {
    userId: v.id('users'),
    plan: v.literal('pro'),
    /** Absent when neither the checkout nor the Price names one: the stored one stays. */
    interval: v.optional(v.union(v.literal('monthly'), v.literal('yearly'))),
    stripeCustomerId: v.string(),
    stripeSubscriptionId: v.string(),
    periodEndsAt: v.optional(v.number()),
    /**
     * Set when the subscription is already due to cancel at the period end:
     * the customer cancelled before the checkout's webhook was handled, so
     * that cancellation's `subscription.updated` found no plan to mark.
     */
    cancelledAt: v.optional(v.number()),
    stripeSyncedAt: syncedAt,
  },
  returns: v.boolean(),
  handler: async (ctx, { userId, plan, interval, stripeCustomerId, stripeSubscriptionId, periodEndsAt, cancelledAt, stripeSyncedAt }) => {
    const existing = await ctx.db
      .query('plans')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .first();
    if (existing?.stripeSubscriptionId === stripeSubscriptionId && holdsNewerRead(existing, stripeSyncedAt)) return false;

    const now = Date.now();
    const effectivePeriodEnd = periodEndsAt ?? now + 30 * 24 * 60 * 60 * 1000;

    if (existing) {
      await ctx.db.patch(existing._id, {
        plan,
        ...(interval ? { interval } : {}),
        status: 'active',
        periodEndsAt: effectivePeriodEnd,
        cancelledAt,
        stripeCustomerId,
        stripeSubscriptionId,
        stripeSyncedAt,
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
        stripeSyncedAt,
        ...(cancelledAt !== undefined ? { cancelledAt } : {}),
      });
    }
    return true;
  },
});

/**
 * `checkout.session.completed` for a subscription Stripe isn't collecting for
 * yet (`incomplete`: the first payment is still pending) or any more
 * (`unpaid`, `paused`): no paid plan, but the row learns the subscription, so
 * the `customer.subscription.updated` that makes it active grants the plan.
 * A paid plan the account has from elsewhere (another subscription, one
 * granted by hand) is left as it is: `kept_paid_plan`.
 */
export const recordUnpaidSubscription = internalMutation({
  args: {
    userId: v.id('users'),
    stripeCustomerId: v.string(),
    stripeSubscriptionId: v.string(),
    stripeSyncedAt: syncedAt,
  },
  returns: v.union(v.literal('recorded'), v.literal('stale'), v.literal('kept_paid_plan')),
  handler: async (ctx, { userId, stripeCustomerId, stripeSubscriptionId, stripeSyncedAt }) => {
    const existing = await ctx.db
      .query('plans')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .first();
    const sameSubscription = existing?.stripeSubscriptionId === stripeSubscriptionId;
    if (existing && sameSubscription && holdsNewerRead(existing, stripeSyncedAt)) return 'stale';
    if (existing && !sameSubscription && isEffectivePro(existing)) return 'kept_paid_plan';

    const unpaid = { plan: 'free' as const, status: 'expired' as const, stripeCustomerId, stripeSubscriptionId, stripeSyncedAt };
    if (existing) {
      await ctx.db.patch(existing._id, { ...unpaid, cancelledAt: undefined });
    } else {
      await ctx.db.insert('plans', { userId, ...unpaid, createdAt: Date.now() });
    }
    return 'recorded';
  },
});

/**
 * `customer.subscription.deleted`: the subscription is gone, so the row drops
 * to free and forgets it. Returns the user when this ended a live plan, and
 * null when an earlier status update already had, so a "subscription ended"
 * email sent from the webhook goes out once.
 */
export const downgradeExpiredPlan = internalMutation({
  args: { stripeSubscriptionId: v.string() },
  returns: v.union(v.id('users'), v.null()),
  handler: async (ctx, { stripeSubscriptionId }) => {
    const plan = await planBySubscription(ctx, stripeSubscriptionId);
    if (!plan) return null;
    const wasLive = plan.status !== 'expired';
    await ctx.db.patch(plan._id, {
      plan: 'free',
      status: 'expired',
      stripeSubscriptionId: undefined,
    });
    return wasLive ? plan.userId : null;
  },
});

/**
 * A subscription that stopped being paid for (`unpaid`, `canceled`,
 * `incomplete_expired`, `paused`) ends the plan. The subscription id stays on
 * the row, because Stripe can still bring an unpaid or paused subscription
 * back to `active` (a late payment, a resume), and `syncSubscriptionPlan` then
 * restores the plan. Returns the user when this ended a live plan, null
 * otherwise.
 */
export const endSubscriptionPlan = internalMutation({
  args: { stripeSubscriptionId: v.string(), stripeSyncedAt: syncedAt },
  returns: v.union(v.id('users'), v.null()),
  handler: async (ctx, { stripeSubscriptionId, stripeSyncedAt }) => {
    const plan = await planBySubscription(ctx, stripeSubscriptionId);
    if (!plan || holdsNewerRead(plan, stripeSyncedAt)) return null;
    if (plan.status === 'expired') {
      // Already ended, but this read is newer: record it, or an older
      // "active" read arriving next would bring the plan back.
      await ctx.db.patch(plan._id, { stripeSyncedAt });
      return null;
    }
    await ctx.db.patch(plan._id, { plan: 'free', status: 'expired', cancelledAt: undefined, stripeSyncedAt });
    return plan.userId;
  },
});

/**
 * A subscription Stripe is still collecting for (`active`, `trialing`,
 * `past_due`), as Stripe has it now: the plan is paid, for the period and
 * interval Stripe reports, and cancelled exactly when the subscription is set
 * to end at the period end. Also restores a plan `endSubscriptionPlan` ended.
 * Returns false, writing nothing, when the row holds a newer read.
 */
export const syncSubscriptionPlan = internalMutation({
  args: {
    stripeSubscriptionId: v.string(),
    /** Absent for a Price whose interval is neither a month nor a year: the stored one stays. */
    interval: v.optional(v.union(v.literal('monthly'), v.literal('yearly'))),
    periodEndsAt: v.number(),
    cancelAtPeriodEnd: v.boolean(),
    stripeSyncedAt: syncedAt,
  },
  returns: v.boolean(),
  handler: async (ctx, { stripeSubscriptionId, interval, periodEndsAt, cancelAtPeriodEnd, stripeSyncedAt }) => {
    const plan = await planBySubscription(ctx, stripeSubscriptionId);
    if (!plan || holdsNewerRead(plan, stripeSyncedAt)) return false;
    await ctx.db.patch(plan._id, {
      plan: 'pro',
      status: 'active',
      ...(interval ? { interval } : {}),
      periodEndsAt,
      // Keep the date of a cancellation already recorded: every later update
      // of a cancelled subscription would otherwise move it.
      cancelledAt: cancelAtPeriodEnd ? (plan.cancelledAt ?? Date.now()) : undefined,
      stripeSyncedAt,
    });
    return true;
  },
});

/** The plan a Stripe subscription belongs to, by the id Stripe sends. */
export function planBySubscription(ctx: Pick<QueryCtx, 'db'>, stripeSubscriptionId: string) {
  return ctx.db
    .query('plans')
    .withIndex('by_stripe_subscription', (q) => q.eq('stripeSubscriptionId', stripeSubscriptionId))
    .first();
}
