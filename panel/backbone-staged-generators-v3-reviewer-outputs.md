# Panel: backbone-staged-generators-v3 — Reviewer Outputs

**Run root:** /Users/filip/repos/MonkiLabs/backbone
**Panel key:** backbone-staged-generators-v3
**Question:** Are these staged changes correct, complete, and production-ready? Check for: type safety, security, test coverage, error handling, consistency, and code quality.
**Artifacts:** Staged diff — 6 new generators (cloudflare, coolify, drizzle, expo, sentry, stripe), types, prompts, create.ts, prisma fix, 6 new test files, 17 updated test files.

---

## Reviewer 1

VERDICT: PASS

MUST-FIX:
- None.

SHOULD-FIX:
- Clarify and harden Stripe webhook template: validate and document raw-body handling for specific runtimes (Next.js API routes vs App Router) and include a Next.js-ready example.
- Add guidance / env-validation for Sentry DSNs and avoid implying DSNs are okay to commit — include example `.env` usage and a runtime guard.
- Expand unit coverage around the new options: Add tests exercising `create()` with `payments: 'stripe'` and `observability: 'sentry'` that assert the correct generators are invoked.
- Add negative tests for generator edge-cases: Stripe webhook negative cases, root-package.json missing/invalid JSON handling.
- Document runtime expectations and required env variables in README/README generator output.

QUESTIONS:
- Do you want the CLI to validate presence of critical env vars at scaffold time?
- Should the Stripe webhook template target a specific hosting runtime?

TEST IDEAS:
- Unit tests for stripe webhook with various signature scenarios.
- Sentry tests for both nextjs and astro configs.
- End-to-end create() test with payments and observability options.
- Backwards-compat test for makeOptions() defaults.

CONFIDENCE: high

---

## Reviewer 2

VERDICT: BLOCK

MUST-FIX:
- [major] Broken Coolify Dockerfile copy paths — runtime image will be invalid. The generator copies Next.js standalone output to the repo root but then copies static/public into `apps/web/...` and sets `CMD ["node","apps/web/server.js"]`. This is inconsistent and very likely to produce a non-functional image.
- [major] `packages/stripe/src/index.ts` throws at import time if `STRIPE_SECRET_KEY` is missing. Scaffolding a project that imports this package will crash unless env vars are set. Change to lazy initialization.

SHOULD-FIX:
- Stripe webhook handler swallows constructEvent errors without logging.
- `generateSentry` writes Sentry client/server config into `apps/web` unconditionally.
- `generateDrizzle` and `drizzle.config.ts` throw at import-time if `DATABASE_URL` is missing.
- Tests should add negative tests that assert generators do not crash when optional env vars are absent.

QUESTIONS:
- Should generated package entrypoints be safe to import without env vars?
- What is the canonical Next.js standalone output layout?
- Do you want generators to inject .env.example files?

TEST IDEAS:
- Unit test for generated Stripe package import safety.
- Integration-style test for Coolify Dockerfile path consistency.
- End-to-end scaffold smoke test with payments and observability.
- Negative tests for webhook handler.

CONFIDENCE: med-high

---

## Reviewer 3

VERDICT: PASS

MUST-FIX:
- [minor] `packages/stripe/src/index.ts` throws at import when `STRIPE_SECRET_KEY` is unset — initialize Stripe lazily or throw with clearer guidance at runtime.

SHOULD-FIX:
- Stripe webhook `req.text()`/`Request`/`Response` assumptions — add note for Next.js/Node environments.
- Coolify Dockerfile COPY paths are brittle across Next.js output modes.
- Drizzle config throws on missing `DATABASE_URL` at module load time.
- Sentry pins `^9.0.0` without comment about version alignment.
- Consider adding logging when `stripe.webhooks.constructEvent` fails.

QUESTIONS:
- Prefer lazy runtime validation over import-time throws for env vars?
- Should Stripe webhook include exported middleware/adapter for common runtimes?

TEST IDEAS:
- Unit: Verify each generator creates expected files and root package.json updated.
- Security: Test Stripe webhook handler with valid/invalid signatures.
- Edge: Import Stripe/Drizzle with missing env vars to assert failure mode.
- Integration: Run create() with payments and observability options.
- Negative: Ensure create() throws for incompatible combos.

CONFIDENCE: high
