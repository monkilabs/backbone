/**
 * Billing on the shared fake backend: checkout and the billing portal, the
 * Stripe webhook and its event claims (stripe.ts), and the plan mutations the
 * webhook makes (plans.ts), on real rows beside another account's live
 * subscription that nothing here may touch. Stripe is a stand-in at the module
 * boundary, apart from its webhook signing: every event here is signed and
 * verified by the real library. `stripeWebhookOrder.test.ts` covers sequences
 * of deliveries.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type Stripe from 'stripe';
import * as plans from '../plans';
import * as stripe from '../stripe';
import { fakeConvex, type FakeConvex } from './fakeConvex';

type Fields = Record<string, unknown>;

// Prefixed with `mock` so the hoisted factory below may use them.
const mockCheckoutCreate = jest.fn();
const mockPortalCreate = jest.fn();
/** Stripe's account: each subscription as it is now. An event carries it as it was. */
const mockSubscriptions = new Map<string, Fields>();
const mockRetrieve = jest.fn();

jest.mock('stripe', () => {
  const RealStripe = jest.requireActual<typeof Stripe>('stripe');
  return function FakeStripe(secretKey: string) {
    return {
      webhooks: new RealStripe(secretKey).webhooks,
      checkout: { sessions: { create: mockCheckoutCreate } },
      billingPortal: { sessions: { create: mockPortalCreate } },
      subscriptions: { retrieve: mockRetrieve },
    };
  };
});

const NOW = Date.UTC(2026, 0, 15, 12);
const DAY = 24 * 60 * 60 * 1000;
const PERIOD_END = NOW + 30 * DAY;
const WEBHOOK_SECRET = 'whsec_test';
const CUSTOMER = 'cus_1';
const SUB = 'sub_1';
const OK = { status: 200, body: 'OK' };

const signer = new (jest.requireActual<typeof Stripe>('stripe'))('sk_test_signer');
type HttpHandler = (ctx: unknown, request: Request) => Promise<Response>;
const webhook = stripe.handleStripeWebhook as unknown as HttpHandler;

/** One subscription item: its period end and its Price's recurring interval. */
const items = (periodEnd: number, interval = 'month') => ({
  data: [{ current_period_end: periodEnd / 1000, price: { id: `price_${interval}`, recurring: { interval } } }],
});

/** A subscription as Stripe returns it: the paid plan, monthly, paid up. */
const subscription = (id: string, fields: Fields = {}): Fields => ({
  id,
  object: 'subscription',
  customer: CUSTOMER,
  status: 'active',
  cancel_at_period_end: false,
  items: items(PERIOD_END),
  ...fields,
});

/** Stripe now has the subscription in this state. */
const stripeHas = (id: string, fields: Fields = {}) => {
  mockSubscriptions.set(id, subscription(id, fields));
};

let eventCount = 0;
const event = (type: string, object: Fields, id = `evt_${++eventCount}`) => ({
  id,
  object: 'event',
  type,
  created: Math.floor(NOW / 1000),
  data: { object },
});

/** Signs `evt` as Stripe does and delivers it to the webhook. */
async function deliver(t: FakeConvex, evt: unknown, secret = WEBHOOK_SECRET) {
  const payload = JSON.stringify(evt);
  const signature = await signer.webhooks.generateTestHeaderStringAsync({ payload, secret, timestamp: Math.floor(Date.now() / 1000) });
  const response = await webhook(
    t.actionContext(),
    new Request('https://backend.test/stripe-webhook', { method: 'POST', body: payload, headers: { 'stripe-signature': signature } }),
  );
  return { status: response.status, body: await response.text() };
}

