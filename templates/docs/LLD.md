# {{projectName}} — Low-Level Design

> Skeleton — document the details that aren't obvious from reading one file:
> schema relationships, cross-module flows, invariants.

## 1. Data model

Tables, their relationships, and the invariants the code assumes. Start from
`convex/schema.ts` and document what the types can't express (e.g. "a user
has at most one active plan row").

## 2. Backend modules

One subsection per convex/ module group: what it owns, public vs internal
functions, scheduling/cron behaviour.

### auth / userSettings / plans

…

## 3. Frontend architecture

- Feature screens: `packages/features` — one subsection per screen group
- Data access: `packages/domain` hooks and their cache/loading semantics
- Adapter seam: what each app injects (`providers.tsx`)

## 4. Cross-cutting concerns

- Error handling and user-facing error states
- Rate limiting / abuse protection
- Observability: what's logged where

## 5. Testing strategy

What each layer's tests cover, the coverage ratchet
(`coverage-baseline.json`), and the e2e suites (`apps/web-e2e`,
`apps/mobile-e2e`).
