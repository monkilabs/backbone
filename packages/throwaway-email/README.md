# @monkilabs/throwaway-email

Refuses throwaway email addresses at sign-up. Two checks, in this order:

1. **The list.** The domain, or a parent of it, is one of more than 12,000
   known throwaway domains. No network.
2. **The mail servers.** Services such as mail.tm keep registering new domains,
   which no list keeps up with, but they all receive mail on the service's own
   servers. One DNS question finds them. It also finds a domain that takes no
   mail at all, such as a typo, where a sign-up code would never arrive.

```bash
npm install @monkilabs/throwaway-email
```

```ts
import { checkSignUpEmail } from '@monkilabs/throwaway-email';

const verdict = await checkSignUpEmail(email);
if (verdict !== 'ok') {
  // 'throwaway', 'noMail' or 'malformed': ask for another address.
}
```

Call it on the server, in the step that creates the account, and only there: an
existing account should sign in as before.

## What it answers

| Verdict | When |
|---------|------|
| `ok` | Everything else, including the cases below |
| `throwaway` | The domain is on the list, or its mail goes to a throwaway service |
| `noMail` | The domain does not exist, or cannot receive mail |
| `malformed` | The text is not one plain address such as `jo@example.com` |

It answers `ok`, on purpose, for:

- **A lookup that failed.** An outage at the DNS service, or of the domain's own
  DNS, must not lock real people out. The list still holds. Your logger is told.
- **Names reserved for testing** (`example.com`, `*.test`, `*.example`, …), so
  end-to-end tests can sign up. No code can reach one, so such an account can
  never be verified.

`malformed` is strict, because a caller can skip your form. A mail service also
delivers to `Jo <jo@example.com>` or `jo@(work)example.com`, and each has its own
idea of what else it accepts, so a check that guesses along lets some through. A
name around the address, a comment, a second address, a quoted local part, a
control character, an IP address or a domain without a dot are all refused. Spaces
around the address are not, so trim it before you store it.

A domain in another script counts in its ASCII form (`bücher.example` is
`xn--bcher-kva.example`), for which the runtime needs `URL`; without it, such an
address is `malformed`. So are the few domains with a character that is no letter,
such as the Catalan `l·l.example`, unless they are written in the ASCII form.

## Options

```ts
await checkSignUpEmail(email, {
  // Called when a lookup failed. console.warn by default, and when this one throws.
  warn: (message, { domain, error }) => logger.warn(message, { domain, error }),
  // In place of the global fetch, for tests.
  fetch: fakeFetch,
});
```

The lookup asks Cloudflare's public resolver (`cloudflare-dns.com`) over HTTPS
and waits at most 3 seconds for each of up to three questions. Cloudflare learns
the domain, never the address, and the address is never logged.

## One check without the other

| Import | Exports | Minified | Gzipped |
|--------|---------|----------|---------|
| `@monkilabs/throwaway-email` | everything | 192 kB | 73 kB |
| `@monkilabs/throwaway-email/list` | `isThrowawayDomain`, `emailDomain`, `THROWAWAY_EMAIL_DOMAINS` | 189 kB | 72 kB |
| `@monkilabs/throwaway-email/dns` | `checkMailServers`, `emailDomain`, `isReservedForTesting`, `THROWAWAY_MAIL_HOSTS` | 2.5 kB | 1.3 kB |

The list is nearly all of the size, so keep it out of browser code. Loading it
takes one or two milliseconds.

```ts
import { emailDomain, isThrowawayDomain } from '@monkilabs/throwaway-email/list';

const domain = emailDomain(email); // null: malformed, the same rule as above
const refused = domain === null || isThrowawayDomain(domain);
```

## Where it runs

Anywhere with `fetch` and `AbortSignal`: Node.js 22 or newer, Next.js, Convex
(its default runtime), Deno and Supabase functions. It has no dependencies. It is
CommonJS, which `import` and `require` both load, Jest included.

In a Convex mutation or query, use `/list`: only an action may use the network.

## Move an app to it

For an app that carries the check as files:

1. Install the package.
2. Import `checkSignUpEmail` from it where sign-up calls the app's own. A second
   argument that was a `fetch` becomes `{ fetch }`.
3. Delete the check, the list, the script that refreshes the list, and the tests
   of all three. Keep the test that sign-up refuses a throwaway address.
4. Look for what still names the deleted files: generated code, coverage
   settings, documents.

Then a newer list arrives as a dependency update.

## The list

[disposable-email-domains](https://github.com/disposable-email-domains/disposable-email-domains),
which its authors dedicated to the public domain
([CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/)), and two domains
it lacks. The rest of this package is MIT.

To refresh it, in `packages/throwaway-email`:

```bash
npm run update-list
npm version minor --no-git-tag-version
npm test
```

Read the diff: it is code that ships in every app. A line that is not a plain
domain fails the update, and a test fails when the list holds a large mail
provider.

Reports of a wrong or missing domain belong upstream, where every user of the
list gets the fix.

[packages/README.md](https://github.com/monkilabs/backbone/blob/main/packages/README.md)
says how the package is checked and released.
