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
| `env-manifest` | Writes the environment variables each Next.js, Convex and Vite app reads, found in the code, and with `--check` fails when the committed list is stale |

```bash
npm install --save-dev @monkilabs/repo-tools
```

It needs Node.js 22.5 or newer. `nx-affected` and `architecture-docs` use the
Nx of your workspace (24.1 or newer); `env-manifest` and the three `verify-`
commands work without Nx.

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

`npm-audit-allowlist.json`, beside `package-lock.json`. It has to exist: with
nothing to accept, it is `{ "advisories": [] }`.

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

## env-manifest

```bash
env-manifest [--check] [--out <file>] [--config <file>]
```

It writes `env-manifest.json`, to be committed. Whoever sets the variables, on a
server or in a secret store, can compare that list with it before a deploy
misses a key. Its first line names the script in your `package.json` that runs the
command, so add the script before you write the file, or `--check` calls it stale.

```json
{
  "apps": {
    "convex": {
      "runtime": {
        "MAIL_API_KEY": { "in": ["packages/mail/src/send.ts"] }
      }
    },
    "web": {
      "build": { "NEXT_PUBLIC_URL": { "in": ["apps/web/src/app/page.tsx"] } },
      "runtime": {
        "SESSION_SECRET": { "in": ["apps/web/src/lib/session.ts"] },
        "TRACES_TOKEN": { "declared": "the exporter reads it by itself" }
      },
      "except": { "SEED_ALLOWED": "local development" }
    }
  }
}
```

An app is a directory with a `next.config` file, the Convex directory, or a
directory with a `vite.config` file and an `index.html`, up to two levels below
the root. It goes by its directory's name, or `web` when it is the whole
repository. From its entry files the command follows the code: a variable of a
shared package belongs to the app that calls the function reading it, not to
every app that imports the package.

- **`build`**: what the build must have. That is what `next.config` reads,
  every `process.env.NEXT_PUBLIC_X`, which Next.js replaces with its value, and
  all a Vite app reads, `loadEnv()` and `%VITE_X%` in `index.html` included.
- **`runtime`**: what the running server or Convex deployment must have. A
  `NEXT_PUBLIC_` variable read any other way, such as
  `const { NEXT_PUBLIC_X } = process.env`, is here, because Next.js leaves that
  as it is.
- **`in`**: the files that name it. With a wrapper, `read('X')`, that is the
  caller.

It does not say whether the code can do without a variable. It has neither a date
nor a line number, so `env-manifest --check` can compare. `--check` writes
nothing, lists what is different and exits 1.

**It holds names, never a value or a default from the code.** Only text made of
`A` to `Z`, digits and `_` counts as a name. All else it shows, in the file and in
an error, is where something is: the file, the function's name, the path of an
import, or its host when it is an address. CI keeps its logs, so no other text
of the code gets there.

**It loses nothing in silence.** Wherever the code it follows gets hold of
`process`, `import.meta` or their `env`, that ends in names or in an error, and
on an error nothing is written. An error is

- the environment going where the command does not follow it: into a copy, a
  package, a field of a class;
- a name it cannot work out. It follows constants, flat lists and tables, and
  the parameters of plain functions. It does not follow a method, or anything
  that is changed after it was made;
- an import that leads to no code and to no package. Run `npm ci` first: before
  that, a package of the repository itself looks like this too.

An optional `env-manifest.config.json` in the root says what the code cannot:

```json
{
  "declare": [
    { "app": "web", "names": ["TRACES_TOKEN"], "reason": "the exporter reads it by itself" }
  ],
  "except": [
    { "app": "web", "names": ["SEED_ALLOWED"], "reason": "local development" }
  ],
  "entries": { "web": ["apps/web/src/sw.ts"] },
  "unresolved": [
    { "file": "apps/web/src/settings.ts", "in": "showSetting", "reason": "an admin page shows any of them" },
    { "file": "packages/mail/src/index.ts", "import": "./templates.generated", "reason": "the build makes it; it reads no variable" }
  ]
}
```

- `declare` adds what a package reads by itself. `tier` is `runtime` unless it
  says `build`.
- `except` moves a variable that no deployment should set out of the two lists.
- `entries` names a file the app starts from and nothing imports, such as a
  service worker. The command prints which files of an app read variables and are
  never reached.
- `unresolved` accepts an error, as it was printed: every such read in one
  function (`in`), or one import (`import`), which is then not followed even when
  the file is there. Both stay visible in the manifest. The names behind them, if
  they are known, go into `declare`.

An entry that no longer matches the code is an error, so the file cannot go stale
unseen.

What it does not see:

- what a package reads by itself, until you declare it, and what a program that
  the code starts reads;
- code that is not reached from an app's entry files: scripts, a server of your
  own, a worker started by its address. Add it to `entries`;
- an app of any other kind, one deeper in the repository, and files that are not
  JavaScript or TypeScript: MDX pages, inline scripts in `index.html`;
- the environment reached through `window[name]`, or through `window` once it is
  handed to a package;
- code loaded by a loader of your own: `createRequire` under a name other than
  `require`, or `jiti.import()`. Add the file to `entries`.

A variable the build needs because a page is rendered as it is built is under
`runtime`, like every other. Left out are the names a framework sets: `NODE_ENV`,
`NEXT_RUNTIME`, `NEXT_PHASE`, `CONVEX_CLOUD_URL`, `CONVEX_SITE_URL`, Vite's own
(`MODE`, `DEV`, `PROD`, `SSR`, `BASE_URL`), and in the app's code what the `env`
option of `next.config` gives a value. Where it cannot tell whether code runs, it
lists the variable. In a Vite app `process.env.X` is listed under `build`, though
Vite replaces it only when `define` says so.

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

Raise the version in the pull request that changes the tools
(`npm version patch --no-git-tag-version`); the merge to `main` publishes it.
[packages/README.md](../README.md) has the rest, the first version included.

## Development

```bash
cd packages/repo-tools
npm ci
npm run typecheck && npm test
```

The tests build and pack the package, install the tarball in a workspace of its
own, in a path with a space, and run every command from there.
