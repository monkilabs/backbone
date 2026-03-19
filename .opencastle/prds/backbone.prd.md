# BACKBONE — PRD

## Overview

BACKBONE is an npx-invocable project scaffolding CLI (`npx @monkilabs/backbone`) that generates a fully-configured Nx monorepo under the `@monkilabs` scope containing a Next.js web app, an Ionic+Capacitor mobile app, a shared UI component library, and an LLM prompts/tools library. It targets MonkiLabs developers who need a production-ready, deployment-wired starting point without repeating the same monorepo boilerplate across projects. It matters now because every new project currently requires manual integration of the same technology decisions, delaying time-to-first-commit.

## Goals

1. Running `npx @monkilabs/backbone <project-name>` must produce a fully initialised Nx monorepo at `<project-name>/` in under 60 seconds on a machine with Node.js ≥ 22.5.0 and an active internet connection.
2. The generated monorepo must pass `nx run-many --target=build --all` with zero errors immediately after scaffolding, with no manual configuration required.
3. The CLI must prompt the user to choose either Convex or Supabase as the backend, and the generated project must contain configuration files for exactly the selected backend and none of the other.
4. The generated project must include a GitHub Actions workflow that triggers a Coolify deployment via webhook on every push to the `main` branch.
5. The generated project must contain zero styling (no design tokens, colour values, or layout CSS beyond Tailwind's base reset) so it is visually blank and project-agnostic.

## Non-Goals

- BACKBONE does not scaffold authentication flows, route implementations, or any feature-level application code.
- BACKBONE does not manage Coolify instances, create Coolify projects, or rotate Coolify tokens.
- BACKBONE does not support scaffolding into an existing directory (it always creates a new directory named after the project).
- BACKBONE does not provide an update command for already-scaffolded projects.
- BACKBONE does not add OpenCastle instrumentation to the generated project.

## User Stories & Acceptance Criteria

**US-1: Scaffold a new project interactively**
As a MonkiLabs developer, I want to run `npx @monkilabs/backbone my-app` so that a fully wired Nx monorepo is created in a new `my-app/` directory.

Acceptance criteria:
- [ ] Running `npx @monkilabs/backbone my-app` must create a directory named `my-app` in the current working directory.
- [ ] The created directory must contain a valid `package.json` with `name` set to `my-app`.
- [ ] The created directory must contain `nx.json` at its root.
- [ ] The created `nx.json` must include a `workspaceLayout` with `appsDir` set to `"apps"` and `libsDir` set to `"packages"`.
- [ ] The created directory must contain `apps/web/` (Next.js), `apps/mobile/` (Ionic), `packages/ui/`, and `packages/llm/`.
- [ ] The created directory must contain a `docs/` directory containing a `README.md` file with the placeholder heading `# <project-name> Docs`.
- [ ] The created directory must contain a `templates/` directory containing a `README.md` file with the heading `# Templates`.
- [ ] Running `npm install && npx nx run-many --target=build --all` inside the created directory must exit with code `0`.

**US-2: Select backend at scaffold time**
As a MonkiLabs developer, I want to be prompted to choose between Convex and Supabase so that only the selected backend's dependencies and configuration are present in the project.

Acceptance criteria:
- [ ] The CLI must display the prompt text `Which backend would you like to use?` with exactly two options: `Convex` and `Supabase`.
- [ ] When the user selects `Convex`, the generated `package.json` must list `convex` in `dependencies` and must not list `@supabase/supabase-js`.
- [ ] When the user selects `Convex`, the generated project must contain `convex/` directory at the monorepo root with a `convex.config.ts` file.
- [ ] When the user selects `Supabase`, the generated `package.json` must list `@supabase/supabase-js` in `dependencies` and must not list `convex`.
- [ ] When the user selects `Supabase`, the generated project must contain `supabase/` directory at the monorepo root with `config.toml`.
- [ ] The generated `apps/web/src/lib/backend.ts` must export a single named constant `backendClient` typed according to the selected backend's client type.

**US-3: Coolify deployment via GitHub Actions**
As a MonkiLabs developer, I want a GitHub Actions workflow to call the Coolify deployment webhook on every push to `main` so that deployments are automated without additional manual steps.

Acceptance criteria:
- [ ] The generated project must contain `.github/workflows/deploy.yml`.
- [ ] The `deploy.yml` workflow must define a `push` trigger restricted to the `main` branch.
- [ ] The `deploy.yml` workflow must include a step that executes `curl -X GET "${{ secrets.COOLIFY_WEBHOOK_URL }}"` using the repository secret `COOLIFY_WEBHOOK_URL`.
- [ ] The `deploy.yml` workflow must include a step that runs `npx nx run-many --target=build --all` before the deployment step.
- [ ] The generated project's root `README.md` must include a section `## Deployment` that lists `COOLIFY_WEBHOOK_URL` as a required GitHub Actions secret.

**US-4: Use project-agnostic tech stack**
As a MonkiLabs developer, I want the scaffolded project to have Tailwind CSS, Jest, and Playwright configured but contain zero application styling so that each project starts visually blank.

Acceptance criteria:
- [ ] Each app workspace (`apps/web`, `apps/mobile`) must contain a `tailwind.config.js` file with `content` pointing to its own `src/**/*.{ts,tsx}`.
- [ ] Each app workspace must contain a `jest.config.ts` with `preset` set to `"ts-jest"`.
- [ ] The monorepo root must contain `playwright.config.ts` with at least one project named `"chromium"`.
- [ ] No generated `*.css`, `*.scss`, or `*.module.css` file in `apps/` must contain any CSS rule other than Tailwind directives (`@tailwind base`, `@tailwind components`, `@tailwind utilities`).
- [ ] The generated `apps/web/src/app/globals.css` must contain exactly three lines: `@tailwind base;`, `@tailwind components;`, and `@tailwind utilities;`.

**US-5: Resend integration placeholder**
As a MonkiLabs developer, I want Resend configured as the transactional email provider so that email sending is available from day one.

Acceptance criteria:
- [ ] The generated `package.json` must list `resend` in `dependencies`.
- [ ] The generated project must contain `packages/llm/src/email/resend.ts` that exports a named constant `resendClient` of type `Resend` from the `resend` package.
- [ ] The generated root `.env.example` must contain the key `RESEND_API_KEY` with value `your_resend_api_key`.

## Technical Requirements

- Node.js ≥ 22.5.0 must be the minimum required runtime for the BACKBONE CLI itself.
- The BACKBONE CLI must be implemented in TypeScript compiled to ESM (`"type": "module"` in `package.json`).
- The CLI must use Node.js built-in `readline` or the `@clack/prompts` package (≥ 0.9.0) for interactive prompts; no other prompt library is permitted.
- Nx version `^20.0.0` must be used in the generated monorepo.
- Next.js version `^15.0.0` must be used in the generated `apps/web`.
- `@ionic/react` version `^8.0.0` and `@capacitor/core` version `^7.0.0` must be used in the generated `apps/mobile`.
- `@nxext/ionic-react` plugin (from the `nxext/nx-extensions` project, version `^20.0.0`) must be used to integrate Ionic with Nx.
- Tailwind CSS version `^4.0.0` must be used in all generated apps.
- `resend` version `^4.0.0` must be present in the generated monorepo root `package.json`.
- The BACKBONE CLI package itself must have no runtime dependencies beyond Node.js built-ins and `@clack/prompts`.
- The generated project must have a root-level `tsconfig.base.json` with `"strict": true` and `"moduleResolution": "bundler"`.
- The GitHub Actions deploy workflow must use `actions/checkout@v4` and `actions/setup-node@v4`.
- The BACKBONE CLI's own test suite must use Vitest `^4.0.0`.
- The generated project's app-level tests must use Jest with `ts-jest`; end-to-end (E2E) tests must use Playwright.
- TypeScript compilation of the BACKBONE CLI must produce zero errors with `"strict": true`.

## Implementation Scope

| Concern | Files / Directories |
|---------|---------------------|
| CLI package root | `package.json`, `tsconfig.json`, `.gitignore`, `README.md` |
| CLI entry point | `bin/cli.mjs` |
| CLI source — types | `src/cli/types.ts` |
| CLI source — prompts | `src/cli/prompts.ts` |
| CLI source — create orchestrator | `src/cli/create.ts` |
| CLI source — main index | `src/cli/index.ts` |
| CLI generators — Nx workspace | `src/cli/generators/nx.ts` |
| CLI generators — Next.js app | `src/cli/generators/nextjs.ts` |
| CLI generators — Ionic/Capacitor app | `src/cli/generators/ionic.ts` |
| CLI generators — Libraries | `src/cli/generators/ui-lib.ts`, `src/cli/generators/llm-lib.ts` |
| CLI generators — Backend | `src/cli/generators/convex.ts`, `src/cli/generators/supabase.ts` |
| CLI generators — Deployment | `src/cli/generators/github-actions.ts` |
| Templates — Nx workspace | `templates/nx/nx.json`, `templates/nx/package.json`, `templates/nx/tsconfig.base.json`, `templates/nx/.prettierrc`, `templates/nx/.gitignore`, `templates/nx/.env.example` |
| Templates — Next.js web app | `templates/apps/web/project.json`, `templates/apps/web/next.config.ts`, `templates/apps/web/tailwind.config.js`, `templates/apps/web/postcss.config.js`, `templates/apps/web/jest.config.ts`, `templates/apps/web/tsconfig.json`, `templates/apps/web/src/app/layout.tsx`, `templates/apps/web/src/app/page.tsx`, `templates/apps/web/src/app/globals.css` |
| Templates — Ionic/Capacitor mobile app | `templates/apps/mobile/project.json`, `templates/apps/mobile/capacitor.config.ts`, `templates/apps/mobile/ionic.config.json`, `templates/apps/mobile/tailwind.config.js`, `templates/apps/mobile/jest.config.ts`, `templates/apps/mobile/tsconfig.json`, `templates/apps/mobile/src/app/layout.tsx`, `templates/apps/mobile/src/app/page.tsx`, `templates/apps/mobile/src/app/globals.css` |
| Templates — UI library | `templates/packages/ui/project.json`, `templates/packages/ui/tsconfig.json`, `templates/packages/ui/jest.config.ts`, `templates/packages/ui/src/index.ts` |
| Templates — LLM library | `templates/packages/llm/project.json`, `templates/packages/llm/tsconfig.json`, `templates/packages/llm/jest.config.ts`, `templates/packages/llm/src/index.ts`, `templates/packages/llm/src/email/resend.ts` |
| Templates — Backend (Convex) | `templates/backend/convex/convex.config.ts`, `templates/backend/convex/convex/.gitkeep` |
| Templates — Backend (Supabase) | `templates/backend/supabase/supabase/config.toml`, `templates/backend/supabase/supabase/migrations/.gitkeep` |
| Templates — Backend client shim | `templates/backend/convex/apps/web/src/lib/backend.ts`, `templates/backend/supabase/apps/web/src/lib/backend.ts` |
| Templates — GitHub Actions | `templates/.github/workflows/deploy.yml` |
| Templates — Placeholder dirs | `templates/docs/README.md`, `templates/templates/README.md` |
| Templates — Playwright | `templates/nx/playwright.config.ts` |
| CLI test suite | `src/__tests__/generators/nx.test.ts`, `src/__tests__/generators/nextjs.test.ts`, `src/__tests__/generators/ionic.test.ts`, `src/__tests__/generators/ui-lib.test.ts`, `src/__tests__/generators/llm-lib.test.ts`, `src/__tests__/generators/convex.test.ts`, `src/__tests__/generators/supabase.test.ts`, `src/__tests__/generators/github-actions.test.ts`, `src/__tests__/create.test.ts` |
| CLI test config | `vitest.config.ts` |

## Task Breakdown

```
Phase 1 — Foundation (parallel, no dependencies):

  - CLI package skeleton: Set up package.json, tsconfig.json, bin entry, gitignore, and shared
    TypeScript types for the CLI. Initialise the Vitest test config.
    Files: package.json, tsconfig.json, bin/cli.mjs, src/cli/types.ts, .gitignore, vitest.config.ts

  - Templates — Nx workspace: Author nx.json, root package.json, tsconfig.base.json,
    .prettierrc, root .gitignore, .env.example, and playwright.config.ts workspace templates.
    Files: templates/nx/nx.json, templates/nx/package.json, templates/nx/tsconfig.base.json,
           templates/nx/.prettierrc, templates/nx/.gitignore, templates/nx/.env.example,
           templates/nx/playwright.config.ts

  - Templates — Next.js app: Author all Next.js app template files including layout, page,
    globals.css (Tailwind-only), project.json, next.config.ts, tailwind.config.js,
    postcss.config.js, jest.config.ts, and tsconfig.json.
    Files: templates/apps/web/project.json, templates/apps/web/next.config.ts,
           templates/apps/web/tailwind.config.js, templates/apps/web/postcss.config.js,
           templates/apps/web/jest.config.ts, templates/apps/web/tsconfig.json,
           templates/apps/web/src/app/layout.tsx, templates/apps/web/src/app/page.tsx,
           templates/apps/web/src/app/globals.css

  - Templates — Ionic mobile app: Author all Ionic+Capacitor app template files including
    layout, page, globals.css (Tailwind-only), capacitor.config.ts, ionic.config.json,
    tailwind.config.js, jest.config.ts, and tsconfig.json.
    Files: templates/apps/mobile/project.json, templates/apps/mobile/capacitor.config.ts,
           templates/apps/mobile/ionic.config.json, templates/apps/mobile/tailwind.config.js,
           templates/apps/mobile/jest.config.ts, templates/apps/mobile/tsconfig.json,
           templates/apps/mobile/src/app/layout.tsx, templates/apps/mobile/src/app/page.tsx,
           templates/apps/mobile/src/app/globals.css

  - Templates — Libraries: Author UI library and LLM library template files including
    project.json, tsconfig.json, jest.config.ts, src/index.ts, and the Resend client shim.
    Files: templates/packages/ui/project.json, templates/packages/ui/tsconfig.json,
           templates/packages/ui/jest.config.ts, templates/packages/ui/src/index.ts,
           templates/packages/llm/project.json, templates/packages/llm/tsconfig.json,
           templates/packages/llm/jest.config.ts, templates/packages/llm/src/index.ts,
           templates/packages/llm/src/email/resend.ts

  - Templates — Backend: Author Convex and Supabase backend config templates and their
    respective backend client shims for the web app.
    Files: templates/backend/convex/convex.config.ts, templates/backend/convex/convex/.gitkeep,
           templates/backend/convex/apps/web/src/lib/backend.ts,
           templates/backend/supabase/supabase/config.toml,
           templates/backend/supabase/supabase/migrations/.gitkeep,
           templates/backend/supabase/apps/web/src/lib/backend.ts

  - Templates — Deployment and placeholders: Author the GitHub Actions deploy workflow template
    and the docs/templates placeholder README files.
    Files: templates/.github/workflows/deploy.yml, templates/docs/README.md,
           templates/templates/README.md

Phase 2 — Generators (depends on Phase 1):

  - Generator — Nx workspace: Implement the function that creates the Nx workspace directory,
    writes all nx-level template files with project-name interpolation.
    Files: src/cli/generators/nx.ts

  - Generator — Next.js app: Implement the function that copies the Next.js app template into
    apps/web with project-scoped package names substituted.
    Files: src/cli/generators/nextjs.ts

  - Generator — Ionic/Capacitor app: Implement the function that copies the Ionic mobile app
    template into apps/mobile with project-scoped package names substituted.
    Files: src/cli/generators/ionic.ts

  - Generator — Libraries: Implement generators that create packages/ui and packages/llm from
    their respective templates with package name substitution.
    Files: src/cli/generators/ui-lib.ts, src/cli/generators/llm-lib.ts

  - Generator — Backend: Implement generators that write Convex or Supabase backend files and
    the correct backend client shim into apps/web/src/lib/backend.ts.
    Files: src/cli/generators/convex.ts, src/cli/generators/supabase.ts

  - Generator — Deployment: Implement the generator that writes the GitHub Actions workflow
    with the project name embedded in the workflow's job name.
    Files: src/cli/generators/github-actions.ts

Phase 3 — CLI orchestration (depends on Phase 2):

  - Prompts and create: Implement the @clack/prompts-based interactive prompt flow and the
    create() orchestrator that calls all generators in sequence.
    Files: src/cli/prompts.ts, src/cli/create.ts

  - CLI entry: Implement the main index.ts that parses argv, calls prompts, then calls create(),
    and wire bin/cli.mjs to invoke it.
    Files: src/cli/index.ts

Phase 4 — Tests and documentation (depends on Phase 3):

  - Unit tests: Write Vitest unit tests for every generator and the create orchestrator,
    mocking the file system with memfs. Target ≥ 95% line coverage on all src/cli/ files.
    Files: src/__tests__/generators/nx.test.ts, src/__tests__/generators/nextjs.test.ts,
           src/__tests__/generators/ionic.test.ts, src/__tests__/generators/ui-lib.test.ts,
           src/__tests__/generators/llm-lib.test.ts, src/__tests__/generators/convex.test.ts,
           src/__tests__/generators/supabase.test.ts,
           src/__tests__/generators/github-actions.test.ts, src/__tests__/create.test.ts

  - Documentation: Write the root README.md with usage, generated project structure,
    and the Deployment secrets section.
    Files: README.md
```

## Success Criteria

- [ ] All acceptance criteria in User Stories & Acceptance Criteria pass.
- [ ] TypeScript compiles the BACKBONE CLI with zero errors (`tsc --noEmit`).
- [ ] ESLint passes with zero warnings across all `src/` files.
- [ ] Vitest unit test coverage ≥ 95% on all files in `src/cli/`.
- [ ] Running `npx @monkilabs/backbone test-project` (with `Convex` selected) creates a `test-project/` directory, and `cd test-project && npm install && npx nx run-many --target=build --all` exits with code `0`.
- [ ] Running `npx @monkilabs/backbone test-project` (with `Supabase` selected) creates a `test-project/` directory, and `cd test-project && npm install && npx nx run-many --target=build --all` exits with code `0`.
- [ ] The generated `apps/web/src/app/globals.css` contains exactly and only the three Tailwind directives (`@tailwind base;`, `@tailwind components;`, `@tailwind utilities;`) with no additional rules.
- [ ] The generated `.github/workflows/deploy.yml` is valid YAML that passes `actions/workflows` schema validation.
- [ ] No generated file in `apps/` contains a hardcoded hex colour value, RGB value, or named CSS colour.

## Risks & Open Questions

- **`@nxext/ionic-react` version compatibility**: The `@nxext/nx-extensions` project's Ionic React plugin may not have a stable release for Nx 20 at time of implementation. — *Mitigation: Check the `@nxext/ionic-react` npm registry for the latest version supporting Nx 20 before implementation begins; fall back to manual Capacitor integration if no compatible version exists, and document the manual steps in the generated `apps/mobile/README.md`.*

- **Next.js static export constraint for Capacitor**: Capacitor requires a static export (`output: 'export'` in `next.config.ts`) to bundle the web app for iOS/Android, which disables Next.js Server Components and API Routes in the mobile build. The Next.js web app (`apps/web`) and the mobile app (`apps/mobile`) must therefore be separate Nx projects rather than sharing source. — *Mitigation: The template already uses two separate app directories (`apps/web` and `apps/mobile`); `apps/mobile/next.config.ts` must set `output: 'export'` while `apps/web/next.config.ts` must not.*

- **Coolify webhook secret vs. API token**: Coolify supports both a simple webhook GET request (no auth header) and a bearer-token API call. The PRD specifies the webhook GET approach. If the user's Coolify instance requires token-based API calls, the generated workflow will not work without modification. — *Mitigation: The generated `.env.example` must include both `COOLIFY_WEBHOOK_URL` and a comment explaining the alternative `COOLIFY_TOKEN` + API endpoint pattern; the `docs/README.md` must link to `https://coolify.io/docs` for the user's specific setup.*

- **Convex vs. Supabase in Nx build graph**: Convex's local dev server (`npx convex dev`) and Supabase CLI (`supabase start`) both run as external processes and are not natively integrated into the Nx task graph. — *Mitigation: The generated `nx.json` must define `targetDefaults` for `dev` that declares these as external commands with `"cache": false` so that `nx run-many --target=dev` does not attempt to cache them.*
