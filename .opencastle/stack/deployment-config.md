# Deployment Configuration

This repository's own CI and releases. Read by the `deployment-infrastructure` skill. What a scaffold gets is in `templates/ci/`.

## What CI runs beyond the done check

- `scaffold-smoke.yml` builds and packs the CLI, scaffolds from the tarball, then installs, lints, type-checks, tests and builds the result; the `fullstack` and `static-site` variants also run their web E2E. A change under `src/`, `templates/`, `bin/` or `assets/` runs all seven variants, any other change one (`docs/scaffold-smoke.md`). To run one by hand: `.opencastle/stack/testing-config.md`, *Primary Test App*.
- `secret-scan.yml` scans every pull request and every push to `main`, and the full history weekly.
- `ci.yml` and the smoke test skip drafts, and pull requests that change only docs and agent files.
- `packages.yml` runs for changes under `packages/`, for the packages they touch, and refuses one that changes what a package ships without a new version. After a merge it publishes each version npm lacks. It pushes no tag and no commit: `publish.yml` counts from the newest tag, and its header says what a second release commit would break. A new package needs no change to it (`packages/README.md`).
- A merge to `main` publishes: `publish.yml` runs on every push to `main` but its own release commit, with no path filter. The commit subjects since the last tag set the bump: `feat` a minor, `!` right after an unscoped type (`feat!:`) a major, anything else a patch, so a `docs:` merge publishes a patch. It tests and builds, pushes a release commit and tag, publishes to npm and creates a GitHub release.
