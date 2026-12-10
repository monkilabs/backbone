# Environment variables — where everything lives

The canonical list of variables the app reads is
[.env.local.example](../.env.local.example). This guide says which *plane*
each variable belongs to, where each environment's value is set, and how to
add a new one.

## The planes

| Plane | Where the value is set | Examples |
|---|---|---|
| Web build-time | The build's environment: `NEXT_PUBLIC_*` is inlined into the app at `next build` | `NEXT_PUBLIC_SITE_URL`, the backend's public URL |
<!-- >>> mobile -->
| Mobile build-time | The build's environment: `VITE_*` is inlined by Vite | `VITE_CONVEX_URL` |
<!-- <<< mobile -->
| Web server runtime | The running app's environment, read from `process.env` at request time | LLM provider keys |
<!-- >>> convex -->
| Convex backend | Each Convex deployment's own variables, never `.env.local` | `AUTH_RESEND_KEY`, `AUTH_EMAIL_FROM`, `SITE_URL` |
<!-- <<< convex -->
| CI / deploy | GitHub Actions secrets and variables | Deploy credentials, each plane's URLs |

## Build-time values are baked in

Next.js replaces every `process.env.NEXT_PUBLIC_*` in the code with the value
it had at `next build`, in the browser bundle and in server code alike (the
security headers `next.config.ts` builds included). Changing one takes a new
build. A copy set on the running app is never read, so there is no runtime
copy to keep in sync.

<!-- >>> dokku -->
The deploy workflows build one image per plane. `deploy.yml` (staging, on a
push to `main`) and `deploy-production.yml` (production, when a release is
published) read the values from the matching GitHub Environment, `staging` or
`production`, and `.github/actions/build-web-image` passes them to
`apps/web/Dockerfile` as build args. Each workflow's `prepare` job refuses to
build while one it needs is unset. Set them as variables on each environment,
never at repository level, where both planes would share one value.
<!-- <<< dokku -->
<!-- >>> other-host -->
Whatever builds the app for an environment needs them in its build
environment: set them in your host's settings, once for each environment.
<!-- <<< other-host -->
<!-- >>> mobile -->

The mobile app works the same way with `VITE_*`. `mobile-build.yml` builds
with the `VITE_CONVEX_URL` repository variable, or a loopback URL when it is
unset.
<!-- <<< mobile -->

## Server runtime values

Server code reads these from the running app's environment at request time,
so changing one takes a restart, not a build.

<!-- >>> dokku -->
The deploy ships the signed image to Dokku by digest and sets no variables
(`.github/actions/deploy-dokku`). Set them on the Dokku app, once for each
plane, with `dokku config:set <app> KEY=value`, which restarts the app.
<!-- <<< dokku -->
<!-- >>> other-host -->
Set them in your host's settings, once for each environment.
<!-- <<< other-host -->
<!-- >>> convex -->

## Convex backend values

Convex functions read their variables from the deployment they run on.
`.env.local.example` lists the names they read, as comments.

- **Locally**, `npm run db:setup` sets the local backend's sign-in keys,
  `SITE_URL` and log-only email. `npx convex env set KEY value` adds or
  changes one. Without other options it acts on the deployment `.env.local`
  names, which after `db:setup` is the local one.
- **On deployed backends** (staging, production), set them yourself, once
  per deployment. The deploy runs `npx convex deploy`, which pushes the
  functions and sets no variable. Use the deployment's dashboard, or point the
  CLI at it with an env file kept outside the repository:

  ```bash
  # convex-staging.env holds the deployment's credentials, the ones CI deploys
  # with: CONVEX_DEPLOY_KEY (Convex Cloud), or CONVEX_SELF_HOSTED_URL and
  # CONVEX_SELF_HOSTED_ADMIN_KEY (self-hosted). Readable by you only.
  npx convex env set --env-file ~/convex-staging.env AUTH_EMAIL_FROM noreply@yourdomain.com
  # Without a value it asks for one, which keeps a secret out of your shell history.
  npx convex env set --env-file ~/convex-staging.env AUTH_RESEND_KEY
  ```

  A function that reads a variable its deployment lacks fails there, after
  the deploy itself has succeeded.
<!-- <<< convex -->

## Local development

`.env.d/` holds scoped credential files aggregated into `.env.local` by
`npm run env:sync` (see [.env.d/README.md](../.env.d/README.md)). `.envrc`
loads `.env.local` via direnv. Never commit either.

## Adding a new variable

1. Decide the plane (table above). Browser-visible? It must be prefixed
   `NEXT_PUBLIC_` / `VITE_`, and assume it is public knowledge.
2. Add it to `.env.local.example` with a comment (committed, no real values).
3. Add it to the matching `.env.d/` scoped file locally and run
   `npm run env:sync`.
4. Build-time:
<!-- >>> dokku -->
   add it as a variable on the `staging` and `production` GitHub
   Environments. Then thread it through: an input on
   `.github/actions/build-web-image` passed in its `build-args`, an `ARG` and
   `ENV` in the builder stage of `apps/web/Dockerfile`, and that input in the
   build job of both `deploy.yml` and `deploy-production.yml`. If a build
   without it is broken, add it to the `prepare` job's `required` list in both.
<!-- <<< dokku -->
<!-- >>> other-host -->
   set it in your host's build settings for each environment.
<!-- <<< other-host -->
5. Server runtime: set it on the running app for each plane (see above).
   Nothing in CI changes.
<!-- >>> convex -->
6. Convex: `npx convex env set` locally, and on each deployed backend as
   above, before the code that reads it is deployed there.
<!-- <<< convex -->
