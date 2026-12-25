import type Stripe from 'stripe';
import { describe, expect, it } from 'vitest';
import { startStripeFake } from '../index.js';
import { quiet } from './quiet.mjs';
import { errorOf, PRICES, sdk, setUp } from './stripe-setup.mjs';

// What Stripe refuses must fail here too: a stand-in that lets it pass hides the
// bug until a customer meets it.

quiet();
const { at, urls, checkout, subscribed } = setUp();
const seconds = () => Math.floor(Date.now() / 1000);
const DAY = 86_400;

const SESSION: Stripe.Checkout.SessionCreateParams = { mode: 'subscription', line_items: [{ price: 'price_basic', quantity: 1 }], ...urls };

/** A request the SDK would not make. */
async function raw(method: string, path: string, body?: string, headers: Record<string, string> = {}) {
  const response = await fetch(`${at.fake.url}${path}`, {
    method,
    headers: { authorization: 'Bearer sk_test_e2e', ...(body === undefined ? {} : { 'content-type': 'application/x-www-form-urlencoded' }), ...headers },
    ...(body === undefined ? {} : { body }),
  });
  return { status: response.status, error: ((await response.json()) as { error?: { type: string; code?: string; param?: string; message: string } }).error };
}

describe('a parameter', () => {
  it.each<[string, object, string | undefined, string]>([
    ['nobody has', { success_uri: 'http://localhost' }, 'parameter_unknown', 'success_uri'],
    ['nobody has, further in', { subscription_data: { metdata: { a: '1' } } }, 'parameter_unknown', 'subscription_data[metdata]'],
    ['this stand-in does not support', { subscription_data: { trial_period_days: 7 } }, 'parameter_unknown', 'subscription_data[trial_period_days]'],
    ['on a line it does not belong on', { line_items: [{ price: 'price_basic', quantity: 1, amount: 5 }] }, 'parameter_unknown', 'line_items[0][amount]'],
    ['that is missing', { success_url: undefined }, 'parameter_missing', 'success_url'],
    ['that is missing in a line', { line_items: [{ price: 'price_basic' }] }, 'parameter_missing', 'line_items[0][quantity]'],
    ['that is empty', { client_reference_id: '' }, 'parameter_invalid_empty', 'client_reference_id'],
    ['that is too long', { client_reference_id: 'x'.repeat(201) }, undefined, 'client_reference_id'],
    ['of the wrong kind: an object for a text', { client_reference_id: { id: 'u1' } }, undefined, 'client_reference_id'],
    ['of the wrong kind: a text for an object', { subscription_data: 'pro' }, undefined, 'subscription_data'],
    ['of the wrong kind: a text for a list', { line_items: 'price_basic' }, undefined, 'line_items'],
    ['of the wrong kind: names in a list', { line_items: { first: { price: 'price_basic', quantity: 1 } } }, undefined, 'line_items'],
    ['with more entries than Stripe takes', { mode: 'payment', line_items: Array.from({ length: 101 }, () => ({ price: 'price_pack', quantity: 1 })) }, undefined, 'line_items'],
    ['that is no whole number', { line_items: [{ price: 'price_basic', quantity: 1.5 }] }, 'parameter_invalid_integer', 'line_items[0][quantity]'],
    ['that is too small', { line_items: [{ price: 'price_basic', quantity: 0 }] }, 'parameter_invalid_integer', 'line_items[0][quantity]'],
    ['that is neither true nor false', { allow_promotion_codes: 'yes' }, undefined, 'allow_promotion_codes'],
    ['that is none of the choices', { mode: 'setup' }, undefined, 'mode'],
    ['that is no address', { success_url: '/thanks' }, 'url_invalid', 'success_url'],
    ['that is an address of another kind', { cancel_url: 'javascript:alert(1)' }, 'url_invalid', 'cancel_url'],
    ['that is no email address', { customer_email: 'eva' }, 'email_invalid', 'customer_email'],
    ['that is metadata, but a text', { metadata: 'u1' }, undefined, 'metadata'],
    ['that is metadata with an object in it', { metadata: { user: { id: 'u1' } } }, undefined, 'metadata[user]'],
    ['that is metadata with a long name', { metadata: { ['k'.repeat(41)]: '1' } }, undefined, `metadata[${'k'.repeat(41)}]`],
    ['that is metadata with a long value', { metadata: { note: 'x'.repeat(501) } }, undefined, 'metadata[note]'],
    ['that is metadata with 51 names', { metadata: Object.fromEntries(Array.from({ length: 51 }, (_, i) => [`k${i}`, '1'])) }, undefined, 'metadata'],
  ])('%s is refused', async (_what, change, code, param) => {
    const error = await errorOf(at.stripe.checkout.sessions.create({ ...SESSION, ...change } as never));
    expect(error).toMatchObject({ type: 'StripeInvalidRequestError', status: 400, code, param });
  });

  it('whose name is broken is refused', async () => {
    expect(await raw('POST', '/v1/checkout/sessions', 'mode]x=payment')).toMatchObject({ status: 400, error: { message: 'Invalid parameter name: mode]x' } });
  });
});

