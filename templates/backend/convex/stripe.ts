import { ConvexError, v } from 'convex/values';
import { action, httpAction, internalQuery } from './_generated/server';
import { internal } from './_generated/api';
import { getAuthUserId } from '@convex-dev/auth/server';
import Stripe from 'stripe';

export const createCheckoutSession = action({
  args: {
    interval: v.union(v.literal('monthly'), v.literal('yearly')),
  },
  handler: async (ctx, { interval }): Promise<string> => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) throw new ConvexError('Not authenticated');

    const user = await ctx.runQuery(internal.stripe.getUserEmail, { userId });

    const stripeSecretKey = process.env.STRIPE_SECRET_KEY;
    if (!stripeSecretKey) throw new ConvexError('Stripe not configured');

    const stripe = new Stripe(stripeSecretKey);

    const siteUrl = process.env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:3000';

    const isYearly = interval === 'yearly';
    const priceId = isYearly
      ? process.env.STRIPE_PRO_YEARLY_PRICE_ID
      : process.env.STRIPE_PRO_MONTHLY_PRICE_ID;
    if (!priceId) throw new ConvexError('Stripe price ID not configured');

    const session = await stripe.checkout.sessions.create({
      mode: 'subscription',
      ...(user?.email ? { customer_email: user.email } : {}),
      line_items: [{ price: priceId, quantity: 1 }],
      success_url: `${siteUrl}/dashboard?success=true`,
      cancel_url: `${siteUrl}/dashboard`,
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
    const siteUrl = process.env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:3000';

    const session = await stripe.billingPortal.sessions.create({
      customer: plan.stripeCustomerId,
      return_url: `${siteUrl}/settings`,
    });

    return session.url;
  },
});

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
      const interval = (session.metadata?.interval ?? 'yearly') as 'monthly' | 'yearly';
      const subscriptionId =
        typeof session.subscription === 'string'
          ? session.subscription
          : session.subscription.id;

      // Fetch subscription to get the actual billing period end
      const subscription = await stripe.subscriptions.retrieve(subscriptionId);
      const periodEndsAt = subscription.items.data[0].current_period_end * 1000; // Convert to ms

      await ctx.runMutation(internal.plans.upgradePlan, {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        userId: convexUserId as any, // Convex Id stored as string in Stripe metadata
        plan: 'pro',
        stripeCustomerId:
          typeof session.customer === 'string' ? session.customer : session.customer.id,
        stripeSubscriptionId: subscriptionId,
        interval,
        periodEndsAt,
      });
      // TODO: send plan upgrade confirmation email here
      console.log('[Stripe] Plan upgraded for user', convexUserId, { interval, periodEndsAt });
      break;
    }

    case 'customer.subscription.deleted': {
      const subscription = event.data.object as Stripe.Subscription;
      await ctx.runMutation(internal.plans.downgradeExpiredPlan, {
        stripeSubscriptionId: subscription.id,
      });
      // TODO: send subscription ended email here
      console.log('[Stripe] Plan downgraded for subscription', subscription.id);
      break;
    }

    case 'customer.subscription.updated': {
      const subscription = event.data.object as Stripe.Subscription;
      if (subscription.cancel_at_period_end) {
        // User cancelled via Billing Portal — enter grace period
        await ctx.runMutation(internal.plans.markSubscriptionCancelled, {
          stripeSubscriptionId: subscription.id,
          cancelledAt: Date.now(),
          periodEndsAt: subscription.items.data[0].current_period_end * 1000,
        });
        console.log('[Stripe] Subscription entering grace period', subscription.id);
      } else {
        // Subscription reactivated — clear cancellation
        await ctx.runMutation(internal.plans.markSubscriptionCancelled, {
          stripeSubscriptionId: subscription.id,
          cancelledAt: undefined,
        });
        console.log('[Stripe] Subscription reactivated', subscription.id);
      }
      break;
    }

    case 'invoice.payment_failed': {
      const invoice = event.data.object as Stripe.Invoice;
      const customerId =
        typeof invoice.customer === 'string' ? invoice.customer : invoice.customer?.id;
      console.warn('[Stripe] Payment failed for customer', customerId);
      // TODO: send payment failed notification email here
      break;
    }

    default:
      break;
  }

  return new Response('OK', { status: 200 });
});

export const getUserBySubscription = internalQuery({
  args: { stripeSubscriptionId: v.string() },
  handler: async (ctx, { stripeSubscriptionId }) => {
    const plan = await ctx.db
      .query('plans')
      .filter((q) => q.eq(q.field('stripeSubscriptionId'), stripeSubscriptionId))
      .first();
    return plan?.userId ?? null;
  },
});

export const getUserByStripeCustomer = internalQuery({
  args: { stripeCustomerId: v.string() },
  handler: async (ctx, { stripeCustomerId }) => {
    const plan = await ctx.db
      .query('plans')
      .filter((q) => q.eq(q.field('stripeCustomerId'), stripeCustomerId))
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
