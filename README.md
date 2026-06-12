# BACKBONE

Scaffold a production-ready monorepo for scalable projects. The interactive CLI lets you pick your stack — monorepo tool, framework, backend, CMS, testing, deployment, mobile, and optional packages — then generates a fully wired workspace.

## Quickstart

```bash
# Interactive — walks you through each choice
npx @monkilabs/backbone my-app

# Non-interactive — the MonkiLabs golden path (tinybear-derived):
# Nx + Next.js + Convex + Playwright + Coolify + Ionic + Stripe, Jest-tested
npx @monkilabs/backbone my-app --preset monkilabs

# Preset with overrides
npx @monkilabs/backbone my-app --preset monkilabs --mobile none --payments none
```

Then:

```bash
cd my-app
npm install
npx nx serve web     # Nx
npx turbo dev        # Turborepo
```

## Non-interactive usage

Every prompt has a matching flag; any flag skips its prompt. `--preset` (or `--yes`) makes the run fully non-interactive — anything not set by a flag falls back to the `monkilabs` preset defaults. Run `npx @monkilabs/backbone --help` for the full list.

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

## Requirements

- Node.js ≥ 22.5.0

## Project name rules

Must start with a lowercase letter, contain only lowercase letters, digits, hyphens, or underscores, and be at most 214 characters. Reserved names (`node_modules`, `dist`, `build`, `test`, `src`, `lib`, `bin`, `tmp`, `temp`, `cache`, `coverage`) are not allowed.

## Generated project structure

The exact layout depends on your choices. The `monkilabs` preset produces:

```
my-app/
├── apps/
│   ├── web/            # Next.js app (next-intl, Tailwind v4, auth pages)
│   └── mobile/         # Ionic + Capacitor app
├── packages/
│   ├── ui/             # Shared React component library (+ Storybook)
│   ├── email/          # Email templates with Resend
│   ├── llm/            # LLM utilities (OpenAI + Langfuse)
│   └── stripe/         # Stripe client + webhook handler
├── convex/             # Convex backend (auth, plans, Stripe webhooks)
│   └── _generated/     # Committed Convex codegen output (tinybear convention)
├── e2e/                # Playwright specs
├── .github/workflows/
│   └── deploy.yml      # Deployment workflow
├── eslint.config.mjs   # Flat ESLint config (shared by all lint targets)
├── jest.preset.cjs     # Shared Jest preset
├── nx.json
├── tsconfig.base.json
└── package.json
```

> **Note:** `convex/_generated/` ships pre-generated and should be regenerated
> with `npx convex dev` once you have a deployment — `npx convex codegen`
> alone requires a configured deployment.

## Deployment

When you select Vercel, Netlify, Cloudflare, or Coolify, the generated project includes the corresponding configuration files and a GitHub Actions deployment workflow (`.github/workflows/deploy.yml`). A richer CI pipeline (lint/test/build fan-out) is planned — see `docs/tinybear-template-alignment-plan.md`, Phase 3.

## Development

```bash
# Build the CLI
npm run build

# Run tests
npm test

# Watch mode
npm run dev        # TypeScript
npm run test:watch # Vitest
```

CI for this repo runs the unit suite plus a **scaffold smoke test** (`.github/workflows/scaffold-smoke.yml`) that scaffolds real projects from the built CLI and runs `npm install && lint && test && build` inside them — template changes that break generated repos fail the build.
