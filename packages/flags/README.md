# @monkilabs/flags

[Unleash](https://www.getunleash.io) feature flags for a Next.js app, so that a
flag server that is slow, broken or gone cannot take the pages down with it.

- **`@monkilabs/flags`**, for server components: the flag definitions, from the
  flag server within 3 seconds, else from a snapshot in the build.
- **`sync-unleash-flags`**: the command that writes that snapshot.
- **`@monkilabs/flags/client`**: the provider for `useFlag` in the browser.

It adds to [`@unleash/nextjs`](https://github.com/Unleash/unleash-nextjs-sdk),
which stays a dependency of your app: evaluate flags and use the hooks from there.

```bash
npm install @monkilabs/flags @unleash/nextjs
```

## On the server

Make the function once, in a file of your app that also says where the snapshot is:

```ts
// src/lib/unleash.ts
import { createGetDefinitions } from '@monkilabs/flags';

export { evaluateFlags } from '@unleash/nextjs';

export const getDefinitionsWithFallback = createGetDefinitions({
  loadSnapshot: async () => {
    try {
      // @ts-ignore -- generated, so a fresh checkout does not have it
      return await import('./unleash-bootstrap.json');
    } catch {
      return null;
    }
  },
});
```

Keep the `import()` inside that `try`. Next.js builds an app whose snapshot is
missing only when it sees that the code expects it.

```tsx
// a server component
const definitions = await getDefinitionsWithFallback({ fetchOptions: { next: { revalidate: 30 } } });
const toggles = definitions ? evaluateFlags(definitions).toggles : [];
```

`revalidate` lets Next.js keep the answer for 30 seconds. Without it every page
asks the flag server, and waits 3 seconds for one that hangs.

| The flag server | You get | In the log |
|-----------------|---------|------------|
| answers | its definitions | |
| takes more than 3 seconds, cannot be reached, refuses the token, or answers with something else | the snapshot | a warning with the reason |
| the same, and there is no snapshot | `null`: decide what your flags are then | a warning with the reason |
| has no address (`UNLEASH_SERVER_API_URL` is not set) | the snapshot, or `null`. Nobody is asked | |

- **The 3 seconds always hold.** A `signal` in `fetchOptions` can end the wait
  sooner, not later.
- **It never throws.**
- **A missing snapshot is not remembered.** The next call looks again. One that
  was found is kept.
- **The log has no credentials in it.** The reason is the error's name and
  message, without the token and without anything that looks like one.

It takes the options of `getDefinitions` in `@unleash/nextjs`, and reads the same
environment: `UNLEASH_SERVER_API_URL`, `UNLEASH_SERVER_API_TOKEN` and, optional,
`UNLEASH_APP_NAME`.

## The snapshot

Before the build, with the same variables set:

```bash
npx --no -- sync-unleash-flags src/lib/unleash-bootstrap.json
```

The path is seen from where the command runs. `--no` keeps npx from fetching
another package of that name when this one is not installed. Put the file in
`.gitignore`.

The command exits 1 when there is no new snapshot, and leaves the file from
before as it was. It refuses an answer without a `features` array, and it never
prints what the server sent. In GitHub Actions the reason is also on the run's
summary page: a warning, or an error when the server rejected the token, since
only a person can replace it.

An old snapshot is better than no deploy, so let the step fail:

```yaml
- name: Sync Unleash flags
  continue-on-error: true
  env:
    UNLEASH_SERVER_API_URL: ${{ vars.UNLEASH_SERVER_API_URL }}
    UNLEASH_SERVER_API_TOKEN: ${{ secrets.UNLEASH_SERVER_API_TOKEN }}
    UNLEASH_APP_NAME: my-app-build
  run: npx --no -- sync-unleash-flags src/lib/unleash-bootstrap.json
```

`UNLEASH_APP_NAME` is the name Unleash lists this fetch under, `bootstrap-sync`
when it is not set.

`syncUnleashFlags({ file, url, token, appName })` from `@monkilabs/flags/sync`
does the same from a script. It answers `{ features, segments }`, the two counts,
or throws an `UnleashSyncError`, whose message is safe to print and whose
`tokenRejected` is true for a 401 or 403.

## In the browser

```tsx
import { UnleashProvider } from '@monkilabs/flags/client';

<UnleashProvider bootstrapToggles={toggles}>{children}</UnleashProvider>;
```

It starts the Unleash client with `NEXT_PUBLIC_UNLEASH_FRONTEND_API_URL` and
`NEXT_PUBLIC_UNLEASH_FRONTEND_API_TOKEN`. `bootstrapToggles` are the values the
server evaluated, so the first render in the browser matches the page.

A build without the address gets no client. The hooks of
`@unleash/nextjs/client` then answer that every flag is off, and log on each
render that they have no provider. A component that must not do that checks the
variable itself.

## Where it runs

Next.js 16 with React 19, on Node.js 22 or newer. It is CommonJS, which `import`
and `require` both load, Jest included. `@monkilabs/flags/client` is the one file
with `'use client'`.

## Move an app to it

For an app with its own wrapper around `getDefinitions`:

1. Install the package.
2. Replace the wrapper with the file under [On the server](#on-the-server), with
   the names the app already imports. `UNLEASH_DEFINITIONS_TIMEOUT_MS` is
   exported here too.
3. Drop `signal: AbortSignal.timeout(…)` where the wrapper is called. It does no
   harm, and no good.
4. Delete the wrapper's tests, but for the one that finds the app's own snapshot.
   In a test that mocks `@unleash/nextjs`, set `UNLEASH_SERVER_API_URL`: without
   it nobody is asked, the mock neither.
5. Replace the script that writes the snapshot with `sync-unleash-flags`. Look
   for its file name in the workflows too: in path filters and cache keys.
6. Replace the app's provider with `UnleashProvider`. One that also sets up
   something else keeps that part and puts it inside.

[packages/README.md](https://github.com/monkilabs/backbone/blob/main/packages/README.md)
says how the package is checked and released.
