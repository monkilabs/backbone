/**
 * Pull a project's translations from Tolgee into its local `messages/` dir.
 * The CLI is pull.ts, which only locates the workspace and calls
 * {@link runPull}.
 *
 * Behavior:
 *   - Exports every configured target locale for this project's namespace,
 *     in JSON+ICU format, with dot-path keys unflattened back into the
 *     next-intl nested shape.
 *   - Tolgee's export omits untranslated keys (or returns them empty). So
 *     that next-intl always gets a complete locale file, missing keys are
 *     filled with the English value from local en.json.
 *   - Never replaces a translation already in the repo with English: where
 *     Tolgee has nothing (or only the English) for a key the repo has
 *     translated, the repo's value stays, and the key is listed so someone
 *     enters it in Tolgee.
 *   - Never takes a translation Tolgee flags outdated (its English changed
 *     after it was made): the repo's value stays, or the English where the
 *     repo has none, and those keys are listed separately.
 *   - Sorts keys deeply so diffs stay minimal across runs.
 *   - Remaps Tolgee language tags back to the repo's locale codes
 *     (locale-map.ts).
 *   - Validates **translation coverage** (% of keys with a value different
 *     from the source) before writing. Fails closed — no files are written
 *     if any locale falls below the threshold.
 *
 * Usage:
 *   tsx scripts/tolgee/pull.ts --project=web
 *   tsx scripts/tolgee/pull.ts --project=web --min-coverage=0.8
 */
