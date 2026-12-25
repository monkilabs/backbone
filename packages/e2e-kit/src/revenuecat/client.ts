import { createHmac, randomUUID } from 'node:crypto';
import { control, deliver, type Delivery, localUrl } from '../local.js';
import type { Refused } from '../server.js';
import type { RevenueCatCustomer, RevenueCatSubscription } from './fake.js';

const DAY_MS = 86_400_000;

export interface Sale {
  productId: string;
  subscription: RevenueCatSubscription;
}

export interface RevenueCatFake {
  /** A store sells a subscription: RevenueCat shows it from now on. The rest is a plain month in the App Store. */
  sell(appUserId: string, sale: { productId: string; price: { amount: number; currency: string } } & Partial<RevenueCatSubscription>): Promise<Sale>;
  /** Something about it changed: cancelled, refunded, expired, not paid. */
  change(appUserId: string, sale: Sale, changes: Partial<RevenueCatSubscription>): Promise<Sale>;
  /** Anything else a customer can have. What is there for another product stays. */
  set(appUserId: string, customer: RevenueCatCustomer): Promise<void>;
  /** How many times the app has read the customer. */
  reads(appUserId: string): Promise<number>;
  /** What the stand-in refused so far. */
  refused(): Promise<Refused[]>;
}

/** Drives a stand-in started with `startRevenueCatFake` or `e2e-kit revenuecat`. */
export function revenueCatFake(url: string | undefined): RevenueCatFake {
  const what = 'The stand-in for RevenueCat';
  const base = localUrl(what, url);
  const at = (id: string) => `subscribers/${encodeURIComponent(id)}`;
  const set = async (id: string, customer: RevenueCatCustomer) => void (await control(what, base, 'POST', at(id), customer));
  const keep = async (id: string, sale: Sale) => {
    await set(id, { subscriptions: { [sale.productId]: sale.subscription } });
    return sale;
  };
  return {
    set,
    sell(id, { productId, ...given }) {
      const now = new Date().toISOString();
      return keep(id, {
        productId,
        subscription: {
          store: 'app_store',
          is_sandbox: false,
          period_type: 'normal',
          ownership_type: 'PURCHASED',
          purchase_date: now,
          original_purchase_date: now,
          expires_date: new Date(Date.now() + 30 * DAY_MS).toISOString(),
          store_transaction_id: `e2e-${randomUUID()}`,
          unsubscribe_detected_at: null,
          billing_issues_detected_at: null,
          grace_period_expires_date: null,
          auto_resume_date: null,
          refunded_at: null,
          ...given,
        },
      });
    },
    change: (id, { productId, subscription }, changes) => keep(id, { productId, subscription: { ...subscription, ...changes } }),
    reads: async (id) => (await control<{ reads: number }>(what, base, 'GET', `${at(id)}/reads`)).reads,
    refused: () => control(what, base, 'GET', 'refused'),
  };
}

export type RevenueCatEventType =
  | 'BILLING_ISSUE'
  | 'CANCELLATION'
  | 'EXPIRATION'
  | 'INITIAL_PURCHASE'
  | 'NON_RENEWING_PURCHASE'
  | 'PRODUCT_CHANGE'
  | 'REFUND_REVERSED'
  | 'RENEWAL'
  | 'SUBSCRIBER_ALIAS'
  | 'SUBSCRIPTION_EXTENDED'
  | 'SUBSCRIPTION_PAUSED'
  | 'TEMPORARY_ENTITLEMENT_GRANT'
  | 'TEST'
  | 'TRANSFER'
  | 'UNCANCELLATION';

export interface RevenueCatWebhookOptions {
  /** The app's own webhook route. */
  url: string | undefined;
  /** The Authorization value set in RevenueCat, whole. */
  authorization?: string | undefined;
  /** The signing secret, when the app checks signatures. */
  secret?: string | undefined;
}

export interface RevenueCatEventOptions {
  /** More fields of the event, or others: `cancel_reason`, `transferred_to`. */
  fields?: Record<string, unknown>;
  /** The id of an event sent before, to deliver it again. */
  id?: string;
  /** When it was signed, in seconds. Now by default. */
  signedAt?: number;
  /** Sends this instead, to see the app refuse it. */
  authorization?: string;
  /** Signs with this instead, to see the app refuse it. */
  secret?: string;
  /** The status the app must answer with, for a test of a refusal. Any 2xx by default. */
  expected?: number;
}

export interface RevenueCatWebhook {
  /** Sends the event RevenueCat would. Throws when the app does not take it. */
  send(type: RevenueCatEventType, about: { appUserId: string; sale?: Sale }, options?: RevenueCatEventOptions): Promise<Delivery>;
}

function soldFields({ productId, subscription }: Sale): Record<string, unknown> {
  const ms = (date: string | null) => (date === null ? null : Date.parse(date));
  return {
    environment: subscription.is_sandbox ? 'SANDBOX' : 'PRODUCTION',
    store: subscription.store.toUpperCase(),
    product_id: productId,
    transaction_id: subscription.store_transaction_id,
    original_transaction_id: subscription.store_transaction_id,
    period_type: subscription.period_type.toUpperCase(),
    price_in_purchased_currency: subscription.price.amount,
    currency: subscription.price.currency,
    is_family_share: subscription.ownership_type === 'FAMILY_SHARED',
    purchased_at_ms: ms(subscription.purchase_date),
    expiration_at_ms: ms(subscription.expires_date),
    entitlement_ids: null,
    presented_offering_id: null,
  };
}

/** Sends RevenueCat's events to the app's webhook, which must be on this machine. */
export function revenueCatWebhook({ url, authorization, secret }: RevenueCatWebhookOptions): RevenueCatWebhook {
  const to = localUrl("The app's RevenueCat webhook", url);
  if (!authorization && !secret) throw new Error("The app's RevenueCat webhook needs the Authorization value or the signing secret, or anybody could send it events");
  return {
    send(type, { appUserId, sale }, { fields, id = randomUUID().toUpperCase(), signedAt = Math.floor(Date.now() / 1000), ...other } = {}) {
      const body = JSON.stringify({
        api_version: '1.0',
        event: {
          id,
          type,
          app_id: 'e2e',
          event_timestamp_ms: Date.now(),
          app_user_id: appUserId,
          original_app_user_id: appUserId,
          aliases: [appUserId],
          subscriber_attributes: {},
          ...(sale ? soldFields(sale) : {}),
          ...fields,
        },
      });
      const headers: Record<string, string> = { 'content-type': 'application/json' };
      const auth = other.authorization ?? authorization;
      if (auth) headers['authorization'] = auth;
      const signing = other.secret ?? secret;
      if (signing) {
        const signature = createHmac('sha256', signing).update(`${signedAt}.${body}`, 'utf8').digest('hex');
        headers['x-revenuecat-webhook-signature'] = `t=${signedAt},v1=${signature}`;
      }
      return deliver(to, { id, type, body, headers }, other.expected);
    },
  };
}
