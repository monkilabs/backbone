import type { Layout } from './config.js';
import type { Profile } from './profiles.js';
import type { SharedSpecUse } from './shared-specs.js';

export type CheckLevel = 'required' | 'recommended';

export interface CheckResult {
  id: string;
  label: string;
  level: CheckLevel;
  /** True as well when the check doesn't apply. */
  passed: boolean;
  /** The question doesn't come up in this repo; `detail` says why. */
  notApplicable?: true;
  /** Present on failures (what is missing) and on not-applicable passes. */
  detail?: string;
}

export interface CheckReport {
  targetDir: string;
  profiles: Profile[];
  /** Where the profiles come from: `found in the repo`, `backbone.json` or `--profile`. */
  profilesFrom: string;
  /** What backbone.json says about the repo's shape, when it says so. */
  layout?: Layout;
  results: CheckResult[];
  sharedSpecs: SharedSpecUse[];
  requiredFailed: number;
  recommendedFailed: number;
}

/** What the repo is held to: `Profiles: web, convex (found in the repo)`, and its layout when it has declared one. */
export const describeRepo = ({ profiles, profilesFrom, layout }: CheckReport): string[] => [
  `Profiles: ${profiles.length === 0 ? 'none found' : `${profiles.join(', ')} (${profilesFrom})`}`,
  ...(layout === undefined ? [] : [`Layout: ${layout} (backbone.json)`]),
];

export function formatSharedSpecs({ sharedSpecs }: CheckReport): string[] {
  return [
    'Shared specs the tests run:',
    ...sharedSpecs.map(({ name, files }) => (files.length > 0 ? `  ✔ ${name} — ${files.join(', ')}` : `  – ${name} — no test imports it`)),
  ];
}

export function formatReport(report: CheckReport): string {
  const lines: string[] = [`Backbone baseline — ${report.targetDir}`, ...describeRepo(report), ''];
  const applicable = report.results.filter((r) => !r.notApplicable);
  for (const level of ['required', 'recommended'] as const) {
    lines.push(level === 'required' ? 'Required:' : 'Recommended:');
    for (const result of applicable.filter((r) => r.level === level)) {
      const mark = result.passed ? '✔' : '✘';
      const suffix = !result.passed && result.detail ? ` — ${result.detail}` : '';
      lines.push(`  ${mark} ${result.label}${suffix}`);
    }
    lines.push('');
  }
  const skipped = report.results.filter((r) => r.notApplicable);
  if (skipped.length > 0) lines.push(`Not applicable: ${skipped.map(({ id }) => id).join(', ')}`, '');
  lines.push(...formatSharedSpecs(report), '');

  const requiredTotal = applicable.filter((r) => r.level === 'required').length;
  const recommendedTotal = applicable.length - requiredTotal;
  lines.push(
    `Required: ${requiredTotal - report.requiredFailed}/${requiredTotal} passed. ` +
      `Recommended: ${recommendedTotal - report.recommendedFailed}/${recommendedTotal} passed.`,
  );
  lines.push(
    report.requiredFailed === 0
      ? 'PASS — the repo meets the baseline.'
      : `FAIL — ${report.requiredFailed} required check(s) failed.`,
  );
  return lines.join('\n');
}
