# Database Configuration

<!-- Populated by `opencastle init` based on detected database.
     Renamed to match your provider: supabase-config.md, prisma-config.md, drizzle-config.md, etc. -->

Project-specific database details referenced by the corresponding database skill (e.g., `supabase-database`).

## Integration

**Provider:** convex

This repo has no database of its own. Convex, Supabase, Prisma and Drizzle are `--backend` choices the CLI writes into generated projects; Convex is the monkilabs-preset default and carries the full schema (auth, settings, billing). Edit the template, not a deployment:

- **Convex** — `templates/backend/convex/` is copied to `<project>/convex/` by `src/cli/generators/convex.ts`, which also writes `apps/web/src/lib/backend.ts`, `lib/auth-actions.ts`, `app/ConvexClientProvider.tsx`, `app/layout.tsx`, `app/AuthNav.tsx`, and adds `convex`, `@convex-dev/auth`, `@auth/core` (versions from `TEMPLATE_VERSIONS` in `src/cli/versions.ts`). `templates/backend/convex/project.json` makes it an Nx lint-only project (`scope:shared`, `type:backend`); it ships via `npx convex deploy`, not Nx.
- **Supabase** — `templates/backend/supabase/supabase/` (`config.toml`: API 54321, DB 54322 on Postgres 15, Studio 54323, auth `site_url` http://localhost:3000; `migrations/` is empty). `src/cli/generators/supabase.ts` adds `@supabase/supabase-js@latest` and writes an auth-actions client that reads `NEXT_PUBLIC_SUPABASE_URL` / `NEXT_PUBLIC_SUPABASE_ANON_KEY` (Astro: `PUBLIC_` prefix).
- **Prisma / Drizzle** — string templates inside `src/cli/generators/prisma.ts` and `drizzle.ts` (no files under `templates/`), written to `backend/prisma/` and `backend/drizzle/`: one PostgreSQL `User` model / `users` table (id, email unique, name, createdAt, updatedAt) over `DATABASE_URL`.

## Database Schema

### Core Tables

<!-- List tables with their purpose and RLS status. -->

Convex template, `templates/backend/convex/schema.ts`. Convex has no RLS; access is checked inside each function.

| Table | Purpose | Access |
|-------|---------|-----|
| `authTables` (spread) | Users, accounts, sessions, verification codes from `@convex-dev/auth` | Managed by Convex Auth |
| `emailLocales` | Locale stored per email during auth flows, read and deleted when the OTP email is sent; index `by_email` | `storeLocale` is a public mutation (called before sign-in); reads/deletes are internal |
| `userSettings` | Per-user locale, `welcomeEmailSent`, password-change code + expiry; index `by_user` | Own row via `getAuthUserId`; code fields only through internal functions |
| `plans` | Stripe billing state: `plan` free/pro, `interval`, `status`, trial/period/cancel timestamps, Stripe customer + subscription IDs; index `by_user` | Own row via `getAuthUserId`; writes from the Stripe webhook through internal mutations |

### Role System

<!-- Describe roles and their permissions. -->

| Role | Permissions |
|------|------------|
| Signed-in user | Public functions call `getAuthUserId`: queries return `null` when signed out, mutations/actions throw `ConvexError('Not authenticated')`; each reads or changes only its own `userSettings` / `plans` row |
| Internal | `internalQuery` / `internalMutation` / `internalAction` (plan upgrades, webhook lookups, email sends) run only from other Convex functions |
| Stripe webhook | `POST /stripe-webhook` (`http.ts`) accepts only events whose `stripe-signature` verifies against `STRIPE_WEBHOOK_SECRET` |

There are no admin or other roles; the `free`/`pro` plan is a billing tier, not a permission role.

### Migration History

<!-- List migrations in chronological order. -->

No migration files. Convex's schema is declarative (`schema.ts`); the Supabase template ships an empty `supabase/migrations/`; Drizzle's generated config points `out` at `./migrations`.

### Auth Flow

<!-- Describe the authentication flow step by step. -->

Convex Auth with the `Password` provider (`templates/backend/convex/auth.ts`); `http.ts` adds its HTTP routes.

1. Before sign-in, sign-up, verification and reset requests the client runs `emailLocale.storeLocale` so the code email goes out in the user's locale.
2. Sign-up / sign-in / reset call `signIn('password', { flow })` with `signUp`, `signIn`, `email-verification`, `reset`, `reset-verification`.
3. `ResendOTP` (verification) and `ResendOTPPasswordReset` (reset) send an 8-digit code, valid 900 s, through `packages/email` with `AUTH_RESEND_KEY` / `AUTH_EMAIL_FROM`.
4. Signed-in password change: `passwordChange.requestPasswordChange` stores a code in `userSettings` and emails it; `confirmPasswordChange` checks code and expiry, rehashes the password and clears the code.
5. On the fullstack preset the auth pages use `useAuth` from `templates/packages/features/src/auth/useAuth.ts`; otherwise the generated `apps/web/src/lib/auth-actions.ts` (the `CONVEX_AUTH_ACTIONS` string in `convex.ts`).

## Key Files

<!-- List key database, auth, and migration files. -->

- `templates/backend/convex/schema.ts` — tables and indexes
- `templates/backend/convex/auth.ts`, `ResendOTP.ts`, `ResendOTPPasswordReset.ts`, `passwordChange.ts` — auth
- `templates/backend/convex/plans.ts`, `stripe.ts`, `http.ts` — billing and the Stripe webhook
- `templates/backend/convex/userSettings.ts`, `emailLocale.ts`, `email.ts` — settings and transactional email
- `templates/backend/convex/_generated/` — committed codegen; regenerate in a generated project with `npx convex dev`
- `src/cli/generators/convex.ts`, `supabase.ts`, `prisma.ts`, `drizzle.ts` — backend generators
- `src/__tests__/generators/convex.test.ts`, `supabase.test.ts` — generator tests (memfs fixtures, not the real templates)
