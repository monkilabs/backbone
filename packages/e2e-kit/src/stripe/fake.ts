import { type Answer, bearer, CONTROL, type Fake, parseJson, Refusal, type Request, serve } from '../server.js';
import { StripeAccount } from './account.js';
import * as calls from './calls.js';
import type { List } from './objects.js';
import { parseForm, stripeError, unsupported } from './params.js';
import { type PriceOption, readPrices } from './prices.js';

export interface StripeFakeOptions {
  port?: number;
  /** What the app sells. */
  prices: PriceOption[];
  /** The key the app must send. Without it, any key does but a live one. */
  key?: string;
  /** Called for `POST /__e2e/stop`. */
  onStop?: () => void;
}

/** The first version with these shapes: the period on the item, the invoice's `parent` and `payments`. */
const OLDEST_VERSION = '2025-03-31';

interface Found {
  object: object;
  [key: string]: unknown;
}

/** Newest first, as Stripe lists. */
function pageOf<T extends { id: string }>(url: string, all: Iterable<T>, { limit = 10, starting_after: after }: { limit?: number; starting_after?: string }): List<T> {
  const found = [...all].reverse();
  const from = after === undefined ? 0 : found.findIndex((one) => one.id === after) + 1;
  if (after !== undefined && from === 0) throw stripeError(400, { code: 'resource_missing', param: 'starting_after', message: `No such object: '${after}'` });
  return { object: 'list', url, has_more: found.length > from + limit, data: found.slice(from, from + limit) };
}

