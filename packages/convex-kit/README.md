# @monkilabs/convex-kit

Helpers for apps on [Convex](https://www.convex.dev). None of them registers a
function or defines a table: those stay in your app, because Convex names them by
your files.

| Import | What it gives you |
|--------|-------------------|
| [`@monkilabs/convex-kit/testing`](#testing) | A strict in-memory backend: tests run your real functions against your real schema |
| [`…/errors`](#errors-and-eslint) and `…/eslint` | Refusals with a code a client can translate, and the lint rule that asks for one |
| [`…/unsubscribe`](#unsubscribe) | Signed tokens for the unsubscribe link of an email |
| [`…/rate-limit`](#rate-limit) | The arithmetic of a fixed-window rate limit |
| [`…/seeding`](#seeding) | The guard that keeps a seed on a local backend |
| [`…/timing`](#timing) | Constant-time comparison, and an answer that takes as long either way |
| [`…/schema`](#schema) | Which tables can hold a file or an account, and whether you decided about each |
| [`…/telegram`](#telegram) | An alert's text, escaped and without email addresses |

```bash
npm install @monkilabs/convex-kit
```

There is no import without a path, so a function never bundles the test backend.

## testing

```ts
// convex/__tests__/fakeConvex.ts
import { createFakeConvex } from '@monkilabs/convex-kit/testing';
import schema from '../schema';

export const fakeConvex = createFakeConvex({ schema });
```

```ts
// convex/__tests__/orders.test.ts
import * as orders from '../orders';
import { fakeConvex } from './fakeConvex';

it('lists only the orders of the signed-in user', async () => {
  const t = fakeConvex({ functions: { orders } });
  const ada = t.insert('users', { name: 'Ada' });
  t.insert('orders', { user: t.insert('users', { name: 'Bob' }), cents: 500 });
  await t.run(orders.place, { cents: 100 }, { userId: ada });
  expect(await t.run(orders.mine, {}, { userId: ada })).toMatchObject([{ user: ada, cents: 100 }]);
});
```

Your functions import `./_generated/server` and `./_generated/api`. Map both to
their stand-ins, in Jest:

```ts
moduleNameMapper: {
  '/_generated/server$': '@monkilabs/convex-kit/testing/server',
  '/_generated/api$': '@monkilabs/convex-kit/testing/api',
},
```

### What you get

| `t.` | |
|------|---|
| `run(fn, args, { userId, sessionId })` | Runs a query, mutation or action. Signed out without a `userId` |
| `actionContext({ userId })` | The context for code that is no function definition, such as an `httpAction` handler |
| `insert(table, row)`, `upload(file)` | Seeds a row, or a stored file: a `Blob`, or only `{ size, contentType }` |
| `patch(id, fields)`, `delete(id)` | Changes a row between two calls. A field given as `undefined` is removed |
| `rows(table)`, `doc(id)` | Copies of what is stored |
| `scheduled` | Every `runAfter` and `runAt` that was not cancelled: `{ id, name, args, delayMs or runAt }`. Nothing runs by itself |
| `transactions` | What each query and mutation read |
| `register(name, value)` | Adds a function, a module or a stub after the start |

`functions` names what `ctx.runQuery` and its siblings can call:
`{ orders, 'mail/send': jest.fn() }`. A call to anything else fails, and says so.

`isPublic(fn)` and `kindOf(fn)` tell what a definition is, for a suite that goes
through every function of the app.

### What it refuses, as Convex does

- a document, an argument or a result that does not match its validator;
- a value that is no Convex value (a `Date`, a `Map`, `undefined` in an array),
  also as an index bound or in a `filter`. `undefined` itself may be a bound: it
  stands for a missing field;
- an index the schema does not have, and index fields out of order;
- a query object or an index range builder used twice (`q.eq(…); return q;`),
  `withIndex` anywhere but first, and `order` twice;
- a page cursor from another query, a time computed anew among its bounds
  included;
- a write in a query, a write to a system table, and a user table read through
  `db.system`;
- a new value for `_id` or `_creationTime`;
- an id of another table, or one that was never issued;
- a transaction that reads more than 32,000 documents, 16 MiB or 4,096 index
  ranges. Documents a `filter` rejects count too.

A mutation that throws leaves nothing behind: no row, no file, no scheduled call.
What an action did beside it stays, such as a file it stored. When a mutation has
ended, thrown or returned, a write or a schedule it did not wait for is refused.
Mutations that run at once take turns. `undefined` fields are dropped wherever a
value crosses from one function to another. An error crosses as Convex delivers
it: a `ConvexError` with its `data`, anything else with its message alone.

`paginate` answers `isDone: false` as long as rows are left in the index range,
also when the `filter` will reject them all. So the last page can be empty, as in
Convex.

It is stricter than Convex in four more things. The first two hide a test that
proves nothing:

- `undefined` inside an argument of `t.run`. Convex would drop it, so
  `t.run(patchRow, { id, fields: { paidAt: undefined } })` changes nothing. Use
  `t.patch`.
- Reading `db.query(table)` after a step whose result nothing used:
  `if (mine) q.filter(…); return q.collect();` reads the whole table.
- A write to a row that a running mutation wrote and may still take back, from the
  test or from an action beside it. Convex would run one of the two again. The
  mutation that called the running one is refused such a write too, until that one
  has ended.
- A patch with `_id` or `_creationTime` as `undefined`, which `convex-test` ignores.

`readLimits: false` and `convexErrors: false` switch the read limits and the
delivery of errors off, for the app or for one backend.

### What it does not check

So a green suite says nothing about these:

- a missing `await` in front of a write or a schedule that is made before the
  function ends: here it is done, in Convex it may not be;
- `setTimeout` and `fetch` in a query or a mutation, which Convex refuses;
- `Date.now()` in a query or a mutation. In Convex it stands still while the
  function runs;
- the limits on writes, on the files a mutation stores or reads, on scheduled
  calls, on a document's size, depth and number of fields, and on time;
- `transactionLimits` and `useStaleSnapshot` in a call of `ctx.runQuery` or
  `ctx.runMutation`, which it ignores;
- a second `paginate` in one function, which Convex refuses;
- a query handed to the scheduler, which Convex refuses;
- the content of a file: its `sha256` is made up, and different for each file.

Text and vector search, arithmetic in `filter` (`q.add` and the like), and
`endCursor`, `maximumRowsRead` and `maximumBytesRead` of `paginate` throw
"not supported yet". `ctx.meta`, `ctx.auth.signJwt`, `ctx.db.table()` and
`ctx.db.vars` are missing.

### With `@convex-dev/auth`

The library ships ES modules only, so a CommonJS Jest cannot load it, and apps
mock it. Hand the mocks over, and each backend gives them the library's
behaviour on its own rows:

```ts
import { getAuthSessionId, getAuthUserId, invalidateSessions } from '@convex-dev/auth/server';

export const fakeConvex = createFakeConvex({ schema, auth: { getAuthUserId, getAuthSessionId, invalidateSessions } });
```

## errors and eslint

```ts
throw new ConvexError({ code: 'AlreadyOrdered', message: 'This user has an open order' });
```

In production Convex hides the message of every error that is not a
`ConvexError`. The code is for the client to branch on and translate; the
message is English, for logs.

```ts
import { errorCode, errorText } from '@monkilabs/convex-kit/errors';

if (errorCode(error) === 'AlreadyOrdered') return t('alreadyOrdered');
console.error(errorText(error));
```

`errorCode` answers null for any other failure. Both read `error.data` rather than
the class, so they also work where a bundle has two copies of `convex`.

The lint rule, in `eslint.config.mjs`:

```js
import { codedErrorSyntax } from '@monkilabs/convex-kit/eslint';

{ files: ['convex/**/*.ts'], rules: { 'no-restricted-syntax': ['error', ...codedErrorSyntax] } }
```

ESLint replaces a rule's whole list when a later block sets it again. Spread this
into the list you have.

## unsubscribe

An unsubscribe link has to work for as long as the email exists, without a
sign-in. So no token expires, and a format you have mailed can never be dropped.
There are two:

| Format | Carries | Sign | Read |
|--------|---------|------|------|
| `<JSON>.<signature>`, both base64url | Any payload | `signToken(secret, payload)` | `readToken(secrets, token, read)` |
| `<kind>.<id>.<16 hex digits>` | A kind of recipient and an id | `signShortToken(secret, kind, id)` | `readShortToken(secrets, token, kinds)` |

```ts
import { readToken, signToken } from '@monkilabs/convex-kit/unsubscribe';

const token = await signToken(secret, { v: 1, id: userId, list: 'news' });
const payload = await readToken(secret, token, (json) => payloadSchema.safeParse(json).data ?? null);
```

Reading answers null for a token that is malformed or not yours. `read` gets the
JSON of a token with a good signature and turns it into your payload, or null. It
must go on accepting what older versions of your app signed.

The secret is always an argument. To replace one, sign with the new and read with
`[newSecret, oldSecret]`. An empty secret throws.

## rate-limit

```ts
import { evaluateRateLimit } from '@monkilabs/convex-kit/rate-limit';

const row = await ctx.db.query('rateLimits').withIndex('by_key', (q) => q.eq('key', key)).unique();
const { allowed, next } = evaluateRateLimit(row, Date.now(), { windowMs: 60 * 60 * 1000, max: 5 });
if (!allowed) throw new ConvexError({ code: 'RateLimited' });
await (row ? ctx.db.patch(row._id, next) : ctx.db.insert('rateLimits', { key, ...next }));
```

- `max: 0` refuses every attempt. To count without a limit, pass
  `Number.MAX_SAFE_INTEGER`.
- Both functions throw for a time, a window, a `max` or a stored counter that is
  not a finite number, and for a window of 0 ms or less. A limit that went on with
  `NaN` would let everybody in.
- `rateLimitWaitMs(row, now, limit)`: how long until the next attempt is allowed.
  `Infinity` with a `max` of 0, so check for that before you show it.
- `assertWindowKept(windowMs, longestWindowMs)` throws for a window longer than
  your sweep keeps a counter, which would hand the attempts out again.

A mutation that counts and then throws rolls its own count back. Count in a
mutation of its own when the attempt can fail. `@monkilabs/backbone/specs/rate-limit`
has tests for the whole, with your table and your sweep.

## seeding

```ts
import { assertSeedingAllowed } from '@monkilabs/convex-kit/seeding';

assertSeedingAllowed({ flagName: 'SEED_ALLOWED', flag: process.env.SEED_ALLOWED, deploymentUrl: process.env.CONVEX_CLOUD_URL });
```

It throws `ConvexError({ code: 'SeedingNotAllowed' })` unless the flag is `"true"`
**and** the deployment is on this machine. Neither is enough alone: a flag is
easily set on the wrong deployment, and a self-hosted backend started without
`CONVEX_CLOUD_ORIGIN` reports a loopback address too. `isLoopbackUrl(address)` is
the second half.

## timing

- `constantTimeEqual(a, b)` compares two signatures or digests. How long it takes
  says nothing about how much of them matched.
- `noSoonerThan(ms, work)` settles as `work` does, but not before `ms` have
  passed, also when it throws. For a password reset that must not tell which
  addresses have an account. Pick an `ms` the slow path stays under. In actions
  only: queries and mutations have no timers.

## schema

`tablesHoldingIdOf(schema, table)` reads off `schema.ts` which tables can hold an
id of `table`, at any depth. An id kept in a `v.string()` is not seen.

**For a sweep of files nothing uses.** Read those tables, and collect the ids in
each document with `idsIn`. A field added later is covered without a change:

```ts
const TABLES = tablesHoldingIdOf(schema, '_storage');
for (const id of idsIn(document, (text) => ctx.db.system.normalizeId('_storage', text))) used.add(id);
```

Delete a file only when every table was read to the end, and when the file is
older than an action can run (30 minutes, or 10 in Node.js): an action stores a
file first and records it after. The arguments of scheduled functions hold ids too.

**For a data export or the deletion of an account.** Put each table in a list, and
let a test fail when somebody adds a table and decides nothing:

```ts
const TABLES = {
  exported: ['users', 'orders'],
  leftOut: { sessions: 'Credentials, not data about the person.' },
  notPersonal: { plans: 'The price list.' },
};

expect(tableListProblems(schema, TABLES, { personal: ['exported', 'leftOut'] })).toEqual([]);
```

With `personal`, a table that can hold a `v.id('users')` must be in one of those
lists.

## telegram

```ts
import { layOutAlert } from '@monkilabs/convex-kit/telegram';

const { html, text } = layOutAlert({ headline: 'Emails not sent', source: 'My app (production)', details: [errorText(error)] });
```

`html` is for `sendMessage` with `parse_mode: 'HTML'`: everything is escaped, and it
is cut to the 4,096 characters Telegram takes. `text` is the whole alert for an
email or a log. Both have `<address>` where an email address stood: a chat
service should not learn who your users are, and a mail provider's errors quote
the recipient. It finds an address in a URL too (`ada%40example.com`), and one with
a quoted name (`"john doe"@example.com`). It does not find names, so do not put one
in.

`escapeHtml` and `withoutAddresses` do the two steps alone.

## Where it runs

In Convex's own runtime, Node.js 22 or newer, and browsers. `testing` is for Jest
and Vitest. `import` and `require` both work, and each gets the matching build of
`convex`, so `instanceof ConvexError` holds. The only peer dependency is `convex`
1.48 or newer.

## Move an app to it

Take one area at a time. Each is a change of its own.

### The test backend

For an app with its own `fakeConvex` and mocks of `_generated`:

1. Replace the body of your `fakeConvex` file with the six lines from
   [testing](#testing), and delete the mocks of `_generated/server` and
   `_generated/api`. Point `moduleNameMapper` at the stand-ins. The suites keep
   their imports.
2. Run them. What fails is one of these:
   - **`args.fields.x is undefined`**: a helper that patches a row through
     arguments. Use `t.patch(id, fields)`.
   - **`system tables are read-only`**: a helper that deletes a stored file with
     `ctx.db.delete`. Use `t.delete(id)`.
   - **`is not a supported Convex type`**: a wrapper around a helper of yours that
     returns a `Map`. Return its entries.
   - **`expects a Blob`**: a `{ size: 1 }` that stands for a file. Store a real one.
   - **`read too much in one transaction`**: a function that reads past Convex's
     limits, which it would in production.
   - **An error without its class or its own properties**: a test that expects
     more of an error than crosses a call. Expect what the caller really gets.
   - **An exact list of `scheduled`**: each call now has an `id`. File addresses
     start with `https://storage.test/`.

### The rest

This finds the places:

```bash
git grep -nE "createHmac|subtle\.sign|charCodeAt\(i\) \^|'127\.0\.0\.1'|SEED_ALLOWED|windowStart|allSettled|&lt;|callee\.name='ConvexError'" -- convex packages
```

1. **Unsubscribe tokens.** Before you delete your code, sign a few tokens with it
   and keep them in a test, as text. Read them with the package. Those are the
   ones already in mailboxes. Your function that finds the secret stays.
2. **Rate limits.** The table, the queries and the sweep stay. The `if`s that
   compare `windowStart` and `count` go.
3. **Seed guard, `constantTimeEqual`, `noSoonerThan`, `escapeHtml`, the readers of
   an error's code, the lint selectors.** Delete each, and import it. `noSoonerThan`
   takes a function: `noSoonerThan(ms, () => work())`.
4. **The walk over the schema's validators** in a file sweep: `tablesHoldingIdOf`
   and `idsIn`.

[packages/README.md](https://github.com/monkilabs/backbone/blob/main/packages/README.md)
says how the package is checked and released.
