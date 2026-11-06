import { ConvexError, v } from 'convex/values';
import { action, httpAction, internalMutation, internalQuery, type ActionCtx, type QueryCtx } from './_generated/server';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { getAuthUserId } from '@convex-dev/auth/server';
import Stripe from 'stripe';
import { isEffectivePro } from './plans';

type BillingInterval = 'monthly' | 'yearly';

/**
 * The base URL Stripe redirects back to: the deployment's SITE_URL (set by
 * `npx @convex-dev/auth`), without a trailing slash. A path in it is kept, for
 * a site served under one. Unset or not an http(s) URL, it refuses: a
 * fallback would send paying customers to an address that is not the site's,
 * such as localhost in production.
 */
function siteUrl(): string {
  const raw = process.env.SITE_URL?.trim();
  if (raw) {
    let protocol: string | null = null;
    try {
      protocol = new URL(raw).protocol;
    } catch {
      // Not a URL: refused below, the same as unset.
    }
    if (protocol === 'https:' || protocol === 'http:') return raw.replace(/\/+$/, '');
  }
  throw new ConvexError('SITE_URL not configured');
}

/** The billing interval of a Price, from its recurring interval; null for anything but a month or a year. */
function intervalOf(price: Stripe.Price | null | undefined): BillingInterval | null {
  const recurring = price?.recurring?.interval;
  if (recurring === 'month') return 'monthly';
  if (recurring === 'year') return 'yearly';
  return null;
}

export const createCheckoutSession = action({
  args: {
    interval: v.union(v.literal('monthly'), v.literal('yearly')),
  },
  handler: async (ctx, { interval }): Promise<string> => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) throw new ConvexError('Not authenticated');

    const [user, plan] = await Promise.all([
      ctx.runQuery(internal.stripe.getUserEmail, { userId }),
      ctx.runQuery(internal.stripe.getUserPlan, { userId }),
    ]);

    // One subscription per account: a second checkout would bill twice. A paid
    // plan with no Stripe subscription behind it (one granted by hand) may
    // still buy one, and so may a subscriber whose plan has ended.
    if (plan?.stripeSubscriptionId && isEffectivePro(plan)) {
      throw new ConvexError('You already have a subscription. Manage it in the billing portal.');
    }

    const stripeSecretKey = process.env.STRIPE_SECRET_KEY;
    if (!stripeSecretKey) throw new ConvexError('Stripe not configured');

    const stripe = new Stripe(stripeSecretKey);

    const site = siteUrl();

    const isYearly = interval === 'yearly';
    const priceId = isYearly
      ? process.env.STRIPE_PRO_YEARLY_PRICE_ID
      : process.env.STRIPE_PRO_MONTHLY_PRICE_ID;
    if (!priceId) throw new ConvexError('Stripe price ID not configured');

    const session = await stripe.checkout.sessions.create({
      mode: 'subscription',
      ...(user?.email ? { customer_email: user.email } : {}),
      line_items: [{ price: priceId, quantity: 1 }],
      success_url: `${site}/dashboard?success=true`,
      cancel_url: `${site}/dashboard`,
      metadata: {
        convexUserId: userId,
        interval,
      },
      allow_promotion_codes: true,
    });

    if (!session.url) throw new ConvexError('Failed to create checkout session');
    return session.url;
  },
});

export const createPortalSession = action({
  args: {},
  handler: async (ctx): Promise<string> => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) throw new ConvexError('Not authenticated');

    const stripeSecretKey = process.env.STRIPE_SECRET_KEY;
    if (!stripeSecretKey) throw new ConvexError('Stripe not configured');

    const plan = await ctx.runQuery(internal.stripe.getUserPlan, { userId });
    if (!plan?.stripeCustomerId) throw new ConvexError('No Stripe customer found');

    const stripe = new Stripe(stripeSecretKey);
    const site = siteUrl();

    const session = await stripe.billingPortal.sessions.create({
      customer: plan.stripeCustomerId,
      return_url: `${site}/settings`,
    });

    return session.url;
  },
});

/**
 * Statuses under which Stripe is still collecting: the plan stays. `past_due`
 * is a renewal Stripe is retrying, and it keeps the plan until Stripe gives
 * up, so the Stripe account's failed-payment setting must cancel the
 * subscription or mark it unpaid after the last retry. Left past due, it
 * keeps the plan for good.
 */
