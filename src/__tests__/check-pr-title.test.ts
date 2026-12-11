import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// check-pr-title.mjs reads the title from the environment, as the workflow
// passes it, so each test runs the real script in a real node process.

const SCRIPT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../templates/ci/scripts/check-pr-title.mjs',
);

function check(env: Record<string, string>): { code: number | null; out: string; err: string } {
  const r = spawnSync(process.execPath, [SCRIPT], {
    encoding: 'utf8',
    env: { PATH: process.env['PATH'] ?? '', ...env },
  });
  return { code: r.status, out: r.stdout, err: r.stderr };
}

describe('check-pr-title.mjs', () => {
  // Dependabot's titles included: the check must pass every one of them.
  it.each([
    'fix(auth): one account per mailbox, however the address is spelled',
    "fix(email): a retried email is sent once, and the code comes first in the subject",
    'fix(deps): bump the security group across 1 directory with 4 updates',
    'fix(ci): bump actions/setup-java from 6.1.0 to 6.2.0 in the actions group across 1 directory',
    'chore(deps-dev): bump the playwright group across 1 directory with 2 updates',
  ])('passes %s', (title) => {
    const r = check({ PR_TITLE: title });
    expect(r.err).toBe('');
    expect(r.code).toBe(0);
  });

  it.each([
    'feat: dark mode',
    'docs: the release runbook',
    'chore: ratchet coverage baseline',
    'refactor(convex)!: settings read from one table',
    'perf(web): the settings page loads lazily',
    'test(convex): the webhook replays',
    'ci: audit production dependencies',
    'build: Node 24',
    'revert: fix(auth): the old sign-in',
    'feat!: drop the legacy plan',
  ])('passes every allowed type and form: %s', (title) => {
    expect(check({ PR_TITLE: title }).code).toBe(0);
  });

  it.each([
    ['no type', 'Add password reset'],
    ['a type tag.yml does not read', 'feature: password reset'],
    ['a capitalised type', 'Fix: the sign-in form'],
    ['no space after the colon', 'fix:the sign-in form'],
    ['no description', 'fix: '],
    ['an empty scope', 'fix(): the sign-in form'],
    ['a scope with a space', 'fix(web app): the sign-in form'],
    ["GitHub's revert title", 'Revert "fix(auth): the sign-in form"'],
    ['a leading space', ' fix: the sign-in form'],
  ])('fails %s', (_why, title) => {
    const r = check({ PR_TITLE: title });
    expect(r.code).toBe(1);
    expect(r.err).toContain('::error title=Conventional title::The pull request title');
    expect(r.err).toContain('feat, fix, docs, chore, refactor, perf, test, ci, build, revert');
  });

  it('fails an empty or missing title', () => {
    expect(check({ PR_TITLE: '' }).code).toBe(1);
    const missing = check({});
    expect(missing.code).toBe(1);
    expect(missing.err).toContain('The pull request title is empty.');
  });

  it('checks every commit subject too, since a rebase merge or a merge commit lands them all', () => {
    const subjects = ['fix(auth): the sign-in form', 'address review', 'test: the sign-in form'].join('\n');
    const r = check({ PR_TITLE: 'fix(auth): the sign-in form', PR_COMMIT_SUBJECTS: subjects, PR_COMMITS: '3' });
    expect(r.code).toBe(1);
    expect(r.err).toContain('::error title=Conventional title::A commit subject "address review" does not start');
    expect(r.err.match(/::error/g)).toHaveLength(1);
    expect(r.err).toContain('reword the commits too');
  });

  it('passes when the title and every commit subject are conventional, and says how many it read', () => {
    const subjects = ['fix(auth): the sign-in form', 'test: the sign-in form', ''].join('\n');
    const r = check({ PR_TITLE: 'fix(auth): the sign-in form', PR_COMMIT_SUBJECTS: subjects, PR_COMMITS: '2' });
    expect(r.code).toBe(0);
    expect(r.out).toContain('Conventional commit subjects: 2 checked.');
  });

  it("says when it read only the first 100 of a pull request's commits", () => {
    const r = check({ PR_TITLE: 'chore: a big import', PR_COMMIT_SUBJECTS: 'chore: part 1', PR_COMMITS: '140' });
    expect(r.code).toBe(0);
    expect(r.out).toContain('::notice title=Conventional title::This pull request has 140 commits; the first 100 were checked.');
  });

  it('tells a Revert-button pull request to change the commit subject as well as the title', () => {
    const r = check({ PR_TITLE: 'revert: fix(auth): the sign-in form', PR_COMMIT_SUBJECTS: 'Revert "fix(auth): the sign-in form"' });
    expect(r.code).toBe(1);
    expect(r.err).toContain('as the title and as the commit subject: change both');
  });
});
