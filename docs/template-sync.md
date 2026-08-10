# Template sync — keeping templates aligned with tinybear

The `templates/` tree is derived from the tinybear repo (the reference
implementation of the monkilabs preset). Two guards keep it from rotting:

- **Provenance half** — `templates/SYNC-MANIFEST.json` maps each template
  file to its tinybear source path and records the last-synced tinybear
  commit. `scripts/check-template-drift.mjs` reports upstream commits that
  touched mapped sources since that commit.
- **Runtime half** — the scaffold-smoke workflow
  (`.github/workflows/scaffold-smoke.yml`) scaffolds real projects and runs
  install/lint/test/build inside them.

## Checking for drift

You need a local tinybear checkout:

```bash
npm run check:drift -- --tinybear ../tinybear
# or
TINYBEAR_DIR=../tinybear npm run check:drift
```

Exit code 0 means the templates are in sync. Exit code 1 means drift was
found (or a usage error): the script prints each affected template file, its
upstream source path, the sync note from the manifest, and the upstream
commits that touched it.

## Recording a sync

After porting the reported changes into `templates/` — or consciously
deciding to skip them — record the new baseline:

```bash
npm run check:drift -- --tinybear ../tinybear --update
```

This rewrites `upstream.lastSyncedCommit` in `templates/SYNC-MANIFEST.json`
to the tinybear HEAD. Only run it once the reported commits are handled;
`--update` is a statement that backbone has caught up.

## Adding a new template mapping

When a new template file is derived from tinybear, add an entry to
`templates/SYNC-MANIFEST.json` with the template path, its upstream source
path, and a `note` describing any deliberate differences (stripped steps,
renamed inputs, reduced module lists). The note is what future you reads
when the drift report fires.

## CI

`.github/workflows/template-drift.yml` runs the check every Monday (and on
manual dispatch) against a fresh tinybear checkout. It needs the
`TINYBEAR_REPO_TOKEN` secret (a read-only PAT for `MonkiLabs/tinybear`);
without it the run is a no-op notice.

Tinybear references stay in this doc, the manifest, and the drift tooling —
never in scaffolded output or the published README (see commit `51f86f0`).