const PAID_SUBSCRIPTION_STATUSES = new Set<string>(['active', 'trialing', 'past_due']);
/** Statuses that mean nobody is paying any more: the plan ends. */
const ENDED_SUBSCRIPTION_STATUSES = new Set<string>(['canceled', 'unpaid', 'incomplete_expired', 'paused']);
/** Ended for good: Stripe never brings these back. `unpaid` and `paused` can still be paid or resumed. */
const FINAL_SUBSCRIPTION_STATUSES = new Set<string>(['canceled', 'incomplete_expired']);

/**
 * The subscription as Stripe has it now, and when it was read. The time is
 * taken before the request: any change after it sends an event of its own,
 * whose read starts later, so the plan mutations can refuse a read older than
 * the one a row already holds (`stripeSyncedAt` in plans.ts).
 */
async function readSubscription(stripe: Stripe, subscriptionId: string) {
  const readAt = Date.now();
  const subscription = await stripe.subscriptions.retrieve(subscriptionId);
  return { subscription, readAt };
}

/**
 * Brings the plan of `subscription` to its state as read at `readAt`: ended,
 * paid, or (any other status) left as it is.
 */
async function applySubscription(ctx: ActionCtx, subscription: Stripe.Subscription, readAt: number): Promise<void> {
  if (ENDED_SUBSCRIPTION_STATUSES.has(subscription.status)) {
    // Null when the plan had already ended, or this read was older than the row's.
    const endedUserId = await ctx.runMutation(internal.plans.endSubscriptionPlan, {
      stripeSubscriptionId: subscription.id,
      stripeSyncedAt: readAt,
    });
    // TODO: send the subscription ended email to endedUserId here (inside the
    // event's claim: catch a failed send, see handleStripeWebhook)
    console.log('[Stripe] Plan ended by subscription status', subscription.id, {
      status: subscription.status,
      userId: endedUserId,
    });
    return;
  }
  if (!PAID_SUBSCRIPTION_STATUSES.has(subscription.status)) {
    // `incomplete`: the first payment is still pending, and nothing is granted
    // until it goes through. A status newer than these lists is logged, not
    // guessed at.
    console.warn('[Stripe] Subscription status left as is', subscription.id, { status: subscription.status });
    return;
  }

  const item = subscription.items.data[0];
  const interval = intervalOf(item.price);
  const synced = await ctx.runMutation(internal.plans.syncSubscriptionPlan, {
    stripeSubscriptionId: subscription.id,
    ...(interval ? { interval } : {}),
    periodEndsAt: item.current_period_end * 1000,
    // Set when the customer cancelled in the billing portal: the grace
    // period runs to the end of the paid period. Clear: reactivated.
    cancelAtPeriodEnd: subscription.cancel_at_period_end,
    stripeSyncedAt: readAt,
  });
  console.log('[Stripe] Subscription synced', subscription.id, {
    status: subscription.status,
    cancelAtPeriodEnd: subscription.cancel_at_period_end,
    applied: synced,
  });
}

/**
 * A checkout put a new subscription on a row that had another one. Both may
 * bill the customer, and the row follows only the one just handled, so say so.
 */
async function reportReplacedSubscription(
  stripe: Stripe,
  previous: Doc<'plans'>,
  replaced: string,
  details: { userId: Id<'users'>; subscriptionId: string; eventId: string },
): Promise<void> {
  const context = { ...details, replaced };
  if (isEffectivePro(previous)) {
    console.error('[Stripe] Second live subscription for one account: the plan now follows the one this checkout completed. Cancel and refund the other in Stripe.', context);
    // TODO: alert the team here
    return;
  }
  // The plan had ended on a status, but an unpaid or paused subscription can
  // still be paid or resumed, and would then bill with no plan to show for it.
  try {
    const old = await stripe.subscriptions.retrieve(replaced);
    if (!FINAL_SUBSCRIPTION_STATUSES.has(old.status)) {
      console.error('[Stripe] A checkout replaced a subscription Stripe can still bill. Cancel it in Stripe.', { ...context, replacedStatus: old.status });
      // TODO: alert the team here
    }
  } catch (error) {
    // Only a report: failing the event for it would run the grant again.
    console.error('[Stripe] Could not read the subscription a checkout replaced. Check it in Stripe.', { ...context, error: String(error) });
  }
}

