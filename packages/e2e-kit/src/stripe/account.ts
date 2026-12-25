import { randomBytes } from 'node:crypto';
import type * as calls from './calls.js';
import type {
  StripeCharge,
  StripeCheckoutSession,
  StripeCustomer,
  StripeInvoice,
  StripeInvoiceLine,
  StripeInvoicePayment,
  StripePaymentIntent,
  StripePaymentMethod,
  StripePortalSession,
  StripePrice,
  StripeRefund,
  StripeSubscription,
  StripeSubscriptionItem,
} from './objects.js';
import { noSuch, stripeError, unsupported } from './params.js';
import { periodEnd } from './prices.js';

const DAY = 86_400;
const MAX_RECURRING_ITEMS = 20;
/** After a declined card. Your Dashboard says when, and this is only one of its answers. */
const RETRY_AFTER = 3 * DAY;
const now = () => Math.floor(Date.now() / 1000);

type Bought = { price: StripePrice; quantity: number }[];

/** A line of an invoice before it has one. */
interface Charged {
  item: StripeSubscriptionItem;
  amount: number;
  proration?: boolean;
}

/** An account at Stripe: what the app creates there, and what its customers do. */
export class StripeAccount {
  readonly sessions = new Map<string, StripeCheckoutSession>();
  readonly portalSessions = new Map<string, StripePortalSession>();
  readonly subscriptions = new Map<string, StripeSubscription>();
  readonly customers = new Map<string, StripeCustomer>();
  readonly paymentMethods = new Map<string, StripePaymentMethod>();
  readonly invoices = new Map<string, StripeInvoice>();
  readonly invoicePayments = new Map<string, StripeInvoicePayment>();
  readonly paymentIntents = new Map<string, StripePaymentIntent>();
  readonly charges = new Map<string, StripeCharge>();
  readonly refunds = new Map<string, StripeRefund>();

  /** What a session sells and hands on. Stripe keeps it off the session too. */
  readonly #orders = new Map<string, { bought: Bought; payment: DataForPayment; subscription: DataForPayment }>();
  // Ids stay apart when the stand-in starts again under the same backend.
  readonly #run = randomBytes(4).toString('hex');
  #count = 0;

  constructor(
    readonly prices: Map<string, StripePrice>,
    readonly url: () => string,
  ) {}

  id(prefix: string): string {
    this.#count += 1;
    return `${prefix}_e2e${this.#run}${String(this.#count).padStart(4, '0')}`;
  }

  // ── What the app asks ──

