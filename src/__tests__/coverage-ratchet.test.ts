import { describe, it, expect, afterEach } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { runCoverageCheck } from '../../templates/nx/scripts/coverage-ratchet';

/**
 * Runs the coverage ratchet that generated Nx repos ship (templates/nx/scripts)
 * against throwaway repos: a coverage-baseline.json and coverage summaries laid
 * out the way each jest.config's coverageDirectory writes them. That is the
 * script's whole contract with the world, so nothing here is mocked — the
 * generated repo has no runner of its own for scripts/.
 */

type Metric = 'lines' | 'statements' | 'branches' | 'functions';
type Pcts = Partial<Record<Metric, number | string>>;

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const all = (n: number): Record<Metric, number> => ({ lines: n, statements: n, branches: n, functions: n });
const UNKNOWN: Pcts = { lines: 'Unknown', statements: 'Unknown', branches: 'Unknown', functions: 'Unknown' };

/** `summaries` is keyed by the directory under coverage/, e.g. 'packages/util'. */
function repo(baseline: Record<string, Record<Metric, number>>, summaries: Record<string, Pcts> = {}): string {
  const root = mkdtempSync(path.join(tmpdir(), 'ratchet-'));
  roots.push(root);
  writeFileSync(path.join(root, 'coverage-baseline.json'), JSON.stringify(baseline));
  for (const [dir, pcts] of Object.entries(summaries)) {
    const at = path.join(root, 'coverage', dir);
    mkdirSync(at, { recursive: true });
    const total = Object.fromEntries(Object.entries(pcts).map(([metric, pct]) => [metric, { pct }]));
    writeFileSync(path.join(at, 'coverage-summary.json'), JSON.stringify({ total }));
  }
  return root;
}

const baselineOf = (root: string) => JSON.parse(readFileSync(path.join(root, 'coverage-baseline.json'), 'utf8'));
const output = (r: { stdout: string[]; stderr: string[] }) => [...r.stdout, ...r.stderr].join('\n');

describe('the coverage ratchet', () => {
  it('raises the baseline when coverage improves, rounded to two decimals', () => {
    const root = repo({ util: all(80) }, { 'packages/util': { ...all(80), lines: 85.456 } });
    const r = runCoverageCheck(root, ['--project', 'util']);
    expect(r.exitCode).toBe(0);
    expect(baselineOf(root).util.lines).toBe(85.46);
    // The run raises its own copy; only coverage-baseline.yml commits one.
    expect(output(r)).toContain('Baseline raised in coverage-baseline.json. Only coverage-baseline.yml commits it');
    expect(output(r)).toContain('git checkout -- coverage-baseline.json');
  });

  it('leaves the baseline alone when coverage is unchanged', () => {
    const root = repo({ util: all(80) }, { 'packages/util': all(80) });
    const r = runCoverageCheck(root, ['--project', 'util']);
    expect(r.exitCode).toBe(0);
    expect(baselineOf(root).util).toEqual(all(80));
    expect(output(r)).toContain('No baseline changes.');
  });

  // Noise may dip below the line without failing, but must never drag the line
  // down with it, or coverage erodes 0.3 pp at a time.
  it('never lowers the baseline for a drop inside the tolerance', () => {
    const root = repo({ util: all(80) }, { 'packages/util': { ...all(80), branches: 79.8 } });
    expect(runCoverageCheck(root, ['--project', 'util']).exitCode).toBe(0);
    expect(baselineOf(root).util.branches).toBe(80);
  });

  it('treats a drop of exactly the tolerance as noise and anything past it as a regression', () => {
    const atEdge = repo({ util: all(80) }, { 'packages/util': { ...all(80), branches: 79.7 } });
    expect(runCoverageCheck(atEdge, ['--project', 'util']).exitCode).toBe(0);

    const past = repo({ util: all(80) }, { 'packages/util': { ...all(80), branches: 79.69 } });
    expect(runCoverageCheck(past, ['--project', 'util']).exitCode).toBe(1);
  });

  it('fails a real drop, names the project and metric, and keeps the old baseline', () => {
    const root = repo({ util: all(80) }, { 'packages/util': { ...all(80), branches: 75 } });
    const r = runCoverageCheck(root, ['--project', 'util']);
    expect(r.exitCode).toBe(1);
    expect(r.stdout).toEqual([]);
    expect(r.stderr.join('\n')).toContain('util (branches: 80 -> 75)');
    expect(baselineOf(root).util.branches).toBe(80);
  });

  it('skips Unknown metrics and accepts numeric strings', () => {
    const root = repo(
      { util: all(80) },
      { 'packages/util': { lines: 'Unknown', statements: '82.5', branches: 80, functions: 80 } },
    );
    expect(runCoverageCheck(root, ['--project', 'util']).exitCode).toBe(0);
    expect(baselineOf(root).util).toEqual({ ...all(80), statements: 82.5 });
  });

  it.each([
    ['an app', 'web', 'apps/web'],
    ['a package', 'util', 'packages/util'],
    ['a root-level project', 'convex', 'convex'],
  ])('finds %s under coverage/%s', (_kind, project, dir) => {
    const root = repo({ [project]: all(50) }, { [dir]: all(60) });
    expect(runCoverageCheck(root, ['--project', project]).exitCode).toBe(0);
    expect(baselineOf(root)[project]).toEqual(all(60));
  });
});

