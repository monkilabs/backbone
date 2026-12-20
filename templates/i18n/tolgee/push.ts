/**
 * `i18n-push` CLI: push a project's en.json to Tolgee. The behaviour, and the
 * key deletion it performs, live in run-push.ts; this only locates the
 * workspace and exits non-zero on failure.
 *
 * Usage:
 *   tsx scripts/tolgee/push.ts --project=web
 *   tsx scripts/tolgee/push.ts --project=web --seed
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { reportPushFailure, runPush } from './run-push';

const workspaceRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

runPush(workspaceRoot, process.argv.slice(2)).catch((err: unknown) => {
  reportPushFailure(err);
  process.exit(1);
});
