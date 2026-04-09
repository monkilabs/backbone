# Panel: backbone-staged-generators — Reviewer Outputs

**Run root:** /Users/filip/repos/MonkiLabs/backbone
**Panel key:** backbone-staged-generators
**Question:** Review staged changes adding 6 new generators (cloudflare, coolify, drizzle, expo, sentry, stripe) and 2 new CLI options (payments, observability).
**Artifacts:** 33 staged files, ~1049 insertions

---

## Reviewer 1

VERDICT: BLOCK

MUST-FIX:
- [major] backbone/src/cli/generators/coolify.ts: Dockerfile copies and CMD appear incorrect and will produce a broken runtime image — `COPY --from=builder /app/apps/web/.next/static ./apps/web/.next/static` and `CMD ["node", "apps/web/server.js"]` do not match typical Next.js standalone layout; update COPY targets to place `.next/static` where the standalone server expects it (or copy static files next to the standalone server), and verify `CMD` points to the server file location inside the container.
- [major] backbone/src/cli/generators/stripe.ts: webhook handler calls `stripe.webhooks.constructEvent(...)` without try/catch; an invalid signature will throw and crash the handler — wrap constructEvent in try/catch and return a 400 on invalid signature to avoid unhandled exceptions.

SHOULD-FIX:
- [minor] backbone/src/cli/generators/drizzle.ts: `schema.ts` uses `crypto.randomUUID()` with no import or polyfill; this can cause build/TS errors in some toolchains—either import `crypto` or use a portable UUID approach.
- [minor] backbone/src/cli/generators/stripe.ts: `package.json` `main` points to `./src/index.ts` (a TS source file); consider pointing `main` to the compiled output or add a `types`/`exports` strategy consistent with the monorepo build process.
- [minor] backbone/src/cli/generators/stripe.ts: `webhook.ts` imports `NextRequest` from `next/server`, coupling this package to Next — consider using a neutral `Request` type or locating framework-specific handlers in the web app generator.
- [minor] backbone/src/cli/generators/sentry.ts: confirm the chosen package names and configuration shape (e.g., `@sentry/astro` and the init options) match the intended Sentry SDKs and versions; consider lowering `tracesSampleRate` defaults (1.0 is aggressive) or documenting that it should be tuned.
- [minor] backbone/src/cli/generators/coolify.ts & cloudflare.ts: confirm the `buildCommand` and `cwd` paths are correct for all supported monorepo layouts (turbo/pnpm/workspace permutations); add a test or comment clarifying assumptions (apps/web).
- [minor] All generators that interpolate `projectName` into files: sanitize or validate `projectName` to avoid embedding problematic characters into generated config (quotes, newlines).
- [minor] backbone/src/cli/create.ts: verify the new astro+expo incompatibility covers all related combinations (e.g., other mobile frameworks or custom mobile values) and that error messaging guides the user to valid alternatives.

QUESTIONS:
- Should the Coolify Dockerfile target a Next.js standalone output (and if so, which exact output layout do we expect — standalone at root or `apps/web` subpath)? If yes, should we add a small comment or test asserting the expected standalone layout?
- For the Stripe package: is the webhook intended to be consumed directly from the generated `packages/stripe` package, or should framework-specific glue (Next API route) live inside the web app generator instead?
- Drizzle: is `crypto.randomUUID()` acceptable given the project's target Node/TS versions, or do you want an explicit import (`import { randomUUID } from 'crypto'`)?
- Sentry: should `tracesSampleRate` default to 1.0 in generated code, or do you want a lower safe default and a note to tune it?
- Tests: are the new generator tests exercising negative/error paths (e.g., invalid webhook signature, missing env) or only positive file-creation cases?

TEST IDEAS:
- Add a unit test for Coolify generator asserting the Dockerfile copies the `.next/standalone` and `.next/static` to consistent paths and that `CMD` points to the file present in the image layout.
- Add a test for the Stripe webhook that simulates an invalid signature and expects a 400 response (verifies try/catch and safe error handling).
- Add a test verifying `drizzle` generator updates root `package.json` correctly and that `project.json` `sourceRoot` and `$schema` paths resolve relative to the monorepo root.
- Add a test that the Expo generator creates `apps/mobile/app.json`, `package.json`, and `src/index.tsx` with expected keys; also a test that `create` throws when `framework === 'astro' && mobile === 'expo'`.
- Add a test confirming `generateSentry` adds the expected dependency (`@sentry/nextjs` vs `@sentry/astro`) depending on `options.framework`.
- Add an integration-style check that `create` generates matching artifacts for `monorepo === 'nx'` vs `turbo` (ensure build commands in generated files match the monorepo type).

CONFIDENCE: med

---

## Reviewer 2

VERDICT: BLOCK

