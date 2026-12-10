```instructions
# Project Context

<!-- This file is populated by `opencastle init`.
     Re-run `npx opencastle init` to refresh the auto-detected configuration. -->

## Overview

**Project:** @monkilabs/backbone

**Description:** Scaffold a production-ready Nx monorepo for MonkiLabs projects

A published npm CLI (`backbone`), not an app. It writes new monorepos from `templates/`; Nx, Next.js, Convex, Supabase, Playwright and the rest are what it *generates*, not what this repo runs on.

## System Architecture

<!-- Architecture diagram showing apps, shared libraries, and external services -->

```
bin/cli.mjs → dist/cli/index.js main()
├─ check [path] [--fix-commands] → src/cli/check.ts
│    audits a repo against the monkilabs baseline; exit 1 on a failed required check;
│    --fix-commands writes <path>/.claude/commands/backbone/fix-<check>.md
└─ <name> [flags] → args.ts (flags, --preset/--yes) or prompts.ts (@clack/prompts)
     → create.ts: generators in src/cli/generators/ copy/patch templates/ into a
       mkdtemp dir, then rename it to ./<name> (no partial output on failure)
```

Generator order in `create.ts` is a contract — later generators read what earlier ones wrote: monorepo (creates root `package.json`) → framework, mobile, packages → backend (mutates root `package.json`) → shared libs (fullstack preset only) → CMS → e2e → Vitest (Turborepo/Astro) → deployment → Stripe → Sentry → env setup → GitHub Actions (always) → docs → README (always) → Turborepo cleanup. The CLI makes no network calls; it only reads `templates/` and writes files. The one exception is `--setup-db`, on request and after the scaffold is written: `src/cli/setupDb.ts` runs `npm install` and the new project's `npm run db:setup` (`templates/backend/convex-scripts/db-setup.mjs`).

Versions used in more than one place live in `src/cli/versions.ts` (`TEMPLATE_VERSIONS`); `versions.test.ts` keeps `templates/nx/package.json` in agreement.

## Tech Stack

<!-- Table of technologies with versions and notes -->

| Layer | Technology | Version | Notes |
|-------|-----------|---------|-------|
| Language | typescript | ^5.0.0 (lock: 5.9.3) | ESM (`"type": "module"`), `NodeNext`, strict; `tsc` builds `src/` → `dist/` |
| Runtime | Node.js | >=22.5.0 | `engines`; CI pins Node 22 to prove the floor |
| Package Manager | npm | lockfile v3 | `npm ci` in CI |
| CLI prompts | @clack/prompts | ^0.11.0 | Only runtime dependency |
| Database | convex | ^1.51.2 (generated projects) | Not a dependency here; template in `templates/backend/convex/`, version from `TEMPLATE_VERSIONS.convex` (+ `@convex-dev/auth` ^0.0.99, `@auth/core` ^0.41.2, `oslo` ^1.2.1) |
| Database | supabase | `@supabase/supabase-js` `latest` (generated projects) | Not a dependency here; template is `templates/backend/supabase/supabase/config.toml` (Postgres 15) |
| Testing | vitest | ^4.1.11 (lock: 4.1.11) | `memfs` ^4.75.0 mocks `node:fs` in generator tests |
| CI/CD | github-actions | — | `ci.yml`, `scaffold-smoke.yml`, `publish.yml`; actions SHA-pinned; Dependabot monthly on the 7th with a 5-day cooldown (npm majors ignored) |

## Project Structure

<!-- Table of directories and their purpose -->

| Path | Purpose |
|------|---------|
| `bin/cli.mjs` | npm `bin` entry; imports `dist/cli/index.js`, so build first |
| `src/cli/` | CLI: `index.ts` dispatch, `args.ts` flags + `USAGE`, `prompts.ts`, `create.ts` pipeline, `setupDb.ts` (`--setup-db`), `check.ts`, `types.ts`, `versions.ts` |
| `src/cli/generators/` | 30 generators: one per stack choice (nx, turborepo, nextjs, astro, convex, supabase, prisma, drizzle, playwright, cypress, dokku, …) plus `github-actions`, `docs`, `env-setup`, `shared-libs`, `readme` |
| `src/index.ts` | Interactive-only entry (package `exports`); `bin` uses `src/cli/index.ts` |
| `src/__tests__/` | Vitest suites; `generators/` mirrors `src/cli/generators/` against memfs; `templates.test.ts` reads the real `templates/` |
| `templates/` | Files copied into generated repos: `nx/`, `apps/`, `packages/`, `backend/`, `preset/`, `ci/`, `docs/`; `SYNC-MANIFEST.json` maps them to tinybear sources |
| `scripts/` | `check-template-drift.mjs` (tinybear drift), `verify-workflow-shells.mjs` (piped `run:` steps need `shell: bash`) |
| `docs/` | Maintainer docs: template sync, tinybear alignment plan |
| `panel/` | Panel-review verdicts for the staged-generators work |
| `test-app/` | Old Turborepo + Astro scaffold committed in `a02bf07`; in `.gitignore`, not run by Vitest |
| `dist/` | `tsc` output (gitignored); published with `bin/`, `templates/`, `README.md` |

## Apps & Deployment

<!-- Table of apps with production URLs and dev ports -->

| App | Production URL | Dev Port |
|-----|---------------|----------|
| `backbone` CLI | npm registry, `@monkilabs/backbone` (public) — `publish.yml` on push to `main`: from the tip of `main`, bump from conventional-commit prefixes, test, build, push the release commit + tag atomically, then publish and cut the GitHub release (a push rejected because `main` moved leaves the release to the run queued behind) | None; `npm run dev` is `tsc --watch` |

## Key Commands

<!-- Package manager and common development commands -->

**Package manager:** `npm`

```bash
npm run dev                       # tsc --watch
npm run build                     # tsc → dist/ (bin/cli.mjs needs it)
npm run test                      # vitest run
npm run verify:workflow-shells    # CI runs this, then tsc --noEmit, then npm test
npx tsc --noEmit                  # type-check (tsconfig excludes src/__tests__)
npm run check:drift -- --tinybear ../tinybear   # needs a tinybear checkout
node <repo>/bin/cli.mjs my-app --preset fullstack   # after build; writes ./my-app, so run from a scratch dir
```

## Routes

<!-- Application routes and their descriptions -->

No HTTP routes. CLI commands: `backbone <name> [flags]` scaffolds; `backbone check [path] [--fix-commands]` audits; `--help` prints `USAGE` from `src/cli/args.ts`.

## Key Documentation

<!-- Links to important docs files -->

| Document | Description |
|----------|-------------|
| `README.md` | CLI flags, stack choices, generated layout, generated CI/CD and Dokku wiring |
| `docs/template-sync.md` | Drift check against tinybear, recording a sync with `--update`, adding mappings |
| `docs/tinybear-template-alignment-plan.md` | Why the templates look as they do; phase-by-phase alignment status |
| `templates/SYNC-MANIFEST.json` | Template → tinybear source map, last synced commit, deliberate divergences |
| `templates/docs/` | HLD/LLD/ADR skeletons copied into generated repos (not docs for this repo) |

## Domain Quick Reference

<!-- Maps domains to skills and key file paths -->

| Domain | Skill | Key Paths |
|--------|-------|-----------|
| CLI flags, prompts, pipeline, `check` | typescript-best-practices | `src/cli/index.ts`, `args.ts`, `prompts.ts`, `create.ts`, `check.ts` |
| Unit tests | vitest-testing, testing-workflow | `src/__tests__/`, `vitest.config.ts` |
| Nx workspace + shared libs templates | nx-workspace | `templates/nx/`, `templates/packages/`, `src/cli/generators/nx.ts`, `shared-libs.ts` |
| Next.js web template | nextjs-framework | `templates/apps/web/`, `templates/preset/web/`, `src/cli/generators/nextjs.ts` |
| Convex backend template | convex-database | `templates/backend/convex/`, `src/cli/generators/convex.ts` |
| Supabase backend template | supabase-database | `templates/backend/supabase/`, `src/cli/generators/supabase.ts` |
| E2E templates | playwright-testing | `templates/apps/web-e2e/`, `templates/apps/mobile-e2e/`, `src/cli/generators/playwright.ts` |
| Email template | resend-email | `templates/packages/email/`, `templates/backend/convex/ResendOTP*.ts`, `email.ts` |
| This repo's CI + release | github-platform | `.github/workflows/`, `.github/dependabot.yml`, `scripts/verify-workflow-shells.mjs` |
| Generated CI/CD + deploy seam | deployment-infrastructure | `templates/ci/`, `src/cli/generators/github-actions.ts`, `dokku.ts` |

<!-- End of Project Context -->
```
