# Runbook

How to deploy {{projectName}}, undo a deploy and recover. Write a step down the
first time someone needs it, and correct it after every incident.

## Deploy

<!-- >>> dokku-seam -->
- **Staging:** a merge to `main` runs `deploy.yml`.
- **Production:** publishing a GitHub release runs `deploy-production.yml`. It
  refuses a commit that staging has not deployed.
<!-- <<< dokku-seam -->
<!-- >>> dokku-push -->
`deploy.yml` pushes the code to Dokku, which builds and runs it.
<!-- <<< dokku-push -->
<!-- >>> hosted -->
`deploy.yml` deploys with the host's CLI.
<!-- <<< hosted -->
<!-- >>> no-deploy -->
No workflow deploys the web app yet. Say here how it gets to production.
<!-- <<< no-deploy -->

## Undo a deploy

<!-- >>> dokku-seam -->
Run **Roll Back Production Web** (`rollback-production-web.yml`) with the image
digest that the earlier deploy's summary names. It puts the website back and
nothing else.
<!-- >>> convex -->
Convex functions and the data they changed stay as they are: fix those with a
new release.
<!-- <<< convex -->
<!-- <<< dokku-seam -->
<!-- >>> dokku-push -->
Revert the commit on `main` and let `deploy.yml` run again. Data the bad
version changed stays changed.
<!-- <<< dokku-push -->
<!-- >>> hosted -->
Put the earlier deployment back in the host's dashboard. Data the bad version
changed stays changed.
<!-- <<< hosted -->
<!-- >>> no-deploy -->
Say here how the earlier version comes back.
<!-- <<< no-deploy -->

## Restore data

Say where the backups are, how old they can be, and the steps to restore one.
Then try it: a backup nobody has restored is a guess.

## When something breaks

| Sign | Look at | Do |
|---|---|---|
| … | … | … |

## Who to ask

| For | Person |
|---|---|
| … | … |