function backend() {
  const t = fakeConvex({ functions: { plans, stripe } });
  // Another account's live subscription, first in the table: a lookup on the
  // wrong index or key would land on it.
  const neighbour = t.insert('users', { email: 'neighbour@example.com' });
  const neighbourPlan = t.insert('plans', {
    userId: neighbour,
    plan: 'pro',
    status: 'active',
    interval: 'monthly',
    periodEndsAt: NOW + 10 * DAY,
    createdAt: 1,
    stripeCustomerId: 'cus_neighbour',
    stripeSubscriptionId: 'sub_neighbour',
  });
  const neighbourRow = t.doc(neighbourPlan);
  const neighbourUntouched = () => expect(t.doc(neighbourPlan)).toEqual(neighbourRow);

  const user = t.insert('users', { email: 'user@example.com' });
  /** The user's plan row: by default a live monthly subscription. */
  const plan = (fields: Fields = {}) =>
    t.insert('plans', {
      userId: user,
      plan: 'pro',
      status: 'active',
      interval: 'monthly',
      periodEndsAt: PERIOD_END,
      createdAt: 1,
      stripeCustomerId: CUSTOMER,
      stripeSubscriptionId: SUB,
      ...fields,
    });
  const planOf = () => {
    const rows = t.rows('plans').filter((row) => row.userId === user);
    expect(rows.length).toBeLessThanOrEqual(1);
    return rows[0] ?? null;
  };
  const effectivePro = async () => {
    const row = (await t.run(plans.getUserPlan, {}, { userId: user })) as { isEffectivePro: boolean } | null;
    return row?.isEffectivePro ?? false;
  };
  /** What Checkout sends once the customer has paid. */
  const checkout = (metadata: Fields = { convexUserId: user, interval: 'monthly' }, id?: string) =>
    event('checkout.session.completed', { id: 'cs_1', object: 'checkout.session', mode: 'subscription', customer: CUSTOMER, subscription: SUB, metadata }, id);

  return { t, user, plan, planOf, effectivePro, checkout, neighbourUntouched };
}

const oldEnv = process.env;
let errorLog: jest.SpyInstance;

beforeEach(() => {
  process.env = {
    ...oldEnv,
    STRIPE_SECRET_KEY: 'sk_test_1',
    STRIPE_WEBHOOK_SECRET: WEBHOOK_SECRET,
    SITE_URL: 'https://app.example.com',
    STRIPE_PRO_MONTHLY_PRICE_ID: 'price_month',
    STRIPE_PRO_YEARLY_PRICE_ID: 'price_year',
  };
  delete process.env.NEXT_PUBLIC_SITE_URL;
  jest.spyOn(Date, 'now').mockReturnValue(NOW);
  // The handler logs every step.
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  errorLog = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  mockSubscriptions.clear();
  mockCheckoutCreate.mockReset().mockResolvedValue({ url: 'https://checkout.stripe.test/cs_1' });
  mockPortalCreate.mockReset().mockResolvedValue({ url: 'https://billing.stripe.test/p_1' });
  mockRetrieve.mockReset().mockImplementation(async (id: string) => {
    const found = mockSubscriptions.get(id);
    if (!found) throw new Error(`No such subscription: '${id}'`);
    return structuredClone(found);
  });
});

afterEach(() => {
  jest.restoreAllMocks();
  process.env = oldEnv;
});

describe('createCheckoutSession', () => {
  const openCheckout = (t: FakeConvex, userId: string | null, interval: 'monthly' | 'yearly' = 'monthly') =>
    t.run(stripe.createCheckoutSession, { interval }, { userId });

  it('requires authentication', async () => {
    const { t } = backend();

    await expect(openCheckout(t, null)).rejects.toThrow('Not authenticated');
    expect(mockCheckoutCreate).not.toHaveBeenCalled();
  });

  it("opens a checkout for the interval's price, with the account's email and id, returning to SITE_URL", async () => {
    const { t, user } = backend();
    // A trailing slash would make //dashboard; the web app's variable is not the deployment's.
    process.env.SITE_URL = 'https://app.example.com/';
    process.env.NEXT_PUBLIC_SITE_URL = 'https://elsewhere.example.com';

    await expect(openCheckout(t, user, 'yearly')).resolves.toBe('https://checkout.stripe.test/cs_1');

    expect(mockCheckoutCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        mode: 'subscription',
        customer_email: 'user@example.com',
        line_items: [{ price: 'price_year', quantity: 1 }],
        success_url: 'https://app.example.com/dashboard?success=true',
        cancel_url: 'https://app.example.com/dashboard',
        metadata: { convexUserId: user, interval: 'yearly' },
      }),
    );
  });

  it.each([undefined, '', 'app.example.com', 'javascript:alert(1)'])('refuses with SITE_URL %p rather than redirect anywhere else', async (value) => {
    const { t, user } = backend();
    if (value === undefined) delete process.env.SITE_URL;
    else process.env.SITE_URL = value;

    await expect(openCheckout(t, user)).rejects.toThrow('SITE_URL not configured');
    expect(mockCheckoutCreate).not.toHaveBeenCalled();
  });

  it('refuses a second subscription while the account has a live one', async () => {
    const { t, user, plan } = backend();
    plan();

    await expect(openCheckout(t, user)).rejects.toThrow('You already have a subscription');
    expect(mockCheckoutCreate).not.toHaveBeenCalled();
  });

  it('refuses while a cancelled subscription still runs to the end of its period', async () => {
    const { t, user, plan } = backend();
    plan({ cancelledAt: NOW - DAY, periodEndsAt: NOW + DAY });

    await expect(openCheckout(t, user)).rejects.toThrow('You already have a subscription');
  });

  it.each([
    ['whose subscription stopped being paid', { plan: 'free', status: 'expired' }],
    ['whose cancelled period is over', { cancelledAt: NOW - 40 * DAY, periodEndsAt: NOW - DAY }],
    ['with a paid plan no Stripe subscription is behind', { stripeSubscriptionId: undefined, stripeCustomerId: undefined }],
  ])('lets an account %s subscribe', async (_case, fields) => {
    const { t, user, plan } = backend();
    plan(fields);

    await expect(openCheckout(t, user)).resolves.toBe('https://checkout.stripe.test/cs_1');
  });
});

