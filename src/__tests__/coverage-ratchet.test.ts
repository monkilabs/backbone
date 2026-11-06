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
    expect(output(r)).toContain('Baseline updated');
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
