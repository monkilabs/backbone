# Panel backbone-staged-generators — Verdict: BLOCK (0/3)

## Vote Tally

| Reviewer | Verdict | Confidence |
|----------|---------|------------|
| Reviewer 1 | BLOCK | med |
| Reviewer 2 | BLOCK | high |
| Reviewer 3 | BLOCK | high |

**Overall: BLOCK** — 0 PASS / 3 BLOCK

---

## MUST-FIX (deduplicated)

1. **Coolify Dockerfile paths are broken** — `COPY --from=builder /app/apps/web/.next/standalone ./` copies standalone to root, but `CMD ["node", "apps/web/server.js"]` expects nested path; static file copies also inconsistent with Next.js standalone layout. **(3/3 reviewers)**

2. **Stripe webhook handler missing try/catch and input validation** — `constructEvent()` throws on invalid signature with no error handling; `webhookSecret` and `signature` use unsafe `as string` casts that can be `null`/`undefined` at runtime. Should validate inputs and return 400 on failure. **(3/3 reviewers)**

---

## SHOULD-FIX (deduplicated)

1. Drizzle `schema.ts` uses `crypto.randomUUID()` without explicit import — may fail in some TS/bundler configurations **(3/3 reviewers)**
2. Stripe `webhook.ts` imports `NextRequest` from `next/server`, coupling the package to Next.js — consider neutral `Request` type **(2/3 reviewers)**
3. Generator tests are lightweight smoke tests — should assert file contents, not just resolution **(2/3 reviewers)**
4. Sentry `tracesSampleRate: 1.0` is aggressive for production defaults **(2/3 reviewers)**
5. Stripe `package.json` `main` points to `.ts` source file **(1/3 reviewers)**
6. `projectName` used raw in npm scope without additional sanitization **(1/3 reviewers)**
7. Drizzle config uses `process.env.DATABASE_URL as string` without validation **(1/3 reviewers)**
8. Sentry version `^9.0.0` compatibility unverified against targeted frameworks **(1/3 reviewers)**

---

## Evidence

- Raw reviewer outputs: [backbone-staged-generators-reviewer-outputs.md](backbone-staged-generators-reviewer-outputs.md)
