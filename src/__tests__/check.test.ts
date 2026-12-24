import { describe, it, expect, beforeEach, vi } from 'vitest';
import { vol } from 'memfs';

vi.mock('node:fs', async () => {
  const { fs } = await import('memfs');
  return { ...fs, default: fs };
});
vi.mock('node:fs/promises', async () => {
  const { fs } = await import('memfs');
  return { ...fs.promises, default: fs.promises };
});

import { runChecks, checkCommand, checkIds } from '../cli/check.js';
import { writeFixCommands, fixInstructionIds, FIX_COMMANDS_SUBDIR } from '../cli/check/fix-commands.js';
import { formatReport } from '../cli/check/report.js';

const DIR = '/repo';

const DEPENDABOT = `version: 2
updates:
  - package-ecosystem: npm
    directory: /
    groups: { minor-and-patch: { update-types: [minor, patch] } }
  - package-ecosystem: github-actions
    directory: /
    groups: { actions: { patterns: ['*'] } }
`;

/** A repo that passes every required and recommended check. */
function compliantRepo(): Record<string, string> {
  return {
    [`${DIR}/package.json`]: JSON.stringify({
      name: 'my-app',
      scripts: { lint: 'nx run-many -t lint', test: 'nx run-many -t test', build: 'nx build web' },
      devDependencies: { '@nx/jest': '21.0.0' },
    }),
    [`${DIR}/nx.json`]: '{}',
    [`${DIR}/apps/web/project.json`]: '{}',
    [`${DIR}/apps/web-e2e/project.json`]: '{}',
    [`${DIR}/packages/ui/project.json`]: '{}',
    [`${DIR}/tsconfig.base.json`]: '{}',
    [`${DIR}/eslint.config.mjs`]: `rules: { '@nx/enforce-module-boundaries': ['error'] }`,
    [`${DIR}/.github/workflows/ci.yml`]: 'name: CI',
    [`${DIR}/.github/workflows/deploy.yml`]: 'name: Deploy',
    [`${DIR}/jest.preset.cjs`]: 'module.exports = {};',
    [`${DIR}/README.md`]: '# my-app',
    [`${DIR}/.gitignore`]: 'node_modules\n.env\n.env.local\n',
    [`${DIR}/.env.d/README.md`]: 'env docs',
    [`${DIR}/docs/index.md`]: 'docs',
    [`${DIR}/.opencastle/config.json`]: '{}',
    [`${DIR}/manifest.yaml`]: 'manifesto: "0.1"\n',
    [`${DIR}/.githooks/pre-push`]: '#!/bin/sh',
    [`${DIR}/.github/dependabot.yml`]: DEPENDABOT,
    [`${DIR}/coverage-baseline.json`]: '{}',
  };
}

function resultById(results: Awaited<ReturnType<typeof runChecks>>['results'], id: string) {
  const result = results.find((r) => r.id === id);
  if (!result) throw new Error(`no check with id ${id}`);
  return result;
}

beforeEach(() => {
  vol.reset();
});