describe('a checkout that Stripe refuses', () => {
  it.each<[string, object, string | undefined, string]>([
    ['a price it does not have', { line_items: [{ price: 'price_nope', quantity: 1 }] }, 'line_items[0][price]', "No such price: 'price_nope'"],
    ['a price taken off sale', { mode: 'payment', line_items: [{ price: 'price_old', quantity: 1 }] }, 'line_items[0][price]', 'inactive'],
    ['nothing to sell', { line_items: [] }, 'line_items', 'Missing required param'],
    ['a one-time price as a subscription', { line_items: [{ price: 'price_pack', quantity: 1 }] }, 'line_items', 'at least one recurring price'],
    ['a recurring price as a payment', { mode: 'payment' }, 'line_items', 'passed a recurring price'],
    ['two billing intervals', { line_items: ['price_basic', 'price_pro_year'].map((price) => ({ price, quantity: 1 })) }, 'line_items', 'different billing intervals'],
    ['a month and a quarter', { line_items: ['price_basic', 'price_quarter'].map((price) => ({ price, quantity: 1 })) }, 'line_items', 'different billing intervals'],
    ['21 prices in one subscription', { line_items: Array.from({ length: 21 }, () => ({ price: 'price_basic', quantity: 1 })) }, 'line_items', 'up to 20 line items'],
    ['a currency the price does not have', { currency: 'gbp' }, 'currency', 'only supports eur, usd'],
    ['a customer it does not have', { customer: 'cus_nope' }, 'customer', "No such customer: 'cus_nope'"],
    ['a customer and an email', { customer: 'cus_nope', customer_email: 'a@example.com' }, undefined, 'only specify one of these'],
    ['data of a subscription for a payment', { mode: 'payment', line_items: [{ price: 'price_pack', quantity: 1 }], subscription_data: { metadata: { a: '1' } } }, 'subscription_data', 'in `payment` mode'],
    ['data of a payment for a subscription', { payment_intent_data: { metadata: { a: '1' } } }, 'payment_intent_data', 'in `subscription` mode'],
    ['an end in ten minutes', { expires_at: seconds() + 600 }, 'expires_at', 'between 30 minutes and 24 hours'],
    ['an end in two days', { expires_at: seconds() + 2 * DAY }, 'expires_at', 'between 30 minutes and 24 hours'],
  ])('%s', async (_what, change, param, message) => {
    const error = await errorOf(at.stripe.checkout.sessions.create({ ...SESSION, ...change }));
    expect(error).toMatchObject({ status: 400, param, message: expect.stringContaining(message) });
    expect(error.code).not.toBe('e2e_kit_unsupported');
  });

  it('a session that is over cannot expire', async () => {
    const { id } = await checkout('price_basic');
    await at.customer.pay(id);
    expect((await errorOf(at.stripe.checkout.sessions.expire(id))).message).toContain('can be expired');
  });
});

