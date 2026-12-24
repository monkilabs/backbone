import { describe, it, expect, vi } from 'vitest';

vi.mock('node:fs/promises', async () => {
  const { fs } = await import('memfs');
  return { ...fs.promises, default: fs.promises };
});

import { TOOLS, highestMajor } from '../../cli/check/tool-versions.js';
import { TEMPLATE_NODE_MAJOR, TEMPLATE_VERSIONS } from '../../cli/versions.js';
import { check, type Files } from './memory-repo.js';

const major = (id: string): number => TOOLS.find((tool) => tool.id === id)!.major;

describe('highestMajor', () => {
  it.each([
    ['^15.2.0', 15],
    ['~5.9', 5],
    ['24', 24],
    ['24.x', 24],
    ['v24.1.0', 24],
    ['=24.1.0', 24],
    ['16.0.0-beta.1', 16],
    ['<17', 16],
    ['<17.0.0', 16],
    ['<17.2.0', 17],
    ['<=17', 17],
    ['>=18 <23', 22],
    ['>= 18 < 23', 22],
    ['^18.0.0 || ^19.0.0', 19],
    ['18 - 20', 20],
    ['npm:next@^15.0.0', 15],
    ['>=18', Infinity],
    ['^18 || >=20', Infinity],
    ['*', Infinity],
    ['latest', Infinity],
  ])('reads %s as %s', (range, expected) => {
    expect(highestMajor(range)).toBe(expected);
  });

  it.each(['canary', 'lts/*', 'workspace:*', 'file:../next', 'github:vercel/next.js', '^18 || canary'])('finds no version in %s', (range) => {
    expect(highestMajor(range)).toBeUndefined();
  });
});

describe('version checks', () => {
  it('takes every major from the template versions', () => {
    expect(major('node')).toBe(TEMPLATE_NODE_MAJOR);
    expect(`^${major('next')}.0.0`).toBe(TEMPLATE_VERSIONS.next);
    for (const { id, major: wanted } of TOOLS) expect(wanted, id).toBeGreaterThan(0);
  });

  it('recommends an upgrade, and never requires it', async () => {
    const result = await check('version-next', { 'package.json': { dependencies: { next: '^14.2.0' } } });
    expect(result).toMatchObject({ level: 'recommended', passed: false, detail: '^14.2.0 in package.json' });
  });

  it.each([
    ['the same major', `^${major('next')}.0.0`],
    ['a newer one', `^${major('next') + 1}.0.0`],
    ['a range that lets it in', '>=14'],
  ])('is fine with %s', async (_case, range) => {
    const result = await check('version-next', { 'package.json': { dependencies: { next: range } } });
    expect(result.passed).toBe(true);
    expect(result.notApplicable).toBeUndefined();
  });

  it('names each old version once, with every package.json that asks for it', async () => {
    const result = await check('version-typescript', {
      'package.json': { devDependencies: { typescript: `^${major('typescript')}.0.0` } },
      'libs/a/package.json': { devDependencies: { typescript: '^4.9.0' } },
      'libs/b/package.json': { devDependencies: { typescript: '^4.9.0' } },
      'libs/c/package.json': { devDependencies: { typescript: '~3.9.0' } },
    });
    expect(result.detail).toBe('^4.9.0 in libs/a/package.json and libs/b/package.json, ~3.9.0 in libs/c/package.json');
  });

  it("doesn't apply to a tool the repo doesn't install, nor to one it names no version of", async () => {
    expect(await check('version-next', { 'package.json': {} })).toMatchObject({ passed: true, notApplicable: true });
    expect(await check('version-next', { 'package.json': { dependencies: { next: 'canary' } } })).toMatchObject({ notApplicable: true });
  });

  it('reads no package.json that was installed, built or put into a hidden folder', async () => {
    const old = { dependencies: { next: '^12.0.0' } };
    const result = await check('version-next', {
      'package.json': { dependencies: { next: `^${major('next')}.0.0` } },
      'node_modules/widget/package.json': old,
      'apps/web/dist/package.json': old,
      '.worktrees/other/package.json': old,
    });
    expect(result.passed).toBe(true);
  });

  it("leaves React alone in an Expo app, whose version Expo decides, but not in the app next to it", async () => {
    const files: Files = { 'apps/phone/package.json': { dependencies: { expo: '^52.0.0', react: '^18.3.0' } } };
    expect(await check('version-react', files)).toMatchObject({ notApplicable: true });
    files['apps/web/package.json'] = { dependencies: { react: '^18.3.0' } };
    expect((await check('version-react', files)).detail).toBe('^18.3.0 in apps/web/package.json');
  });
});

describe('version-node', () => {
  it.each<[string, Files, string]>([
    ['engines', { 'package.json': { engines: { node: '^20' } } }, '^20 in engines in package.json'],
    ['.nvmrc', { '.nvmrc': 'v20.1.0\n' }, 'v20.1.0 in .nvmrc'],
    ['.node-version', { '.node-version': '20\n' }, '20 in .node-version'],
    ['.tool-versions', { '.tool-versions': 'pnpm 9.0.0\nnodejs 20.1.0\n' }, '20.1.0 in .tool-versions'],
    ['a workflow', { '.github/workflows/ci.yml': "with:\n  node-version: '20'\n" }, '20 in .github/workflows/ci.yml'],
    ['a workflow in flow style', { '.github/workflows/ci.yml': 'with: { node-version: 20, cache: npm }' }, '20 in .github/workflows/ci.yml'],
    ['a composite action', { '.github/actions/setup/action.yml': 'node-version: 20.x' }, '20.x in .github/actions/setup/action.yml'],
    ['a Dockerfile', { 'apps/web/Dockerfile': 'FROM node:20-alpine@sha256:24ab AS builder\n' }, '20 in apps/web/Dockerfile'],
    ['a Dockerfile of another name', { 'docker/web.Dockerfile': 'FROM --platform=linux/amd64 docker.io/library/node:20\n' }, '20 in docker/web.Dockerfile'],
    ['a Dockerfile with an argument', { Dockerfile: 'ARG NODE_VERSION=20\nFROM node:${NODE_VERSION}-slim\n' }, '20 in Dockerfile'],
  ])('finds an old version in %s', async (_place, files, detail) => {
    expect(await check('version-node', files)).toMatchObject({ passed: false, detail });
  });

  it('fails when one place is behind the others', async () => {
    const result = await check('version-node', { '.nvmrc': `${TEMPLATE_NODE_MAJOR}`, Dockerfile: 'FROM node:22-alpine\n' });
    expect(result.detail).toBe('22 in Dockerfile');
  });

  it.each<[string, Files]>([
    ['a comment', { '.github/workflows/ci.yml': '# node-version: 18\n' }],
    ['an expression', { '.github/workflows/ci.yml': 'node-version: ${{ matrix.node }}\n' }],
    ['a name for whatever is current', { '.nvmrc': 'lts/*\n' }],
    ['a base image that is not Node', { Dockerfile: 'FROM nginx:1.27\n' }],
  ])('takes no version from %s', async (_place, files) => {
    expect(await check('version-node', files)).toMatchObject({ passed: true, notApplicable: true });
  });
});
