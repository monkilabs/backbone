# BACKBONE

Scaffold a production-ready monorepo for scalable projects. The interactive CLI lets you pick your stack — monorepo tool, framework, backend, CMS, testing, deployment, mobile, and optional packages — then generates a fully wired workspace.

## Quickstart

```bash
# Interactive — walks you through each choice
npx @monkilabs/backbone my-app

# Non-interactive — the MonkiLabs golden path:
# Nx + Next.js + Convex + Playwright + Coolify + Ionic + Stripe, Jest-tested
npx @monkilabs/backbone my-app --preset monkilabs

# Preset with overrides
npx @monkilabs/backbone my-app --preset monkilabs --mobile none --payments none

# Audit an existing repo against the minimal MonkiLabs requirements
npx @monkilabs/backbone check ../my-repo
```

Then:

```bash
cd my-app
npm install
npx nx serve web     # Nx
npx turbo dev        # Turborepo
```

## Non-interactive usage

Every prompt has a matching flag; any flag skips its prompt. `--preset` (or `--yes`) makes the run fully non-interactive — anything not set by a flag falls back to the `monkilabs` preset defaults, and when the resolved stack stays preset-shaped (Nx + Next.js + Convex) the full preset architecture is scaffolded. Run `npx @monkilabs/backbone --help` for the full list.

```
--preset monkilabs
--monorepo nx|turborepo          --framework nextjs|astro
--backend convex|supabase|prisma|drizzle
--cms sanity|contentful|strapi|none
--testing playwright|cypress
--deployment vercel|netlify|cloudflare|coolify|none
--mobile ionic|expo|none         --packages ui,email,llm|none
--payments stripe|none           --observability sentry|none
-y, --yes
```

## Options

| Category | Choices |
|----------|---------|
| **Monorepo** | Nx, Turborepo |
| **Framework** | Next.js, Astro |
| **Backend** | Convex, Supabase, Prisma, Drizzle |
| **CMS** | Sanity, Contentful, Strapi, None |
| **E2E Testing** | Playwright, Cypress |
| **Deployment** | Vercel, Netlify, Cloudflare, Coolify, None |
| **Mobile** | Ionic + Capacitor, Expo, None |
| **Packages** | UI library (React), Email library (Resend), LLM library |
| **Payments** | Stripe, None |
| **Observability** | Sentry, None |

Unit testing is included on every path: **Jest** (per-project configs) on Nx + Next.js workspaces, **Vitest** on Turborepo and Astro workspaces.

### Incompatible combinations

- **Astro** is not compatible with Ionic, Expo, Convex, or the UI library (all require React). The interactive CLI prevents these selections automatically.
- **Next.js requires the UI library** — the web template's auth pages import `@ui` components.

## Check an existing repo

`backbone check` audits any existing repository against the **minimal MonkiLabs requirements** — the baseline every MonkiLabs repo should meet, derived from what the `monkilabs` preset scaffolds:

```bash
npx @monkilabs/backbone check           # audit the current directory
npx @monkilabs/backbone check ../my-repo
```

It prints a pass/fail report in two tiers and exits `0` only when all **required** checks pass (so it can gate CI):

- **Required** — root `package.json` with `lint`/`test`/`build` scripts; a monorepo config (`nx.json` or `turbo.json`); `apps/` and `packages/` with content; workspace `tsconfig`; ESLint module-boundary enforcement (Nx workspaces); a CI workflow; a unit-test runner; an e2e project; a non-empty `README.md`; `.gitignore` covering `.env` files.
- **Recommended** — env var docs (`.env.d/` or `.env.local.example`), `docs/` scaffold, `.mcp.json`, a pre-push hook, Renovate, a deploy workflow, and a coverage ratchet (`coverage-baseline.json`). These flag golden-path conveniences worth adopting but never fail the run.

Each failed check names exactly what's missing, so the report doubles as a remediation list.

### Let Claude fix the failures

```bash
npx @monkilabs/backbone check --fix-commands
```

