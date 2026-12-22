import { mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

export type CheckLevel = 'required' | 'recommended';

export interface CheckResult {
  id: string;
  label: string;
  level: CheckLevel;
  passed: boolean;
  /** Present on failures (what is missing) and on not-applicable passes. */
  detail?: string;
}

export interface CheckReport {
  targetDir: string;
  results: CheckResult[];
  requiredFailed: number;
  recommendedFailed: number;
}

export const CHECK_USAGE = `Usage: backbone check [path] [--fix-commands]

Audit an existing repo against the baseline the fullstack preset meets. Path
defaults to the current directory.

Required checks must pass for a repo to meet the baseline; recommended
checks flag golden-path conveniences worth adopting.

Options:
  --fix-commands   For every failing check, write a Claude Code slash command
                   into <path>/.claude/commands/backbone/fix-<check>.md.
                   Open Claude Code in that repo and run /fix-<check> to have
                   Claude apply the fix. Commands for checks that now pass are
                   cleaned up on the next --fix-commands run.

Exit codes: 0 = all required checks pass, 1 = at least one required check
fails (or the path is not a project root).
`;

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

async function readIfExists(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, 'utf8');
  } catch {
    return undefined;
  }
}

async function subdirectories(path: string): Promise<string[]> {
  try {
    const entries = await readdir(path, { withFileTypes: true });
    return entries.filter((e) => e.isDirectory()).map((e) => e.name);
  } catch {
    return [];
  }
}

async function firstExisting(dir: string, names: string[]): Promise<string | undefined> {
  for (const name of names) {
    if (await exists(join(dir, name))) return name;
  }
  return undefined;
}

const ESLINT_CONFIG_FILES = [
  'eslint.config.mjs',
  'eslint.config.js',
  'eslint.config.cjs',
  '.eslintrc.json',
  '.eslintrc.js',
  '.eslintrc.cjs',
];

const UNIT_TEST_CONFIG_FILES = [
  'jest.preset.cjs',
  'jest.preset.js',
  'jest.config.ts',
  'jest.config.js',
  'jest.config.cjs',
  'vitest.config.ts',
  'vitest.config.js',
  'vitest.config.mts',
  'vitest.workspace.ts',
];

interface CheckDefinition {
  id: string;
  label: string;
  level: CheckLevel;
  run(dir: string): Promise<{ passed: boolean; detail?: string }>;
}

