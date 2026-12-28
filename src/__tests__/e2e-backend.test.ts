import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

/*
 * How a generated app's scripts/e2e-backend.sh retries a failed download, run
 * as a black box in a scratch checkout. A fake `npx` stands in for the Convex
 * CLI, so nothing is downloaded and no backend starts. scaffold-smoke.yml runs
 * the script for real.
 */

const SCRIPT = fileURLToPath(new URL('../../templates/backend/convex-scripts/e2e-backend.sh', import.meta.url));

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

/** Runs the script with these commands first on its PATH. `convex dev` fails its download every time, as the CLI reports it. */
function run(env: Record<string, string>, fakes: Record<string, string> = {}) {
  const root = mkdtempSync(join(tmpdir(), 'e2e-backend-'));
  roots.push(root);
  mkdirSync(join(root, 'scripts'));
  mkdirSync(join(root, 'bin'));
  copyFileSync(SCRIPT, join(root, 'scripts', 'e2e-backend.sh'));
  const npx = [
    'echo "$*" >> "$RUNNER_TEMP/npx-calls"',
    "echo '✖ File not found at https://github.com/get-convex/convex-backend/releases/download/precompiled-x/dashboard.zip.'",
    'exit 1',
  ].join('\n');
  for (const [name, body] of Object.entries({ npx, ...fakes })) {
    writeFileSync(join(root, 'bin', name), `#!/bin/sh\n${body}\n`);
    chmodSync(join(root, 'bin', name), 0o755);
  }
  const r = spawnSync('bash', [join(root, 'scripts', 'e2e-backend.sh')], {
    // From elsewhere: the script finds the checkout itself.
    cwd: tmpdir(),
    encoding: 'utf8',
    env: { PATH: `${join(root, 'bin')}:${process.env['PATH'] ?? ''}`, HOME: root, RUNNER_TEMP: root, ...env },
    // Vitest's own timeout can't stop a synchronous call.
    timeout: 60_000,
  });
  const attempts = readFileSync(join(root, 'npx-calls'), 'utf8').split('\n').filter((line) => line.startsWith('convex dev'));
  return { code: r.status, out: r.stdout, err: r.stderr, attempts: attempts.length };
}

describe('templates/backend/convex-scripts/e2e-backend.sh', () => {
  it('retries a failed download, and gives up after the third attempt', { timeout: 60_000 }, () => {
    const r = run({ E2E_BACKEND_RETRY_SECS: '0' });
    expect(r.attempts).toBe(3);
    expect(r.out.match(/Convex backend download failed \(attempt \d of 3\); retrying/g)).toHaveLength(2);
    expect(r.out).toContain('The throwaway Convex backend did not start');
    expect(r.code).toBe(1);
  });

  it('empties the log itself before each attempt, so it never reads the last one', { timeout: 60_000 }, () => {
    // The backend starts in the background, and so does the redirect that empties
    // the log: the script could still read the failed attempt's error there, and
    // give up on the new one. To show who empties it, a directory takes the log's
    // place during the pause. Only a script that writes the log itself stops on it.
    const sleep = '[ "$1" = 7 ] || exec /bin/sleep "$1"\nrm "$RUNNER_TEMP/e2e-convex.log" && mkdir "$RUNNER_TEMP/e2e-convex.log"';
    const r = run({ E2E_BACKEND_RETRY_SECS: '7' }, { sleep });
    expect(r.out).toContain('(attempt 1 of 3); retrying in 7s');
    expect(r.err).toContain('e2e-convex.log: Is a directory');
    expect(r.err).not.toContain('grep');
    expect(r.out).not.toContain('The throwaway Convex backend did not start');
    expect(r.attempts).toBe(1);
    expect(r.code).toBe(1);
  });
});
