# Environment variables — where everything lives

The canonical list of variables the app reads is
[.env.local.example](../.env.local.example). This guide says which *plane*
each variable belongs to, where each environment's value is set, and how to
add a new one.

## The planes

| Plane | Where the value is set | Examples |
|---|---|---|
| Web build-time | The build's environment: `NEXT_PUBLIC_*` is inlined into the app at `next build` | `NEXT_PUBLIC_SITE_URL` |
<!-- >>> mobile -->
| Mobile build-time | The build's environment: `VITE_*` is inlined by Vite | `VITE_SITE_URL` |
<!-- <<< mobile -->
<!-- >>> server -->
| Web server runtime | The running app's environment, read from `process.env` at request time | Server-only API keys |
<!-- <<< server -->
<!-- >>> convex -->
| Convex backend | Each Convex deployment's own variables, never `.env.local` | `AUTH_RESEND_KEY`, `AUTH_EMAIL_FROM`, `SITE_URL` |
<!-- <<< convex -->
| CI / deploy | GitHub Actions secrets and variables | Deploy credentials |

## Build-time values are baked in

Next.js replaces every `process.env.NEXT_PUBLIC_*` in the code with the value
it had at `next build`, in the browser bundle and in server code alike
<!-- >>> server -->
(the Content-Security-Policy `src/proxy.ts` builds included, which names each
backend URL for that reason).
<!-- <<< server -->
Changing one takes a new build. A copy set on the running app is never read, so
there is no runtime copy to keep in sync.

<!-- >>> dokku-seam -->
The deploy workflows build one image per plane. `deploy.yml` (staging, on a
push to `main`) and `deploy-production.yml` (production, when a release is
published) read the values from the matching GitHub Environment, `staging` or
`production`, and their build job lists them in the `build-args` of the
`build-web-image` action (from monkilabs/.github), which passes them to
`apps/web/Dockerfile`. Each workflow's `prepare` job refuses to
build while one it needs is unset. Set them as variables on each environment,
never at repository level, where both planes would share one value.
<!-- <<< dokku-seam -->
<!-- >>> dokku-push -->
`deploy.yml` pushes the code to Dokku, which builds the app on the server, so
the values have to reach that build. Dokku looks for a `Dockerfile` at the
repository root, and this one is `apps/web/Dockerfile`: point the app at it
once with `dokku builder-dockerfile:set <app> dockerfile-path apps/web/Dockerfile`
and `dokku builder:set <app> selected dockerfile`. A Dockerfile build sees a
value only as a build argument. Set the value with
`dokku config:set --no-restart <app> NEXT_PUBLIC_SITE_URL=…`, then pass it to
the build once with
`dokku docker-options:add <app> build '--build-arg NEXT_PUBLIC_SITE_URL'`.
Repeat both for every `ARG` the builder stage of `apps/web/Dockerfile`
declares: a value without one never reaches the build.
<!-- <<< dokku-push -->
<!-- >>> hosted -->
`deploy.yml` deploys with the host's CLI, and the build reads its values from
the host: set them in the host's environment variables, once for each
environment.
<!-- <<< hosted -->
<!-- >>> pages -->
`deploy.yml` builds the site and asks GitHub Pages for its address, so it sets
`NEXT_PUBLIC_SITE_URL` and `NEXT_PUBLIC_BASE_PATH` itself. Any other value goes
into the `env` of its build step, from a repository variable. Everything in the
build can be read by everybody who opens the site: a secret has no place in it.
<!-- <<< pages -->
<!-- >>> no-deploy -->
No workflow deploys the web app. Whatever builds it for an environment needs
them in that build's environment.
<!-- <<< no-deploy -->
<!-- >>> mobile -->

The mobile app works the same way with `VITE_*`.
<!-- >>> rich-ci -->
`mobile-build.yml` builds with the `VITE_CONVEX_URL` repository variable, or a
loopback URL when it is unset.
<!-- <<< rich-ci -->
<!-- >>> simple-ci -->
No workflow builds it: set them in the environment of the build that makes
the store bundle. Vite reads `VITE_*` from that environment, and direnv loads
`.env.local` into your shell.
<!-- <<< simple-ci -->
<!-- <<< mobile -->

<!-- >>> server -->
## Server runtime values

Server code reads these from the running app's environment at request time,
so none of them is baked into the build.

<!-- >>> dokku-seam -->
The deploy ships the signed image to Dokku by digest and sets no variables
(the `deploy-dokku` action, from monkilabs/.github). Set them on the Dokku
app, once for each plane, with `dokku config:set <app> KEY=value`, which
restarts the app with the new value.
<!-- <<< dokku-seam -->
<!-- >>> dokku-push -->
`deploy.yml` pushes the code and sets no variables. Set them on the Dokku app
with `dokku config:set <app> KEY=value`, which restarts the app with the new
value.
<!-- <<< dokku-push -->
<!-- >>> hosted -->
Set them in the host's environment variables, once for each environment. A
change reaches only the deploys made after it, so redeploy to apply one.
<!-- <<< hosted -->
<!-- >>> no-deploy -->
Set them wherever the app runs, once for each environment.
<!-- <<< no-deploy -->
<!-- <<< server -->
<!-- >>> convex -->

