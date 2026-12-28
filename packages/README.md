# Packages

npm packages of their own, beside `@monkilabs/backbone`. Each has its own
dependencies, lockfile, tests and version. Nothing in backbone uses them, and
backbone's npm package does not ship them.

| Package | What it is for |
|---------|----------------|
| [`@monkilabs/convex-kit`](convex-kit/README.md) | A strict in-memory Convex backend for tests, and helpers for errors, rate limits, unsubscribe links and alerts |
| [`@monkilabs/e2e-kit`](e2e-kit/README.md) | Local stand-ins for Stripe, Resend, RevenueCat and Unleash, for end-to-end tests that need no account anywhere |
| [`@monkilabs/email-kit`](email-kit/README.md) | An email's layout, parts, plain text, unsubscribe headers and preview page, with every value escaped |
| [`@monkilabs/eslint-config`](eslint-config/README.md) | Parts of an ESLint flat config: TypeScript, the rules of hooks, accessibility and tests, with their plugins |
| [`@monkilabs/flags`](flags/README.md) | Unleash feature flags for Next.js that a slow or missing flag server cannot take down |
| [`@monkilabs/llm-pricing`](llm-pricing/README.md) | What a call to a model costs, from the vendors' published prices |
| [`@monkilabs/maps`](maps/README.md) | A MapLibre map over your own Protomaps extract, with places, clusters and popups |
| [`@monkilabs/places`](places/README.md) | One model of a place, and the rules of an import that never undoes a correction |
| [`@monkilabs/repo-tools`](repo-tools/README.md) | The scripts an Nx repository runs in CI and its git hooks |
| [`@monkilabs/throwaway-email`](throwaway-email/README.md) | Refuse throwaway email addresses at sign-up |
| [`@monkilabs/turnstile`](turnstile/README.md) | Check a Cloudflare Turnstile token on the server, show the widget in React, and tell visitors apart |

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

CI refuses the pull request without it, and refuses a version that is not higher
or not a plain `1.2.3`. It builds the package before and after the change and
compares what an app would get: the files npm would pack, and `package.json`
with its dependencies, their ranges and its install scripts. A change to tests,
comments, the README, `devDependencies`, `overrides` or the lockfile needs no
new version. The merge to `main` publishes each version npm does not have yet.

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
first version. Do these in this order.

### 1. Limit the environment `npm` to `main`

Once per repository, before npm trusts the workflow for any package. It needs an
admin of the repository:

```bash
gh api --method PUT repos/monkilabs/backbone/environments/npm \
  -F 'deployment_branch_policy[protected_branches]=false' \
  -F 'deployment_branch_policy[custom_branch_policies]=true'
gh api --method POST repos/monkilabs/backbone/environments/npm/deployment-branch-policies \
  -f name=main -f type=branch
gh api repos/monkilabs/backbone/environments/npm/deployment-branch-policies \
  --jq '.branch_policies[] | "\(.type) \(.name)"'
```

The last command must print `branch main` and nothing else.

The publish job runs in this environment, and npm accepts a publish only from it.
GitHub then refuses the job on any other branch. A trust that names no
environment accepts `packages.yml` from every branch, so a branch that edits the
file could publish code nobody merged.

GitHub does not fail a job whose environment does not exist: it makes the
environment, without a limit, and runs the job. Any branch could then publish.
The commands above also put the limit on an environment made that way.

### 2. Publish

With an npm account that may publish for `@monkilabs`:

```bash
git switch main && git pull --ff-only
npm login
node scripts/packages.mjs publish-new
```

It lists the packages npm has never seen, asks once, then tests and publishes
each. When one fails, fix it and run it again: it goes on with the rest.

### 3. Let the workflow publish the next versions

The script prints this command for each package, right after it published it. A
later run prints it again for every package on npm. npm asks for the second
factor, and offers to skip it for the next 5 minutes:

```bash
npx --yes npm@11.21.3 trust github @monkilabs/<name> --repository monkilabs/backbone --file packages.yml --environment npm --allow-publish --yes
```

Or on npmjs.com, in the package's *Settings → Trusted publishing*:

| Setting | Value |
|---------|-------|
| Publisher | GitHub Actions |
| Organization or user | `monkilabs` |
| Repository | `backbone` |
| Workflow filename | `packages.yml` |
| Environment name | `npm` |
| Allowed actions | `npm publish` |

And under *Publishing access*, *Require two-factor authentication and disallow
tokens*: from then on only the workflow, or a person with a second factor, can
publish it.
