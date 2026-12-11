/**
 * Runs one real `run:` step of a template workflow the way GitHub runs it,
 * with fake commands first on PATH, so a step's logic is tested as written
 * instead of as a copy.
 *
 * A step with `shell: bash` runs as `bash --noprofile --norc -eo pipefail
 * <file>`; one with no `shell:` runs as GitHub's default `bash -e <file>`,
 * without pipefail.
 *
 * The environment is built from scratch, not copied from this process: a test
 * started from a git hook would otherwise hand GIT_DIR to every `git` the step
 * runs, and a scratch repository would write into the real one.
 */
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const TEMPLATES = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../templates');

export function readTemplate(rel: string): string {
  return readFileSync(path.join(TEMPLATES, rel), 'utf8');
}

export interface Step {
  name: string;
  /** `shell: bash` was set, so pipefail is on. */
  bash: boolean;
  /** The `run: |` body, dedented. */
  run: string;
  /** The step's `env:` entries, as written. */
  env: Record<string, string>;
}

const indentOf = (line: string) => line.length - line.trimStart().length;

/** The lines indented deeper than `indent` that follow `start`, blank lines included. */
function blockAfter(lines: string[], start: number, indent: number): string[] {
  const block: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (line.trim() !== '' && indentOf(line) <= indent) break;
    block.push(line);
  }
  while (block.length > 0 && block[block.length - 1].trim() === '') block.pop();
  return block;
}

/** The step named `name` in a workflow's text; throws, so a renamed step fails its tests loudly. */
export function findStep(content: string, name: string): Step {
  const lines = content.split('\n');
  const at = lines.findIndex((l) => l.trim() === `- name: ${name}`);
  if (at === -1) throw new Error(`no step named "${name}"`);
  const stepIndent = indentOf(lines[at]);
  const body = blockAfter(lines, at, stepIndent);
  const keyIndent = stepIndent + 2;
  const key = (k: string) => body.findIndex((l) => indentOf(l) === keyIndent && l.trimStart().startsWith(`${k}:`));

  const runAt = key('run');
  if (runAt === -1 || !/run: \|\s*$/.test(body[runAt])) throw new Error(`step "${name}" has no run: | body`);
  const run = blockAfter(body, runAt, keyIndent);
  const pad = Math.min(...run.filter((l) => l.trim()).map(indentOf));

  const env: Record<string, string> = {};
  const envAt = key('env');
  if (envAt !== -1) {
    for (const line of blockAfter(body, envAt, keyIndent)) {
      const m = line.match(/^\s+([A-Z_][A-Z0-9_]*): (.*)$/);
      if (m) env[m[1]] = m[2];
    }
  }

  const shellAt = key('shell');
  return {
    name,
    bash: shellAt !== -1 && body[shellAt].trim() === 'shell: bash',
    run: run.map((l) => l.slice(pad)).join('\n'),
    env,
  };
}

/** The `name:` of every step, in order. */
export function stepNames(content: string): string[] {
  return content
    .split('\n')
    .map((l) => l.match(/^\s+- name: (.*)$/)?.[1])
    .filter((n): n is string => n !== undefined);
}

/** Temporary directories, removed by {@link cleanUp}. */
const roots: string[] = [];

export function scratchDir(prefix: string): string {
  const root = mkdtempSync(path.join(tmpdir(), prefix));
  roots.push(root);
  return root;
}

export function cleanUp(): void {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
}

export interface StepResult {
  code: number | null;
  out: string;
  outputs: Record<string, string>;
  summary: string;
}

export function runStep(
  step: Step,
  { env = {}, fakes = {}, cwd }: { env?: Record<string, string>; fakes?: Record<string, string>; cwd?: string },
): StepResult {
  const root = scratchDir('workflow-step-');
  const bin = path.join(root, 'bin');
  mkdirSync(bin);
  for (const [name, body] of Object.entries(fakes)) {
    writeFileSync(path.join(bin, name), body);
    chmodSync(path.join(bin, name), 0o755);
  }
  const script = path.join(root, 'step.sh');
  const output = path.join(root, 'output');
  const summary = path.join(root, 'summary');
  writeFileSync(script, step.run);
  writeFileSync(output, '');
  writeFileSync(summary, '');
  const flags = step.bash ? ['--noprofile', '--norc', '-eo', 'pipefail'] : ['-e'];
  const r = spawnSync('bash', [...flags, script], {
    encoding: 'utf8',
    cwd: cwd ?? root,
    env: {
      PATH: `${bin}:${process.env['PATH'] ?? ''}`,
      HOME: root,
      GIT_CONFIG_NOSYSTEM: '1',
      GITHUB_OUTPUT: output,
      GITHUB_STEP_SUMMARY: summary,
      ...env,
    },
  });
  const outputs: Record<string, string> = {};
  for (const line of readFileSync(output, 'utf8').split('\n')) {
    const eq = line.indexOf('=');
    if (eq > 0) outputs[line.slice(0, eq)] = line.slice(eq + 1);
  }
  return { code: r.status, out: `${r.stdout}${r.stderr}`, outputs, summary: readFileSync(summary, 'utf8') };
}
