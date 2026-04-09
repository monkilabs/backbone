# Panel backbone-staged-generators-v3 — Verdict: PASS (2/1)

| Reviewer | Verdict | Confidence |
|----------|---------|------------|
| 1 | PASS | high |
| 2 | BLOCK | med-high |
| 3 | PASS | high |

**Overall: PASS** (2 PASS / 1 BLOCK)

---

## Deduplicated MUST-FIX

1. **Stripe `index.ts` throws at import time when `STRIPE_SECRET_KEY` is unset** (3/3 reviewers) — All three reviewers flagged this. The generated `packages/stripe/src/index.ts` crashes at module load if the env var is missing. Change to lazy initialization or a factory pattern so consumers and tooling don't crash during development/CI.

2. **Coolify Dockerfile COPY paths may produce a non-functional image** (2/3 reviewers) — The Next.js standalone `COPY` targets and `CMD` path (`apps/web/server.js`) may be inconsistent with the standalone output layout after `COPY --from=builder /app/apps/web/.next/standalone ./`. Verify the expected file tree and fix COPY/CMD targets.

## Deduplicated SHOULD-FIX

1. **Stripe webhook: add constructEvent error logging** (2/3 reviewers) — The catch block returns a generic 400 without any logging, making debugging difficult.
2. **Stripe webhook: document raw-body handling for runtimes** (2/3 reviewers) — Add guidance for Next.js API routes vs App Router vs other runtimes regarding `req.text()` usage.
3. **Drizzle config throws at import time if `DATABASE_URL` is missing** (2/3 reviewers) — Consider deferring validation or documenting the required env var more prominently.
4. **Sentry DSN handling: add .env.example or runtime guard** (2/3 reviewers) — Document required env vars and avoid implying DSNs are safe to commit.
5. **Add `create()` integration tests with `payments: 'stripe'` and `observability: 'sentry'`** (2/3 reviewers) — Mock new generators in `create.test.ts` and assert they're called.
6. **Add negative tests for webhook signature verification** (2/3 reviewers) — Test missing/invalid signature scenarios.
7. **Sentry version pin `^9.0.0`** (1/3 reviewers) — Add comment about version alignment with framework packages.

## Evidence

- Raw reviewer outputs: [backbone-staged-generators-v3-reviewer-outputs.md](backbone-staged-generators-v3-reviewer-outputs.md)
