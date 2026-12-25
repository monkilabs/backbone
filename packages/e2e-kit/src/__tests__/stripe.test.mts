import type Stripe from 'stripe';
import { describe, expect, it } from 'vitest';
import { startStripeFake, stripeFake, successUrl } from '../index.js';
import { quiet } from './quiet.mjs';
import { PRICES, sdk, setUp } from './stripe-setup.mjs';

// What an app sees, through Stripe's own SDK.

quiet();
const { at, urls, checkout, subscribed } = setUp();
const DAY = 86_400;
const seconds = () => Math.floor(Date.now() / 1000);

describe('prices', () => {
  it('are found by lookup key, with their other currencies only when asked', async () => {
    const { data } = await at.stripe.prices.list({ lookup_keys: ['pro', 'pack'], active: true });
    expect(data.map((price) => [price.id, price.type, price.unit_amount, price.currency, price.recurring?.interval])).toEqual([
      ['price_pack', 'one_time', 300, 'eur', undefined],
      ['price_pro', 'recurring', 1900, 'eur', 'month'],
    ]);
    expect(data[0]).not.toHaveProperty('currency_options');
    const pro = await at.stripe.prices.retrieve('price_pro', { expand: ['currency_options'] });
    expect(pro.currency_options!['usd']!.unit_amount).toBe(2000);
    const listed = await at.stripe.prices.list({ lookup_keys: ['pro'], expand: ['data.currency_options'] });
    expect(listed.data[0]!.currency_options!['eur']!.unit_amount).toBe(1900);
  });

  it('are listed by page, newest first', async () => {
    const all: string[] = [];
    for await (const price of at.stripe.prices.list({ limit: 2 })) all.push(price.id);
    expect(all).toEqual(PRICES.map((price) => price.id ?? `price_${price.lookupKey}`).reverse());
    const { data } = await at.stripe.prices.list({ type: 'one_time', active: false, currency: 'eur' });
    expect(data.map((price) => price.id)).toEqual(['price_old']);
  });

  it('come from a list without a mistake in it', async () => {
    const start = (...prices: unknown[]) => startStripeFake({ prices: prices as never }).then((fake) => fake.close());
    const price = { lookupKey: 'a', amounts: { eur: 1 } };
    await expect(startStripeFake({ prices: {} as never })).rejects.toThrow('The prices must be a list');
    await expect(start('a')).rejects.toThrow('Price 1: is not an object');
    await expect(start({ ...price, lookup_key: 'a' })).rejects.toThrow('Price 1: has no lookup_key');
    await expect(start({ amounts: { eur: 1 } })).rejects.toThrow('needs an id or a lookupKey');
    await expect(start(price, price)).rejects.toThrow('Price 2: price_a is there twice');
    await expect(start(price, { ...price, id: 'other' })).rejects.toThrow('the lookupKey a is there twice');
    await expect(start({ lookupKey: 'a' })).rejects.toThrow('needs amounts');
    await expect(start({ ...price, amounts: { EUR: 1 } })).rejects.toThrow('EUR: 1 is not');
    await expect(start({ ...price, amounts: { eur: 9.5 } })).rejects.toThrow('eur: 9.5 is not');
    await expect(start({ ...price, interval: 'monthly' })).rejects.toThrow('interval must be one of');
    await expect(start({ ...price, interval: 'month', intervalCount: 0 })).rejects.toThrow('intervalCount must be');
  });
});