/** Stripe's REST API, for the calls listed in the README, with everything in memory. */
export async function startStripeFake({ port, prices, key, onStop }: StripeFakeOptions): Promise<Fake> {
  const account = new StripeAccount(readPrices(prices, Math.floor(Date.now() / 1000)), () => fake.url);
  const answered = new Map<string, { request: string; answer?: Answer; refusal?: Refusal }>();

  // ── `expand` ──

  /** What a field's id stands for, by the kind of object it is on. */
  const REFERENCES: Record<string, Record<string, Map<string, object>>> = {
    'checkout.session': {
      customer: account.customers,
      invoice: account.invoices,
      payment_intent: account.paymentIntents,
      subscription: account.subscriptions,
    },
    subscription: { customer: account.customers, default_payment_method: account.paymentMethods, latest_invoice: account.invoices },
    'customer.invoice_settings': { default_payment_method: account.paymentMethods },
    invoice: { customer: account.customers },
    'invoice_payment.payment': { payment_intent: account.paymentIntents },
    invoice_payment: { invoice: account.invoices },
    payment_intent: { customer: account.customers, latest_charge: account.charges, payment_method: account.paymentMethods },
    charge: { customer: account.customers, payment_intent: account.paymentIntents },
    refund: { charge: account.charges, payment_intent: account.paymentIntents },
  };

  /** The object as Stripe shows it: without the fields it sends only when asked, and with those asked for. */
  function show(object: object, expand: string[] = []): unknown {
    const shown = structuredClone(object) as Found;
    const hide = (value: unknown): void => {
      if (typeof value !== 'object' || value === null) return;
      if ((value as Found).object === ('price' as unknown)) delete (value as Found)['currency_options'];
      Object.values(value).forEach(hide);
    };
    hide(shown);
    for (const path of expand) {
      if (path.split('.').length > 4) throw stripeError(400, { param: 'expand', message: `You can only expand 4 levels: ${path}` });
      expandIn(shown, path.split('.'), '', path);
    }
    return shown;
  }

  function expandIn(value: unknown, [step, ...rest]: string[], kind: string, path: string): void {
    if (step === undefined || value === null) return;
    if (Array.isArray(value)) return value.forEach((one) => expandIn(one, [step, ...rest], kind, path));
    const owner = value as Found;
    const at = typeof owner.object === 'string' ? (owner.object as string) : kind;
    if (at === 'price' && step === 'currency_options') {
      owner[step] = structuredClone(account.prices.get(owner['id'] as string)!.currency_options);
      return;
    }
    if (at === 'invoice' && step === 'payments') {
      owner[step] ??= {
        object: 'list',
        url: '/v1/invoice_payments',
        has_more: false,
        data: [...account.invoicePayments.values()].filter((payment) => payment.invoice === owner['id']).map((payment) => show(payment)),
      };
      return expandIn(owner[step], rest, '', path);
    }
    const objects = REFERENCES[at]?.[step];
    if (objects) {
      if (typeof owner[step] === 'string') owner[step] = show(objects.get(owner[step] as string)!);
      return expandIn(owner[step], rest, '', path);
    }
    if (rest.length === 0 || !(step in owner)) {
      throw stripeError(400, { param: 'expand', message: `This property cannot be expanded (${path}), by Stripe or by this stand-in` });
    }
    expandIn(owner[step], rest, `${at}.${step}`, path);
  }

  // ── The API ──

  type Handler = (id: string, form: ReturnType<typeof parseForm>) => () => unknown;
  /** Reads the parameters first, so that what comes after them starts only when they are all right. */
  const call =
    <P extends { expand?: string[] }>(params: (value: ReturnType<typeof parseForm>, name: string) => P, run: (params: P, id: string) => object): Handler =>
    (id, form) => {
      const read = params(form, '');
      return () => show(run(read, id), read.expand);
    };
  const retrieve = (what: string, objects: Map<string, object>) => call(calls.expandOnly, (_params, id) => account.find(objects, what, id));

  const ROUTES: [method: string, path: RegExp, handler: Handler][] = [
    [
      'GET',
      /^\/v1\/prices$/,
      call(calls.listPrices, ({ active, currency, lookup_keys: keys, type, ...page }) =>
        pageOf(
          '/v1/prices',
          [...account.prices.values()].filter(
            (price) =>
              (active === undefined || price.active === active) &&
              (currency === undefined || price.currency === currency) &&
              (type === undefined || price.type === type) &&
              (keys === undefined || (price.lookup_key !== null && keys.includes(price.lookup_key))),
          ),
          page,
        ),
      ),
    ],
    ['GET', /^\/v1\/prices\/([^/]+)$/, retrieve('price', account.prices)],
    ['POST', /^\/v1\/checkout\/sessions$/, call(calls.createCheckoutSession, (params) => account.createCheckoutSession(params))],
    ['GET', /^\/v1\/checkout\/sessions\/([^/]+)$/, retrieve('checkout.session', account.sessions)],
    ['POST', /^\/v1\/checkout\/sessions\/([^/]+)\/expire$/, call(calls.expandOnly, (_params, id) => account.expireCheckoutSession(id))],
    ['GET', /^\/v1\/subscriptions\/([^/]+)$/, retrieve('subscription', account.subscriptions)],
    ['POST', /^\/v1\/subscriptions\/([^/]+)$/, call(calls.updateSubscription, (params, id) => account.updateSubscription(id, params))],
    ['DELETE', /^\/v1\/subscriptions\/([^/]+)$/, call(calls.cancelSubscription, (params, id) => account.cancelSubscription(id, params))],
    ['GET', /^\/v1\/customers\/([^/]+)$/, retrieve('customer', account.customers)],
    [
      'GET',
      /^\/v1\/invoices$/,
      call(calls.listInvoices, ({ customer, status, subscription, ...page }) =>
        pageOf(
          '/v1/invoices',
          [...account.invoices.values()].filter(
            (invoice) =>
              (customer === undefined || invoice.customer === customer) &&
              (status === undefined || invoice.status === status) &&
              (subscription === undefined || invoice.parent.subscription_details.subscription === subscription),
          ),
          page,
        ),
      ),
    ],
    ['GET', /^\/v1\/invoices\/([^/]+)$/, retrieve('invoice', account.invoices)],
    [
      'GET',
      /^\/v1\/invoice_payments$/,
      call(calls.listInvoicePayments, ({ invoice, payment, status, ...page }) =>
        pageOf(
          '/v1/invoice_payments',
          [...account.invoicePayments.values()].filter(
            (one) =>
              (invoice === undefined || one.invoice === invoice) &&
              (status === undefined || one.status === status) &&
              (payment?.payment_intent === undefined || one.payment.payment_intent === payment.payment_intent),
          ),
          page,
        ),
      ),
    ],
    ['GET', /^\/v1\/payment_intents\/([^/]+)$/, retrieve('payment_intent', account.paymentIntents)],
    ['GET', /^\/v1\/charges\/([^/]+)$/, retrieve('charge', account.charges)],
    ['POST', /^\/v1\/refunds$/, call(calls.createRefund, (params) => account.createRefund(params))],
    ['GET', /^\/v1\/refunds\/([^/]+)$/, retrieve('refund', account.refunds)],
    ['POST', /^\/v1\/billing_portal\/sessions$/, call(calls.createPortalSession, (params) => account.createPortalSession(params))],
  ];

  function checkCaller({ headers }: Request): void {
    const given = bearer(headers);
    if (!given) throw stripeError(401, { message: 'You did not provide an API key.' });
    if (/^[sr]k_live_/.test(given)) {
      throw stripeError(401, { message: 'This is a live key. Give the app under test a made-up one: with a live key, one wrong address moves real money.' });
    }
    if (key !== undefined && given !== key) throw stripeError(401, { message: 'Invalid API Key provided' });
    const version = headers['stripe-version'];
    if (typeof version === 'string' && version < OLDEST_VERSION) {
      throw unsupported(`API version ${version}, whose objects have other shapes. The oldest is ${OLDEST_VERSION}`);
    }
  }

  function api(request: Request): Answer {
    checkCaller(request);
    const { method, path, body, headers } = request;
    const route = ROUTES.find(([verb, pattern]) => verb === method && pattern.test(path));
    if (!route) throw unsupported(`${method} ${path}`);
    // The SDK sends what a DELETE takes in the address, like a GET's.
    const inAddress = method === 'GET' || method === 'DELETE';
    if (!inAddress && body && !headers['content-type']?.startsWith('application/x-www-form-urlencoded')) {
      throw stripeError(400, { message: 'Invalid request: the API takes a form-encoded body' });
    }
    const id = decodeURIComponent(route[1].exec(path)![1] ?? '');
    const run = route[2](id, parseForm(inAddress ? request.query.toString() : body));

    const idempotencyKey = headers['idempotency-key'];
    // Stripe ignores one on any other method.
    if (method !== 'POST' || typeof idempotencyKey !== 'string') return { status: 200, json: run() };
    if (idempotencyKey.length > 255) throw stripeError(400, { type: 'idempotency_error', message: 'Idempotency keys can have up to 255 characters' });
    const signature = `${method} ${path} ${body}`;
    const before = answered.get(idempotencyKey);
    if (before && before.request !== signature) {
      throw stripeError(400, {
        type: 'idempotency_error',
        message: `Keys for idempotent requests can only be used with the same parameters they were first used with. Try using a key other than '${idempotencyKey}' if you meant to execute a different request.`,
      });
    }
    if (before?.refusal) throw before.refusal;
    if (before) return { ...before.answer!, headers: { 'idempotent-replayed': 'true' } };
    try {
      const answer = { status: 200, json: run() };
      answered.set(idempotencyKey, { request: signature, answer });
      return answer;
    } catch (error) {
      // Stripe keeps the answer whatever it was, once it has started.
      if (error instanceof Refusal) answered.set(idempotencyKey, { request: signature, refusal: error });
      throw error;
    }
  }

  // ── What a test asks ──

  function control({ method, path, body }: Request): Answer | undefined {
    const at = path.slice(CONTROL.length);
    const found = (pattern: RegExp): string | undefined => decodeURIComponent(pattern.exec(`${method} ${at}`)?.[1] ?? '') || undefined;
    const ok = (json: unknown): Answer => ({ status: 200, json });
    const asked = <T>() => (body ? parseJson(body) : {}) as T;
    let id: string | undefined;

    if ((id = found(/^GET checkout-sessions\/([^/]+)$/))) return ok(show(account.find(account.sessions, 'checkout.session', id)));
    if ((id = found(/^POST checkout-sessions\/([^/]+)\/pay$/))) return ok(show(account.completeCheckoutSession(id)));
    if ((id = found(/^GET portal-sessions\/([^/]+)$/))) return ok(show(account.find(account.portalSessions, 'billing_portal.session', id)));
    if ((id = found(/^POST subscriptions\/([^/]+)\/cancel-at-period-end$/))) {
      const { cancels } = asked<{ cancels: boolean }>();
      const subscription = account.find(account.subscriptions, 'subscription', id);
      if (subscription.status === 'canceled') throw stripeError(400, { message: `The subscription ${id} is already canceled` });
      return ok(show(account.cancelAtPeriodEnd(subscription, cancels)));
    }
    if ((id = found(/^POST subscriptions\/([^/]+)\/renew$/))) {
      const { subscription, invoice } = account.renewSubscription(id, asked<{ paid: boolean }>().paid);
      return ok({ subscription: show(subscription), invoice: invoice && show(invoice) });
    }
    if ((id = found(/^POST subscriptions\/([^/]+)\/end$/))) {
      return ok(show(account.endSubscription(id, asked<{ status: 'canceled' | 'unpaid' }>().status)));
    }
    if ((id = found(/^POST invoices\/([^/]+)\/pay$/))) {
      const { subscription, invoice } = account.payInvoice(id);
      return ok({ subscription: show(subscription), invoice: show(invoice) });
    }
    return undefined;
  }

  /** What the browser lands on instead of Stripe's pages. It says enough to see in a trace that nothing is broken. */
  function hostedPage({ method, path }: Request): Answer | undefined {
    const [, kind, id] = /^\/(checkout|portal|invoice)\/([^/]+)$/.exec(path) ?? [];
    const pages: Record<string, Map<string, object>> = { checkout: account.sessions, portal: account.portalSessions, invoice: account.invoices };
    if (method !== 'GET' || !kind || !pages[kind]!.has(id!)) return undefined;
    const title = `Stand-in for Stripe: ${kind}`;
    return {
      status: 200,
      html: `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title></head><body><h1>${title}</h1><p>${id}</p><p>The test goes on from here with the helpers of @monkilabs/e2e-kit.</p></body></html>`,
    };
  }

  const fake: Fake = await serve({
    name: 'stripe',
    port,
    onStop,
    answer: (request) => hostedPage(request) ?? api(request),
    control,
    error: (status, message) => ({ error: { type: status === 500 ? 'api_error' : 'invalid_request_error', message } }),
  });
  return fake;
}
