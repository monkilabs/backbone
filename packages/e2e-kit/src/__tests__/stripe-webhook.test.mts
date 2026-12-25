import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import Stripe from 'stripe';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { stripeSignature, stripeWebhook } from '../index.js';

// An app that checks an event as Stripe says to, with Stripe's own code.

const SECRET = 'whsec_e2e';
const stripe = new Stripe('sk_test_e2e');
let url: string;
let took: Stripe.Event[] = [];

const app = createServer((req, res) => {
  const chunks: Buffer[] = [];
  req.on('data', (chunk: Buffer) => chunks.push(chunk));
  req.on('end', () => {
    try {
      took.push(stripe.webhooks.constructEvent(Buffer.concat(chunks), req.headers['stripe-signature']!, SECRET));
      res.end('ok');
    } catch (error) {
      res.writeHead(400).end((error as Error).message);
    }
  });
});
beforeAll(async () => {
  await new Promise<void>((resolve) => app.listen(0, '127.0.0.1', resolve));
  url = `http://127.0.0.1:${(app.address() as AddressInfo).port}/webhook`;
});
afterAll(() => void app.close());
beforeEach(() => {
  took = [];
});

it('sends an event that the app takes for one of Stripe', async () => {
  const webhook = stripeWebhook({ url, secret: SECRET, apiVersion: '2026-08-26.dahlia' });
  const object = { id: 'sub_1', object: 'subscription', description: 'Příliš žluťoučký kůň' };
  const { id, status } = await webhook.send('customer.subscription.updated', object, { previousAttributes: { status: 'active' }, created: 1_800_000_000 });
  expect(status).toBe(200);
  expect(took).toEqual([
    {
      id,
      object: 'event',
      api_version: '2026-08-26.dahlia',
      created: 1_800_000_000,
      data: { object, previous_attributes: { status: 'active' } },
      livemode: false,
      pending_webhooks: 1,
      request: { id: null, idempotency_key: null },
      type: 'customer.subscription.updated',
    },
  ]);
  // The same event again, as Stripe delivers one now and then.
  await webhook.send('customer.subscription.updated', object, { id });
  expect(took[1]!.id).toBe(id);
  expect((await webhook.send('ping', {})).id).not.toBe(id);
});

it('shows that the app refuses a forged event, and an old one', async () => {
  const webhook = stripeWebhook({ url, secret: SECRET });
  const forged = await webhook.send('invoice.paid', {}, { secret: 'whsec_other', expected: 400 });
  expect(forged.body).toContain('No signatures found matching the expected signature');
  const old = await webhook.send('invoice.paid', {}, { signedAt: Math.floor(Date.now() / 1000) - 600, expected: 400 });
  expect(old.body).toContain('Timestamp outside the tolerance zone');
  expect(took).toEqual([]);
});

it('throws when the app does not answer as expected', async () => {
  const webhook = stripeWebhook({ url, secret: SECRET });
  await expect(webhook.send('invoice.paid', {}, { secret: 'whsec_other' })).rejects.toThrow('The app answered 400 to invoice.paid, not a 2xx: No signatures');
  await expect(webhook.send('invoice.paid', {}, { expected: 400 })).rejects.toThrow('The app answered 200 to invoice.paid, not 400: ok');
});

it('sends to this machine only, and never without a secret', () => {
  expect(() => stripeWebhook({ url: 'https://app.example.com/webhook', secret: SECRET })).toThrow("The app's Stripe webhook must be on this machine");
  expect(() => stripeWebhook({ url: undefined, secret: SECRET })).toThrow('has no address');
  expect(() => stripeWebhook({ url, secret: '' })).toThrow('has no signing secret');
});

it('signs a payload of your own', () => {
  const payload = '{"id":"evt_1","object":"event"}';
  expect(stripe.webhooks.constructEvent(payload, stripeSignature(payload, SECRET), SECRET).id).toBe('evt_1');
});
