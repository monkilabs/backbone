import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, chmodSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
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

  it.each([
    ['an empty message', [], []],
    ['an empty message with the diff below it', ['commit.verbose', 'true'], []],
    ['an empty message with another comment character', ['core.commentChar', ';'], []],
    ['a template left as it is', ['commit.template', '.template'], []],
    ['an empty -m with the diff below it', ['commit.verbose', 'true'], ['-e', '-m', '']],
  ])('does not complete a commit that git aborts: %s', (_name, config, args) => {
    writeFileSync(join(repo, '.template'), 'What and why\n');
    if (config.length > 0) git({}, 'config', ...config);
    writeFileSync(join(repo, 'a.txt'), 'a');
    git({}, 'add', 'a.txt');

    expect(run(CLAUDE, ['commit', ...args]).status).not.toBe(0);
    expect(run({}, ['rev-parse', '--verify', '-q', 'HEAD']).status).not.toBe(0);
  });

  it.each([
    ['a line of dashes', 'feat: x\n\na\n\n---\n\nb'],
    ['a last line that looks like a comment', 'feat: x\n\nThis closes\n#123 and #124'],
    ['non-ASCII text', 'feat: žluťoučký kůň\n\nPříliš — ano'],
  ])('puts the trailers last, where git and unit-record read them, after %s', (_name, message) => {
    commit(CLAUDE, message);

    const body = git({}, 'log', '-1', '--format=%B').trim();
    expect(body.startsWith(`${message}\n\nAI-Session: `)).toBe(true);
    expect(body).toMatch(/\nAI-Session: [0-9a-f]{12}\nAI-Tool: claude-code@2\.1\.355$/);
  });

  it('writes above the diff that `commit -v` shows', () => {
    writeFileSync(join(repo, 'a.txt'), 'a');
    git({}, 'add', 'a.txt');
    git(CLAUDE, 'commit', '-q', '-v', '-e', '-m', 'feat: one');

    expect(trailers('AI-Session')).toHaveLength(1);
    expect(git({}, 'log', '-1', '--format=%B')).not.toContain('diff --git');
  });

  // An agent that never wants an editor sets GIT_EDITOR=: itself, and the hook cannot tell that from git.
  it('writes above the diff when the caller set the editor to nothing', () => {
    commit({}, 'feat: one');
    git({}, 'config', 'commit.verbose', 'true');
    git({ ...CLAUDE, GIT_EDITOR: ':' }, 'commit', '-q', '--amend');

    expect(trailers('AI-Session')).toHaveLength(1);
    expect(git({}, 'log', '-1', '--format=%B')).not.toContain('diff --git');
  });

  it.each(['strip', 'whitespace'])('leaves a subject under a comment line whole with --cleanup=%s', (mode) => {
    writeFileSync(join(repo, 'message'), '# hint\n\nfeat: x\n');
    writeFileSync(join(repo, 'a.txt'), 'a');
    git({}, 'add', 'a.txt');
    git(CLAUDE, 'commit', '-q', `--cleanup=${mode}`, '-F', 'message');

    expect(git({}, 'log', '-1', '--format=%B').trim()).toBe(mode === 'strip' ? 'feat: x' : '# hint\n\nfeat: x');
  });

  it.each(['amend', 'reword'])('leaves the subject of a --fixup=%s: whole', (kind) => {
    commit({}, 'feat: base');
    commit({}, 'feat: person', 'b.txt');
    writeFileSync(join(repo, 'b.txt'), 'changed');
    if (kind === 'amend') git({}, 'add', 'b.txt');
    git(CLAUDE, 'commit', '-q', `--fixup=${kind}:HEAD`);
    git({ ...CLAUDE, GIT_SEQUENCE_EDITOR: 'true' }, 'rebase', '-q', '-i', '--autosquash', '--autostash', 'HEAD~2');

    expect(git({}, 'log', '-1', '--format=%B').trim()).toBe('feat: person');
  });

  it('commits without the trailers when it fails, and says so', () => {
    const bin = join(scratch, 'bin');
    mkdirSync(bin);
    const real = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
    writeFileSync(join(bin, 'git'), `#!/bin/sh\nfor a in "$@"; do [ "$a" != interpret-trailers ] || exit 9; done\nexec "${real}" "$@"\n`);
    chmodSync(join(bin, 'git'), 0o755);
    // git puts its own folder first in a hook's PATH, so the hook calls the fake by name.
    const hook = join(repo, '.githooks/prepare-commit-msg');
    writeFileSync(hook, readFileSync(hook, 'utf8').replace('set -uo pipefail', `set -uo pipefail\ngit() { "${join(bin, 'git')}" "$@"; }`));
    writeFileSync(join(repo, 'a.txt'), 'a');
    git({}, 'add', 'a.txt');

    const r = run(CLAUDE, ['commit', '-m', 'feat: one']);

    expect(r.status, r.stderr).toBe(0);
    expect(r.stderr).toContain('committing without it');
    expect(git({}, 'log', '-1', '--format=%B').trim()).toBe('feat: one');
  });

  it('keeps going when the tool names itself in bytes that are not UTF-8', () => {
    writeFileSync(join(repo, 'a.txt'), 'a');
    git({}, 'add', 'a.txt');
    const r = spawnSync('bash', ['-c', `AI_AGENT=$'caf\\xe9' exec git commit -q -m 'feat: one'`], {
      cwd: repo, encoding: 'utf8',
      env: { PATH: process.env['PATH'] ?? '', HOME: scratch, LC_ALL: 'en_US.UTF-8', CLAUDE_CODE_SESSION_ID: 'x', GIT_AUTHOR_NAME: 'A', GIT_AUTHOR_EMAIL: 'a@example.com', GIT_COMMITTER_NAME: 'A', GIT_COMMITTER_EMAIL: 'a@example.com' },
    });

    expect(r.status, r.stderr).toBe(0);
    expect(trailers('AI-Session')).toHaveLength(1);
  });

  it('names the session in a message that is not UTF-8', () => {
    writeFileSync(join(repo, 'message'), Buffer.from('feat: caf\xe9\n\nWhy.\n', 'latin1'));
    writeFileSync(join(repo, 'a.txt'), 'a');
    git({}, 'add', 'a.txt');
    const r = run({ ...CLAUDE, LC_ALL: 'en_US.UTF-8' }, ['commit', '-q', '-F', 'message']);

    expect(r.status, r.stderr).toBe(0);
    expect(trailers('AI-Session')).toHaveLength(1);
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
