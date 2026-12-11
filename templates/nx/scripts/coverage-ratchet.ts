/**
 * Coverage ratchet: compares each project's jest coverage summary against
 * coverage-baseline.json. Improvements raise the baseline, drops beyond the
 * tolerance fail the run — coverage can only go up. A measuring run rewrites
 * the file; only coverage-baseline.yml commits it, on main after each merge.
 *
 * The baseline is the checkout's own file, so on its own a pull request could
 * lower it, or delete a project's entry, and pass. CI therefore also passes a
 * floor: the baseline as of the main commit the branch was cut from, which the
 * pull request cannot change (see `readFloor`). Without one, as on the
 * post-merge ratchet and in the pre-push hook, nothing changes.
 *
 * Kept apart from the CLI (check-coverage.ts) so the whole behaviour, file IO
 * included, can be exercised against a throwaway directory: `runCoverageCheck`
 * returns what to print and the exit code instead of printing and exiting.
 */
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';

type Metric = 'lines' | 'statements' | 'branches' | 'functions';
type ProjectBaseline = Record<Metric, number>;
type Baseline = Record<string, ProjectBaseline>;
type CoverageSummary = { total?: Partial<Record<Metric, { pct: number | string }>> };

const METRICS: Metric[] = ['lines', 'statements', 'branches', 'functions'];

// V8 branch-counting produces slightly different totals on macOS vs Linux
// (same source, different bytecode instrumentation). 0.3 pp absorbs that
// noise while still catching real regressions (typical drops from deleted
// tests are ≥1 pp).
const TOLERANCE_PP = 0.3;

const toTwoDecimals = (value: number): number => Math.round(value * 100) / 100;
const label = (project: string): string => `  ${`${project}:`.padEnd(10, ' ')}`;
const readJson = <T>(filePath: string): T => JSON.parse(readFileSync(filePath, 'utf8')) as T;

/**
 * Coverage summaries land where each jest.config's coverageDirectory points:
 * apps/<p> → coverage/apps/<p>, packages/<p> → coverage/packages/<p>, and
 * root-level projects (convex) → coverage/<p>.
 *
 * A convention rather than a map: with a map, a project nobody added to it
 * would pass without ever being checked.
 */
const resolveSummaryPath = (root: string, project: string): string | null =>
  [
    path.join(root, 'coverage', 'apps', project, 'coverage-summary.json'),
    path.join(root, 'coverage', 'packages', project, 'coverage-summary.json'),
    path.join(root, 'coverage', project, 'coverage-summary.json'),
  ].find((candidate) => existsSync(candidate)) ?? null;

/**
 * Atomic replace. `nx run-many --target=test-coverage` can run projects
 * concurrently and each one ends in this script. writeFileSync truncates the
 * file before it writes, so a concurrent reader could see an empty baseline and
 * fail in JSON.parse. Writing a sibling temp file and renaming it over the
 * baseline is atomic on POSIX: a reader gets the old content or the new, never
 * a partial. The pid keeps two writers off the same temp file.
 */
