import { readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { CONFIG_FILE, ConfigError, parseProfiles, readConfig, type Layout } from './check/config.js';
import { checkCoverage, checkGroups, workspacePatterns, type DependabotVerdict } from './check/dependabot.js';
import { findDrift, formatDrift, reportAsJson } from './check/drift.js';
import { writeFixCommands } from './check/fix-commands.js';
import { detectProfiles, type Profile } from './check/profiles.js';
import { exists, readIfExists, readRepo, type Repo } from './check/repo.js';
import { formatReport, type CheckLevel, type CheckReport, type CheckResult } from './check/report.js';
import { findSharedSpecs } from './check/shared-specs.js';
import { TOOLS, compareVersion, describePins, type Tool } from './check/tool-versions.js';

export const CHECK_USAGE = `Usage: backbone check [path] [options]

Audit an existing repo against the baseline the fullstack preset meets. Path
defaults to the current directory. It reads files and nothing else: no network,
no installed packages.

Required checks must pass for a repo to meet the baseline; recommended
checks flag golden-path conveniences worth adopting.

A repo that holds one package on purpose says so in <path>/backbone.json, and
the checks for a monorepo don't apply to it: { "layout": "single-package" }.
\`backbone light\` writes that file, the CI workflow and the rest.

Options:
  --app            For the CI of an app that has settled in: every check counts,
                   the recommended ones too, except those with a written reason
                   in <path>/backbone.json:
                     { "exceptions": [{ "check": "env-docs", "reason": "…" }] }
                   An exception without a reason, for a check that passes or for
                   one that doesn't exist fails the run as well.
  --profile <list> The parts the repo has: web, mobile, convex, supabase, joined
                   by commas. A check for other parts doesn't apply. Default:
                   "profiles" in backbone.json, or else what the repo shows.
  --json           Print the report as JSON.
  --fix-commands   For every failing check, write a Claude Code slash command
                   into <path>/.claude/commands/backbone/fix-<check>.md.
                   Open Claude Code in that repo and run /fix-<check> to have
                   Claude apply the fix. Commands for checks that now pass are
                   cleaned up on the next --fix-commands run.
  -h, --help       Show this help

Exit codes:
  0  all required checks pass. With --app: every check that applies passes or
     has a written exception, and backbone.json holds nothing out of date.
  1  anything else, a wrong option or an unreadable backbone.json included.
`;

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
  /** Only for repos with one of these parts. */
  profiles?: readonly Profile[];
  /** Asks for a monorepo, so it says nothing about a repo declared to hold one package. */
  monorepoOnly?: true;
  run(dir: string, repo: Repo): Promise<Verdict>;
}

type Verdict = Pick<CheckResult, 'passed' | 'notApplicable' | 'detail'>;

const notApplicable = (why: string): Verdict => ({ passed: true, notApplicable: true, detail: `${why} — not applicable` });

function versionCheck(tool: Tool): CheckDefinition {
  return {
    id: `version-${tool.id}`,
    label: `${tool.name} ${tool.major} or newer`,
    level: 'recommended',
    profiles: tool.profiles,
    async run(_dir, repo) {
      const verdict = await compareVersion(repo, tool);
      if (verdict.state === 'unused') return notApplicable(tool.package ? `no ${tool.package} in a package.json` : 'no version pinned');
      return verdict.state === 'current' ? { passed: true } : { passed: false, detail: describePins(verdict.pins) };
    },
  };
}

const dependabotVerdict = (verdict: DependabotVerdict): Verdict => verdict ?? notApplicable('nothing for dependabot.yml to say here');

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
    monorepoOnly: true,
    async run(dir) {
      const found = await firstExisting(dir, ['nx.json', 'turbo.json']);
      return found
        ? { passed: true }
        : { passed: false, detail: `neither nx.json nor turbo.json found. One package on purpose? Write { "layout": "single-package" } into ${CONFIG_FILE}` };
    },
  },
  {
    id: 'apps-dir',
    label: 'apps/ directory with at least one app',
    level: 'required',
    monorepoOnly: true,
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
    monorepoOnly: true,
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
        return notApplicable('not an Nx workspace');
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
    profiles: ['web', 'mobile'],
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
    id: 'dependabot-coverage',
    label: 'Dependabot reaches every package and composite action',
    level: 'recommended',
    run: async (_dir, repo) => dependabotVerdict(await checkCoverage(repo)),
  },
  {
    id: 'dependabot-groups',
    label: 'Dependabot groups its version updates',
    level: 'recommended',
    run: async (_dir, repo) => dependabotVerdict(await checkGroups(repo)),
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
  ...TOOLS.map(versionCheck),
];

/** Exposed for tests. */
export function checkIds(): string[] {
  return CHECKS.map((c) => c.id);
}

export interface CheckOptions {
  /** What the repo is, when it isn't left to its files. */
  profiles?: { names: Profile[]; from: string };
  layout?: Layout;
}