describe('a change of a subscription that Stripe refuses', () => {
  const change = async (params: (item: string) => Stripe.SubscriptionUpdateParams, price?: string) => {
    const { id, item } = await subscribed(price);
    const before = await at.stripe.subscriptions.retrieve(id);
    const error = await errorOf(at.stripe.subscriptions.update(id, params(item.id)));
    // Refused as a whole: nothing of it has changed.
    expect(await at.stripe.subscriptions.retrieve(id)).toEqual(before);
    return error;
  };

  it('an item it does not have', async () => {
    expect(await change(() => ({ items: [{ id: 'si_nope', price: 'price_pro' }], proration_behavior: 'none' }))).toMatchObject({ code: 'resource_missing', param: 'items[0][id]' });
  });

  it('a one-time price', async () => {
    expect((await change((id) => ({ metadata: { a: '1' }, items: [{ id, price: 'price_pack' }], proration_behavior: 'none' }))).message).toContain('`type=one_time`');
  });

  it('a price without the currency of the subscription', async () => {
    expect((await change((id) => ({ items: [{ id, price: 'price_dollars' }], proration_behavior: 'none' }))).message).toContain('only supports usd');
  });

  it('a trial that has ended, or lasts over two years', async () => {
    expect((await change(() => ({ trial_end: seconds() - 10, proration_behavior: 'none' }))).message).toContain('in the future');
    expect((await change(() => ({ trial_end: seconds() + 800 * DAY, proration_behavior: 'none' }))).message).toContain('two years');
  });

  it('almost anything once it is canceled', async () => {
    const { id } = await subscribed();
    await at.stripe.subscriptions.cancel(id);
    expect((await errorOf(at.stripe.subscriptions.update(id, { cancel_at_period_end: true }))).message).toContain('only update its cancellation_details and metadata');
    expect(await errorOf(at.stripe.subscriptions.cancel(id))).toMatchObject({ status: 404, code: 'resource_missing' });
  });
});

describe('a portal session that Stripe refuses', () => {
  type Flow = Stripe.BillingPortal.SessionCreateParams.FlowData;
  it.each<[string, (id: string) => Flow, string]>([
    ['a cancellation of nothing', () => ({ type: 'subscription_cancel' }), 'Missing required param: flow_data[subscription_cancel][subscription]'],
    ['a cancellation of a subscription it does not have', () => ({ type: 'subscription_cancel', subscription_cancel: { subscription: 'sub_nope' } }), "No such subscription: 'sub_nope'"],
    ['a cancellation in another flow', (id) => ({ type: 'payment_method_update', subscription_cancel: { subscription: id } }), 'with the flow payment_method_update'],
    ['a redirect to nowhere', () => ({ type: 'payment_method_update', after_completion: { type: 'redirect' } }), 'Missing required param: flow_data[after_completion][redirect]'],
  ])('%s', async (_what, flow, message) => {
    const { id, customer } = await subscribed();
    expect((await errorOf(at.stripe.billingPortal.sessions.create({ customer, flow_data: flow(id) }))).message).toContain(message);
  });

  it("a cancellation of another customer's subscription", async () => {
    const [mine, other] = [await subscribed(), await subscribed()];
    const flow_data: Flow = { type: 'subscription_cancel', subscription_cancel: { subscription: other.id } };
    const error = await errorOf(at.stripe.billingPortal.sessions.create({ customer: mine.customer, flow_data }));
    expect(error).toMatchObject({ status: 400, code: 'resource_missing', message: `No such subscription: '${other.id}'` });
  });

  it('a customer it does not have, and a subscription that is over', async () => {
    expect(await errorOf(at.stripe.billingPortal.sessions.create({ customer: 'cus_nope' }))).toMatchObject({ code: 'resource_missing', param: 'customer' });
    const { id, customer } = await subscribed();
    await at.customer.end(id);
    const flow_data: Flow = { type: 'subscription_cancel', subscription_cancel: { subscription: id } };
    expect((await errorOf(at.stripe.billingPortal.sessions.create({ customer, flow_data }))).message).toContain('already canceled');
  });
});

