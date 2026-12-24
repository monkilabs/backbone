import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

// verify-workflow-shells.mjs reads .github/ in the working directory, so each
// test writes one into a temp directory and runs the real script there.

const SCRIPT = fileURLToPath(new URL('../../bin/verify-workflow-shells.mjs', import.meta.url));

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function verify(files: Record<string, string>): { code: number | null; out: string; err: string } {
  const root = mkdtempSync(path.join(tmpdir(), 'workflow shells '));
  roots.push(root);
  for (const [rel, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    writeFileSync(path.join(root, rel), content);
  }
  const r = spawnSync(process.execPath, [SCRIPT], { cwd: root, encoding: 'utf8' });
  return { code: r.status, out: r.stdout, err: r.stderr };
}

const workflow = (step: string) => `name: ci
on: push
jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - name: Probe
${step}
`;
const WORKFLOW = '.github/workflows/ci.yml';

describe('verify-workflow-shells.mjs', () => {
  it('fails a piped run block without a shell, and names the step', () => {
    const r = verify({ [WORKFLOW]: workflow('        run: |\n          ./probe.sh | tee log') });
    expect(r.code).toBe(1);
    expect(r.err).toContain('.github/workflows/ci.yml:8  Probe');
  });

  it('fails a piped one-line run', () => {
    expect(verify({ [WORKFLOW]: workflow('        run: ./probe.sh | tee log') }).code).toBe(1);
  });

  it('reads composite actions too', () => {
    const r = verify({
      '.github/actions/probe/action.yml':
        'name: probe\nruns:\n  using: composite\n  steps:\n    - name: Probe\n      run: |\n        ./probe.sh | tee log\n',
    });
    expect(r.code).toBe(1);
    expect(r.err).toContain('.github/actions/probe/action.yml:5  Probe');
  });

  it.each([
    ['`shell: bash`', '        shell: bash\n        run: |\n          ./probe.sh | tee log'],
    ['`shell: bash` after the run block', '        run: |\n          ./probe.sh | tee log\n        shell: bash'],
    ['`set -o pipefail` in the block', '        run: |\n          set -euo pipefail\n          ./probe.sh | tee log'],
    ['an opt-out that gives its reason', '        run: |\n          # no-pipefail: grep -q stops reading at its first match\n          ./probe.sh | grep -q ok'],
    ['no pipe at all', '        run: |\n          # a | in a comment\n          ./probe.sh'],
  ])('passes a step with %s', (_what, step) => {
    const r = verify({ [WORKFLOW]: workflow(step) });
    expect(r.err).toBe('');
    expect(r.code).toBe(0);
    expect(r.out).toBe('[workflow-shells] 1 workflow files checked, no unguarded pipes.\n');
  });

  it('refuses an opt-out without a reason', () => {
    expect(verify({ [WORKFLOW]: workflow('        run: |\n          # no-pipefail:\n          ./probe.sh | grep -q ok') }).code).toBe(1);
  });

  it('passes a repository without workflows', () => {
    expect(verify({}).out).toContain('0 workflow files checked');
  });
});