export const handleStripeWebhook = httpAction(async (ctx, request) => {
  const stripeSecretKey = process.env.STRIPE_SECRET_KEY;
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!stripeSecretKey || !webhookSecret) {
    return new Response('Stripe not configured', { status: 500 });
  }

  const stripe = new Stripe(stripeSecretKey);
  const signature = request.headers.get('stripe-signature');
  if (!signature) {
    return new Response('Missing signature', { status: 400 });
  }

  const body = await request.text();

  let event: Stripe.Event;
  try {
    event = await stripe.webhooks.constructEventAsync(body, signature, webhookSecret);
  } catch (err) {
    console.error('[Stripe] Webhook signature verification failed:', String(err));
    return new Response('Invalid signature', { status: 400 });
  }

  // Stripe may deliver an event more than once. Claim it in one transaction,
  // so two deliveries can't both get past a check before either has finished.
  const claim = await ctx.runMutation(internal.stripe.claimEvent, { eventId: event.id });
  if (claim.status === 'done') {
    console.log('[Stripe] Skipping duplicate event', event.id);
    return new Response('OK', { status: 200 });
  }
  if (claim.status === 'busy') {
    // Another delivery is handling it; a non-2xx makes Stripe try again later.
    return new Response('Event in progress', { status: 409 });
  }
  const { token } = claim;

  // Everything in this block runs under the claim: anything that throws
  // releases it, and Stripe's retry runs the whole handler again, grant
  // included. A step that may fail without undoing the event (an email, an
  // alert) must catch and log its own failure.
  try {
    switch (event.type) {
      case 'checkout.session.completed': {
        const session = event.data.object as Stripe.Checkout.Session;
        const convexUserId = session.metadata?.convexUserId;
        if (!convexUserId || !session.customer || !session.subscription) {
          console.error('[Stripe] Missing data in checkout.session.completed', {
            hasUserId: !!convexUserId,
            hasCustomer: !!session.customer,
            hasSubscription: !!session.subscription,
          });
          break;
        }
        // Convex Id stored as string in Stripe metadata by createCheckoutSession.
        const userId = convexUserId as Id<'users'>;
        const subscriptionId =
          typeof session.subscription === 'string'
            ? session.subscription
            : session.subscription.id;
        const stripeCustomerId = typeof session.customer === 'string' ? session.customer : session.customer.id;

        // Read the subscription back: its billing period end, and its state now.
        const { subscription, readAt } = await readSubscription(stripe, subscriptionId);
        // Stripe retries a failed delivery for up to three days and does not
        // keep events in order, so the subscription may have ended before this
        // completion arrives, its own `subscription.deleted` already handled.
        // Granting now would give a whole period that nobody pays for.
        if (FINAL_SUBSCRIPTION_STATUSES.has(subscription.status)) {
          // An earlier attempt of this event may have granted the plan and
          // then failed, with the deletion handled before that grant: end it,
          // as no later event for this subscription will. Without a row
          // holding the subscription, this changes nothing.
          await applySubscription(ctx, subscription, readAt);
          // The customer paid at checkout and gets no plan; nobody else would notice.
          console.error('[Stripe] Checkout completed for a subscription that has already ended. No plan granted, and any an earlier attempt of this event granted is ended: check in Stripe whether the payment needs a refund.', {
            userId,
            subscriptionId,
            status: subscription.status,
            eventId: event.id,
          });
          // TODO: alert the team here
          break;
        }

        const previous = await ctx.runQuery(internal.stripe.getUserPlan, { userId });
        // Whether the row now carries this subscription.
        let written: boolean;
        if (PAID_SUBSCRIPTION_STATUSES.has(subscription.status)) {
          const item = subscription.items.data[0];
          const periodEndsAt = item.current_period_end * 1000; // Convert to ms
          const metadataInterval = session.metadata?.interval;
          const interval =
            metadataInterval === 'monthly' || metadataInterval === 'yearly'
              ? metadataInterval
              : intervalOf(item.price);
          // False when the row holds a newer read of this subscription.
          written = await ctx.runMutation(internal.plans.upgradePlan, {
            userId,
            plan: 'pro',
            stripeCustomerId,
            stripeSubscriptionId: subscriptionId,
            ...(interval ? { interval } : {}),
            periodEndsAt,
            // A cancellation made before this completion was handled.
            ...(subscription.cancel_at_period_end ? { cancelledAt: Date.now() } : {}),
            stripeSyncedAt: readAt,
          });
          // TODO: send plan upgrade confirmation email here (inside the
          // event's claim: catch a failed send, see above)
          console.log('[Stripe] Plan upgraded for user', userId, { interval, periodEndsAt, applied: written });
        } else {
          // `incomplete` (a payment still pending, such as a bank debit),
          // `unpaid` or `paused`: no plan before Stripe collects, but the row
          // learns the subscription, so the update that activates it grants it.
          const outcome = await ctx.runMutation(internal.plans.recordUnpaidSubscription, {
            userId,
            stripeCustomerId,
            stripeSubscriptionId: subscriptionId,
            stripeSyncedAt: readAt,
          });
          written = outcome === 'recorded';
          if (outcome === 'kept_paid_plan') {
            console.error('[Stripe] Checkout completed for an unpaid subscription on an account that already has a paid plan. Its plan is unchanged, and this subscription is not on it: check it in Stripe.', {
              userId,
              subscriptionId,
              status: subscription.status,
              eventId: event.id,
            });
            // TODO: alert the team here
          } else {
            console.warn('[Stripe] Checkout completed for a subscription Stripe is not collecting for: no plan until it is paid', {
              userId,
              subscriptionId,
              status: subscription.status,
              outcome,
            });
          }
        }

        // Two checkouts opened side by side both pass createCheckoutSession's
        // one-subscription guard, and a lapsed subscription doesn't stop a new
        // one either. The row follows whichever completion is handled last.
        if (written && previous?.stripeSubscriptionId && previous.stripeSubscriptionId !== subscriptionId) {
          await reportReplacedSubscription(stripe, previous, previous.stripeSubscriptionId, {
            userId,
            subscriptionId,
            eventId: event.id,
          });
        }

        // An event for this subscription handled while this one ran found no
        // row to change (a deletion, a status change), and none may follow.
        // Read the subscription again now that the row has it, and apply that.
        const latest = await readSubscription(stripe, subscriptionId);
        await applySubscription(ctx, latest.subscription, latest.readAt);
        break;
      }

      case 'customer.subscription.deleted': {
        const subscription = event.data.object as Stripe.Subscription;
        // Null when an earlier status update had already ended the plan.
        const endedUserId = await ctx.runMutation(internal.plans.downgradeExpiredPlan, {
          stripeSubscriptionId: subscription.id,
        });
        // TODO: send the subscription ended email to endedUserId here (inside
        // the event's claim: catch a failed send, see above)
        console.log('[Stripe] Plan downgraded for subscription', subscription.id, { userId: endedUserId });
        break;
      }

      case 'customer.subscription.updated': {
        // Stripe does not deliver events in the order it made them, and retries
        // a failed delivery for days: an update can arrive after a newer one,
        // or after the deletion. The event only names the subscription that
        // changed; acting on Stripe's state now means a late update can't undo
        // a newer cancellation or bring back a plan that has since ended.
        const { subscription, readAt } = await readSubscription(stripe, (event.data.object as Stripe.Subscription).id);
        await applySubscription(ctx, subscription, readAt);
        break;
      }

      case 'invoice.payment_failed': {
        const invoice = event.data.object as Stripe.Invoice;
        const customerId =
          typeof invoice.customer === 'string' ? invoice.customer : invoice.customer?.id;
        console.warn('[Stripe] Payment failed for customer', customerId);
        // TODO: send payment failed notification email here (getUserByStripeCustomer
        // finds the user; inside the event's claim: catch a failed send, see above)
        break;
      }

      default:
        break;
    }
  } catch (error) {
    // Let Stripe's retry handle the event again from the start. The handler's
    // error is the one to report: a release that fails too is logged, and the
    // claim then lapses after CLAIM_STALE_MS.
    try {
      await ctx.runMutation(internal.stripe.releaseEvent, { eventId: event.id, token });
    } catch (releaseError) {
      console.error('[Stripe] Could not release the claim on', event.id, String(releaseError));
    }
    throw error;
  }

  const finished = await ctx.runMutation(internal.stripe.finishEvent, { eventId: event.id, token });
  if (!finished) {
    // This delivery ran past CLAIM_STALE_MS and another took the event over;
    // that one finishes it.
    console.warn('[Stripe] Event finished after its claim was taken over', event.id);
  }
  return new Response('OK', { status: 200 });
});

