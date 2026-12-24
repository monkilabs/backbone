import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parse } from 'yaml';
import { cleanUp, findStep, runStep, scratchDir } from './workflow-step.js';

// packages.yml checks and publishes whatever is under packages/. Its steps that
// decide something run here as GitHub runs them, in a scratch repository, with
// the real scripts/packages.mjs, git and npm; only the npm registry is a fake.

const REPO = fileURLToPath(new URL('../..', import.meta.url));
const WORKFLOW = '.github/workflows/packages.yml';
const workflow = readFileSync(path.join(REPO, WORKFLOW), 'utf8');
const SCRIPT = 'scripts/packages.mjs';

// Several git and npm processes in one test.
vi.setConfig({ testTimeout: 60_000 });
afterEach(cleanUp);

type Files = Record<string, string | object | null>;

/** A repository with this in its first commit, and the script. */
function repository(first: Files) {
  const dir = scratchDir('packages repo ');
  const env = { PATH: process.env['PATH'] ?? '', HOME: scratchDir('packages-home-'), GIT_CONFIG_NOSYSTEM: '1' };
  const git = (...args: string[]) => {
    const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], {
      cwd: dir,
      encoding: 'utf8',
      env,
    });
    if (r.status !== 0) throw new Error(r.stderr);
    return r.stdout.trim();
  };
  const commit = (files: Files) => {
    for (const [file, content] of Object.entries(files)) {
      const target = path.join(dir, file);
      if (content === null) {
        rmSync(target, { recursive: true });
        continue;
      }
      mkdirSync(path.dirname(target), { recursive: true });
      writeFileSync(target, typeof content === 'string' ? content : JSON.stringify(content));
    }
    git('add', '-A');
    git('commit', '-q', '--allow-empty', '-m', 'x');
  };
  mkdirSync(path.join(dir, 'scripts'));
  copyFileSync(path.join(REPO, SCRIPT), path.join(dir, SCRIPT));
  git('init', '-q', '-b', 'main');
  commit({ '.gitignore': 'node_modules\ndist\n', 'packages/README.md': 'the packages', ...first });
  return { dir, git, commit };
}

/** A package npm can install, build and pack without a network. */
function npmPackage(name: string, version = '1.0.0', extra: object = {}): Files {
  const dir = `packages/${name}`;
  return {
    [`${dir}/package.json`]: { name: `@demo/${name}`, version, files: ['dist/', 'data/'], scripts: { build: 'node build.cjs' }, ...extra },
    [`${dir}/package-lock.json`]: { name: `@demo/${name}`, version, lockfileVersion: 3, packages: { '': { name: `@demo/${name}`, version } } },
    // A compiler: comments and tests do not reach what it writes.
    [`${dir}/build.cjs`]:
      "const fs = require('fs'); fs.rmSync('dist', { recursive: true, force: true }); fs.mkdirSync('dist'); fs.writeFileSync('dist/index.js', fs.readFileSync('src/index.js', 'utf8').replace(/^\\/\\/.*\\n/gm, ''));",
    [`${dir}/src/index.js`]: '// a comment\nmodule.exports = 1;\n',
    [`${dir}/src/__tests__/index.test.js`]: 'a test',
    [`${dir}/data/list.txt`]: 'a.example\n',
    [`${dir}/README.md`]: 'about it',
  };
}

/** An npm that answers `npm view` from this table: the versions, or an error code. */
function registry(versions: Record<string, string[] | string>, log = '/dev/null'): string {
  return `#!${process.execPath}
const [command, name] = process.argv.slice(2);
require('fs').appendFileSync(${JSON.stringify(log)}, process.argv.slice(2).join(' ') + ' in ' + require('path').basename(process.cwd()) + '\\n');
if (command === 'whoami') console.log('someone');
if (command !== 'view') process.exit(0);
const known = ${JSON.stringify(versions)}[name] ?? 'E404';
// One version is a string, not a list.
if (Array.isArray(known)) console.log(JSON.stringify(known.length === 1 ? known[0] : known));
else { console.log(known && JSON.stringify({ error: { code: known } })); process.exit(1); }
`;
}