describe('the delete-tests guard', () => {
  // jest.preset.cjs sets passWithNoTests: true, so deleting every test in a
  // project makes Jest pass; the ratchet is the only thing left that can notice.
  it('fails a previously tested project whose summary has no metrics, which is what deleting every test writes', () => {
    const root = repo({ util: all(80) }, { 'packages/util': UNKNOWN });
    const r = runCoverageCheck(root, ['--project', 'util']);
    expect(r.exitCode).toBe(1);
    expect(r.stderr.join('\n')).toContain('util (coverage produced no metrics');
  });

  it('fails a previously tested project whose run wrote no summary', () => {
    const root = repo({ util: all(80) });
    const r = runCoverageCheck(root, ['--project', 'util']);
    expect(r.exitCode).toBe(1);
    expect(r.stderr.join('\n')).toContain('util (no coverage summary');
  });

  it('lets a never-tested project pass with an empty summary', () => {
    const root = repo({ util: all(0) }, { 'packages/util': UNKNOWN });
    const r = runCoverageCheck(root, ['--project', 'util']);
    expect(r.exitCode).toBe(0);
    expect(output(r)).toContain('(no numeric metrics)');
  });

  it('lets a never-tested project pass without a summary', () => {
    const root = repo({ util: all(0) });
    const r = runCoverageCheck(root, ['--project', 'util']);
    expect(r.exitCode).toBe(0);
    expect(output(r)).toContain('(not tested)');
  });

  // With no flag the script prints every project, but only the ones run last
  // have a summary on disk. Failing there would make the report useless.
  it('does not apply unscoped, where only the last-run project has a summary', () => {
    const root = repo({ util: all(80), web: all(80) }, { 'apps/web': all(80) });
    const r = runCoverageCheck(root, []);
    expect(r.exitCode).toBe(0);
    expect(output(r)).toMatch(/util:\s+\(not tested\)/);
  });
});

describe('scoped mode', () => {
  it('checks and writes only the named project', () => {
    const root = repo({ util: all(80), web: all(80) }, { 'packages/util': all(85), 'apps/web': all(10) });
    expect(runCoverageCheck(root, ['--project', 'util']).exitCode).toBe(0);
    expect(baselineOf(root)).toEqual({ util: all(85), web: all(80) });
  });

  it('bootstraps a project the baseline has never seen', () => {
    const root = repo({}, { 'packages/newlib': all(70) });
    expect(runCoverageCheck(root, ['--project', 'newlib']).exitCode).toBe(0);
    expect(baselineOf(root)).toEqual({ newlib: all(70) });
  });
});

