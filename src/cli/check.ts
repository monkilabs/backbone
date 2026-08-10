import { readFile, readdir, stat } from 'node:fs/promises';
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

export const CHECK_USAGE = `Usage: backbone check [path]

Audit an existing repo against the minimal MonkiLabs requirements (derived
from the monkilabs preset). Path defaults to the current directory.

Required checks must pass for a repo to meet the baseline; recommended
checks flag golden-path conveniences worth adopting.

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
    id: 'mcp-config',
    label: 'Agent tooling config (.mcp.json)',
    level: 'recommended',
    async run(dir) {
      return (await exists(join(dir, '.mcp.json')))
        ? { passed: true }
        : { passed: false, detail: '.mcp.json not found' };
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
    id: 'renovate',
    label: 'Renovate dependency updates',
    level: 'recommended',
    async run(dir) {
      const found =
        (await exists(join(dir, 'renovate.json'))) ||
        (await exists(join(dir, '.github', 'renovate.json')));
      return found
        ? { passed: true }
        : { passed: false, detail: 'no renovate.json found' };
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
  const lines: string[] = [`Minimal MonkiLabs requirements — ${report.targetDir}`, ''];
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
      ? 'PASS — the repo meets the minimal MonkiLabs requirements.'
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
  const extra = argv.filter((arg) => arg.startsWith('-'));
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
  return report.requiredFailed === 0 ? 0 : 1;
}
