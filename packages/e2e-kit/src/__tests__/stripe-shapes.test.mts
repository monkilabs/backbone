import type Stripe from 'stripe';
import { describe, expect, it } from 'vitest';
import type * as calls from '../stripe/calls.js';
import type * as objects from '../stripe/objects.js';
import { parseForm } from '../stripe/params.js';
import { periodEnd } from '../stripe/prices.js';

// Every name and value of the stand-in's calls and objects, held against
// Stripe's own types. The type checker does this one: a made-up field, or a
// value Stripe does not have, does not compile.

/** Where `Ours` has a name or a value that `Real` does not, all the way in. `never` when it fits. */
type Wrong<Ours, Real, At extends string = ''> = Ours extends readonly (infer One)[]
  ? Wrong<One, Real extends readonly (infer RealOne)[] ? RealOne : never, `${At}[]`>
  : Ours extends object
    ? { [K in keyof Ours & string]-?: K extends NamesOf<Real> ? Wrong<Exclude<Ours[K], undefined>, ValueOf<Real, K>, `${At}.${K}`> : `${At}.${K}` }[keyof Ours & string]
    : Ours extends (Ours extends string ? Text<Real> : Real)
      ? never
      : At;
/** The SDK types an enum as its values or any other string. The values alone, and any text where there are none. */
type Text<Real> = [Named<Real>] extends [never] ? Real : Named<Real>;
type Named<Real> = Real extends string ? ('no value of any enum' extends Real ? never : Real) : never;
type NamesOf<Real> = Real extends object ? keyof Real : never;
type ValueOf<Real, K> = Real extends object ? (K extends keyof Real ? Real[K] : never) : never;

/** What Stripe fills every time and `Ours` does not have. What can be null or left out at Stripe may be left out here. */
type Missing<Ours, Real> = { [K in keyof Real & string]-?: null extends Real[K] ? never : undefined extends Real[K] ? never : K extends keyof Ours ? never : K }[keyof Real & string];

/** Does not compile when something is wrong, and the error says where. */
const nothing = <_ extends never>(): void => undefined;
type Taken<F extends (...args: never[]) => unknown> = ReturnType<F>;

describe('compared with the types of Stripe', () => {
  it('takes only parameters that exist', () => {
    nothing<Wrong<Taken<typeof calls.listPrices>, Stripe.PriceListParams>>();
    nothing<Wrong<Taken<typeof calls.createCheckoutSession>, Stripe.Checkout.SessionCreateParams>>();
    nothing<Wrong<Taken<typeof calls.updateSubscription>, Stripe.SubscriptionUpdateParams>>();
    nothing<Wrong<Taken<typeof calls.cancelSubscription>, Stripe.SubscriptionCancelParams>>();
    nothing<Wrong<Taken<typeof calls.listInvoices>, Stripe.InvoiceListParams>>();
    nothing<Wrong<Taken<typeof calls.listInvoicePayments>, Stripe.InvoicePaymentListParams>>();
    nothing<Wrong<Taken<typeof calls.createRefund>, Stripe.RefundCreateParams>>();
    nothing<Wrong<Taken<typeof calls.createPortalSession>, Stripe.BillingPortal.SessionCreateParams>>();
    // The check itself can fail.
    // @ts-expect-error -- there is no such parameter
    nothing<Wrong<{ customer: string; costumer: string }, Stripe.BillingPortal.SessionCreateParams>>();
    // @ts-expect-error -- nor one further in
    nothing<Wrong<{ customer: string; flow_data: { type: 'payment_method_update'; kind: string } }, Stripe.BillingPortal.SessionCreateParams>>();
    // @ts-expect-error -- nor such a value
    nothing<Wrong<{ reason: 'regret' }, Stripe.RefundCreateParams>>();
  });

  it('gives only fields that exist', () => {
    nothing<Wrong<objects.StripePrice, Stripe.Price>>();
    nothing<Wrong<objects.StripeCheckoutSession, Stripe.Checkout.Session>>();
    nothing<Wrong<objects.StripeSubscription, Stripe.Subscription>>();
    nothing<Wrong<objects.StripeSubscriptionItem, Stripe.SubscriptionItem>>();
    nothing<Wrong<objects.StripeCustomer, Stripe.Customer>>();
    nothing<Wrong<objects.StripePaymentMethod, Stripe.PaymentMethod>>();
    nothing<Wrong<objects.StripeInvoice, Stripe.Invoice>>();
    nothing<Wrong<objects.StripeInvoiceLine, Stripe.InvoiceLineItem>>();
    nothing<Wrong<objects.StripeInvoicePayment, Stripe.InvoicePayment>>();
    nothing<Wrong<objects.StripePaymentIntent, Stripe.PaymentIntent>>();
    nothing<Wrong<objects.StripeCharge, Stripe.Charge>>();
    nothing<Wrong<objects.StripeRefund, Stripe.Refund>>();
    nothing<Wrong<objects.StripePortalSession, Stripe.BillingPortal.Session>>();
    // @ts-expect-error -- the check itself can fail
    nothing<Wrong<{ id: string; payed: boolean }, Stripe.Invoice>>();
    // @ts-expect-error -- and so it does for a value
    nothing<Wrong<{ status: 'payed' }, Stripe.Invoice>>();
  });
});

