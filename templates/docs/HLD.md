# {{projectName}} — High-Level Design

> Skeleton — fill the sections in as the product takes shape and keep it
> current; this is the first document a new contributor reads.

## 1. Product overview

What the product does, for whom, and the one-paragraph elevator pitch.

## 2. System overview

The moving parts and how they talk:

- **Web** — Next.js app (`apps/web`)
- **Mobile** — Ionic/Capacitor app (`apps/mobile`)
- **Backend** — Convex (functions, database, auth, scheduling) in `convex/`
- **Shared libraries** — see [architecture/adr-0001](architecture/adr-0001-shared-nx-libraries.md)

Add a diagram (Mermaid works in GitHub) once there's more than one flow.

## 3. Key user flows

For each core flow: trigger → screens → backend functions → side effects
(emails, webhooks, scheduled jobs).

1. Sign-up & email verification
2. …

## 4. External integrations

| Service | Used for | Failure posture |
|---|---|---|
| Resend | Transactional email | … |
| Stripe | Billing | … |

## 5. Environments & deployment

Staging deploys from `main`; production deploys when a GitHub release is
published (see `.github/workflows/`). The image is pushed to GHCR by digest,
signed with keyless cosign, and deployed to Dokku by that digest — the deploy
seam refuses an unsigned or tag-pinned image. Self-hosted service definitions
(Convex, databases) are owned by your infrastructure code, not this repo.

## 6. Open questions / risks
