import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Coverage ratchet: compares each project's jest coverage summary against
 * coverage-baseline.json. Improvements raise the baseline (committed), drops
 * beyond the tolerance fail the run — coverage can only go up.
 *
 * Wired as the `test-coverage` target:
 *   npx jest --config=<project>/jest.config.ts --coverage
 *   npx tsx scripts/check-coverage.ts --project <name>
 */

type Metric = 'lines' | 'statements' | 'branches' | 'functions';

type ProjectBaseline = Record<Metric, number>;
type Baseline = Record<string, ProjectBaseline>;

type CoverageMetric = {
  pct: number | 'Unknown' | string;
};

type CoverageSummary = {
  total?: Partial<Record<Metric, CoverageMetric>>;
};

const METRICS: Metric[] = ['lines', 'statements', 'branches', 'functions'];

// V8 branch-counting produces slightly different totals on macOS vs Linux
// (same source, different bytecode instrumentation). 0.3 pp absorbs that
// noise while still catching real regressions (typical drops from deleted
// tests are ≥1 pp).
const TOLERANCE_PP = 0.3;

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');
const baselinePath = path.join(repoRoot, 'coverage-baseline.json');

const toTwoDecimals = (value: number): number => Math.round(value * 100) / 100;
const pad = (value: string, width: number): string => value.padEnd(width, ' ');

const readJson = <T>(filePath: string): T => {
  const content = readFileSync(filePath, 'utf8');
  return JSON.parse(content) as T;
};

/**
 * Coverage summaries land where each jest.config's coverageDirectory points:
 * apps/<p> → coverage/apps/<p>, packages/<p> → coverage/packages/<p>, and
 * root-level projects (convex) → coverage/<p>.
 */
const resolveSummaryPath = (project: string): string | null => {
  const candidates = [
    path.join(repoRoot, 'coverage', 'apps', project, 'coverage-summary.json'),
    path.join(repoRoot, 'coverage', 'packages', project, 'coverage-summary.json'),
    path.join(repoRoot, 'coverage', project, 'coverage-summary.json'),
  ];
  return candidates.find((candidate) => existsSync(candidate)) ?? null;
};

// Optional --project <name> flag: restrict check to a single project.
const singleProject: string | null = (() => {
  const idx = process.argv.indexOf('--project');
  return idx !== -1 ? (process.argv[idx + 1] ?? null) : null;
})();

const baseline = readJson<Baseline>(baselinePath);

// Auto-initialise baseline entry for new projects so the first run bootstraps.
if (singleProject !== null && !(singleProject in baseline)) {
  baseline[singleProject] = { lines: 0, statements: 0, branches: 0, functions: 0 };
}

const projectEntries: [string, ProjectBaseline][] =
  singleProject !== null
    ? [[singleProject, baseline[singleProject] as ProjectBaseline]]
    : (Object.entries(baseline) as [string, ProjectBaseline][]);

const lines: string[] = [];
const droppedDetails: string[] = [];

for (const [project, projectBaseline] of projectEntries) {
  const summaryPath = resolveSummaryPath(project);
  if (summaryPath === null) {
    lines.push(`  ${pad(project + ':', 10)}(not tested)`);
    continue;
  }

  const summary = readJson<CoverageSummary>(summaryPath);
  const metricParts: string[] = [];

  for (const metric of METRICS) {
    const metricData = summary.total?.[metric];
    const actualRaw = metricData?.pct;

    if (actualRaw === 'Unknown') {
      continue;
    }

    const numericActual = typeof actualRaw === 'number' ? actualRaw : Number(actualRaw);
    if (!Number.isFinite(numericActual)) {
      continue;
    }

    const baselineValue = projectBaseline[metric];
    const actualValue = toTwoDecimals(numericActual);

    if (actualValue < baselineValue - TOLERANCE_PP) {
      metricParts.push(`${metric} ${baselineValue}->${actualValue} ↓ DROPPED`);
      droppedDetails.push(`${project} (${metric}: ${baselineValue} -> ${actualValue})`);
      continue;
    }

    if (actualValue > baselineValue) {
      metricParts.push(`${metric} ${baselineValue}->${actualValue} ↑`);
      projectBaseline[metric] = actualValue;
      continue;
    }

    metricParts.push(`${metric} ${baselineValue}->${actualValue} =`);
  }

  if (metricParts.length === 0) {
    lines.push(`  ${pad(project + ':', 10)}(no numeric metrics)`);
  } else {
    lines.push(`  ${pad(project + ':', 10)}${metricParts.join('  ')}`);
  }
}

writeFileSync(baselinePath, `${JSON.stringify(baseline, null, 2)}\n`, 'utf8');

if (droppedDetails.length > 0) {
  console.error('Coverage check FAILED ✗\n');
  for (const line of lines) {
    console.error(line);
  }
  console.error(`\nCoverage dropped in: ${droppedDetails.join(', ')}`);
  process.exit(1);
}

console.log('Coverage check passed ✓\n');
for (const line of lines) {
  console.log(line);
}
