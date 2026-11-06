/**
 * Stripe webhook deliveries out of order, twice, or at the same time.
 *
 * Stripe does not deliver events in the order it created them, retries a
 * delivery that failed for up to three days, and may deliver one event twice
 * or several at once.
 * Each case sends a sequence of signed events to the real handler, on the
 * shared fake backend with the real `plans` mutations, and checks the plan row
 * it leaves. Stripe is an in-memory stand-in holding each subscription as it
 * is NOW; an event carries the subscription as it was when it was created.
 * `stripe.test.ts` covers each event on its own.
 */
import type Stripe from 'stripe';
import * as plans from '../plans';
import * as stripe from '../stripe';
import { fakeConvex, type FakeConvex } from './fakeConvex';

type Fields = Record<string, unknown>;

/** Stripe's account: each subscription as it is now. */
const mockSubscriptions = new Map<string, Fields>();
/**
 * Runs once, inside the next read, after Stripe has answered and before the
 * caller has the answer: whatever it does happens between that read and the
 * write the caller makes from it.
 */
let mockDuringNextRead: (() => Promise<void>) | null = null;

jest.mock('stripe', () => {
  const RealStripe = jest.requireActual<typeof Stripe>('stripe');
  return function FakeStripe(secretKey: string) {
    return {
      webhooks: new RealStripe(secretKey).webhooks,
      subscriptions: {
        retrieve: async (id: string) => {
          const found = mockSubscriptions.get(id);
          if (!found) throw new Error(`No such subscription: '${id}'`);
          const answer = structuredClone(found);
          const during = mockDuringNextRead;
          mockDuringNextRead = null;
          if (during) await during();
          return answer;
        },
      },
    };
  };
});

const NOW = Date.UTC(2026, 0, 15, 12);
const DAY = 24 * 60 * 60 * 1000;
const PERIOD_END = NOW + 30 * DAY;
const WEBHOOK_SECRET = 'whsec_order';
const CUSTOMER = 'cus_order';
const SUB = 'sub_order';
const OK = { status: 200, body: 'OK' };

const signer = new (jest.requireActual<typeof Stripe>('stripe'))('sk_test_signer');
type HttpHandler = (ctx: unknown, request: Request) => Promise<Response>;
const webhook = stripe.handleStripeWebhook as unknown as HttpHandler;

/** A subscription as Stripe returns it: the paid plan, monthly. */
const subscription = (id: string, fields: Fields = {}): Fields => ({
  id,
  object: 'subscription',
  customer: CUSTOMER,
  status: 'active',
  cancel_at_period_end: false,
  items: { data: [{ current_period_end: PERIOD_END / 1000, price: { id: 'price_month', recurring: { interval: 'month' } } }] },
  ...fields,
});

/** Stripe now has the subscription in this state; returns that state, for an event to carry. */
const stripeHas = (id: string, fields: Fields = {}) => {
  mockSubscriptions.set(id, subscription(id, fields));
  return subscription(id, fields);
};

let eventCount = 0;
/** A Stripe event, created `secondsAgo` before now, carrying `object` as it was then. */
const event = (type: string, object: Fields, { id = `evt_${++eventCount}`, secondsAgo = 0 } = {}) => ({
  id,
  object: 'event',
  type,
  created: Math.floor(NOW / 1000) - secondsAgo,
  data: { object },
});

async function deliver(t: FakeConvex, evt: unknown) {
  const payload = JSON.stringify(evt);
  const signature = await signer.webhooks.generateTestHeaderStringAsync({ payload, secret: WEBHOOK_SECRET, timestamp: Math.floor(Date.now() / 1000) });
  const response = await webhook(
    t.actionContext(),
    new Request('https://backend.test/stripe-webhook', { method: 'POST', body: payload, headers: { 'stripe-signature': signature } }),
  );
  return { status: response.status, body: await response.text() };
}

