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

TypeScript, strict ESM (`NodeNext`); `tsc` builds `src/` into `dist/`. `@clack/prompts` is the one runtime dependency. Vitest runs the tests, with `memfs` in place of `node:fs` in the generator suites. Convex, Supabase and their auth packages are devDependencies only so the tests can run template code against them. The versions a scaffold gets are in `src/cli/versions.ts` and the template `package.json` files; this repo's own, in `package.json` (`engines` for Node). Dependabot proposes minor and patch updates monthly and ignores majors; `.github/dependabot.yml` says why.

## Project Structure

<!-- Table of directories and their purpose -->

| Path | Purpose |
|------|---------|
| `bin/cli.mjs` | npm `bin` entry; imports `dist/cli/index.js`, so build first |
| `src/cli/` | CLI: `index.ts` dispatch, `args.ts` flags + `USAGE`, `prompts.ts`, `create.ts` pipeline, `setupDb.ts` (`--setup-db`), `check.ts`, `types.ts`, `versions.ts` |
| `src/cli/generators/` | One generator per stack choice, plus `github-actions`, `docs`, `env-setup`, `shared-libs` and `readme` |
| `src/index.ts` | Interactive-only entry (package `exports`); `bin` uses `src/cli/index.ts` |
| `src/__tests__/` | Vitest suites; `generators/` mirrors `src/cli/generators/` against memfs; `templates.test.ts` reads the real `templates/` |
| `templates/` | Files copied into generated repos: `nx/`, `apps/`, `packages/`, `backend/`, `preset/`, `ci/`, `docs/` |
| `scripts/` | `check-template-drift.mjs` (tinybear drift), `verify-workflow-shells.mjs` (piped `run:` steps need `shell: bash`) |
| `docs/` | Maintainer docs: template sync, tinybear alignment plan |
| `panel/` | Panel-review verdicts for the staged-generators work |
| `dist/` | `tsc` output (gitignored); `files` in `package.json` says what ships with it |

## Apps & Deployment

<!-- Table of apps with production URLs and dev ports -->

| App | Production URL | Dev Port |
|-----|---------------|----------|
| `backbone` CLI | npm registry, `@monkilabs/backbone` (public); every merge to `main` publishes it (*Agent contract*) | None; `npm run dev` is `tsc --watch` |

## Agent contract

What every change needs, from a fresh clone to done. It is derived from `package.json` and `.github/workflows/` (there are no git hooks): when one of them changes, change this section with it.

- **Setup:** `npm ci`, on Node 22, the version every workflow runs and the major of the `engines` floor in `package.json`. There is no `prepare` script and nothing else to install.
- **Done check:** `npm run verify:workflow-shells && npx tsc --noEmit && npm test`. A change is done when this passes. It is the `check` job of `ci.yml`, step for step, and `publish.yml` runs the typecheck and the tests again before it publishes. It needs no environment values and no build.
- **What CI runs beyond it:**
  - `scaffold-smoke.yml` builds and packs the CLI, scaffolds from the tarball, then installs, lints, type-checks, tests and builds the result; the `fullstack` variant also runs its web E2E. A change under `src/`, `templates/`, `bin/` or `assets/` runs all six variants, any other change one (`docs/template-sync.md`). To run one by hand: `.opencastle/stack/testing-config.md`, *Primary Test App*.
  - `secret-scan.yml` scans every pull request and every push to `main`, and the full history weekly.
  - `ci.yml` and the smoke test skip drafts, and pull requests that change only docs and agent files.
  - A merge to `main` publishes: `publish.yml` runs on every push to `main` but its own release commit, with no path filter. The commit subjects since the last tag set the bump: `feat` a minor, `!` right after an unscoped type (`feat!:`) a major, anything else a patch, so a `docs:` merge publishes a patch. It tests and builds, pushes a release commit and tag, publishes to npm and creates a GitHub release.
- **Secrets:** this repo's code reads no secret and no env file, so there is no local file to fill in; `npm run check:drift` reads only `TINYBEAR_DIR`, a path. The real values are two GitHub Actions repository secrets: `NPM_TOKEN`, for `publish.yml`, and `ALERT_WEBHOOK_URL`, where the weekly secret scan reports a failure. Never read, print or set them. The package is public and every merge publishes it, so a real value in a file it ships (`files` in `package.json`) is public within minutes.
- **Hands off:**
  - `main`, the version and releases. Every change goes through a branch and a pull request, and its commit type sets the next version. Never run `npm version`, `npm publish`, `git tag` or `gh release`, or edit `version` in `package.json`: `publish.yml` does all of it after a merge.
  - `templates/`, which every scaffold gets and the next merge ships. Change it only when the task is a template change; a file mapped in `SYNC-MANIFEST.json` follows its upstream source (`docs/template-sync.md`).
  - `SYNC-MANIFEST.json`. Only `npm run check:drift -- --update` rewrites it, once a sync is ported.
  - OpenCastle's output: the paths in `managedPaths.framework` of `.opencastle/manifest.json`, and the managed block of each file in `managedPaths.merged` (`CLAUDE.md`, `.github/copilot-instructions.md`). Edit the source in `.opencastle/` and run `npx opencastle@<version> sync --yes`, with `<version>` from that manifest. Without `--yes` it asks first, and aborts where nothing can answer.
  - `panel/`, `.opencastle/prds/` and `.opencastle/convoys/`: past reviews and plans, kept as they were.

## Key Commands

Setup and the done check are in *Agent contract*. Every script is in `package.json` `scripts`; these are the ones with a catch.

- `npm run build` writes `dist/`, which `bin/cli.mjs` runs. Build before you try the CLI, and run it from a scratch directory, because it writes `./my-app`: `node <repo>/bin/cli.mjs my-app --preset fullstack`.
- `npx tsc --noEmit` does not check `src/__tests__/`, which `tsconfig.json` leaves out.
- `npm run check:drift -- --tinybear ../tinybear` needs a tinybear checkout (`docs/template-sync.md`).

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
| `SYNC-MANIFEST.json` | Template → tinybear source map, last synced commit, deliberate divergences. At the root so the npm package does not ship it |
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