/** What makes a repo a monorepo, or undefined: then it can be declared to hold one package. */
export async function monorepoSign(targetDir: string, repo: Repo): Promise<string | undefined> {
  const tool = await firstExisting(targetDir, ['nx.json', 'turbo.json']);
  if (tool) return tool;
  const patterns = await workspacePatterns(repo);
  return patterns.length > 0 ? `the workspaces ${patterns.join(', ')}` : undefined;
}

/** With no profile known, no check is left out: a repo this can't place still gets the whole audit. */
const appliesTo = (check: CheckDefinition, profiles: readonly Profile[]): boolean =>
  !check.profiles || profiles.length === 0 || check.profiles.some((profile) => profiles.includes(profile));

export async function runChecks(targetDir: string, options: CheckOptions = {}): Promise<CheckReport> {
  const repo = await readRepo(targetDir);
  const { names: profiles, from: profilesFrom } = options.profiles ?? { names: detectProfiles(repo), from: 'found in the repo' };
  const results: CheckResult[] = [];
  const verdictOf = async (check: CheckDefinition): Promise<Verdict> => {
    if (check.monorepoOnly && options.layout === 'single-package') return notApplicable(`for a monorepo, and ${CONFIG_FILE} says this repo is one package`);
    if (!appliesTo(check, profiles)) return notApplicable(`for ${check.profiles!.join(' and ')}, and this repo is ${profiles.join(', ')}`);
    return check.run(targetDir, repo);
  };
  for (const check of CHECKS) {
    const { id, label, level } = check;
    results.push({ id, label, level, ...(await verdictOf(check)) });
  }
  return {
    targetDir,
    profiles,
    profilesFrom,
    ...(options.layout !== undefined && { layout: options.layout }),
    results,
    sharedSpecs: await findSharedSpecs(repo),
    requiredFailed: results.filter((r) => r.level === 'required' && !r.passed).length,
    recommendedFailed: results.filter((r) => r.level === 'recommended' && !r.passed).length,
  };
}

function parseCheckArgs(argv: string[]) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      app: { type: 'boolean', default: false },
      profile: { type: 'string' },
      json: { type: 'boolean', default: false },
      'fix-commands': { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
  if (positionals.length > 1) throw new Error(`unexpected extra arguments: ${positionals.slice(1).join(' ')}`);
  return { ...values, path: positionals[0] ?? '.' };
}

/** Runs `backbone check [path]`; returns the process exit code. */
export async function checkCommand(argv: string[]): Promise<number> {
  let args: ReturnType<typeof parseCheckArgs>;
  try {
    args = parseCheckArgs(argv);
  } catch (error) {
    console.error(`Error: ${error instanceof Error ? error.message : String(error)}\n`);
    console.error(CHECK_USAGE);
    return 1;
  }
  if (args.help) {
    console.log(CHECK_USAGE);
    return 0;
  }

  const targetDir = resolve(args.path);
  if (!(await exists(targetDir))) {
    console.error(`Error: directory not found: ${targetDir}`);
    return 1;
  }

  let config: Awaited<ReturnType<typeof readConfig>>;
  let profiles: CheckOptions['profiles'];
  try {
    config = await readConfig(targetDir);
    if (args.profile !== undefined) profiles = { names: parseProfiles(args.profile.split(',').map((name) => name.trim()), '--profile'), from: '--profile' };
    else if (config.profiles) profiles = { names: config.profiles, from: CONFIG_FILE };
    if (config.layout) {
      const sign = await monorepoSign(targetDir, await readRepo(targetDir));
      if (sign) throw new ConfigError(`${CONFIG_FILE} says this repo is one package, but it has ${sign}. Delete \`layout\`.`);
    }
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    console.error(`Error: ${error.message}`);
    return 1;
  }

  const report = await runChecks(targetDir, { profiles, layout: config.layout });
  const drift = args.app ? findDrift(report, config) : undefined;
  const passed = drift ? drift.passed : report.requiredFailed === 0;

  // A written exception is an answer: nothing is left to fix there.
  const settled = new Set(drift?.excepted.map(({ result }) => result.id));
  const toFix = { ...report, results: report.results.map((result) => (settled.has(result.id) ? { ...result, passed: true } : result)) };
  const fixCommands = args['fix-commands'] ? await writeFixCommands(targetDir, toFix) : undefined;

  if (args.json) {
    console.log(JSON.stringify(reportAsJson(report, passed, drift, fixCommands), null, 2));
    return passed ? 0 : 1;
  }

  console.log(drift ? formatDrift(report, drift) : formatReport(report));
  if (fixCommands) {
    const { written, removed } = fixCommands;
    for (const file of written) console.log(`  wrote ${file}`);
    for (const file of removed) console.log(`  removed ${file} (check passes now)`);
    if (written.length > 0) {
      console.log(
        `\n${written.length} Claude fix command(s) ready. Open Claude Code in the repo and run the matching /fix-<check> command to have Claude apply each fix.`,
      );
    }
  } else if (toFix.results.some((result) => !result.passed)) {
    console.log(
      '\nTip: re-run with --fix-commands to generate a Claude Code /fix-<check> command for each failing check.',
    );
  }
  return passed ? 0 : 1;
}
