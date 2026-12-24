import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

// verify-workflow-yaml.mjs takes the tree to check as its first argument, so each
// test writes a small .github/ into a temp directory and runs the real script
// against it, in a real node process, exactly as CI does.

const SCRIPT = fileURLToPath(new URL('../../bin/verify-workflow-yaml.mjs', import.meta.url));

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function tree(files: Record<string, string>): string {
  const root = mkdtempSync(path.join(tmpdir(), 'workflow-yaml-'));
  roots.push(root);
  for (const [rel, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    writeFileSync(path.join(root, rel), content);
  }
  return root;
}

function verify(root: string): { code: number | null; out: string; err: string } {
  const r = spawnSync(process.execPath, [SCRIPT, root], { encoding: 'utf8' });
  return { code: r.status, out: r.stdout, err: r.stderr };
}

const ACTION = '.github/actions/setup/action.yml';
const WORKFLOW = '.github/workflows/ci.yml';

// `token` is required with no default; `region` is required but defaulted, so a
// caller may omit it. Both are wired into the step's env.
const composite = ({ tokenRequired = 'required: true', regionEnv = 'REGION: ${{ inputs.region }}' } = {}) => `name: setup
description: shared setup
inputs:
  token:
    description: an API token
    ${tokenRequired}
  region:
    description: where to deploy
    required: true
    default: eu
runs:
  using: composite
  steps:
    - shell: bash
      env:
        TOKEN: \${{ inputs.token }}
        ${regionEnv}
      run: echo ok
`;

const workflow = (withLines: string, uses = './.github/actions/setup') => `name: ci
on: push
jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - name: Setup
        uses: ${uses}
${withLines}
`;

const WITH_TOKEN = '        with:\n          token: abc';

it('passes a tree whose workflows and composites agree', () => {
  const r = verify(tree({ [ACTION]: composite(), [WORKFLOW]: workflow(WITH_TOKEN) }));
  expect(r.code).toBe(0);
  expect(r.out).toContain(
    '2 files parsed strictly, 1 composite(s) and 0 reusable workflow(s) checked against every call site.',
  );
});

it('passes an empty tree', () => {
  const r = verify(tree({}));
  expect(r.code).toBe(0);
  expect(r.out).toContain('0 files parsed strictly');
});

describe('rule A: unique keys', () => {
  // It has happened: a duplicated `required:` merged green, GitHub refused to
  // load the action, and the next deploy died at its first job.
  it('rejects a duplicated key in a composite, and then every call to it', () => {
    const r = verify(
      tree({
        [ACTION]: composite({ tokenRequired: 'required: true\n    required: true' }),
        [WORKFLOW]: workflow(WITH_TOKEN),
      }),
    );
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/\.github\/actions\/setup\/action\.yml: DUPLICATE_KEY/);
    expect(r.err).toContain('uses ./.github/actions/setup but no such composite parses');
  });

  it('rejects a duplicated key in a workflow', () => {
    const dup = workflow(WITH_TOKEN).replace('runs-on: ubuntu-latest', 'runs-on: ubuntu-latest\n    runs-on: ubuntu-24.04');
    const r = verify(tree({ [ACTION]: composite(), [WORKFLOW]: dup }));
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/\.github\/workflows\/ci\.yml: DUPLICATE_KEY/);
  });
});

describe('rule B: every call passes the contract', () => {
  it('rejects an input the composite does not declare', () => {
    const r = verify(tree({ [ACTION]: composite(), [WORKFLOW]: workflow(`${WITH_TOKEN}\n          tokn: typo`) }));
    expect(r.code).toBe(1);
    expect(r.err).toContain("passes 'tokn', which .github/actions/setup/action.yml does not declare");
  });

  it('rejects a call that omits a required input with no default', () => {
    const r = verify(tree({ [ACTION]: composite(), [WORKFLOW]: workflow('        with:\n          region: us') }));
    expect(r.code).toBe(1);
    expect(r.err).toContain("does not pass required input 'token'");
  });

  it('accepts omitting a required input that has a default', () => {
    // WITH_TOKEN never passes `region`, whose default is `eu`.
    expect(verify(tree({ [ACTION]: composite(), [WORKFLOW]: workflow(WITH_TOKEN) })).code).toBe(0);
  });

  it('rejects a call to a composite that does not exist', () => {
    const r = verify(tree({ [ACTION]: composite(), [WORKFLOW]: workflow(WITH_TOKEN, './.github/actions/missing') }));
    expect(r.code).toBe(1);
    expect(r.err).toContain('uses ./.github/actions/missing but no such composite parses');
  });
});