describe('compared with the types of Stripe, an object', () => {
  it('has every field that Stripe always fills', () => {
    nothing<Missing<objects.StripePrice, Stripe.Price>>();
    nothing<Missing<objects.StripeCheckoutSession, Stripe.Checkout.Session>>();
    nothing<Missing<objects.StripeSubscription, Stripe.Subscription>>();
    // The README names this one.
    nothing<Exclude<Missing<objects.StripeSubscriptionItem, Stripe.SubscriptionItem>, 'plan'>>();
    nothing<Missing<objects.StripeCustomer, Stripe.Customer>>();
    nothing<Missing<objects.StripePaymentMethod, Stripe.PaymentMethod>>();
    nothing<Missing<objects.StripeInvoice, Stripe.Invoice>>();
    nothing<Missing<objects.StripeInvoiceLine, Stripe.InvoiceLineItem>>();
    nothing<Missing<objects.StripeInvoicePayment, Stripe.InvoicePayment>>();
    nothing<Missing<objects.StripePaymentIntent, Stripe.PaymentIntent>>();
    nothing<Missing<objects.StripeCharge, Stripe.Charge>>();
    nothing<Missing<objects.StripeRefund, Stripe.Refund>>();
    nothing<Missing<objects.StripePortalSession, Stripe.BillingPortal.Session>>();
    // @ts-expect-error -- the check itself can fail
    nothing<Missing<Omit<objects.StripeInvoice, 'issuer'>, Stripe.Invoice>>();
  });
});

describe('a period', () => {
  const at = (date: string) => Date.parse(date) / 1000;
  const month = { interval: 'month', interval_count: 1 } as const;

  it.each([
    ['2027-01-31T10:00:00Z', month, undefined, '2027-02-28T10:00:00Z'],
    ['2027-02-28T10:00:00Z', month, '2027-01-31T10:00:00Z', '2027-03-31T10:00:00Z'],
    ['2027-12-15T00:00:00Z', month, undefined, '2028-01-15T00:00:00Z'],
    ['2027-11-30T00:00:00Z', { interval: 'month', interval_count: 3 } as const, undefined, '2028-02-29T00:00:00Z'],
    ['2028-02-29T00:00:00Z', { interval: 'year', interval_count: 1 } as const, undefined, '2029-02-28T00:00:00Z'],
    ['2027-03-27T12:00:00Z', { interval: 'week', interval_count: 2 } as const, undefined, '2027-04-10T12:00:00Z'],
    ['2027-03-27T12:00:00Z', { interval: 'day', interval_count: 1 } as const, undefined, '2027-03-28T12:00:00Z'],
  ])('from %s', (start, recurring, anchor, end) => {
    expect(new Date(periodEnd(at(start), recurring, anchor === undefined ? undefined : at(anchor)) * 1000).toISOString()).toBe(end.replace('Z', '.000Z'));
  });
});

it('reads a form as Stripe writes one', () => {
  const plain = (value: unknown) => JSON.parse(JSON.stringify(value)) as unknown;
  expect(plain(parseForm('a[0][b]=1&a[0][c][d]=2&expand[]=x&expand[]=y&t=a%20%26+b'))).toEqual({
    a: { 0: { b: '1', c: { d: '2' } } },
    expand: { 0: 'x', 1: 'y' },
    t: 'a & b',
  });
  // Names that mean something to an object are only names here.
  expect(Object.keys(parseForm('__proto__[x]=1&constructor=2'))).toEqual(['__proto__', 'constructor']);
  expect(({} as { x?: string }).x).toBeUndefined();
});
