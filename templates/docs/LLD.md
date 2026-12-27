# {{projectName}} — Low-Level Design

> Skeleton — hold only what no single unit can tell you: the data model, and
> rules that must hold across units. What one unit does belongs in its
> `SPEC.md`; how its code works today belongs in the code.

## 1. Data model

<!-- >>> backend -->
Tables, their relationships, and the invariants the code assumes. Start from
<!-- >>> convex -->
`convex/schema.ts`
<!-- <<< convex -->
<!-- >>> supabase -->
`supabase/migrations/`
<!-- <<< supabase -->
<!-- >>> prisma -->
`backend/prisma/schema.prisma`
<!-- <<< prisma -->
<!-- >>> drizzle -->
`backend/drizzle/schema.ts`
<!-- <<< drizzle -->
and document what the types can't express (e.g. "a user has at most one active
plan row").
<!-- <<< backend -->
<!-- >>> no-backend -->
There is no database. Say what the site reads instead (files, content, what it
keeps in the visitor's browser), who writes it, and what every reader may assume.
<!-- <<< no-backend -->

## 2. Flows across units

A flow that no unit owns alone gets a spec in `docs/flows/`: which units it
passes through, in what order and what happens when a step fails, as requirements
with IDs. Its tests are browser tests. List the flows here.

## 3. Frontend architecture

<!-- >>> adrs -->
- Feature screens: `packages/features`
- Data access: `packages/domain` hooks and their cache/loading semantics
- Adapter seam: what each app injects (`providers.tsx`)
<!-- <<< adrs -->
<!-- >>> no-adrs -->
Which packages a page is made of, and what an app may hold itself.
<!-- <<< no-adrs -->

## 4. Cross-cutting concerns

- Error handling and user-facing error states
- Rate limiting / abuse protection
- Observability: what's logged where

## 5. Testing strategy

What each layer's tests cover, the coverage ratchet
<!-- >>> rich-ci -->
(`coverage-baseline.json`), and the browser tests in `apps/web-e2e`.
<!-- >>> mobile -->
Those of the mobile app are in `apps/mobile-e2e`.
<!-- <<< mobile -->
<!-- <<< rich-ci -->
<!-- >>> simple-ci -->
and the browser tests.
<!-- <<< simple-ci -->