describe('createPortalSession', () => {
  it("opens the portal for the account's own customer, returning to SITE_URL", async () => {
    const { t, user, plan } = backend();
    plan();

    await expect(t.run(stripe.createPortalSession, {}, { userId: user })).resolves.toBe('https://billing.stripe.test/p_1');
    expect(mockPortalCreate).toHaveBeenCalledWith({ customer: CUSTOMER, return_url: 'https://app.example.com/settings' });
  });

  it('refuses an account with no Stripe customer', async () => {
    const { t, user } = backend();

    await expect(t.run(stripe.createPortalSession, {}, { userId: user })).rejects.toThrow('No Stripe customer found');
  });
});

describe('handleStripeWebhook', () => {
  it('answers 500 while Stripe is not configured', async () => {
    const { t, checkout } = backend();
    delete process.env.STRIPE_WEBHOOK_SECRET;

    expect(await deliver(t, checkout())).toEqual({ status: 500, body: 'Stripe not configured' });
  });

  it('answers 400 to a request without a signature', async () => {
    const { t } = backend();
    const response = await webhook(t.actionContext(), new Request('https://backend.test/stripe-webhook', { method: 'POST', body: '{}' }));

    expect(response.status).toBe(400);
  });

  it('answers 400 to a signature that does not verify, and claims nothing', async () => {
    const { t, planOf, checkout } = backend();
    stripeHas(SUB);

    expect(await deliver(t, checkout(), 'whsec_someone_else')).toEqual({ status: 400, body: 'Invalid signature' });
    expect(t.rows('stripeEvents')).toEqual([]);
    expect(planOf()).toBeNull();
  });

  it('answers 200 to an event type it does not handle, and marks it handled', async () => {
    const { t } = backend();

    expect(await deliver(t, event('customer.created', { id: CUSTOMER }, 'evt_other'))).toEqual(OK);
    expect(t.rows('stripeEvents')).toEqual([expect.objectContaining({ eventId: 'evt_other', processedAt: NOW })]);
    expect(t.rows('stripeEvents')[0]).not.toHaveProperty('inFlight');
  });
});

