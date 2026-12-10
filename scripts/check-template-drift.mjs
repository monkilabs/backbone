#!/usr/bin/env node

// Reports tinybear commits that touched template-mapped sources since the
// last sync (SYNC-MANIFEST.json, at the repository root so the package does not ship it). This is the provenance half of
// the anti-drift setup — the scaffold-smoke workflow is the runtime half.
//
//   node scripts/check-template-drift.mjs --tinybear ../tinybear
//   node scripts/check-template-drift.mjs --tinybear ../tinybear --update
//
// Exit codes: 0 = in sync, 1 = drift found (or a usage error, an unknown
// lastSyncedCommit, or a mapped source that tinybear never had). --update rewrites
// lastSyncedCommit to the upstream HEAD — run it only after porting (or
// consciously skipping) the reported changes.

import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const manifestPath = join(repoRoot, 'SYNC-MANIFEST.json');

function parseArgs(argv) {
  const options = { tinybearDir: process.env.TINYBEAR_DIR ?? '', update: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--tinybear') {
      options.tinybearDir = argv[++i] ?? '';
    } else if (arg === '--update') {
      options.update = true;
    } else if (arg === '-h' || arg === '--help') {
      console.log('Usage: node scripts/check-template-drift.mjs --tinybear <path-to-tinybear-checkout> [--update]');
      process.exit(0);
    } else {
      console.error(`Unknown argument: ${arg}`);
      process.exit(1);
    }
  }
  if (!options.tinybearDir) {
    console.error('Missing --tinybear <path> (or TINYBEAR_DIR env var).');
    process.exit(1);
  }
  return options;
}

function git(dir, args) {
  return execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' }).trim();
}

const { tinybearDir, update } = parseArgs(process.argv.slice(2));

if (!existsSync(join(tinybearDir, '.git'))) {
  console.error(`Not a git checkout: ${tinybearDir}`);
  process.exit(1);
}

const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
const since = manifest.upstream.lastSyncedCommit;
const upstreamHead = git(tinybearDir, ['rev-parse', 'HEAD']);

// Fail loudly if the recorded commit is unknown in this checkout (shallow
// clone or unfetched history) — a silent empty log would look like "no drift".
try {
  git(tinybearDir, ['cat-file', '-e', `${since}^{commit}`]);
} catch {
  console.error(`lastSyncedCommit ${since} not found in ${tinybearDir} — fetch full history first.`);
  process.exit(1);
}

// A source path that exists in neither the anchor nor HEAD (a typo, or a file
// that never existed upstream) has an empty log forever, which would read as
// "in sync". A source deleted upstream since the anchor still passes here: its
// deletion commit shows up in the log below.
const sourceExists = (rev, path) => {
  try {
    // stdio ignored: a path absent at one of the two revisions is expected
    // (added or deleted upstream since the anchor), not worth git's "fatal:".
    execFileSync('git', ['-C', tinybearDir, 'cat-file', '-e', `${rev}:${path}`], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
};
const missing = manifest.mappings
  .map(({ source }) => source)
  .filter((source) => !sourceExists(since, source) && !sourceExists('HEAD', source));
if (missing.length > 0) {
  console.error(`Mapped source(s) not found in tinybear at ${since.slice(0, 7)} or HEAD — fix the manifest:`);
  for (const source of missing) console.error(`  ${source}`);
  process.exit(1);
}

let driftCount = 0;
const lines = [];

for (const { template, source, notes } of manifest.mappings) {
  let log = '';
  try {
    log = git(tinybearDir, ['log', '--oneline', `${since}..HEAD`, '--', source]);
  } catch (err) {
    console.error(`git log failed for ${source}: ${err instanceof Error ? err.message : err}`);
    process.exit(1);
  }
  if (log.length === 0) continue;

  driftCount++;
  lines.push(`\n● ${template}\n  upstream: ${source}${notes ? `\n  note: ${notes}` : ''}`);
  for (const commit of log.split('\n')) {
    lines.push(`    ${commit}`);
  }
}

if (driftCount === 0) {
  console.log(`✓ No upstream drift — ${manifest.mappings.length} mapped sources unchanged since ${since.slice(0, 7)} (upstream HEAD ${upstreamHead.slice(0, 7)}).`);
  if (update && upstreamHead !== since) {
    manifest.upstream.lastSyncedCommit = upstreamHead;
    manifest.upstream.lastSyncedDate = new Date().toISOString().slice(0, 10);
    writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
    console.log(`Manifest fast-forwarded to ${upstreamHead.slice(0, 7)}.`);
  }
  process.exit(0);
}

console.error(`✗ ${driftCount} template source(s) changed upstream since ${since.slice(0, 7)}:`);
for (const line of lines) {
  console.error(line);
}
console.error('\nPort (or consciously skip) the changes, then record the sync:');
console.error('  node scripts/check-template-drift.mjs --tinybear <path> --update');

if (update) {
  manifest.upstream.lastSyncedCommit = upstreamHead;
  manifest.upstream.lastSyncedDate = new Date().toISOString().slice(0, 10);
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  console.error(`\nManifest updated to ${upstreamHead.slice(0, 7)} (--update).`);
  process.exit(0);
}

process.exit(1);
