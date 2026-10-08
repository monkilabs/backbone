# Testing Configuration

<!-- Populated by `opencastle init` based on detected test infrastructure. -->

Project-specific testing details referenced by the `browser-testing` skill.

**Test frameworks:** vitest

**Config files:** `vitest.config.ts`

**Unit tests:** `vitest.config.ts` sets `globals`, `environment: 'node'`, `include: ['src/**/*.test.ts']`; every suite lives in `src/__tests__/`. The 30 suites in `src/__tests__/generators/` mock `node:fs` and `node:fs/promises` with `memfs` and run each generator against an in-memory fixture, so they prove wiring, not template content; `src/__tests__/templates.test.ts` reads the real `templates/` for that, and `versions.test.ts` checks `TEMPLATE_VERSIONS` against `templates/nx/package.json`. Run with `npm test`; CI (`ci.yml`) runs it after `verify:workflow-shells` and `tsc --noEmit`.

This repo has no UI. Browser tests apply to the projects it generates: Jest per project on Nx + Next.js, Vitest on Turborepo and Astro, and Playwright or Cypress (`--testing`) for e2e.

## Primary Test App

<!-- Specify which app to use for E2E testing and how to build/start it. -->

A monkilabs-preset scaffold, as `.github/workflows/scaffold-smoke.yml` builds it:

- **App:** `web` (Next.js) on port 4200; `mobile` (Ionic, Vite) on port 4301
- **Pre-test build:** `npm ci && npm run build` here; then from a scratch dir `node <repo>/bin/cli.mjs smoke-app --preset monkilabs`, and in `smoke-app/`: `npm install --no-audit --no-fund`, `NEXT_PUBLIC_CONVEX_URL=https://placeholder.convex.cloud npm run build`, `npx playwright install chromium --with-deps`
- **Start server:** none by hand — `apps/web-e2e/playwright.config.ts` starts `npx next start --port=4200` under `CI` (else `next dev`) from `apps/web`; mobile-e2e starts `npx nx serve mobile --port=4301`. Run `npx nx e2e web-e2e --configuration=ci` with the same `NEXT_PUBLIC_CONVEX_URL`

## Data Test IDs

<!-- List `data-testid` selectors used across the project for E2E testing. -->

None in the templates' app UI. The e2e specs select by role, label and element (`getByRole('heading', { name: /sign in/i })`, `getByLabel(/email/i)`, `ion-app`). The only `data-testid`s are `host-link` and `host-image`, on mocks in `templates/packages/platform/src/__tests__/platform.test.tsx`.

## Breakpoints

<!-- Define responsive breakpoints for UI testing. -->

Generated apps use Tailwind v4 (`@import "tailwindcss"`, `theme: {}`, no `@theme` overrides) and no responsive prefixes yet, so Tailwind's defaults apply.

| Breakpoint | Width | CSS prefix | Test viewport |
|-----------|-------|------------|---------------|
| Mobile | < 640px | (default) | Playwright `Pixel 7` (mobile-e2e) |
| sm / md | 640px / 768px | `sm:` / `md:` | none configured |
| lg | 1024px | `lg:` | none configured |
| xl / 2xl | 1280px / 1536px | `xl:` / `2xl:` | Playwright `Desktop Chrome`, 1280×720 (web-e2e) |

## E2E Test Suites

<!-- List E2E test suite files and their focus areas. -->

| Suite | Focus |
|-------|-------|
| `templates/apps/web-e2e/src/home.spec.ts` | Home page loads: title set, `h1` visible |
| `templates/apps/web-e2e/src/auth/sign-in.spec.ts` | Sign-in form renders (heading, email, password, forgot-password link); link to sign-up |
| `templates/apps/mobile-e2e/src/app-boot.spec.ts` | Ionic shell boots (`ion-app`, `ion-content`) |
| Root `e2e/home.spec.ts` | Playwright off the Nx + Next.js path; string template in `src/cli/generators/playwright.ts` |
| `cypress/e2e/home.cy.ts` | `--testing cypress`; string template in `src/cli/generators/cypress.ts` |
| `.github/workflows/scaffold-smoke.yml` | This repo's integration test: scaffolds `monkilabs-full`, `monkilabs-lean`, `turbo-astro-scaffold-only`; the first two install, lint, test, build and prove the module-boundary ban with a negative lint; web e2e on `monkilabs-full` only |

## Reporting Format

```markdown
## Browser Test: [Feature Name]
**Date:** [Date] | **App:** [app] (localhost:XXXX)

| Test | Status | Notes |
|------|--------|-------|
| Page loads | ✅ PASS | |
| Interaction works | ⚠️ ISSUE | Description |
| Edge case handled | ✅ PASS | |
```

## Test Results Log

<!-- Specify where to log test results. -->

No log is kept in the repo. Vitest and the smoke jobs report in the GitHub Actions run; no workflow uploads artifacts. The generated web-e2e writes an HTML report (`open: 'never'` in CI) and its Nx `e2e` target declares `dist/.playwright/apps/web-e2e` as output.

## Still to describe

- Where browser-test results for scaffolded apps should be recorded: nothing in the repo or its workflows keeps them.
