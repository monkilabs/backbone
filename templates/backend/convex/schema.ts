import { defineSchema, defineTable } from 'convex/server';
import { authTables } from '@convex-dev/auth/server';
import { v } from 'convex/values';

/**
 * The roles a user can have (access.ts). To add one, such as a moderator,
 * add it to both, then gate with `requireRole(ctx, 'moderator', 'admin')`.
 */
export const ROLES = ['user', 'admin'] as const;
export const role = v.union(v.literal('user'), v.literal('admin'));

export default defineSchema({
  ...authTables,

  /**
   * The auth library's users, as it defines them, plus each user's role
   * (access.ts). Absent means `user`: sign-up writes no role.
   */
  users: defineTable({
    name: v.optional(v.string()),
    image: v.optional(v.string()),
    email: v.optional(v.string()),
    emailVerificationTime: v.optional(v.number()),
    phone: v.optional(v.string()),
    phoneVerificationTime: v.optional(v.number()),
    isAnonymous: v.optional(v.boolean()),
    role: v.optional(role),
  })
    .index('email', ['email'])
    .index('phone', ['phone'])
    // roles.ts counts the admins, so the last one is never demoted.
    .index('by_role', ['role']),

  /** Stores the user's preferred locale temporarily during auth flows. */
  emailLocales: defineTable({
    email: v.string(),
    locale: v.string(),
    createdAt: v.number(),
  })
    .index('by_email', ['email'])
    // crons.ts sweeps rows abandoned sign-ins leave behind.
    .index('by_createdAt', ['createdAt']),

  /** Per-user application settings and preferences. */
  userSettings: defineTable({
    userId: v.id('users'),
    locale: v.string(),
    welcomeEmailSent: v.optional(v.boolean()),
    createdAt: v.number(),
    /**
     * The pending password-change code's SHA-256, as lower-case hex. Never
     * the code itself: only the email carries that, so reading this row
     * doesn't give what proves access to the inbox.
     */
    passwordChangeCode: v.optional(v.string()),
    passwordChangeCodeExpiresAt: v.optional(v.number()),
  }).index('by_user', ['userId']),

  /** Subscription plans — tracks Stripe billing state per user. */
  plans: defineTable({
    userId: v.id('users'),
    plan: v.union(v.literal('free'), v.literal('pro')),
    interval: v.optional(v.union(v.literal('monthly'), v.literal('yearly'))),
    status: v.union(v.literal('active'), v.literal('expired')),
    trialEndsAt: v.optional(v.number()),
    periodEndsAt: v.optional(v.number()),
    cancelledAt: v.optional(v.number()),
    createdAt: v.number(),
    stripeCustomerId: v.optional(v.string()),
    stripeSubscriptionId: v.optional(v.string()),
    /**
     * When the webhook last read this row's subscription from Stripe. A write
     * carrying an older read is skipped, so deliveries that read in one order
     * and write in the other can't undo a newer state.
     */
    stripeSyncedAt: v.optional(v.number()),
  })
    .index('by_user', ['userId'])
    // The Stripe webhook finds a plan by the ids Stripe sends.
    .index('by_stripe_subscription', ['stripeSubscriptionId'])
    .index('by_stripe_customer', ['stripeCustomerId']),

  /**
   * Stripe webhook events already handled, so a redelivered event changes
   * nothing. `inFlight` is set while a delivery holds the claim.
   */
  stripeEvents: defineTable({
    eventId: v.string(),
    /**
     * When the event was claimed, then when it finished. While in flight it
     * is the claim's token: only the delivery holding that claim may finish
     * or release it.
     */
    processedAt: v.number(),
    inFlight: v.optional(v.boolean()),
  })
    .index('by_event_id', ['eventId'])
    .index('by_processed_at', ['processedAt']),

  /**
   * Rate-limit counters (rateLimitUtils.ts): how many code emails an address
   * has been sent, how many password-change codes a user has guessed. A row is
   * reused per window; crons.ts deletes rows a day past their window.
   */
  rateLimitAttempts: defineTable({
    identifier: v.string(),
    windowStart: v.number(),
    count: v.number(),
  })
    .index('by_identifier', ['identifier'])
    .index('by_window_start', ['windowStart']),
});