describe('Choose the packages', () => {
  const step = findStep(workflow, 'Choose the packages');
  const three = { ...npmPackage('alpha'), ...npmPackage('beta'), ...npmPackage('gamma') };

  function plan(event: string, change: Files, npm?: Record<string, string[] | string>) {
    const { dir, git, commit } = repository({ ...three, [WORKFLOW]: 'the workflow' });
    const base = git('rev-parse', 'HEAD');
    commit(change);
    // Without a table, a question to npm fails the test.
    const fakes = { npm: npm ? registry(npm) : '#!/bin/sh\nexit 1\n' };
    const r = runStep(step, { cwd: dir, fakes, env: { BASE: base, GITHUB_EVENT_NAME: event, GITHUB_ACTIONS: 'true' } });
    const list = (name: string) => (r.outputs[name] === undefined ? undefined : (JSON.parse(r.outputs[name]) as string[]));
    return { ...r, check: list('check'), publish: list('publish') };
  }

  it.each<[string, Files, string[]]>([
    ['one package', { 'packages/beta/src/index.js': '2' }, ['beta']],
    ['two packages', { 'packages/beta/src/index.js': '2', 'packages/gamma/README.md': '2' }, ['beta', 'gamma']],
    ['a new package', npmPackage('delta'), ['delta']],
    ['a file that moved from one package to another', { 'packages/alpha/data/list.txt': null, 'packages/beta/data/moved.txt': 'a.example\n' }, ['alpha', 'beta']],
    ['a package it deletes', { 'packages/beta': null }, []],
    ['the page about all packages', { 'packages/README.md': '2' }, []],
    ['this workflow', { [WORKFLOW]: '2' }, ['alpha', 'beta', 'gamma']],
  ])('checks, on a pull request, what it touches: %s', (_what, change, expected) => {
    const r = plan('pull_request', change);
    expect(r.code, r.out).toBe(0);
    expect(r.check).toEqual(expected);
    expect(r.publish).toEqual([]);
  });

  it('publishes, on main, each version npm lacks, and checks it with what the push touches', () => {
    const r = plan('push', { 'packages/alpha/README.md': '2' }, {
      '@demo/alpha': ['0.9.0', '1.0.0'],
      '@demo/beta': ['0.8.0', '0.9.0'],
      '@demo/gamma': ['1.0.0'],
    });
    expect(r.code, r.out).toBe(0);
    expect(r.publish).toEqual(['beta']);
    expect(r.check).toEqual(['alpha', 'beta']);
    expect(r.out).not.toContain('::warning::');
  });

  it('leaves the first version of a new package to a person, and publishes the others', () => {
    const r = plan('push', npmPackage('delta'), { '@demo/alpha': ['1.0.0'], '@demo/beta': ['0.9.0'], '@demo/gamma': ['1.0.0'] });
    expect(r.code, r.out).toBe(0);
    expect(r.publish).toEqual(['beta']);
    expect(r.check).toEqual(['beta', 'delta']);
    expect(r.out).toContain('::warning::@demo/delta is not on npm yet');
  });

  it('checks every package in a run by hand', () => {
    const everything = { '@demo/alpha': ['1.0.0'], '@demo/beta': ['1.0.0'], '@demo/gamma': ['1.0.0'] };
    const r = plan('workflow_dispatch', {}, everything);
    expect(r.check).toEqual(['alpha', 'beta', 'gamma']);
    expect(r.publish).toEqual([]);
  });

  it.each([
    ['an unreachable registry', 'ECONNREFUSED'],
    ['no answer at all', ''],
  ])('fails on %s', (_what, answer) => {
    const r = plan('push', {}, { '@demo/alpha': answer });
    expect(r.code).not.toBe(0);
    expect(r.out).toContain('::error::npm did not say which versions of @demo/alpha exist');
    expect(r.outputs).toEqual({});
  });
});

