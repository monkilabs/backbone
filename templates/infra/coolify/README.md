# Coolify infra snapshots

The YAML files in this directory mirror the docker-compose definitions of the
self-hosted Convex services running in Coolify. **Coolify owns the live
config** — these files exist so changes are reviewable in PRs and survive in
git history.

## The sync rule

Any time you change a service's compose definition in the Coolify UI, copy the
result back into the matching file here in the same PR (and vice versa: treat
an edit here as a TODO to apply it in Coolify). Drift between the two defeats
the purpose.

## Files

| File | Coolify service |
|---|---|
| `convex-staging.compose.yml` | Self-hosted Convex backend + dashboard (staging) |
| `convex-production.compose.yml` | Self-hosted Convex backend + dashboard (production) |

## First-time setup

1. Replace the `example.com` hostnames in both files with your domains
   (`db-staging.…`, `dbdash-staging.…`, `db.…`, `dbdash.…`).
2. Pin the `convex-backend` / `convex-dashboard` images to a tested release —
   `latest` is a placeholder, not a deployment strategy.
3. In Coolify, create a Docker Compose service per environment from these
   files and set the env vars marked `required` (notably a distinct
   `INSTANCE_SECRET` per environment — generate with
   `openssl rand -hex 32`).
4. Generate admin keys on the host (`docker exec <backend> ./generate_admin_key.sh`)
   and store them as the `CONVEX_SELF_HOSTED_ADMIN_KEY` GitHub environment
   secrets used by the deploy workflows.
5. Point the GitHub environment variables (`CONVEX_SELF_HOSTED_URL`,
   `NEXT_PUBLIC_CONVEX_URL`) at the new hostnames.

See https://github.com/get-convex/convex-backend/tree/main/self-hosted for the
upstream self-hosting guide.