describe('the baseline write', () => {
  // An in-place write truncates first, so a concurrent reader can parse an
  // empty file. A new inode proves the file was replaced by rename.
  it('replaces the file by rename and leaves no temp file behind', () => {
    const root = repo({ util: all(80) }, { 'packages/util': all(81) });
    const file = path.join(root, 'coverage-baseline.json');
    const before = statSync(file).ino;

    runCoverageCheck(root, ['--project', 'util']);

    expect(statSync(file).ino).not.toBe(before);
    expect(readdirSync(root).filter((f) => f.endsWith('.tmp'))).toEqual([]);
  });
});

// The baseline above is the pull request's own file, so a pull request could
// lower it, or delete a project's entry, and every check stayed green. CI also
// passes the baseline of main where the branch was cut (the floor), which the
// pull request cannot touch.
describe("the floor from main's baseline", () => {
  /** Writes main's baseline beside the repo, as CI writes it to RUNNER_TEMP. */
  function floor(root: string, baseline: unknown): string {
    const file = path.join(root, '..', `${path.basename(root)}-floor.json`);
    writeFileSync(file, typeof baseline === 'string' ? baseline : JSON.stringify(baseline));
    roots.push(file);
    return file;
  }

  it("holds a branch that lowered its own baseline to main's numbers", () => {
    // Without the floor, the lowered file is all the check sees: the hole. (A
    // repo per run: a passing run ratchets the file it read.)
    const unguarded = repo({ util: all(60) }, { 'packages/util': all(75) });
    expect(runCoverageCheck(unguarded, ['--project', 'util']).exitCode).toBe(0);

    const lowered = repo({ util: all(60) }, { 'packages/util': all(75) });
    const r = runCoverageCheck(lowered, ['--project', 'util'], { floorPath: floor(lowered, { util: all(80) }) });
    expect(r.exitCode).toBe(1);
    expect(r.stderr.join('\n')).toContain('util (lines: 80 -> 75)');
    expect(output(r)).toContain("util: this branch's coverage-baseline.json is below main's (lines 60 < 80");
  });

  it("holds a branch that deleted a project's entry to main's, delete-tests guard included", () => {
    expect(runCoverageCheck(repo({}), ['--project', 'util']).exitCode).toBe(0);

    const deleted = repo({});
    const r = runCoverageCheck(deleted, ['--project', 'util'], { floorPath: floor(deleted, { util: all(80) }) });
    expect(r.exitCode).toBe(1);
    expect(r.stderr.join('\n')).toContain('util (no coverage summary — tests removed or run failed)');
    expect(output(r)).toContain("util: this branch's coverage-baseline.json has no entry; main's is used.");
  });

  it("passes a branch that keeps main's coverage, and says nothing about the floor", () => {
    const root = repo({ util: all(80) }, { 'packages/util': all(80) });
    const r = runCoverageCheck(root, ['--project', 'util'], { floorPath: floor(root, { util: all(80) }) });
    expect(r.exitCode).toBe(0);
    expect(output(r)).not.toContain("main's");
  });

  it('keeps a number of its own that is above the floor, so the stricter one applies', () => {
    const root = repo({ util: all(85) }, { 'packages/util': all(84) });
    const r = runCoverageCheck(root, ['--project', 'util'], { floorPath: floor(root, { util: all(80) }) });
    expect(r.exitCode).toBe(1);
    expect(r.stderr.join('\n')).toContain('util (lines: 85 -> 84)');
  });

  it("bootstraps a project main's baseline has never seen, as before", () => {
    const root = repo({}, { 'packages/newlib': all(50) });
    expect(runCoverageCheck(root, ['--project', 'newlib'], { floorPath: floor(root, { util: all(80) }) }).exitCode).toBe(0);
  });

  it("only reports the floor for the project it checks, though it applies main's everywhere", () => {
    const root = repo({ util: all(80), web: all(10) }, { 'packages/util': all(80) });
    const r = runCoverageCheck(root, ['--project', 'util'], { floorPath: floor(root, { util: all(80), web: all(70) }) });
    expect(r.exitCode).toBe(0);
    expect(output(r)).not.toContain('web');
  });

  it.each([
    ['a file that does not exist', null, 'could not be read'],
    ['a file that is not JSON', '{ nope', 'could not be read'],
    ['a project whose metric is not a number', { util: { ...all(80), lines: 'high' } }, 'util.lines must be a number'],
    ['a list instead of projects', [1, 2], 'must map each project to its four metrics'],
  ])('fails when the floor is %s, rather than checking without it', (_why, content, message) => {
    const root = repo({ util: all(80) }, { 'packages/util': all(80) });
    const floorPath = content === null ? path.join(root, 'missing.json') : floor(root, content);
    const r = runCoverageCheck(root, ['--project', 'util'], { floorPath });
    expect(r.exitCode).toBe(1);
    expect(r.stderr.join('\n')).toContain('Coverage check FAILED');
    expect(r.stderr.join('\n')).toContain(message);
  });
});

