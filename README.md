<img src="https://cdn.jsdelivr.net/npm/@monkilabs/backbone/assets/backbone-logo-circle.svg" alt="Backbone logo" width="96" height="96">

# BACKBONE

Scaffold a production-ready monorepo for scalable projects. The interactive CLI lets you pick your stack — monorepo tool, framework, backend, CMS, testing, deployment, mobile, and optional packages — then generates a fully wired workspace.

## Quickstart

```bash
# Interactive — walks you through each choice
npx @monkilabs/backbone my-app

# Non-interactive — the golden path:
# Nx + Next.js + Convex + Playwright + Dokku + Ionic + Stripe, Jest-tested
npx @monkilabs/backbone my-app --preset fullstack

# Preset with overrides
npx @monkilabs/backbone my-app --preset fullstack --mobile none --payments none

# A static site: plain files on GitHub Pages, no backend
npx @monkilabs/backbone my-site --monorepo nx --framework nextjs --backend none --cms none \
  --testing playwright --deployment github-pages --mobile none --packages ui \
  --payments none --observability none --app-name docs-site

# The golden path with a working local database and you as its admin, no prompt
npx @monkilabs/backbone my-app --preset fullstack --setup-db --admin you@example.com

# Audit an existing repo against the baseline the preset meets
npx @monkilabs/backbone check ../my-repo

# Add a feature whose code can be rebuilt from its spec and tests
npx @monkilabs/backbone unit packages/features/src/password-reset

# A small app of one package, in any stack: add CI, the secret scan and updates
npx @monkilabs/backbone light
```

Then:

```bash
cd my-app
npm install
npm run db:setup -- --admin you@example.com   # Convex: a local backend (skip with --setup-db)
npx nx serve web     # Nx
npx turbo dev        # Turborepo
```

### A local database in one command

With a Convex backend, the scaffold has `npm run db:setup`. It needs no Convex
account and asks nothing:

1. It starts a local Convex backend and pushes the functions.
2. It sets the sign-in keys (`JWT_PRIVATE_KEY`, `JWKS`) and `SITE_URL`. The
   keys reach the backend through stdin, never on a command line.
3. It writes email to the Convex function log instead of sending it, so the
   sign-up codes show where `npx convex dev` prints its logs. It does this only
   on a local deployment (`EMAIL_LOG_ONLY`).
4. With `--admin you@example.com`, it makes a verified admin and prints the
   password once.

It refuses a cloud or self-hosted deployment, and a second run changes nothing
that is already set. Where the scaffold builds `.env.local` from `.env.d/`, the
deployment and its address go into `.env.d/` too. `--setup-db` (with an
optional `--admin`) runs `npm install` and then `db:setup` right after
scaffolding. It is the one step of the CLI that goes to the network. The
script is `templates/backend/convex-scripts/db-setup.mjs`.

CI gets the same backend, thrown away after each run. In a Convex scaffold,
the E2E job runs `bash scripts/e2e-backend.sh`.
The script:

- starts a local backend with sign-in keys;
- points its email at a catcher, `scripts/e2e-email-sink.mjs`;
- seeds a verified user, and exports its credentials to the later steps.

`apps/web-e2e/src/auth/session.spec.ts` then signs that user in, and signs a
new one up with the code from the caught email. Both specs ask the backend
who the browser's session is. Without the backend, as in a local `nx e2e`,
they skip. The `fullstack` entry of backbone's scaffold smoke test runs
the same script.

## Non-interactive usage

Every prompt has a matching flag; any flag skips its prompt. `--preset` (or `--yes`) makes the run fully non-interactive — anything not set by a flag falls back to the `fullstack` preset defaults, and when the resolved stack stays preset-shaped (Nx + Next.js + Convex) the full preset architecture is scaffolded. Run `npx @monkilabs/backbone --help` for the full list.

