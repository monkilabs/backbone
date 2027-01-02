import { TOOLS, type Tool } from './tool-versions.js';

function upgradeInstructions({ name, major, package: npmPackage }: Tool): string {
  const place = npmPackage
    ? `Raise \`${npmPackage}\` in every package.json the reported detail names, together with the packages that are released with it, and refresh the lockfile.`
    : `Change every place the reported detail names in one go: \`engines\`, .nvmrc or .node-version, \`node-version\` in the workflows and the image in the Dockerfiles. Two of them on different majors means the tests run on one Node.js and production on another. Raise @types/node to the same major.`;
  return `This repo keeps ${name} below major ${major}, the one the templates are on.
Read the official upgrade guide of every major in between and go up one major at a time, running the repo's lint, tests and build after each. Use the tool's own migration command where it has one.
${place}
Leave the version where it is if something the repo depends on doesn't support ${name} ${major} yet, and tell the user what holds it back. That is a reason to write into backbone.json, for \`backbone check --app\`.`;
}

/**
 * Remediation instructions per check id, written into Claude Code slash
 * commands by --fix-commands. Addressed to Claude, running inside the
 * audited repo. Every id in CHECKS must have an entry (enforced by tests).
 */
export const FIX_INSTRUCTIONS: Record<string, string> = {
  'package-json': `Ensure the root package.json exists, parses as JSON, and has working \`lint\`, \`test\`, and \`build\` scripts.
Inspect the workspace first to find how these are really run (Nx: \`nx run-many -t lint\` / \`nx run-many -t test\` / \`nx build <main-app>\`; Turborepo: \`turbo lint\` etc.; plain workspaces: the underlying tools directly).
Wire the missing scripts to the repo's actual tooling — never add placeholder scripts that exit 0 without doing anything. If package.json is broken JSON, repair it while preserving all existing content.`,

  'monorepo-config': `The repo has neither nx.json nor turbo.json. First find out whether it should be a monorepo.
If it holds one package and the user wants to keep it that way (a small site or tool, with no second app and nothing to share), don't restructure it: run \`npx @monkilabs/backbone light\`, which declares that in backbone.json. Then the checks for apps/ and packages/ don't apply either. Ask the user when the repo doesn't say.
Otherwise the default is Nx.
If the repo already has multiple apps/packages or npm workspaces, add Nx with \`npx nx@latest init\` and commit the generated nx.json, then make sure \`npm run lint/test/build\` still work.
If it is a single-app repo that is meant to grow, this is a structural migration: propose the target layout (apps/<name> + packages/) to the user before moving files, then execute the minimal restructure — do not rewrite application code.`,

  'apps-dir': `Create an apps/ directory containing the repo's application(s).
Find the current app entry point(s) and move each app into apps/<name>/, updating build tool configs, tsconfig paths, and CI references so lint/test/build still pass afterward.
Keep the move mechanical — no refactoring beyond path updates. Run the repo's own test suite to prove nothing broke.`,

  'packages-dir': `Create a packages/ directory with at least one real shared library.
Look for code shared between apps (utils, types, UI components) and extract the most self-contained candidate into packages/<name>/ with its own package.json (and project.json on Nx), wiring imports via tsconfig path aliases or workspace deps.
If nothing is shareable yet, create a minimal packages/util library with one genuinely used helper moved from an app — not an empty stub.`,

  tsconfig: `Add a workspace-level TypeScript config at the root: tsconfig.base.json (Nx convention) or tsconfig.json.
Put shared compilerOptions (strict: true, moduleResolution, path aliases for packages/) there and make each app/package tsconfig extend it via "extends".
Verify with \`npx tsc --noEmit\` (or the repo's typecheck target) that the consolidation changes nothing.`,

  'module-boundaries': `This Nx workspace does not enforce module boundaries.
Add @nx/eslint-plugin to the root ESLint config with the @nx/enforce-module-boundaries rule as "error", define scope tags (e.g. scope:shared for packages/, scope:app per app) in each project's project.json, and constrain them so shared libraries cannot import app or platform code (e.g. next/*).
Prove it works: add a temporary banned import in a shared package, confirm lint fails, then remove it.`,

  'ci-workflow': `Create .github/workflows/ci.yml running on pull_request (and pushes to non-main branches) with a concurrency group.
Steps: checkout, setup-node pinned to the repo's Node version with npm cache, \`npm ci\`, then the repo's own lint, test, and build scripts.
Model it on the fullstack preset CI: fail fast, no deploy steps in ci.yml. Validate the YAML and, if the gh CLI is available, confirm the workflow triggers on the next push.`,

  'unit-tests': `Set up a unit-test runner. Follow the workspace's shape: Nx workspaces get Jest via @nx/jest (root jest.preset.cjs, per-project jest.config); Turborepo/standalone repos get Vitest (vitest.config.ts).
Wire it into \`npm test\`, and add at least one meaningful test for existing pure logic (a real assertion on a real function — not expect(true).toBe(true)).
Run the suite to confirm it passes.`,

  'e2e-tests': `Add an e2e project for the main web app: apps/<app>-e2e with a playwright.config.ts (webServer starting the app's production build) and Playwright as a devDependency.
Write at least a home-page smoke spec that asserts the HTTP response is 200 AND checks page-specific content (a heading unique to this app) — a title/h1-only assertion also passes on a 404 page, which defeats the purpose.
Run the e2e suite once locally to confirm it passes against a production build.`,

  readme: `Write a real root README.md for this repo, derived from the codebase — not filler.
Cover: what the project is (one paragraph), quickstart (install, dev, test, build commands that actually exist in package.json), the workspace layout (apps/, packages/), and required environment setup.
Read the code to get the facts right; do not invent features or commands.`,

  'gitignore-env': `Add .env hygiene to .gitignore: entries for \`.env\` and \`.env*.local\` (keep any existing .env.example/.env.d docs tracked).
Then check whether any env file is already tracked (\`git ls-files | grep -E '^\\.env'\`): if so, \`git rm --cached\` it and tell the user explicitly that every secret in that file's git history must be considered leaked and rotated.`,

  'env-docs': `Document the repo's environment variables. Find every variable the code reads (search for process.env, import.meta.env, and framework config), then create .env.local.example (or an .env.d/ directory) listing each variable with a placeholder value and a one-line comment on what it does and where to get it.
Never copy real secret values into the example file.`,

  'docs-dir': `Create a docs/ scaffold: docs/README.md as the index, docs/architecture/ with an overview of the system's main components (derived from the actual code structure), and an ADR template (docs/architecture/adr-0001-<first-real-decision>.md) recording one decision this repo has actually made.
Keep it truthful and short — structure over volume.`,

  manifest: `Add a manifest.yaml at the root that says which version of Sengu, the manifesto for rebuildable software, this repo follows:
\`\`\`yaml
manifesto: "0.6"
language: typescript   # the repo's main language
exceptions: []
\`\`\`
Ask the user before you add an exception: each one names a rule or a missing gate, an owner, a reason and an end date.`,

  'agent-layer': `Add the agent layer with OpenCastle, which writes the skills, the instructions and a .mcp.json with the MCP servers this repo's stack uses.
Where package.json pins \`opencastle\`, run \`npx --no opencastle init --yes\`. Where it does not, add it as a devDependency at an exact version first, so everyone's syncs write the same files.
Then \`npx --no opencastle sync --check\` must pass.`,

  'git-hooks': `Add a pre-push git hook: .githooks/pre-push (executable) running the repo's fast checks (lint + unit tests — not e2e).
Activate it with a package.json prepare script: \`"prepare": "git rev-parse --git-dir >/dev/null 2>&1 && git config core.hooksPath .githooks || true"\`.
Test it: make a trivial commit and push to a scratch branch (or run the hook directly) to confirm it executes and passes.`,

  'dependency-updates': `Add .github/dependabot.yml covering the ecosystems this repo actually has (npm at the root; github-actions; docker if there's a Dockerfile).
Match the fullstack preset. Every entry runs on a monthly cron schedule (\`interval: cron\`, on a day of the month of its own so repositories don't all run at once) with \`cooldown: default-days: 5\`. The github-actions entry lists \`directories: [/, /.github/actions/*]\` so composite actions are updated too. Minors and patches are grouped. The load-bearing rule: ignore ALL semver-majors.
Why majors are ignored: tag.yml derives the release bump from the conventional-commit prefix, and Dependabot has exactly one prefix per ecosystem. Left unhandled, a breaking upgrade merges as \`fix(deps):\` and gets published as a PATCH. Use prefix \`fix(deps)\` (never \`feat(\`, which would make every bump cut a minor).
If a renovate.json is present, delete it in the same change: with the Renovate app installed the two would open the same updates twice, and without it the file does nothing and only looks like coverage.`,

  'dependabot-coverage': `Some folders get no updates, because no entry of .github/dependabot.yml names them. The reported detail lists them by ecosystem.
Give each one an entry: a second folder with the same rules goes into the \`directories\` list of the entry that is there already, so its schedule, groups and ignore rules are written once. A folder that needs rules of its own gets its own entry.
npm: \`/\` updates the root and its workspaces. A package.json outside the workspaces, with a lockfile of its own, needs naming. github-actions: \`/\` reaches the workflows only; list composite actions as \`/.github/actions/*\`.`,

  'dependabot-groups': `Without groups Dependabot opens one pull request for each package. Give every entry the reported detail names a \`groups\` block that takes minors and patches together:
\`\`\`yaml
groups:
  minor-and-patch:
    update-types: [minor, patch]
\`\`\`
Packages that only work at matching versions (a framework and its plugins) can have a group of their own above it. A group with \`applies-to: security-updates\` does nothing for version updates, so it doesn't count here.`,

  'deploy-workflow': `Add a deploy workflow (.github/workflows/deploy.yml) for this repo's actual deployment target.
Determine the target from the repo (Dokku is the golden path; look for Dockerfiles, vercel/netlify config, infra/ notes). If the target is genuinely ambiguous, ask the user before writing anything — a deploy workflow aimed at the wrong platform is worse than none.
Gate it on CI passing and deploy from main only. On the Dokku path the seam is non-negotiable: build and push the image BY DIGEST, sign that digest with keyless cosign (\`id-token: write\`), and deploy the digest — never a tag, which is mutable, so \`deploy :production\` can ship different bytes than the ones CI signed.`,

  'coverage-ratchet': `Add a coverage ratchet: a coverage-baseline.json recording current per-metric coverage, a script that runs tests with coverage and fails if any metric drops below the baseline (allowing increases, which update the baseline), and wire it into CI via a test:coverage script.
Seed the baseline from a real coverage run — never hand-write numbers.`,

  ...Object.fromEntries(TOOLS.map((tool) => [`version-${tool.id}`, upgradeInstructions(tool)])),
};