function backend() {
  const t = fakeConvex({ functions: { plans, stripe } });
  const user = t.insert('users', { email: 'user@example.com' });
  /** What Checkout sends once the customer has paid for `subscriptionId`. */
  const checkoutCompleted = (subscriptionId = SUB, options?: Parameters<typeof event>[2]) =>
    event(
      'checkout.session.completed',
      { id: `cs_${subscriptionId}`, object: 'checkout.session', mode: 'subscription', customer: CUSTOMER, subscription: subscriptionId, metadata: { convexUserId: user, interval: 'monthly' } },
      options,
    );
  const planOf = () => {
    const rows = t.rows('plans').filter((row) => row.userId === user);
    expect(rows.length).toBeLessThanOrEqual(1);
    return rows[0] ?? null;
  };
  return { t, checkoutCompleted, planOf };
}

/** The row's own fields, so two backends' rows compare. */
const fieldsOf = (row: Fields | null) => {
  if (row === null) return null;
  const { _id, _creationTime, userId, ...fields } = row;
  return fields;
};

/** Time moves on, as it does between two reads. */
const later = (ms: number) => jest.mocked(Date.now).mockReturnValue(NOW + ms);

beforeEach(() => {
  mockSubscriptions.clear();
  mockDuringNextRead = null;
  jest.spyOn(Date, 'now').mockReturnValue(NOW);
  process.env.STRIPE_SECRET_KEY = 'sk_test_order';
  process.env.STRIPE_WEBHOOK_SECRET = WEBHOOK_SECRET;
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  jest.restoreAllMocks();
  delete process.env.STRIPE_SECRET_KEY;
  delete process.env.STRIPE_WEBHOOK_SECRET;
});

it("the subscription's own events before checkout.session.completed change nothing; the checkout then grants the plan once", async () => {
  const { t, checkoutCompleted, planOf } = backend();
  const active = stripeHas(SUB);

  expect(await deliver(t, event('customer.subscription.created', subscription(SUB, { status: 'incomplete' }), { secondsAgo: 4 }))).toEqual(OK);
  expect(await deliver(t, event('customer.subscription.updated', active, { secondsAgo: 2 }))).toEqual(OK);
  expect(await deliver(t, event('invoice.payment_failed', { id: 'in_retry', object: 'invoice', customer: CUSTOMER }, { secondsAgo: 2 }))).toEqual(OK);
  // No account has this subscription yet: nothing to change.
  expect(planOf()).toBeNull();

  const completed = checkoutCompleted(SUB, { secondsAgo: 5 });
  expect(await deliver(t, completed)).toEqual(OK);
  expect(await deliver(t, completed)).toEqual(OK);

  expect(planOf()).toEqual(expect.objectContaining({ plan: 'pro', status: 'active', stripeSubscriptionId: SUB, periodEndsAt: PERIOD_END }));
});

it('a checkout.session.completed delivered after its subscription was deleted grants nothing', async () => {
  const { t, checkoutCompleted, planOf } = backend();
  const ended = stripeHas(SUB, { status: 'canceled' });

  expect(await deliver(t, event('customer.subscription.deleted', ended))).toEqual(OK);
  // The completion failed its first delivery, and Stripe retried it days later.
  expect(await deliver(t, checkoutCompleted(SUB, { secondsAgo: 3 * 24 * 60 * 60 }))).toEqual(OK);

  expect(planOf()).toBeNull();
});

it('an update made before the cancellation, delivered after it, does not undo it', async () => {
  const { t, checkoutCompleted, planOf } = backend();
  const beforeCancelling = stripeHas(SUB);
  await deliver(t, checkoutCompleted());

  const cancelled = stripeHas(SUB, { cancel_at_period_end: true });
  await deliver(t, event('customer.subscription.updated', cancelled));
  await deliver(t, event('customer.subscription.updated', beforeCancelling, { secondsAgo: 60 }));

  expect(planOf()).toEqual(expect.objectContaining({ plan: 'pro', status: 'active', cancelledAt: NOW, periodEndsAt: PERIOD_END }));
});

it('an update delivered after the deletion changes nothing', async () => {
  const { t, checkoutCompleted, planOf } = backend();
  const live = stripeHas(SUB);
  await deliver(t, checkoutCompleted());

  const ended = stripeHas(SUB, { status: 'canceled' });
  await deliver(t, event('customer.subscription.deleted', ended));
  await deliver(t, event('customer.subscription.updated', live, { secondsAgo: 60 }));

  expect(planOf()).toEqual(expect.objectContaining({ plan: 'free', status: 'expired' }));
  expect(planOf()).not.toHaveProperty('stripeSubscriptionId');
});