describe('event claims', () => {
  it('handles a redelivered event once: the second delivery reaches neither Stripe nor the plan', async () => {
    const { t, checkout } = backend();
    stripeHas(SUB);
    const evt = checkout();

    expect(await deliver(t, evt)).toEqual(OK);
    const afterFirst = { plans: t.rows('plans'), events: t.rows('stripeEvents') };
    const readsAfterFirst = mockRetrieve.mock.calls.length;
    jest.mocked(Date.now).mockReturnValue(NOW + DAY);
    expect(await deliver(t, evt)).toEqual(OK);

    expect(mockRetrieve).toHaveBeenCalledTimes(readsAfterFirst);
    expect({ plans: t.rows('plans'), events: t.rows('stripeEvents') }).toEqual(afterFirst);
  });

  it('answers 409 while another delivery holds the claim, and changes nothing', async () => {
    const { t, planOf, checkout } = backend();
    stripeHas(SUB);
    t.insert('stripeEvents', { eventId: 'evt_busy', processedAt: NOW - 60 * 1000, inFlight: true });

    expect(await deliver(t, checkout(undefined, 'evt_busy'))).toEqual({ status: 409, body: 'Event in progress' });
    expect(planOf()).toBeNull();
    expect(mockRetrieve).not.toHaveBeenCalled();
  });

  it('takes over a claim held for 10 minutes, whose delivery died', async () => {
    const { t, planOf, checkout } = backend();
    stripeHas(SUB);
    t.insert('stripeEvents', { eventId: 'evt_stale', processedAt: NOW - 10 * 60 * 1000, inFlight: true });

    expect(await deliver(t, checkout(undefined, 'evt_stale'))).toEqual(OK);
    expect(planOf()).toEqual(expect.objectContaining({ plan: 'pro', stripeSubscriptionId: SUB }));
    expect(t.rows('stripeEvents')).toEqual([expect.objectContaining({ eventId: 'evt_stale', processedAt: NOW })]);
    expect(t.rows('stripeEvents')[0]).not.toHaveProperty('inFlight');
  });

  it("releases the claim when the handler fails, so Stripe's retry handles the event from the start", async () => {
    const { t, planOf, checkout } = backend();
    stripeHas(SUB);
    const evt = checkout();
    mockRetrieve.mockRejectedValueOnce(new Error('Stripe is unavailable'));

    await expect(deliver(t, evt)).rejects.toThrow('Stripe is unavailable');
    expect(t.rows('stripeEvents')).toEqual([]);
    expect(planOf()).toBeNull();

    expect(await deliver(t, evt)).toEqual(OK);
    expect(planOf()).toEqual(expect.objectContaining({ plan: 'pro', status: 'active' }));
  });

  it("lets only the claim's holder finish or release it, not a delivery whose claim was taken over", async () => {
    const { t } = backend();
    const first = (await t.run(stripe.claimEvent, { eventId: 'evt_slow' })) as { token: number };
    // The first delivery runs past 10 minutes, and a redelivery takes the event over.
    jest.mocked(Date.now).mockReturnValue(NOW + 10 * 60 * 1000);
    const second = (await t.run(stripe.claimEvent, { eventId: 'evt_slow' })) as { token: number };
    expect(second.token).not.toBe(first.token);

    // The first delivery now fails, or finishes: neither touches the new claim.
    await t.run(stripe.releaseEvent, { eventId: 'evt_slow', token: first.token });
    expect(await t.run(stripe.finishEvent, { eventId: 'evt_slow', token: first.token })).toBe(false);
    expect(await t.run(stripe.claimEvent, { eventId: 'evt_slow' })).toEqual({ status: 'busy' });

    expect(await t.run(stripe.finishEvent, { eventId: 'evt_slow', token: second.token })).toBe(true);
    expect(await t.run(stripe.claimEvent, { eventId: 'evt_slow' })).toEqual({ status: 'done' });
  });

  it("reports the handler's error, not the release's, when the claim can't be released either", async () => {
    const { t, checkout } = backend();
    stripeHas(SUB);
    mockRetrieve.mockRejectedValueOnce(new Error('Stripe is unavailable'));
    t.register('stripe/releaseEvent', () => {
      throw new Error('database unavailable');
    });

    await expect(deliver(t, checkout())).rejects.toThrow('Stripe is unavailable');
    expect(errorLog).toHaveBeenCalledWith('[Stripe] Could not release the claim on', expect.any(String), expect.stringContaining('database unavailable'));
  });

  it('forgets handled ids after 30 days, ten for each event it finishes', async () => {
    const { t } = backend();
    for (let i = 0; i < 12; i++) t.insert('stripeEvents', { eventId: `evt_old_${i}`, processedAt: NOW - 31 * DAY - i });
    t.insert('stripeEvents', { eventId: 'evt_recent', processedAt: NOW - 29 * DAY });
    const ids = () => t.rows('stripeEvents').map((row) => row.eventId);

    await deliver(t, event('customer.created', { id: CUSTOMER }, 'evt_a'));
    expect(ids().filter((id) => String(id).startsWith('evt_old_'))).toHaveLength(2);

    await deliver(t, event('customer.created', { id: CUSTOMER }, 'evt_b'));
    expect(ids().sort()).toEqual(['evt_a', 'evt_b', 'evt_recent']);
  });
});

