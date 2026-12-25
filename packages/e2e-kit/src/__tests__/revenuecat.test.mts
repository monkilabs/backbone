import { createHmac } from 'node:crypto';
import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Fake, revenueCatFake, revenueCatWebhook, startRevenueCatFake } from '../index.js';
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
      res.writeHead(req.headers.authorization === 'Bearer hook' ? 200 : 401).end();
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
    const { id } = await webhook.send('CANCELLATION', { appUserId: 'u3', sale }, { fields: { cancel_reason: 'CUSTOMER_SUPPORT' } });
    const { headers, body } = got.at(-1)!;
    expect(JSON.parse(body)).toMatchObject({
      api_version: '1.0',
      event: {
        id,
        type: 'CANCELLATION',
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
        cancel_reason: 'CUSTOMER_SUPPORT',
      },
    });
    const [, t, v1] = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(headers['x-revenuecat-webhook-signature'] as string)!;
    expect(v1).toBe(createHmac('sha256', 'signing').update(`${t}.${body}`).digest('hex'));
    await webhook.send('CANCELLATION', { appUserId: 'u3', sale }, { id });
    expect((JSON.parse(got.at(-1)!.body) as { event: { id: string } }).event.id).toBe(id);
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
