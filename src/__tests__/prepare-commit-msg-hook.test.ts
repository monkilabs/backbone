import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, chmodSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { create } from '../cli/create.js';
import { PRESETS } from '../cli/types.js';

vi.mock('@clack/prompts', () => ({
  spinner: () => ({ start: () => undefined, stop: () => undefined }),
  log: { error: () => undefined, success: () => undefined, warn: () => undefined },
}));

/*
 * The hook that names the AI session in a commit. Real git runs it here, in a
 * throwaway repository, because which commits git calls it for, and with which
 * message, is half of what can go wrong.
 */
const HOOK = resolve(dirname(fileURLToPath(import.meta.url)), '../../templates/nx/.githooks/prepare-commit-msg');
const CLAUDE = { CLAUDE_CODE_SESSION_ID: '11111111-2222-3333-4444-555555555555', AI_AGENT: 'claude-code_2-1-355_agent' };
const OTHER = { ...CLAUDE, CLAUDE_CODE_SESSION_ID: '99999999-8888-7777-6666-555555555555' };

let scratch: string;
let repo: string;
beforeEach(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'backbone-session-'));
  repo = join(scratch, 'repo');
  mkdirSync(join(repo, '.githooks'), { recursive: true });
  copyFileSync(HOOK, join(repo, '.githooks/prepare-commit-msg'));
  chmodSync(join(repo, '.githooks/prepare-commit-msg'), 0o755);
  git({}, 'init', '-q', '-b', 'main');
  git({}, 'config', 'core.hooksPath', '.githooks');
});
afterEach(async () => {
  await rm(scratch, { recursive: true, force: true });
});

/** Only these variables: the session running the tests, or a git hook around them, must not leak in. */
const run = (env: Record<string, string>, args: string[]) =>
  spawnSync('git', args, {
    cwd: repo,
    encoding: 'utf8',
    env: {
      PATH: process.env['PATH'] ?? '', HOME: scratch, GIT_CONFIG_NOSYSTEM: '1', GIT_EDITOR: 'true',
      GIT_AUTHOR_NAME: 'A', GIT_AUTHOR_EMAIL: 'a@example.com', GIT_COMMITTER_NAME: 'A', GIT_COMMITTER_EMAIL: 'a@example.com',
      ...env,
    },
  });
function git(env: Record<string, string>, ...args: string[]): string {
  const r = run(env, args);
  expect(r.status, `git ${args.join(' ')}\n${r.stderr}`).toBe(0);
  return r.stdout;
}
const commit = (env: Record<string, string>, message: string, file = 'a.txt') => {
  writeFileSync(join(repo, file), message);
  git({}, 'add', file);
  git(env, 'commit', '-q', '-m', message);
};
const trailers = (key: string, ref = 'HEAD') =>
  git({}, 'log', '-1', `--format=%(trailers:key=${key},valueonly)`, ref).split('\n').filter(Boolean);

