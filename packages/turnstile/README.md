# @monkilabs/turnstile

Checks a [Cloudflare Turnstile](https://developers.cloudflare.com/turnstile/)
token on the server, with an answer for every way it can go wrong, and shows the
widget in a React form. And, for rate limits on a site behind Cloudflare, tells
one visitor from another.

```bash
npm install @monkilabs/turnstile
```

```ts
import { clientIp, verifyTurnstile } from '@monkilabs/turnstile';

const result = await verifyTurnstile({
  token: body.turnstileToken,
  secret: process.env.TURNSTILE_SECRET_KEY,
  remoteIp: clientIp(request.headers),
});
if (!result.ok) {
  console.error('Turnstile:', result.reason, result.detail);
  return Response.json({ error: 'security_check' }, { status: 403 });
}
```

## verifyTurnstile

It never throws and never logs. It answers
`{ ok: true, hostname, action }` or `{ ok: false, reason, detail }`, where
`detail` is for your log. It holds no secret and no token, unless a `fetch` of your
own puts one in the error it throws.

| `reason` | What happened | Whose problem |
|----------|---------------|---------------|
| `missing-token` | The request has no token | The visitor's: show the widget again |
| `rejected` | Cloudflare refused the token: forged, older than 5 minutes, or used before | The visitor's: reset the widget |
| `wrong-hostname`, `wrong-action` | A real token, from another site or another form | The visitor's |
| `missing-secret` | The server has no secret. **Nothing was checked** | Yours |
| `invalid-secret` | Cloudflare does not know the secret, so nobody gets through | Yours |
| `unavailable` | Cloudflare could not be reached, timed out, or gave no verdict | Nobody's: answer 503, or let it pass, as the form deserves |

A server without a secret is the case to decide on purpose. To let local
development work without one, say so where you call it:

```ts
const unchecked = !result.ok && result.reason === 'missing-secret' && process.env.NODE_ENV !== 'production';
if (!result.ok && !unchecked) return refuse();
```

A token can be checked once, so reset the widget after any failure, also one that
came later in the same request.

| Option | |
|--------|---|
| `token` | What the browser sent. Any value is safe to pass |
| `secret` | The widget's secret key, or undefined when there is none |
| `remoteIp` | The visitor's address, optional |
| `expectedHostname` | The hostname, or a list of them, the widget must have been solved on. No scheme, no port |
| `expectedAction` | The `action` the widget was rendered with |
| `timeoutMs` | How long to wait for Cloudflare, 5000 by default |
| `fetch` | In place of the global `fetch`, for tests |

Cloudflare's [test secrets](https://developers.cloudflare.com/turnstile/troubleshooting/testing/)
always answer the hostname `example.com` and no action, so leave the two
`expected` options out where you use one.

## The widget in React

`@monkilabs/turnstile/react` needs React 18 or 19, and nothing else.

```tsx
'use client';
import { TurnstileWidget, useTurnstile } from '@monkilabs/turnstile/react';

const check = useTurnstile(process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY);

async function submit(form: FormData) {
  try {
    await send(form, check.token);
  } finally {
    check.renew();
  }
}

<TurnstileWidget check={check} theme="light" language={locale} action="sign-up" />
{check.problem && (
  <p role="alert">
    The security check did not load. <button type="button" onClick={check.renew}>Try again</button>
  </p>
)}
<button disabled={!check.ready}>Send</button>
```

| `useTurnstile` gives | |
|--------|---|
| `token` | What to send. Null until the widget gives one, and again once it expired |
| `ready` | The form can be sent: there is a token, or no widget |
| `renew()` | Drops the token and resets the widget. A token works once, and the widget does not know that it was used: call this after every submission the form stays open for |
| `problem` | Why no token came: `script-failed` (offline, or a blocker), `render-failed` (Cloudflare refused the site key or the `action` as written; its message is in the console), `unsupported` (the browser), or [Cloudflare's code](https://developers.cloudflare.com/turnstile/troubleshooting/client-side-errors/error-codes/). Null once a token comes. Show it, with a button that calls `renew()`, which also loads a script that failed: or the visitor has a form that cannot be sent |
| `enabled` | False without a site key |

**Without a site key the check is off**: no script, no widget, and `ready` is true
from the start. So a form can ship before its keys exist. Set the site key first and
the server's secret second: a server that checks refuses a form without the widget.

The widget is as wide as its form, and Cloudflare's compact one where that is
narrower than 300 px. A form that is hidden and shown again keeps its token. An
`action` takes letters, digits, `-` and `_`, 32 at most. A Content Security Policy needs
`https://challenges.cloudflare.com` in `frame-src` and, without
`'strict-dynamic'`, in `script-src`.

## clientIp and visitorKey

`clientIp(headers)` is the visitor's address: `CF-Connecting-IP`, else
`X-Real-IP`, else undefined. It never reads `X-Forwarded-For`, whose first entry
is whatever the client wrote.

**`CF-Connecting-IP` can be trusted only when nobody reaches your server around
Cloudflare.** Let the server accept connections from
[Cloudflare's addresses](https://www.cloudflare.com/ips/) alone.

`visitorKey(headers)` is the key to count a rate limit under. An IPv4 visitor is
their address. An IPv6 visitor is their /64, because one host usually has a whole
/64 to pick addresses from. Requests without an address share the key `unknown`.

```ts
if (isRateLimited(`contact:${visitorKey(request.headers)}`)) return tooMany();
```

Both take a `Headers`, or anything with its `get`, such as what Next.js's
`await headers()` gives.

## Where it runs

Anywhere with `fetch` and `AbortSignal`: Node.js 22 or newer, Next.js, Convex
(in an action), Deno and Supabase functions. It has no dependencies. It is
CommonJS, which `import` and `require` both load, Jest included.

`@monkilabs/turnstile/react` is for the browser, and React is only needed there.

## Move an app to it

For an app that calls `siteverify` itself. This finds the places:

```bash
git grep -nE 'siteverify|cf-connecting-ip|x-forwarded-for|x-real-ip'
```

1. Install the package.
2. Replace each function that fetches `siteverify` with `verifyTurnstile`, and
   delete it and its tests. Keep the tests of the routes that call it.
   - Where it threw, or answered a boolean, test `result.ok`.
   - Where it let every token pass without a secret, write the exception for
     `missing-secret` from above, or that server refuses everyone.
   - `unavailable` used to be a thrown network error or a plain "no". Decide what
     the form answers.
3. Delete the file with the app's own `clientIp`, and import it from here.
   - It takes the headers: `clientIp(request.headers)`, not `clientIp(request)`.
   - Without an address it is undefined. Write `clientIp(headers) ?? 'unknown'`
     where a text is stored, and send no `remoteip` made of that word. Store null
     in an address column, such as Postgres `inet`, which refuses the word.
4. Count rate limits under `visitorKey(headers)` in place of the address.

[packages/README.md](https://github.com/monkilabs/backbone/blob/main/packages/README.md)
says how the package is checked and released.
