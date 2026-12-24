import { vol } from 'memfs';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('node:fs/promises', async () => {
  const { fs } = await import('memfs');
  return { ...fs.promises, default: fs.promises };
});

import { checkCommand } from '../../cli/check.js';
import { FIX_COMMANDS_SUBDIR } from '../../cli/check/fix-commands.js';
import { DIR, writeRepo, type Files } from './memory-repo.js';

/** Passes every check that applies to it. */
const SETTLED: Files = {
  'package.json': { scripts: { lint: 'x', test: 'x', build: 'x' }, devDependencies: { vitest: '^99.0.0' } },
  'turbo.json': {},
  'tsconfig.json': {},
  'convex/schema.ts': '',
  'apps/api/index.ts': '',
  'packages/util/index.ts': '',
  '.github/workflows/ci.yml': 'name: CI',
  '.github/workflows/deploy.yml': 'name: Deploy',
  '.github/dependabot.yml': `version: 2
updates:
  - package-ecosystem: npm
    directory: /
    groups: { all: { patterns: ['*'] } }
  - package-ecosystem: github-actions
    directory: /
    groups: { all: { patterns: ['*'] } }
`,
  '.githooks/pre-push': '',
  '.gitignore': '.env\n',
  '.env.example': '',
  '.mcp.json': {},
  'README.md': '# app',
  'docs/README.md': '# docs',
  'manifest.yaml': 'manifesto: "0.3"\n',
  'coverage-baseline.json': {},
};

const without = (...names: string[]): Files => Object.fromEntries(Object.entries(SETTLED).filter(([name]) => !names.includes(name)));
const reason = 'There is one app and nothing to write down yet.';
const allow = (...checks: string[]): Files => ({ 'backbone.json': { exceptions: checks.map((check) => ({ check, reason })) } });

let out: string[];
let errors: string[];

beforeEach(() => {
  out = [];
  errors = [];
  vi.spyOn(console, 'log').mockImplementation((line) => void out.push(String(line)));
  vi.spyOn(console, 'error').mockImplementation((line) => void errors.push(String(line)));
});
afterEach(() => void vi.restoreAllMocks());

async function run(files: Files, ...flags: string[]): Promise<{ code: number; text: string }> {
  out = [];
  errors = [];
  writeRepo(files);
  const code = await checkCommand([DIR, ...flags]);
  return { code, text: [...out, ...errors].join('\n') };
}

const json = async (files: Files, ...flags: string[]) => {
  const { code, text } = await run(files, '--json', ...flags);
  return { code, report: JSON.parse(text) };
};

describe('check --app', () => {
  it('passes a repo without a difference', async () => {
    const { code, text } = await run(SETTLED, '--app');
    expect(text).toContain('PASS — no drift from the baseline.');
    expect(code).toBe(0);
  });

  it('fails on a recommended check too, which the plain check does not', async () => {
    const files = without('docs/README.md');
    expect((await run(files)).code).toBe(0);
    const { code, text } = await run(files, '--app');
    expect(text).toContain('✘ docs-dir: ');
    expect(text).toContain('FAIL — 1 check(s) fail without an exception.');
    expect(code).toBe(1);
  });

  it('accepts a difference with a written reason, and shows the reason', async () => {
    const { code, text } = await run({ ...without('docs/README.md'), ...allow('docs-dir') }, '--app');
    expect(text).toContain(`– docs-dir: ${reason}`);
    expect(text).toContain('1 with a written exception');
    expect(code).toBe(0);
  });

  it('accepts one for a required check as well', async () => {
    expect((await run({ ...without('README.md'), ...allow('readme') }, '--app')).code).toBe(0);
  });

  it('lets an exception cover its own check only', async () => {
    const { code, text } = await run({ ...without('docs/README.md', 'manifest.yaml'), ...allow('docs-dir') }, '--app');
    expect(text).toContain('✘ manifest: ');
    expect(code).toBe(1);
  });

  it.each<[string, unknown, string]>([
    ['without a reason', { check: 'docs-dir' }, 'The exception for `docs-dir` has no `reason`'],
    ['with an empty reason', { check: 'docs-dir', reason: '  ' }, 'The exception for `docs-dir` has no `reason`'],
    ['without a check', { reason }, 'Exception 1 names no `check`.'],
    ['that is only a name', 'docs-dir', 'Exception 1 names no `check`.'],
  ])('does not count an exception %s', async (_case, exception, problem) => {
    const { code, text } = await run({ ...without('docs/README.md'), 'backbone.json': { exceptions: [exception] } }, '--app');
    expect(text).toContain('✘ docs-dir: ');
    expect(text).toContain(`✘ ${problem}`);
    expect(code).toBe(1);
  });

  it.each([
    ['for a check that passes now', 'docs-dir', '`docs-dir` passes now. Delete its exception.'],
    ["for a check that doesn't apply", 'version-next', "`version-next` doesn't apply here. Delete its exception."],
    ["for a check that doesn't exist", 'docs', 'There is no check `docs`.'],
  ])('fails on an exception %s', async (_case, id, problem) => {
    const { code, text } = await run({ ...SETTLED, ...allow(id) }, '--app');
    expect(text).toContain(`✘ ${problem}`);
    expect(text).toContain('FAIL — 1 entry(s) in backbone.json need a correction.');
    expect(code).toBe(1);
  });

  it('fails on two exceptions for one check, and on a key it does not know', async () => {
    const twice = await run({ ...without('docs/README.md'), ...allow('docs-dir', 'docs-dir') }, '--app');
    expect(twice.text).toContain('`docs-dir` has more than one exception.');
    expect(twice.code).toBe(1);
    const typo = await run({ ...SETTLED, 'backbone.json': { exception: [] } }, '--app');
    expect(typo.text).toContain('`exception` means nothing here');
    expect(typo.code).toBe(1);
  });

  it('writes no fix command for a difference with a reason', async () => {
    await run({ ...without('docs/README.md', 'manifest.yaml'), ...allow('docs-dir') }, '--app', '--fix-commands');
    expect(vol.readdirSync(`${DIR}/${FIX_COMMANDS_SUBDIR}`)).toEqual(['fix-manifest.md']);
  });
});

