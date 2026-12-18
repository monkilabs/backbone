import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Runs the shell bodies of the steps the CI templates ship, the way a
 * composite's `shell: bash` runs them, against inputs that model real
 * misconfigurations. A text assertion can say a check exists; only running it
 * says it refuses what it should and lets through what it should.
 *
 * The deploy seam's build, Convex deploy, Dokku deploy and smoke check are
 * the shared actions of monkilabs/.github, whose own tests run their steps;
 * shared-deploy-actions.test.ts checks what the templates pass them.
 */
const TEMPLATES = resolve(dirname(fileURLToPath(import.meta.url)), '../../templates');

/** The `run: |` body of the step named `stepName`, dedented. */
function stepScript(rel: string, stepName: string): string {
  const lines = readFileSync(join(TEMPLATES, rel), 'utf8').split('\n');
  const start = lines.findIndex((l) => l.trim() === `- name: ${stepName}`);
  if (start === -1) throw new Error(`${rel}: no step named '${stepName}'`);
  const runAt = lines.findIndex((l, i) => i > start && /^\s+run: \|\s*$/.test(l));
  const indent = lines[runAt].length - lines[runAt].trimStart().length;
  const body: string[] = [];
  for (const line of lines.slice(runAt + 1)) {
    if (line.trim() !== '' && line.length - line.trimStart().length <= indent) break;
    body.push(line);
  }
  const pad = Math.min(...body.filter((l) => l.trim()).map((l) => l.length - l.trimStart().length));
  return body.map((l) => l.slice(pad)).join('\n');
}

interface Run {
  code: number;
  out: string;
}

let scratch: string;
beforeAll(() => {
  scratch = mkdtempSync(join(tmpdir(), 'ci-step-'));
});
afterAll(() => {
  rmSync(scratch, { recursive: true, force: true });
});

/** Runs a script as GitHub runs a composite's `shell: bash` step. */
function runBash(script: string, env: Record<string, string>): Promise<Run> {
  const file = join(scratch, `step-${Math.random().toString(36).slice(2)}.sh`);
  writeFileSync(file, script);
  return new Promise((done) => {
    execFile(
      'bash',
      ['--noprofile', '--norc', '-eo', 'pipefail', file],
      { env: { PATH: process.env['PATH'] ?? '', ...env } },
      (err, stdout, stderr) => {
        const code = err ? (typeof err.code === 'number' ? err.code : 1) : 0;
        done({ code, out: `${stdout}${stderr}` });
      },
    );
  });
}

describe('setup-ci: the base fetch', () => {
  const script = stepScript('ci/actions/setup-ci/action.yml', 'Fetch base branch');

  /** A remote with `main` and a `feature` branch, and a fresh shallow clone of it. */
  async function cloneOfRemote() {
    const dir = mkdtempSync(join(scratch, 'git-'));
    const git = (args: string[], cwd: string) =>
      new Promise<void>((done, fail) =>
        execFile(
          'git',
          ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'init.defaultBranch=main', ...args],
          { cwd },
          (err) => (err ? fail(err) : done()),
        ),
      );
    const origin = join(dir, 'origin');
    mkdirSync(origin);
    await git(['init', '-q'], origin);
    writeFileSync(join(origin, 'f'), '1');
    await git(['add', 'f'], origin);
    await git(['commit', '-qm', 'one'], origin);
    await git(['checkout', '-qb', 'feature'], origin);
    writeFileSync(join(origin, 'f'), '2');
    await git(['commit', '-qam', 'two'], origin);
    await git(['clone', '-q', '--depth=1', '--branch', 'feature', `file://${origin}`, 'work'], dir);
    // A clone starts with origin/<branch> tracking refs; drop them so the step
    // is what creates them, as on a runner's single-ref checkout.
    await git(['update-ref', '-d', 'refs/remotes/origin/feature'], join(dir, 'work'));
    return { dir, work: join(dir, 'work') };
  }

  /**
   * GitHub substitutes `${{ inputs.* }}` into the script text before bash
   * reads it, which is what makes an inline expression injectable. Emulate
   * that, and pass the same value through the environment as the step's
   * `env:` would.
   */
  const fetch = (work: string, base: string) =>
    runBash(`cd "${work}"\n${script.replace(/\$\{\{\s*inputs\.base-ref\s*\}\}/g, base)}`, {
      BASE_REF: base,
      HOME: work,
    });

  it('fetches main too when the PR is stacked on another branch', async () => {
    const { work } = await cloneOfRemote();
    const r = await fetch(work, 'feature');
    expect(r.code, r.out).toBe(0);
    for (const ref of ['refs/remotes/origin/feature', 'refs/remotes/origin/main']) {
      const found = await runBash(`cd "${work}"\ngit rev-parse --verify --quiet ${ref}`, {});
      expect(found.code, `${ref} was not fetched`).toBe(0);
    }
  });

  // The ref reaches git as one argument, never as shell text.
  it('treats a hostile base ref as a ref name, not as shell', async () => {
    const { dir, work } = await cloneOfRemote();
    const r = await fetch(work, `main;touch ${join(dir, 'pwned')};#`);
    expect(r.code).not.toBe(0);
    expect(existsSync(join(dir, 'pwned'))).toBe(false);
  });
});

