// Runs the guard that generated Nx repos ship (templates/nx/scripts/nx-scope.ts)
// against fakes of git and Nx. This repository does not install Nx, so the
// tests that load the real Nx run in the repositories that carry the same
// file; Scaffold Smoke runs the script in a fresh workspace.
import { describe, expect, it, vi } from 'vitest';
import {
  decideScope,
  type Git,
  type Graph,
  mergeBase,
  nxArgv,
  type NxApi,
  nxScope,
  parseRefs,
  readLockFileChange,
} from '../../templates/nx/scripts/nx-scope';

// A graph in Nx's shape: two projects, and packages that reach them directly,
// through another package (@next/env both ways), or not at all.
const graph: Graph = {
  nodes: { web: {}, scripts: {} },
  externalNodes: {
    'npm:next': { name: 'npm:next', data: { packageName: 'next', version: '16.5.0' } },
    'npm:@next/env': {
      name: 'npm:@next/env',
      data: { packageName: '@next/env', version: 'https://registry.npmjs.org/@next/env/-/env-16.5.0.tgz' },
    },
    'npm:typescript': {
      name: 'npm:typescript',
      data: { packageName: 'typescript', version: 'https://registry.npmjs.org/typescript/-/typescript-5.9.3.tgz' },
    },
    'npm:@types/react': { name: 'npm:@types/react', data: { packageName: '@types/react', version: '19.2.0' } },
    'npm:critters': { name: 'npm:critters', data: { packageName: 'critters', version: 'file:../critters' } },
    'npm:jest': { name: 'npm:jest', data: { packageName: 'jest' } },
  },
  dependencies: {
    web: [{ target: 'npm:next' }, { target: 'npm:@next/env' }, { target: 'npm:@types/react' }],
    scripts: [{ target: 'npm:typescript' }],
    'npm:next': [{ target: 'npm:@next/env' }],
    'npm:@next/env': [],
  },
};

const changed = (...externals: string[]) => ({ externals, changedExternalTypes: [], projects: [] });

describe('decideScope', () => {
  it('leaves nx affected alone when the lockfile did not change', () => {
    expect(decideScope(null, graph)).toEqual({ scope: 'affected', reason: 'the lockfile did not change' });
  });

  it('runs everything when Nx could not name the changed packages', () => {
    expect(decideScope({ externals: [], changedExternalTypes: ['npm'], projects: [] }, graph).scope).toBe('all');
    // nx.json no longer "auto": Nx names projects, not packages
    expect(decideScope({ externals: [], changedExternalTypes: [], projects: ['web'] }, graph).scope).toBe('all');
  });

  it('leaves nx affected alone when the lockfile changed but no package did', () => {
    expect(decideScope(changed(), graph).scope).toBe('affected');
  });

  it('trusts Nx with a package a project reaches, directly or through another package', () => {
    expect(decideScope(changed('npm:next'), graph)).toEqual({
      scope: 'affected',
      reason: '1 changed package(s), each used by a project: next@16.5.0',
    });
    expect(decideScope(changed('npm:@next/env'), graph)).toEqual({
      scope: 'affected',
      reason: '1 changed package(s), each used by a project: @next/env@16.5.0',
    });
  });

  it('runs everything for root tooling, even when a project reaches it', () => {
    expect(decideScope(changed('npm:next', 'npm:typescript'), graph)).toEqual({
      scope: 'all',
      reason: 'root tooling changed: typescript@5.9.3',
    });
    expect(decideScope(changed('npm:@types/react'), graph).scope).toBe('all');
    // no version recorded, and a package the graph does not hold
    expect(decideScope(changed('npm:jest', 'npm:eslint-plugin-react'), graph).reason).toBe(
      'root tooling changed: eslint-plugin-react, jest',
    );
  });

  it('runs everything for a package no project reaches', () => {
    expect(decideScope(changed('npm:next', 'npm:critters'), graph)).toEqual({
      scope: 'all',
      reason: 'changed packages no project uses: critters',
    });
  });

  it('runs everything for a package only other unused packages reach, however many ways', () => {
    const diamond: Graph = {
      nodes: { web: {} },
      dependencies: {
        'npm:b': [{ target: 'npm:a' }],
        'npm:c': [{ target: 'npm:a' }],
        'npm:d': [{ target: 'npm:b' }, { target: 'npm:c' }],
      },
    };
    expect(decideScope(changed('npm:a'), diamond).scope).toBe('all');
  });

  it('names at most eight packages', () => {
    const many: Graph = { nodes: {}, dependencies: {} };
    const names = Array.from({ length: 10 }, (_, i) => `npm:pkg-${i}`);
    expect(decideScope(changed(...names), many).reason).toBe(
      'changed packages no project uses: pkg-0, pkg-1, pkg-2, pkg-3, pkg-4, pkg-5, pkg-6, pkg-7 and 2 more',
    );
  });
});