const CHECKS: CheckDefinition[] = [
  {
    id: 'package-json',
    label: 'Root package.json with lint / test / build scripts',
    level: 'required',
    async run(dir) {
      const raw = await readIfExists(join(dir, 'package.json'));
      if (raw === undefined) return { passed: false, detail: 'package.json not found' };
      let scripts: Record<string, unknown>;
      try {
        scripts = (JSON.parse(raw) as { scripts?: Record<string, unknown> }).scripts ?? {};
      } catch {
        return { passed: false, detail: 'package.json is not valid JSON' };
      }
      const missing = ['lint', 'test', 'build'].filter((s) => typeof scripts[s] !== 'string');
      return missing.length === 0
        ? { passed: true }
        : { passed: false, detail: `missing scripts: ${missing.join(', ')}` };
    },
  },
  {
    id: 'monorepo-config',
    label: 'Monorepo tool configured (nx.json or turbo.json)',
    level: 'required',
    async run(dir) {
      const found = await firstExisting(dir, ['nx.json', 'turbo.json']);
      return found
        ? { passed: true }
        : { passed: false, detail: 'neither nx.json nor turbo.json found' };
    },
  },
  {
    id: 'apps-dir',
    label: 'apps/ directory with at least one app',
    level: 'required',
    async run(dir) {
      const apps = await subdirectories(join(dir, 'apps'));
      return apps.length > 0
        ? { passed: true }
        : { passed: false, detail: 'apps/ missing or empty' };
    },
  },
  {
    id: 'packages-dir',
    label: 'packages/ directory with at least one shared library',
    level: 'required',
    async run(dir) {
      const packages = await subdirectories(join(dir, 'packages'));
      return packages.length > 0
        ? { passed: true }
        : { passed: false, detail: 'packages/ missing or empty' };
    },
  },
  {
    id: 'tsconfig',
    label: 'Workspace TypeScript config (tsconfig.base.json or tsconfig.json)',
    level: 'required',
    async run(dir) {
      const found = await firstExisting(dir, ['tsconfig.base.json', 'tsconfig.json']);
      return found
        ? { passed: true }
        : { passed: false, detail: 'no tsconfig.base.json or tsconfig.json at the root' };
    },
  },
  {
    id: 'module-boundaries',
    label: 'Module boundaries enforced via ESLint (Nx workspaces)',
    level: 'required',
    async run(dir) {
      if (!(await exists(join(dir, 'nx.json')))) {
        return { passed: true, detail: 'not an Nx workspace — rule not applicable' };
      }
      for (const name of ESLINT_CONFIG_FILES) {
        const content = await readIfExists(join(dir, name));
        if (content?.includes('enforce-module-boundaries')) return { passed: true };
      }
      return {
        passed: false,
        detail: 'no ESLint config with @nx/enforce-module-boundaries found',
      };
    },
  },
  {
    id: 'ci-workflow',
    label: 'CI workflow (.github/workflows/ci.yml)',
    level: 'required',
    async run(dir) {
      return (await exists(join(dir, '.github', 'workflows', 'ci.yml')))
        ? { passed: true }
        : { passed: false, detail: '.github/workflows/ci.yml not found' };
    },
  },
  {
    id: 'unit-tests',
    label: 'Unit-test runner configured (Jest or Vitest)',
    level: 'required',
    async run(dir) {
      if (await firstExisting(dir, UNIT_TEST_CONFIG_FILES)) return { passed: true };
      const raw = await readIfExists(join(dir, 'package.json'));
      if (raw !== undefined) {
        try {
          const pkg = JSON.parse(raw) as { devDependencies?: Record<string, string> };
          const dev = pkg.devDependencies ?? {};
          if ('jest' in dev || 'vitest' in dev || '@nx/jest' in dev) return { passed: true };
        } catch {
          // package-json check already reports the parse failure
        }
      }
      return { passed: false, detail: 'no Jest/Vitest config or devDependency found' };
    },
  },
  {
    id: 'e2e-tests',
    label: 'E2E test project (apps/*-e2e, Playwright, or Cypress)',
    level: 'required',
    async run(dir) {
      const apps = await subdirectories(join(dir, 'apps'));
      if (apps.some((name) => name.endsWith('-e2e'))) return { passed: true };
      const found = await firstExisting(dir, [
        'playwright.config.ts',
        'playwright.config.js',
        'cypress.config.ts',
        'cypress.config.js',
      ]);
      return found
        ? { passed: true }
        : { passed: false, detail: 'no *-e2e app or Playwright/Cypress config found' };
    },
  },
  {
    id: 'readme',
    label: 'README.md present and non-empty',
    level: 'required',
    async run(dir) {
      const content = await readIfExists(join(dir, 'README.md'));
      return content !== undefined && content.trim().length > 0
        ? { passed: true }
        : { passed: false, detail: 'README.md missing or empty' };
    },
  },
  {
    id: 'gitignore-env',
    label: '.gitignore covers .env files',
    level: 'required',
    async run(dir) {
      const content = await readIfExists(join(dir, '.gitignore'));
      if (content === undefined) return { passed: false, detail: '.gitignore not found' };
      const coversEnv = content
        .split('\n')
        .some((line) => /^\s*\.env(\.|\*|\s*$)/.test(line) || /^\s*\*\.env/.test(line.trim()));
      return coversEnv
        ? { passed: true }
        : { passed: false, detail: '.gitignore has no .env entry — secrets could be committed' };
    },
  },
  {
    id: 'env-docs',
    label: 'Env var documentation (.env.d/ or .env.local.example)',
    level: 'recommended',
    async run(dir) {
      if (await exists(join(dir, '.env.d'))) return { passed: true };
      const found = await firstExisting(dir, ['.env.local.example', '.env.example']);
      return found
        ? { passed: true }
        : { passed: false, detail: 'no .env.d/, .env.local.example, or .env.example' };
    },
  },
  {
    id: 'docs-dir',
    label: 'docs/ scaffold',
    level: 'recommended',
    async run(dir) {
      try {
        const entries = await readdir(join(dir, 'docs'));
        return entries.length > 0
          ? { passed: true }
          : { passed: false, detail: 'docs/ is empty' };
      } catch {
        return { passed: false, detail: 'docs/ not found' };
      }
    },
  },
  {
    id: 'manifest',
    label: 'Manifesto version (manifest.yaml)',
    level: 'recommended',
    async run(dir) {
      const content = await readIfExists(join(dir, 'manifest.yaml'));
      if (content === undefined) return { passed: false, detail: 'manifest.yaml not found' };
      return /^manifesto:[ \t]*[^\s#]/m.test(content)
        ? { passed: true }
        : { passed: false, detail: 'manifest.yaml names no `manifesto` version' };
    },
  },
  {
    id: 'agent-layer',
    label: 'Agent layer (.opencastle/ or .mcp.json)',
    level: 'recommended',
    async run(dir) {
      const found = await firstExisting(dir, ['.opencastle', '.mcp.json']);
      return found
        ? { passed: true }
        : { passed: false, detail: 'neither .opencastle/ nor .mcp.json found' };
    },
  },
  {
    id: 'git-hooks',
    label: 'Pre-push hook (.githooks/ or .husky/)',
    level: 'recommended',
    async run(dir) {
      const found =
        (await exists(join(dir, '.githooks', 'pre-push'))) ||
        (await exists(join(dir, '.husky', 'pre-push')));
      return found
        ? { passed: true }
        : { passed: false, detail: 'no pre-push hook in .githooks/ or .husky/' };
    },
  },
  {
    id: 'dependency-updates',
    label: 'Automated dependency updates (.github/dependabot.yml)',
    level: 'recommended',
    async run(dir) {
      if (await exists(join(dir, '.github', 'dependabot.yml'))) return { passed: true };
      if (await exists(join(dir, '.github', 'dependabot.yaml'))) return { passed: true };
      // Renovate still counts as a pass — a repo that hasn't migrated yet is
      // covered, not unprotected. A renovate.json opens no pull request where
      // the Renovate app is not installed, which nothing in the repo shows.
      const renovate =
        (await exists(join(dir, 'renovate.json'))) ||
        (await exists(join(dir, '.github', 'renovate.json')));
      if (renovate) {
        return {
          passed: true,
          detail: 'renovate.json found — it does nothing where the Renovate app is not installed; the preset uses .github/dependabot.yml',
        };
      }
      return { passed: false, detail: 'no .github/dependabot.yml found' };
    },
  },
  {
    id: 'deploy-workflow',
    label: 'Deploy workflow (.github/workflows/deploy*.yml)',
    level: 'recommended',
    async run(dir) {
      const workflows = join(dir, '.github', 'workflows');
      const found =
        (await exists(join(workflows, 'deploy.yml'))) ||
        (await exists(join(workflows, 'deploy-production.yml')));
      return found
        ? { passed: true }
        : { passed: false, detail: 'no deploy.yml or deploy-production.yml workflow' };
    },
  },
  {
    id: 'coverage-ratchet',
    label: 'Coverage ratchet (coverage-baseline.json)',
    level: 'recommended',
    async run(dir) {
      return (await exists(join(dir, 'coverage-baseline.json')))
        ? { passed: true }
        : { passed: false, detail: 'coverage-baseline.json not found' };
    },
  },
];

/**
 * Remediation instructions per check id, written into Claude Code slash
 * commands by --fix-commands. Addressed to Claude, running inside the
 * audited repo. Every id in CHECKS must have an entry (enforced by tests).
 */
const FIX_INSTRUCTIONS: Record<string, string> = {
  'package-json': `Ensure the root package.json exists, parses as JSON, and has working \`lint\`, \`test\`, and \`build\` scripts.
Inspect the workspace first to find how these are really run (Nx: \`nx run-many -t lint\` / \`nx run-many -t test\` / \`nx build <main-app>\`; Turborepo: \`turbo lint\` etc.; plain workspaces: the underlying tools directly).
Wire the missing scripts to the repo's actual tooling — never add placeholder scripts that exit 0 without doing anything. If package.json is broken JSON, repair it while preserving all existing content.`,

  'monorepo-config': `The repo has neither nx.json nor turbo.json. The default is Nx.
If the repo already has multiple apps/packages or npm workspaces, add Nx with \`npx nx@latest init\` and commit the generated nx.json, then make sure \`npm run lint/test/build\` still work.
If it is a single-app repo, this is a structural migration: propose the target layout (apps/<name> + packages/) to the user before moving files, then execute the minimal restructure — do not rewrite application code.`,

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

  manifest: `Add a manifest.yaml at the root that says which version of the manifesto for LLM-driven development this repo follows:
\`\`\`yaml
manifesto: "0.1"
language: typescript   # the repo's main language
exceptions: []
\`\`\`
Ask the user before you add an exception: each one names a rule, an owner, a reason and an end date.`,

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

  'deploy-workflow': `Add a deploy workflow (.github/workflows/deploy.yml) for this repo's actual deployment target.
Determine the target from the repo (Dokku is the golden path; look for Dockerfiles, vercel/netlify config, infra/ notes). If the target is genuinely ambiguous, ask the user before writing anything — a deploy workflow aimed at the wrong platform is worse than none.
Gate it on CI passing and deploy from main only. On the Dokku path the seam is non-negotiable: build and push the image BY DIGEST, sign that digest with keyless cosign (\`id-token: write\`), and deploy the digest — never a tag, which is mutable, so \`deploy :production\` can ship different bytes than the ones CI signed.`,

  'coverage-ratchet': `Add a coverage ratchet: a coverage-baseline.json recording current per-metric coverage, a script that runs tests with coverage and fails if any metric drops below the baseline (allowing increases, which update the baseline), and wire it into CI via a test:coverage script.
Seed the baseline from a real coverage run — never hand-write numbers.`,
};

/** Directory (relative to the audited repo) where fix commands are written. */
export const FIX_COMMANDS_SUBDIR = join('.claude', 'commands', 'backbone');

/** Exposed for tests: every check id must have fix instructions. */
export function fixInstructionIds(): string[] {
  return Object.keys(FIX_INSTRUCTIONS);
}

/** Exposed for tests. */
export function checkIds(): string[] {
  return CHECKS.map((c) => c.id);
}

function fixCommandMarkdown(result: CheckResult): string {
  const instructions = FIX_INSTRUCTIONS[result.id];
  if (!instructions) {
    throw new Error(`No fix instructions defined for check "${result.id}"`);
  }
  return `---
description: "Fix backbone check: ${result.label}"
---

The \`backbone check\` audit found this repo failing the **${result.label}** requirement (check \`${result.id}\`, ${result.level}).${result.detail ? `\nReported detail: ${result.detail}.` : ''}

${instructions}

When you believe the fix is complete, verify it:

\`\`\`bash
npx @monkilabs/backbone check .
\`\`\`

Confirm the "${result.label}" line shows a pass. If it still fails, keep fixing — do not declare success while this check fails. Finally, summarize what you changed.
`;
}

export interface FixCommandsResult {
  /** Relative paths (from the audited repo) of command files written. */
  written: string[];
  /** Relative paths of stale command files removed because their check now passes. */
  removed: string[];
}

/**
 * Writes one Claude Code slash command per failing check into
 * `<targetDir>/.claude/commands/backbone/`, and removes commands for checks
 * that now pass. Running `/fix-<check>` in Claude Code applies the fix.
 */
export async function writeFixCommands(
  targetDir: string,
  report: CheckReport,
): Promise<FixCommandsResult> {
  const dir = join(targetDir, FIX_COMMANDS_SUBDIR);
  const written: string[] = [];
  const removed: string[] = [];
  for (const result of report.results) {
    const relative = join(FIX_COMMANDS_SUBDIR, `fix-${result.id}.md`);
    const file = join(targetDir, relative);
    if (!result.passed) {
      await mkdir(dir, { recursive: true });
      await writeFile(file, fixCommandMarkdown(result));
      written.push(relative);
    } else if (await exists(file)) {
      await rm(file);
      removed.push(relative);
    }
  }

  // Sweep commands left by an older backbone whose check has since been renamed
  // or dropped (e.g. `renovate` → `dependency-updates`). Without this they sit
  // in the repo forever telling the agent to fix something nothing checks.
  // Safe because this directory is backbone-owned: it only ever holds files
  // this function wrote.
  const live = new Set(report.results.map((r) => `fix-${r.id}.md`));
  for (const entry of await readdir(dir).catch(() => [])) {
    if (!entry.startsWith('fix-') || !entry.endsWith('.md') || live.has(entry)) continue;
    await rm(join(dir, entry));
    removed.push(join(FIX_COMMANDS_SUBDIR, entry));
  }

  return { written, removed };
}

export async function runChecks(targetDir: string): Promise<CheckReport> {
  const results: CheckResult[] = [];
  for (const check of CHECKS) {
    const { passed, detail } = await check.run(targetDir);
    results.push({ id: check.id, label: check.label, level: check.level, passed, detail });
  }
  return {
    targetDir,
    results,
    requiredFailed: results.filter((r) => r.level === 'required' && !r.passed).length,
    recommendedFailed: results.filter((r) => r.level === 'recommended' && !r.passed).length,
  };
}

export function formatReport(report: CheckReport): string {
  const lines: string[] = [`Backbone baseline — ${report.targetDir}`, ''];
  for (const level of ['required', 'recommended'] as const) {
    lines.push(level === 'required' ? 'Required:' : 'Recommended:');
    for (const result of report.results.filter((r) => r.level === level)) {
      const mark = result.passed ? '✔' : '✘';
      const suffix = !result.passed && result.detail ? ` — ${result.detail}` : '';
      lines.push(`  ${mark} ${result.label}${suffix}`);
    }
    lines.push('');
  }
  const requiredTotal = report.results.filter((r) => r.level === 'required').length;
  const recommendedTotal = report.results.length - requiredTotal;
  lines.push(
    `Required: ${requiredTotal - report.requiredFailed}/${requiredTotal} passed. ` +
      `Recommended: ${recommendedTotal - report.recommendedFailed}/${recommendedTotal} passed.`,
  );
  lines.push(
    report.requiredFailed === 0
      ? 'PASS — the repo meets the baseline.'
      : `FAIL — ${report.requiredFailed} required check(s) failed.`,
  );
  return lines.join('\n');
}

/** Runs `backbone check [path]`; returns the process exit code. */
export async function checkCommand(argv: string[]): Promise<number> {
  if (argv.includes('-h') || argv.includes('--help')) {
    console.log(CHECK_USAGE);
    return 0;
  }
  const fixCommands = argv.includes('--fix-commands');
  const extra = argv.filter((arg) => arg.startsWith('-') && arg !== '--fix-commands');
  if (extra.length > 0) {
    console.error(`Error: unknown option ${extra[0]}\n`);
    console.error(CHECK_USAGE);
    return 1;
  }
  const positionals = argv.filter((arg) => !arg.startsWith('-'));
  if (positionals.length > 1) {
    console.error(`Error: unexpected extra arguments: ${positionals.slice(1).join(' ')}\n`);
    console.error(CHECK_USAGE);
    return 1;
  }

  const targetDir = resolve(positionals[0] ?? '.');
  if (!(await exists(targetDir))) {
    console.error(`Error: directory not found: ${targetDir}`);
    return 1;
  }

  const report = await runChecks(targetDir);
  console.log(formatReport(report));

  const totalFailed = report.requiredFailed + report.recommendedFailed;
  if (fixCommands) {
    const { written, removed } = await writeFixCommands(targetDir, report);
    for (const file of written) console.log(`  wrote ${file}`);
    for (const file of removed) console.log(`  removed ${file} (check passes now)`);
    if (written.length > 0) {
      console.log(
        `\n${written.length} Claude fix command(s) ready. Open Claude Code in the repo and run the matching /fix-<check> command to have Claude apply each fix.`,
      );
    }
  } else if (totalFailed > 0) {
    console.log(
      '\nTip: re-run with --fix-commands to generate a Claude Code /fix-<check> command for each failing check.',
    );
  }

  return report.requiredFailed === 0 ? 0 : 1;
}