describe('checkout.session.completed', () => {
  it('grants the plan for the period Stripe has, with the customer and the subscription', async () => {
    const { t, planOf, checkout, effectivePro, neighbourUntouched } = backend();
    stripeHas(SUB);

    expect(await deliver(t, checkout())).toEqual(OK);

    expect(planOf()).toEqual(
      expect.objectContaining({
        plan: 'pro',
        status: 'active',
        interval: 'monthly',
        periodEndsAt: PERIOD_END,
        stripeCustomerId: CUSTOMER,
        stripeSubscriptionId: SUB,
      }),
    );
    expect(planOf()).not.toHaveProperty('cancelledAt');
    expect(await effectivePro()).toBe(true);
    neighbourUntouched();
  });

  it("takes the interval from the subscription's Price when the metadata has none", async () => {
    const { t, user, planOf, checkout } = backend();
    stripeHas(SUB);

    await deliver(t, checkout({ convexUserId: user }));

    expect(planOf()).toEqual(expect.objectContaining({ interval: 'monthly' }));
  });

  it.each(['canceled', 'incomplete_expired'])(
    'grants nothing for a subscription that is already %s by the time the completion arrives, and says so',
    async (status) => {
      const { t, planOf, checkout } = backend();
      stripeHas(SUB, { status });

      expect(await deliver(t, checkout())).toEqual(OK);

      expect(planOf()).toBeNull();
      expect(errorLog).toHaveBeenCalledWith(expect.stringContaining('already ended'), expect.objectContaining({ subscriptionId: SUB, status }));
    },
  );

  it.each(['incomplete', 'unpaid', 'paused'])(
    'grants no plan while the subscription is %s, but keeps it on the row, so its activation grants the plan',
    async (status) => {
      const { t, planOf, checkout, effectivePro } = backend();
      stripeHas(SUB, { status });

      expect(await deliver(t, checkout())).toEqual(OK);

      expect(planOf()).toEqual(expect.objectContaining({ plan: 'free', status: 'expired', stripeCustomerId: CUSTOMER, stripeSubscriptionId: SUB }));
      expect(await effectivePro()).toBe(false);

      jest.mocked(Date.now).mockReturnValue(NOW + 1000);
      stripeHas(SUB);
      await deliver(t, event('customer.subscription.updated', subscription(SUB)));
      expect(planOf()).toEqual(expect.objectContaining({ plan: 'pro', status: 'active', stripeSubscriptionId: SUB }));
      expect(await effectivePro()).toBe(true);
    },
  );

  it("puts an unpaid subscription on a former subscriber's row, clearing its old cancellation", async () => {
    const { t, plan, planOf, checkout } = backend();
    plan({ plan: 'free', status: 'expired', stripeSubscriptionId: undefined, cancelledAt: NOW - 40 * DAY });
    stripeHas(SUB, { status: 'incomplete' });

    await deliver(t, checkout());

    expect(planOf()).toEqual(expect.objectContaining({ plan: 'free', status: 'expired', stripeSubscriptionId: SUB }));
    expect(planOf()).not.toHaveProperty('cancelledAt');
  });

  it('leaves a paid plan the account has from elsewhere when the checked-out subscription is unpaid, and says so', async () => {
    const { t, plan, planOf, checkout } = backend();
    plan({ stripeSubscriptionId: undefined, stripeCustomerId: undefined });
    const before = planOf();
    stripeHas(SUB, { status: 'incomplete' });

    await deliver(t, checkout());

    expect(planOf()).toEqual(before);
    expect(errorLog).toHaveBeenCalledWith(expect.stringContaining('already has a paid plan'), expect.objectContaining({ subscriptionId: SUB, status: 'incomplete' }));
  });

  it('keeps the stored interval when neither the checkout nor the Price names one', async () => {
    const { t, user, plan, planOf, checkout } = backend();
    plan({ plan: 'free', status: 'expired', interval: 'yearly', stripeSubscriptionId: undefined });
    stripeHas(SUB, { items: items(PERIOD_END, 'week') });

    await deliver(t, checkout({ convexUserId: user }));

    expect(planOf()).toEqual(expect.objectContaining({ plan: 'pro', interval: 'yearly' }));
  });

  it('keeps a cancellation the customer made before the checkout was handled', async () => {
    const { t, planOf, checkout, effectivePro } = backend();
    stripeHas(SUB, { cancel_at_period_end: true });

    await deliver(t, checkout());

    expect(planOf()).toEqual(expect.objectContaining({ plan: 'pro', cancelledAt: NOW, periodEndsAt: PERIOD_END }));
    expect(await effectivePro()).toBe(true);
  });

  it('puts the subscription it completes on the row, and names the other live one, still billing, in the log', async () => {
    const { t, plan, planOf, checkout } = backend();
    plan({ stripeSubscriptionId: 'sub_other' });
    stripeHas(SUB);

    await deliver(t, checkout());

    expect(planOf()).toEqual(expect.objectContaining({ stripeSubscriptionId: SUB }));
    expect(errorLog).toHaveBeenCalledWith(
      expect.stringContaining('Second live subscription'),
      expect.objectContaining({ subscriptionId: SUB, replaced: 'sub_other' }),
    );
  });

  it.each(['unpaid', 'paused'])('says so when it replaces a subscription that is %s, which Stripe can still bill', async (status) => {
    const { t, plan, planOf, checkout } = backend();
    plan({ plan: 'free', status: 'expired', stripeSubscriptionId: 'sub_lapsed' });
    stripeHas('sub_lapsed', { status });
    stripeHas(SUB);

    expect(await deliver(t, checkout())).toEqual(OK);

    expect(planOf()).toEqual(expect.objectContaining({ plan: 'pro', stripeSubscriptionId: SUB }));
    expect(errorLog).toHaveBeenCalledWith(
      expect.stringContaining('can still bill'),
      expect.objectContaining({ subscriptionId: SUB, replaced: 'sub_lapsed', replacedStatus: status }),
    );
  });

  it('says nothing about a replaced subscription that has ended for good, and logs one it cannot read', async () => {
    const { t, plan, checkout } = backend();
    plan({ plan: 'free', status: 'expired', stripeSubscriptionId: 'sub_gone' });
    stripeHas('sub_gone', { status: 'canceled' });
    stripeHas(SUB);

    await deliver(t, checkout());
    expect(errorLog).not.toHaveBeenCalled();

    // A subscription Stripe can't find: reported, and the event still finishes.
    const other = backend();
    other.plan({ plan: 'free', status: 'expired', stripeSubscriptionId: 'sub_missing' });
    expect(await deliver(other.t, other.checkout())).toEqual(OK);
    expect(errorLog).toHaveBeenCalledWith(expect.stringContaining('Could not read the subscription'), expect.objectContaining({ replaced: 'sub_missing' }));
    expect(other.planOf()).toEqual(expect.objectContaining({ plan: 'pro', stripeSubscriptionId: SUB }));
  });

  it('grants nothing for a session without the account, and still finishes the event', async () => {
    const { t, planOf, checkout } = backend();
    stripeHas(SUB);

    expect(await deliver(t, checkout({}, 'evt_no_account'))).toEqual(OK);

    expect(planOf()).toBeNull();
    expect(t.rows('stripeEvents')).toEqual([expect.objectContaining({ eventId: 'evt_no_account' })]);
  });
});