describe('rule C: every declared input is wired', () => {
  // So has this: an input declared but never put into the step env, so the
  // script's `set -u` died on its first reference, at deploy time.
  it('rejects a declared input that nothing references', () => {
    const r = verify(tree({ [ACTION]: composite({ regionEnv: 'UNRELATED: x' }), [WORKFLOW]: workflow(WITH_TOKEN) }));
    expect(r.code).toBe(1);
    expect(r.err).toContain("input 'region' is declared but never referenced as inputs.region");
  });
});

describe('reusable workflows', () => {
  // A nightly run calls e2e.yml from a schedule, which no pull request starts,
  // so a broken call would otherwise first fail at night.
  const CALLED = '.github/workflows/e2e.yml';
  const CALLER = '.github/workflows/nightly.yml';

  // `scope` is required with no default; `browser` has one. `TOKEN` is a
  // required secret, `BEACON` an optional one. All four are referenced.
  const called = ({
    browserRef = '${{ inputs.browser }}',
    beaconRef = '${{ secrets.BEACON }}',
  } = {}) => `name: e2e
on:
  workflow_call:
    inputs:
      scope:
        type: string
        required: true
      browser:
        type: string
        default: chromium
    secrets:
      TOKEN:
        required: true
      BEACON:
        required: false
jobs:
  e2e:
    runs-on: ubuntu-latest
    steps:
      - env:
          SCOPE: \${{ inputs.scope }}
          BROWSER: ${browserRef}
          TOKEN: \${{ secrets.TOKEN }}
          BEACON: ${beaconRef}
        run: echo ok
`;

  const caller = (body: string) => `name: nightly
on:
  schedule:
    - cron: '0 3 * * *'
jobs:
  e2e:
    uses: ./.github/workflows/e2e.yml
${body}
`;

  const GOOD = '    with:\n      scope: all\n    secrets:\n      TOKEN: x';

  it('passes a call that keeps the contract, and counts the callee', () => {
    const r = verify(tree({ [CALLED]: called(), [CALLER]: caller(GOOD) }));
    expect(r.code).toBe(0);
    expect(r.out).toContain(
      '0 composite(s) and 1 reusable workflow(s) checked against every call site.',
    );
  });

  it('accepts `secrets: inherit`', () => {
    const r = verify(
      tree({
        [CALLED]: called(),
        [CALLER]: caller('    with:\n      scope: all\n    secrets: inherit'),
      }),
    );
    expect(r.code).toBe(0);
  });

  it('rejects an input the workflow does not declare', () => {
    const r = verify(
      tree({
        [CALLED]: called(),
        [CALLER]: caller(
          '    with:\n      scope: all\n      browsr: webkit\n    secrets:\n      TOKEN: x',
        ),
      }),
    );
    expect(r.code).toBe(1);
    expect(r.err).toContain(
      "passes input 'browsr', which .github/workflows/e2e.yml does not declare",
    );
  });

  it('rejects a call that omits a required input with no default', () => {
    const r = verify(
      tree({
        [CALLED]: called(),
        [CALLER]: caller('    with:\n      browser: webkit\n    secrets:\n      TOKEN: x'),
      }),
    );
    expect(r.code).toBe(1);
    expect(r.err).toContain("does not pass required input 'scope' of .github/workflows/e2e.yml");
  });

  it('rejects a secret the workflow does not declare, and a missing required one', () => {
    const r = verify(
      tree({
        [CALLED]: called(),
        [CALLER]: caller('    with:\n      scope: all\n    secrets:\n      TOKN: x'),
      }),
    );
    expect(r.code).toBe(1);
    expect(r.err).toContain(
      "passes secret 'TOKN', which .github/workflows/e2e.yml does not declare",
    );
    expect(r.err).toContain("does not pass required secret 'TOKEN' of .github/workflows/e2e.yml");
  });

  it('rejects a call to a workflow that cannot be called', () => {
    const notCallable = called().replace('  workflow_call:', '  workflow_dispatch:');
    const r = verify(tree({ [CALLED]: notCallable, [CALLER]: caller(GOOD) }));
    expect(r.code).toBe(1);
    expect(r.err).toContain(
      'uses ./.github/workflows/e2e.yml but no such workflow parses with an on.workflow_call trigger',
    );
  });

  it('rejects a declared input or secret the workflow never references', () => {
    const r = verify(
      tree({ [CALLED]: called({ browserRef: 'x', beaconRef: 'y' }), [CALLER]: caller(GOOD) }),
    );
    expect(r.code).toBe(1);
    expect(r.err).toContain("input 'browser' is declared but never referenced as inputs.browser");
    expect(r.err).toContain("secret 'BEACON' is declared but never referenced as secrets.BEACON");
  });
});