describe('backbone.json', () => {
  it('leaves the plain check as it was: an exception excuses nothing there', async () => {
    const { code, text } = await run({ ...without('README.md'), ...allow('readme') });
    expect(text).toContain('✘ README.md present');
    expect(code).toBe(1);
  });

  it('sets the profiles, and --profile sets them over it', async () => {
    const files: Files = { ...SETTLED, 'backbone.json': { profiles: ['web', 'convex'] } };
    expect((await run(files)).text).toContain('Profiles: web, convex (backbone.json)');
    expect((await run(files, '--profile', 'supabase, mobile')).text).toContain('Profiles: mobile, supabase (--profile)');
  });

  it.each<[string, string | object, string]>([
    ['is not JSON', '{', 'backbone.json is not valid JSON'],
    ['is a list', [], 'backbone.json is not a JSON object.'],
    ['has a single exception instead of a list', { exceptions: {} }, '`exceptions` is not a list'],
    ['has a single profile instead of a list', { profiles: 'web' }, '`profiles` is not a list'],
    ['names a profile that does not exist', { profiles: ['web', 'desktop'] }, 'the profiles are web, mobile, convex, supabase, got "desktop"'],
    ['names no profile', { profiles: [] }, 'the profiles are web, mobile, convex, supabase, got none'],
  ])('stops the run when it %s', async (_case, config, message) => {
    const { code } = await run({ ...SETTLED, 'backbone.json': config });
    expect(errors.join('\n')).toContain(message);
    expect(out).toEqual([]);
    expect(code).toBe(1);
  });

  it('stops the run on an unknown --profile', async () => {
    const { code, text } = await run(SETTLED, '--profile', 'desktop');
    expect(text).toContain('--profile: the profiles are web, mobile, convex, supabase, got "desktop"');
    expect(code).toBe(1);
  });
});

describe('check --json', () => {
  const statusOf = (report: { checks: { id: string }[] }, id: string) => report.checks.find((entry) => entry.id === id);

  it('gives every check a status', async () => {
    const files = { ...without('docs/README.md', 'manifest.yaml'), ...allow('docs-dir') };
    const { code, report } = await json(files, '--app');
    expect(report).toMatchObject({ mode: 'app', passed: false, profiles: ['convex'], problems: [] });
    expect(statusOf(report, 'readme')).toMatchObject({ level: 'required', status: 'pass' });
    expect(statusOf(report, 'manifest')).toMatchObject({ status: 'fail', detail: 'manifest.yaml not found' });
    expect(statusOf(report, 'docs-dir')).toMatchObject({ status: 'excepted', reason });
    expect(statusOf(report, 'version-next')).toMatchObject({ status: 'not-applicable' });
    expect(report.sharedSpecs[0]).toEqual({ name: expect.any(String), files: [] });
    expect(code).toBe(1);
  });

  it('says what the exit code says, without --app as well', async () => {
    const passing = await json(without('docs/README.md'));
    expect(passing.report).toMatchObject({ mode: 'audit', passed: true });
    expect(passing.report.problems).toBeUndefined();
    expect(passing.code).toBe(0);
    const failing = await json(without('README.md'));
    expect(failing.report.passed).toBe(false);
    expect(failing.code).toBe(1);
  });

  it('prints nothing else, the written fix commands included', async () => {
    const { report } = await json(without('docs/README.md'), '--fix-commands');
    expect(out).toHaveLength(1);
    expect(report.fixCommands).toEqual({ written: [`${FIX_COMMANDS_SUBDIR}/fix-docs-dir.md`], removed: [] });
  });

  it('gives the same text wherever the repo is checked out', async () => {
    const { text } = await run(without('docs/README.md'), '--json', '--app');
    out = [];
    writeRepo(without('docs/README.md'), '/somewhere/else');
    await checkCommand(['/somewhere/else', '--app', '--json']);
    expect(out.join('\n')).toBe(text);
  });
});
