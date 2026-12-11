import { afterEach, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { cleanUp, findStep, readTemplate, runStep, scratchDir } from './workflow-step.js';

// The release tagger runs once per push to main, tags that commit, and does
// nothing for a commit a tag already contains. On `pull_request: closed` a
// batch PR that merged other PRs' branches started one run per PR, on commits
// in the middle of the batch. These run the real tagging step against a real
// git history with a bare repository as origin.

const tag = readTemplate('ci/workflows/tag.yml');
const deploy = readTemplate('ci/workflows/deploy.yml');
const release = findStep(tag, 'Build release notes and create tag');

afterEach(cleanUp);

/** The `paths:` of a workflow's push trigger. */
function pushPaths(content: string): string[] {
  const block = content.split('\non:\n')[1]?.split(/\n {2}workflow_dispatch:/)[0] ?? '';
  return [...block.matchAll(/^ {6}- '([^']+)'$/gm)].map((m) => m[1]);
}

function repo() {
  const home = scratchDir('tag-home-');
  const origin = scratchDir('tag-origin-');
  const dir = scratchDir('tag-repo-');
  // Built from scratch, not copied from this process: a test started from a
  // git hook would otherwise hand GIT_DIR to every scratch `git` it runs.
  const git = (cwd: string, ...args: string[]) => {
    const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], {
      cwd,
      encoding: 'utf8',
      env: { PATH: process.env['PATH'] ?? '', HOME: home, GIT_CONFIG_NOSYSTEM: '1' },
    });
    if (r.status !== 0) throw new Error(r.stderr);
    return r.stdout.trim();
  };
  git(origin, 'init', '-q', '--bare');
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'remote', 'add', 'origin', origin);
  const commit = (subject: string) => {
    writeFileSync(path.join(dir, `${subject.replace(/\W+/g, '-')}.txt`), subject);
    git(dir, 'add', '-A');
    git(dir, 'commit', '-q', '-m', subject);
    return git(dir, 'rev-parse', 'HEAD');
  };
  /** Pushes main and its tags, and points origin/main at HEAD, as the job's "Fetch tags" step leaves it. */
  const sync = () => {
    git(dir, 'push', '-q', origin, 'main', '--tags');
    git(dir, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  };
  return { dir, home, git: (...args: string[]) => git(dir, ...args), commit, sync };
}

function runRelease(dir: string, home: string, env: Record<string, string> = {}) {
  return runStep(release, {
    cwd: dir,
    env: { HOME: home, RELEASE_TYPE: '', RELEASE_SUMMARY: '', TARGET_REF: 'HEAD', ...env },
  });
}

describe('trigger', () => {
  it('runs on a push to main, not on a closed pull request', () => {
    expect(tag).toMatch(/\non:\n {2}push:\n {4}branches:\n {6}- main\n/);
    const code = tag.split('\n').filter((l) => !l.trimStart().startsWith('#')).join('\n');
    expect(code).not.toContain('pull_request');
    expect(tag).not.toMatch(/\n {4}if:/);
  });

  it('tags the pushed commit', () => {
    expect(tag).toContain('          ref: ${{ inputs.ref || github.sha }}\n');
    expect(release.env['TARGET_REF']).toBe('${{ inputs.ref || github.sha }}');
  });

  // Production deploys only a commit Deploy Staging deployed (deploy-production.yml's
  // gate), so every push that cuts a release must also start a staging run for it.
  it('tags only pushes that Deploy Staging also deploys', () => {
    const deployed = pushPaths(deploy);
    expect(deployed.length).toBeGreaterThan(0);
    const tagged = pushPaths(tag);
    expect(tagged.length).toBeGreaterThan(0);
    expect(tagged.filter((p) => !deployed.includes(p))).toEqual([]);
  });

  it('keeps the manual dispatch with its ref, release type and summary', () => {
    for (const input of ['release_type', 'summary', 'ref']) expect(tag).toContain(`\n      ${input}:\n`);
    expect(release.env['RELEASE_TYPE']).toBe("${{ inputs.release_type || '' }}");
    expect(release.env['RELEASE_SUMMARY']).toBe("${{ inputs.summary || '' }}");
  });

  it('creates the draft release only when a tag was made', () => {
    expect(tag).toContain("      - name: Create GitHub draft release\n        if: steps.release.outputs.tag != ''\n");
  });
});

describe('tagging step', () => {
  it('tags a new commit with the next version', () => {
    const r0 = repo();
    r0.commit('fix: first');
    r0.git('tag', '-a', 'v1.2.3', '-m', 'v1.2.3');
    const head = r0.commit('fix: second');
    r0.sync();
    const r = runRelease(r0.dir, r0.home);
    expect(r.code).toBe(0);
    expect(r.outputs['tag']).toBe('v1.2.4');
    expect(r.outputs['target_sha']).toBe(head);
    expect(r0.git('rev-list', '-n1', 'v1.2.4')).toBe(head);
  });

  it('takes a dispatched release type and summary', () => {
    const r0 = repo();
    r0.commit('fix: first');
    r0.git('tag', '-a', 'v1.2.3', '-m', 'v1.2.3');
    const head = r0.commit('fix: second');
    r0.sync();
    const r = runRelease(r0.dir, r0.home, { RELEASE_TYPE: 'minor', RELEASE_SUMMARY: 'Spring release' });
    expect(r.code).toBe(0);
    expect(r.outputs['tag']).toBe('v1.3.0');
    expect(r0.git('rev-list', '-n1', 'v1.3.0')).toBe(head);
    expect(r0.git('tag', '-l', '--format=%(contents)', 'v1.3.0')).toContain('Spring release');
  });

  it('makes no tag for a commit a tag already points at, such as a re-run', () => {
    const r0 = repo();
    r0.commit('feat: one');
    r0.git('tag', '-a', 'v1.0.0', '-m', 'v1.0.0');
    r0.sync();
    const r = runRelease(r0.dir, r0.home);
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/::notice title=Already released::[0-9a-f]+ is already in v1\.0\.0; no new tag\./);
    expect(r.outputs).toEqual({});
    expect(r0.git('tag', '--list')).toBe('v1.0.0');
  });

  // A batch PR that merge-commits other PRs' branches: a run for one of those
  // commits, after the tag for main's tip, must not tag inside the batch.
  it('makes no tag for a commit inside a newer tag, such as a batch member', () => {
    const r0 = repo();
    r0.commit('fix: base');
    r0.git('tag', '-a', 'v7.10.0', '-m', 'v7.10.0');
    const member = r0.commit('fix(deps): one of the batch');
    r0.commit('Merge the batch');
    r0.git('tag', '-a', 'v7.10.1', '-m', 'v7.10.1');
    r0.sync();
    r0.git('checkout', '-q', member);
    const r = runRelease(r0.dir, r0.home);
    expect(r.code).toBe(0);
    expect(r.out).toContain('is already in v7.10.1; no new tag.');
    expect(r.outputs).toEqual({});
    expect(r0.git('tag', '--list').split('\n')).toEqual(['v7.10.0', 'v7.10.1']);
  });

  it('still refuses a commit off main', () => {
    const r0 = repo();
    r0.commit('fix: on main');
    r0.sync();
    r0.git('checkout', '-q', '-b', 'side');
    r0.commit('fix: off main');
    const r = runRelease(r0.dir, r0.home);
    expect(r.code).toBe(1);
    expect(r.out).toContain('is not on main history');
    expect(r0.git('tag', '--list')).toBe('');
  });
});
