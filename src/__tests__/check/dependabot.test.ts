import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, it, expect, vi } from 'vitest';

vi.mock('node:fs/promises', async () => {
  const { fs } = await import('memfs');
  return { ...fs.promises, default: fs.promises };
});

import { check, type Files } from './memory-repo.js';

const installs = { dependencies: { zod: '^4.0.0' } };
const composite = 'runs:\n  using: composite\n  steps: []\n';

const npm = (where: string): string => `version: 2\nupdates:\n  - package-ecosystem: npm\n    ${where}\n`;
const actions = (where: string): string => `version: 2\nupdates:\n  - package-ecosystem: github-actions\n    ${where}\n`;
const coverage = (dependabot: string, files: Files) => check('dependabot-coverage', { '.github/dependabot.yml': dependabot, ...files });

describe('dependabot-coverage', () => {
  it('names a package folder that no entry updates', async () => {
    const files: Files = { 'package.json': installs, 'tools/report/package.json': installs };
    expect(await coverage(npm('directory: /'), files)).toMatchObject({
      level: 'recommended',
      passed: false,
      detail: 'no entry updates npm: /tools/report',
    });
  });

  it.each([
    ['an entry of its own', 'directory: /\n  - package-ecosystem: npm\n    directory: /tools/report'],
    ['a list', 'directories: [/, /tools/report]'],
    ['a list written without the slash', 'directories: ["/", "tools/report/"]'],
    ['a star', 'directories: [/, /tools/*]'],
    ['two stars', 'directories: ["**/*"]'],
  ])('accepts %s for it', async (_form, where) => {
    const files: Files = { 'package.json': installs, 'tools/report/package.json': installs };
    expect((await coverage(npm(where), files)).passed).toBe(true);
  });

  it('keeps one star inside one folder', async () => {
    const files: Files = { 'tools/reports/weekly/package.json': installs };
    expect((await coverage(npm('directories: [/tools/*]'), files)).passed).toBe(false);
  });

  it.each<[string, Files]>([
    ['npm', { 'package.json': { ...installs, workspaces: ['libs/*'] } }],
    ['Yarn', { 'package.json': { ...installs, workspaces: { packages: ['./libs/*'] } } }],
    ['pnpm', { 'package.json': installs, 'pnpm-workspace.yaml': 'packages:\n  - "libs/*"\n' }],
  ])('counts a workspace of %s as part of the root', async (_tool, root) => {
    expect((await coverage(npm('directory: /'), { ...root, 'libs/ui/package.json': installs })).passed).toBe(true);
    expect((await coverage(npm('directory: /'), { ...root, 'tools/report/package.json': installs })).passed).toBe(false);
  });

  it('asks nothing for a package.json that installs nothing', async () => {
    const files: Files = { 'package.json': installs, 'libs/ui/package.json': { type: 'module' } };
    expect((await coverage(npm('directory: /'), files)).passed).toBe(true);
  });

  it('names a composite action the workflow entry does not reach', async () => {
    const files: Files = { '.github/workflows/ci.yml': 'name: CI', '.github/actions/setup/action.yml': composite };
    expect((await coverage(actions('directory: /'), files)).detail).toBe('no entry updates github-actions: /.github/actions/setup');
    expect((await coverage(actions('directories: [/, /.github/actions/*]'), files)).passed).toBe(true);
  });

  it('asks nothing for an action without steps of other actions', async () => {
    const files: Files = { '.github/workflows/ci.yml': 'name: CI', '.github/actions/say/action.yml': 'runs:\n  using: node24\n  main: index.js\n' };
    expect((await coverage(actions('directory: /'), files)).passed).toBe(true);
  });

  it('does not let one ecosystem stand in for the other', async () => {
    const files: Files = { 'package.json': installs, '.github/workflows/ci.yml': 'name: CI' };
    expect((await coverage(npm('directory: /'), files)).detail).toBe('no entry updates github-actions: /');
    expect((await coverage(actions('directory: /'), files)).detail).toBe('no entry updates npm: /');
  });

  it.each([
    ['is not valid YAML', 'updates: [', /^\.github\/dependabot\.yml is not valid YAML/],
    ['lists no updates', 'version: 2', /has no `updates` list/],
  ])('fails when the file %s', async (_case, dependabot, detail) => {
    const result = await coverage(dependabot, { 'package.json': installs });
    expect(result.passed).toBe(false);
    expect(result.detail).toMatch(detail);
  });

  it('reads dependabot.yaml too', async () => {
    const files: Files = { 'package.json': installs, '.github/dependabot.yaml': npm('directory: /app') };
    expect((await check('dependabot-coverage', files)).detail).toBe('no entry updates npm: /');
  });

  it("doesn't apply where there is nothing to update", async () => {
    expect(await coverage(npm('directory: /'), { 'README.md': '# app' })).toMatchObject({ passed: true, notApplicable: true });
  });

  // dependency-updates asks for the file itself.
  it("doesn't apply without a Dependabot file", async () => {
    expect(await check('dependabot-coverage', { 'package.json': installs })).toMatchObject({ passed: true, notApplicable: true });
  });
});

describe('dependabot-groups', () => {
  const grouping = (rest: string) => check('dependabot-groups', { '.github/dependabot.yml': npm(`directory: /\n${rest}`) });

  it('names an entry without groups', async () => {
    expect(await grouping('')).toMatchObject({
      level: 'recommended',
      passed: false,
      detail: 'no group takes version updates: npm for /',
    });
  });

  it('does not count a group for security updates alone', async () => {
    expect((await grouping("    groups: { security: { applies-to: security-updates, patterns: ['*'] } }")).passed).toBe(false);
  });

  it.each([
    ['a group', '    groups: { all: { update-types: [minor, patch] } }'],
    ['a group that says it is for version updates', "    groups: { all: { applies-to: version-updates, patterns: ['*'] } }"],
    ['a group across ecosystems', "    patterns: ['*']\n    multi-ecosystem-group: monthly"],
  ])('accepts %s', async (_form, rest) => {
    expect((await grouping(rest)).passed).toBe(true);
  });

  // A Dockerfile has one or two base images; there is nothing to group.
  it('asks nothing of a docker entry', async () => {
    const dependabot = 'version: 2\nupdates:\n  - package-ecosystem: docker\n    directory: /\n';
    expect(await check('dependabot-groups', { '.github/dependabot.yml': dependabot })).toMatchObject({ notApplicable: true });
  });
});

it("passes the preset's own dependabot.yml", async () => {
  const preset = readFileSync(fileURLToPath(new URL('../../../templates/ci/dependabot.yml', import.meta.url)), 'utf8');
  const files: Files = {
    'package.json': installs,
    '.github/dependabot.yml': preset,
    '.github/workflows/ci.yml': 'name: CI',
    '.github/actions/setup/action.yml': composite,
  };
  for (const id of ['dependabot-coverage', 'dependabot-groups']) expect(await check(id, files), id).toMatchObject({ passed: true });
});