describe('customer.subscription.updated', () => {
  const updated = (copy: Fields) => event('customer.subscription.updated', copy);

  it("acts on the subscription as Stripe has it now, not on the event's copy", async () => {
    const { t, plan, planOf } = backend();
    plan();
    // The event was made before the customer cancelled; Stripe has the cancellation now.
    stripeHas(SUB, { cancel_at_period_end: true });

    await deliver(t, updated(subscription(SUB)));
    expect(planOf()).toEqual(expect.objectContaining({ cancelledAt: NOW }));

    // And the other way: an old "cancelled" copy after the customer reactivated.
    stripeHas(SUB);
    await deliver(t, updated(subscription(SUB, { cancel_at_period_end: true })));
    expect(planOf()).not.toHaveProperty('cancelledAt');
  });

  it.each(['unpaid', 'canceled', 'paused', 'incomplete_expired'])('ends the plan when the subscription is %s, keeping its id for a recovery', async (status) => {
    const { t, plan, planOf, effectivePro, neighbourUntouched } = backend();
    plan({ cancelledAt: NOW - DAY });
    stripeHas(SUB, { status });

    await deliver(t, updated(subscription(SUB, { status })));

    expect(planOf()).toEqual(expect.objectContaining({ plan: 'free', status: 'expired', stripeSubscriptionId: SUB }));
    expect(planOf()).not.toHaveProperty('cancelledAt');
    expect(await effectivePro()).toBe(false);
    neighbourUntouched();
  });

  it('keeps the plan while Stripe retries a past_due renewal', async () => {
    const { t, plan, planOf, effectivePro } = backend();
    plan();
    stripeHas(SUB, { status: 'past_due' });

    await deliver(t, updated(subscription(SUB, { status: 'past_due' })));

    expect(planOf()).toEqual(expect.objectContaining({ plan: 'pro', status: 'active' }));
    expect(await effectivePro()).toBe(true);
  });

  it('gives the plan back when an ended subscription is paid after all', async () => {
    const { t, plan, planOf, effectivePro } = backend();
    plan({ plan: 'free', status: 'expired' });
    stripeHas(SUB, { items: items(NOW + 25 * DAY) });

    await deliver(t, updated(subscription(SUB)));

    expect(planOf()).toEqual(expect.objectContaining({ plan: 'pro', status: 'active', periodEndsAt: NOW + 25 * DAY }));
    expect(await effectivePro()).toBe(true);
  });

  it('leaves the plan as it is while the first payment is incomplete', async () => {
    const { t, plan, planOf } = backend();
    plan({ plan: 'free', status: 'expired' });
    const before = planOf();
    stripeHas(SUB, { status: 'incomplete' });

    await deliver(t, updated(subscription(SUB, { status: 'incomplete' })));

    expect(planOf()).toEqual(before);
  });

  it('starts the grace period to the end of the paid period, and keeps its date through later updates', async () => {
    const { t, plan, planOf } = backend();
    plan();
    stripeHas(SUB, { cancel_at_period_end: true, items: items(NOW + 20 * DAY) });

    await deliver(t, updated(subscription(SUB)));
    expect(planOf()).toEqual(expect.objectContaining({ cancelledAt: NOW, periodEndsAt: NOW + 20 * DAY }));

    jest.mocked(Date.now).mockReturnValue(NOW + DAY);
    await deliver(t, updated(subscription(SUB)));
    expect(planOf()).toEqual(expect.objectContaining({ cancelledAt: NOW }));
  });

  it('follows a switch to yearly, and keeps the stored interval for a Price it cannot read', async () => {
    const { t, plan, planOf } = backend();
    plan();

    stripeHas(SUB, { items: items(NOW + 365 * DAY, 'year') });
    await deliver(t, updated(subscription(SUB)));
    expect(planOf()).toEqual(expect.objectContaining({ interval: 'yearly', periodEndsAt: NOW + 365 * DAY }));

    stripeHas(SUB, { items: items(NOW + 7 * DAY, 'week') });
    await deliver(t, updated(subscription(SUB)));
    expect(planOf()).toEqual(expect.objectContaining({ interval: 'yearly', periodEndsAt: NOW + 7 * DAY }));
  });

  it('changes nothing for a subscription no account has', async () => {
    const { t, planOf, neighbourUntouched } = backend();
    stripeHas('sub_unknown', { cancel_at_period_end: true });

    expect(await deliver(t, updated(subscription('sub_unknown')))).toEqual(OK);

    expect(planOf()).toBeNull();
    neighbourUntouched();
  });
});