describe('a refund that Stripe refuses', () => {
  const paidIntent = async () => (await at.customer.pay((await checkout('price_pack', { mode: 'payment' })).id)).payment_intent!;

  it('of nothing, or of a payment it does not have', async () => {
    expect((await errorOf(at.stripe.refunds.create({}))).message).toContain('payment_intent or charge');
    expect(await errorOf(at.stripe.refunds.create({ payment_intent: 'pi_nope' }))).toMatchObject({ code: 'resource_missing', param: 'payment_intent' });
    expect(await errorOf(at.stripe.refunds.create({ charge: 'ch_nope' }))).toMatchObject({ code: 'resource_missing', param: 'charge' });
  });

  it('of a charge of another payment', async () => {
    const other = await at.stripe.paymentIntents.retrieve(await paidIntent());
    const error = await errorOf(at.stripe.refunds.create({ payment_intent: await paidIntent(), charge: other.latest_charge as string }));
    expect(error.message).toContain('is not of');
  });

  it('of more than was paid, or a second time', async () => {
    const payment_intent = await paidIntent();
    expect(await errorOf(at.stripe.refunds.create({ payment_intent, amount: 301 }))).toMatchObject({ param: 'amount', message: expect.stringContaining('greater than unrefunded') });
    await at.stripe.refunds.create({ payment_intent });
    expect(await errorOf(at.stripe.refunds.create({ payment_intent }))).toMatchObject({ code: 'charge_already_refunded' });
  });

  it('of a charge that failed', async () => {
    const { id } = await subscribed();
    const { invoice } = await at.customer.renew(id, { paid: false });
    const { data } = await at.stripe.invoicePayments.list({ invoice: invoice!.id });
    expect((await errorOf(at.stripe.refunds.create({ payment_intent: data[0]!.payment.payment_intent as string }))).message).toContain('has failed');
  });
});

describe('a read that Stripe refuses', () => {
  it('of an id it does not have', async () => {
    expect(await errorOf(at.stripe.subscriptions.retrieve('sub_nope'))).toMatchObject({ status: 404, code: 'resource_missing', message: "No such subscription: 'sub_nope'" });
  });

  it('after an object it does not have', async () => {
    expect(await errorOf(at.stripe.prices.list({ starting_after: 'price_nope' }))).toMatchObject({ code: 'resource_missing', param: 'starting_after' });
  });

  it('with an `expand` that does not fit', async () => {
    const { id } = await subscribed();
    const expand = (field: string) => errorOf(at.stripe.subscriptions.retrieve(id, { expand: [field] }));
    expect((await expand('latest_invoice.payment_intent')).message).toContain('cannot be expanded (latest_invoice.payment_intent)');
    expect((await expand('status')).message).toContain('cannot be expanded (status)');
    expect((await expand('latest_invoice.payments.data.payment.payment_intent')).message).toContain('4 levels');
    // What a path only goes through is no field to expand, and neither is what every object in JavaScript has.
    for (const field of ['items', 'items.data', 'data.customer', 'constructor', 'customer.constructor.name']) {
      expect(await expand(field), field).toMatchObject({ status: 400, param: 'expand' });
    }
  });

  it('with an `expand` that does not fit, also when there is nothing to expand', async () => {
    expect(await errorOf(at.stripe.invoices.list({ customer: 'cus_nobody', expand: ['data.nope'] }))).toMatchObject({ status: 400, param: 'expand' });
  });
});