```
--preset fullstack
--monorepo nx|turborepo          --framework nextjs|astro
--backend convex|supabase|prisma|drizzle|none
--cms sanity|contentful|strapi|none
--testing playwright|cypress
--deployment vercel|netlify|cloudflare|dokku|github-pages|none
--mobile ionic|expo|none         --packages ui,email,llm|none
--payments stripe|none           --observability sentry|none
--locales en,cs                  # the web app's languages, default first (Nx + Next.js)
--app-name <name>                # the web app's folder in apps/ and its Nx project (default: web)
--setup-db [--admin <email>]     # Convex: install, then npm run db:setup
-y, --yes
```

## Options

| Category | Choices |
|----------|---------|
| **Monorepo** | Nx, Turborepo |
| **Framework** | Next.js, Astro |
| **Backend** | Convex, Supabase, Prisma, Drizzle, None |
| **CMS** | Sanity, Contentful, Strapi, None |
| **E2E Testing** | Playwright, Cypress |
| **Deployment** | Vercel, Netlify, Cloudflare, Dokku, GitHub Pages (a static export), None |
| **Mobile** | Ionic + Capacitor, Expo, None |
| **Packages** | UI library (React), Email library (Resend, laid out with [`@monkilabs/email-kit`](packages/email-kit/README.md)), LLM library |
| **Payments** | Stripe, None |
| **Observability** | Sentry, None |
| **Languages** | `en` (default), or a list such as `en,cs` (Nx + Next.js) |
| **App name** | `web` (default), or your own with `--app-name` |

Unit testing is included on every path: **Jest** (per-project configs) on Nx + Next.js workspaces, **Vitest** on Turborepo and Astro workspaces.

Auth comes with the backend. Convex and Supabase bring an auth provider, so a Next.js app on either gets sign-in, sign-up and forgot-password pages, and sign-in links on its home page. Prisma and Drizzle are database layers only, and `--backend none` stores nothing: a Next.js app on any of these gets none of those pages, and `apps/web/src/app/AuthNav.tsx` is an empty slot for the links of the auth you add.

### Incompatible combinations

- **Astro** is not compatible with Ionic, Expo, Convex, or the UI library (all require React). The interactive CLI prevents these selections automatically.
- **Next.js requires the UI library** — the web template's home and auth pages import `@ui` components.
- **GitHub Pages needs Nx + Next.js, and nothing that runs on a server** — so `--backend none`, `--payments none` and `--observability none`. The CLI says which flag is missing.
- **More than one language needs Nx + Next.js** — the catalogs, locale routing, Tolgee sync and translation workflows are written only there.

### Languages

Every Nx + Next.js app is wired for next-intl, with ICU messages in `apps/web/messages/en.json`, the source catalog. `--locales` (or the languages prompt on Nx + Next.js) picks the languages it ships, the default locale first; `en` is required, and a single `en` is the default. A run that passes every other option as a flag is not asked, so a script written for an earlier version keeps working and gets `en`. With more than one, the scaffold adds:

- a catalog per language, each starting as a copy of `en.json`, and all of them in `apps/web/src/i18n/routing.ts`;
- `scripts/tolgee/`, push and pull scripts for a [Tolgee](https://tolgee.io) project, with their tests, and `nx run web:i18n-push`, `web:i18n-pull` and `web:i18n-sync`. The push refuses to delete keys from a truncated listing; the pull keeps a translation edited in the repo over Tolgee's English placeholder and never takes one Tolgee marks outdated. They read the server, project and key from `TOLGEE_URL`, `TOLGEE_PROJECT_ID` and `TOLGEE_API_KEY`, with no default server;
- `translations.yml`, the shared catalog check, and `i18n-push.yml`, which pushes `en.json` to Tolgee when it changes on `main`.

`--locales` covers the web app only. The mobile app's copy (with the preset, `apps/mobile/src/i18n/messages.en.ts`), the email templates (`packages/email`) and the locale Convex picks for an email stay English: the email package serves English for any locale it lacks, and Convex falls back to `en` for a user with no saved locale.

Until the first pull brings real translations, every added catalog holds English copies, so a default locale other than `en` serves English at `/`. List `en` first until translations land, or expect that.

Every Nx + Next.js scaffold gets `docs/translation-style.md`, a register map to fill in (which form of "you" each audience gets in each language), and a root `CLAUDE.md` line that points agents at it.

### Legal pages

Every Next.js app starts with a privacy policy at `/legal/privacy` and terms of service at `/legal/terms`, linked from the footer of its public pages. Both are a structure to fill in, not legal advice: each section says in square brackets what you have to state, and nothing in them claims anything about your product. Have a lawyer review the finished texts.

- `apps/web/src/lib/company.ts` holds the company's facts once: name, company number, address and register number. The texts take them from there as `{{company.name}}`, `{{company.id}}`, `{{company.address}}` and `{{company.registerNumber}}`. A blank one shows as a marker such as `[company name]`, and an unknown one fails a test.
- `apps/web/content/legal/en/` holds the texts, in Markdown. A translation goes in a folder named after its language. Until it is there, that language shows the English text.
- While a text has anything left in square brackets, its page tells search engines not to list it. `openMarkers()` in `apps/web/src/lib/legal.ts` returns what is left.

Payments, languages and the mobile app change nothing here: any app that visitors can open needs both pages, and a section that doesn't apply says when to delete it. An Astro app gets neither page.

### A static site

`--deployment github-pages` makes the web app a static export: `next build` writes plain files to `out/`, and no code of yours runs on a server. Next to the usual CI, the scaffold gets:

- `deploy.yml`, which builds the site under the path GitHub serves it from and publishes it after every merge to `main`. Switch Pages on once, in **Settings → Pages**: choose **GitHub Actions** as the source;
- a start page at `/` that sends the visitor to their language, with links for a browser without scripts. Every page has its language in its address, because nothing on a server could add it;
- `scripts/serve-static.mjs`, which serves the files the way Pages does. The browser tests in CI run against it, so they test what goes online.

What only a server can do is left out: the Content-Security-Policy with its nonces, the other response headers, and `verify:security-headers`.

### Naming the web app

`--app-name universe` puts the web app in `apps/universe`, its browser tests in `apps/universe-e2e`, and uses the name in every target, workflow and document. Use it when the repository will hold more than one site.

## Start small: one package

A small site, a tool or a prototype doesn't need a monorepo. Make the package with whatever fits, then add the baseline to it:

```bash
npm create vite@latest star-site -- --template react-ts
cd star-site
npm install
npx @monkilabs/backbone light
```

`backbone light` writes six files and changes no code:

| File | What it does |
|---|---|
| `.github/workflows/ci.yml` | One job: lint, typecheck, tests, build, and the browser tests where there is a Playwright config. It runs for a pull request marked ready, and for a commit pushed straight to `main` |
| `.github/workflows/secret-scan.yml`, `.infisical-scan.toml` | The secret scan and its settings |
| `.github/workflows/pin-check.yml` | Keeps every action pinned to a commit |
| `.github/dependabot.yml` | Updates once a month, grouped. Left out where Renovate is set up |
| `backbone.json` | `{ "layout": "single-package" }`, so that [`backbone check`](#check-an-existing-repo) doesn't ask for a monorepo |

It never overwrites a file, so it is as good for a repo that has grown without any of this. At the end it lists what is still missing, such as a `test` script or an `.env` line in `.gitignore`. It works in any repo with one `package.json` at the root and npm, and refuses a monorepo.

An app with accounts, stored data or payments wants the `fullstack` preset from the start.

## Add a unit

A **unit** is a folder whose code can be deleted and built again from what is left, by a person or by a later model. `backbone unit` writes one:

```bash
npx @monkilabs/backbone unit packages/features/src/password-reset --risk critical --prefix PWR
```

```
password-reset/
├── SPEC.md        # what it does, as requirements with IDs (PWR-1, PWR-2)
├── contract.ts    # its public types
├── acceptance/    # tests through its public interface, named after requirements
├── unit.json      # who built it and how it scores; only tools write it
└── src/           # the code, and its own unit tests — the part you can delete
```

`--risk` sets how much it asks for. A `critical` or `standard` unit gets requirements and acceptance tests. Its spec also asks how somebody gets to it from the start page, because a test that opens it by its address passes even when nobody can find it. A `low` one says what it is for, and gets the rest before anybody rebuilds it. Every spec asks what the unit stores and under which name, because code that is written again would otherwise pick another one and lose the data. Texts, translations and pictures go in `content/` and migrations in `migrations/`: both are kept with the spec. In a folder that already has code, the command adds the spec, contract, tests and record around it. It never overwrites a file, and it refuses an ID or a requirement prefix that another unit uses. A unit's ID comes from its path, without the folders that only group (`apps`, `packages`, `src`, `units`): `packages/features/src/password-reset` is `features.password-reset`. It works in any repository with a root `package.json`.

An Nx + Next.js scaffold is ready for units: `manifest.yaml` says which version of Sengu, the manifesto for rebuildable software, it follows, and lists the gates that a fresh scaffold doesn't have yet. `docs/` holds skeletons for what no single unit can say (design, glossary, quality targets, data and threats, runbook). After `opencastle init`, agents know how to work with a `SPEC.md`, and the generated CI fails a pull request whose spec and tests disagree.

It also keeps the record of who built what. A commit made by an AI agent gets the trailers `AI-Session` (a hash) and `AI-Tool` from `.githooks/prepare-commit-msg`; after a merge, CI fills in `unit.json` from them, and a pull request where one session wrote both a unit's code and its acceptance tests gets a warning. The hook knows Claude Code's session. For another tool, or for a subagent that writes the tests without having seen the code, name the session yourself: `AI_SESSION=<name> git commit …`.

## Share a spec between apps

Two apps that need the same behaviour don't have to share code. They can share the spec and its tests, and each proves that its own code passes. That also works when their databases, tables or languages differ, or when one of them changed its copy on purpose.

The package ships two shared specs:

| Spec | What it settles | Its tests |
|---|---|---|
| `rate-limit` | At most so many attempts by one key in a length of time | `rateLimitCases`, from `@monkilabs/backbone/specs/rate-limit` |
| `active-user` | A person whose account is blocked or deleted loses every function on the server at once, although their session token is still valid | `activeUserCases`, from `@monkilabs/backbone/specs/active-user` |

The text of a spec is `node_modules/@monkilabs/backbone/src/specs/<name>/SPEC.md`. The Convex backend that Backbone scaffolds follows `rate-limit`. It has no way to block an account yet, so it doesn't follow `active-user`.

Install Backbone as a dev dependency at an exact version, write a small adapter around your own code, and run the cases with the test runner you have. For `rate-limit`:

```ts
import { rateLimitCases, type RateLimiter } from '@monkilabs/backbone/specs/rate-limit';

/** Your limiter, with an empty store and a clock the tests can set. */
function newLimiter(): RateLimiter { /* … */ }

describe('the shared rate-limit spec', () => {
  it.each(rateLimitCases.map((test) => [test.title, test] as const))('%s', (_title, test) => test.run(newLimiter()));
});
```

The cases need Node and nothing else. They import no test runner, so they work in Jest, Vitest and `node:test`, and they load with `import` and with `require`. A failure says which call went wrong and what the spec expects.

## Check an existing repo

`backbone check` audits any existing repository against the baseline the `fullstack` preset meets:

```bash
npx @monkilabs/backbone check           # audit the current directory
npx @monkilabs/backbone check ../my-repo
```

It prints a pass/fail report in two tiers and exits `0` only when all **required** checks pass (so it can gate CI):

- **Required** — root `package.json` with `lint`/`test`/`build` scripts; a monorepo config (`nx.json` or `turbo.json`); `apps/` and `packages/` with content; workspace `tsconfig`; ESLint module-boundary enforcement (Nx workspaces); a CI workflow; a unit-test runner; an e2e project; a non-empty `README.md`; `.gitignore` covering `.env` files.
- **Recommended** — env var docs (`.env.d/` or `.env.local.example`), `docs/` scaffold, a `manifest.yaml`, an agent layer (`.opencastle/` or `.mcp.json`), a pre-push hook, dependency updates (`.github/dependabot.yml`) that come in groups and reach every package and composite action, a deploy workflow, a coverage ratchet (`coverage-baseline.json`), and no tool on an older major than the scaffold's: Node.js, TypeScript, Nx, Next.js, React, Convex and the others it pins. A newer major is fine. These flag golden-path conveniences worth adopting but never fail the run.

Each failed check names exactly what's missing, so the report doubles as a remediation list. The check only reads files: it needs no network and no installed packages, and the same commit always gives the same report.

A check for a part the repo doesn't have is not applicable, and never a failure. The parts, or profiles, are `web`, `mobile`, `convex` and `supabase`. They are read from the repo's packages and config files; `--profile web,convex` or `backbone.json` sets them by hand.

A repo that holds [one package](#start-small-one-package) on purpose says so in `backbone.json`: `{ "layout": "single-package" }`. Then the checks for a monorepo tool, `apps/` and `packages/` are not applicable, and all the others stay. A repo with `nx.json`, `turbo.json` or workspaces can't say that.

The report also lists the [shared specs](#share-a-spec-between-apps) and the test files that import each one. Whether they pass, the app's own tests say.

### Hold an app to the baseline in its CI

```bash
npx --no backbone check --app
```

With `--app` every check counts, the recommended ones too, so an app that has settled in notices when it drifts. Where the app differs on purpose, write down why in a committed `backbone.json`:

```json
{
  "profiles": ["web", "convex"],
  "exceptions": [
    { "check": "version-next", "reason": "The CMS plugin doesn't support Next.js 16 yet." }
  ]
}
```

The report names the check ids. An exception without a reason doesn't count. One for a check that passes now, doesn't apply or doesn't exist fails the run until it is deleted, so the list stays true. Without `--app` the exceptions are ignored.

Install Backbone as a dev dependency at an exact version for this. A new version can bring a new check, and that should arrive in a pull request of its own.

| Exit code | Meaning |
|---|---|
| `0` | Every required check passes. With `--app`: every check that applies passes or has a written exception, and `backbone.json` needs no correction |
| `1` | Anything else, a wrong option or an unreadable `backbone.json` included |

`--json` prints the report for a script, with or without `--app`: `passed`, `profiles`, `layout` where the repo declares one, `sharedSpecs`, and for each check its `id`, `level`, `status` (`pass`, `fail`, `excepted` or `not-applicable`) and `detail`.

### Let Claude fix the failures

```bash
npx @monkilabs/backbone check --fix-commands
```

For every failing check this writes a [Claude Code](https://claude.com/claude-code) slash command into the audited repo at `.claude/commands/backbone/fix-<check>.md`. Open Claude Code in that repo and run the matching command — e.g. `/fix-ci-workflow` or `/fix-e2e-tests` — and Claude applies the fix, then re-runs `backbone check` to verify the check passes before declaring success. Commands whose checks pass on a later `--fix-commands` run are cleaned up automatically.

## Requirements

- Node.js ≥ 22.5.0 to run the CLI
- Node.js ≥ 24.9 for an Nx scaffold: its Jest loads packages that ship only ES modules, which older versions of Node can't do for it

## Project name rules

Must start with a lowercase letter, contain only lowercase letters, digits, hyphens, or underscores, and be at most 214 characters. Reserved names (`node_modules`, `dist`, `build`, `test`, `src`, `lib`, `bin`, `tmp`, `temp`, `cache`, `coverage`, `check`, `unit`) are not allowed.

## Generated project structure

The exact layout depends on your choices. The `fullstack` preset produces:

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
├── convex/             # Convex backend (auth, roles and access, plans, Stripe webhooks, crons)
│   ├── _generated/     # Committed codegen output (regenerate via npx convex dev)
│   └── __tests__/      # Jest suites on an in-memory Convex (fakeConvex.ts), Nx only
├── docs/               # HLD/LLD skeletons, env-vars guide, translation style, architecture ADR
├── .github/
│   ├── workflows/      # ci.yml (nx affected, read-only) calling e2e.yml,
│   │                   # coverage-baseline.yml (ratchet after merge),
│   │                   # cache-maintenance.yml, pin-check.yml, pr-title.yml,
│   │                   # secret-scan.yml, deploy.yml (staging),
│   │                   # deploy-production.yml (on published release),
│   │                   # rollback-production-web.yml, tag.yml (semver + draft
│   │                   # release), mobile-build.yml
│   ├── actions/        # setup-ci, over monkilabs/.github's setup-nx (every
│   │                   # shared action and workflow is pinned to a commit)
│   └── dependabot.yml  # npm + actions and composites (+ docker with Dokku), monthly
│                       # on a day taken from the project name, majors ignored
├── .env.d/ + .env.local.example + .envrc + .mcp.json
├── .githooks/pre-commit  # secret scan of the staged changes (needs the Infisical CLI)
├── .githooks/pre-push  # nx affected lint, workflow shells, typecheck, test, build
├── .githooks/prepare-commit-msg  # names the AI session in an agent's commits, as a trailer
├── eslint.config.mjs   # typescript-eslint, react-hooks, storybook, module boundaries
├── coverage-baseline.json  # Coverage ratchet state (committed by coverage-baseline.yml)
├── scripts/            # nx-affected + nx-scope, verify-workflow-shells/-yaml, db-setup, e2e-backend
│                       # (+ tolgee/ with more than one language)
├── jest.preset.cjs
├── apps/web/Dockerfile # Multi-stage, non-root, NEXT_PUBLIC build args
├── .dockerignore      # Keeps node_modules, env files, .git and build output out of the image build
├── nx.json · tsconfig.base.json · package.json
```

> **Note:** `convex/_generated/` ships pre-generated and should be regenerated
> with `npx convex dev` once you have a deployment — `npx convex codegen`
> alone requires a configured deployment. In Nx scaffolds, `npx nx run convex:dev`
> and `npx nx run convex:codegen` run the same two commands.

Every user of the generated backend has a role, `user` or `admin`. Public
functions check their caller with `requireUser`, `requireRole` or `requireAdmin`
(`convex/access.ts`); `roles.setRole` changes a role and never demotes the last
admin, and `npx convex run roles:makeAdmin '{"email":"…"}'` makes the first one.
In Nx scaffolds, `authorizationGuard.test.ts` fails until each new public
function is in its `GATES` table.

The Next.js app sends a Content-Security-Policy with a fresh nonce on every
page: `apps/web/src/proxy.ts` makes the nonce and builds the policy with
`contentSecurityPolicy()` from `apps/web/src/security-headers.ts`, and Next.js
puts the nonce on its own scripts. Scripts run only with that nonce, or when a
script that has it loads them (`'strict-dynamic'`); there is no
`'unsafe-inline'` for scripts, and no `'unsafe-eval'` outside `next dev`. A
page rendered at build time would carry no nonce, so the root layout calls
`connection()` and every page renders per request. The other headers (HSTS,
`nosniff`, frame and referrer policy) come from `next.config.ts`. In Nx
scaffolds, `npm run verify:security-headers -- <url>` checks a deployment: the
headers, a different nonce on each request, and the nonce on every script.

## CI / CD in generated projects

The preset ships a full pipeline of thin callers of the shared actions and
reusable workflows in [monkilabs/.github](https://github.com/monkilabs/.github),
each pinned to a commit: `ci.yml` runs `nx affected` lint → typecheck →
coverage check (`coverage-ratchet`, floored at `main`'s baseline) → build,
checks each unit's `SPEC.md` against its acceptance tests (`spec-check`) and warns
when one AI session wrote both a unit's code and its tests (`unit-record`), then
calls `e2e.yml`, whose Playwright job runs the e2e projects the PR affects
(`e2e-gate`), all with a read-only token; after a merge, `coverage-baseline.yml`
raises the coverage baseline on `main` and fills in the changed units' `unit.json`;
`cache-maintenance.yml` deletes a closed
PR's caches, prunes superseded ones and keeps the Playwright browsers warm on
`main`; `pin-check.yml` holds every action to a commit SHA; `secret-scan.yml`
scans PRs, pushes to `main` and, weekly, the whole history for committed
secrets; `translations.yml` checks the catalogs once the web app has more than
one, and `i18n-push.yml` pushes `en.json` to Tolgee; pushes to `main` deploy **staging**; merged PRs get a semver tag and a
**draft** GitHub release; publishing the release deploys **production** (with
main-ancestry verification over full history, so redeploying an older tag rolls
back).

Every job has a timeout and a runner picked by its shape (`ubuntu-slim` for
short jobs, `ubuntu-24.04-arm` for Node, Nx, Jest and Playwright, x64 only for
the amd64 image and the Android build). PR runs cancel when a newer push
arrives; production deploys, tags and releases queue. A draft PR runs only the
secret scan until it is marked ready. Workflows start with a read-only token and raise it
per job, and a failed scheduled run posts to the optional `ALERT_WEBHOOK_URL`
secret.

The deploy seam is one we run in production. Its build, Convex
deploy, Dokku deploy and smoke check are the shared actions of
[monkilabs/.github](https://github.com/monkilabs/.github), which the generated
workflows call pinned to one commit:

1. **prepare** — checks the plane's variables are set, and for production that
   the tagged commit is on `main`.
2. **build** — a native image pushed to GHCR **by digest**, then signed with
   keyless cosign (OIDC — no key to store or rotate). Its layer cache lives in
   GHCR, out of the Actions cache budget.
3. **deploy-convex** — `convex deploy`, only once the image is signed, and only
   when the key, the backend it deploys to and the Convex URL the image was
   built with all name one deployment of this plane. A plane with no Convex
   credentials fails here rather than skipping the backend.
4. **deploy** — `deploy-dokku` verifies that signature and ships the **digest**,
   never a tag: a tag is mutable, so `deploy :production` could otherwise ship
   different bytes than the ones CI signed. SSH runs through a Cloudflare Tunnel
   with a pinned host key and keepalives, so port 22 stays shut to the internet;
   the node's concurrent-pull race is retried.
5. **smoke-check** — the site's `/api/public-health` must answer
   `{"status":"ok"}` (the scaffold writes that route), and Convex a public query.

Single-arch (amd64) by design — the app nodes are x86. The action comments spell
out how to add an arm64 leg if you ever need one.

For à-la-carte stacks, a Vercel, Netlify, Cloudflare or Dokku selection generates
the corresponding config, and a simple `deploy.yml` where a merge has something
to deploy. GitHub Pages gets a `deploy.yml` of its own (see *A static site*).

### Wiring a generated repo to the Dokku infra

The workflows ship ready to run; they need these set per environment
(`staging` and `production` GitHub Environments). Nothing here is baked into
the scaffold — a fresh repo is inert until they exist.

| | Name | Where it comes from |
|---|---|---|
| **Secrets** | `DOKKU_DEPLOY_SSH_KEY` | Deploy-only key accepted for the `dokku` user |
| | `GHCR_READ_TOKEN` | PAT with `read:packages`. **Not optional:** `GITHUB_TOKEN` is refused for a private package's `.sig` tag at any scope, so signature verification fails without it |
| | `DOKKU_ACCESS_CLIENT_SECRET` | Cloudflare Access service token |
| | `CONVEX_SELF_HOSTED_ADMIN_KEY` | Self-hosted Convex admin key (`<instance>\|<secret>`), with `CONVEX_SELF_HOSTED_URL`. Or, for Convex Cloud, `CONVEX_DEPLOY_KEY` instead: that deployment's deploy key (`prod:<deployment>\|…`). Exactly one of the two, set on the environment: a repo-level key reaches both planes, and the check refuses it on the wrong one |
| **Variables** | `DOKKU_APP`, `DOKKU_HOST` | The app name and node from your infrastructure |
| | `DOKKU_SSH_KNOWN_HOSTS` | Pinned host key line(s). The deploy **refuses to run** if empty — an unauthenticated channel to production is MITM-able |
| | `DOKKU_ACCESS_CLIENT_ID` | Cloudflare Access service token ID |
| | `NEXT_PUBLIC_CONVEX_URL`, `NEXT_PUBLIC_SITE_URL`, `CONVEX_SELF_HOSTED_URL` | Per-environment URLs. Self-hosted, `NEXT_PUBLIC_CONVEX_URL` and `CONVEX_SELF_HOSTED_URL` must be the same backend, named `db.<zone>` on production and `db-staging.<zone>` on staging unless `CONVEX_INSTANCE_NAME` is set. On Convex Cloud, `NEXT_PUBLIC_CONVEX_URL` is the deployment's `https://<deployment>.convex.cloud`. The smoke check needs the site to answer `/api/public-health` publicly, without a redirect |
| | `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Supabase backend only: the plane's project URL and anon key (Dashboard → Settings → API). Both are inlined into the image at build time, and the deploy refuses a plane missing one. The anon key ships to every browser, so it is a variable, not a secret; RLS guards the data |
| | `CONVEX_INSTANCE_NAME` | Optional: the instance (self-hosted) or deployment (Convex Cloud behind a custom domain) the key must belong to, when the URL does not name it. It replaces the name derived from the URL, so outside the `db.` / `db-staging.` naming nothing tells staging from production any more: set it per environment, never at repo level |
| | `VITE_CONVEX_URL` | Optional, repo level: the backend `mobile-v*` builds use |

A Convex-backed deploy fails without Convex credentials: each plane needs
exactly one of `CONVEX_DEPLOY_KEY` or the self-hosted URL + admin key pair, or
`deploy-convex` stops the release before Dokku flips.

`coverage-baseline.yml` pushes the new baseline to `main` with `GITHUB_TOKEN`: if
`main` is protected, let GitHub Actions bypass the rule, or the run fails.
Its job runs only when the run's ref is `main`, but that guard protects only
the copy of the workflow on `main`. A run uses the workflow file from the
ref it runs on: a manual run started from another branch runs that branch's
copy, and a push runs workflows that are not merged into the default branch
([events that trigger workflows][gh-events]; `GITHUB_WORKFLOW_REF` names the
ref the file came from, [variables][gh-vars]). The bypass belongs to GitHub
Actions, not to this workflow, so it covers every run in the repository. A
branch that drops the guard, or adds an `on: push` workflow with
`contents: write`, can push to `main` past the rule. So grant the bypass only
if everyone who can push a branch may also change `main` without review.
[`.opencastle/KNOWN-ISSUES.md`](.opencastle/KNOWN-ISSUES.md) records a way to
narrow it.

[gh-events]: https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows
[gh-vars]: https://docs.github.com/en/actions/reference/workflows-and-actions/variables

The factory's `cosign verify` runs `--certificate-identity-regexp` against the
repo that built the image; the generated workflows pass
`^https://github.com/<owner>/<repo>/` to match. If the factory pins something
else for your product, change it in both places or the deploy is refused.

## Setup

This is for working on backbone itself. The working rules for people and agents, including what a change must pass, are in `CLAUDE.md`, *Agent contract*.

From a clone, on Node 22, the version CI runs:

```bash
npm ci
```

A change is done when this passes. It is the check CI runs on a pull request (`.github/workflows/ci.yml`), and it needs no environment variables:

```bash
npm run verify:workflow-shells && npx tsc --noEmit && npm test
```

To try the CLI from the checkout, build it, then run it from a scratch directory, because it writes `./my-app` there:

```bash
npm run build
node <path-to-backbone>/bin/cli.mjs my-app --preset fullstack
```

`npm run dev` and `npm run test:watch` rebuild and rerun the tests as you edit. Every merge to `main` publishes a new version to npm, with the bump taken from the commit types (`.github/workflows/publish.yml`).

[`packages/`](packages/README.md) holds other npm packages: scripts and checks several apps share. Each has its own dependencies, checks and version, and nothing in backbone uses them.

CI also runs a **scaffold smoke test** (`.github/workflows/scaffold-smoke.yml`, [docs/scaffold-smoke.md](docs/scaffold-smoke.md)). It scaffolds real projects from the packed CLI and installs, lints, type-checks, tests and builds them, so a template change that breaks generated repos fails the pull request.