describe('customer.subscription.deleted', () => {
  it('ends the plan and forgets the subscription', async () => {
    const { t, plan, planOf, effectivePro, neighbourUntouched } = backend();
    plan();

    expect(await deliver(t, event('customer.subscription.deleted', subscription(SUB, { status: 'canceled' })))).toEqual(OK);

    expect(planOf()).toEqual(expect.objectContaining({ plan: 'free', status: 'expired' }));
    expect(planOf()).not.toHaveProperty('stripeSubscriptionId');
    expect(await effectivePro()).toBe(false);
    neighbourUntouched();
  });
});

describe('invoice.payment_failed', () => {
  it('leaves the plan to the subscription events', async () => {
    const { t, plan, planOf } = backend();
    plan();
    const before = planOf();

    expect(await deliver(t, event('invoice.payment_failed', { id: 'in_1', object: 'invoice', customer: CUSTOMER }))).toEqual(OK);

    expect(planOf()).toEqual(before);
  });
});

describe('the plan mutations the webhook makes', () => {
  it('name the account once whichever ends the plan first, so an "ended" email would go out once', async () => {
    const { t, user, plan } = backend();
    plan();

    expect(await t.run(plans.endSubscriptionPlan, { stripeSubscriptionId: SUB, stripeSyncedAt: NOW })).toBe(user);
    expect(await t.run(plans.endSubscriptionPlan, { stripeSubscriptionId: SUB, stripeSyncedAt: NOW })).toBeNull();
    expect(await t.run(plans.downgradeExpiredPlan, { stripeSubscriptionId: SUB })).toBeNull();
  });

  it('name the account when the deletion ends a live plan', async () => {
    const { t, user, plan } = backend();
    plan();

    expect(await t.run(plans.downgradeExpiredPlan, { stripeSubscriptionId: SUB })).toBe(user);
    expect(await t.run(plans.endSubscriptionPlan, { stripeSubscriptionId: SUB, stripeSyncedAt: NOW })).toBeNull();
  });

  it('find nothing, and change nothing, for a subscription no account has', async () => {
    const { t, neighbourUntouched } = backend();

    expect(await t.run(plans.downgradeExpiredPlan, { stripeSubscriptionId: 'sub_unknown' })).toBeNull();
    expect(await t.run(plans.endSubscriptionPlan, { stripeSubscriptionId: 'sub_unknown', stripeSyncedAt: NOW })).toBeNull();
    expect(await t.run(plans.syncSubscriptionPlan, { stripeSubscriptionId: 'sub_unknown', periodEndsAt: NOW, cancelAtPeriodEnd: true, stripeSyncedAt: NOW })).toBe(false);
    neighbourUntouched();
  });

  it('skip a read of the subscription older than the one the row holds', async () => {
    const { t, user, plan, planOf } = backend();
    plan({ stripeSyncedAt: NOW + 5 });
    const before = planOf();
    const older = { stripeSubscriptionId: SUB, stripeSyncedAt: NOW };

    expect(await t.run(plans.endSubscriptionPlan, older)).toBeNull();
    expect(await t.run(plans.syncSubscriptionPlan, { ...older, periodEndsAt: NOW, cancelAtPeriodEnd: true })).toBe(false);
    expect(await t.run(plans.upgradePlan, { ...older, userId: user, plan: 'pro', stripeCustomerId: CUSTOMER, cancelledAt: NOW })).toBe(false);
    expect(await t.run(plans.recordUnpaidSubscription, { ...older, userId: user, stripeCustomerId: CUSTOMER })).toBe('stale');
    expect(planOf()).toEqual(before);

    // Another subscription's checkout is no older read of this one: it applies.
    expect(await t.run(plans.upgradePlan, { userId: user, plan: 'pro', stripeCustomerId: CUSTOMER, stripeSubscriptionId: 'sub_new', stripeSyncedAt: NOW })).toBe(true);
    expect(planOf()).toEqual(expect.objectContaining({ stripeSubscriptionId: 'sub_new', stripeSyncedAt: NOW }));
  });

  it('record a newer read on a plan that had already ended, so an older "active" read cannot bring it back', async () => {
    const { t, plan, planOf } = backend();
    plan({ plan: 'free', status: 'expired', stripeSyncedAt: NOW });

    expect(await t.run(plans.endSubscriptionPlan, { stripeSubscriptionId: SUB, stripeSyncedAt: NOW + 10 })).toBeNull();
    expect(await t.run(plans.syncSubscriptionPlan, { stripeSubscriptionId: SUB, periodEndsAt: PERIOD_END, cancelAtPeriodEnd: false, stripeSyncedAt: NOW + 5 })).toBe(false);

    expect(planOf()).toEqual(expect.objectContaining({ plan: 'free', status: 'expired', stripeSyncedAt: NOW + 10 }));
  });
});

