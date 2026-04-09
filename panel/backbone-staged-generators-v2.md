# Panel backbone-staged-generators-v2 — Verdict: BLOCK (0/3 PASS)

## Summary

| Reviewer | Verdict | Confidence |
|----------|---------|------------|
| 1 | BLOCK | med-high |
| 2 | BLOCK | med-high |
| 3 | BLOCK | medium |

**Overall: BLOCK** — 0 PASS, 3 BLOCK. Unanimous.

---

## Deduplicated MUST-FIX

| # | Issue | Reviewers |
|---|-------|-----------|
| 1 | **Coolify Dockerfile hardcodes Next.js `.next` paths** — no framework check, produces invalid Dockerfiles for Astro. Add framework guard or Astro variant. | (3/3) |
| 2 | **Root `package.json` mutation unsafe** — generators use `{ ...pkg.dependencies, ... }` which throws when `dependencies`/`devDependencies` keys are missing (e.g., Turborepo root). Use `?? {}` fallback. | (2/3) |
| 3 | **`create.ts` catch-all removed** — replacing `else` with explicit `else if` for backend/mobile branches risks silently skipping generation for unhandled values. Add exhaustive check or default error. | (3/3) |
| 4 | **Cloudflare generator `options.projectName` vs `_projectName` parameter** — cloudflare.ts ignores the `_projectName` function parameter and uses `options.projectName` directly. While CliOptions does have `projectName`, this inconsistency with other generators should be unified. | (1/3) |
| 5 | **Stripe `apiVersion: '2025-03-31.basil'`** — unusual/potentially invalid API version string. Verify or replace with a known stable version. | (1/3) |
| 6 | **Stripe webhook raw body handling** — signature verification requires raw request body; many frameworks parse JSON by default, breaking verification. Document or add framework-specific handling. | (1/3) |
| 7 | **Expo dependency matrix compatibility** — pinned versions (Expo SDK 52, React 18.3, RN 0.76) must match Expo compatibility table. | (1/3) |

## Deduplicated SHOULD-FIX

| # | Issue | Reviewers |
|---|-------|-----------|
| 1 | Tests validate file creation only — add content/runtime constraint checks (webhook 4xx, drizzle config throw, Dockerfile paths) | (2/3) |
| 2 | Cloudflare `compatibility_date` hardcoded to "2025-01-01" — use current date or document | (1/3) |
| 3 | Coolify Dockerfile `npm ci` with `package*.json` only — may fail with monorepo workspaces | (1/3) |
| 4 | Normalize node image tags and magic strings across generators | (1/3) |
| 5 | Add defensive checks around `readFile`/`JSON.parse` for malformed `package.json` | (1/3) |
| 6 | Ensure backward compatibility — downstream code handles missing `payments`/`observability` | (1/3) |
| 7 | Make Stripe `apiVersion` configurable or clearly documented | (1/3) |
| 8 | Framework presence checks in tests for framework-specific generators | (1/3) |
| 9 | Idempotency tests for root `package.json` mutation | (1/3) |

## Key Questions (Consolidated)

1. Was the catch-all removal in `create.ts` deliberate? What's the handling for values like `convex`/`supabase` — are they covered by earlier branches?
2. Is Coolify intended as Next.js-only?
3. Where did the Stripe API version `'2025-03-31.basil'` originate?
4. Were generators validated end-to-end with both `nx` and `turborepo`?
5. Was Expo SDK ↔ React Native version compatibility validated?

## Evidence

- Reviewer outputs: [backbone-staged-generators-v2-reviewer-outputs.md](backbone-staged-generators-v2-reviewer-outputs.md)