describe('templates/nx/.githooks/prepare-commit-msg', () => {
  it('names the session and the tool, in one block with the trailers already there', () => {
    commit(CLAUDE, 'feat: one\n\nWhy.\n\nCo-Authored-By: Model <noreply@example.com>');

    expect(git({}, 'log', '-1', '--format=%B').trim()).toMatch(
      /^feat: one\n\nWhy\.\n\nCo-Authored-By: Model <noreply@example\.com>\nAI-Session: [0-9a-f]{12}\nAI-Tool: claude-code@2\.1\.355$/,
    );
  });

  it('keeps one id through a session, another for the next one, and never the raw id', () => {
    commit(CLAUDE, 'feat: one');
    commit(CLAUDE, 'feat: two');
    commit(OTHER, 'feat: three');

    expect(trailers('AI-Session', 'HEAD~1')).toEqual(trailers('AI-Session', 'HEAD~2'));
    expect(trailers('AI-Session')).not.toEqual(trailers('AI-Session', 'HEAD~1'));
    expect(git({}, 'log', '--format=%B')).not.toContain('11111111');
  });

  it('leaves a commit made by a person alone', () => {
    commit({}, 'feat: by hand');

    expect(git({}, 'log', '-1', '--format=%B').trim()).toBe('feat: by hand');
  });

  it('tells a subagent that names itself from its session, and from the same name in another', () => {
    commit(CLAUDE, 'feat: code');
    commit({ ...CLAUDE, AI_SESSION: 'tests' }, 'test: tests');
    commit({ ...OTHER, AI_SESSION: 'tests' }, 'test: more tests');

    const ids = ['HEAD', 'HEAD~1', 'HEAD~2'].flatMap((ref) => trailers('AI-Session', ref));
    expect(new Set(ids).size).toBe(3);
  });

  it('names a session given by hand, for a tool this hook does not know', () => {
    commit({ AI_SESSION: 'abc', AI_AGENT: 'other tool' }, 'feat: one');

    expect(trailers('AI-Session')).toHaveLength(1);
    expect(trailers('AI-Tool')).toEqual(['other tool']);
  });

  it('writes its lines with --no-verify too', () => {
    writeFileSync(join(repo, 'a.txt'), 'a');
    git({}, 'add', 'a.txt');
    git(CLAUDE, 'commit', '-q', '--no-verify', '-m', 'feat: one');

    expect(trailers('AI-Session')).toHaveLength(1);
  });

  it('adds nothing when a session amends its own commit, and a second id when another does', () => {
    commit(CLAUDE, 'feat: one');
    const own = trailers('AI-Session');
    git(CLAUDE, 'commit', '-q', '--amend', '--no-edit');
    expect(trailers('AI-Session')).toEqual(own);

    git(OTHER, 'commit', '-q', '--amend', '--no-edit');
    expect(trailers('AI-Session')).toHaveLength(2);
    expect(trailers('AI-Session')[0]).toBe(own[0]);
  });

  it('does not claim the commit a cherry-pick carries over, but does claim a revert', () => {
    commit({}, 'feat: base');
    git({}, 'checkout', '-q', '-b', 'side');
    commit({}, 'feat: side', 'b.txt');
    git({}, 'checkout', '-q', 'main');
    commit({}, 'feat: main', 'c.txt');

    git(CLAUDE, 'cherry-pick', 'side');
    expect(git({}, 'log', '-1', '--format=%s').trim()).toBe('feat: side');
    expect(trailers('AI-Session')).toEqual([]);

    git(CLAUDE, 'revert', '--no-edit', 'HEAD');
    expect(trailers('AI-Session')).toHaveLength(1);
  });

  it('does not claim the commits a rebase replays, not even one it stopped at', () => {
    commit({}, 'feat: base');
    git({}, 'checkout', '-q', '-b', 'side');
    commit({}, 'feat: side');
    git({}, 'checkout', '-q', 'main');
    commit({}, 'feat: main');
    git({}, 'checkout', '-q', 'side');

    expect(run(CLAUDE, ['rebase', 'main']).status).not.toBe(0);
    writeFileSync(join(repo, 'a.txt'), 'both');
    git({}, 'add', 'a.txt');
    git(CLAUDE, 'rebase', '--continue');

    expect(git({}, 'log', '-1', '--format=%s').trim()).toBe('feat: side');
    expect(trailers('AI-Session')).toEqual([]);
  });

  it('leaves an empty message empty, so the commit is still aborted', () => {
    writeFileSync(join(repo, 'a.txt'), 'a');
    git({}, 'add', 'a.txt');

    const r = run(CLAUDE, ['commit']);

    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain('empty commit message');
  });

  // git skips a hook that is not executable without failing the commit.
  it('is executable in a scaffold', async () => {
    const cwd = process.cwd();
    process.chdir(scratch);
    try {
      await create({ ...structuredClone(PRESETS.fullstack), projectName: 'app', preset: 'fullstack' });
    } finally {
      process.chdir(cwd);
    }

    expect(statSync(join(scratch, 'app/.githooks/prepare-commit-msg')).mode & 0o111).toBe(0o111);
  });
});