describe('a checkout', () => {
  it('sells a subscription: a customer, a paid invoice and its payment', async () => {
    const metadata = { userId: 'u1' };
    const session = await checkout('price_pro', {
      currency: 'usd',
      client_reference_id: 'u1',
      customer_email: 'eva@example.com',
      locale: 'cs',
      metadata,
      subscription_data: { metadata, description: 'Pro' },
      consent_collection: { terms_of_service: 'required' },
      custom_text: { terms_of_service_acceptance: { message: 'I agree' } },
      billing_address_collection: 'required',
      allow_promotion_codes: true,
    });
    expect(session).toMatchObject({ status: 'open', payment_status: 'unpaid', amount_total: 2000, currency: 'usd', customer: null, subscription: null, metadata });
    expect(session.url).toBe(`${at.fake.url}/checkout/${session.id}`);
    expect(session.expires_at - session.created).toBe(DAY);

    const paid = await at.customer.pay(session.id);
    expect(paid).toMatchObject({
      status: 'complete',
      payment_status: 'paid',
      url: null,
      consent: { terms_of_service: 'accepted' },
      customer_details: { email: 'eva@example.com' },
      client_reference_id: 'u1',
    });
    const subscription = await at.stripe.subscriptions.retrieve(paid.subscription!, {
      expand: ['customer.invoice_settings.default_payment_method', 'latest_invoice.payments'],
    });
    expect(subscription).toMatchObject({ status: 'active', metadata, description: 'Pro', currency: 'usd', cancel_at_period_end: false });
    const customer = subscription.customer as Stripe.Customer;
    expect(customer).toMatchObject({ id: paid.customer, email: 'eva@example.com' });
    expect((customer.invoice_settings.default_payment_method as Stripe.PaymentMethod).card!.last4).toBe('4242');
    const invoice = subscription.latest_invoice as Stripe.Invoice;
    expect(invoice).toMatchObject({ id: paid.invoice, status: 'paid', billing_reason: 'subscription_create', total: 2000, currency: 'usd' });
    expect(invoice.parent!.subscription_details).toEqual({ metadata, subscription: subscription.id });
    expect(invoice.lines.data[0]).toMatchObject({ amount: 2000, pricing: { price_details: { price: 'price_pro' } } });
    const payment_intent = invoice.payments!.data[0]!.payment.payment_intent as string;
    const { data: payments } = await at.stripe.invoicePayments.list({
      payment: { type: 'payment_intent', payment_intent },
      status: 'paid',
      expand: ['data.payment.payment_intent'],
    });
    expect(payments).toMatchObject([
      { invoice: invoice.id, payment: { payment_intent: { id: payment_intent, amount: 2000, currency: 'usd', status: 'succeeded', customer: customer.id } } },
    ]);
  });

  it('sells something once: a payment, and no customer', async () => {
    const session = await checkout('price_pack', {
      mode: 'payment',
      line_items: [{ price: 'price_pack', quantity: 3 }],
      payment_intent_data: { description: 'Three packs', metadata: { order: 'o1' } },
      payment_method_types: ['card'],
    });
    await at.customer.pay(session.id);
    const paid = await at.stripe.checkout.sessions.retrieve(session.id, { expand: ['payment_intent.latest_charge'] });
    expect(paid).toMatchObject({ customer: null, subscription: null, invoice: null, amount_total: 900 });
    const intent = paid.payment_intent as Stripe.PaymentIntent;
    expect(intent).toMatchObject({ amount: 900, description: 'Three packs', metadata: { order: 'o1' } });
    expect(intent.latest_charge).toMatchObject({ amount: 900, paid: true, payment_intent: intent.id });
  });

  it('knows a customer it had before', async () => {
    const first = await subscribed('price_basic', { customer_email: 'again@example.com' });
    const session = await checkout('price_pack', { mode: 'payment', customer: first.customer });
    const paid = await at.customer.pay(session.id);
    expect(paid.customer).toBe(first.customer);
    expect(paid.customer_details!.email).toBe('again@example.com');
    expect((await at.stripe.paymentIntents.retrieve(paid.payment_intent!)).customer).toBe(first.customer);
  });

  it('is paid once, and not after it expired', async () => {
    const paid = await checkout('price_basic');
    await at.customer.pay(paid.id);
    await expect(at.customer.pay(paid.id)).rejects.toThrow('can be paid. This Checkout Session has a status of `complete`');
    const expired = await checkout('price_basic', { expires_at: seconds() + 3600 });
    expect(await at.stripe.checkout.sessions.expire(expired.id)).toMatchObject({ status: 'expired', url: null });
    await expect(at.customer.pay(expired.id)).rejects.toThrow('has a status of `expired`');
  });

  it('has a page a browser can land on', async () => {
    const session = await checkout('price_basic');
    // As at Stripe, the id is in the redirect only.
    expect(session.success_url).toContain('session={CHECKOUT_SESSION_ID}');
    expect(successUrl(session as { id: string; success_url: string })).toBe(`http://localhost:4200/thanks?session=${session.id}`);
    const page = await fetch(session.url!);
    expect(page.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(await page.text()).toContain(session.id);
    expect((await fetch(`${at.fake.url}/checkout/cs_other`)).status).toBe(401);
  });

  it('is found by the page the browser is on, whatever this machine is called', async () => {
    // Playwright's page, on its way from the app to `url`.
    const pageAt = (url: string) => ({
      url: () => url,
      waitForURL: async (fits: (url: URL) => boolean) => {
        if (fits(new URL('http://127.0.0.1:4200/checkout/cs_of_the_app'))) throw new Error('took the page of the app for that of Stripe');
        if (!fits(new URL(url))) throw new Error('timed out');
      },
    });
    const { customer } = await subscribed();
    const session = await checkout('price_basic');
    const portal = await at.stripe.billingPortal.sessions.create({ customer });
    for (const url of [at.fake.url, at.fake.url.replace('127.0.0.1', 'localhost')]) {
      expect((await stripeFake(url).checkoutOn(pageAt(session.url!))).id).toBe(session.id);
      expect((await stripeFake(url).portalOn(pageAt(portal.url))).id).toBe(portal.id);
      await expect(stripeFake(url).portalOn(pageAt(session.url!))).rejects.toThrow('timed out');
    }
  });

  it('sells up to 20 prices in one subscription', async () => {
    const line_items = Array.from({ length: 20 }, () => ({ price: 'price_basic', quantity: 1 }));
    expect((await checkout('price_basic', { line_items })).amount_total).toBe(20 * 900);
  });
});

describe('a subscription', () => {
  it('is cancelled to the end of its period, by the app or in the portal', async () => {
    const { id } = await subscribed();
    const cancelled = await at.stripe.subscriptions.update(id, { cancel_at_period_end: true, cancellation_details: { comment: 'moving', feedback: 'unused' } });
    const end = cancelled.items.data[0]!.current_period_end;
    expect(cancelled).toMatchObject({ status: 'active', cancel_at_period_end: true, cancel_at: end });
    expect(cancelled.cancellation_details).toMatchObject({ comment: 'moving', feedback: 'unused', reason: 'cancellation_requested' });
    expect(cancelled.canceled_at).toBeGreaterThan(0);
    expect(await at.customer.cancelAtPeriodEnd(id, false)).toMatchObject({ cancel_at_period_end: false, cancel_at: null, canceled_at: null });
    await at.customer.cancelAtPeriodEnd(id);
    const { subscription, invoice } = await at.customer.renew(id);
    expect(subscription).toMatchObject({ status: 'canceled', cancellation_details: { reason: 'cancellation_requested' } });
    expect(subscription.ended_at).toBeGreaterThan(0);
    expect(invoice).toBeNull();
  });

  it('ends at once when the app cancels it now', async () => {
    const { id } = await subscribed();
    expect(await at.stripe.subscriptions.cancel(id, { cancellation_details: { comment: 'refunded' } })).toMatchObject({
      status: 'canceled',
      cancellation_details: { comment: 'refunded', reason: 'cancellation_requested' },
    });
    // What Stripe still takes afterwards.
    expect((await at.stripe.subscriptions.update(id, { metadata: { refund: 're_1' } })).metadata).toEqual({ refund: 're_1' });
  });

  it('renews, a period later each time, with an invoice', async () => {
    const { id, item } = await subscribed();
    const { subscription, invoice } = await at.customer.renew(id);
    expect(subscription.status).toBe('active');
    expect(subscription.items.data[0]!.current_period_start).toBe(item.current_period_end);
    expect(subscription.items.data[0]!.current_period_end).toBeGreaterThan(item.current_period_end + 27 * DAY);
    expect(invoice).toMatchObject({ status: 'paid', billing_reason: 'subscription_cycle', total: 900, auto_advance: false, next_payment_attempt: null });
    const { data } = await at.stripe.invoices.list({ subscription: id });
    expect(data.map((one) => one.billing_reason)).toEqual(['subscription_cycle', 'subscription_create']);
  });

  it('is past due when the card is declined, until the invoice is paid', async () => {
    const { id, customer } = await subscribed();
    const { subscription, invoice } = await at.customer.renew(id, { paid: false });
    expect(subscription.status).toBe('past_due');
    expect(invoice).toMatchObject({ status: 'open', amount_remaining: 900, amount_paid: 0, auto_advance: true });
    expect(invoice!.next_payment_attempt).toBeGreaterThan(seconds());
    const { data } = await at.stripe.invoices.list({ customer, status: 'open', expand: ['data.payments'] });
    expect(data.map((one) => one.id)).toEqual([invoice!.id]);
    const intent = await at.stripe.paymentIntents.retrieve(data[0]!.payments!.data[0]!.payment.payment_intent as string);
    expect(intent).toMatchObject({ status: 'requires_payment_method', payment_method: null, amount_received: 0 });
    expect(await at.stripe.charges.retrieve(intent.latest_charge as string)).toMatchObject({ paid: false, status: 'failed', failure_code: 'card_declined' });

    const settled = await at.customer.payInvoice(invoice!.id);
    expect(settled).toMatchObject({ subscription: { status: 'active' }, invoice: { status: 'paid', amount_remaining: 0, attempt_count: 2, auto_advance: false, next_payment_attempt: null } });
    const succeeded = await at.stripe.paymentIntents.retrieve(intent.id, { expand: ['latest_charge', 'payment_method'] });
    expect(succeeded).toMatchObject({ status: 'succeeded', amount_received: 900, latest_charge: { paid: true }, payment_method: { object: 'payment_method' } });
    await expect(at.customer.payInvoice(invoice!.id)).rejects.toThrow('already paid');
  });

  it('ends when nobody pays', async () => {
    const { id } = await subscribed();
    const { invoice } = await at.customer.renew(id, { paid: false });
    await expect(at.customer.renew(id)).rejects.toThrow('that is past_due does not renew');
    expect(await at.customer.end(id, 'unpaid')).toMatchObject({ status: 'unpaid', ended_at: null });
    // Stripe tries the card no more, and the invoice stays open.
    expect(await at.stripe.invoices.retrieve(invoice!.id)).toMatchObject({ status: 'open', auto_advance: false, next_payment_attempt: null });
    expect(await at.customer.end(id)).toMatchObject({ status: 'canceled', cancellation_details: { reason: 'payment_failed' } });
    await expect(at.customer.end(id)).rejects.toThrow('already canceled');
    await expect(at.customer.cancelAtPeriodEnd(id)).rejects.toThrow('already canceled');
  });

  it('changes to a dearer price and invoices the difference', async () => {
    const { id, item } = await subscribed();
    const updated = await at.stripe.subscriptions.update(id, {
      items: [{ id: item.id, price: 'price_pro' }],
      proration_behavior: 'always_invoice',
      payment_behavior: 'pending_if_incomplete',
      expand: ['latest_invoice'],
    });
    expect(updated.items.data[0]).toMatchObject({ id: item.id, price: { id: 'price_pro' } });
    expect(updated.items.data[0]!.current_period_end).toBe(item.current_period_end);
    const invoice = updated.latest_invoice as Stripe.Invoice;
    expect(invoice).toMatchObject({ billing_reason: 'subscription_update', status: 'paid', total: 1000 });
    expect(invoice.lines.data.map((line) => [line.amount, line.pricing!.price_details!.price])).toEqual([
      [-900, 'price_basic'],
      [1900, 'price_pro'],
    ]);
  });

  it('changes price without an invoice', async () => {
    const { id, item } = await subscribed('price_pro');
    const before = (await at.stripe.subscriptions.retrieve(id)).latest_invoice;
    const updated = await at.stripe.subscriptions.update(id, { items: [{ id: item.id, price: 'price_basic', quantity: 2 }], proration_behavior: 'none' });
    expect(updated).toMatchObject({ latest_invoice: before, items: { data: [{ price: { id: 'price_basic' }, quantity: 2 }] } });
  });

  it('moves its renewal with a trial, for free months', async () => {
    const { id } = await subscribed();
    const trialEnd = seconds() + 60 * DAY;
    const updated = await at.stripe.subscriptions.update(id, { trial_end: trialEnd, proration_behavior: 'none', expand: ['latest_invoice'] });
    expect(updated).toMatchObject({ status: 'trialing', trial_end: trialEnd, billing_cycle_anchor: trialEnd });
    expect(updated.items.data[0]!.current_period_end).toBe(trialEnd);
    expect(updated.latest_invoice).toMatchObject({ total: 0, status: 'paid' });
    const { subscription, invoice } = await at.customer.renew(id);
    expect(subscription).toMatchObject({ status: 'active' });
    expect(invoice).toMatchObject({ total: 900, status: 'paid' });
  });

  it('merges metadata, and an empty value takes a key off', async () => {
    const { id } = await subscribed('price_basic', { subscription_data: { metadata: { a: '1', b: '2' } } });
    expect((await at.stripe.subscriptions.update(id, { metadata: { b: '', c: '3' } })).metadata).toEqual({ a: '1', c: '3' });
  });
});

describe('an invoice', () => {
  it('has a number of its own, a page, and who paid it', async () => {
    const { id } = await subscribed('price_basic', { customer_email: 'eva@example.com' });
    await at.customer.renew(id);
    const { data } = await at.stripe.invoices.list({ subscription: id });
    expect(new Set(data.map((one) => one.number)).size).toBe(2);
    for (const { number, invoice_pdf, hosted_invoice_url } of data) {
      expect(number).toMatch(/^[0-9A-F]{8}-\d{4}$/);
      for (const page of [invoice_pdf, hosted_invoice_url]) expect((await fetch(page!)).status).toBe(200);
    }
    const { data: payments } = await at.stripe.invoicePayments.list({ invoice: data[0]!.id! });
    const intent = await at.stripe.paymentIntents.retrieve(payments[0]!.payment.payment_intent as string, { expand: ['latest_charge'] });
    expect((intent.latest_charge as Stripe.Charge).billing_details.email).toBe('eva@example.com');
  });
});

describe('the billing portal', () => {
  it('opens for a customer, also at the cancellation', async () => {
    const { id, customer } = await subscribed();
    const plain = await at.stripe.billingPortal.sessions.create({ customer, return_url: 'http://localhost:4200/account', locale: 'cs' });
    expect(plain).toMatchObject({ customer, flow: null, return_url: 'http://localhost:4200/account', locale: 'cs' });
    expect(plain.url).toBe(`${at.fake.url}/portal/${plain.id}`);
    const cancel = await at.stripe.billingPortal.sessions.create({
      customer,
      flow_data: {
        type: 'subscription_cancel',
        subscription_cancel: { subscription: id },
        after_completion: { type: 'redirect', redirect: { return_url: 'http://localhost:4200/bye' } },
      },
    });
    expect(cancel.flow).toMatchObject({
      type: 'subscription_cancel',
      subscription_cancel: { subscription: id },
      after_completion: { type: 'redirect', redirect: { return_url: 'http://localhost:4200/bye' } },
    });
  });
});

describe('a refund', () => {
  it('gives back a part, then the rest', async () => {
    const { session } = await subscribed();
    const { data } = await at.stripe.invoicePayments.list({ invoice: session.invoice! });
    const payment_intent = data[0]!.payment.payment_intent as string;
    const part = await at.stripe.refunds.create({ payment_intent, amount: 400, reason: 'requested_by_customer', metadata: { by: 'support' }, expand: ['charge'] });
    expect(part).toMatchObject({ amount: 400, status: 'succeeded', metadata: { by: 'support' }, charge: { amount_refunded: 400, refunded: false } });
    const rest = await at.stripe.refunds.create({ charge: (part.charge as Stripe.Charge).id });
    expect(rest).toMatchObject({ amount: 500, payment_intent });
    expect(await at.stripe.refunds.retrieve(rest.id)).toEqual(rest);
    expect(await at.stripe.charges.retrieve((part.charge as Stripe.Charge).id)).toMatchObject({ amount_refunded: 900, refunded: true });
  });
});

describe('an idempotency key', () => {
  it('gets the first answer again, a refusal too', async () => {
    const create = () => at.stripe.checkout.sessions.create({ mode: 'payment', line_items: [{ price: 'price_pack', quantity: 1 }], ...urls }, { idempotencyKey: 'once' });
    const first = await create();
    const again = await create();
    expect(again.id).toBe(first.id);
    expect(again.lastResponse.headers['idempotent-replayed']).toBe('true');

    const { session } = await subscribed();
    const { data } = await at.stripe.invoicePayments.list({ invoice: session.invoice! });
    const payment_intent = data[0]!.payment.payment_intent as string;
    const tooMuch = () => at.stripe.refunds.create({ payment_intent, amount: 5000 }, { idempotencyKey: 'too much' }).catch((error: Error) => error.message);
    const refused = await tooMuch();
    expect(await tooMuch()).toBe(refused);
    // The refusal was kept: the same call under a new key is answered afresh.
    expect((await at.customer.refused()).filter((one) => one.message.includes('5000'))).toHaveLength(2);
  });
});

it('answers the SDK pinned to another version since the shapes changed', async () => {
  const pinned = sdk(at.fake.url, 'sk_test_e2e', { apiVersion: '2025-03-31.basil' as never });
  expect((await pinned.prices.retrieve('price_pro')).id).toBe('price_pro');
});