describe('runChecks', () => {
  it('passes everything on a fully compliant repo', async () => {
    vol.fromJSON(compliantRepo());
    const report = await runChecks(DIR);
    expect(report.requiredFailed).toBe(0);
    expect(report.recommendedFailed).toBe(0);
    expect(report.results.every((r) => r.passed)).toBe(true);
  });

  it('fails everything on an empty directory', async () => {
    vol.fromJSON({ [`${DIR}/.keep`]: '' });
    const report = await runChecks(DIR);
    // module-boundaries is not applicable without nx.json, so it passes.
    const failedIds = report.results.filter((r) => !r.passed).map((r) => r.id);
    expect(failedIds).toContain('package-json');
    expect(failedIds).toContain('monorepo-config');
    expect(failedIds).not.toContain('module-boundaries');
    expect(report.requiredFailed).toBeGreaterThan(0);
  });

  it('reports missing package.json scripts by name', async () => {
    const files = compliantRepo();
    files[`${DIR}/package.json`] = JSON.stringify({ scripts: { lint: 'x' } });
    vol.fromJSON(files);
    const report = await runChecks(DIR);
    const result = resultById(report.results, 'package-json');
    expect(result.passed).toBe(false);
    expect(result.detail).toContain('test');
    expect(result.detail).toContain('build');
  });

  it('flags invalid package.json JSON', async () => {
    const files = compliantRepo();
    files[`${DIR}/package.json`] = 'not json';
    vol.fromJSON(files);
    const report = await runChecks(DIR);
    expect(resultById(report.results, 'package-json').passed).toBe(false);
  });

  it('accepts turbo.json as the monorepo config', async () => {
    const files = compliantRepo();
    vol.fromJSON(files);
    vol.unlinkSync(`${DIR}/nx.json`);
    vol.writeFileSync(`${DIR}/turbo.json`, '{}');
    const report = await runChecks(DIR);
    expect(resultById(report.results, 'monorepo-config').passed).toBe(true);
  });

  it('requires the module-boundary rule only for Nx workspaces', async () => {
    const files = compliantRepo();
    files[`${DIR}/eslint.config.mjs`] = 'export default [];';
    vol.fromJSON(files);
    const nxReport = await runChecks(DIR);
    expect(resultById(nxReport.results, 'module-boundaries').passed).toBe(false);

    vol.unlinkSync(`${DIR}/nx.json`);
    vol.writeFileSync(`${DIR}/turbo.json`, '{}');
    const turboReport = await runChecks(DIR);
    const result = resultById(turboReport.results, 'module-boundaries');
    expect(result.passed).toBe(true);
    expect(result.detail).toContain('not applicable');
  });

  it('fails apps/packages checks when the directories are empty', async () => {
    const files = compliantRepo();
    vol.fromJSON(files);
    vol.rmSync(`${DIR}/packages`, { recursive: true });
    const report = await runChecks(DIR);
    expect(resultById(report.results, 'packages-dir').passed).toBe(false);
    expect(resultById(report.results, 'apps-dir').passed).toBe(true);
  });

  it('accepts a devDependency on vitest when no test config file exists', async () => {
    const files = compliantRepo();
    vol.fromJSON(files);
    vol.unlinkSync(`${DIR}/jest.preset.cjs`);
    vol.writeFileSync(
      `${DIR}/package.json`,
      JSON.stringify({
        scripts: { lint: 'x', test: 'x', build: 'x' },
        devDependencies: { vitest: '4.0.0' },
      }),
    );
    const report = await runChecks(DIR);
    expect(resultById(report.results, 'unit-tests').passed).toBe(true);
  });

  it('detects e2e via a root Playwright config when no *-e2e app exists', async () => {
    const files = compliantRepo();
    vol.fromJSON(files);
    vol.rmSync(`${DIR}/apps/web-e2e`, { recursive: true });
    let report = await runChecks(DIR);
    expect(resultById(report.results, 'e2e-tests').passed).toBe(false);

    vol.writeFileSync(`${DIR}/playwright.config.ts`, 'export default {};');
    report = await runChecks(DIR);
    expect(resultById(report.results, 'e2e-tests').passed).toBe(true);
  });

  it('fails gitignore-env when .gitignore does not cover .env files', async () => {
    const files = compliantRepo();
    files[`${DIR}/.gitignore`] = 'node_modules\ndist\n';
    vol.fromJSON(files);
    const report = await runChecks(DIR);
    expect(resultById(report.results, 'gitignore-env').passed).toBe(false);
  });

  it('accepts .env.example for env docs and .husky for hooks', async () => {
    const files = compliantRepo();
    vol.fromJSON(files);
    vol.rmSync(`${DIR}/.env.d`, { recursive: true });
    vol.rmSync(`${DIR}/.githooks`, { recursive: true });
    vol.writeFileSync(`${DIR}/.env.example`, 'FOO=');
    vol.mkdirSync(`${DIR}/.husky`, { recursive: true });
    vol.writeFileSync(`${DIR}/.husky/pre-push`, '#!/bin/sh');
    const report = await runChecks(DIR);
    expect(resultById(report.results, 'env-docs').passed).toBe(true);
    expect(resultById(report.results, 'git-hooks').passed).toBe(true);
  });

  it('takes either .opencastle/ or a .mcp.json of the repo\'s own as the agent layer', async () => {
    vol.fromJSON(compliantRepo());
    vol.rmSync(`${DIR}/.opencastle`, { recursive: true });
    expect(resultById((await runChecks(DIR)).results, 'agent-layer').passed).toBe(false);
    vol.writeFileSync(`${DIR}/.mcp.json`, '{}');
    expect(resultById((await runChecks(DIR)).results, 'agent-layer').passed).toBe(true);
  });

  it('wants a manifest.yaml that names a manifesto version', async () => {
    vol.fromJSON(compliantRepo());
    vol.writeFileSync(`${DIR}/manifest.yaml`, '# manifesto: "0.1"\nmanifesto:\nlanguage: typescript\n');
    const result = resultById((await runChecks(DIR)).results, 'manifest');
    expect(result.passed).toBe(false);
    expect(result.detail).toContain('names no `manifesto` version');
  });

  // A repo that hasn't migrated yet is covered, not unprotected — but where
  // the Renovate app is not installed, nothing in the repo shows it.
  it('passes dependency-updates on a legacy renovate.json, with a migration note', async () => {
    const files = compliantRepo();
    vol.fromJSON(files);
    vol.unlinkSync(`${DIR}/.github/dependabot.yml`);
    vol.writeFileSync(`${DIR}/renovate.json`, '{}');
    const result = resultById((await runChecks(DIR)).results, 'dependency-updates');
    expect(result.passed).toBe(true);
    expect(result.detail).toContain('dependabot.yml');
  });

  it('treats recommended failures as non-blocking', async () => {
    const files = compliantRepo();
    vol.fromJSON(files);
    vol.unlinkSync(`${DIR}/manifest.yaml`);
    vol.unlinkSync(`${DIR}/.github/dependabot.yml`);
    const report = await runChecks(DIR);
    expect(report.requiredFailed).toBe(0);
    expect(report.recommendedFailed).toBe(2);
  });
});

