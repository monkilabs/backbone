# {{projectName}} — High-Level Design

> Skeleton — fill the sections in as the product takes shape and keep it
> current; this is the first document a new contributor reads.

## 1. Product overview

Who it is for, what it does for them, and what it will not do.

What it looks and sounds like, and what somebody should think of it within ten
seconds. Link a picture of the first finished screen once a person has approved
it, its look and its content: every later screen is held to it. When the pattern
changes, show them again.

## 2. System overview

The moving parts and how they talk:

- **Web** — Next.js app (`apps/web`)
<!-- >>> pages -->
  exported to plain files, so no code runs on a server
<!-- <<< pages -->
<!-- >>> mobile -->
- **Mobile** — Ionic/Capacitor app (`apps/mobile`)
<!-- <<< mobile -->
<!-- >>> expo -->
- **Mobile** — Expo app (`apps/mobile`)
<!-- <<< expo -->
<!-- >>> convex -->
- **Backend** — Convex (functions, database, auth, scheduling) in `convex/`
<!-- <<< convex -->
<!-- >>> supabase -->
- **Backend** — Supabase (Postgres, auth) in `supabase/`
<!-- <<< supabase -->
<!-- >>> prisma -->
- **Database** — Postgres through Prisma, in `backend/prisma/`
<!-- <<< prisma -->
<!-- >>> drizzle -->
- **Database** — Postgres through Drizzle, in `backend/drizzle/`
<!-- <<< drizzle -->
<!-- >>> no-backend -->
- **Backend** — none: the site stores nothing about its visitors
<!-- <<< no-backend -->
<!-- >>> adrs -->
- **Shared libraries** — see [architecture/adr-0001](architecture/adr-0001-shared-nx-libraries.md)
<!-- <<< adrs -->

Add a diagram (Mermaid works in GitHub) once there's more than one flow.

## 3. Key user flows

For each core flow: trigger → screens → side effects
(emails, webhooks, scheduled jobs).

<!-- >>> auth -->
1. Sign-up & email verification
2. …
<!-- <<< auth -->
<!-- >>> no-auth -->
1. …
<!-- <<< no-auth -->

## 4. External integrations

| Service | Used for | Failure posture |
|---|---|---|
<!-- >>> email -->
| Resend | Transactional email | … |
<!-- <<< email -->
<!-- >>> payments -->
| Stripe | Billing | … |
<!-- <<< payments -->
| … | … | … |

## 5. Environments & deployment

<!-- >>> dokku-seam -->
Staging deploys from `main`; production deploys when a GitHub release is
published (see `.github/workflows/`). The image is pushed to GHCR by digest,
signed with keyless cosign, and deployed to Dokku by that digest — the deploy
seam refuses an unsigned or tag-pinned image. Self-hosted service definitions
(databases, backends) are owned by your infrastructure code, not this repo.
<!-- <<< dokku-seam -->
<!-- >>> dokku-push -->
A merge to `main` pushes the code to Dokku, which builds and runs it. Self-hosted
service definitions are owned by your infrastructure code, not this repo.
<!-- <<< dokku-push -->
<!-- >>> hosted -->
A merge to `main` deploys the web app to its host (`deploy.yml`).
<!-- <<< hosted -->
<!-- >>> pages -->
There is one environment. A merge to `main` builds the site and puts it on
GitHub Pages (`deploy.yml`).
<!-- <<< pages -->
<!-- >>> no-deploy -->
Say here which environments there are and how a change reaches each one.
<!-- <<< no-deploy -->

## 6. Open questions / risks
