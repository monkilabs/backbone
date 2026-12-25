import { createHmac } from 'node:crypto';
import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Fake, type RevenueCatEvents, type RevenueCatEventType, revenueCatFake, revenueCatWebhook, startRevenueCatFake } from '../index.js';
import { quiet } from './quiet.mjs';

quiet();

let fake: Fake;
beforeAll(async () => {
  fake = await startRevenueCatFake();
});
afterAll(() => fake.close());

type Answer = { status: number; body: { code?: number; message?: string; subscriber?: Record<string, unknown>; deleted?: boolean } };
async function ask(method: string, path: string, authorization = 'Bearer sk_e2e', url = fake.url): Promise<Answer> {
  const response = await fetch(`${url}${path}`, { method, headers: authorization ? { authorization } : {} });
  return { status: response.status, body: (await response.json()) as Answer['body'] };
}

describe('the stand-in for RevenueCat', () => {
  it('makes a customer nobody knew, as RevenueCat does', async () => {
    expect(await ask('GET', '/v1/subscribers/new%2Fone')).toMatchObject({
      status: 201,
      body: { subscriber: { original_app_user_id: 'new/one', subscriptions: {}, non_subscriptions: {}, entitlements: {} } },
    });
    expect((await ask('GET', '/v1/subscribers/new%2Fone')).status).toBe(200);
  });

  it('shows what a store sold, and what became of it', async () => {
    const store = revenueCatFake(fake.url);
    const price = { amount: 9.99, currency: 'EUR' };
    const sale = await store.sell('u1', { productId: 'monthly', price });
    await store.set('u1', { entitlements: { all: { product_identifier: 'monthly', purchase_date: sale.subscription.purchase_date, expires_date: null, grace_period_expires_date: null } } });
    const refunded = await store.change('u1', sale, { refunded_at: '2027-01-02T00:00:00Z' });
    await store.sell('u1', { productId: 'yearly', price, store: 'play_store', is_sandbox: true });
    const { body } = await ask('GET', '/v1/subscribers/u1');
    expect(body.subscriber!['subscriptions']).toMatchObject({
      monthly: { ...refunded.subscription, store: 'app_store', price, refunded_at: '2027-01-02T00:00:00Z' },
      yearly: { store: 'play_store', is_sandbox: true, refunded_at: null },
    });
    expect(body.subscriber!['entitlements']).toHaveProperty('all');
    expect(await store.reads('u1')).toBe(1);
    expect(await store.reads('u2')).toBe(0);
  });

  it('deletes a customer once, and still knows how often the app read them', async () => {
    const store = revenueCatFake(fake.url);
    await ask('GET', '/v1/subscribers/gone');
    expect(await ask('DELETE', '/v1/subscribers/gone')).toMatchObject({ status: 200, body: { deleted: true } });
    expect(await ask('DELETE', '/v1/subscribers/gone')).toMatchObject({ status: 404, body: { code: 7259 } });
    expect(await store.reads('gone')).toBe(1);
  });

  it('refuses a caller without a key, or with one that looks real', async () => {
    expect(await ask('GET', '/v1/subscribers/u1', '')).toMatchObject({ status: 401, body: { code: 7225 } });
    expect(await ask('GET', '/v1/subscribers/u1', `Bearer sk_${'a'.repeat(28)}`)).toMatchObject({
      status: 401,
      body: { message: expect.stringContaining('looks like a real secret key') },
    });
    const real = `sk_${'a'.repeat(28)}`;
    const careless = await startRevenueCatFake({ key: real });
    expect((await ask('GET', '/v1/subscribers/u1', `Bearer ${real}`, careless.url)).status).toBe(401);
    await careless.close();
    const strict = await startRevenueCatFake({ key: 'sk_mine' });
    expect((await ask('GET', '/v1/subscribers/u1', 'Bearer sk_mine', strict.url)).status).toBe(201);
    expect((await ask('GET', '/v1/subscribers/u1', 'Bearer sk_other', strict.url)).status).toBe(401);
    await strict.close();
  });

  it('answers any other call with an error an app cannot take for "no such customer"', async () => {
    for (const [method, path] of [['POST', '/v1/receipts'], ['GET', '/v2/projects/p/customers/u1'], ['POST', '/v1/subscribers/u1']] as const) {
      expect(await ask(method, path)).toMatchObject({ status: 501, body: { message: expect.stringContaining('has only GET and DELETE /v1/subscribers/{id}') } });
    }
    expect((await revenueCatFake(fake.url).refused()).at(-1)).toMatchObject({ method: 'POST', path: '/v1/subscribers/u1', status: 501 });
  });

  it('refuses, from a test, a part no customer has', async () => {
    await expect(revenueCatFake(fake.url).set('u1', { subscription: {} } as never)).rejects.toThrow('a customer has no subscription, only subscriptions, non_subscriptions, entitlements');
  });
});