## Convex backend values

Convex functions read their variables from the deployment they run on.
`.env.local.example` lists the names they read, as comments.

- **Locally**, `npm run db:setup` sets the local backend's sign-in keys,
  `SITE_URL` and log-only email. `npx convex env set KEY value` adds or
  changes one. Without other options it acts on the deployment `.env.local`
  names, which after `db:setup` is the local one.
- **On each deployed backend**, set them yourself, once per deployment. The
  deploy runs `npx convex deploy`, which pushes the functions and sets no
  variable. Use the deployment's dashboard, or point the CLI at it with an env
  file kept outside the repository:

  ```bash
  # convex-deploy.env holds the deployment's credentials: CONVEX_DEPLOY_KEY
  # (Convex Cloud), or CONVEX_SELF_HOSTED_URL and CONVEX_SELF_HOSTED_ADMIN_KEY
  # (self-hosted). Readable by you only.
  npx convex env set --env-file ~/convex-deploy.env AUTH_EMAIL_FROM noreply@yourdomain.com
  # Without a value it asks for one, which keeps a secret out of your shell history.
  npx convex env set --env-file ~/convex-deploy.env AUTH_RESEND_KEY
  ```

  A function that reads a variable its deployment lacks fails there, after
  the deploy itself has succeeded.
<!-- <<< convex -->

<!-- >>> rich-ci -->
## CI secrets

| Secret | Read by | What it holds |
|---|---|---|
| `ALERT_WEBHOOK_URL` (optional) | `secret-scan.yml`, `cache-maintenance.yml` | A webhook URL that accepts a JSON `POST` of `{"text": "..."}`, such as a chat bridge. A failed scheduled run posts its summary and link there. |

Set it as a repository secret. Without it a failed scheduled run is still red
in the Actions tab, but nobody is told: GitHub emails only the person who last
edited the cron line, and only if their settings ask for it.

<!-- <<< rich-ci -->
<!-- >>> i18n -->
## Translation sync (Tolgee)

| Name | Set as | Read by | What it holds |
|---|---|---|---|
| `TOLGEE_URL` | Repository variable | `i18n-push.yml`, `scripts/tolgee/` | The Tolgee server's base URL. There is no default. |
| `TOLGEE_PROJECT_ID` | Repository variable | `i18n-push.yml`, `scripts/tolgee/` | The numeric id of the Tolgee project. |
| `TOLGEE_API_KEY` | Repository secret | `i18n-push.yml`, `scripts/tolgee/` | A project API key with the scopes [scripts/tolgee/README.md](../scripts/tolgee/README.md) lists. |

Locally the same three go in `.env.d/tolgee.env`; `npm run env:sync` adds them
to `.env.local`, which direnv loads. Until all three are set in GitHub,
a merge that changes `apps/web/messages/en.json` fails its `i18n-push.yml`
run, which names the one that is missing.

<!-- <<< i18n -->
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
<!-- >>> dokku-seam -->
   add it as a variable on the `staging` and `production` GitHub
   Environments. Then thread it through: an `ARG` and `ENV` in the builder
   stage of `apps/web/Dockerfile`, and a `NAME=` line reading that variable in
   the `build-args` of the build job in both `deploy.yml` and
   `deploy-production.yml`. If a build without it is broken, add it to the
   `prepare` job's `required` list in both.
<!-- <<< dokku-seam -->
<!-- >>> dokku-push -->
   set it on the Dokku app with `dokku config:set`, pass it to the build with
   `dokku docker-options:add <app> build '--build-arg NAME'`, and add an `ARG`
   and `ENV` for it to the builder stage of `apps/web/Dockerfile`.
<!-- <<< dokku-push -->
<!-- >>> hosted -->
   set it in the host's environment variables for each environment.
<!-- <<< hosted -->
<!-- >>> pages -->
   add it as a repository variable, and to the `env` of the build step in
   `deploy.yml`.
<!-- <<< pages -->
<!-- >>> no-deploy -->
   set it in the environment of whatever builds the app, for each environment.
<!-- <<< no-deploy -->
<!-- >>> server -->
5. Server runtime: set it where the app runs, for each environment (see
   above). Nothing in CI changes.
<!-- <<< server -->
<!-- >>> convex -->
6. Convex: `npx convex env set` locally, and on each deployed backend as
   above, before the code that reads it is deployed there.
<!-- <<< convex -->