import { existsSync, readFileSync, writeFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { loadTolgeeContext, redactToken } from './client';
import { keyParityReport, mergePulledLocale, sortDeep, type LocaleData } from './keys';
import { remapDownloadedFilename, REPO_TO_TOLGEE, TOLGEE_TARGETS } from './locale-map';
import { getProjectConfig, parseProjectArg } from './projects';
import { exportNamespace, fetchOutdatedKeys } from './translations-api';

const LOCAL_SOURCE_FILE = 'en.json';
const DEFAULT_MIN_COVERAGE = 0.5;

function color(code: number, text: string): string {
  return process.stdout.isTTY ? `\x1b[${code}m${text}\x1b[0m` : text;
}

function parseCoverageArg(argv: readonly string[]): number {
  const arg = argv.find((a) => a.startsWith('--min-coverage='));
  if (!arg) return DEFAULT_MIN_COVERAGE;
  const value = Number.parseFloat(arg.split('=')[1]);
  if (!Number.isFinite(value) || value < 0 || value > 1) {
    console.error(`✗ --min-coverage must be a number between 0 and 1 (got: ${arg})`);
    process.exit(1);
  }
  return value;
}

/** Prints one locale per line, with the first few keys of each. */
function listKeysPerLocale(rows: Array<{ repoLocale: string; keys: string[] }>): void {
  for (const { repoLocale, keys } of rows) {
    const sample = keys.slice(0, 5).join(', ');
    const more = keys.length > 5 ? `, … (+${keys.length - 5})` : '';
    console.warn(`  ${repoLocale.padEnd(4)} ${keys.length}: ${sample}${more}`);
  }
}

export async function runPull(workspaceRoot: string, args: readonly string[]): Promise<void> {
  const projectName = parseProjectArg(args);
  const projectCfg = getProjectConfig(projectName);
  const minCoverage = parseCoverageArg(args);

  const messagesDir = path.join(workspaceRoot, projectCfg.messagesDir);
  const namespace = projectCfg.namespace;

  const ctx = loadTolgeeContext();

  console.log(
    color(1, `═══ Tolgee pull: ${projectName} (ns=${namespace}) → ${projectCfg.messagesDir}/ ═══`),
  );

  // ── 1. Export ─────────────────────────────────────────────────────────
  const languages = [...TOLGEE_TARGETS];
  console.log(`Requesting export for ${languages.length} locale(s)…`);
  const exported = await exportNamespace(ctx, namespace, languages);
  const outdated = await fetchOutdatedKeys(ctx, namespace, languages);
  console.log(color(32, '✓ Export ready.'));

  // ── 2. Remap & merge ─────────────────────────────────────────────────
  const reference = JSON.parse(
    readFileSync(path.join(messagesDir, LOCAL_SOURCE_FILE), 'utf-8'),
  ) as LocaleData;

  type Pulled = {
    repoLocale: string;
    data: LocaleData;
    keptFromRepo: string[];
    keptOverOutdated: string[];
  };
  const pulled: Pulled[] = [];

  for (const [tolgeeTag, parsed] of exported) {
    if (tolgeeTag === 'en') {
      console.warn(color(33, `⚠ Skipping en.json from export — source file is owned by the repo.`));
      continue;
    }
    const repoLocale = remapDownloadedFilename(`${tolgeeTag}.json`).replace(/\.json$/, '');
    if (repoLocale === tolgeeTag && !Object.values(REPO_TO_TOLGEE).includes(tolgeeTag)) {
      console.warn(color(33, `⚠ Unknown locale in export: ${tolgeeTag} — skipping.`));
      continue;
    }
    const existingPath = path.join(messagesDir, `${repoLocale}.json`);
    const existing = existsSync(existingPath)
      ? (JSON.parse(readFileSync(existingPath, 'utf-8')) as LocaleData)
      : null;
    pulled.push({
      repoLocale,
      ...mergePulledLocale(reference, parsed, existing, outdated.get(tolgeeTag)),
    });
  }

  if (pulled.length === 0) {
    throw new Error(
      `No locale files found in the Tolgee export for namespace "${namespace}". ` +
        `Has the source file been pushed to Tolgee yet?`,
    );
  }

  // ── 3. Validate coverage BEFORE writing ──────────────────────────────
  console.log(color(1, '\n═══ Coverage report (translation %) ═══'));
  type Pending = { repoLocale: string; outPath: string; serialized: string };
  const pending: Pending[] = [];
  let failedLocales = 0;
  for (const { repoLocale, data } of pulled.sort((a, b) => a.repoLocale.localeCompare(b.repoLocale))) {
    const serialized = JSON.stringify(sortDeep(data), null, 2) + '\n';
    const outPath = path.join(messagesDir, `${repoLocale}.json`);

    const report = keyParityReport(repoLocale, reference, data);
    const tPct = (report.translationCoverage * 100).toFixed(1);
    const kPct = (report.keyCoverage * 100).toFixed(1);
    const coverageOk = report.translationCoverage >= minCoverage;
    const sign = coverageOk ? color(32, '✓') : color(31, '✗');
    console.log(
      `  ${sign} ${repoLocale.padEnd(4)} ` +
        `translated=${tPct.padStart(5)}%  ` +
        `keys=${kPct.padStart(5)}%  ` +
        `(${report.totalReferenceKeys - report.untranslatedKeys}/${report.totalReferenceKeys}, ` +
        `untranslated=${report.untranslatedKeys}, missing=${report.missingKeys.length}, extra=${report.extraKeys.length})`,
    );
    if (!coverageOk) failedLocales++;
    pending.push({ repoLocale, outPath, serialized });
  }

  // ── 4. Repo translations Tolgee lacks (warn-only) ────────────────────
  // Kept in the files, but Tolgee should have them too, or translators never
  // see them, and the push sends English only.
  const kept = pulled
    .filter((p) => p.keptFromRepo.length > 0)
    .map((p) => ({ repoLocale: p.repoLocale, keys: p.keptFromRepo }));
  if (kept.length > 0) {
    const total = kept.reduce((sum, p) => sum + p.keys.length, 0);
    console.warn(color(33, `\n⚠ Kept ${total} repo translation(s) that Tolgee has no translation for:`));
    listKeysPerLocale(kept);
    console.warn('  Enter them in Tolgee, or translators editing there will not know about them.');
  }

  // Tolgee has a translation here, but made for an English that has changed
  // since. Kept out of the files until someone translates the current English.
  const stale = pulled
    .filter((p) => p.keptOverOutdated.length > 0)
    .map((p) => ({ repoLocale: p.repoLocale, keys: p.keptOverOutdated }));
  if (stale.length > 0) {
    const total = stale.reduce((sum, p) => sum + p.keys.length, 0);
    console.warn(
      color(33, `\n⚠ Skipped ${total} Tolgee translation(s) flagged outdated; kept the repo value instead:`),
    );
    listKeysPerLocale(stale);
    console.warn('  Translate the current English in Tolgee, then pull again.');
  }

  // ── 5. Detect orphaned local files (warn-only) ───────────────────────
  const writtenLocales = new Set(pending.map((p) => p.repoLocale));
  const onDiskLocales = readdirSync(messagesDir)
    .filter((f) => f.endsWith('.json'))
    .map((f) => f.replace(/\.json$/, ''));
  const orphans = onDiskLocales.filter((l) => l !== 'en' && !writtenLocales.has(l));
  if (orphans.length > 0) {
    console.warn(
      color(33, `\n⚠ Locale files on disk but not in Tolgee: ${orphans.join(', ')}`) +
        '\n  These were not pulled. Either add them as targets in Tolgee or remove them locally.',
    );
  }

  if (failedLocales > 0) {
    console.error(
      color(31, `\n✗ ${failedLocales} locale(s) below the minimum translation coverage threshold (${(minCoverage * 100).toFixed(0)}%).`) +
        '\n  No files were written. Lower --min-coverage=0 to accept partial state.',
    );
    process.exit(1);
  }

  // ── 6. Flush all writes (atomic from the user's perspective) ─────────
  for (const { outPath, serialized } of pending) {
    writeFileSync(outPath, serialized, 'utf-8');
  }
  console.log(
    color(32, `\n✓ Wrote ${pending.length} locale file(s); all meet the coverage threshold.`),
  );
}

/** Print a failed pull for a human, with the token redacted. */
export function reportPullFailure(err: unknown): void {
  const rawMsg = err instanceof Error ? err.message : String(err);
  const msg = redactToken(rawMsg);
  console.error(color(31, `✗ Tolgee pull failed: ${msg}`));
  if (process.env.DEBUG && err instanceof Error && err.stack) {
    console.error(redactToken(err.stack));
  }
}
