import { createHmac, randomBytes } from 'node:crypto';
import { control, deliver, type Delivery, localUrl, standInUrl } from '../local.js';
import type { Refused } from '../server.js';
import type { StripeCheckoutSession, StripeInvoice, StripePortalSession, StripeSubscription } from './objects.js';

/** What a Playwright `Page` has. */
export interface PageLike {
  url(): string;
  waitForURL(url: (url: URL) => boolean, options?: { timeout?: number }): Promise<void>;
}

/**
 * What happens at Stripe without the app: a customer on Stripe's pages, or time
 * that passes. Each returns the object as Stripe's event carries it. To see what
 * the app did, read it with Stripe's own SDK pointed at the stand-in.
 */
export interface StripeFake {
  /** The checkout the app has just sent this browser to. */
  checkoutOn(page: PageLike, timeout?: number): Promise<StripeCheckoutSession>;
  /** The billing portal the app has just sent this browser to. */
  portalOn(page: PageLike, timeout?: number): Promise<StripePortalSession>;
  /** The customer pays. */
  pay(sessionId: string): Promise<StripeCheckoutSession>;
  /** The customer cancels in the portal, to the end of the period, or takes that back. */
  cancelAtPeriodEnd(subscriptionId: string, cancels?: boolean): Promise<StripeSubscription>;
  /**
   * The period is over. The card pays for the next one, or is declined: then the
   * subscription is `past_due` and the invoice open. A cancelled subscription
   * ends, and there is no invoice.
   */
  renew(subscriptionId: string, options?: { paid?: boolean }): Promise<{ subscription: StripeSubscription; invoice: StripeInvoice | null }>;
  /** The customer pays an open invoice after all. */
  payInvoice(invoiceId: string): Promise<{ subscription: StripeSubscription; invoice: StripeInvoice }>;
  /** Stripe ends the subscription, or stops collecting for it. */
  end(subscriptionId: string, status?: 'canceled' | 'unpaid'): Promise<StripeSubscription>;
  /** What the stand-in refused so far. An app that catches the error shows nothing of it. */
  refused(): Promise<Refused[]>;
}

/** Drives a stand-in started with `startStripeFake` or `e2e-kit stripe`. */
export function stripeFake(url: string | undefined): StripeFake {
  const what = 'The stand-in for Stripe';
  const base = standInUrl(what, url);
  // Where its pages are, also when the test says `localhost`.
  const host = `127.0.0.1:${new URL(base).port}`;
  const get = <T>(path: string) => control<T>(what, base, 'GET', path);
  const post = <T>(path: string, body?: object) => control<T>(what, base, 'POST', path, body);
  const idOn = async (page: PageLike, kind: string, timeout: number) => {
    await page.waitForURL((at) => at.host === host && at.pathname.startsWith(`/${kind}/`), { timeout });
    return new URL(page.url()).pathname.split('/')[2]!;
  };
  return {
    checkoutOn: async (page, timeout = 20_000) => get(`checkout-sessions/${await idOn(page, 'checkout', timeout)}`),
    portalOn: async (page, timeout = 20_000) => get(`portal-sessions/${await idOn(page, 'portal', timeout)}`),
    pay: (id) => post(`checkout-sessions/${id}/pay`),
    cancelAtPeriodEnd: (id, cancels = true) => post(`subscriptions/${id}/cancel-at-period-end`, { cancels }),
    renew: (id, { paid = true } = {}) => post(`subscriptions/${id}/renew`, { paid }),
    payInvoice: (id) => post(`invoices/${id}/pay`),
    end: (id, status = 'canceled') => post(`subscriptions/${id}/end`, { status }),
    refused: () => get('refused'),
  };
}

/**
 * Where Stripe sends the customer after the payment. The session keeps the
 * app's address as it was given, `{CHECKOUT_SESSION_ID}` included: only the
 * redirect has the id in it.
 */
export function successUrl({ id, success_url }: Pick<StripeCheckoutSession, 'id' | 'success_url'>): string {
  return success_url.replaceAll('{CHECKOUT_SESSION_ID}', id);
}

export interface StripeWebhookOptions {
  /** The app's own webhook route. */
  url: string | undefined;
  /** The signing secret the app checks with, `whsec_…`. */
  secret: string | undefined;
  /** The version the endpoint is set to at Stripe. */
  apiVersion?: string | null;
}

export interface StripeEventOptions {
  /** What a `….updated` event says changed. */
  previousAttributes?: object;
  /** The id of an event sent before, to deliver it again. */
  id?: string;
  /** When Stripe made the event, in seconds. Now by default. */
  created?: number;
  /** When it was signed, in seconds. An app refuses one older than 5 minutes. */
  signedAt?: number;
  /** Signs with this instead, to see the app refuse it. */
  secret?: string;
  /** The status the app must answer with, for a test of a refusal. Any 2xx by default. */
  expected?: number;
}

export interface StripeWebhook {
  /** Sends the event Stripe would, signed as Stripe signs. Throws when the app does not take it. */
  send(type: string, object: object, options?: StripeEventOptions): Promise<Delivery>;
}

/** Stripe's `Stripe-Signature` header for a payload. */
export function stripeSignature(payload: string, secret: string, at = Math.floor(Date.now() / 1000)): string {
  return `t=${at},v1=${createHmac('sha256', secret).update(`${at}.${payload}`, 'utf8').digest('hex')}`;
}

/** Sends Stripe's events to the app's webhook, which must be on this machine. */
export function stripeWebhook({ url, secret, apiVersion = null }: StripeWebhookOptions): StripeWebhook {
  const to = localUrl("The app's Stripe webhook", url);
  if (!secret) throw new Error("The app's Stripe webhook has no signing secret. Is the variable set that should carry it?");
  return {
    send(type, object, { previousAttributes, id = `evt_e2e${randomBytes(9).toString('hex')}`, created, signedAt, secret: other, expected } = {}) {
      const body = JSON.stringify({
        id,
        object: 'event',
        api_version: apiVersion,
        created: created ?? Math.floor(Date.now() / 1000),
        data: { object, ...(previousAttributes ? { previous_attributes: previousAttributes } : {}) },
        livemode: false,
        pending_webhooks: 1,
        request: { id: null, idempotency_key: null },
        type,
      });
      const headers = {
        'content-type': 'application/json; charset=utf-8',
        'stripe-signature': stripeSignature(body, other ?? secret, signedAt),
        'user-agent': 'Stripe/1.0 (+https://stripe.com/docs/webhooks)',
      };
      return deliver(to, { id, type, body, headers }, expected);
    },
  };
}
