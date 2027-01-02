import { CONFIG_FILE, type CheckConfig } from './config.js';
import type { FixCommandsResult } from './fix-commands.js';
import { describeRepo, formatSharedSpecs, type CheckReport, type CheckResult } from './report.js';
import { BACKBONE_VERSION } from './shared-specs.js';

/** What `--app` finds: where the repo has left the baseline and nobody wrote down why. */
export interface Drift {
  passed: boolean;
  /** Failing checks, required and recommended, without an exception. */
  unexplained: CheckResult[];
  /** Failing checks somebody decided to live with. */
  excepted: { result: CheckResult; reason: string }[];
  /** What is wrong in backbone.json itself. An exception nobody needs would hide the next real difference. */
  problems: string[];
}

export function findDrift({ results }: CheckReport, { exceptions, problems }: CheckConfig): Drift {
  const reasons = new Map(exceptions.map(({ check, reason }) => [check, reason]));
  const failing = results.filter((result) => !result.passed);
  const excepted = failing.flatMap((result) => {
    const reason = reasons.get(result.id);
    return reason === undefined ? [] : [{ result, reason }];
  });
  const unneeded = exceptions.flatMap(({ check }) => {
    const result = results.find(({ id }) => id === check);
    if (!result) return [`There is no check \`${check}\`.`];
    if (!result.passed) return [];
    return [`\`${check}\` ${result.notApplicable ? "doesn't apply here" : 'passes now'}. Delete its exception.`];
  });
  const unexplained = failing.filter(({ id }) => !reasons.has(id));
  const allProblems = [...problems, ...unneeded];
  return { passed: unexplained.length === 0 && allProblems.length === 0, unexplained, excepted, problems: allProblems };
}

/** Shorter than the audit: what needs somebody, and the id to name in an exception. */
export function formatDrift(report: CheckReport, drift: Drift): string {
  const lines = [`Backbone ${BACKBONE_VERSION} — ${report.targetDir}`, ...describeRepo(report), ''];
  const section = (title: string, entries: string[]): void => {
    if (entries.length > 0) lines.push(title, ...entries.map((entry) => `  ${entry}`), '');
  };
  section(
    'Drift:',
    drift.unexplained.map(({ id, label, detail }) => `✘ ${id}: ${label}${detail ? ` — ${detail}` : ''}`),
  );
  section(
    `Exceptions in ${CONFIG_FILE}:`,
    drift.excepted.map(({ result, reason }) => `– ${result.id}: ${reason}`),
  );
  section(
    `Wrong in ${CONFIG_FILE}:`,
    drift.problems.map((problem) => `✘ ${problem}`),
  );
  lines.push(...formatSharedSpecs(report), '');

  const applicable = report.results.filter((result) => !result.notApplicable);
  const passing = applicable.filter((result) => result.passed);
  lines.push(`${passing.length}/${applicable.length} checks pass, ${drift.excepted.length} with a written exception.`);
  if (drift.passed) return [...lines, 'PASS — no drift from the baseline.'].join('\n');
  const reasons = [
    ...(drift.unexplained.length > 0 ? [`${drift.unexplained.length} check(s) fail without an exception`] : []),
    ...(drift.problems.length > 0 ? [`${drift.problems.length} entry(s) in ${CONFIG_FILE} need a correction`] : []),
  ];
  return [...lines, `FAIL — ${reasons.join(', ')}.`].join('\n');
}

export type CheckStatus = 'pass' | 'fail' | 'excepted' | 'not-applicable';

/** The report for a machine. It holds no absolute path, so the same commit gives the same text everywhere. */
export function reportAsJson(report: CheckReport, passed: boolean, drift?: Drift, fixCommands?: FixCommandsResult) {
  const reasons = new Map(drift?.excepted.map(({ result, reason }) => [result.id, reason]));
  const statusOf = (result: CheckResult): CheckStatus => {
    if (result.notApplicable) return 'not-applicable';
    if (result.passed) return 'pass';
    return reasons.has(result.id) ? 'excepted' : 'fail';
  };
  return {
    backbone: BACKBONE_VERSION,
    mode: drift ? 'app' : 'audit',
    passed,
    profiles: report.profiles,
    ...(report.layout !== undefined && { layout: report.layout }),
    checks: report.results.map((result) => ({
      id: result.id,
      label: result.label,
      level: result.level,
      status: statusOf(result),
      ...(result.detail !== undefined && { detail: result.detail }),
      ...(reasons.has(result.id) && { reason: reasons.get(result.id) }),
    })),
    ...(drift && { problems: drift.problems }),
    sharedSpecs: report.sharedSpecs,
    ...(fixCommands && { fixCommands }),
  };
}
