import { createHmac, randomUUID } from 'node:crypto';
import { control, deliver, type Delivery, localUrl, standInUrl } from '../local.js';
import type { Refused } from '../server.js';
import type { RevenueCatCustomer, RevenueCatSubscription } from './fake.js';

const DAY_MS = 86_400_000;

export interface Sale {
  productId: string;
  subscription: RevenueCatSubscription;
  /** Stays when a renewal brings another `store_transaction_id`. */
  firstTransactionId: string;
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

/** A plain month in the App Store. */
function aMonth(given: Pick<RevenueCatSubscription, 'price'> & Partial<RevenueCatSubscription>): RevenueCatSubscription {
  const now = new Date().toISOString();
  return {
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
  };
}

/** Drives a stand-in started with `startRevenueCatFake` or `e2e-kit revenuecat`. */
export function revenueCatFake(url: string | undefined): RevenueCatFake {
  const what = 'The stand-in for RevenueCat';
  const base = standInUrl(what, url);
  const at = (id: string) => `subscribers/${encodeURIComponent(id)}`;
  const set = async (id: string, customer: RevenueCatCustomer) => void (await control(what, base, 'POST', at(id), customer));
  const keep = async (id: string, sale: Sale) => {
    await set(id, { subscriptions: { [sale.productId]: sale.subscription } });
    return sale;
  };
  return {
    set,
    sell(id, { productId, ...given }) {
      const subscription = aMonth(given);
      return keep(id, { productId, subscription, firstTransactionId: subscription.store_transaction_id });
    },
    change: (id, sale, changes) => keep(id, { ...sale, subscription: { ...sale.subscription, ...changes } }),
    reads: async (id) => (await control<{ reads: number }>(what, base, 'GET', `${at(id)}/reads`)).reads,
    refused: () => control(what, base, 'GET', 'refused'),
  };
}

/** Why a subscription was cancelled. A refund is `CUSTOMER_SUPPORT`. */
export type RevenueCatReason =
  | 'BILLING_ERROR'
  | 'COMMITMENT_UNSUBSCRIBE'
  | 'CUSTOMER_SUPPORT'
  | 'DEVELOPER_INITIATED'
  | 'PRICE_INCREASE'
  | 'UNKNOWN'
  | 'UNSUBSCRIBE';

interface Sold {
  appUserId: string;
  sale: Sale;
}

/** The events, and what each is about. */
export interface RevenueCatEvents {
  /** With the sale's `grace_period_expires_date`. */
  BILLING_ISSUE: Sold;
  CANCELLATION: Sold & { reason: RevenueCatReason };
  EXPIRATION: Sold & { reason: RevenueCatReason | 'SUBSCRIPTION_PAUSED' };
  INITIAL_PURCHASE: Sold;
  NON_RENEWING_PURCHASE: Sold;
  /** `sale` is what the customer had. Some stores say what it changes to, and some do not. */
  PRODUCT_CHANGE: Sold & { newProductId?: string };
  REFUND_REVERSED: Sold;
  RENEWAL: Sold & { afterTrial?: boolean };
  SUBSCRIPTION_EXTENDED: Sold;
  /** With the sale's `auto_resume_date`. */
  SUBSCRIPTION_PAUSED: Sold;
  /** Says who has it, and nothing of what was bought. */
  TEMPORARY_ENTITLEMENT_GRANT: { appUserId: string; sale?: Sale };
  /** What the button in RevenueCat sends. It makes a sale up. */
  TEST: { appUserId: string };
  /** The only one without an `app_user_id`: it says who had the purchases, and who has them now. */
  TRANSFER: { from: string[]; to: string[]; sale?: Sale };
  UNCANCELLATION: Sold;
}
export type RevenueCatEventType = keyof RevenueCatEvents;

export interface RevenueCatWebhookOptions {
  /** The app's own webhook route. */
  url: string | undefined;
  /** The Authorization value set in RevenueCat, whole. */
  authorization?: string | undefined;
  /** The signing secret, when the app checks signatures. */
  secret?: string | undefined;
}

export interface RevenueCatEventOptions {
  /** Fields that RevenueCat sends only sometimes, or another value for one: `offer_code`, `entitlement_ids`. */
  fields?: Record<string, unknown>;
  /** The id of an event sent before, to deliver it again. */
  id?: string;
  /** When it was signed, in seconds. Now by default. */
  signedAt?: number;
  /** Sends this instead, to see the app refuse it. */
  authorization?: string;
  /** Signs with this instead, to see the app refuse it. */
  secret?: string;
  /** The status the app must answer with, for a test of a refusal. 200 by default: RevenueCat takes any other for a failure. */
  expected?: number;
}

export interface RevenueCatWebhook {
  /** Sends the event RevenueCat would. Throws when the app does not take it. */
  send<T extends RevenueCatEventType>(type: T, about: RevenueCatEvents[T], options?: RevenueCatEventOptions): Promise<Delivery>;
}

/** What any of the events is about. Checked again below, for a test without types. */
interface About {
  appUserId?: string;
  sale?: Sale;
  reason?: string;
  newProductId?: string;
  afterTrial?: boolean;
  from?: string[];
  to?: string[];
}

const REASONS = ['BILLING_ERROR', 'COMMITMENT_UNSUBSCRIBE', 'CUSTOMER_SUPPORT', 'DEVELOPER_INITIATED', 'PRICE_INCREASE', 'UNKNOWN', 'UNSUBSCRIBE'];

/** The events about a sale, with the fields that only this one has. */
const ABOUT_A_SALE: Record<string, (sale: RevenueCatSubscription, about: About) => object> = {
  BILLING_ISSUE: (sale) => ({ grace_period_expiration_at_ms: ms(sale.grace_period_expires_date) }),
  CANCELLATION: (_sale, { reason }) => ({ cancel_reason: oneOfThe(REASONS, reason) }),
  EXPIRATION: (_sale, { reason }) => ({ expiration_reason: oneOfThe([...REASONS, 'SUBSCRIPTION_PAUSED'], reason) }),
  INITIAL_PURCHASE: () => ({}),
  NON_RENEWING_PURCHASE: () => ({}),
  PRODUCT_CHANGE: (_sale, { newProductId }) => (newProductId ? { new_product_id: newProductId } : {}),
  REFUND_REVERSED: () => ({}),
  RENEWAL: (_sale, { afterTrial = false }) => ({ is_trial_conversion: afterTrial }),
  SUBSCRIPTION_EXTENDED: () => ({}),
  SUBSCRIPTION_PAUSED: (sale) => ({ auto_resume_at_ms: ms(sale.auto_resume_date) }),
  TEST: () => ({}),
  UNCANCELLATION: () => ({}),
};
/** The events of money that has just moved. The others say 0. */
const PAID = ['INITIAL_PURCHASE', 'NON_RENEWING_PURCHASE', 'REFUND_REVERSED', 'RENEWAL', 'TEST'];

const ms = (date: string | null) => (date === null ? null : Date.parse(date));

function oneOfThe(reasons: string[], reason: string | undefined): string {
  if (reason === undefined || !reasons.includes(reason)) throw new Error(`The event needs a reason, not ${reason}: ${reasons.join(', ')}`);
  return reason;
}

function amountOf(type: string, { period_type: period, price }: RevenueCatSubscription, reason: string | undefined): number {
  if (period === 'trial') return 0;
  if (type === 'CANCELLATION' && reason === 'CUSTOMER_SUPPORT') return -price.amount;
  return PAID.includes(type) ? price.amount : 0;
}

const whereSold = ({ store, is_sandbox: sandbox }: RevenueCatSubscription) => ({ store: store.toUpperCase(), environment: sandbox ? 'SANDBOX' : 'PRODUCTION' });

const MADE_UP: Sale = {
  productId: 'test_product',
  firstTransactionId: 'test',
  subscription: aMonth({ price: { amount: 9.99, currency: 'USD' }, is_sandbox: true, store_transaction_id: 'test' }),
};

/** What the event says besides its id and time: the fields that RevenueCat's reference has as "Always", and those that belong to the event. */
function fieldsOf(type: string, about: About): object {
  const { appUserId, from, to } = about;
  const sale = type === 'TEST' ? MADE_UP : about.sale;
  if (type === 'TRANSFER') {
    if (!from?.length || !to?.length) throw new Error('A TRANSFER needs `from` and `to`, the ids of who had the purchases and who has them now');
    return { transferred_from: from, transferred_to: to, ...(sale ? whereSold(sale.subscription) : {}) };
  }
  if (!appUserId) throw new Error(`${type} needs an appUserId`);
  if (type === 'TEMPORARY_ENTITLEMENT_GRANT') return { app_user_id: appUserId, ...(sale ? { store: whereSold(sale.subscription).store } : {}) };
  const own = Object.hasOwn(ABOUT_A_SALE, type) ? ABOUT_A_SALE[type]! : undefined;
  if (!own) throw new Error(`This package does not send ${type}. The README says which events it has`);
  if (!sale) throw new Error(`${type} needs the sale it is about`);
  const { productId, firstTransactionId, subscription } = sale;
  return {
    app_user_id: appUserId,
    original_app_user_id: appUserId,
    aliases: [appUserId],
    subscriber_attributes: {},
    ...whereSold(subscription),
    product_id: productId,
    transaction_id: subscription.store_transaction_id,
    original_transaction_id: firstTransactionId,
    period_type: subscription.period_type.toUpperCase(),
    price_in_purchased_currency: amountOf(type, subscription, about.reason),
    currency: subscription.price.currency,
    is_family_share: subscription.ownership_type === 'FAMILY_SHARED',
    purchased_at_ms: ms(subscription.purchase_date),
    expiration_at_ms: ms(subscription.expires_date),
    entitlement_id: null,
    entitlement_ids: null,
    presented_offering_id: null,
    country_code: 'US',
    ...own(subscription, about),
  };
}

/** Sends RevenueCat's events to the app's webhook, which must be on this machine. */
export function revenueCatWebhook({ url, authorization, secret }: RevenueCatWebhookOptions): RevenueCatWebhook {
  const to = localUrl("The app's RevenueCat webhook", url);
  if (!authorization && !secret) throw new Error("The app's RevenueCat webhook needs the Authorization value or the signing secret, or anybody could send it events");
  return {
    async send(type, about: About, { fields, id = randomUUID().toUpperCase(), signedAt = Math.floor(Date.now() / 1000), ...other } = {}) {
      const body = JSON.stringify({
        api_version: '1.0',
        event: {
          id,
          type,
          // What RevenueCat itself gives away was sold by no app.
          ...(about.sale?.subscription.store === 'promotional' ? {} : { app_id: 'e2e' }),
          event_timestamp_ms: Date.now(),
          ...fieldsOf(type, about),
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
      return deliver(to, { id, type, body, headers }, other.expected ?? 200);
    },
  };
}
