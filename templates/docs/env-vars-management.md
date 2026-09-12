# Environment variables — where everything lives

The canonical list of variables the app reads is
[.env.local.example](../.env.local.example). This guide explains which
*plane* each variable belongs to and how to add a new one.

## The planes

| Plane | Mechanism | Examples |
|---|---|---|
| Web build-time | `NEXT_PUBLIC_*` inlined into the client bundle at `next build` | `NEXT_PUBLIC_CONVEX_URL`, `NEXT_PUBLIC_SITE_URL` |
| Mobile build-time | `VITE_*` inlined by Vite | `VITE_CONVEX_URL` |
| Web server runtime | Read from `process.env` at request time | LLM keys when called from API routes |
| Convex backend | `npx convex env set KEY value` — never in `.env.local` | `AUTH_RESEND_KEY`, `STRIPE_SECRET_KEY` |
| CI / deploy | GitHub Actions secrets/vars + deploy-platform env | `DOKKU_DEPLOY_SSH_KEY`, `GHCR_READ_TOKEN`, `CONVEX_SELF_HOSTED_ADMIN_KEY` |

Build-time values are **baked in** — changing them requires a rebuild, and
the same value must also be present at runtime for server-side reads. The
deploy workflows pass them as Docker build args; keep the runtime copies in
your deploy platform in sync.

## Local development

`.env.d/` holds scoped credential files aggregated into `.env.local` by
`npm run env:sync` (see [.env.d/README.md](../.env.d/README.md)). `.envrc`
loads `.env.local` via direnv. Never commit either.

## Adding a new variable

1. Decide the plane (table above). Browser-visible? It must be prefixed
   `NEXT_PUBLIC_` / `VITE_` — and assume it is public knowledge.
2. Add it to `.env.local.example` with a comment (committed, no real values).
3. Add it to the matching `.env.d/` scoped file locally and run
   `npm run env:sync`.
4. For CI/deploy: add the GitHub Actions secret/var and thread it through the
   workflow → `deploy-app` action → Dockerfile `ARG`/`ENV` if build-time.
5. For Convex: `npx convex env set` on each deployment (dev, staging, prod).
