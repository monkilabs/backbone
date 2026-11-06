# Backbone × TinyBear — Template Alignment Plan

**Date:** 2026-06-12 · **Backbone:** v0.5.0 (last substantive work early April 2026) · **Reference:** tinybear @ `main` (June 2026)

> **Status (2026-06-12):** Phases 0–5 AND §6 implemented (one commit per phase, each
> verified against a clean scaffold; merged as PR #10). §6 scope note: versions.ts
> centralizes the ~9 versions that appear in more than one place (generators and/or
> templates), not every dependency — single-site versions live where they're used.
> Panel-reviewed: PASS 3/0 (.opencastle/panel/backbone-alignment.md).

## 1. Goal

Make `npx @monkilabs/backbone <name>` produce a repo that matches the **current** tinybear template — architecture, quality gates, CI/CD, and ops — so a new MonkiLabs app starts where tinybear is today, not where it was in March.

## 2. Where the two stand

**TinyBear** has evolved into a deeply opinionated template since backbone was last synced:

- **Layered shared-library architecture (MON-374):** 9 packages — `api` (Convex re-export), `domain` (data-access hooks), `ui` (pure presentational), `features` (shared smart screens), `util`, `platform` (injected Link/Image/usePathname), `i18n` (injected useTranslations), `email`, `llm`. Apps are thin shells; web and mobile share everything platform-agnostic.
- **Enforced boundaries:** `scope:*`/`type:*` tags on every `project.json` + `@nx/enforce-module-boundaries` in a flat `eslint.config.mjs`, with `bannedExternalImports` (`next`, `next-intl`, `@capacitor/*`, `@ionic/*` banned in `scope:shared`).
- **Quality system:** per-project Jest 30 + `jest.preset.cjs`, coverage **ratchet** (`scripts/check-coverage.ts` + `coverage-baseline.json`, raised after each merge by `coverage-baseline.yml`; MON-695 dropped the in-PR auto-commit and status forwarding, which let a failing build pass `Test`), pre-push githook running `nx affected` lint, workflow shells, typecheck, coverage and build, per-app Playwright e2e projects (`apps/web-e2e`, `apps/mobile-e2e`) with `implicitDependencies` + `ci` configuration.
- **CI/CD:** `ci.yml` (draft-skip, paths-ignore, concurrency, ARM runners, `nx affected` fan-out, composite `setup-ci` action with node_modules/Nx/Playwright caches), staging deploy on main push (Docker buildx → ghcr → Coolify API via composite `deploy-app` action, Convex deploy, Langfuse prompt sync, Unleash flag sync), production deploy gated on **published GitHub release**, `tag.yml` semver automation, `mobile-build.yml` (signed iOS/Android artifacts), Renovate with semantic-commit mapping.
- **Ops:** `.env.d/` scoped env files + `sync-env-local.sh` + `.env.local.example` (54 vars) + direnv; hardened multi-stage Dockerfile (BUILDPLATFORM cross-compile, non-root, OTel args, NEXT_PUBLIC build args); `infra/coolify/` compose files for self-hosted Convex; security headers + CSP nonce + `verify-security-headers.mjs`; `.mcp.json` with envFile-scoped MCP servers.
- **Docs:** README with stack table + architecture rules, HLD/LLD/UI-spec, ADRs, generated architecture docs (`npm run docs:architecture` → ERD, Convex function inventory, call graph, module deps).

**Backbone** has a solid skeleton — phased generator pipeline with an ordering contract, temp-dir atomicity, `{{projectName}}`/`{{scope}}` interpolation, memfs-backed tests per generator, broad à-la-carte choices (2 monorepos × 2 frameworks × 4 backends × 4 CMS × 2 e2e × 5 deploy targets × 3 mobile × packages × Stripe × Sentry). Its Convex template already carries early-tinybear auth flows (Resend OTP, password reset, plans, Stripe webhooks). But its output reflects tinybear circa March.

## 3. Gap analysis

| Area | TinyBear (target) | Backbone output today | Gap |
|---|---|---|---|
| Shared packages | 9 libs, adapter pattern, thin-shell apps | only `ui`, `email`, `llm` | ❌ missing `api`, `domain`, `features`, `platform`, `i18n`, `util` |
| Module boundaries | tags + `@nx/enforce-module-boundaries` flat config | **no eslint config at all**; no tags in any template `project.json` | ❌ lint targets are generated but `eslint`/`@nx/eslint` aren't even in root devDeps → `npm run lint` likely fails |
| tsconfig paths | aliases for all 9 libs | only `@ui` | ❌ |
| Unit tests | Jest everywhere + `jest.preset.cjs` | per-project jest configs **plus** an always-on root `vitest.config.ts`/`vitest.workspace.ts` | ⚠️ incoherent dual setup |
| Coverage | ratchet script + baseline + `test-coverage` targets | none | ❌ |
| E2E | per-app `apps/web-e2e` (+`mobile-e2e`) Nx projects, webServer, `ci` config | single root `e2e/` + root `playwright.config.ts` | ❌ |
| CI | rich `ci.yml` + composite `setup-ci` | **no ci.yml** (README claims one); only a minimal `deploy.yml` | ❌ |
| Deploy | staging/production split, release-gated prod, ghcr+buildx+Coolify API, `tag.yml`, composite `deploy-app` | single `deploy.yml` with `curl $COOLIFY_WEBHOOK_URL` | ❌ |
| Dockerfile | multi-stage, cross-compile, non-root, NEXT_PUBLIC args, OTel | basic 2-stage, no args, root user | ⚠️ |
| Mobile | Ionic 8 + Capacitor 8, react-router v6 (vendored Ionic 9 router), cap-* targets, `mobile-build.yml` | Ionic template w/ `react-router-dom ^5.3.4`, no cap-assets/cap-sync targets, no mobile CI | ⚠️ stale |
| Env management | `.env.d/` + sync script + rich `.env.local.example` + `.envrc` | single flat `.env.example` | ❌ |
| MCP | `.mcp.json` with envFile scoping | none | ❌ |
| Infra | `infra/coolify/` self-hosted Convex compose | none | ❌ |
| Security | headers in next.config + CSP nonce proxy + parity script | template has `proxy.ts` (partial) | ⚠️ |
| Renovate / githooks | both | neither | ❌ |
| Docs | HLD/LLD/ADR/env-guide + generated arch docs | `docs/README.md` stub | ❌ |
| Agent layer | CLAUDE.md + `.claude/` + `.opencastle/` (OpenCastle-managed) | none (correctly — OpenCastle's job) | ✅ keep separation; add handoff |
| Repo hygiene | — | orphaned `src/cli/templates/` (stale duplicate, still shipped in `files`), orphaned `templates/.github/`, `templates/scripts/`, `templates/docs/`, `templates/templates/`; outdated README | ⚠️ drift hazards |

## 4. Strategic recommendation: preset-first, not matrix-deep

Backbone's à-la-carte matrix (≈ 2×2×4×4×2×5×3×2³×2×2 combinations) cannot be kept at tinybear depth — every deepening multiplies across combinations. The tinybear value is **one battle-tested golden path**.

**Recommendation:** add a **`--preset monkilabs`** (working name) that pins the tinybear stack — Nx + Next.js + Convex + Playwright + Coolify + Jest, with optional toggles only where tinybear itself has optionality (mobile yes/no, Stripe yes/no, payments/CMS off by default). The preset gets the full Phase 1–5 treatment below. The existing à-la-carte path stays as-is (shallow, maintained opportunistically) — explicitly second-class in the README.

This concentrates effort where new MonkiLabs apps actually start, and gives the scaffold smoke test (Phase 0) a small, finite set of configurations to verify.

## 5. Phased plan

### Phase 0 — Hygiene & safety net (prerequisite, ~1 day)

The foundation must stop rotting before adding to it.

1. **Delete `src/cli/templates/`** (stale duplicate of `templates/`); remove from `package.json#files`. Fix the outdated docstring in `generators/nextjs.ts` that still references it.
2. **Remove orphaned template dirs** nothing copies: `templates/.github/`, `templates/scripts/`, `templates/templates/` (or wire them in deliberately in later phases).
3. **Fix the lint defect:** add `eslint`, `@nx/eslint`, `@nx/eslint-plugin`, `@typescript-eslint/{parser,eslint-plugin}` to the nx template's devDependencies and ship a minimal `eslint.config.mjs` (extended in Phase 1). Verify `npm run lint` passes on a fresh scaffold.
4. **Resolve the Jest/Vitest split:** for the preset, Jest is the tinybear standard — stop emitting root `vitest.config.ts`/`vitest.workspace.ts` when project tests are Jest; keep Vitest only for combos that actually use it (e.g. Astro). One runner per generated repo.
5. **Scaffold smoke test in backbone CI:** a GitHub Actions matrix that runs the CLI for each supported preset/config, then `npm install && npm run build && npm run lint && npm test` inside the generated repo. This is the single most important guard for everything that follows. (Requires Phase 0.6 to drive non-interactively.)
6. **Non-interactive mode:** `backbone <name> --preset monkilabs [--no-mobile --no-stripe] --yes` plus `--config backbone.json`. Today the CLI is prompt-only — agents (per the `backbone-scaffolding` skill) must answer 10 interactive prompts, and CI can't drive it at all. Keep prompts as the default UX; flags bypass them.
7. **Truthful README:** current README claims a `ci.yml` is always generated — it is not. Re-document actual output (then make the claim true in Phase 3).

### Phase 1 — The architecture core (~3–5 days) ⭐ highest value

Scaffold the MON-374 layered architecture so a new app starts with enforced boundaries and the web↔mobile sharing mechanism.

1. **Six new package templates** (genericize from tinybear; interpolate `{{scope}}`):
   - `packages/platform` — `types.ts` + `react.tsx` provider/context (Link/Image/usePathname injection). Small, copies almost verbatim.
   - `packages/i18n` — same pattern for `useTranslations`/`useLocale`.
   - `packages/util` — config + error helpers stub.
   - `packages/api` — source-only re-export of `convex/_generated` (lint-only project, no build target — copy tinybear's `project.json` commentary).
   - `packages/domain` — one example data-access hook over a starter Convex table (source-only, same constraints as `api`).
   - `packages/features` — one **golden-path screen** (e.g. `SignInScreen` — backbone's Convex template already has the matching auth backend) composing `@ui` + domain hook + platform/i18n adapters, with a test. This makes the architecture self-documenting.
2. **Tags everywhere:** `scope:shared|web|mobile` + `type:app|feature|ui|data-access|util|backend` on every generated `project.json`, including `convex/` (`scope:shared`, `type:backend`).
3. **Full `eslint.config.mjs`** from tinybear: flat config, `@nx/enforce-module-boundaries` with the dep-constraint matrix and `bannedExternalImports`, `convex/_generated` allow-rule.
4. **`tsconfig.base.json` paths** for all libs (`@ui`, `{{scope}}/api`, `{{scope}}/domain`, `{{scope}}/features`, `{{scope}}/platform`, `{{scope}}/i18n`, `{{scope}}/util`, `@llm`, `@email`).
5. **Thin-shell app wiring:** web app page renders the features screen inside next-intl + platform providers (next adapters); mobile (when selected) renders the same screen with ionic adapters. Refresh the mobile template to tinybear current: stock react-router v5 pairing (Ionic 8 peer; the v6 plan wording predated checking the peer range), `cap-sync`/`cap-add-*`/`cap-assets` targets, Capacitor 8 plugin set.
6. **`jest.preset.cjs`** (nx preset, `maxWorkers: '50%'`, coverage reporters) + coherent per-project `jest.config.ts` files, including the `next-intl` ESM `transformIgnorePatterns` + `jsx: react-jsx` lessons (tinybear LES-001) baked in.

**Acceptance:** fresh preset scaffold → `nx run-many -t lint,test,build` green; deliberately importing `next/link` inside `packages/features` fails lint.

### Phase 2 — Quality system (~2 days)

1. **Coverage ratchet:** ship `scripts/check-coverage.ts` (genericized project map built from selected options), seed `coverage-baseline.json` at scaffold time, add `test-coverage` targets to every project (`cache: false` in `nx.json`, `--parallel=1` documented).
2. **Pre-push githook:** `.githooks/pre-push` (nx affected lint/build/test/test-coverage, CI-skip, origin-only) + `"prepare": "git config core.hooksPath .githooks || true"`.
3. **Per-app e2e projects:** replace root `e2e/` with `apps/web-e2e` (Nx project, `implicitDependencies: ["web"]`, `@nx/playwright` executor, `ci` configuration with `forbidOnly`, webServer `next dev`/`next start` split, sensible timeouts/reporters from tinybear's config); `apps/mobile-e2e` skeleton when mobile is selected.
4. **Storybook for `ui`** with the a11y addon (template exists; align versions and add the `storybook` target to docs/README).

### Phase 3 — CI/CD overhaul (~3 days)

All for the preset path (Nx + Coolify + Convex); à-la-carte keeps the simple deploy.yml.

1. **`ci.yml`** modeled on tinybear: PR-triggered, draft-skip, `paths-ignore` (docs/agent dirs), concurrency cancel, `nx affected` lint → test-coverage → build, separate e2e job with Playwright browser caching + failure-artifact upload. Coverage-baseline auto-commit + status forwarding included (it's coupled to the ratchet from Phase 2). *Superseded in MON-695:* PR CI is read-only and the baseline moves in a post-merge `coverage-baseline.yml`.
2. **Composite `setup-ci` action** (genericized: base-branch fetch, Node setup, exact-key node_modules cache, Nx cache restore/save split, Convex codegen verification when Convex selected; drop the Langfuse/Unleash-specific steps or gate them behind options).
3. **Deploy pipeline:** `deploy.yml` (staging, on main push, paths-filtered) + `deploy-production.yml` (on `release: released` + dispatch with main-ancestry check) + composite `deploy-app` action (buildx → ghcr → Coolify API trigger, `convex deploy` for self-hosted). Upgrade the Dockerfile to tinybear's (BUILDPLATFORM cross-compile, non-root user, NEXT_PUBLIC build args assembled from selected options, OTel env).
4. **`tag.yml`** semver automation (conventional-commit bump detection, draft release) — pairs with the release-gated prod deploy.
5. **`mobile-build.yml`** when mobile selected (unsigned-by-default, signing gated on secrets — tinybear's pattern keeps the pipeline green pre-signing).
6. **`renovate.json`** with the semantic-commit mapping + Nx/React group rules (drop tinybear-specific holds like the Ionic router pin unless mobile selected).

### Phase 4 — Env & ops (~2 days)

1. **`.env.d/` system:** scoped env files + `scripts/sync-env-local.sh` + README. Make each generator **contribute** its vars to `.env.local.example` and to the right `.env.d/*.env` stub (Convex → `NEXT_PUBLIC_CONVEX_URL`/`VITE_CONVEX_URL`, Stripe → keys + webhook secret, etc.) instead of a static example file. Add `.envrc`.
2. **`.mcp.json`** composed from selections (Convex, Nx, Playwright/chrome-devtools always; Resend/Stripe/Coolify/Linear when relevant) with envFile scoping pointing into `.env.d/`.
3. **`infra/coolify/`** compose templates for self-hosted Convex (staging + production) when Coolify+Convex selected, plus the README.
4. **Security baseline:** tinybear's `securityHeaders` in `next.config.ts` (standalone output, poweredByHeader off, SW/cache headers), CSP-nonce `proxy.ts` (template already has a version — sync it), and `scripts/verify-security-headers.mjs` + npm script.

### Phase 5 — Docs & agent handoff (~1–2 days)

1. **README generator** upgraded to tinybear's shape: stack table, project-structure tree, architecture & module-boundary rules, quickstart, CI/CD summary, env-vars pointer.
2. **`docs/` scaffold:** HLD/LLD/UI-spec skeletons with section headings, `docs/architecture/` containing a pre-written ADR-0001 (shared Nx libraries — genericized from tinybear's), `env-vars-management.md` template.
3. **Optional:** genericized `scripts/generate-architecture-docs.ts` (ERD + module deps from the Nx graph). Defer the Convex call-graph variant; it's coupled to tinybear's function inventory.
4. **Agent layer handoff:** backbone must **not** own `.claude/`/`.opencastle/` (OpenCastle manages those). Add a post-scaffold next-step line ("run `opencastle init`") and—if OpenCastle supports it—an `--opencastle` flag that invokes it. Update the `backbone-scaffolding` skill in consuming repos after the non-interactive mode ships.

## 6. Keeping it aligned (anti-drift)

The original drift happened because nothing connected tinybear's evolution to backbone's templates.

1. **Sync manifest:** `templates/SYNC-MANIFEST.json` mapping each template file to its tinybear source path + last-synced commit. A `scripts/check-template-drift.ts` (run in backbone CI weekly, needs a tinybear checkout or read-only token) reports upstream changes to mapped files.
2. **Version manifest:** centralize template dependency versions in one `src/cli/versions.ts` consumed by all package.json templates, so Renovate on the backbone repo itself can bump them in one place.
3. **Scaffold smoke test (Phase 0.5)** is the runtime guarantee; the manifest is the provenance guarantee.
4. **Release cadence:** after any tinybear ADR-level change, file a backbone issue from the drift report; sync at least once per quarter.

## 7. Risks & decisions taken

- **Preset-first over matrix-deep** (§4) — recommended, not yet ratified. If rejected, Phases 1–4 must each be conditionalized across the option matrix (~2–3× the effort).
- **Jest over Vitest for the preset** — chosen for tinybear fidelity (LES-001/LES-002 lessons, jest.preset, moduleNameMapper patterns all assume Jest). Revisit only if tinybear itself migrates.
- **Stripe/Langfuse/Unleash/Turnstile depth** — Phase 3–4 gate these behind options but do not reproduce tinybear's full integrations (admin panel, cost caps, Telegram alerts are product features, not template).
- **Vendored Ionic 9 router** — do not vendor in the template; pair Ionic 8 + react-router v6 per tinybear's Renovate hold, and drop when Ionic 9 ships.
- **`workflow_dispatch` secrets-in-`if` quirk:** backbone's generated `deploy.yml` uses `secrets.X != ''` inside step `if:` — ~~verify during Phase 3 rewrite~~ **verified (panel follow-up):** the secrets context IS available in step-level `if:` (only job-level `if:` lacks it), so the legacy workflow is valid as generated.

## 8. Effort summary

| Phase | Scope | Est. |
|---|---|---|
| 0 | Hygiene, smoke test, non-interactive CLI | ~1 day |
| 1 | Shared-lib architecture + boundaries + thin shells | 3–5 days |
| 2 | Coverage ratchet, githooks, per-app e2e | ~2 days |
| 3 | CI/CD: ci.yml, composite actions, deploy split, tag, renovate | ~3 days |
| 4 | .env.d, .mcp.json, infra/coolify, security baseline | ~2 days |
| 5 | Docs scaffold + OpenCastle handoff | 1–2 days |

Total ≈ **12–15 focused days**, front-loaded so each phase ships standalone value: after Phase 1 alone, a scaffolded app already has the tinybear architecture with enforced boundaries.
