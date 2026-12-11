/**
 * Coverage ratchet CLI. The rules, and why each exists, live in
 * coverage-ratchet.ts; this only locates the repo, prints and exits.
 *
 * Wired as each project's `test-coverage` target:
 *   npx jest --config=<project>/jest.config.ts --coverage
 *   npx tsx scripts/check-coverage.ts --project <name>
 *
 * COVERAGE_BASELINE_FLOOR, when set, names a copy of main's baseline that the
 * branch under test cannot lower; PR CI sets it (ci.yml). With `--floor-only`,
 * CI's floor step compares the whole coverage-baseline.json with it before any
 * test runs, and nothing is measured.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runCoverageCheck } from './coverage-ratchet';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const floorPath = process.env['COVERAGE_BASELINE_FLOOR'] || undefined;
const result = runCoverageCheck(repoRoot, process.argv.slice(2), { floorPath });
for (const line of result.stdout) console.log(line);
for (const line of result.stderr) console.error(line);
process.exit(result.exitCode);