  createCheckoutSession(params: ReturnType<typeof calls.createCheckoutSession>): StripeCheckoutSession {
    const { mode, customer, customer_email: customerEmail, consent_collection: consent } = params;
    if (customer && customerEmail) {
      throw stripeError(400, { message: 'You may only specify one of these parameters: customer, customer_email.' });
    }
    if (customer && !this.customers.has(customer)) throw noSuch('customer', customer, 'customer');
    if (mode === 'payment' && params.subscription_data) {
      throw stripeError(400, { param: 'subscription_data', message: 'You can not pass `subscription_data` in `payment` mode.' });
    }
    if (mode === 'subscription' && params.payment_intent_data) {
      throw stripeError(400, { param: 'payment_intent_data', message: 'You can not pass `payment_intent_data` in `subscription` mode.' });
    }
    if (params.managed_payments?.enabled) throw unsupported('Managed Payments', 'managed_payments[enabled]');

    const bought = params.line_items.map(({ price, quantity }, i) => ({ price: this.#priceOnSale(price, `line_items[${i}][price]`), quantity }));
    this.#checkMode(mode, bought);
    const currency = (params.currency ?? bought[0]!.price.currency).toLowerCase();
    const total = bought.reduce((sum, { price, quantity }) => sum + amountIn(price, currency) * quantity, 0);

    const created = now();
    const expiresAt = params.expires_at ?? created + DAY;
    if (expiresAt < created + 30 * 60 - 5 || expiresAt > created + DAY) {
      throw stripeError(400, { param: 'expires_at', message: 'The `expires_at` timestamp must be between 30 minutes and 24 hours from now.' });
    }

    const id = this.id('cs_test');
    const session: StripeCheckoutSession = {
      id,
      object: 'checkout.session',
      allow_promotion_codes: params.allow_promotion_codes ?? null,
      amount_subtotal: total,
      amount_total: total,
      automatic_tax: { enabled: false, liability: null, provider: null, status: null },
      billing_address_collection: params.billing_address_collection ?? null,
      cancel_url: params.cancel_url ?? null,
      client_reference_id: params.client_reference_id ?? null,
      consent: null,
      consent_collection: consent ? { payment_method_reuse_agreement: null, promotions: null, terms_of_service: consent.terms_of_service ?? null } : null,
      created,
      currency,
      custom_fields: [],
      custom_text: {
        after_submit: params.custom_text?.after_submit ?? null,
        shipping_address: null,
        submit: params.custom_text?.submit ?? null,
        terms_of_service_acceptance: params.custom_text?.terms_of_service_acceptance ?? null,
      },
      customer: customer ?? null,
      customer_details: null,
      customer_email: customerEmail ?? null,
      expires_at: expiresAt,
      invoice: null,
      livemode: false,
      locale: params.locale ?? null,
      metadata: merged({}, params.metadata),
      mode,
      payment_intent: null,
      payment_method_types: params.payment_method_types ?? ['card'],
      payment_status: 'unpaid',
      shipping_options: [],
      status: 'open',
      subscription: null,
      success_url: params.success_url,
      url: `${this.url()}/checkout/${id}`,
    };
    this.sessions.set(id, session);
    this.#orders.set(id, { bought, payment: params.payment_intent_data ?? {}, subscription: params.subscription_data ?? {} });
    return session;
  }

  expireCheckoutSession(id: string): StripeCheckoutSession {
    const session = this.find(this.sessions, 'checkout.session', id);
    this.#mustBeOpen(session, 'expired');
    return Object.assign(session, { status: 'expired', url: null });
  }

  createPortalSession(params: ReturnType<typeof calls.createPortalSession>): StripePortalSession {
    const { customer, flow_data: flow } = params;
    if (!this.customers.has(customer)) throw noSuch('customer', customer, 'customer');
    const cancels = flow?.subscription_cancel?.subscription;
    if (flow?.type === 'subscription_cancel') {
      const at = 'flow_data[subscription_cancel][subscription]';
      if (!cancels) throw stripeError(400, { code: 'parameter_missing', param: at, message: `Missing required param: ${at}.` });
      const subscription = this.subscriptions.get(cancels);
      if (subscription?.customer !== customer) throw noSuch('subscription', cancels, at);
      if (subscription.status === 'canceled') throw stripeError(400, { param: at, message: `The subscription ${cancels} is already canceled` });
    } else if (cancels) {
      throw stripeError(400, { param: 'flow_data[subscription_cancel]', message: `You can not pass \`subscription_cancel\` with the flow ${flow!.type}` });
    }
    const after = flow?.after_completion;
    if (after?.type === 'redirect' && !after.redirect) {
      const at = 'flow_data[after_completion][redirect]';
      throw stripeError(400, { code: 'parameter_missing', param: at, message: `Missing required param: ${at}.` });
    }
    const id = this.id('bps');
    const session: StripePortalSession = {
      id,
      object: 'billing_portal.session',
      configuration: `bpc_e2e${this.#run}`,
      created: now(),
      customer,
      flow: flow
        ? {
            after_completion: { hosted_confirmation: null, redirect: after?.redirect ?? null, type: after?.type ?? 'portal_homepage' },
            customer_update: null,
            subscription_cancel: cancels ? { retention: null, subscription: cancels } : null,
            subscription_update: null,
            subscription_update_confirm: null,
            type: flow.type,
          }
        : null,
      livemode: false,
      locale: params.locale ?? null,
      return_url: params.return_url ?? null,
      url: `${this.url()}/portal/${id}`,
    };
    this.portalSessions.set(id, session);
    return session;
  }

  updateSubscription(id: string, params: ReturnType<typeof calls.updateSubscription>): StripeSubscription {
    const subscription = this.find(this.subscriptions, 'subscription', id);
    const { cancel_at_period_end: cancels, items, metadata, payment_behavior: behavior, proration_behavior: proration, trial_end: trialEnd } = params;
    if (subscription.status === 'canceled' && [cancels, items, behavior, proration, trialEnd].some((param) => param !== undefined)) {
      throw stripeError(400, { message: 'A canceled subscription can only update its cancellation_details and metadata.' });
    }
    if (behavior === 'default_incomplete') throw unsupported('a payment that waits to be confirmed', 'payment_behavior');
    // Before anything changes: a refused update changes nothing.
    if (items && trialEnd !== undefined) throw unsupported('new items and a trial in one update');
    const change = items ? this.#itemChange(subscription, items, proration) : undefined;
    if (trialEnd !== undefined) this.#checkTrial(subscription, trialEnd, proration);

    if (metadata) subscription.metadata = merged(subscription.metadata, metadata);
    if (params.cancellation_details) Object.assign(subscription.cancellation_details, params.cancellation_details);
    if (cancels !== undefined) this.cancelAtPeriodEnd(subscription, cancels);
    if (change) this.#changeItem(subscription, change);
    if (trialEnd !== undefined) this.#startTrial(subscription, trialEnd);
    return subscription;
  }

  cancelSubscription(id: string, params: ReturnType<typeof calls.cancelSubscription>): StripeSubscription {
    const subscription = this.find(this.subscriptions, 'subscription', id);
    // Stripe answers for a subscription that is over as for one it never had.
    if (subscription.status === 'canceled') throw noSuch('subscription', id);
    if (params.invoice_now) throw unsupported('a last invoice', 'invoice_now');
    if (params.prorate) throw unsupported('a proration for a cancellation', 'prorate');
    Object.assign(subscription.cancellation_details, params.cancellation_details);
    return this.#end(subscription, 'canceled', 'cancellation_requested');
  }

  createRefund(params: ReturnType<typeof calls.createRefund>): StripeRefund {
    const { charge: chargeId, payment_intent: intentId } = params;
    if (!chargeId && !intentId) {
      throw stripeError(400, { code: 'parameter_missing', message: 'One of the following params should be provided for this request: payment_intent or charge.' });
    }
    if (intentId && !this.paymentIntents.has(intentId)) throw noSuch('payment_intent', intentId, 'payment_intent');
    const id = chargeId ?? this.paymentIntents.get(intentId!)!.latest_charge;
    const charge = this.charges.get(id);
    if (!charge) throw noSuch('charge', id, 'charge');
    if (intentId && charge.payment_intent !== intentId) {
      throw stripeError(400, { param: 'charge', message: `The charge ${id} is not of ${intentId}` });
    }
    if (!charge.paid) throw stripeError(400, { message: `The charge ${id} has failed, so there is nothing to refund` });
    const left = charge.amount - charge.amount_refunded;
    if (left === 0) throw stripeError(400, { code: 'charge_already_refunded', message: `Charge ${id} has already been refunded.` });
    const amount = params.amount ?? left;
    if (amount > left) {
      throw stripeError(400, { param: 'amount', message: `Refund amount (${amount}) is greater than unrefunded amount on charge (${left})` });
    }
    charge.amount_refunded += amount;
    charge.refunded = charge.amount_refunded === charge.amount;
    const refund: StripeRefund = {
      id: this.id('re'),
      object: 'refund',
      amount,
      charge: id,
      created: now(),
      currency: charge.currency,
      metadata: merged({}, params.metadata),
      payment_intent: charge.payment_intent,
      reason: params.reason ?? null,
      status: 'succeeded',
    };
    this.refunds.set(refund.id, refund);
    return refund;
  }

  /** The object, or Stripe's error for an id it does not have. */
  find<T>(objects: Map<string, T>, what: string, id: string): T {
    const object = objects.get(id);
    if (!object) throw noSuch(what, id);
    return object;
  }

  // ── What a customer does on Stripe's pages, and what Stripe does by itself ──

  /** The customer pays: what `checkout.session.completed` carries. */
  completeCheckoutSession(id: string): StripeCheckoutSession {
    const session = this.find(this.sessions, 'checkout.session', id);
    this.#mustBeOpen(session, 'paid');
    const { bought, payment, subscription } = this.#orders.get(id)!;
    const known = session.customer ? this.customers.get(session.customer)! : undefined;
    const email = session.customer_email ?? known?.email ?? null;
    Object.assign(session, {
      status: 'complete',
      payment_status: 'paid',
      url: null,
      customer_details: {
        address: null,
        business_name: null,
        email,
        individual_name: null,
        name: null,
        phone: null,
        tax_exempt: 'none',
        tax_ids: null,
      },
    });
    if (session.consent_collection?.terms_of_service === 'required') session.consent = { promotions: null, terms_of_service: 'accepted' };

    if (session.mode === 'payment') {
      // A guest stays one: Stripe makes no customer for a one-time payment unless it is asked to.
      session.payment_intent = this.#pay({ amount: session.amount_total, currency: session.currency, customer: known ?? null, email, ...payment }).id;
      return session;
    }
    const customer = known ?? this.#createCustomer(email);
    const created = this.#subscribe(customer, bought, session.currency, subscription);
    Object.assign(session, { customer: customer.id, subscription: created.id, invoice: created.latest_invoice });
    return session;
  }

  /** The customer cancels in the portal, or takes it back. */
  cancelAtPeriodEnd(subscription: StripeSubscription, cancels: boolean): StripeSubscription {
    return Object.assign(subscription, {
      cancel_at_period_end: cancels,
      cancel_at: cancels ? subscription.items.data[0]!.current_period_end : null,
      canceled_at: cancels ? now() : null,
      cancellation_details: { ...subscription.cancellation_details, reason: cancels ? 'cancellation_requested' : null },
    });
  }

  /**
   * The period is over: the next one starts, with an invoice that the card pays or
   * declines. A subscription that was to end at the period's end ends.
   */
  renewSubscription(id: string, paid: boolean): { subscription: StripeSubscription; invoice: StripeInvoice | null } {
    const subscription = this.find(this.subscriptions, 'subscription', id);
    if (subscription.status !== 'active' && subscription.status !== 'trialing') {
      throw stripeError(400, { message: `A subscription that is ${subscription.status} does not renew` });
    }
    if (subscription.cancel_at_period_end) return { subscription: this.#end(subscription, 'canceled', 'cancellation_requested'), invoice: null };
    for (const item of subscription.items.data) {
      item.current_period_start = item.current_period_end;
      item.current_period_end = periodEnd(item.current_period_start, item.price.recurring!, subscription.billing_cycle_anchor);
    }
    const charged = subscription.items.data.map((item) => ({ item, amount: amountIn(item.price, subscription.currency) * item.quantity }));
    const invoice = this.#invoice(subscription, 'subscription_cycle', charged, paid);
    subscription.status = paid ? 'active' : 'past_due';
    return { subscription, invoice };
  }

  /** The customer pays an invoice that was open, with another card for instance. */
  payInvoice(id: string): { subscription: StripeSubscription; invoice: StripeInvoice } {
    const invoice = this.find(this.invoices, 'invoice', id);
    if (invoice.status !== 'open') throw stripeError(400, { message: 'Invoice is already paid' });
    const subscription = this.subscriptions.get(invoice.parent.subscription_details.subscription)!;
    const payment = [...this.invoicePayments.values()].find((one) => one.invoice === id)!;
    const intent = this.paymentIntents.get(payment.payment.payment_intent)!;
    intent.payment_method ??= this.customers.get(invoice.customer)!.invoice_settings.default_payment_method;
    intent.latest_charge = this.#charge(intent, true).id;
    Object.assign(intent, { status: 'succeeded', amount_received: intent.amount });
    Object.assign(payment, { status: 'paid', amount_paid: invoice.total, status_transitions: { canceled_at: null, paid_at: now() } });
    Object.assign(invoice, {
      status: 'paid',
      amount_paid: invoice.total,
      amount_remaining: 0,
      attempt_count: invoice.attempt_count + 1,
      auto_advance: false,
      next_payment_attempt: null,
    });
    invoice.status_transitions.paid_at = now();
    if (subscription.status !== 'canceled') subscription.status = 'active';
    return { subscription, invoice };
  }

  /** Stripe gives up on a payment, or the period of a cancelled subscription is over. */
  endSubscription(id: string, status: 'canceled' | 'unpaid'): StripeSubscription {
    const subscription = this.find(this.subscriptions, 'subscription', id);
    if (subscription.status === 'canceled') throw stripeError(400, { message: `The subscription ${id} is already canceled` });
    return this.#end(subscription, status, subscription.cancel_at_period_end ? 'cancellation_requested' : 'payment_failed');
  }

  // ── Parts of the above ──

  #priceOnSale(id: string, at: string): StripePrice {
    const price = this.prices.get(id);
    if (!price) throw noSuch('price', id, at);
    if (!price.active) {
      throw stripeError(400, { param: at, message: 'The price specified is inactive. This field only accepts active prices.' });
    }
    return price;
  }

  #checkMode(mode: 'payment' | 'subscription', bought: Bought): void {
    const recurring = bought.filter(({ price }) => price.recurring);
    if (mode === 'payment' && recurring.length > 0) {
      throw stripeError(400, {
        param: 'line_items',
        message: 'You specified `payment` mode but passed a recurring price. Either switch to `subscription` mode or use only one-time prices.',
      });
    }
    if (mode === 'payment') return;
    if (recurring.length === 0) {
      throw stripeError(400, { param: 'line_items', message: 'You must provide at least one recurring price in `subscription` mode when using prices.' });
    }
    if (recurring.length < bought.length) throw unsupported('a one-time price beside a subscription', 'line_items');
    if (recurring.length > MAX_RECURRING_ITEMS) {
      throw stripeError(400, { param: 'line_items', message: `A subscription can have up to ${MAX_RECURRING_ITEMS} line items with recurring prices, not ${recurring.length}.` });
    }
    const { interval, interval_count: count } = recurring[0]!.price.recurring!;
    if (recurring.some(({ price }) => price.recurring!.interval !== interval || price.recurring!.interval_count !== count)) {
      throw stripeError(400, { param: 'line_items', message: 'Checkout does not support multiple prices with different billing intervals.' });
    }
  }

  #mustBeOpen(session: StripeCheckoutSession, done: string): void {
    if (session.status === 'open') return;
    throw stripeError(400, {
      message: `Only Checkout Sessions with a status in ["open"] can be ${done}. This Checkout Session has a status of \`${session.status}\`.`,
    });
  }

  /** Another card each time, so what an app counts by card stays apart. */
  #createCard(customer: string | null, email: string | null): string {
    const id = this.id('pm');
    this.paymentMethods.set(id, {
      id,
      object: 'payment_method',
      billing_details: { address: null, email, name: null, phone: null, tax_id: null },
      card: { brand: 'visa', country: 'US', exp_month: 12, exp_year: 2034, fingerprint: this.id('fp'), funding: 'credit', last4: '4242' },
      created: now(),
      customer,
      livemode: false,
      type: 'card',
    });
    return id;
  }