// A delivery that has held its claim this long died; the next one takes over.
const CLAIM_STALE_MS = 10 * 60 * 1000;
/** Stripe stops redelivering an event after three days; a month of ids is plenty. */
const PROCESSED_EVENT_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
/** Expired ids each finished event clears: more than one, so the table shrinks while events keep coming. */
const PRUNE_BATCH = 10;

function eventRow(ctx: Pick<QueryCtx, 'db'>, eventId: string) {
  return ctx.db
    .query('stripeEvents')
    .withIndex('by_event_id', (q) => q.eq('eventId', eventId))
    .first();
}

/** Whether the claim on `row` is the one `token` stands for. */
const holdsClaim = (row: Doc<'stripeEvents'> | null, token: number): row is Doc<'stripeEvents'> =>
  row !== null && row.inFlight === true && row.processedAt === token;

/**
 * `claimed`: handle it, then finish or release it with `token`. `done`:
 * already handled. `busy`: another delivery is handling it.
 */
export const claimEvent = internalMutation({
  args: { eventId: v.string() },
  returns: v.union(
    v.object({ status: v.literal('claimed'), token: v.number() }),
    v.object({ status: v.literal('done') }),
    v.object({ status: v.literal('busy') }),
  ),
  handler: async (ctx, { eventId }) => {
    const row = await eventRow(ctx, eventId);
    const now = Date.now();
    if (!row) {
      await ctx.db.insert('stripeEvents', { eventId, processedAt: now, inFlight: true });
      return { status: 'claimed' as const, token: now };
    }
    if (!row.inFlight) return { status: 'done' as const };
    if (now - row.processedAt < CLAIM_STALE_MS) return { status: 'busy' as const };
    // A takeover comes at least CLAIM_STALE_MS after the claim it replaces, so
    // its token differs from the one the dead delivery holds.
    await ctx.db.patch(row._id, { processedAt: now });
    return { status: 'claimed' as const, token: now };
  },
});