MUST-FIX:
- [major] Inconsistent Coolify Dockerfile paths — copies standalone to container root but CMD points to `apps/web/server.js`, and static files are copied into a nested `./apps/web/.next/static` path which likely breaks runtime.
- [major] Generated Stripe package throws at module initialization if `STRIPE_SECRET_KEY` is missing; this causes immediate crash on import of the package and surprising failures in generated projects. Move this check to runtime or make it optional.

SHOULD-FIX:
- [minor] `drizzle` schema references `crypto.randomUUID()` without importing or guaranteeing Node/global typing — may produce TypeScript/compile errors in some toolchains. Recommend explicit import or a safer default.
- [minor] New generator tests assert only that generator resolves (e.g. `resolves.toBeUndefined()`); they don't validate generated file contents/paths or key invariants. Strengthen tests to assert file existence and critical contents.
- [minor] `coolify` Dockerfile copies static files to `./apps/web/.next/static` inside the image — consider normalizing to the standalone layout expected by Next.js standalone builds (or document/adjust server path).
- [minor] `stripe` webhook handler assumes `NextRequest`/edge `Response` semantics and imports `./index.js`; consider documenting runtime target or adding comment about intended location (Next.js API route vs plain server).
- [minor] Package names are derived from `projectName` (used raw in npm scope `@${projectName}/...`) — while `isValidProjectName` exists, consider normalizing/sanitizing to npm-safe scope (lowercase, no leading `-`, etc.) to avoid accidental invalid package names.

QUESTIONS:
- Is the Coolify Dockerfile intended to run the Next.js standalone server at `apps/web/server.js`? The Dockerfile currently copies standalone artifacts to `./` while CMD targets `apps/web/server.js` — please confirm intended container layout.
- Was it intentional that the generated Stripe `index.ts` throws immediately if `STRIPE_SECRET_KEY` is unset? Should that be deferred to runtime checks to avoid crashes on module import?
- For `drizzle` schema: do you expect consumers to rely on global `crypto` (Node) or should the generator import `crypto` explicitly to be robust across toolchains/TS configs?
- Do you intend the tests for new generators to remain lightweight smoke tests, or should they be expanded to assert file contents, package.json edits, and project.json presence for Nx mode?

TEST IDEAS:
- Add assertions that Coolify `Dockerfile` contains consistent paths: verify the `COPY` targets and `CMD` align.
- For Stripe: assert generated `packages/stripe/package.json` exists and `src/index.ts` does NOT throw on simple import.
- For Drizzle: when `monorepo === 'nx'`, assert `backend/drizzle/project.json` exists and root `package.json` contains `drizzle-orm` and `drizzle-kit` entries.
- For Expo: assert `apps/mobile/app.json`, `package.json`, and `src/index.tsx` exist and contain expected keys.
- For Sentry: verify `apps/web/sentry.client.config.ts` and `sentry.server.config.ts` created for `nextjs`, and that `package.json` includes the correct `@sentry/*` dependency.
- Expand generator tests to validate file contents (substring checks), not only resolution of the generator promise.

CONFIDENCE: high

---

## Reviewer 3

VERDICT: BLOCK

MUST-FIX:
- [major] Generated Stripe webhook uses unchecked casts for secrets and headers and can crash/throw at runtime; validate and return a 4xx when missing instead of using `as string`.
- [major] Generated webhook uses `stripe.webhooks.constructEvent(body, signature, webhookSecret)` without ensuring `webhookSecret`/`signature` are present; add explicit checks and safe error handling (400/422), and avoid seeding runtime exceptions from `undefined`.

SHOULD-FIX:
- [minor] `schema.ts` written by the Drizzle generator references `crypto.randomUUID()` without an explicit import or comment about Node runtime availability.
- [minor] Coolify Dockerfile copies and paths look inconsistent — verify paths match the Next.js standalone build layout to avoid runtime breakage.
- [minor] Sentry generator adds `@sentry/nextjs` / `@sentry/astro` at `^9.0.0` without pinning compatibility.
- [minor] Drizzle generator writes `process.env.DATABASE_URL as string` in `drizzle.config.ts` — consider validating presence or documenting required env vars.

QUESTIONS:
- Are generated runtime handlers (Stripe webhook / Sentry config) intended to be production-ready, or scaffolded as examples that the user must secure/validate themselves?
- Should the project enforce stricter template validation (e.g., require secrets present at generation time or add runtime guards in templates)?
- Is the generated `schema.ts` expected to run in Node-only environments (Node global `crypto`) or should the generator add imports to be cross-toolchain safe?

TEST IDEAS:
- Add unit tests that assert webhook.ts content includes runtime guards for `STRIPE_WEBHOOK_SECRET` and header existence.
- Add tests that compile (tsc) the generated snippets (drizzle schema, sentry configs, stripe package) to detect missing imports / type errors in generated files.
- Add an integration-style test for Coolify Dockerfile path expectations by asserting the Dockerfile contains the correct `COPY` destinations for the selected monorepo/framework combination.

CONFIDENCE: high
