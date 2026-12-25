# @monkilabs/e2e-kit

Stand-ins for Stripe, Resend, RevenueCat and Unleash that run on your machine, so
an end-to-end test can sign up with a real code, pay and be refunded without an
account anywhere. They refuse what the real services refuse: a stand-in that
forgives more hides the bug until a customer meets it.

```bash
npm install --save-dev @monkilabs/e2e-kit
```

| Stand-in | What the app sees | What the test uses |
|----------|-------------------|--------------------|
| [`email`](#email) | Resend's `POST /emails` | `emailSink`, `codeIn`, `linkIn` |
| [`stripe`](#stripe) | Stripe's API, hosted pages and signed events | `stripeFake`, `stripeWebhook` |
| [`revenuecat`](#revenuecat) | RevenueCat's REST API v1 and signed events | `revenueCatFake`, `revenueCatWebhook` |
| [`unleash`](#unleash) | Unleash's client API | `unleashFake` |
| [`plain-http`](#webkit-on-http) | A proxy that lets WebKit use a production build on `http://localhost` | |

## Keep them away from production

Two sides guard this, and the second one is yours.

**The package.** Each stand-in listens on 127.0.0.1 and has no option for another
address. Each helper for a test refuses an address that is not on this machine, so
it cannot send an event to a real deployment or settle a payment there. A live
Stripe key (`sk_live_…`, `rk_live_…`) is refused, and so is a key that looks like a
real one of Resend or RevenueCat.

**Your app.** It decides where it sends its calls, so a variable set on the wrong
deployment could send real payments and codes to nowhere. Use a stand-in only when
all three hold, and throw when one does not:

1. a switch is on that no real deployment sets;
2. the deployment itself is on this machine;
3. the stand-in is on this machine.

Neither of the first two is enough alone. A variable is one command away on any
deployment, and a server behind a proxy may take itself for `localhost`. Copy this
into the app; the package itself stays a dev dependency:

```ts
// standIn.ts
const LOOPBACK = ['127.0.0.1', 'localhost', '[::1]'];

function onThisMachine(address: string | undefined): boolean {
  try {
    return LOOPBACK.includes(new URL(address ?? '').hostname);
  } catch {
    return false;
  }
}

/** The stand-in that replaces a service in an end-to-end test, or undefined for the service itself. */
export function standIn(name: string, address: string | undefined, env: { switch: string | undefined; deployment: string | undefined }): string | undefined {
  if (!address) return undefined;
  if (env.switch !== 'true') throw new Error(`${name} is set, but E2E_STAND_INS is not "true"`);
  if (!onThisMachine(env.deployment)) throw new Error(`${name} is set, but this deployment is not on this machine`);
  if (!onThisMachine(address)) throw new Error(`${name} must be an address on this machine`);
  return address.replace(/\/+$/, '');
}
```

```ts
// The one place that makes a Stripe client.
const at = standIn('E2E_STRIPE_URL', process.env.E2E_STRIPE_URL, {
  switch: process.env.E2E_STAND_INS,
  // The address of the deployment, as the platform sets it. Convex: CONVEX_CLOUD_URL.
  deployment: process.env.CONVEX_CLOUD_URL,
});
const { hostname, port } = new URL(at ?? 'https://api.stripe.com');
export const stripe = new Stripe(key, at ? { host: hostname, port, protocol: 'http' } : {});
```

It throws rather than fall back to the real service, which a test would then call.
Test it: with each of the three missing, it must throw.

## Start them

From a script, before the backend and the app:

```bash
MAIL=$(npx e2e-kit email --port 4601 --detach)
STRIPE=$(npx e2e-kit stripe --port 4602 --prices e2e/prices.json --detach)
FLAGS=$(npx e2e-kit unleash --port 4603 --on new-checkout --off sale --detach)
trap 'npx e2e-kit stop "$MAIL" "$STRIPE" "$FLAGS"' EXIT
```

`--detach` prints the address once the stand-in answers, and fails when the port is
taken: an old one with old emails in it is never taken for the new one. Without
`--port` it takes a free port. `--log <file>` keeps what it writes, which is one
line for each request it refused. `npx e2e-kit --help` lists the rest.

Or from Playwright, for `plain-http` and for stand-ins that only the browser's
server needs:

```ts
webServer: [
  { command: 'npx e2e-kit email --port 4601', url: 'http://127.0.0.1:4601/__e2e/ready' },
  { command: 'npm start -- --port 4200', url: 'http://localhost:4200' },
],
```

Or in a test process: `startEmailSink`, `startStripeFake`, `startRevenueCatFake`,
`startUnleashFake` and `startPlainHttp` give `{ url, port, close() }`.

They keep everything in memory and forget it when they stop. **One stand-in serves
all tests at once**, so give each test its own user: `freshEmail()` makes an
address.

## A test

```ts
import { expect, test } from '@playwright/test';
import { codeIn, emailSink, freshEmail, stripeFake, stripeWebhook, successUrl } from '@monkilabs/e2e-kit';

const mail = emailSink(process.env.E2E_EMAIL_URL);
const stripe = stripeFake(process.env.E2E_STRIPE_URL);
const webhook = stripeWebhook({ url: process.env.E2E_STRIPE_WEBHOOK_URL, secret: process.env.E2E_STRIPE_WEBHOOK_SECRET });

test('buys a subscription, and the card is declined a month later', async ({ page }) => {
  const email = freshEmail();
  await page.goto('/sign-up');
  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: 'Send code' }).click();
  await page.getByLabel('Code').fill(codeIn(await mail.waitFor(email, { subject: /code/ }), 6));

  await page.getByRole('button', { name: 'Subscribe' }).click();
  const session = await stripe.pay((await stripe.checkoutOn(page)).id);
  await webhook.send('checkout.session.completed', session);
  await page.goto(successUrl(session));
  await expect(page.getByText('Thank you')).toBeVisible();

  const { subscription, invoice } = await stripe.renew(session.subscription!, { paid: false });
  await webhook.send('customer.subscription.updated', subscription, { previousAttributes: { status: 'active' } });
  await webhook.send('invoice.payment_failed', invoice!);
  await expect(page.getByText('Your card was declined')).toBeVisible();
});
```

`refused()` of the Stripe and RevenueCat helpers lists the requests the stand-in
turned down. Look at it at the end of a run: an app that catches an error shows
nothing of it.

## email

Every email to `POST /emails` is kept, and none is sent.

| `emailSink(url).` | |
|---|---|
| `waitFor(address, { subject, after, timeout })` | The newest email to an address, `cc` and `bcc` too. `after: previous` waits for the next one: a second code, not the first again |
| `last(address)`, `to(address)` | The newest one, or all of them, without waiting |

`codeIn(email, 6)` is the six-digit code in it, or what a pattern of yours finds. It
reads what a person sees, so a colour in the markup is no code, and it throws when
there is no code or more than one. `linkIn(email, '/reset')` is the first link that
contains this.

It refuses, as Resend does: a missing or unknown field, an address that is none, an
email without content, more than 50 recipients, an idempotency key used again for
another email.

**It does not** know Resend's other calls (they answer 501), and takes what Resend
would turn down for reasons of your account: a sender domain you have not verified,
a recipient on `example.com`, too many requests a second.

## stripe

It needs the prices your app sells, in a file:

```json
[
  { "lookupKey": "basic", "amounts": { "eur": 900, "usd": 1000 }, "interval": "month" },
  { "id": "price_pack", "amounts": { "eur": 300 } }
]
```

The first amount is in the price's own currency. A price without an `interval` is
sold once. `intervalCount: 3` with `month` bills every quarter, and `active: false`
is a price taken off sale. The id is `price_<lookupKey>` unless you give one.

What the app can call:

| Object | Calls |
|--------|-------|
| Prices | list, retrieve |
| Checkout sessions | create, retrieve, expire |
| Subscriptions | retrieve, update, cancel |
| Invoices, invoice payments | list; invoices also retrieve |
| Customers, payment intents, charges | retrieve |
| Refunds | create, retrieve |
| Billing portal sessions | create |

Everything else answers 400 with the code `e2e_kit_unsupported`. So do an unknown
parameter (`parameter_unknown`), a missing one, a value of the wrong kind, and
combinations Stripe does not take. `expand` works as at Stripe: without it an
object has only ids, and a price no `currency_options`. The objects have the shapes
of API version 2025-03-31 and later; an older `Stripe-Version` is refused.

What happens at Stripe without your app is up to the test:

| `stripeFake(url).` | |
|---|---|
| `checkoutOn(page)`, `portalOn(page)` | The session the app has just sent the browser to |
| `pay(sessionId)` | The customer pays. There are now a customer, a subscription or a payment, and its invoice |
| `cancelAtPeriodEnd(id, cancels)` | The customer cancels in the portal, or takes it back with `false` |
| `renew(id, { paid })` | The period is over. With `paid: false` the card is declined: the subscription is `past_due`, the invoice open |
| `payInvoice(id)` | The customer pays an open invoice after all |
| `end(id, status)` | Stripe gives up: `canceled` or `unpaid` |

`successUrl(session)` is where Stripe sends the customer afterwards, with the
session's id where the app wrote `{CHECKOUT_SESSION_ID}`.

To see what the app did, ask with Stripe's own SDK:

```ts
const { hostname, port } = new URL(process.env.E2E_STRIPE_URL!);
const api = new Stripe('sk_test_e2e', { host: hostname, port, protocol: 'http' });
expect((await api.subscriptions.retrieve(id)).cancel_at_period_end).toBe(true);
```

**No event is sent by itself.** `stripeWebhook({ url, secret }).send(type, object)`
sends one, signed the way Stripe signs, so the app's own check runs. It throws when
the app does not answer with a 2xx. For the other cases: `secret` forges a
signature, `signedAt` makes it old, `id` delivers an event a second time, and
`expected: 400` waits for a refusal.

**It does not do:**

- card details, 3-D Secure, a declined first payment, or a payment that is
  confirmed later (`default_incomplete`, `pending_update`);
- tax, coupons, promotion codes, trials at checkout, `price_data`, embedded
  checkout, Managed Payments, metered prices, subscription schedules, disputes;
- a change of the billing interval, prorations that wait for the next invoice
  (Stripe's default, so say `always_invoice` or `none`), or the credit that a
  cheaper price leaves;
- another payment method than a card. Each customer pays with a card of their own;
- what depends on your Dashboard: it takes `consent_collection` without the address
  of your terms, which Stripe refuses, and the portal allows everything.

## revenuecat

It answers `GET` and `DELETE /v1/subscribers/{id}`. A customer nobody knew is made
by reading them, with a 201, as at RevenueCat. Every other call answers 501.

```ts
const store = revenueCatFake(process.env.E2E_REVENUECAT_URL);
const events = revenueCatWebhook({ url: webhookUrl, authorization: process.env.E2E_REVENUECAT_WEBHOOK_AUTH });

const sale = await store.sell(userId, { productId: 'monthly', price: { amount: 9.99, currency: 'EUR' } });
await events.send('INITIAL_PURCHASE', { appUserId: userId, sale });
const refunded = await store.change(userId, sale, { refunded_at: new Date().toISOString() });
await events.send('CANCELLATION', { appUserId: userId, sale: refunded }, { fields: { cancel_reason: 'CUSTOMER_SUPPORT' } });
```

`set` gives a customer anything else, and `reads` counts how often the app asked.
With `secret`, events carry `X-RevenueCat-Webhook-Signature`.

**It does not** know your products and entitlements: set the entitlements a test
needs. It has nothing for the SDK inside a mobile app, and no API v2.

## unleash

The flags you start it with, on or off for everybody, at `http://127.0.0.1:<port>/api`.
It wants an `Authorization` header, as Unleash does. `unleashFake(url).set({ sale: true })`
switches one, and refuses a flag it was not started with. The app sees that when it
asks next; a page built with a flag keeps it. `flagDefinitions({ sale: true })` is
the same answer as an object, for a snapshot.

**It does not** know strategies, segments, variants or the Frontend API: a flag is on
or off.

## WebKit on http

A production build sends `upgrade-insecure-requests` and `Secure` cookies. On
`http://localhost` Chromium makes an exception for both. WebKit does not, so it asks
for every script over https and drops the session. Put this before the app, and
point WebKit's `baseURL` at it:

```bash
npx e2e-kit plain-http --port 4201 --target 4200
```

It takes off those two and passes on everything else, but no WebSockets.

[packages/README.md](https://github.com/monkilabs/backbone/blob/main/packages/README.md)
says how the package is checked and released.