describe('formatReport', () => {
  it('renders PASS with per-level tallies when required checks pass', async () => {
    vol.fromJSON(compliantRepo());
    const output = formatReport(await runChecks(DIR));
    expect(output).toContain('Required:');
    expect(output).toContain('Recommended:');
    expect(output).toContain('PASS — the repo meets the baseline.');
  });

  it('renders FAIL with failure details', async () => {
    vol.fromJSON({ [`${DIR}/.keep`]: '' });
    const output = formatReport(await runChecks(DIR));
    expect(output).toMatch(/FAIL — \d+ required check\(s\) failed\./);
    expect(output).toContain('package.json not found');
  });
});

describe('writeFixCommands', () => {
  it('has fix instructions for every check', () => {
    expect(fixInstructionIds().sort()).toEqual(checkIds().sort());
  });

  it('writes a command file per failing check with frontmatter and verify step', async () => {
    vol.fromJSON({ [`${DIR}/.keep`]: '' });
    const report = await runChecks(DIR);
    const { written, removed } = await writeFixCommands(DIR, report);
    expect(removed).toEqual([]);
    expect(written.length).toBe(report.requiredFailed + report.recommendedFailed);

    const ciCommand = String(
      vol.readFileSync(`${DIR}/${FIX_COMMANDS_SUBDIR}/fix-ci-workflow.md`),
    );
    expect(ciCommand).toMatch(/^---\ndescription: /);
    expect(ciCommand).toContain('ci.yml');
    expect(ciCommand).toContain('npx @monkilabs/backbone check .');
    expect(ciCommand).not.toContain('undefined');
  });

  // The fix command tells an agent to match the preset, so it has to say what
  // the preset's dependabot.yml does, not what it used to.
  it("describes the preset's Dependabot schedule in the dependency-updates command", async () => {
    const real = await vi.importActual<typeof import('node:fs')>('node:fs');
    const { fileURLToPath } = await import('node:url');
    const preset = real.readFileSync(fileURLToPath(new URL('../../templates/ci/dependabot.yml', import.meta.url)), 'utf8');
    vol.fromJSON({ [`${DIR}/.keep`]: '' });
    await writeFixCommands(DIR, await runChecks(DIR));
    const command = String(vol.readFileSync(`${DIR}/${FIX_COMMANDS_SUBDIR}/fix-dependency-updates.md`));
    expect(command).not.toMatch(/weekly/i);
    for (const setting of ['interval: cron', 'default-days: 5']) {
      expect(command, setting).toContain(setting);
      expect(preset, setting).toContain(setting);
    }
    expect(command).toContain('directories: [/, /.github/actions/*]');
    expect(preset).toMatch(/directories:\n\s+- \/\n\s+- \/\.github\/actions\/\*\n/);
  });

  it('writes nothing for a compliant repo and removes stale commands', async () => {
    vol.fromJSON(compliantRepo());
    vol.mkdirSync(`${DIR}/${FIX_COMMANDS_SUBDIR}`, { recursive: true });
    vol.writeFileSync(`${DIR}/${FIX_COMMANDS_SUBDIR}/fix-dependency-updates.md`, 'stale');
    const report = await runChecks(DIR);
    const { written, removed } = await writeFixCommands(DIR, report);
    expect(written).toEqual([]);
    expect(removed).toEqual([`${FIX_COMMANDS_SUBDIR}/fix-dependency-updates.md`]);
    expect(vol.existsSync(`${DIR}/${FIX_COMMANDS_SUBDIR}/fix-dependency-updates.md`)).toBe(false);
  });

  // A check that has been renamed or dropped since the repo last ran
  // --fix-commands leaves a command file no id matches; it must still go.
  it('sweeps orphaned commands from checks that no longer exist', async () => {
    vol.fromJSON(compliantRepo());
    vol.mkdirSync(`${DIR}/${FIX_COMMANDS_SUBDIR}`, { recursive: true });
    vol.writeFileSync(`${DIR}/${FIX_COMMANDS_SUBDIR}/fix-renovate.md`, 'stale — check was renamed');
    const report = await runChecks(DIR);
    const { removed } = await writeFixCommands(DIR, report);
    expect(removed).toContain(`${FIX_COMMANDS_SUBDIR}/fix-renovate.md`);
    expect(vol.existsSync(`${DIR}/${FIX_COMMANDS_SUBDIR}/fix-renovate.md`)).toBe(false);
  });

  it('is triggered by the --fix-commands flag on checkCommand', async () => {
    vol.fromJSON({ [`${DIR}/.keep`]: '' });
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    expect(await checkCommand([DIR, '--fix-commands'])).toBe(1);
    expect(vol.existsSync(`${DIR}/${FIX_COMMANDS_SUBDIR}/fix-readme.md`)).toBe(true);
    const output = log.mock.calls.map((c) => String(c[0])).join('\n');
    expect(output).toContain('fix command(s) ready');
    log.mockRestore();
  });

  it('prints the --fix-commands tip when checks fail without the flag', async () => {
    vol.fromJSON({ [`${DIR}/.keep`]: '' });
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    await checkCommand([DIR]);
    const output = log.mock.calls.map((c) => String(c[0])).join('\n');
    expect(output).toContain('--fix-commands');
    log.mockRestore();
  });
});

describe('checkCommand', () => {
  it('returns 0 for a compliant repo and 1 for a failing one', async () => {
    vol.fromJSON(compliantRepo());
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    expect(await checkCommand([DIR])).toBe(0);

    vol.reset();
    vol.fromJSON({ [`${DIR}/.keep`]: '' });
    expect(await checkCommand([DIR])).toBe(1);
    log.mockRestore();
  });

  it('returns 1 for a missing directory', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await checkCommand(['/does-not-exist'])).toBe(1);
    error.mockRestore();
  });

  it('prints usage for --help and rejects unknown options', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await checkCommand(['--help'])).toBe(0);
    expect(log.mock.calls.some((c) => String(c[0]).includes('backbone check'))).toBe(true);
    expect(await checkCommand(['--bogus'])).toBe(1);
    log.mockRestore();
    error.mockRestore();
  });
});
