// The fields of Stripe's objects that this stand-in fills, in the shapes of API
// version 2025-03-31 and later. A test holds each against Stripe's own types.

import type { Feedback, Locale, RefundReason } from './calls.js';

type Metadata = Record<string, string>;
type Issuer = { type: 'self' };
type BillingDetails = { address: null; email: string | null; name: null; phone: null; tax_id: null };

export interface List<T> {
  object: 'list';
  url: string;
  has_more: boolean;
  data: T[];
}

export interface StripePrice {
  id: string;
  object: 'price';
  active: boolean;
  billing_scheme: 'per_unit';
  created: number;
  currency: string;
  /** Only when the request expands it. */
  currency_options?: Record<string, { unit_amount: number | null }>;
  livemode: boolean;
  lookup_key: string | null;
  metadata: Metadata;
  product: string;
  recurring: { interval: 'day' | 'week' | 'month' | 'year'; interval_count: number; usage_type: 'licensed'; meter: null; trial_period_days: null } | null;
  type: 'one_time' | 'recurring';
  unit_amount: number;
}

export interface StripeCheckoutSession {
  id: string;
  object: 'checkout.session';
  allow_promotion_codes: boolean | null;
  amount_subtotal: number;
  amount_total: number;
  automatic_tax: { enabled: false; liability: null; provider: null; status: null };
  billing_address_collection: 'auto' | 'required' | null;
  cancel_url: string | null;
  client_reference_id: string | null;
  consent: { promotions: null; terms_of_service: 'accepted' | null } | null;
  consent_collection: { payment_method_reuse_agreement: null; promotions: null; terms_of_service: 'none' | 'required' | null } | null;
  created: number;
  currency: string;
  custom_fields: never[];
  custom_text: Record<'after_submit' | 'submit' | 'terms_of_service_acceptance', { message: string } | null> & { shipping_address: null };
  customer: string | null;
  customer_details: {
    address: null;
    business_name: null;
    email: string | null;
    individual_name: null;
    name: null;
    phone: null;
    tax_exempt: 'none';
    tax_ids: null;
  } | null;
  customer_email: string | null;
  expires_at: number;
  invoice: string | null;
  livemode: boolean;
  locale: Locale | null;
  metadata: Metadata;
  mode: 'payment' | 'subscription';
  payment_intent: string | null;
  payment_method_types: 'card'[];
  payment_status: 'paid' | 'unpaid';
  shipping_options: never[];
  status: 'complete' | 'expired' | 'open';
  subscription: string | null;
  success_url: string;
  /** The page to pay on. Null once the session is not open. */
  url: string | null;
}

export interface StripeSubscriptionItem {
  id: string;
  object: 'subscription_item';
  created: number;
  current_period_end: number;
  current_period_start: number;
  discounts: never[];
  metadata: Metadata;
  price: StripePrice;
  quantity: number;
  subscription: string;
}

export interface StripeSubscription {
  id: string;
  object: 'subscription';
  automatic_tax: { disabled_reason: null; enabled: false; liability: null };
  billing_cycle_anchor: number;
  billing_mode: { flexible: { proration_discounts: 'included' }; type: 'flexible' };
  billing_schedules: never[];
  cancel_at: number | null;
  cancel_at_period_end: boolean;
  canceled_at: number | null;
  cancellation_details: {
    comment: string | null;
    feedback: Feedback | null;
    feedback_option: null;
    reason: 'cancellation_requested' | 'payment_failed' | null;
  };
  collection_method: 'charge_automatically';
  created: number;
  currency: string;
  customer: string;
  default_payment_method: string | null;
  description: string | null;
  discounts: never[];
  ended_at: number | null;
  invoice_settings: { account_tax_ids: null; custom_fields: null; description: null; footer: null; issuer: Issuer };
  items: List<StripeSubscriptionItem>;
  latest_invoice: string | null;
  livemode: boolean;
  metadata: Metadata;
  pause_collection: null;
  pending_update: null;
  schedule: null;
  start_date: number;
  status: 'active' | 'canceled' | 'past_due' | 'trialing' | 'unpaid';
  trial_end: number | null;
  trial_start: number | null;
}

export interface StripeCustomer {
  id: string;
  object: 'customer';
  balance: number;
  created: number;
  email: string | null;
  invoice_settings: { custom_fields: null; default_payment_method: string | null; footer: null; rendering_options: null };
  livemode: boolean;
  metadata: Metadata;
}

export interface StripePaymentMethod {
  id: string;
  object: 'payment_method';
  billing_details: BillingDetails;
  card: { brand: string; country: string; exp_month: number; exp_year: number; fingerprint: string; funding: string; last4: string };
  created: number;
  customer: string | null;
  livemode: boolean;
  type: 'card';
}

