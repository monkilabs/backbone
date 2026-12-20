/**
 * `i18n-pull` CLI: pull a project's translations from Tolgee. The behaviour
 * lives in run-pull.ts; this only locates the workspace and exits non-zero on
 * failure.
 *
 * Usage:
 *   tsx scripts/tolgee/pull.ts --project=web
 *   tsx scripts/tolgee/pull.ts --project=web --min-coverage=0.8
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { reportPullFailure, runPull } from './run-pull';

const workspaceRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

runPull(workspaceRoot, process.argv.slice(2)).catch((err: unknown) => {
  reportPullFailure(err);
  process.exit(1);
});