  #createCustomer(email: string | null): StripeCustomer {
    const id = this.id('cus');
    const customer: StripeCustomer = {
      id,
      object: 'customer',
      balance: 0,
      created: now(),
      email,
      invoice_settings: { custom_fields: null, default_payment_method: this.#createCard(id, email), footer: null, rendering_options: null },
      livemode: false,
      metadata: {},
    };
    this.customers.set(id, customer);
    return customer;
  }

  #charge(intent: StripePaymentIntent, paid: boolean): StripeCharge {
    const charge: StripeCharge = {
      id: this.id('ch'),
      object: 'charge',
      amount: intent.amount,
      amount_captured: paid ? intent.amount : 0,
      amount_refunded: 0,
      billing_details: { address: null, email: intent.payment_method && this.paymentMethods.get(intent.payment_method)!.billing_details.email, name: null, phone: null, tax_id: null },
      captured: paid,
      created: now(),
      currency: intent.currency,
      customer: intent.customer,
      description: intent.description,
      disputed: false,
      failure_code: paid ? null : 'card_declined',
      livemode: false,
      metadata: intent.metadata,
      paid,
      payment_intent: intent.id,
      payment_method: intent.payment_method,
      refunded: false,
      status: paid ? 'succeeded' : 'failed',
    };
    this.charges.set(charge.id, charge);
    return charge;
  }

  #pay(payment: DataForPayment & { amount: number; currency: string; customer: StripeCustomer | null; email?: string | null; paid?: boolean }): StripePaymentIntent {
    const { amount, currency, customer, description = null, email = null, paid = true } = payment;
    const intent: StripePaymentIntent = {
      id: this.id('pi'),
      object: 'payment_intent',
      amount,
      amount_capturable: 0,
      amount_received: paid ? amount : 0,
      capture_method: 'automatic',
      confirmation_method: 'automatic',
      created: now(),
      currency,
      customer: customer?.id ?? null,
      description,
      latest_charge: '',
      livemode: false,
      metadata: merged({}, payment.metadata),
      payment_method: paid ? (customer?.invoice_settings.default_payment_method ?? this.#createCard(null, email)) : null,
      payment_method_types: ['card'],
      status: paid ? 'succeeded' : 'requires_payment_method',
    };
    this.paymentIntents.set(intent.id, intent);
    intent.latest_charge = this.#charge(intent, paid).id;
    return intent;
  }

  #subscribe(customer: StripeCustomer, bought: Bought, currency: string, { description, metadata }: DataForPayment): StripeSubscription {
    const start = now();
    const id = this.id('sub');
    const items = bought.map(
      ({ price, quantity }): StripeSubscriptionItem => ({
        id: this.id('si'),
        object: 'subscription_item',
        created: start,
        current_period_end: periodEnd(start, price.recurring!),
        current_period_start: start,
        discounts: [],
        metadata: {},
        price,
        quantity,
        subscription: id,
      }),
    );
    const subscription: StripeSubscription = {
      id,
      object: 'subscription',
      automatic_tax: { disabled_reason: null, enabled: false, liability: null },
      billing_cycle_anchor: start,
      billing_mode: { flexible: { proration_discounts: 'included' }, type: 'flexible' },
      billing_schedules: [],
      cancel_at: null,
      cancel_at_period_end: false,
      canceled_at: null,
      cancellation_details: { comment: null, feedback: null, feedback_option: null, reason: null },
      collection_method: 'charge_automatically',
      created: start,
      currency,
      customer: customer.id,
      default_payment_method: customer.invoice_settings.default_payment_method,
      description: description ?? null,
      discounts: [],
      ended_at: null,
      invoice_settings: { account_tax_ids: null, custom_fields: null, description: null, footer: null, issuer: { type: 'self' } },
      items: { object: 'list', url: `/v1/subscription_items?subscription=${id}`, has_more: false, data: items },
      latest_invoice: null,
      livemode: false,
      metadata: merged({}, metadata),
      pause_collection: null,
      pending_update: null,
      schedule: null,
      start_date: start,
      status: 'active',
      trial_end: null,
      trial_start: null,
    };
    this.subscriptions.set(id, subscription);
    const charged = items.map((item) => ({ item, amount: amountIn(item.price, currency) * item.quantity }));
    this.#invoice(subscription, 'subscription_create', charged, true);
    return subscription;
  }

  #invoice(subscription: StripeSubscription, reason: StripeInvoice['billing_reason'], charged: Charged[], paid: boolean): StripeInvoice {
    const created = now();
    const id = this.id('in');
    const customer = this.customers.get(subscription.customer)!;
    const total = charged.reduce((sum, { amount }) => sum + amount, 0);
    const lines = charged.map(
      ({ item, amount, proration = false }): StripeInvoiceLine => ({
        id: this.id('il'),
        object: 'line_item',
        amount,
        currency: subscription.currency,
        description: null,
        discountable: !proration,
        discounts: [],
        invoice: id,
        livemode: false,
        metadata: subscription.metadata,
        parent: {
          invoice_item_details: null,
          subscription_item_details: {
            invoice_item: null,
            proration,
            proration_details: null,
            subscription: subscription.id,
            subscription_item: item.id,
          },
          type: 'subscription_item_details',
        },
        period: { end: item.current_period_end, start: proration ? created : item.current_period_start },
        pricing: { price_details: { price: item.price.id, product: item.price.product }, type: 'price_details', unit_amount_decimal: null },
        quantity: item.quantity,
        subscription: subscription.id,
        subtotal: amount,
      }),
    );
    const invoice: StripeInvoice = {
      id,
      object: 'invoice',
      amount_due: total,
      amount_overpaid: 0,
      amount_paid: paid ? total : 0,
      amount_remaining: paid ? 0 : total,
      amount_shipping: 0,
      attempt_count: 1,
      attempted: true,
      auto_advance: !paid,
      automatic_tax: { disabled_reason: null, enabled: false, liability: null, provider: null, status: null },
      billing_reason: reason,
      collection_method: 'charge_automatically',
      created,
      currency: subscription.currency,
      customer: customer.id,
      customer_email: customer.email,
      default_tax_rates: [],
      discounts: [],
      hosted_invoice_url: `${this.url()}/invoice/${id}`,
      invoice_pdf: `${this.url()}/invoice/${id}?pdf`,
      issuer: { type: 'self' },
      lines: { object: 'list', url: `/v1/invoices/${id}/lines`, has_more: false, data: lines },
      livemode: false,
      metadata: {},
      next_payment_attempt: paid ? null : created + RETRY_AFTER,
      number: `${this.#run.toUpperCase()}-${String(this.invoices.size + 1).padStart(4, '0')}`,
      parent: {
        quote_details: null,
        subscription_details: { metadata: subscription.metadata, subscription: subscription.id },
        type: 'subscription_details',
      },
      payment_settings: { default_mandate: null, payment_method_options: null, payment_method_types: null },
      period_end: created,
      period_start: created,
      post_payment_credit_notes_amount: 0,
      pre_payment_credit_notes_amount: 0,
      starting_balance: 0,
      status: paid ? 'paid' : 'open',
      status_transitions: { finalized_at: created, marked_uncollectible_at: null, paid_at: paid ? created : null, voided_at: null },
      subtotal: total,
      total,
    };
    this.invoices.set(id, invoice);
    subscription.latest_invoice = id;
    // An invoice over nothing, as for a trial, is paid without a payment.
    if (total === 0) return invoice;
    const intent = this.#pay({ amount: total, currency: subscription.currency, customer, paid });
    const payment: StripeInvoicePayment = {
      id: this.id('inpay'),
      object: 'invoice_payment',
      amount_paid: paid ? total : null,
      amount_requested: total,
      created,
      currency: subscription.currency,
      invoice: id,
      is_default: true,
      livemode: false,
      payment: { payment_intent: intent.id, type: 'payment_intent' },
      status: paid ? 'paid' : 'open',
      status_transitions: { canceled_at: null, paid_at: paid ? created : null },
    };
    this.invoicePayments.set(payment.id, payment);
    return invoice;
  }

  #itemChange(
    subscription: StripeSubscription,
    items: { id?: string; price?: string; quantity?: number }[],
    proration: 'always_invoice' | 'create_prorations' | 'none' | undefined,
  ): ItemChange {
    // A form cannot carry an empty list, so there is a first one.
    const [change, ...more] = items as [(typeof items)[number], ...typeof items];
    if (more.length > 0) throw unsupported('a change of several items at once', 'items');
    if (!change.id) throw unsupported('another item. Without the `id` of the one it has, Stripe adds the price beside it, and bills both', 'items[0][id]');
    const item = subscription.items.data.find((one) => one.id === change.id);
    if (!item) throw noSuch('subscription_item', change.id, 'items[0][id]');
    const price = change.price ? this.#priceOnSale(change.price, 'items[0][price]') : item.price;
    if (!price.recurring) throw stripeError(400, { param: 'items[0][price]', message: 'The price specified is set to `type=one_time` but this field only accepts prices with `type=recurring`.' });
    amountIn(price, subscription.currency);
    if (price.recurring.interval !== item.price.recurring!.interval || price.recurring.interval_count !== item.price.recurring!.interval_count) {
      throw unsupported('a change of the billing interval', 'items[0][price]');
    }
    if (proration === undefined || proration === 'create_prorations') {
      throw unsupported('prorations that wait for the next invoice, which are the default. Say `always_invoice` or `none`', 'proration_behavior');
    }
    const changed = { price, quantity: change.quantity ?? item.quantity };
    // A trial has nothing paid that could be given back.
    if (proration === 'none' || subscription.status === 'trialing') return { item, changed, charged: [] };

    // The rest of the period: the old price given back, the new one charged.
    const { current_period_start: start, current_period_end: end } = item;
    const left = Math.min(1, Math.max(0, (end - now()) / (end - start)));
    const rest = (one: Pick<StripeSubscriptionItem, 'price' | 'quantity'>) => Math.round(amountIn(one.price, subscription.currency) * one.quantity * left);
    if (rest(changed) < rest(item)) throw unsupported('the credit that a cheaper price leaves', 'proration_behavior');
    return {
      item,
      changed,
      charged: [
        { item: { ...item }, amount: -rest(item), proration: true },
        { item: { ...item, ...changed }, amount: rest(changed), proration: true },
      ],
    };
  }

  #changeItem(subscription: StripeSubscription, { item, changed, charged }: ItemChange): void {
    Object.assign(item, changed);
    if (charged.length > 0) this.#invoice(subscription, 'subscription_update', charged, true);
  }

  #checkTrial(subscription: StripeSubscription, trialEnd: number, proration: string | undefined): void {
    if (proration !== 'none') throw unsupported('a trial with prorations. Say `proration_behavior: none`', 'proration_behavior');
    if (trialEnd <= now()) throw stripeError(400, { param: 'trial_end', message: 'Invalid timestamp: must be an integer Unix timestamp in the future.' });
    const limit = periodEnd(subscription.billing_cycle_anchor, { interval: 'year', interval_count: 2 });
    if (trialEnd > limit) throw stripeError(400, { param: 'trial_end', message: 'A trial can end at most two years from `billing_cycle_anchor`.' });
  }

  /** The next renewal moves to the end of the trial, and an invoice over nothing says so. */
  #startTrial(subscription: StripeSubscription, trialEnd: number): void {
    const start = now();
    Object.assign(subscription, { status: 'trialing', trial_start: start, trial_end: trialEnd, billing_cycle_anchor: trialEnd });
    for (const item of subscription.items.data) Object.assign(item, { current_period_start: start, current_period_end: trialEnd });
    if (subscription.cancel_at_period_end) subscription.cancel_at = trialEnd;
    this.#invoice(subscription, 'subscription_update', subscription.items.data.map((item) => ({ item, amount: 0 })), true);
  }

  #end(subscription: StripeSubscription, status: 'canceled' | 'unpaid', reason: 'cancellation_requested' | 'payment_failed'): StripeSubscription {
    // Nobody tries the card again.
    for (const invoice of this.invoices.values()) {
      if (invoice.parent.subscription_details.subscription === subscription.id) Object.assign(invoice, { auto_advance: false, next_payment_attempt: null });
    }
    if (status === 'unpaid') return Object.assign(subscription, { status });
    const at = now();
    return Object.assign(subscription, {
      status,
      canceled_at: subscription.canceled_at ?? at,
      ended_at: at,
      cancellation_details: { ...subscription.cancellation_details, reason },
    });
  }
}

interface DataForPayment {
  description?: string;
  metadata?: Record<string, string>;
}

interface ItemChange {
  item: StripeSubscriptionItem;
  changed: { price: StripePrice; quantity: number };
  charged: Charged[];
}

function amountIn(price: StripePrice, currency: string): number {
  const amount = price.currency_options![currency]?.unit_amount;
  if (amount === undefined || amount === null) {
    const has = Object.keys(price.currency_options!).join(', ');
    throw stripeError(400, { param: 'currency', message: `The price ${price.id} only supports ${has}. This doesn't match the expected currency: ${currency}.` });
  }
  return amount;
}

/** An empty value takes the key off, as at Stripe. */
function merged(before: Record<string, string>, change: Record<string, string> = {}): Record<string, string> {
  return Object.fromEntries(Object.entries({ ...before, ...change }).filter(([, value]) => value !== ''));
}