describe('plan lookups', () => {
  // The fake backend returns the same rows for a full-table scan as for an
  // index, so a scan can only be caught in the source: every read of these
  // tables, in any backend file, must start with withIndex.
  it('every backend file reads plans and stripeEvents through an index only', () => {
    const dir = join(__dirname, '..');
    const reads = readdirSync(dir)
      .filter((file) => file.endsWith('.ts'))
      .flatMap((file) =>
        [...readFileSync(join(dir, file), 'utf8').matchAll(/\.query\(\s*(['"`])(plans|stripeEvents)\1\s*\)\s*\.(\w+)/g)].map(
          ([, , table, next]) => `${file}: ${table}.${next}`,
        ),
      );

    // Both read these tables: a pattern that matched nothing would pass on its own.
    expect(reads.some((read) => read.startsWith('plans.ts: '))).toBe(true);
    expect(reads.some((read) => read.startsWith('stripe.ts: '))).toBe(true);
    expect(reads.filter((read) => !read.endsWith('.withIndex'))).toEqual([]);
  });
});

describe('getUserByStripeCustomer', () => {
  it("returns the account whose plan has the customer, not another account's", async () => {
    const { t, user, plan } = backend();
    plan();

    expect(await t.run(stripe.getUserByStripeCustomer, { stripeCustomerId: CUSTOMER })).toBe(user);
    expect(await t.run(stripe.getUserByStripeCustomer, { stripeCustomerId: 'cus_unknown' })).toBeNull();
  });
});