describe('Require a new version for a change to what it ships', () => {
  const step = findStep(workflow, 'Require a new version for a change to what it ships');

  function pullRequest(before: Files, after: Files, name = 'alpha') {
    const { dir, git, commit } = repository(before);
    commit(after);
    const r = runStep(step, { cwd: path.join(dir, 'packages', name), env: { PACKAGE: name, BASE: 'HEAD^1', GITHUB_ACTIONS: 'true' } });
    // The base was built in a worktree of its own, which is gone again.
    expect(git('worktree', 'list').split('\n')).toHaveLength(1);
    return r;
  }

  it.each<[string, Files, string]>([
    ['a change to a source it is built from', { 'packages/alpha/src/index.js': 'module.exports = 2;\n' }, '(dist/index.js)'],
    ['a change to a file it ships as it is', { 'packages/alpha/data/list.txt': 'b.example\n' }, '(data/list.txt)'],
    ['a file it no longer ships', { 'packages/alpha/data': null }, '(data/list.txt)'],
    ['a change to how it is loaded', { ...npmPackage('alpha', '1.0.0', { exports: './dist/index.js' }) }, '(package.json)'],
  ])('refuses %s under the old version', (_what, after, files) => {
    const r = pullRequest(npmPackage('alpha'), after);
    expect(r.code).toBe(1);
    expect(r.out).toContain('::error file=packages/alpha/package.json::This changes what @demo/alpha ships');
    expect(r.out).toContain(files);
    expect(r.out).toContain('its version is still 1.0.0');
  });

  it('passes the same change with a new version', () => {
    const r = pullRequest(npmPackage('alpha'), { ...npmPackage('alpha', '1.0.1'), 'packages/alpha/src/index.js': 'module.exports = 2;\n' });
    expect(r.code, r.out).toBe(0);
    expect(r.out).toContain('1.0.0 before, 1.0.1 now');
  });

  it('passes a change no app would get: tests, comments, documents, scripts, dependency updates', () => {
    const manifest = npmPackage('alpha')['packages/alpha/package.json'] as { scripts: object };
    const r = pullRequest(npmPackage('alpha'), {
      'packages/alpha/src/__tests__/index.test.js': 'another test',
      'packages/alpha/src/index.js': '// a better comment\nmodule.exports = 1;\n',
      'packages/alpha/README.md': 'more about it',
      'packages/alpha/LICENSE': 'MIT',
      'packages/alpha/package.json': { ...manifest, scripts: { ...manifest.scripts, test: 'true' }, dependencies: {}, devDependencies: {} },
    });
    expect(r.code, r.out).toBe(0);
    expect(r.out).toContain('ships what it shipped before');
  });

  it('passes a new package, and one the pull request does not touch', () => {
    const added = pullRequest(npmPackage('alpha'), npmPackage('beta'), 'beta');
    expect(added.code, added.out).toBe(0);
    expect(added.out).toContain('@demo/beta is new, at 1.0.0');
    const untouched = pullRequest(npmPackage('alpha'), { 'packages/README.md': '2' });
    expect(untouched.code, untouched.out).toBe(0);
    expect(untouched.out).toContain('did not change');
  });
});

