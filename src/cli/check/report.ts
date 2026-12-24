export type CheckLevel = 'required' | 'recommended';

export interface CheckResult {
  id: string;
  label: string;
  level: CheckLevel;
  passed: boolean;
  /** Present on failures (what is missing) and on not-applicable passes. */
  detail?: string;
}

export interface CheckReport {
  targetDir: string;
  results: CheckResult[];
  requiredFailed: number;
  recommendedFailed: number;
}

export function formatReport(report: CheckReport): string {
  const lines: string[] = [`Backbone baseline — ${report.targetDir}`, ''];
  for (const level of ['required', 'recommended'] as const) {
    lines.push(level === 'required' ? 'Required:' : 'Recommended:');
    for (const result of report.results.filter((r) => r.level === level)) {
      const mark = result.passed ? '✔' : '✘';
      const suffix = !result.passed && result.detail ? ` — ${result.detail}` : '';
      lines.push(`  ${mark} ${result.label}${suffix}`);
    }
    lines.push('');
  }
  const requiredTotal = report.results.filter((r) => r.level === 'required').length;
  const recommendedTotal = report.results.length - requiredTotal;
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
