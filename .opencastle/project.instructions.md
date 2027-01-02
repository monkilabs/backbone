```instructions
# Project Context

<!-- This file is populated by `opencastle init`.
     Re-run `npx opencastle init` to refresh the auto-detected configuration. -->

## Overview

**Project:** @monkilabs/backbone

**Description:** Scaffold a production-ready monorepo, and units whose code can be rebuilt from their specs

A published npm CLI (`backbone`), not an app. It writes new monorepos from `templates/`; Nx, Next.js, Convex, Supabase, Playwright and the rest are what it *generates*, not what this repo runs on.

## System Architecture

<!-- Architecture diagram showing apps, shared libraries, and external services -->

```
bin/cli.mjs → dist/cli/index.js main()
├─ check [path] [--app] [--profile <list>] [--json] [--fix-commands] → src/cli/check.ts
│    audits a repo against the preset's baseline, from its files alone; exit 1 on a
│    failed required check, with --app on any failed check that <path>/backbone.json
│    gives no reason for; --fix-commands writes
│    <path>/.claude/commands/backbone/fix-<check>.md
├─ unit <path> [flags] → src/cli/unit.ts
│    adds a unit (SPEC.md, contract, acceptance/, unit.json, src/) to the repo it
│    runs in, from templates/unit/; never overwrites a file
└─ <name> [flags] → args.ts (flags, --preset/--yes) or prompts.ts (@clack/prompts)
     → create.ts: generators in src/cli/generators/ copy/patch templates/ into a
       mkdtemp dir, then rename it to ./<name> (no partial output on failure)
