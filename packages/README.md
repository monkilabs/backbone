# Packages

npm packages of their own, beside `@monkilabs/backbone`. Each has its own
dependencies, lockfile, tests and version. Nothing in backbone uses them, and
backbone's npm package does not ship them.

| Package | What it is for |
|---------|----------------|
| [`@monkilabs/repo-tools`](repo-tools/README.md) | The scripts an Nx repository runs in CI and its git hooks |
| [`@monkilabs/throwaway-email`](throwaway-email/README.md) | Refuse throwaway email addresses at sign-up |
| [`@monkilabs/turnstile`](turnstile/README.md) | Check a Cloudflare Turnstile token on the server, and tell visitors apart |

## Check a change

```bash
cd packages/<name>
npm ci
npm run typecheck && npm test
```

`.github/workflows/packages.yml` runs this on Node 22 and 24, for the packages a
pull request touches.

## Release a change

A package's version is the one in its `package.json`. Raise it in the pull
request that changes what the package ships:

```bash
cd packages/<name> && npm version <patch|minor|major> --no-git-tag-version
```

CI refuses the pull request without it. It builds the package before and after
the change and compares what npm would pack, so a change to tests, comments, the
README or dependency versions needs no new version. The merge to `main`
publishes each version npm does not have yet.

The same merge also releases backbone, as every merge does, and the commit type
sets backbone's next version. Use `build(<name>):` for a change that is only in a
package: `feat:` would give backbone a minor version for nothing.

## Add a package

Make the directory. The workflow, Dependabot and the checks find it by its
`package.json`; no list needs a new line but the table above. It needs:

- `name` `@monkilabs/<directory>`, `license`, `publishConfig.access` `public`, and
  `repository` with this repository's `url` and the package's `directory`;
- `files`: what ships, and so what needs a new version when it changes;
- the scripts `build`, `typecheck`, `test`, and a `prepublishOnly` that builds;
- a `package-lock.json`, a `README.md` and a `LICENSE`.

`src/__tests__/packages.test.ts` checks all of this. A package that apps load
rather than run is CommonJS (`"type": "commonjs"`), which `import` and `require`
both load, a Jest suite in CommonJS included. Copy `packages/turnstile`.

## First version

npm trusts a workflow only for a package that exists, so a person publishes the
first version. With an npm account that may publish for `@monkilabs`:

```bash
git switch main && git pull --ff-only
npm login
node scripts/packages.mjs publish-new
```

It lists the packages npm has never seen, asks once, then tests and publishes
each. When one fails, fix it and run it again: it goes on with the rest.

Then let the workflow publish the next versions. The script prints this command
for each package it published. npm asks for the second factor, and offers to skip
it for the next 5 minutes:

```bash
npx --yes npm@11.21.3 trust github @monkilabs/<name> --repository monkilabs/backbone --file packages.yml --allow-publish --yes
```

Or on npmjs.com, in the package's *Settings → Trusted publishing*:

| Setting | Value |
|---------|-------|
| Publisher | GitHub Actions |
| Organization or user | `monkilabs` |
| Repository | `backbone` |
| Workflow filename | `packages.yml` |
| Environment name | empty |
| Allowed actions | `npm publish` |

And under *Publishing access*, *Require two-factor authentication and disallow
tokens*: from then on only the workflow, or a person with a second factor, can
publish it.
