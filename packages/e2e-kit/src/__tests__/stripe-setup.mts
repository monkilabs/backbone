import Stripe from 'stripe';
import { afterAll, beforeAll } from 'vitest';
import { type Fake, type PriceOption, startStripeFake, stripeFake, type StripeFake } from '../index.js';

export const PRICES: PriceOption[] = [
  { lookupKey: 'basic', amounts: { eur: 900, usd: 1000 }, interval: 'month' },
  { lookupKey: 'pro', amounts: { eur: 1900, usd: 2000 }, interval: 'month' },
  { lookupKey: 'pro_year', amounts: { eur: 19_000 }, interval: 'year' },
  { lookupKey: 'quarter', amounts: { eur: 2500 }, interval: 'month', intervalCount: 3 },
  { lookupKey: 'pack', amounts: { eur: 300, usd: 400 } },
  { id: 'price_old', amounts: { eur: 100 }, active: false },
  { id: 'price_dollars', amounts: { usd: 1500 }, interval: 'month' },
];

export function sdk(url: string, key = 'sk_test_e2e', more: Stripe.StripeConfig = {}): Stripe {
  const { hostname, port } = new URL(url);
  return new Stripe(key, { host: hostname, port, protocol: 'http', maxNetworkRetries: 0, telemetry: false, ...more });
}

/** A stand-in for the whole file, with Stripe's own SDK and this package's helper on it. */
export function setUp() {
  const at = {} as { fake: Fake; stripe: Stripe; customer: StripeFake };
  beforeAll(async () => {
    at.fake = await startStripeFake({ prices: PRICES });
    at.stripe = sdk(at.fake.url);
    at.customer = stripeFake(at.fake.url);
  });
  afterAll(() => at.fake.close());

  const urls = { success_url: 'http://localhost:4200/thanks?session={CHECKOUT_SESSION_ID}', cancel_url: 'http://localhost:4200/pricing' };
  const checkout = (price: string, more: Partial<Stripe.Checkout.SessionCreateParams> = {}) =>
    at.stripe.checkout.sessions.create({ mode: 'subscription', line_items: [{ price, quantity: 1 }], ...urls, ...more });
  /** A customer who has paid for a subscription. */
  const subscribed = async (price = 'price_basic', more: Partial<Stripe.Checkout.SessionCreateParams> = {}) => {
    const session = await at.customer.pay((await checkout(price, more)).id);
    return { session, id: session.subscription!, customer: session.customer!, item: (await at.stripe.subscriptions.retrieve(session.subscription!)).items.data[0]! };
  };
  return { at, urls, checkout, subscribed };
}

/** What Stripe's SDK throws, with what an app looks at. */
export async function errorOf(call: Promise<unknown>): Promise<{ type: string; status: number | undefined; code: string | undefined; param: string | undefined; message: string }> {
  try {
    await call;
  } catch (error) {
    if (!(error instanceof Stripe.errors.StripeError)) throw error;
    return { type: error.type, status: error.statusCode, code: error.code, param: error.param, message: error.message };
  }
  throw new Error('Stripe took it');
}