```

The order of the generators in `create.ts` is a contract, and versions used in more than one place live in `src/cli/versions.ts`: `.claude/rules/cli-pipeline.md`, which loads with the files it covers. The CLI makes no network calls, but for `--setup-db` on request.

## Tech Stack

TypeScript, strict ESM (`NodeNext`); `tsc` builds `src/` into `dist/`. The runtime dependencies are `@clack/prompts` and `yaml` (`check` reads `dependabot.yml` with it). Vitest runs the tests, with `memfs` in place of `node:fs` in the generator suites. Convex, Supabase and their auth packages are devDependencies only so the tests can run template code against them. The versions a scaffold gets are in `src/cli/versions.ts` and the template `package.json` files; this repo's own, in `package.json` (`engines` for Node). Dependabot proposes minor and patch updates monthly and ignores majors; `.github/dependabot.yml` says why.

## Project Structure

<!-- Table of directories and their purpose -->

| Path | Purpose |
|------|---------|
| `bin/cli.mjs` | npm `bin` entry; imports `dist/cli/index.js`, so build first |
| `src/cli/` | CLI: `index.ts` dispatch, `args.ts` flags + `USAGE`, `prompts.ts`, `create.ts` pipeline, `setupDb.ts` (`--setup-db`), `check.ts` (its parts in `check/`), `unit.ts`, `light.ts`, `types.ts`, `versions.ts` |
| `src/cli/generators/` | One generator per stack choice, plus `github-actions`, `docs`, `env-setup`, `shared-libs` and `readme` |
| `src/index.ts` | Interactive-only entry (package `exports`); `bin` uses `src/cli/index.ts` |
| `src/specs/` | Specs that several apps share, each with its contract and acceptance tests, exported as `@monkilabs/backbone/specs/<name>`. `.cts`, so the build loads with `require` too. Whoever writes the tests reads only the `SPEC.md` and `contract.cts` |
| `src/__tests__/` | Vitest suites; `specs/` runs each shared spec against the template that follows it and against deliberately wrong code; `generators/` mirrors `src/cli/generators/` against memfs; `templates.test.ts` reads the real `templates/` |
| `templates/` | Files copied into generated repos: `nx/`, `apps/`, `packages/`, `backend/`, `preset/`, `ci/`, `docs/`, `static-export/` (laid over `apps/web` for GitHub Pages); `unit/` is for `backbone unit`, `light/` for `backbone light` |
| `scripts/` | `verify-workflow-shells.mjs` (piped `run:` steps need `shell: bash`), `packages.mjs` (what `packages.yml` checks and publishes) |
| `packages/` | Other npm packages, `@monkilabs/<directory>`, listed in its `README.md`. Each has its own `package.json`, lockfile, tests and version; nothing in backbone imports them, and `@monkilabs/backbone` does not ship them |
| `docs/` | Maintainer docs: the scaffold smoke test |
| `panel/` | Panel-review verdicts for the staged-generators work |
| `dist/` | `tsc` output (gitignored); `files` in `package.json` says what ships with it |

## Apps & Deployment

<!-- Table of apps with production URLs and dev ports -->

| App | Production URL | Dev Port |
|-----|---------------|----------|
| `backbone` CLI | npm registry, `@monkilabs/backbone` (public); every merge to `main` publishes it (*Agent contract*) | None; `npm run dev` is `tsc --watch` |
| `packages/*` | npm registry, `@monkilabs/<directory>` (public); a merge to `main` publishes each version npm does not have yet | None |

## Agent contract

What every change needs, from a fresh clone to done. It is derived from `package.json` and `.github/workflows/` (there are no git hooks): when one of them changes, change this section with it.

- **Setup:** `npm ci`, on Node 22, the version every workflow runs this repo's code on and the major of the `engines` floor in `package.json`. An Nx scaffold asks for a newer one (`templates/nx/package.json`): use Node 24 to install and test one. There is no `prepare` script and nothing else to install.
- **Done check:** `npm run verify:workflow-shells && npx tsc --noEmit && npm test`. A change is done when this passes. It is the `check` job of `ci.yml`, step for step, and `publish.yml` runs the typecheck and the tests again before it publishes. It needs no environment values and no build. A change to a package under `packages/` has its own as well, the `check` job of `packages.yml`: `cd packages/<name> && npm ci && npm run typecheck && npm test`, on Node 22 and 24.
- **What CI runs beyond it:** a scaffold built from the packed CLI (`scaffold-smoke.yml`: all seven variants when `src/`, `templates/`, `bin/` or `assets/` change, else one), the packages a change touches (`packages.yml` refuses one that changes what a package ships without a new version), and a secret scan. `ci.yml` and the smoke test skip drafts, and changes to docs and agent files only. A merge to `main` publishes: `feat` a minor, `feat!:` a major, anything else a patch, a `docs:` merge included. What each does: `.opencastle/stack/deployment-config.md`, *What CI runs beyond the done check*.
- **Secrets:** this repo's code reads no secret and no env file, so there is no local file to fill in. The real value is one GitHub Actions repository secret, `ALERT_WEBHOOK_URL`, where the weekly secret scan reports a failure. Never read, print or set it. `publish.yml` publishes to npm with trusted publishing, the run's own OIDC token, so no npm token is stored. The package is public and every merge publishes it, so a real value in a file it ships (`files` in `package.json`) is public within minutes.
- **Hands off:**
  - `main`, the version and releases. Every change goes through a branch and a pull request, and its commit type sets the next version. Never run `npm version`, `npm publish`, `git tag` or `gh release`, or edit `version` in `package.json`: `publish.yml` does all of it after a merge. The versions to raise by hand are those of the packages under `packages/`, with `npm version <bump> --no-git-tag-version` in the package's directory. `node scripts/packages.mjs publish-new` publishes: it is the owner's.
  - `templates/`, which every scaffold gets and the next merge ships. Change it only when the task is a template change.
  - OpenCastle's output: the paths in `managedPaths.framework` of `.opencastle/manifest.json`, and the managed block of each file in `managedPaths.merged` (`CLAUDE.md`). Edit the source in `.opencastle/` and run `npx opencastle@<version> sync --yes`, with `<version>` from that manifest. Without `--yes` it asks first, and aborts where nothing can answer.
  - `panel/`, `.opencastle/prds/` and `.opencastle/convoys/`: past reviews and plans, kept as they were.

## Key Commands

Setup and the done check are in *Agent contract*. Every script is in `package.json` `scripts`; these are the ones with a catch.

- `npm run build` writes `dist/`, which `bin/cli.mjs` runs. Build before you try the CLI, and run it from a scratch directory, because it writes `./my-app`: `node <repo>/bin/cli.mjs my-app --preset fullstack`.
- `npx tsc --noEmit` does not check `src/__tests__/`, which `tsconfig.json` leaves out.

## Routes

<!-- Application routes and their descriptions -->

No HTTP routes. CLI commands: `backbone <name> [flags]` scaffolds; `backbone check [path] [--app] [--profile <list>] [--json] [--fix-commands]` audits; `backbone unit <path>` adds a unit; `backbone light [path]` adds the baseline to a repo of one package; `--help` prints `USAGE` from `src/cli/args.ts`.

## Key Documentation

<!-- Links to important docs files -->

| Document | Description |
|----------|-------------|
| `README.md` | CLI flags, stack choices, generated layout, generated CI/CD and Dokku wiring |
| `packages/README.md` | The packages, how one is added, checked and released, and how its first version is published. Each package's own `README.md` says how an app moves to it |
| `docs/scaffold-smoke.md` | What the scaffold smoke workflow checks, and which pull requests run which variants |
| `templates/docs/` | HLD/LLD/ADR skeletons copied into generated repos (not docs for this repo) |

## Domain Quick Reference

<!-- Maps domains to skills and key file paths -->

| Domain | Skill | Key Paths |
|--------|-------|-----------|
| CLI flags, prompts, pipeline, `check`, `unit`, `light` | typescript-best-practices | `src/cli/index.ts`, `args.ts`, `prompts.ts`, `create.ts`, `check.ts`, `unit.ts`, `light.ts` |
| Unit tests | vitest-testing, testing-workflow | `src/__tests__/`, `vitest.config.ts` |
| Nx workspace + shared libs templates | nx-workspace | `templates/nx/`, `templates/packages/`, `src/cli/generators/nx.ts`, `shared-libs.ts` |
| Next.js web template | nextjs-framework | `templates/apps/web/`, `templates/preset/web/`, `src/cli/generators/nextjs.ts` |
| Convex backend template | convex-database | `templates/backend/convex/`, `src/cli/generators/convex.ts` |
| Supabase backend template | supabase-database | `templates/backend/supabase/`, `src/cli/generators/supabase.ts` |
| E2E templates | playwright-testing | `templates/apps/web-e2e/`, `templates/apps/mobile-e2e/`, `src/cli/generators/playwright.ts` |
| Email template | resend-email | `templates/packages/email/`, `templates/backend/convex/ResendOTP*.ts`, `email.ts` |
| The packages under `packages/` | typescript-best-practices, testing-workflow | `packages/`, `scripts/packages.mjs`, `.github/workflows/packages.yml` |
| This repo's CI + release | github-platform | `.opencastle/stack/deployment-config.md`, `.github/workflows/`, `.github/dependabot.yml`, `scripts/verify-workflow-shells.mjs` |
| Generated CI/CD + deploy seam | deployment-infrastructure | `templates/ci/`, `src/cli/generators/github-actions.ts`, `dokku.ts` |

<!-- End of Project Context -->
```