it("the two events that end a subscription leave the same plan in either order", async () => {
  const endIn = async (first: 'updated' | 'deleted') => {
    const { t, checkoutCompleted, planOf } = backend();
    stripeHas(SUB);
    await deliver(t, checkoutCompleted());
    const canceled = stripeHas(SUB, { status: 'canceled' });
    const updated = event('customer.subscription.updated', canceled);
    const deleted = event('customer.subscription.deleted', canceled);
    for (const evt of first === 'updated' ? [updated, deleted] : [deleted, updated]) expect(await deliver(t, evt)).toEqual(OK);
    return fieldsOf(planOf());
  };

  const updatedFirst = await endIn('updated');
  expect(updatedFirst).toEqual(expect.objectContaining({ plan: 'free', status: 'expired' }));
  expect(updatedFirst).not.toHaveProperty('stripeSubscriptionId');
  expect(await endIn('deleted')).toEqual(updatedFirst);
});

it('a redelivered checkout does not move the plan back to the first of two subscriptions', async () => {
  const { t, checkoutCompleted, planOf } = backend();
  stripeHas('sub_first');
  stripeHas('sub_second');
  // Two checkouts opened side by side; both were paid.
  const first = checkoutCompleted('sub_first');
  await deliver(t, first);
  await deliver(t, checkoutCompleted('sub_second'));
  expect(planOf()).toEqual(expect.objectContaining({ stripeSubscriptionId: 'sub_second' }));

  // Stripe delivers the first completion again.
  expect(await deliver(t, first)).toEqual(OK);

  expect(planOf()).toEqual(expect.objectContaining({ stripeSubscriptionId: 'sub_second' }));
});