describe('publish-new, run by hand', () => {
  function publishNew(answer: string, { dirty = false, npm = { '@demo/alpha': ['1.0.0'] } as Record<string, string[] | string> } = {}) {
    const { dir, git, commit } = repository({ ...npmPackage('alpha'), ...npmPackage('beta'), ...npmPackage('gamma') });
    const origin = scratchDir('packages-origin-');
    git('init', '-q', '--bare', origin);
    git('remote', 'add', 'origin', origin);
    git('push', '-q', 'origin', 'main');
    if (dirty) commit({ 'packages/beta/src/index.js': 'not merged' });
    const bin = scratchDir('packages-bin-');
    const log = path.join(bin, 'log');
    writeFileSync(log, '');
    writeFileSync(path.join(bin, 'npm'), registry(npm, log), { mode: 0o755 });
    const r = spawnSync(process.execPath, [SCRIPT, 'publish-new'], {
      cwd: dir,
      input: `${answer}\n`,
      encoding: 'utf8',
      env: { PATH: `${bin}:${process.env['PATH'] ?? ''}`, HOME: bin, GIT_CONFIG_NOSYSTEM: '1' },
    });
    const calls = readFileSync(log, 'utf8').split('\n').filter((line) => line && !line.startsWith('view') && !line.startsWith('whoami'));
    return { code: r.status, out: r.stdout + r.stderr, calls };
  }

  it('tests and publishes what npm has never seen, and says how to let the workflow do the rest', () => {
    const r = publishNew('yes');
    expect(r.code, r.out).toBe(0);
    expect(r.calls).toEqual(
      ['beta', 'gamma'].flatMap((name) => [`ci --no-audit --no-fund in ${name}`, `test in ${name}`, `publish --access public in ${name}`]),
    );
    expect(r.out).toContain('trust github @demo/gamma --repository monkilabs/backbone --file packages.yml --allow-publish');
  });

  it('publishes nothing without a yes, from a commit that is not merged, or when there is nothing new', () => {
    expect(publishNew('y')).toMatchObject({ code: 0, calls: [], out: expect.stringContaining('Nothing was published') });
    expect(publishNew('yes', { dirty: true })).toMatchObject({ code: 1, calls: [], out: expect.stringContaining('Publish from main as merged') });
    const all = { '@demo/alpha': ['1.0.0'], '@demo/beta': ['1.0.0'], '@demo/gamma': ['0.9.0'] };
    expect(publishNew('yes', { npm: all })).toMatchObject({ code: 0, calls: [], out: expect.stringContaining('npm has every package') });
  });
});

describe('the workflow', () => {
  const { jobs } = parse(workflow) as { jobs: Record<string, { permissions?: object }> };

  it('gives the right to publish to the publish job alone', () => {
    expect(Object.keys(jobs).filter((job) => JSON.stringify(jobs[job]!.permissions ?? {}).includes('id-token'))).toEqual(['publish']);
  });

  it('names no package', () => {
    for (const name of readdirSync(path.join(REPO, 'packages'))) expect(workflow).not.toContain(`packages/${name}/`);
  });
});

// What the workflow counts on, and packages/README.md asks for.
describe.each(readdirSync(path.join(REPO, 'packages')).filter((name) => existsSync(path.join(REPO, 'packages', name, 'package.json'))))(
  'packages/%s',
  (name) => {
    const read = (file: string) => readFileSync(path.join(REPO, 'packages', name, file), 'utf8');
    const manifest = JSON.parse(read('package.json')) as Record<string, unknown> & { scripts: Record<string, string>; version: string };

    it('has what the workflow and npm need', () => {
      expect(manifest).toMatchObject({
        name: `@monkilabs/${name}`,
        license: 'MIT',
        files: expect.any(Array),
        publishConfig: { access: 'public' },
        // npm refuses a trusted publish from another repository than this names.
        repository: { url: 'git+https://github.com/monkilabs/backbone.git', directory: `packages/${name}` },
      });
      expect(Object.keys(manifest.scripts)).toEqual(expect.arrayContaining(['build', 'typecheck', 'test', 'prepublishOnly']));
      expect(read('LICENSE')).toContain('MIT License');
    });

    it('has the same version in its lockfile', () => {
      const lock = JSON.parse(read('package-lock.json')) as { version: string; packages: Record<string, { version: string }> };
      expect([lock.version, lock.packages['']?.version]).toEqual([manifest.version, manifest.version]);
    });

    it('is on the page about all packages', () => {
      expect(readFileSync(path.join(REPO, 'packages/README.md'), 'utf8')).toContain(`](${name}/README.md)`);
    });
  },
);