describe('a call that is refused for its `expand`', () => {
  // The refusal used to come after the change.
  const expand = ['nope'];
  const refused = { status: 400, param: 'expand' };

  it('has refunded nothing', async () => {
    const { payment_intent } = await at.customer.pay((await checkout('price_pack', { mode: 'payment' })).id);
    expect(await errorOf(at.stripe.refunds.create({ payment_intent: payment_intent!, expand }))).toMatchObject(refused);
    const intent = await at.stripe.paymentIntents.retrieve(payment_intent!, { expand: ['latest_charge'] });
    expect(intent.latest_charge).toMatchObject({ amount_refunded: 0 });
  });

  it('has neither changed nor cancelled a subscription', async () => {
    const { id } = await subscribed();
    const before = await at.stripe.subscriptions.retrieve(id);
    expect(await errorOf(at.stripe.subscriptions.update(id, { cancel_at_period_end: true, metadata: { a: '1' }, expand }))).toMatchObject(refused);
    expect(await errorOf(at.stripe.subscriptions.cancel(id, { expand }))).toMatchObject(refused);
    expect(await at.stripe.subscriptions.retrieve(id)).toEqual(before);
  });

  it('has expired no checkout', async () => {
    const { id } = await checkout('price_basic');
    expect(await errorOf(at.stripe.checkout.sessions.expire(id, { expand }))).toMatchObject(refused);
    expect((await at.stripe.checkout.sessions.retrieve(id)).status).toBe('open');
  });

  it('keeps no answer for its idempotency key', async () => {
    const { payment_intent } = await at.customer.pay((await checkout('price_pack', { mode: 'payment' })).id);
    const refund = (more: object) => at.stripe.refunds.create({ payment_intent: payment_intent!, ...more }, { idempotencyKey: 'after a mistake' });
    expect(await errorOf(refund({ expand }))).toMatchObject(refused);
    expect((await refund({})).amount).toBe(300);
  });
});

describe('a caller that Stripe refuses', () => {
  it('without a key', async () => {
    expect(await raw('GET', '/v1/prices', undefined, { authorization: '' })).toMatchObject({ status: 401, error: { message: 'You did not provide an API key.' } });
  });

  // Every form in Stripe's documentation but the two of an account's secret test keys.
  it.each(['sk_live_x', 'rk_live_x', 'pk_live_x', 'sk_org_live_x', 'sk_org_test_x', 'pk_test_x', 'whsec_x', 'live', 'sk_test_', 'x_sk_test_x'])('with %s for a key', async (key) => {
    const refused = { type: 'StripeAuthenticationError', status: 401, message: expect.stringContaining('This is no test key') };
    expect(await errorOf(sdk(at.fake.url, key).prices.list())).toMatchObject(refused);
    // Not even when somebody starts it with that one.
    const strict = await startStripeFake({ prices: PRICES, key });
    expect(await errorOf(sdk(strict.url, key).prices.list())).toMatchObject(refused);
    await strict.close();
  });

  it('but not with a test key', async () => {
    for (const key of ['sk_test_x', 'rk_test_x']) expect((await sdk(at.fake.url, key).prices.list()).data).toHaveLength(PRICES.length);
  });

  it('with another key than the one it was given', async () => {
    const strict = await startStripeFake({ prices: PRICES, key: 'sk_test_mine' });
    expect((await sdk(strict.url, 'sk_test_mine').prices.list()).data).toHaveLength(PRICES.length);
    expect((await errorOf(sdk(strict.url).prices.list())).message).toBe('Invalid API Key provided');
    await strict.close();
  });

  it('with a body in JSON', async () => {
    const answer = await raw('POST', '/v1/refunds', '{"amount":5}', { 'content-type': 'application/json' });
    expect(answer).toMatchObject({ status: 400, error: { message: 'Invalid request: the API takes a form-encoded body' } });
  });

  it('with an idempotency key used for something else, or too long a one', async () => {
    const create = (reference: string, idempotencyKey: string) => at.stripe.checkout.sessions.create({ ...SESSION, client_reference_id: reference }, { idempotencyKey });
    await create('u1', 'the key');
    expect(await errorOf(create('u2', 'the key'))).toMatchObject({ type: 'StripeIdempotencyError', status: 400 });
    expect((await errorOf(create('u1', 'k'.repeat(256)))).message).toContain('255 characters');
  });
});

