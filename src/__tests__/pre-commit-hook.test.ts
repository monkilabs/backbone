import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { create } from '../cli/create.js';
import { PRESETS, type CliOptions } from '../cli/types.js';

vi.mock('@clack/prompts', () => ({
  spinner: () => ({ start: () => undefined, stop: () => undefined }),
  log: { error: () => undefined, success: () => undefined, warn: () => undefined },
}));

/*
 * The pre-commit secret scan every Nx scaffold gets. The hook runs here for
 * real, in a throwaway git repository, against a fake `infisical` that
 * records its arguments, so the test needs neither the CLI nor a network.
 */
const HOOK = resolve(dirname(fileURLToPath(import.meta.url)), '../../templates/nx/.githooks/pre-commit');
const GIT = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();

let scratch: string;
let repo: string;
let bin: string;
beforeEach(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'backbone-pre-commit-'));
  repo = join(scratch, 'repo');
  bin = join(scratch, 'bin');
  mkdirSync(repo);
  mkdirSync(bin);
  // PATH is this folder only, so an infisical installed on the machine
  // running the tests cannot stand in for the fake.
  symlinkSync(GIT, join(bin, 'git'));
  execFileSync(GIT, ['init', '-q', repo]);
});
afterEach(async () => {
  await rm(scratch, { recursive: true, force: true });
});

/** A fake infisical that records its arguments and exits with `status`. */
const fakeInfisical = (status: number) => {
  const path = join(bin, 'infisical');
  writeFileSync(path, `#!/bin/sh\nprintf '%s\\n' "$@" > "${join(scratch, 'args')}"\nexit ${status}\n`);
  chmodSync(path, 0o755);
};
const recordedArgs = () => readFileSync(join(scratch, 'args'), 'utf8').trim().split('\n');

const runHook = (env: Record<string, string> = {}) =>
  spawnSync('/bin/bash', [HOOK], { cwd: repo, encoding: 'utf8', env: { PATH: bin, HOME: scratch, ...env } });

describe('templates/nx/.githooks/pre-commit', () => {
  it('scans the staged changes, redacted, with the findings named', () => {
    fakeInfisical(0);
    const r = runHook();

    expect(r.status, r.stderr).toBe(0);
    expect(recordedArgs()).toEqual([
      'scan', 'git-changes', '--staged', '--verbose', '--redact', '--no-color', '--telemetry=false',
    ]);
  });

  // The CLI reports usage by default, and the hook runs on every commit of
  // every repository made from the scaffold.
  it("opts out of the CLI's telemetry", () => {
    fakeInfisical(0);
    writeFileSync(join(repo, '.infisical-scan.toml'), '[extend]\nuseDefault = true\n');
    const r = runHook();

    expect(r.status, r.stderr).toBe(0);
    expect(recordedArgs()).toContain('--telemetry=false');
    expect(recordedArgs().filter((arg) => arg.startsWith('--telemetry'))).toEqual(['--telemetry=false']);
  });

  it("uses the repository's allowlist when it has one", () => {
    fakeInfisical(0);
    writeFileSync(join(repo, '.infisical-scan.toml'), '[extend]\nuseDefault = true\n');
    const r = runHook();

    expect(r.status, r.stderr).toBe(0);
    expect(recordedArgs().slice(-2)).toEqual(['--config', '.infisical-scan.toml']);
  });

  it('refuses the commit when the scan finds a secret', () => {
    fakeInfisical(1);
    const r = runHook();

    expect(r.status).toBe(1);
    expect(r.stderr).toContain('the secret scan failed on the staged changes');
  });

  // Failing open would make the hook a no-op on every machine without the CLI.
  it('refuses the commit, saying how to install the CLI, when it is missing', () => {
    const r = runHook();

    expect(r.status).toBe(1);
    expect(r.stderr).toContain('the Infisical CLI is required');
    expect(r.stderr).toContain('brew install infisical/get-cli/infisical');
    expect(r.stderr).toContain('npm install -g @infisical/cli');
  });

  it('stays out of CI, which runs its own scan', () => {
    const r = runHook({ CI: 'true' });

    expect(r.status, r.stderr).toBe(0);
    expect(existsSync(join(scratch, 'args'))).toBe(false);
  });
});

describe("a scaffold's pre-commit hook", () => {
  let cwd: string;
  beforeEach(() => {
    cwd = process.cwd();
    process.chdir(scratch);
  });
  afterEach(() => {
    process.chdir(cwd);
  });

  const scaffold = async (overrides: Partial<CliOptions>) => {
    await create({ ...structuredClone(PRESETS.fullstack), projectName: 'app', preset: 'fullstack', ...overrides });
    return join(scratch, 'app');
  };

  // `prepare` points core.hooksPath at .githooks, and git skips a hook that
  // is not executable without failing the commit.
  it('is written executable, and the README names the CLI it needs', async () => {
    const app = await scaffold({});

    expect(statSync(join(app, '.githooks/pre-commit')).mode & 0o111).toBe(0o111);
    const readme = readFileSync(join(app, 'README.md'), 'utf8');
    const prerequisites = readme.slice(readme.indexOf('## Prerequisites'), readme.indexOf('## Quickstart'));
    expect(prerequisites).toContain('Infisical CLI');
    expect(prerequisites).toContain('npm install -g @infisical/cli');
  }, 30_000);
});