describe('the events of RevenueCat', () => {
  let url: string;
  let got: { headers: IncomingMessage['headers']; body: string }[] = [];
  const app = createServer((req, res) => {
    let body = '';
    req.setEncoding('utf8').on('data', (chunk: string) => (body += chunk));
    req.on('end', () => {
      got.push({ headers: req.headers, body });
      res.writeHead(req.url === '/created' ? 201 : req.headers.authorization === 'Bearer hook' ? 200 : 401).end();
    });
  });
  beforeAll(async () => {
    await new Promise<void>((resolve) => app.listen(0, '127.0.0.1', resolve));
    url = `http://127.0.0.1:${(app.address() as AddressInfo).port}/rc`;
  });
  afterAll(() => void app.close());

  it('say what was sold, with the signature of the raw body', async () => {
    const sale = await revenueCatFake(fake.url).sell('u3', { productId: 'monthly', price: { amount: 9.99, currency: 'EUR' } });
    const webhook = revenueCatWebhook({ url, authorization: 'Bearer hook', secret: 'signing' });
    const { id } = await webhook.send('INITIAL_PURCHASE', { appUserId: 'u3', sale }, { fields: { entitlement_ids: ['pro'] } });
    const { headers, body } = got.at(-1)!;
    expect(JSON.parse(body)).toMatchObject({
      api_version: '1.0',
      event: {
        id,
        type: 'INITIAL_PURCHASE',
        app_user_id: 'u3',
        aliases: ['u3'],
        product_id: 'monthly',
        store: 'APP_STORE',
        environment: 'PRODUCTION',
        period_type: 'NORMAL',
        currency: 'EUR',
        price_in_purchased_currency: 9.99,
        transaction_id: sale.subscription.store_transaction_id,
        expiration_at_ms: Date.parse(sale.subscription.expires_date!),
        entitlement_ids: ['pro'],
      },
    });
    const [, t, v1] = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(headers['x-revenuecat-webhook-signature'] as string)!;
    expect(v1).toBe(createHmac('sha256', 'signing').update(`${t}.${body}`).digest('hex'));
    await webhook.send('INITIAL_PURCHASE', { appUserId: 'u3', sale }, { id });
    expect((JSON.parse(got.at(-1)!.body) as { event: { id: string } }).event.id).toBe(id);
  });

  // From RevenueCat's reference: the groups of fields, and which event has which.
  const COMMON = ['app_id', 'event_timestamp_ms', 'id', 'type'];
  const IDENTITY = ['aliases', 'app_user_id', 'original_app_user_id', 'subscriber_attributes'];
  const LIFECYCLE = [
    ...['country_code', 'entitlement_id', 'entitlement_ids', 'environment', 'expiration_at_ms', 'is_family_share', 'original_transaction_id', 'period_type'],
    ...['presented_offering_id', 'product_id', 'purchased_at_ms', 'transaction_id'],
    // "Sometimes", and in every sample of these events.
    ...['currency', 'price_in_purchased_currency', 'store'],
  ];
  const ABOUT_A_SALE = [...COMMON, ...IDENTITY, ...LIFECYCLE];
  const lastEvent = () => (JSON.parse(got.at(-1)!.body) as { event: Record<string, unknown> }).event;

  it.each<[RevenueCatEventType, object, string[], object]>([
    ['BILLING_ISSUE', {}, [...ABOUT_A_SALE, 'grace_period_expiration_at_ms'], { grace_period_expiration_at_ms: Date.parse('2027-01-03'), price_in_purchased_currency: 0 }],
    ['CANCELLATION', { reason: 'UNSUBSCRIBE' }, [...ABOUT_A_SALE, 'cancel_reason'], { cancel_reason: 'UNSUBSCRIBE', price_in_purchased_currency: 0 }],
    ['CANCELLATION', { reason: 'CUSTOMER_SUPPORT' }, [...ABOUT_A_SALE, 'cancel_reason'], { cancel_reason: 'CUSTOMER_SUPPORT', price_in_purchased_currency: -9.99 }],
    ['EXPIRATION', { reason: 'SUBSCRIPTION_PAUSED' }, [...ABOUT_A_SALE, 'expiration_reason'], { expiration_reason: 'SUBSCRIPTION_PAUSED', price_in_purchased_currency: 0 }],
    ['INITIAL_PURCHASE', {}, ABOUT_A_SALE, { price_in_purchased_currency: 9.99 }],
    ['NON_RENEWING_PURCHASE', {}, ABOUT_A_SALE, { price_in_purchased_currency: 9.99 }],
    ['PRODUCT_CHANGE', { newProductId: 'yearly' }, [...ABOUT_A_SALE, 'new_product_id'], { product_id: 'monthly', new_product_id: 'yearly', price_in_purchased_currency: 0 }],
    ['PRODUCT_CHANGE', {}, ABOUT_A_SALE, { price_in_purchased_currency: 0 }],
    ['REFUND_REVERSED', {}, ABOUT_A_SALE, { price_in_purchased_currency: 9.99 }],
    ['RENEWAL', {}, [...ABOUT_A_SALE, 'is_trial_conversion'], { is_trial_conversion: false, price_in_purchased_currency: 9.99 }],
    ['RENEWAL', { afterTrial: true }, [...ABOUT_A_SALE, 'is_trial_conversion'], { is_trial_conversion: true }],
    ['SUBSCRIPTION_EXTENDED', {}, ABOUT_A_SALE, { price_in_purchased_currency: 0 }],
    ['SUBSCRIPTION_PAUSED', {}, [...ABOUT_A_SALE, 'auto_resume_at_ms'], { auto_resume_at_ms: Date.parse('2027-02-01'), price_in_purchased_currency: 0 }],
    ['TEMPORARY_ENTITLEMENT_GRANT', {}, [...COMMON, 'app_user_id', 'store'], { app_user_id: 'u4', store: 'APP_STORE' }],
    ['TEST', {}, ABOUT_A_SALE, { product_id: 'test_product', environment: 'SANDBOX' }],
    ['TRANSFER', { from: ['u4'], to: ['u5'] }, [...COMMON, 'environment', 'store', 'transferred_from', 'transferred_to'], { transferred_from: ['u4'], transferred_to: ['u5'] }],
    ['UNCANCELLATION', {}, ABOUT_A_SALE, { price_in_purchased_currency: 0 }],
  ])('have the fields of the reference and no others: %s %j', async (type, about, fields, values) => {
    const sale = await revenueCatFake(fake.url).sell('u4', { productId: 'monthly', price: { amount: 9.99, currency: 'EUR' }, grace_period_expires_date: '2027-01-03', auto_resume_date: '2027-02-01' });
    await revenueCatWebhook({ url, authorization: 'Bearer hook' }).send(type, { appUserId: 'u4', sale, ...about } as unknown as RevenueCatEvents[typeof type]);
    expect(Object.keys(lastEvent()).sort()).toEqual([...fields].sort());
    expect(lastEvent()).toMatchObject({ type, ...values });
  });

  it('say 0 for a trial, keep the first transaction, and name no app for a gift', async () => {
    const store = revenueCatFake(fake.url);
    const webhook = revenueCatWebhook({ url, authorization: 'Bearer hook' });
    const price = { amount: 9.99, currency: 'EUR' };
    const trial = await store.sell('u6', { productId: 'monthly', price, period_type: 'trial' });
    await webhook.send('INITIAL_PURCHASE', { appUserId: 'u6', sale: trial });
    expect(lastEvent()).toMatchObject({ period_type: 'TRIAL', price_in_purchased_currency: 0 });
    const renewed = await store.change('u6', trial, { period_type: 'normal', store_transaction_id: 'second' });
    await webhook.send('RENEWAL', { appUserId: 'u6', sale: renewed, afterTrial: true });
    expect(lastEvent()).toMatchObject({ transaction_id: 'second', original_transaction_id: trial.subscription.store_transaction_id, price_in_purchased_currency: 9.99 });
    const gift = await store.sell('u6', { productId: 'gift', price: { amount: 0, currency: 'USD' }, store: 'promotional', period_type: 'promotional' });
    await webhook.send('NON_RENEWING_PURCHASE', { appUserId: 'u6', sale: gift });
    expect(lastEvent()).toMatchObject({ store: 'PROMOTIONAL' });
    expect(lastEvent()).not.toHaveProperty('app_id');
  });

  it('are not sent without what RevenueCat always says', async () => {
    const send = revenueCatWebhook({ url, authorization: 'Bearer hook' }).send as (type: string, about: object) => Promise<unknown>;
    const sale = await revenueCatFake(fake.url).sell('u7', { productId: 'monthly', price: { amount: 1, currency: 'EUR' } });
    const before = got.length;
    await expect(send('CANCELLATION', { appUserId: 'u7', sale })).rejects.toThrow('needs a reason, not undefined: BILLING_ERROR, ');
    await expect(send('CANCELLATION', { appUserId: 'u7', sale, reason: 'SUBSCRIPTION_PAUSED' })).rejects.toThrow('needs a reason, not SUBSCRIPTION_PAUSED');
    await expect(send('EXPIRATION', { appUserId: 'u7', sale, reason: 'expired' })).rejects.toThrow('needs a reason, not expired');
    await expect(send('RENEWAL', { appUserId: 'u7' })).rejects.toThrow('RENEWAL needs the sale it is about');
    await expect(send('RENEWAL', { sale })).rejects.toThrow('RENEWAL needs an appUserId');
    await expect(send('TRANSFER', { appUserId: 'u7' })).rejects.toThrow('needs `from` and `to`');
    await expect(send('TRANSFER', { from: ['u7'], to: [] })).rejects.toThrow('needs `from` and `to`');
    await expect(send('SUBSCRIBER_ALIAS', { appUserId: 'u7', sale })).rejects.toThrow('does not send SUBSCRIBER_ALIAS');
    expect(got).toHaveLength(before);
  });

  it('fail for any answer but 200, as at RevenueCat', async () => {
    const webhook = revenueCatWebhook({ url: url.replace('/rc', '/created'), authorization: 'Bearer hook' });
    await expect(webhook.send('TEST', { appUserId: 'u3' })).rejects.toThrow('The app answered 201 to TEST, not 200');
  });

  it('show that the app refuses a stranger', async () => {
    const webhook = revenueCatWebhook({ url, authorization: 'Bearer hook' });
    await expect(webhook.send('TEST', { appUserId: 'u3' }, { authorization: 'Bearer other' })).rejects.toThrow('The app answered 401 to TEST');
    expect((await webhook.send('TEST', { appUserId: 'u3' }, { authorization: 'Bearer other', expected: 401 })).status).toBe(401);
    expect(got.at(-1)!.headers).not.toHaveProperty('x-revenuecat-webhook-signature');
  });

  it('go to this machine only, and never without something to check them by', () => {
    expect(() => revenueCatWebhook({ url: 'https://app.example.com/rc', secret: 's' })).toThrow('must be on this machine');
    expect(() => revenueCatWebhook({ url })).toThrow('needs the Authorization value or the signing secret');
  });
});
