# Runbook

How to deploy {{projectName}}, undo a deploy and recover. Write a step down the
first time someone needs it, and correct it after every incident. An incident,
or a problem somebody reports, also ends as a requirement in a `SPEC.md` and a
test that names it.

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
<!-- >>> pages -->
`deploy.yml` puts the site on GitHub Pages after every merge to `main`, or when
somebody runs it by hand.

**Once, before the first deploy:** in the repository's **Settings → Pages**,
choose **GitHub Actions** as the source. On a free plan the repository has to be
public. Until then the workflow fails at "Read the Pages settings".

**For a domain of your own:** set it in **Settings → Pages** and run the workflow
again. It asks Pages for the path, so the site is built for the new address.
<!-- <<< pages -->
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
<!-- >>> pages -->
Revert the pull request and merge the revert. That is the only way that also
keeps `main` true.
<!-- <<< pages -->
<!-- >>> no-deploy -->
Say here how the earlier version comes back.
<!-- <<< no-deploy -->

<!-- >>> backend -->
## Restore data

Say where the backups are, how old they can be, and the steps to restore one.
Then try it: a backup nobody has restored is a guess.

<!-- <<< backend -->
## When something breaks

| Sign | Look at | Do |
|---|---|---|
<!-- >>> pages -->
| "Read the Pages settings" fails | Settings → Pages | Switch Pages on, see *Deploy* |
| Pages without styles or pictures | The address of a file that is missing | The site was built for another path: run `deploy.yml` again |
<!-- <<< pages -->
| … | … | … |

## Who to ask

| For | Person |
|---|---|
| … | … |