export interface StripeInvoiceLine {
  id: string;
  object: 'line_item';
  amount: number;
  currency: string;
  description: string | null;
  discountable: boolean;
  discounts: never[];
  invoice: string;
  livemode: boolean;
  metadata: Metadata;
  parent: {
    invoice_item_details: null;
    subscription_item_details: {
      invoice_item: null;
      proration: boolean;
      proration_details: null;
      subscription: string;
      subscription_item: string;
    };
    type: 'subscription_item_details';
  };
  period: { end: number; start: number };
  pricing: { price_details: { price: string; product: string }; type: 'price_details'; unit_amount_decimal: null };
  quantity: number;
  subscription: string;
  subtotal: number;
}

export interface StripeInvoice {
  id: string;
  object: 'invoice';
  amount_due: number;
  amount_overpaid: number;
  amount_paid: number;
  amount_remaining: number;
  amount_shipping: number;
  attempt_count: number;
  attempted: boolean;
  auto_advance: boolean;
  automatic_tax: { disabled_reason: null; enabled: false; liability: null; provider: null; status: null };
  billing_reason: 'subscription_create' | 'subscription_cycle' | 'subscription_update';
  collection_method: 'charge_automatically';
  created: number;
  currency: string;
  customer: string;
  customer_email: string | null;
  default_tax_rates: never[];
  discounts: never[];
  hosted_invoice_url: string;
  /** Leads to a page as well: there is no file. */
  invoice_pdf: string;
  issuer: Issuer;
  lines: List<StripeInvoiceLine>;
  livemode: boolean;
  metadata: Metadata;
  /** Null once it is paid, or nobody tries any more. */
  next_payment_attempt: number | null;
  number: string;
  parent: {
    quote_details: null;
    subscription_details: { metadata: Metadata; subscription: string };
    type: 'subscription_details';
  };
  /** Only when the request expands it. */
  payments?: List<StripeInvoicePayment>;
  payment_settings: { default_mandate: null; payment_method_options: null; payment_method_types: null };
  period_end: number;
  period_start: number;
  post_payment_credit_notes_amount: number;
  pre_payment_credit_notes_amount: number;
  starting_balance: number;
  status: 'open' | 'paid';
  status_transitions: { finalized_at: number; marked_uncollectible_at: null; paid_at: number | null; voided_at: null };
  subtotal: number;
  total: number;
}

export interface StripeInvoicePayment {
  id: string;
  object: 'invoice_payment';
  amount_paid: number | null;
  amount_requested: number;
  created: number;
  currency: string;
  invoice: string;
  is_default: boolean;
  livemode: boolean;
  payment: { payment_intent: string; type: 'payment_intent' };
  status: 'open' | 'paid';
  status_transitions: { canceled_at: null; paid_at: number | null };
}

export interface StripePaymentIntent {
  id: string;
  object: 'payment_intent';
  amount: number;
  amount_capturable: number;
  amount_received: number;
  capture_method: 'automatic';
  confirmation_method: 'automatic';
  created: number;
  currency: string;
  customer: string | null;
  description: string | null;
  latest_charge: string;
  livemode: boolean;
  metadata: Metadata;
  payment_method: string | null;
  payment_method_types: 'card'[];
  status: 'requires_payment_method' | 'succeeded';
}

export interface StripeCharge {
  id: string;
  object: 'charge';
  amount: number;
  amount_captured: number;
  amount_refunded: number;
  billing_details: BillingDetails;
  captured: boolean;
  created: number;
  currency: string;
  customer: string | null;
  description: string | null;
  disputed: boolean;
  failure_code: string | null;
  livemode: boolean;
  metadata: Metadata;
  paid: boolean;
  payment_intent: string;
  payment_method: string | null;
  refunded: boolean;
  status: 'failed' | 'succeeded';
}

export interface StripeRefund {
  id: string;
  object: 'refund';
  amount: number;
  charge: string;
  created: number;
  currency: string;
  metadata: Metadata;
  payment_intent: string;
  reason: RefundReason | null;
  status: 'succeeded';
}

export interface StripePortalSession {
  id: string;
  object: 'billing_portal.session';
  configuration: string;
  created: number;
  customer: string;
  flow: {
    after_completion: {
      hosted_confirmation: null;
      redirect: { return_url: string } | null;
      type: 'hosted_confirmation' | 'portal_homepage' | 'redirect';
    };
    customer_update: null;
    subscription_cancel: { retention: null; subscription: string } | null;
    subscription_update: null;
    subscription_update_confirm: null;
    type: 'payment_method_update' | 'subscription_cancel';
  } | null;
  livemode: boolean;
  locale: Locale | null;
  return_url: string | null;
  url: string;
}