/**
 * The handler finished: the event is done, if this delivery still holds the
 * claim (false when another took it over). Each finished event also forgets a
 * few ids past the retention, which keeps the table at about a month of
 * events with no scheduled job.
 */
export const finishEvent = internalMutation({
  args: { eventId: v.string(), token: v.number() },
  returns: v.boolean(),
  handler: async (ctx, { eventId, token }) => {
    const now = Date.now();
    const row = await eventRow(ctx, eventId);
    const holds = holdsClaim(row, token);
    if (holds) await ctx.db.patch(row._id, { inFlight: undefined, processedAt: now });
    const expired = await ctx.db
      .query('stripeEvents')
      .withIndex('by_processed_at', (q) => q.lt('processedAt', now - PROCESSED_EVENT_RETENTION_MS))
      .take(PRUNE_BATCH);
    for (const old of expired) await ctx.db.delete(old._id);
    return holds;
  },
});

/**
 * The handler failed: drop the claim, so Stripe's retry handles the event
 * from the start. A claim another delivery has taken over is theirs, and stays.
 */
export const releaseEvent = internalMutation({
  args: { eventId: v.string(), token: v.number() },
  handler: async (ctx, { eventId, token }) => {
    const row = await eventRow(ctx, eventId);
    if (holdsClaim(row, token)) await ctx.db.delete(row._id);
  },
});

export const getUserByStripeCustomer = internalQuery({
  args: { stripeCustomerId: v.string() },
  handler: async (ctx, { stripeCustomerId }) => {
    const plan = await ctx.db
      .query('plans')
      .withIndex('by_stripe_customer', (q) => q.eq('stripeCustomerId', stripeCustomerId))
      .first();
    return plan?.userId ?? null;
  },
});

export const getUserEmail = internalQuery({
  args: { userId: v.id('users') },
  handler: async (ctx, { userId }) => {
    const user = await ctx.db.get(userId);
    return user ? { email: user.email as string | undefined } : null;
  },
});

export const getUserPlan = internalQuery({
  args: { userId: v.id('users') },
  handler: async (ctx, { userId }) => {
    return await ctx.db
      .query('plans')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .first();
  },
});