const writeJsonAtomic = (filePath: string, data: unknown): void => {
  const tmpPath = `${filePath}.${process.pid}.tmp`;
  writeFileSync(tmpPath, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
  renameSync(tmpPath, filePath);
};

/**
 * The floor: a baseline the checkout under test cannot change. CI writes
 * main's coverage-baseline.json, as of the commit the branch was cut from, to
 * a file and names it in COVERAGE_BASELINE_FLOOR.
 *
 * As of that commit, not main's tip: CI measures the branch tip, which lacks
 * whatever main merged since. Main's tip ratchets up after most merges, so
 * measuring a branch against it would fail branches that changed nothing
 * until they were rebased.
 *
 * Returns the floor, or what is wrong with it. A floor that was asked for and
 * cannot be read fails the check: checking without it is the hole it closes.
 */
function readFloor(floorPath: string): Baseline | string {
  let raw: unknown;
  try {
    raw = readJson<unknown>(floorPath);
  } catch (error) {
    return `The floor ${floorPath} (main's coverage-baseline.json) could not be read: ${(error as Error).message}`;
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return `The floor ${floorPath} must map each project to its four metrics, as coverage-baseline.json does`;
  }
  for (const [project, metrics] of Object.entries(raw)) {
    for (const metric of METRICS) {
      const value: unknown = (metrics as Partial<Record<Metric, unknown>> | null)?.[metric];
      if (typeof value !== 'number' || !Number.isFinite(value)) return `The floor ${floorPath}: ${project}.${metric} must be a number`;
    }
  }
  return raw as Baseline;
}

/**
 * Raises every metric of `baseline` to the floor's where the floor's is higher,
 * and adds the projects only the floor lists. Returns, per project, why the
 * floor won, for the projects where it did.
 */
function applyFloor(baseline: Baseline, floor: Baseline): Map<string, string> {
  const reasons = new Map<string, string>();
  for (const [project, floorMetrics] of Object.entries(floor)) {
    const own = baseline[project];
    if (own === undefined) {
      baseline[project] = { ...floorMetrics };
      reasons.set(project, "this branch's coverage-baseline.json has no entry");
      continue;
    }
    const lower = METRICS.filter((metric) => own[metric] < floorMetrics[metric]);
    if (lower.length === 0) continue;
    const detail = lower.map((metric) => `${metric} ${own[metric]} < ${floorMetrics[metric]}`).join(', ');
    reasons.set(project, `this branch's coverage-baseline.json is below main's (${detail})`);
    for (const metric of lower) own[metric] = floorMetrics[metric];
  }
  return reasons;
}

/**
 * `--floor-only`: the checkout's coverage-baseline.json against the floor,
 * every project, with nothing measured or written. A pull request that changes
 * only that file affects no Nx project, so no test-coverage run would ever
 * read the floor; CI's floor step runs this before any test. A lowered metric,
 * or a project main lists and the branch does not, fails.
 */
function checkBaselineAgainstFloor(
  baselinePath: string,
  floorPath: string | undefined,
): { exitCode: 0 | 1; stdout: string[]; stderr: string[] } {
  const failed = (...lines: string[]) => ({ exitCode: 1 as const, stdout: [], stderr: ['Coverage baseline check FAILED ✗\n', ...lines] });
  if (!floorPath) return failed("--floor-only needs COVERAGE_BASELINE_FLOOR: the file holding main's coverage-baseline.json");
  let baseline: Baseline;
  try {
    baseline = readJson<Baseline>(baselinePath);
  } catch (error) {
    return failed(`this branch's coverage-baseline.json could not be read: ${(error as Error).message}`);
  }
  const floor = readFloor(floorPath);
  if (typeof floor === 'string') return failed(floor);
  const reasons = applyFloor(baseline, floor);
  if (reasons.size > 0) {
    return failed(
      ...[...reasons].map(([project, reason]) => `${label(project).trimEnd()} ${reason}.`),
      '',
      'coverage-baseline.json only rises: coverage-baseline.yml raises it on main after each merge. Lowering a',
      'number or removing a project is a decision a reviewer has to agree with, so this stays red until one has.',
    );
  }
  return { exitCode: 0, stdout: ["coverage-baseline.json is at or above main's for every project."], stderr: [] };
}

/**
 * Runs the ratchet against `<root>/coverage-baseline.json` and the summaries
 * under `<root>/coverage`. `argv` takes an optional `--project <name>`; every
 * project's `test-coverage` target passes it. `--floor-only` instead checks the
 * baseline file against the floor and stops (`checkBaselineAgainstFloor`).
 * `options.floorPath` names the floor (`readFloor`).
 */
export function runCoverageCheck(
  root: string,
  argv: readonly string[],
  options: { floorPath?: string } = {},
): { exitCode: 0 | 1; stdout: string[]; stderr: string[] } {
  const baselinePath = path.join(root, 'coverage-baseline.json');
  if (argv.includes('--floor-only')) return checkBaselineAgainstFloor(baselinePath, options.floorPath);
  const flag = argv.indexOf('--project');
  const singleProject = flag !== -1 ? (argv[flag + 1] ?? null) : null;

  const baseline = readJson<Baseline>(baselinePath);

  let floorReasons = new Map<string, string>();
  if (options.floorPath) {
    const floor = readFloor(options.floorPath);
    if (typeof floor === 'string') {
      return { exitCode: 1, stdout: [], stderr: ['Coverage check FAILED ✗\n', floor] };
    }
    floorReasons = applyFloor(baseline, floor);
  }

  // A project's first run bootstraps its entry from zero.
  if (singleProject !== null && !(singleProject in baseline)) {
    baseline[singleProject] = { lines: 0, statements: 0, branches: 0, functions: 0 };
  }

  const projectEntries: [string, ProjectBaseline][] =
    singleProject !== null ? [[singleProject, baseline[singleProject]]] : Object.entries(baseline);

  const lines: string[] = [];
  const dropped: string[] = [];
  let improved = false;

  for (const [project, projectBaseline] of projectEntries) {
    // In `lines`, so it shows whether the check passes or fails: a lowered or
    // missing entry is what a reviewer has to see.
    const floorReason = floorReasons.get(project);
    if (floorReason !== undefined) lines.push(`${label(project).trimEnd()} ${floorReason}; main's is used.`);

    // A project "was tested" if its committed baseline records any coverage. Such
    // a project must keep producing real coverage: if a run yields none, its tests
    // were deleted or the run failed, and CI must fail rather than pass silently.
    // A genuinely never-tested project (all-zero baseline) is exempt.
    //
    // Scoped (`--project`) mode only, which is what every test-coverage target
    // uses: that one project's coverage was just generated, so a missing or empty
    // summary means something. In the unscoped local "print everything" mode only
    // the projects run last have a summary on disk, so absent ones are expected.
    const wasTested = singleProject !== null && METRICS.some((metric) => projectBaseline[metric] > 0);

    const summaryPath = resolveSummaryPath(root, project);
    if (summaryPath === null) {
      if (wasTested) {
        lines.push(`${label(project)}no coverage summary (was tested) ↓ DROPPED`);
        dropped.push(`${project} (no coverage summary — tests removed or run failed)`);
      } else {
        lines.push(`${label(project)}(not tested)`);
      }
      continue;
    }

    const summary = readJson<CoverageSummary>(summaryPath);
    const metricParts: string[] = [];

    for (const metric of METRICS) {
      const actualRaw = summary.total?.[metric]?.pct;
      if (actualRaw === 'Unknown') continue;

      const numericActual = typeof actualRaw === 'number' ? actualRaw : Number(actualRaw);
      if (!Number.isFinite(numericActual)) continue;

      const baselineValue = projectBaseline[metric];
      const actualValue = toTwoDecimals(numericActual);

      if (actualValue < baselineValue - TOLERANCE_PP) {
        metricParts.push(`${metric} ${baselineValue}->${actualValue} ↓ DROPPED`);
        dropped.push(`${project} (${metric}: ${baselineValue} -> ${actualValue})`);
      } else if (actualValue > baselineValue) {
        metricParts.push(`${metric} ${baselineValue}->${actualValue} ↑`);
        projectBaseline[metric] = actualValue;
        improved = true;
      } else {
        metricParts.push(`${metric} ${baselineValue}->${actualValue} =`);
      }
    }

    if (metricParts.length === 0) {
      // A summary with no numeric metrics means every metric is `Unknown`: Jest
      // instrumented nothing. With `passWithNoTests: true` (jest.preset.cjs) this
      // is exactly what deleting all of a project's tests produces — Jest still
      // writes an empty summary, so the missing-file guard above never fires. For
      // a previously-tested project that is the delete-tests loophole, so fail.
      if (wasTested) {
        lines.push(`${label(project)}coverage produced no metrics (was tested) ↓ DROPPED`);
        dropped.push(`${project} (coverage produced no metrics — tests removed or run failed)`);
      } else {
        lines.push(`${label(project)}(no numeric metrics)`);
      }
    } else {
      lines.push(`${label(project)}${metricParts.join('  ')}`);
    }
  }

  writeJsonAtomic(baselinePath, baseline);

  if (dropped.length > 0) {
    return {
      exitCode: 1,
      stdout: [],
      stderr: ['Coverage check FAILED ✗\n', ...lines, `\nCoverage dropped in: ${dropped.join(', ')}`],
    };
  }
  return {
    exitCode: 0,
    stdout: [
      'Coverage check passed ✓\n',
      ...lines,
      improved
        ? '\nBaseline raised in coverage-baseline.json. Only coverage-baseline.yml commits it, on main after the merge;' +
          ' on a branch, undo it with `git checkout -- coverage-baseline.json`.'
        : '\nNo baseline changes.',
    ],
    stderr: [],
  };
}