describe('what this stand-in cannot do', () => {
  // Never a success, never `resource_missing`, which an app may take for "it is
  // gone", and no 5xx, which the SDK would try again.
  const unsupported = { type: 'StripeInvalidRequestError', status: 400, code: 'e2e_kit_unsupported' };

  it('is refused as a call', async () => {
    expect(await errorOf(at.stripe.customers.create({ email: 'a@example.com' }))).toMatchObject({ ...unsupported, message: 'The stand-in for Stripe does not support POST /v1/customers' });
    expect(await errorOf(at.stripe.subscriptions.list())).toMatchObject(unsupported);
    expect(await errorOf(at.stripe.subscriptionSchedules.create({ from_subscription: 'sub_1' }))).toMatchObject(unsupported);
  });

  it('is refused for an old API version, whose objects differ', async () => {
    const old = sdk(at.fake.url, 'sk_test_e2e', { apiVersion: '2024-06-20' as never });
    expect(await errorOf(old.prices.list())).toMatchObject({ ...unsupported, message: expect.stringContaining('The oldest is 2025-03-31') });
  });

  it.each<[string, object]>([
    ['Managed Payments', { managed_payments: { enabled: true } }],
    ['another way to pay than a card', { payment_method_types: ['card', 'sepa_debit'] }],
    ['a one-time price beside a subscription', { line_items: ['price_basic', 'price_pack'].map((price) => ({ price, quantity: 1 })) }],
  ])('is refused in a checkout: %s', async (_what, change) => {
    expect(await errorOf(at.stripe.checkout.sessions.create({ ...SESSION, ...change }))).toMatchObject(unsupported);
  });

  it.each<[string, (item: string) => Stripe.SubscriptionUpdateParams]>([
    ['a payment to be confirmed', () => ({ payment_behavior: 'default_incomplete' })],
    ['new items and a trial at once', (id) => ({ items: [{ id, price: 'price_basic' }], trial_end: seconds() + DAY, proration_behavior: 'none' })],
    ['several items at once', (id) => ({ items: [{ id, price: 'price_basic' }, { id, quantity: 2 }], proration_behavior: 'none' })],
    ['a price added beside the one there is', () => ({ items: [{ price: 'price_basic' }], proration_behavior: 'none' })],
    ['another interval', (id) => ({ items: [{ id, price: 'price_pro_year' }], proration_behavior: 'none' })],
    ['a quarter for a month', (id) => ({ items: [{ id, price: 'price_quarter' }], proration_behavior: 'none' })],
    ['prorations by default', (id) => ({ items: [{ id, quantity: 2 }] })],
    ['prorations on the next invoice', (id) => ({ items: [{ id, quantity: 2 }], proration_behavior: 'create_prorations' })],
    ['credit for a cheaper price', (id) => ({ items: [{ id, price: 'price_basic' }], proration_behavior: 'always_invoice' })],
    ['a trial with prorations', () => ({ trial_end: seconds() + DAY })],
  ])('is refused in an update: %s', async (_what, params) => {
    const { id, item } = await subscribed('price_pro');
    const before = await at.stripe.subscriptions.retrieve(id);
    expect(await errorOf(at.stripe.subscriptions.update(id, params(item.id)))).toMatchObject(unsupported);
    expect(await at.stripe.subscriptions.retrieve(id)).toEqual(before);
  });

  it.each<[string, Stripe.SubscriptionCancelParams]>([
    ['a last invoice', { invoice_now: true }],
    ['a proration', { prorate: true }],
  ])('is refused in a cancellation: %s', async (_what, params) => {
    const { id } = await subscribed();
    expect(await errorOf(at.stripe.subscriptions.cancel(id, params))).toMatchObject(unsupported);
    expect((await at.stripe.subscriptions.retrieve(id)).status).toBe('active');
  });
});

it('keeps what it refused for the test, for an app that catches the error', async () => {
  await errorOf(at.stripe.customers.del('cus_1'));
  expect((await at.customer.refused()).at(-1)).toEqual({
    method: 'DELETE',
    path: '/v1/customers/cus_1',
    status: 400,
    message: 'The stand-in for Stripe does not support DELETE /v1/customers/cus_1',
  });
});