For every failing check this writes a [Claude Code](https://claude.com/claude-code) slash command into the audited repo at `.claude/commands/backbone/fix-<check>.md`. Open Claude Code in that repo and run the matching command — e.g. `/fix-ci-workflow` or `/fix-e2e-tests` — and Claude applies the fix, then re-runs `backbone check` to verify the check passes before declaring success. Commands whose checks pass on a later `--fix-commands` run are cleaned up automatically.

## Requirements

- Node.js ≥ 22.5.0

## Project name rules

Must start with a lowercase letter, contain only lowercase letters, digits, hyphens, or underscores, and be at most 214 characters. Reserved names (`node_modules`, `dist`, `build`, `test`, `src`, `lib`, `bin`, `tmp`, `temp`, `cache`, `coverage`, `check`) are not allowed.

## Generated project structure

The exact layout depends on your choices. The `monkilabs` preset produces:

```
my-app/
├── apps/
│   ├── web/            # Next.js app (next-intl, Tailwind v4) — pages are thin shells
│   ├── mobile/         # Ionic + Capacitor app rendering the same shared screens
│   ├── web-e2e/        # Playwright project (home + auth smoke)
│   └── mobile-e2e/     # Playwright project (Ionic shell boot)
├── packages/           # Shared Nx libraries, scope:*/type:* tagged, boundary-enforced
│   ├── features/       # @my-app/features — shared smart screens + useAuth
│   ├── domain/         # @my-app/domain   — Convex data-access hooks
│   ├── ui/             # @ui              — presentational components (+ Storybook)
│   ├── platform/       # @my-app/platform — host-injected Link/Image/router
│   ├── i18n/           # @my-app/i18n     — host-injected translations
│   ├── util/           # @my-app/util     — platform-free helpers
│   ├── api/            # @my-app/api      — typed re-export of convex/_generated
│   ├── email/          # @email           — Resend templates
│   ├── llm/            # @llm             — OpenAI + Langfuse utilities
│   └── stripe/         # Stripe client + webhook handler
├── convex/             # Convex backend (auth, plans, Stripe webhooks)
│   └── _generated/     # Committed codegen output (regenerate via npx convex dev)
├── docs/               # HLD/LLD skeletons, env-vars guide, architecture ADR
├── infra/coolify/      # Self-hosted Convex compose snapshots
├── .github/
│   ├── workflows/      # ci.yml (nx affected + e2e), deploy.yml (staging),
│   │                   # deploy-production.yml (on published release),
│   │                   # tag.yml (semver + draft release), mobile-build.yml
│   └── actions/        # setup-ci + deploy-app composite actions
├── .env.d/ + .env.local.example + .envrc + .mcp.json
├── .githooks/pre-push  # nx affected lint/build/test/coverage
├── eslint.config.mjs   # Flat config + @nx/enforce-module-boundaries
├── coverage-baseline.json  # Coverage ratchet state (auto-committed by CI)
├── jest.preset.cjs
├── apps/web/Dockerfile # Multi-stage, non-root, NEXT_PUBLIC build args
├── nx.json · tsconfig.base.json · renovate.json · package.json
```

> **Note:** `convex/_generated/` ships pre-generated and should be regenerated
> with `npx convex dev` once you have a deployment — `npx convex codegen`
> alone requires a configured deployment.

## CI / CD in generated projects

The preset ships a full pipeline: `ci.yml` runs `nx affected` lint → coverage
ratchet → build plus a Playwright e2e job on every PR; pushes to `main` deploy
**staging** (Docker → GHCR → Coolify + `convex deploy`); merged PRs get a
semver tag and a **draft** GitHub release; publishing the release deploys
**production** (with main-ancestry verification).

For à-la-carte stacks, Vercel/Netlify/Cloudflare/Coolify selections generate
the corresponding config plus a simple `deploy.yml`.

## Development

```bash
# Build the CLI
npm run build

# Run tests
npm test

# Watch mode
npm run dev        # TypeScript
npm run test:watch # Vitest

# Check templates against the upstream reference repo (maintainers)
npm run check:drift
```

Templates are derived from an internal reference implementation; `npm run check:drift` reports upstream changes not yet ported. It needs a local checkout of the reference repo — see [docs/template-sync.md](docs/template-sync.md) for the flags, the full sync workflow, and how to record a completed sync with `--update`.

CI for this repo runs the unit suite plus a **scaffold smoke test** (`.github/workflows/scaffold-smoke.yml`) that scaffolds real projects from the built CLI and runs `npm install && lint && test && build` inside them — template changes that break generated repos fail the build.
