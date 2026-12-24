import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { parse } from 'yaml';

// The two steps of repo-tools.yml that decide something, run as GitHub runs
// them: with `shell: bash` under pipefail, else as `bash -e`.

interface Step {
  name?: string;
  shell?: string;
  run?: string;
}
const workflow = parse(readFileSync(fileURLToPath(new URL('../../../../.github/workflows/repo-tools.yml', import.meta.url)), 'utf8')) as {
  jobs: Record<string, { steps: Step[] }>;
};

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
function tempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'release-workflow-'));
  dirs.push(dir);
  return dir;
}

function runStep(job: string, name: string, cwd: string, bin?: string) {
  const step = workflow.jobs[job]?.steps.find((candidate) => candidate.name === name);
  if (!step?.run) throw new Error(`no step "${name}" in the ${job} job`);
  const temp = tempDir();
  const script = path.join(temp, 'step.sh');
  writeFileSync(script, step.run);
  writeFileSync(path.join(temp, 'output'), '');
  const flags = step.shell === 'bash' ? ['--noprofile', '--norc', '-eo', 'pipefail'] : ['-e'];
  const r = spawnSync('bash', [...flags, script], {
    cwd,
    encoding: 'utf8',
    // From scratch: a GIT_DIR from a hook around this suite would send the
    // step's git to the real repository.
    env: {
      PATH: [bin, path.dirname(process.execPath), process.env['PATH']].filter(Boolean).join(path.delimiter),
      HOME: temp,
      RUNNER_TEMP: temp,
      GITHUB_OUTPUT: path.join(temp, 'output'),
    },
  });
  return { code: r.status, out: r.stdout + r.stderr, output: readFileSync(path.join(temp, 'output'), 'utf8') };
}

describe('Ask npm whether it has this version', () => {
  function ask(answer: string, exit = 0) {
    const cwd = tempDir();
    const bin = tempDir();
    writeFileSync(path.join(cwd, 'package.json'), '{ "name": "@demo/tools", "version": "1.2.0" }');
    writeFileSync(path.join(bin, 'answer'), answer);
    writeFileSync(path.join(bin, 'npm'), `#!/bin/sh\ncat '${bin}/answer'\nexit ${exit}\n`);
    chmodSync(path.join(bin, 'npm'), 0o755);
    return runStep('publish', 'Ask npm whether it has this version', cwd, bin);
  }

  it.each([
    ['a version npm lacks', '["1.0.0","1.1.0"]', 'missing'],
    ['a version npm has', '["1.1.0","1.2.0"]', 'published'],
    ['the only version npm has', '"1.2.0"', 'published'],
  ])('tells %s', (_what, answer, state) => {
    const r = ask(answer);
    expect(r.code).toBe(0);
    expect(r.output).toBe(`state=${state}\n`);
  });

  it('leaves the first version to a person', () => {
    const r = ask('{ "error": { "code": "E404", "summary": "Not Found" } }', 1);
    expect(r.code).toBe(0);
    expect(r.output).toBe('state=never-published\n');
    expect(r.out).toContain('::warning::@demo/tools is not on npm yet');
  });

  it.each([
    ['an unreachable registry', '{ "error": { "code": "ECONNREFUSED" } }'],
    ['no answer at all', ''],
  ])('fails on %s', (_what, answer) => {
    const r = ask(answer, 1);
    expect(r.code).not.toBe(0);
    expect(r.output).toBe('');
  });
});

describe('Require a new version for a change to the tools', () => {
  function pullRequest(before: Record<string, string>, after: Record<string, string>) {
    const root = tempDir();
    const cwd = path.join(root, 'packages', 'repo-tools');
    const git = (...args: string[]) => {
      const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], {
        cwd: root,
        encoding: 'utf8',
        env: { PATH: process.env['PATH'], HOME: root },
      });
      if (r.status !== 0) throw new Error(r.stderr);
    };
    const commit = (files: Record<string, string>) => {
      for (const [file, content] of Object.entries(files)) {
        mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true });
        writeFileSync(path.join(cwd, file), content);
      }
      git('add', '-A');
      git('commit', '-q', '--allow-empty', '-m', 'x');
    };
    git('init', '-q');
    writeFileSync(path.join(root, 'README.md'), 'another package');
    commit(before);
    commit(after);
    return runStep('check', 'Require a new version for a change to the tools', cwd);
  }
  const version = (v: string) => JSON.stringify({ version: v });

  it('refuses a changed tool under the old version', () => {
    const r = pullRequest({ 'package.json': version('1.0.0'), 'bin/a.mjs': '1' }, { 'bin/a.mjs': '2' });
    expect(r.code).toBe(1);
    expect(r.out).toContain('its version is still 1.0.0');
  });

  it.each([
    ['a changed tool with a new version', { 'src/a.ts': '2', 'package.json': version('1.0.1') }],
    ['a change to the tests alone', { 'src/__tests__/a.test.ts': '2' }],
    ['a change to the README alone', { 'README.md': '2' }],
  ])('passes %s', (_what, after) => {
    expect(pullRequest({ 'package.json': version('1.0.0'), 'src/a.ts': '1' }, after).code).toBe(0);
  });

  it('passes the pull request that adds the package', () => {
    const r = pullRequest({}, { 'package.json': version('1.0.0'), 'src/a.ts': '1' });
    expect(r.out).toContain('1.0.0 now');
    expect(r.code).toBe(0);
  });
});
