import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { FIX_INSTRUCTIONS } from './fix-instructions.js';
import { exists } from './repo.js';
import type { CheckReport, CheckResult } from './report.js';

/** Directory (relative to the audited repo) where fix commands are written. */
export const FIX_COMMANDS_SUBDIR = join('.claude', 'commands', 'backbone');

/** Exposed for tests: every check id must have fix instructions. */
export function fixInstructionIds(): string[] {
  return Object.keys(FIX_INSTRUCTIONS);
}

function fixCommandMarkdown(result: CheckResult): string {
  const instructions = FIX_INSTRUCTIONS[result.id];
  if (!instructions) {
    throw new Error(`No fix instructions defined for check "${result.id}"`);
  }
  return `---
description: "Fix backbone check: ${result.label}"
---

The \`backbone check\` audit found this repo failing the **${result.label}** requirement (check \`${result.id}\`, ${result.level}).${result.detail ? `\nReported detail: ${result.detail}.` : ''}

${instructions}

When you believe the fix is complete, verify it:

\`\`\`bash
npx @monkilabs/backbone check .
\`\`\`

Confirm the "${result.label}" line shows a pass. If it still fails, keep fixing — do not declare success while this check fails. Finally, summarize what you changed.
`;
}

export interface FixCommandsResult {
  /** Relative paths (from the audited repo) of command files written. */
  written: string[];
  /** Relative paths of stale command files removed because their check now passes. */
  removed: string[];
}

/**
 * Writes one Claude Code slash command per failing check into
 * `<targetDir>/.claude/commands/backbone/`, and removes commands for checks
 * that now pass. Running `/fix-<check>` in Claude Code applies the fix.
 */
export async function writeFixCommands(
  targetDir: string,
  report: CheckReport,
): Promise<FixCommandsResult> {
  const dir = join(targetDir, FIX_COMMANDS_SUBDIR);
  const written: string[] = [];
  const removed: string[] = [];
  for (const result of report.results) {
    const relative = join(FIX_COMMANDS_SUBDIR, `fix-${result.id}.md`);
    const file = join(targetDir, relative);
    if (!result.passed) {
      await mkdir(dir, { recursive: true });
      await writeFile(file, fixCommandMarkdown(result));
      written.push(relative);
    } else if (await exists(file)) {
      await rm(file);
      removed.push(relative);
    }
  }

  // Sweep commands left by an older backbone whose check has since been renamed
  // or dropped (e.g. `renovate` → `dependency-updates`). Without this they sit
  // in the repo forever telling the agent to fix something nothing checks.
  // Safe because this directory is backbone-owned: it only ever holds files
  // this function wrote.
  const live = new Set(report.results.map((r) => `fix-${r.id}.md`));
  for (const entry of await readdir(dir).catch(() => [])) {
    if (!entry.startsWith('fix-') || !entry.endsWith('.md') || live.has(entry)) continue;
    await rm(join(dir, entry));
    removed.push(join(FIX_COMMANDS_SUBDIR, entry));
  }

  return { written, removed };
}