// A pull request that changes only coverage-baseline.json affects no Nx
// project, so no test-coverage run ever reads the floor. CI's floor step
// therefore also compares the whole file with main's, before any test runs:
// `--floor-only`, which measures nothing and writes nothing.
describe('the baseline file against the floor (--floor-only)', () => {
  function floorFile(root: string, baseline: unknown): string {
    const file = path.join(root, '..', `${path.basename(root)}-floor.json`);
    writeFileSync(file, JSON.stringify(baseline));
    roots.push(file);
    return file;
  }
  const raw = (root: string) => readFileSync(path.join(root, 'coverage-baseline.json'), 'utf8');

  it('passes a baseline at or above main for every project, and new projects too', () => {
    const root = repo({ util: { ...all(80), lines: 81 }, web: all(70), newlib: all(10) });
    const before = raw(root);
    const r = runCoverageCheck(root, ['--floor-only'], { floorPath: floorFile(root, { util: all(80), web: all(70) }) });
    expect(r.exitCode).toBe(0);
    expect(output(r)).toContain("coverage-baseline.json is at or above main's for every project.");
    expect(raw(root)).toBe(before);
  });

  it('fails a lowered metric in any project, with no coverage run at all', () => {
    const root = repo({ util: all(80), web: { ...all(70), branches: 60 } });
    const before = raw(root);
    const r = runCoverageCheck(root, ['--floor-only'], { floorPath: floorFile(root, { util: all(80), web: all(70) }) });
    expect(r.exitCode).toBe(1);
    expect(r.stderr.join('\n')).toContain("web: this branch's coverage-baseline.json is below main's (branches 60 < 70).");
    expect(r.stderr.join('\n')).not.toContain('util:');
    expect(raw(root)).toBe(before);
  });

  it("fails a project removed from the file that main's still lists", () => {
    const root = repo({ util: all(80) });
    const r = runCoverageCheck(root, ['--floor-only'], { floorPath: floorFile(root, { util: all(80), web: all(70) }) });
    expect(r.exitCode).toBe(1);
    expect(r.stderr.join('\n')).toContain("web: this branch's coverage-baseline.json has no entry.");
  });

  it('says how a deliberate drop is accepted', () => {
    const root = repo({ util: all(10) });
    const r = runCoverageCheck(root, ['--floor-only'], { floorPath: floorFile(root, { util: all(80) }) });
    expect(r.stderr.join('\n')).toContain('a reviewer');
  });

  it('fails without a floor, or with a baseline file that cannot be read', () => {
    const root = repo({ util: all(80) });
    expect(runCoverageCheck(root, ['--floor-only']).stderr.join('\n')).toContain('--floor-only needs COVERAGE_BASELINE_FLOOR');
    writeFileSync(path.join(root, 'coverage-baseline.json'), '{ broken');
    const r = runCoverageCheck(root, ['--floor-only'], { floorPath: floorFile(root, { util: all(80) }) });
    expect(r.exitCode).toBe(1);
    expect(r.stderr.join('\n')).toContain("this branch's coverage-baseline.json could not be read");
  });
});
