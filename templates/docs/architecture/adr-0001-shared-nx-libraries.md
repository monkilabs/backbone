# ADR-0001: Shared Nx libraries with enforced module boundaries

**Status:** Accepted (scaffolded by the backbone `monkilabs` preset — derived
from the architecture proven in tinybear, MON-374).

## Context

The workspace ships a web app (Next.js) and a mobile app (Ionic/Capacitor)
that should share as much product code as possible. Naive sharing fails in two
known ways:

1. **Platform leakage** — shared components import `next/link` or `next-intl`
   and silently stop being usable from the mobile app (or vice versa with
   `@ionic/*`).
2. **Layer erosion** — screens reach directly into the backend, data access
   spreads through components, and refactors become app-wide.

## Decision

### Layered packages

```
apps → features (screens) → domain (data) / ui (presentation)
     → platform · i18n · util · llm · email → api → convex
```

| Package | Tags | Role |
|---|---|---|
| `apps/web`, `apps/mobile` | `scope:web` / `scope:mobile`, `type:app` | Thin shells: render feature screens inside their adapter providers |
| `@<scope>/features` | `scope:shared`, `type:feature` | Smart screens + hooks composing the layers below |
| `@<scope>/domain` | `scope:shared`, `type:data-access` | Convex data-access hooks — the only place `useQuery(api…)` lives |
| `@ui` | `scope:shared`, `type:ui` | Pure presentational components; no data, no platform imports |
| `@<scope>/platform` | `scope:shared`, `type:util` | Host-injected `Link`/`Image`/`usePathname`/`useRouter` |
| `@<scope>/i18n` | `scope:shared`, `type:util` | Host-injected `useTranslations`/`useLocale` |
| `@<scope>/util`, `@llm`, `@email` | `scope:shared`, `type:util` | Platform-free logic and integrations |
| `@<scope>/api` | `scope:shared`, `type:util` | Source-only re-export of `convex/_generated` |
| `convex/` | `scope:shared`, `type:backend` | Backend functions + schema |

### The adapter seam

Shared code never imports `next/*`, `next-intl`, `@ionic/*`, or
`@capacitor/*`. Navigation, images, and translations go through the
`platform` and `i18n` contracts; each app injects its implementation once
(`apps/web/src/app/providers.tsx`, `apps/mobile/src/providers.tsx`). Adding a
host capability means extending the adapter interface — TypeScript then
forces every app to provide it.

### Enforcement

`@nx/enforce-module-boundaries` (eslint.config.mjs) turns the table above
into lint errors using the `scope:*`/`type:*` tags on each `project.json`:

- `scope:shared` may only depend on `scope:shared`, and bans the platform
  imports outright (`next`, `next-intl`, `@capacitor/*`, `@ionic/*`).
- The `type:*` constraints encode the layering (ui can't import features,
  data-access can't import ui, …).
- Known exceptions are explicit `allow` entries: the generated
  `convex/_generated` re-export, and the convex→email relative deep import
  (the Convex deploy bundler doesn't resolve tsconfig aliases).

### Source-only libraries

`api`, `domain`, `features`, `platform`, and `i18n` have no build targets —
they're consumed via tsconfig path aliases and compiled by the app builds.
`api`/`domain` pull in the full Convex type graph, so a standalone `tsc`
build of them is neither possible nor needed. Nx still infers dependency
edges from the imports, so `nx affected` re-verifies every consumer when a
shared lib changes.

## Consequences

- New product UI starts as a screen in `features` with a test, then gets a
  one-line page/route in each app — web and mobile stay in lockstep.
- Boundary violations fail lint locally (pre-push hook) and in CI for every
  affected project.
- Jest needs path mappings per package (`moduleNameMapper`) and a mock for
  `@<scope>/api` (the real one drags the ESM Convex runtime into Jest's CJS
  world — see `packages/api/src/__mocks__/api.ts`).
- The convex→email import must stay relative until the Convex bundler learns
  tsconfig paths; the lint `allow` entry documents this.
