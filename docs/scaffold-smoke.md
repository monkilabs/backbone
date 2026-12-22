# Scaffold smoke test

Generator unit tests only check that the right files are written. The scaffold
smoke workflow (`.github/workflows/scaffold-smoke.yml`) checks that the result
is a working repository, which is what keeps the templates from rotting. It
builds and packs the CLI, scaffolds real projects from the tarball, adds a unit
to each with `backbone unit`, then installs, lints, type-checks, tests and
builds it. The `fullstack`
variant also runs its web E2E.

A pull request that touches `src/`, `templates/`, `bin/`, `assets/` or the
workflow runs all six variants; any other change runs one
(`nx-next-supabase-dokku`). A change only to docs or this repository's own
agent files runs none, and skips `ci.yml` too. A manual run
(`workflow_dispatch`) runs all six.

To run one variant by hand, see `.opencastle/stack/testing-config.md`,
*Primary Test App*.
