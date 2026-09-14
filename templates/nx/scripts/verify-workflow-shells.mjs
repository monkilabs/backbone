#!/usr/bin/env node
/**
 * Fails when a workflow step pipes a command without asking for pipefail.
 *
 * GitHub runs a `run:` block with no `shell:` key as `bash -e {0}`. That is NOT
 * `bash -eo pipefail` — you only get pipefail by writing `shell: bash`
 * explicitly. So `some-command | tee log` exits with tee's status, always 0,
 * and the step reports success no matter what the command did.
 *
 * This is not a style rule. In MON-472 it made an alerting workflow incapable
 * of ever failing: the probe piped its output into `tee` so the Telegram body
 * could be built from it, and a `down` verdict came back as a green run with no
 * message sent. Nothing in jest, tsc or eslint can see that.
 *
 * Reproduce the trap:
 *   bash -e -c 'false | tee /dev/null'; echo $?           # 0
 *   bash -eo pipefail -c 'false | tee /dev/null'; echo $? # 1
 *
 * Run via `npm run verify:workflow-shells` (CI runs it alongside the other
 * guards). Deliberately a text scan rather than a YAML parse: it has to work on
 * a workflow this repo can't currently install a parser for, and the shapes it
 * looks for are unambiguous.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const ROOTS = ['.github/workflows', '.github/actions'];

function workflowFiles() {
  const files = [];
  for (const root of ROOTS) {
    let entries;
    try {
      entries = readdirSync(root, { withFileTypes: true });
    } catch {
      continue; // a root that doesn't exist is not a failure
    }
    for (const entry of entries) {
      const path = join(root, entry.name);
      if (entry.isDirectory()) {
        for (const nested of readdirSync(path)) {
          if (nested.endsWith('.yml') || nested.endsWith('.yaml')) files.push(join(path, nested));
        }
      } else if (entry.name.endsWith('.yml') || entry.name.endsWith('.yaml')) {
        files.push(path);
      }
    }
  }
  return files.sort();
}

/**
 * Walks a workflow's lines, tracking the current step: whether it declared
 * `shell:`, and whether its `run:` body contains a pipeline. Steps start at a
 * `- ` list item at the step indent level.
 */
function offendingSteps(file) {
  const lines = readFileSync(file, 'utf8').split('\n');
  const offenders = [];

  let step = null;
  let runIndent = null;

  const finish = () => {
    if (step && step.piped && !step.hasShell && !step.optedOut) offenders.push(step);
    step = null;
    runIndent = null;
  };

  lines.forEach((line, i) => {
    const indent = line.length - line.trimStart().length;
    const trimmed = line.trim();

    // Inside a run: block — collect until the indentation drops back.
    if (runIndent !== null) {
      if (trimmed !== '' && indent <= runIndent) {
        runIndent = null;
      } else {
        // `set -o pipefail` in the body is the other legitimate way to ask for
        // it, and several steps here predate `shell: bash`.
        if (trimmed.startsWith('set ') && trimmed.includes('pipefail')) step.hasShell = true;
        // Opt out where pipefail would be *wrong*: a reader that exits early
        // (`grep -q`, `head -1`) SIGPIPEs its writer, and under pipefail that
        // 141 becomes a failed pipeline. Must carry a reason.
        if (/^#\s*no-pipefail:\s*\S/.test(trimmed)) step.optedOut = true;
        // A `|` inside a comment or a quoted awk/jq program is still a pipeline
        // often enough that flagging it is the safer default; `shell: bash`
        // costs one line and is never wrong.
        if (!trimmed.startsWith('#') && trimmed.includes('|')) step.piped = true;
        return;
      }
    }

    // New step in a steps: list.
    if (trimmed.startsWith('- ') && /(^|\s)(name|uses|run):/.test(trimmed)) {
      finish();
      step = {
        file,
        line: i + 1,
        name: trimmed.replace(/^-\s*name:\s*/, ''),
        hasShell: false,
        piped: false,
        optedOut: false,
      };
    }

    if (step === null) return;
    if (/^shell:\s*bash\b/.test(trimmed)) step.hasShell = true;
    if (/^run:\s*\|/.test(trimmed)) {
      runIndent = indent;
    } else if (/^run:\s*\S/.test(trimmed)) {
      if (trimmed.includes('|')) step.piped = true;
    }
  });
  finish();

  return offenders;
}

const offenders = workflowFiles().flatMap(offendingSteps);

if (offenders.length > 0) {
  console.error(
    [
      '',
      'These workflow steps pipe a command without `shell: bash`, so the step',
      "cannot fail when the command does — bash's default in Actions has no pipefail:",
      '',
      ...offenders.map((o) => `  ${o.file}:${o.line}  ${o.name}`),
      '',
      'Add `shell: bash` to the step (or `set -o pipefail` inside the run block).',
      '',
    ].join('\n'),
  );
  process.exit(1);
}

console.log(
  `[workflow-shells] ${workflowFiles().length} workflow files checked, no unguarded pipes.`,
);
