/**
 * Coverage ratchet CLI. The rules, and why each exists, live in
 * coverage-ratchet.ts; this only locates the repo, prints and exits.
 *
 * Wired as each project's `test-coverage` target:
 *   npx jest --config=<project>/jest.config.ts --coverage
 *   npx tsx scripts/check-coverage.ts --project <name>
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runCoverageCheck } from './coverage-ratchet';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const result = runCoverageCheck(repoRoot, process.argv.slice(2));
for (const line of result.stdout) console.log(line);
for (const line of result.stderr) console.error(line);
process.exit(result.exitCode);
