# Template sync — keeping templates aligned with tinybear

The `templates/` tree is derived from the tinybear repo (the reference
implementation of the fullstack preset). Two guards keep it from rotting:

- **Provenance half** — `templates/SYNC-MANIFEST.json` maps each template
  file to its tinybear source path and records the last-synced tinybear
  commit. `scripts/check-template-drift.mjs` reports upstream commits that
  touched mapped sources since that commit.
- **Runtime half** — the scaffold-smoke workflow
  (`.github/workflows/scaffold-smoke.yml`) scaffolds real projects and runs
  install/lint/test/build inside them. A pull request that touches `src/`,
  `templates/`, `bin/`, `assets/` or the workflow runs all six variants; any
  other change runs one (`nx-next-supabase-dokku`). A change only to docs or
  this repository's own agent files runs none, and skips `ci.yml` too. A
  manual run (`workflow_dispatch`) runs all six.

## Checking for drift

You need a local tinybear checkout:

```bash
npm run check:drift -- --tinybear ../tinybear
# or
TINYBEAR_DIR=../tinybear npm run check:drift
```

Exit code 0 means the templates are in sync. Exit code 1 means drift was
found: the script prints each affected template file, its upstream source
path, the sync note from the manifest, and the upstream commits that touched
it.

Exit code 1 also covers the cases where the check cannot give a true answer,
each with its own message:

- a usage error;
- `lastSyncedCommit` is missing from the checkout (a shallow clone);
- a mapped `source` exists in tinybear neither at `lastSyncedCommit` nor at
  HEAD. A wrong path has an empty history, so without this guard it would
  pass as "in sync" forever. A source that tinybear deleted after the sync
  still passes the guard, and its deletion commit shows up as drift.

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

A mapping only reports upstream commits made after `lastSyncedCommit`. When
you map a file that was copied from tinybear before that commit, check what
upstream changed in between (`git log <copied-at>..<lastSyncedCommit> --
<source>`). Port it, or name it in the note as `NOT ported, and older than the
anchor`, so it is not lost when the anchor moves. The convex and auth
mappings added in MON-695 carry notes like this.

Some folders must have every file accounted for: `templates/backend/convex`
and `templates/packages/features/src/auth`, listed in `FULLY_ACCOUNTED` in
`src/__tests__/template-sync.test.ts`. They hold the auth, billing and
settings code that generated apps inherit. `npm test` fails when a file
there has no mapping. If the file has no tinybear counterpart, list it in
the manifest's `templateOnly` array as `{ "template": "<path>", "notes":
"<why>" }`. The same suite fails on a mapping whose template path does not
exist, and on a path listed twice.

## No scheduled run

backbone is project-agnostic, so it holds no credentials for the reference
repo, and no workflow checks drift. Run the check locally, against a
full-history checkout of tinybear, before porting and when you record a sync:

```sh
npm run check:drift -- --tinybear ../tinybear          # report drift; exits 1 if there is any
npm run check:drift -- --tinybear ../tinybear --update # record the sync at tinybear's HEAD
```

The script refuses a shallow clone, because it can't find
`lastSyncedCommit` in one. `src/__tests__/template-sync.test.ts` fails if a
workflow names the reference repo or a secret for it.

Tinybear references stay in this doc, the manifest, and the drift tooling —
never in scaffolded output or the published README (see commit `51f86f0`).
