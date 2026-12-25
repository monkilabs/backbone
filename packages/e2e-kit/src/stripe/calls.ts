import { address, email, flag, integer, list, metadata, object, oneOf, type Param, text, unsupported } from './params.js';

// What each call takes. A test holds every name here against Stripe's own types,
// so none is made up. What Stripe has beyond these is refused, never ignored.

const expand = list(text(), 20);
const page = { limit: integer(1, 100), starting_after: text(), expand };
const message = object({ message: text(1200) }, {});

// prettier-ignore
const LOCALES = [
  'auto', 'bg', 'cs', 'da', 'de', 'el', 'en', 'en-GB', 'es', 'es-419', 'et', 'fi', 'fil', 'fr', 'fr-CA', 'hr', 'hu', 'id', 'it', 'ja', 'ko', 'lt', 'lv',
  'ms', 'mt', 'nb', 'nl', 'pl', 'pt', 'pt-BR', 'ro', 'ru', 'sk', 'sl', 'sv', 'th', 'tr', 'vi', 'zh', 'zh-HK', 'zh-TW',
] as const;
export type Locale = (typeof LOCALES)[number];

const card: Param<'card'> = (value, name) => {
  if (value !== 'card') throw unsupported(`the payment method ${JSON.stringify(value)}, only "card"`, name);
  return value;
};

export const expandOnly = object({}, { expand });

export const listPrices = object(
  {},
  { ...page, active: flag, currency: text(3), lookup_keys: list(text(200), 10), type: oneOf('one_time', 'recurring') },
);

export const createCheckoutSession = object(
  {
    mode: oneOf('payment', 'subscription'),
    line_items: list(object({ price: text(), quantity: integer(1, 999_999) }, {})),
    success_url: address,
  },
  {
    allow_promotion_codes: flag,
    billing_address_collection: oneOf('auto', 'required'),
    cancel_url: address,
    client_reference_id: text(200),
    consent_collection: object({}, { terms_of_service: oneOf('none', 'required') }),
    currency: text(3),
    custom_text: object({}, { after_submit: message, submit: message, terms_of_service_acceptance: message }),
    customer: text(),
    customer_email: email,
    expand,
    expires_at: integer(),
    locale: oneOf(...LOCALES),
    managed_payments: object({}, { enabled: flag }),
    metadata,
    payment_intent_data: object({}, { description: text(1000), metadata }),
    payment_method_types: list(card),
    subscription_data: object({}, { description: text(500), metadata }),
  },
);

const FEEDBACK = ['customer_service', 'low_quality', 'missing_features', 'other', 'switched_service', 'too_complex', 'too_expensive', 'unused'] as const;
export type Feedback = (typeof FEEDBACK)[number];
const cancellationDetails = object({}, { comment: text(), feedback: oneOf(...FEEDBACK) });

export const updateSubscription = object(
  {},
  {
    cancel_at_period_end: flag,
    cancellation_details: cancellationDetails,
    expand,
    items: list(object({}, { id: text(), price: text(), quantity: integer(1, 999_999) }), 20),
    metadata,
    payment_behavior: oneOf('allow_incomplete', 'default_incomplete', 'error_if_incomplete', 'pending_if_incomplete'),
    proration_behavior: oneOf('always_invoice', 'create_prorations', 'none'),
    trial_end: integer(),
  },
);

export const cancelSubscription = object({}, { cancellation_details: cancellationDetails, expand, invoice_now: flag, prorate: flag });

export const listInvoices = object(
  {},
  { ...page, customer: text(), status: oneOf('draft', 'open', 'paid', 'uncollectible', 'void'), subscription: text() },
);

export const listInvoicePayments = object(
  {},
  {
    ...page,
    invoice: text(),
    payment: object({ type: oneOf('payment_intent') }, { payment_intent: text() }),
    status: oneOf('canceled', 'open', 'paid'),
  },
);

const REFUND_REASONS = ['duplicate', 'fraudulent', 'requested_by_customer'] as const;
export type RefundReason = (typeof REFUND_REASONS)[number];

export const createRefund = object(
  {},
  {
    amount: integer(1),
    charge: text(),
    expand,
    metadata,
    payment_intent: text(),
    reason: oneOf(...REFUND_REASONS),
  },
);

export const createPortalSession = object(
  { customer: text() },
  {
    expand,
    flow_data: object(
      { type: oneOf('payment_method_update', 'subscription_cancel') },
      {
        after_completion: object(
          { type: oneOf('hosted_confirmation', 'portal_homepage', 'redirect') },
          { redirect: object({ return_url: address }, {}) },
        ),
        subscription_cancel: object({ subscription: text() }, {}),
      },
    ),
    locale: oneOf(...LOCALES),
    return_url: address,
  },
);
