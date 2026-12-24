# @monkilabs/repo-tools

The repository scripts an Nx monorepo runs in CI and in its git hooks, as one
npm package. Five repositories carried copies of them, and a fix in one never
reached the other four.

| Command | What it does |
|---------|--------------|
| `nx-affected` | `nx affected` that runs everything when a dependency change touches root tooling (Jest, ESLint, TypeScript, Nx) or a package no project uses, which Nx alone would skip |
| `verify-workflow-shells` | Fails when a GitHub Actions step pipes a command without `pipefail`, and so cannot fail when the command does |
| `verify-workflow-yaml` | Fails on duplicate keys in workflows and actions, and on calls to local actions and reusable workflows that pass the wrong inputs or secrets |
| `verify-npm-audit` | Fails on a high or critical advisory in a production dependency, unless `npm-audit-allowlist.json` accepts it until a date |
| `architecture-docs` | Writes Mermaid diagrams of the modules and the Convex backend, and with `--check` fails when the committed ones are stale |

```bash
npm install --save-dev @monkilabs/repo-tools
```

It needs Node.js 22.5 or newer. `nx-affected` and `architecture-docs` use the
Nx of your workspace (24.1 or newer); the three `verify-` commands work without
Nx.

## Run them safely

In a `package.json` script, use the plain name: `"verify:workflow-shells": "verify-workflow-shells"`.
Everywhere else, write **`npx --no -- <command>`**:

```bash
npx --no -- nx-affected --target=lint --base=origin/main --head=HEAD
```

- `--no` keeps npx from downloading. Without it, a missing install makes npx
  fetch whatever package has the command's name on npm, and these names are not
  ours there.
- The `--` is needed too. `npx --no nx-affected --scope-only` hands
  `--scope-only` to npm instead of the command, with only a warning.

Run every command from the repository's root: the lockfile, `nx.json`,
`.github/` and the allowlist are those of the working directory.

## nx-affected

```bash
nx-affected --scope-only [--base=<ref>] [--head=<ref>]
nx-affected --target=<t> [--base=<ref>] [--head=<ref>] [nx options]
```

It is for a workspace whose `nx.json` sets
`pluginsConfig["@nx/js"].projectsAffectedByDependencyUpdates` to `"auto"`. The base
defaults to `NX_BASE`, else `origin/main`; the head to `NX_HEAD`, else `HEAD`.
Give them with `=`.

`--scope-only` prints one line, `<all|affected> <reason>`. Split it on the first
space, decide once, and hand the answer to every later call in `AFFECTED_SCOPE`:

```bash
line=$(npx --no -- nx-affected --scope-only --base=origin/main --head=HEAD)
read -r scope reason <<< "$line"
echo "AFFECTED_SCOPE=$scope" >> "$GITHUB_ENV"
```