describe('a delivery handled between another delivery\'s read of the subscription and its write', () => {
  it("a deletion handled while the checkout grants the plan ends it: no plan stays on a deleted subscription", async () => {
    const { t, checkoutCompleted, planOf } = backend();
    stripeHas(SUB);
    mockDuringNextRead = async () => {
      later(1000);
      const ended = stripeHas(SUB, { status: 'canceled' });
      // No row has the subscription yet, so the deletion finds nothing to end.
      expect(await deliver(t, event('customer.subscription.deleted', ended))).toEqual(OK);
    };

    expect(await deliver(t, checkoutCompleted())).toEqual(OK);

    expect(planOf()).toEqual(expect.objectContaining({ plan: 'free', status: 'expired' }));
  });

  it('a checkout that failed after granting the plan, retried once its subscription is deleted, ends the plan', async () => {
    const { t, checkoutCompleted, planOf } = backend();
    stripeHas(SUB);
    const completed = checkoutCompleted();
    mockDuringNextRead = async () => {
      later(1000);
      const ended = stripeHas(SUB, { status: 'canceled' });
      // No row has the subscription yet, so the deletion finds nothing to end.
      expect(await deliver(t, event('customer.subscription.deleted', ended))).toEqual(OK);
      // The checkout's second read, after it granted the plan, fails.
      mockDuringNextRead = async () => {
        throw new Error('Stripe is unavailable');
      };
    };

    await expect(deliver(t, completed)).rejects.toThrow('Stripe is unavailable');
    expect(planOf()).toEqual(expect.objectContaining({ plan: 'pro', status: 'active', stripeSubscriptionId: SUB }));

    // Stripe retries the delivery that failed; no other event for this subscription will come.
    later(60 * 60 * 1000);
    expect(await deliver(t, completed)).toEqual(OK);

    expect(planOf()).toEqual(expect.objectContaining({ plan: 'free', status: 'expired', stripeSubscriptionId: SUB }));
  });

  it("a cancellation handled while the checkout grants the plan is kept", async () => {
    const { t, checkoutCompleted, planOf } = backend();
    stripeHas(SUB);
    mockDuringNextRead = async () => {
      later(1000);
      expect(await deliver(t, event('customer.subscription.updated', stripeHas(SUB, { cancel_at_period_end: true })))).toEqual(OK);
    };

    await deliver(t, checkoutCompleted());

    expect(planOf()).toEqual(expect.objectContaining({ plan: 'pro', status: 'active', cancelledAt: NOW + 1000 }));
  });

  it('an older "past_due" read written after a newer "unpaid" one does not bring the plan back', async () => {
    const { t, checkoutCompleted, planOf } = backend();
    stripeHas(SUB);
    await deliver(t, checkoutCompleted());

    stripeHas(SUB, { status: 'past_due' });
    mockDuringNextRead = async () => {
      later(1000);
      expect(await deliver(t, event('customer.subscription.updated', stripeHas(SUB, { status: 'unpaid' })))).toEqual(OK);
      expect(planOf()).toEqual(expect.objectContaining({ plan: 'free', status: 'expired' }));
    };
    expect(await deliver(t, event('customer.subscription.updated', subscription(SUB, { status: 'past_due' })))).toEqual(OK);

    expect(planOf()).toEqual(expect.objectContaining({ plan: 'free', status: 'expired', stripeSyncedAt: NOW + 1000 }));
  });

  it('an older "unpaid" read written after a newer "active" one does not end a paid plan', async () => {
    const { t, checkoutCompleted, planOf } = backend();
    stripeHas(SUB);
    await deliver(t, checkoutCompleted());

    stripeHas(SUB, { status: 'unpaid' });
    mockDuringNextRead = async () => {
      later(1000);
      expect(await deliver(t, event('customer.subscription.updated', stripeHas(SUB)))).toEqual(OK);
    };
    await deliver(t, event('customer.subscription.updated', subscription(SUB, { status: 'unpaid' })));

    expect(planOf()).toEqual(expect.objectContaining({ plan: 'pro', status: 'active' }));
  });

  it('an older "cancelled" read written after a newer reactivation does not cancel the plan', async () => {
    const { t, checkoutCompleted, planOf } = backend();
    stripeHas(SUB);
    await deliver(t, checkoutCompleted());

    stripeHas(SUB, { cancel_at_period_end: true });
    mockDuringNextRead = async () => {
      later(1000);
      expect(await deliver(t, event('customer.subscription.updated', stripeHas(SUB)))).toEqual(OK);
    };
    await deliver(t, event('customer.subscription.updated', subscription(SUB)));

    expect(planOf()).not.toHaveProperty('cancelledAt');
  });

  it('a delivery that runs past 10 minutes leaves the event to the redelivery that took it over', async () => {
    const { t, checkoutCompleted, planOf } = backend();
    stripeHas(SUB);
    const completed = checkoutCompleted();
    const warn = jest.mocked(console.warn);
    mockDuringNextRead = async () => {
      later(10 * 60 * 1000);
      expect(await deliver(t, completed)).toEqual(OK);
    };

    expect(await deliver(t, completed)).toEqual(OK);

    expect(warn).toHaveBeenCalledWith(expect.stringContaining('claim was taken over'), completed.id);
    expect(t.rows('stripeEvents')).toEqual([expect.objectContaining({ eventId: completed.id, processedAt: NOW + 10 * 60 * 1000 })]);
    expect(t.rows('stripeEvents')[0]).not.toHaveProperty('inFlight');
    expect(planOf()).toEqual(expect.objectContaining({ plan: 'pro', status: 'active', stripeSubscriptionId: SUB }));
  });

  it('a second delivery of the event being handled gets 409, and the first still grants the plan once', async () => {
    const { t, checkoutCompleted, planOf } = backend();
    stripeHas(SUB);
    const completed = checkoutCompleted();
    mockDuringNextRead = async () => {
      expect(await deliver(t, completed)).toEqual({ status: 409, body: 'Event in progress' });
    };

    expect(await deliver(t, completed)).toEqual(OK);

    expect(planOf()).toEqual(expect.objectContaining({ plan: 'pro', status: 'active', stripeSubscriptionId: SUB }));
    expect(await deliver(t, completed)).toEqual(OK);
  });
});