describe('nxArgv', () => {
  const args = ['--target=lint', '--base=origin/main', '--head=HEAD', '--parallel=2'];

  it('passes everything to nx affected', () => {
    expect(nxArgv('affected', args)).toEqual(['affected', ...args]);
  });

  it('runs every project without the base and head, which run-many does not take', () => {
    expect(nxArgv('all', args)).toEqual(['run-many', '--all', '--target=lint', '--parallel=2']);
  });
});

describe('parseRefs', () => {
  it('defaults to origin/main and HEAD', () => {
    expect(parseRefs(['--target=lint'], {})).toEqual({ base: 'origin/main', head: 'HEAD' });
  });

  it('takes NX_BASE and NX_HEAD, as Nx does, when no flag names them', () => {
    const env = { NX_BASE: 'abc', NX_HEAD: 'def' };
    expect(parseRefs(['--target=lint'], env)).toEqual({ base: 'abc', head: 'def' });
    expect(parseRefs(['--base=ghi'], env)).toEqual({ base: 'ghi', head: 'def' });
  });

  it('reads --base= and --head=', () => {
    expect(parseRefs(['--base=abc', '--head=def'])).toEqual({ base: 'abc', head: 'def' });
  });

  it('refuses a ref given as a separate argument, which run-many would receive', () => {
    expect(() => parseRefs(['--base', 'origin/main'])).toThrow('--base=<ref>');
  });
});

/** A git that answers from a table of `args.join(' ')`, and fails otherwise. */
function fakeGit(answers: Record<string, string>): Git & { calls: string[] } {
  const calls: string[] = [];
  const git = (args: readonly string[]) => {
    const key = args.join(' ');
    calls.push(key);
    if (key in answers) return answers[key];
    throw new Error(`git ${key}: not in the table`);
  };
  return Object.assign(git, { calls });
}

describe('mergeBase', () => {
  it('asks the real git by default', () => {
    expect(mergeBase('HEAD', 'HEAD')).toMatch(/^[0-9a-f]{40}$/);
  });

  it('takes the merge base, as Nx does', () => {
    expect(mergeBase('origin/main', 'HEAD', fakeGit({ 'merge-base origin/main HEAD': 'abc\n' }))).toBe('abc');
  });

  it('falls back to the fork point, then to base itself in a shallow clone', () => {
    expect(
      mergeBase('origin/main', 'HEAD', fakeGit({ 'merge-base --fork-point origin/main HEAD': 'def\n' })),
    ).toBe('def');
    expect(mergeBase('origin/main', 'HEAD', fakeGit({}))).toBe('origin/main');
  });
});