What it cannot read (git, the lockfile, Nx's graph) makes the scope `all`.

## verify-workflow-shells, verify-workflow-yaml

No options. `verify-workflow-yaml <dir>` checks another directory's `.github/`.
A step where `pipefail` would be wrong says so in its `run:` block:
`# no-pipefail: <reason>`.

## verify-npm-audit

```bash
verify-npm-audit [--report <file>] [--allowlist <file>] [--today YYYY-MM-DD]
```

`npm-audit-allowlist.json`, beside `package-lock.json`:

```json
{
  "advisories": [
    { "id": "GHSA-xxxx-xxxx-xxxx", "reason": "Build time only, reads our own files.", "reviewBy": "2027-01-31" }
  ]
}
```

A review date is at most 92 days ahead, and an entry past its date fails until
somebody looks again.

## architecture-docs

```bash
architecture-docs [--check] [--out <dir>] [--convex <dir>] [--config <file>]
```

It writes to `docs/architecture/`:

- `module-dependencies.md`: every Nx project except the e2e ones, and which uses
  which. The edges are Nx's own, without those that only a test makes.
- `erd.md`, `convex-functions.md` and `convex-call-graph.md`: the tables, the
  functions and the calls between modules, when there is a `convex/` directory.

The files hold no date, and the same code gives the same bytes on every machine,
so `architecture-docs --check` can compare. It writes nothing, lists the stale
files and exits 1.

A library is named by its alias in `tsconfig.base.json`, else by its
`package.json`, else by its directory. An optional `architecture-docs.json` in
the root adds the rest:

```json
{
  "modules": {
    "web": "Next.js app",
    "ui": "Pure components"
  },
  "exclude": ["scripts", "ui -> util"]
}
```

`modules` describes projects and draws them first, in this order; the others
follow by name. `exclude` leaves out a project, or one edge. A name that no
longer exists is an error, so the file cannot go stale unseen.

What it does not see: the Convex documents read the source as text. A field
whose validator is a named constant (`role: roleValidator`) is missing from the
ERD, the fields of an object written over several lines are listed as the
table's own, and a function made with a wrapper (`customQuery`) is not listed.

## Move a repository to it

For a repository that carries the scripts as files. Do it in one pull request.

1. Install the package. `npm ci` then puts the commands in place, so a job must
   install before it calls one, as it had to for `tsx`.
2. Replace the calls, in `.github/`, the git hooks, `package.json` and the docs:

   | Before | After |
   |--------|-------|
   | `npx tsx scripts/nx-affected.ts` | `npx --no -- nx-affected` |
   | `node scripts/npm-audit-gate.mjs` | `npx --no -- verify-npm-audit` |
   | `"verify:workflow-shells": "node scripts/verify-workflow-shells.mjs"` | `"verify:workflow-shells": "verify-workflow-shells"` |
   | `"verify:workflow-yaml": "node scripts/verify-workflow-yaml.mjs"` | `"verify:workflow-yaml": "verify-workflow-yaml"` |
   | `"docs:architecture": "tsx scripts/generate-architecture-docs.ts"` | `"docs:architecture": "architecture-docs"` |

   The arguments stay as they are, and so do the workflow steps and hook lines
   that call `npm run verify:…`. A shared action that takes the command as an
   input (`scope-command`) gets the new one.
3. Delete the scripts and their tests: `scripts/nx-affected.ts`,
   `scripts/nx-scope.ts`, `scripts/npm-audit-gate.mjs`,
   `scripts/verify-workflow-shells.mjs`, `scripts/verify-workflow-yaml.mjs`,
   `scripts/generate-architecture-docs.ts`, and `nx-scope.test.ts`,
   `npm-audit-gate.test.ts` and `verify-workflow-yaml.test.ts` in
   `scripts/__tests__/`. Keep `yaml` in `devDependencies` only if something else
   imports it.
4. Fix what still names the deleted files. This finds them, regular expressions
   included:

   ```bash
   git grep -nE 'nx-\(?(affected|scope)|npm-audit-gate|verify-workflow-|generate-architecture-docs'
   ```

   Look for path lists that decide when a job runs, coverage settings,
   `CODEOWNERS`, and tests that read a workflow's command. A path list needs no
   replacement: an update of this package changes the lockfile, no project uses
   it, and so `nx-affected` answers `all`.
5. For the architecture docs, write `architecture-docs.json` to keep the
   descriptions you have, run `npm run docs:architecture`, and read the diff. A
   hook or a workflow step that regenerates the files and then runs `git diff`
   can become `npm run docs:architecture -- --check`.
6. Run each command once, and the repository's own checks.

## Releasing

The version is the one in `package.json`. Raise it in the pull request that
changes the tools (`npm version patch --no-git-tag-version`); CI refuses a change
to `src/` or `bin/` without a new version. The merge to `main` publishes it
(`.github/workflows/repo-tools.yml`). It is versioned apart from
`@monkilabs/backbone`, which lives in the same repository.

The first version is published by hand, because npm can only trust a workflow
for a package that exists:

```bash
cd packages/repo-tools && npm ci && npm test && npm publish
```

Then, on npmjs.com, in the package's *Settings → Trusted publishing*: GitHub
Actions, organisation `monkilabs`, repository `backbone`, workflow
`repo-tools.yml`.

## Development

```bash
cd packages/repo-tools
npm ci
npm run typecheck && npm test
```

The tests build and pack the package, install the tarball in a workspace of its
own, in a path with a space, and run every command from there.