describe('coverage-baseline: the ratchet commit reaches main only from main', () => {
  const script = stepScript('ci/workflows/coverage-baseline.yml', 'Commit ratcheted baseline');

  const git = (args: string[], cwd: string) =>
    new Promise<string>((done, fail) =>
      execFile(
        'git',
        ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'init.defaultBranch=main', ...args],
        { cwd },
        (err, stdout) => (err ? fail(err) : done(stdout.trim())),
      ),
    );

  /** A bare remote whose main holds a baseline, and a clone of it. */
  async function repo() {
    const dir = mkdtempSync(join(scratch, 'ratchet-'));
    const seed = join(dir, 'seed');
    mkdirSync(seed);
    await git(['init', '-q'], seed);
    writeFileSync(join(seed, 'coverage-baseline.json'), '{"web":{"lines":50}}\n');
    await git(['add', '.'], seed);
    await git(['commit', '-qm', 'baseline'], seed);
    await git(['clone', '-q', '--bare', seed, join(dir, 'origin.git')], dir);
    const remote = `file://${join(dir, 'origin.git')}`;
    await git(['clone', '-q', remote, 'work'], dir);
    const work = join(dir, 'work');
    const remoteMain = () => git(['--git-dir', join(dir, 'origin.git'), 'rev-parse', 'main'], dir);
    return { dir, work, remote, remoteMain };
  }

  const ratchet = (work: string, ref: string, sha: string) =>
    runBash(`cd "${work}"\n${script}`, { GITHUB_REF: ref, GITHUB_SHA: sha, HOME: work });

  it('commits and pushes a raised baseline from a run on main', async () => {
    const { work, remoteMain } = await repo();
    const sha = await git(['rev-parse', 'HEAD'], work);
    writeFileSync(join(work, 'coverage-baseline.json'), '{"web":{"lines":60}}\n');
    const r = await ratchet(work, 'refs/heads/main', sha);
    expect(r.code, r.out).toBe(0);
    expect(await remoteMain()).toBe(await git(['rev-parse', 'HEAD'], work));
    expect(await git(['log', '-1', '--format=%s'], work)).toBe('chore: ratchet coverage baseline');
  });

  // A dispatch from a branch: the branch's own commits would land on main
  // with the baseline, unreviewed.
  it('refuses to push from any other ref, and main stays where it was', async () => {
    const { work, remoteMain } = await repo();
    const before = await remoteMain();
    await git(['checkout', '-qb', 'feature'], work);
    writeFileSync(join(work, 'unreviewed.ts'), 'export const x = 1;\n');
    await git(['add', 'unreviewed.ts'], work);
    await git(['commit', '-qm', 'unreviewed change'], work);
    const sha = await git(['rev-parse', 'HEAD'], work);
    writeFileSync(join(work, 'coverage-baseline.json'), '{"web":{"lines":60}}\n');
    const r = await ratchet(work, 'refs/heads/feature', sha);
    expect(r.code).toBe(1);
    expect(r.out).toContain('Refusing to push a baseline from refs/heads/feature');
    expect(await remoteMain()).toBe(before);
  });

  // A run whose checkout is not the commit it was started for.
  it('refuses when HEAD is not the run commit, even on main', async () => {
    const { work, remoteMain } = await repo();
    const before = await remoteMain();
    writeFileSync(join(work, 'coverage-baseline.json'), '{"web":{"lines":60}}\n');
    const r = await ratchet(work, 'refs/heads/main', '0'.repeat(40));
    expect(r.code).toBe(1);
    expect(await remoteMain()).toBe(before);
  });

  it('skips, without pushing, when main moved while the suite ran', async () => {
    const { dir, work, remote, remoteMain } = await repo();
    const sha = await git(['rev-parse', 'HEAD'], work);
    await git(['clone', '-q', remote, 'other'], dir);
    writeFileSync(join(dir, 'other', 'next.ts'), 'export const y = 2;\n');
    await git(['add', 'next.ts'], join(dir, 'other'));
    await git(['commit', '-qm', 'a newer merge'], join(dir, 'other'));
    await git(['push', '-q', 'origin', 'HEAD:main'], join(dir, 'other'));
    const moved = await remoteMain();
    writeFileSync(join(work, 'coverage-baseline.json'), '{"web":{"lines":60}}\n');
    const r = await ratchet(work, 'refs/heads/main', sha);
    expect(r.code, r.out).toBe(0);
    expect(r.out).toContain('main moved past');
    expect(await remoteMain()).toBe(moved);
  });
});