describe('readLockFileChange', () => {
  const shallow = {
    'cat-file -e HEAD:package-lock.json': '',
    'diff --name-only --no-renames origin/main HEAD -- package-lock.json': 'package-lock.json\n',
    'show origin/main:package-lock.json': 'base',
    'show HEAD:package-lock.json': 'head',
  };

  it('reads both revisions of a changed lockfile', () => {
    expect(readLockFileChange('origin/main', 'HEAD', fakeGit(shallow))).toEqual({
      file: 'package-lock.json',
      baseContent: 'base',
      headContent: 'head',
    });
  });

  it('reads the base revision at the merge base', () => {
    const git = fakeGit({
      'merge-base origin/main HEAD': 'abc',
      'cat-file -e HEAD:yarn.lock': '',
      'diff --name-only --no-renames abc HEAD -- yarn.lock': 'yarn.lock\n',
      'show abc:yarn.lock': 'base',
      'show HEAD:yarn.lock': 'head',
    });
    expect(readLockFileChange('origin/main', 'HEAD', git)).toEqual({ file: 'yarn.lock', baseContent: 'base', headContent: 'head' });
  });

  it('is null when the lockfile did not change', () => {
    const git = fakeGit({ ...shallow, 'diff --name-only --no-renames origin/main HEAD -- package-lock.json': '' });
    expect(readLockFileChange('origin/main', 'HEAD', git)).toBeNull();
  });

  it('asks the real git by default', () => {
    expect(readLockFileChange('HEAD', 'HEAD')).toBeNull();
  });

  it('throws when head has no lockfile', () => {
    expect(() => readLockFileChange('origin/main', 'HEAD', fakeGit({}))).toThrow('no lockfile at HEAD');
  });
});

describe('nxScope', () => {
  const changedLock = {
    'cat-file -e HEAD:package-lock.json': '',
    'diff --name-only --no-renames origin/main HEAD -- package-lock.json': 'package-lock.json\n',
    'show origin/main:package-lock.json': 'base',
    'show HEAD:package-lock.json': 'head',
  };
  const fakeNx = (answer: Partial<NxApi>) => async (): Promise<NxApi> => ({
    graph: async () => graph,
    lockFileDependencyChanges: () => changed(),
    ...answer,
  });

  it('does not load Nx when the lockfile did not change', async () => {
    const git = fakeGit({ ...changedLock, 'diff --name-only --no-renames origin/main HEAD -- package-lock.json': '' });
    const nx = vi.fn();
    await expect(nxScope('origin/main', 'HEAD', { git, nx })).resolves.toEqual({
      scope: 'affected',
      reason: 'the lockfile did not change',
    });
    expect(nx).not.toHaveBeenCalled();
  });

  it('decides on the packages Nx names', async () => {
    const lockFileDependencyChanges = vi.fn(() => changed('npm:typescript'));
    const decision = await nxScope('origin/main', 'HEAD', { git: fakeGit(changedLock), nx: fakeNx({ lockFileDependencyChanges }) });
    expect(decision.scope).toBe('all');
    expect(lockFileDependencyChanges).toHaveBeenCalledWith('package-lock.json', 'base', 'head', graph);
  });

  it('runs everything when git or Nx fails', async () => {
    await expect(nxScope('origin/main', 'HEAD', { git: fakeGit({}) })).resolves.toEqual({
      scope: 'all',
      reason: 'could not tell what the change affects (no lockfile at HEAD (looked for package-lock.json, yarn.lock, pnpm-lock.yaml, bun.lock)), so everything runs',
    });
    const broken = fakeNx({ graph: () => Promise.reject(new Error('graph failed\nstack')) });
    await expect(nxScope('origin/main', 'HEAD', { git: fakeGit(changedLock), nx: broken })).resolves.toEqual({
      scope: 'all',
      reason: 'could not tell what the change affects (graph failed), so everything runs',
    });
    const thrown = fakeNx({ graph: () => Promise.reject('daemon gone') });
    await expect(nxScope('origin/main', 'HEAD', { git: fakeGit(changedLock), nx: thrown })).resolves.toEqual({
      scope: 'all',
      reason: 'could not tell what the change affects (daemon gone), so everything runs',
    });
  });

  it('asks the real git, and loads no Nx, when nothing changed', async () => {
    await expect(nxScope('HEAD', 'HEAD')).resolves.toEqual({ scope: 'affected', reason: 'the lockfile did not change' });
  });
});
