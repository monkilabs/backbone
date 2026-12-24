# Scaffold smoke test

Generator unit tests only check that the right files are written. The scaffold
smoke workflow (`.github/workflows/scaffold-smoke.yml`) checks that the result
is a working repository, which is what keeps the templates from rotting. It
builds and packs the CLI, scaffolds real projects from the tarball, adds a unit
to each with `backbone unit`, then installs, lints, type-checks, tests and
builds it. The `fullstack` and `static-site` variants also run their web E2E,
the second one against the exported files. The Next.js variants that run on a
server also start their standalone build in an empty folder, as the Docker image
does, and request the legal pages, whose texts it reads from files.

A pull request that touches `src/`, `templates/`, `bin/`, `assets/` or the
workflow runs all seven variants; any other change runs one
(`nx-next-supabase-dokku`). A change only to docs or this repository's own
agent files runs none, and skips `ci.yml` too. A manual run
(`workflow_dispatch`) runs all seven.

To run one variant by hand, see `.opencastle/stack/testing-config.md`,
*Primary Test App*.
