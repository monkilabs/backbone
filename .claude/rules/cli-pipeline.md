---
paths:
  - "src/cli/**"
  - "src/__tests__/**"
  - "templates/**/package.json"
---

# The CLI's pipeline

Generator order in `create.ts` is a contract — later generators read what earlier ones wrote: monorepo (creates root `package.json`) → framework, mobile, packages → backend (mutates root `package.json`) → shared libs (fullstack preset only) → CMS → e2e → Vitest (Turborepo/Astro) → deployment → Stripe → Sentry → env setup → GitHub Actions (always) → docs → README (always) → the web app's own name (`--app-name`: every generator writes `apps/web`, and `app-name.ts` renames it) → Turborepo cleanup. The CLI makes no network calls; it only reads `templates/` and writes files. The one exception is `--setup-db`, on request and after the scaffold is written: `src/cli/setupDb.ts` runs `npm install` and the new project's `npm run db:setup` (`templates/backend/convex-scripts/db-setup.mjs`).

Versions used in more than one place live in `src/cli/versions.ts` (`TEMPLATE_VERSIONS`); `versions.test.ts` keeps `templates/nx/package.json` in agreement, and `backbone check` compares an existing repo with them.
