import { type Answer, bearer, CONTROL, type Fake, parseJson, Refusal, type Request, serve } from '../server.js';

/** A subscription as `GET /v1/subscribers/{id}` lists it, under its product. Dates are ISO 8601. */
export interface RevenueCatSubscription {
  store: 'app_store' | 'mac_app_store' | 'play_store' | 'amazon' | 'stripe' | 'rc_billing' | 'promotional';
  is_sandbox: boolean;
  period_type: 'normal' | 'trial' | 'intro' | 'promotional' | 'prepaid';
  ownership_type: 'PURCHASED' | 'FAMILY_SHARED';
  purchase_date: string;
  original_purchase_date: string;
  expires_date: string | null;
  store_transaction_id: string;
  /** Set when the customer cancels. It runs until `expires_date`. */
  unsubscribe_detected_at: string | null;
  billing_issues_detected_at: string | null;
  grace_period_expires_date: string | null;
  auto_resume_date: string | null;
  refunded_at: string | null;
  price: { amount: number; currency: string };
}

/** A purchase that does not renew. */
export interface RevenueCatPurchase {
  id: string;
  store: RevenueCatSubscription['store'];
  is_sandbox: boolean;
  purchase_date: string;
  store_transaction_id: string;
  price: { amount: number; currency: string };
}

/** What the stores sold to a customer, by product. */
export interface RevenueCatCustomer {
  subscriptions?: Record<string, RevenueCatSubscription>;
  non_subscriptions?: Record<string, RevenueCatPurchase[]>;
  entitlements?: Record<string, { product_identifier: string; purchase_date: string; expires_date: string | null; grace_period_expires_date: string | null }>;
}

export interface RevenueCatFakeOptions {
  port?: number;
  /** The secret key the app must send. Without it, any key does but one that looks real. */
  key?: string;
  /** Called for `POST /__e2e/stop`. */
  onStop?: () => void;
}

const PARTS = ['subscriptions', 'non_subscriptions', 'entitlements'] as const;

function refuse(status: number, code: number, message: string): never {
  throw new Refusal({ status, json: { code, message } }, message);
}

/** RevenueCat's REST API v1, for reading and deleting a customer. */
export function startRevenueCatFake({ port, key, onStop }: RevenueCatFakeOptions = {}): Promise<Fake> {
  const customers = new Map<string, Required<RevenueCatCustomer> & { firstSeen: string }>();
  // Kept apart from the customer, whom the app can delete.
  const reads = new Map<string, number>();

  function customer(id: string) {
    let found = customers.get(id);
    if (!found) {
      found = { subscriptions: {}, non_subscriptions: {}, entitlements: {}, firstSeen: new Date().toISOString() };
      customers.set(id, found);
    }
    return found;
  }

  function subscriber(id: string) {
    const { firstSeen, ...sold } = customer(id);
    const now = new Date();
    return {
      request_date: now.toISOString(),
      request_date_ms: now.getTime(),
      subscriber: {
        original_app_user_id: id,
        original_application_version: null,
        original_purchase_date: null,
        first_seen: firstSeen,
        last_seen: firstSeen,
        management_url: null,
        other_purchases: {},
        subscriber_attributes: {},
        ...sold,
      },
    };
  }

  function answer({ method, path, headers }: Request): Answer {
    const id = decodeURIComponent(/^\/v1\/subscribers\/([^/]+)$/.exec(path)?.[1] ?? '');
    if (!id || (method !== 'GET' && method !== 'DELETE')) {
      // Not a 404, which an app may read as "no such customer".
      return refuse(501, 7000, `this stand-in for RevenueCat has only GET and DELETE /v1/subscribers/{id}, not ${method} ${path}`);
    }
    const given = bearer(headers);
    if (!given || (key !== undefined && given !== key)) refuse(401, 7225, 'Invalid API key.');
    if (key === undefined && /^sk_\w{20,}$/.test(given)) {
      refuse(401, 7225, 'this looks like a real secret key. Give the app under test a made-up one');
    }
    if (method === 'DELETE') {
      if (!customers.delete(id)) refuse(404, 7259, 'Subscriber not found.');
      return { status: 200, json: { app_user_id: id, deleted: true } };
    }
    // Reading a customer nobody knows makes them, as at RevenueCat.
    const status = customers.has(id) ? 200 : 201;
    reads.set(id, (reads.get(id) ?? 0) + 1);
    return { status, json: subscriber(id) };
  }

  return serve({
    name: 'revenuecat',
    port,
    onStop,
    answer,
    control({ method, path, body }) {
      const [, encoded, counts] = /^subscribers\/([^/]+)(\/reads)?$/.exec(path.slice(CONTROL.length)) ?? [];
      if (!encoded) return undefined;
      const id = decodeURIComponent(encoded);
      if (method === 'GET' && counts) return { status: 200, json: { reads: reads.get(id) ?? 0 } };
      if (method !== 'POST' || counts) return undefined;
      const sold = parseJson(body) as RevenueCatCustomer;
      const unknown = Object.keys(sold).filter((part) => !(PARTS as readonly string[]).includes(part));
      if (unknown.length > 0) refuse(400, 7000, `a customer has no ${unknown.join(', ')}, only ${PARTS.join(', ')}`);
      const known = customer(id);
      for (const part of PARTS) Object.assign(known[part], sold[part]);
      return { status: 200, json: subscriber(id) };
    },
    error: (_status, message) => ({ code: 7000, message }),
  });
}
