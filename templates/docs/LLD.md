# {{projectName}} — Low-Level Design

> Skeleton — hold only what no single unit can tell you: the data model, rules
> that always hold, and flows across units. What one unit does belongs in its
> `SPEC.md`; how its code works today belongs in the code.

## 1. Data model

Tables, their relationships, and the invariants the code assumes. Start from
`convex/schema.ts` and document what the types can't express (e.g. "a user
has at most one active plan row").

## 2. Flows across units

One subsection per flow that no unit owns alone: which units it passes through,
in what order, and what happens when a step fails. A flow with requirements of
its own gets a spec in `docs/flows/`.

## 3. Frontend architecture

- Feature screens: `packages/features`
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
