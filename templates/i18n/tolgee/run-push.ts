/**
 * Push a project's `en.json` source file to Tolgee. The CLI is push.ts, which
 * only locates the workspace and calls {@link runPush}.
 *
 * Behavior:
 *   - Diffs local en.json against Tolgee's current English translations for
 *     this namespace. Prints an added/removed/modified summary.
 *   - Uploads the en.json via single-step-import with forceMode=OVERRIDE.
 *     Added keys are created, modified values overwrite the English source,
 *     and existing translations of other locales are preserved.
 *   - Deletes keys present in Tolgee but absent from local en.json so
 *     translators don't see stale strings. It refuses to diff against a
 *     truncated snapshot (page-guard.ts), which would delete every key it
 *     did not fetch.
 *   - With --seed, also uploads the translations already in the non-EN
 *     locale files (a one-time start for a new Tolgee project). Only actual
 *     translations go: a value equal to the English is a placeholder the pull
 *     filled in, and sending it would store English as the translation.
 *   - Idempotent: a second run with no source changes does nothing.
 *
 * Usage:
 *   tsx scripts/tolgee/push.ts --project=web
 *   tsx scripts/tolgee/push.ts --project=web --seed
 */
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { loadTolgeeContext, tolgeeRequest, redactToken, type TolgeeContext } from './client';
import { flattenKeys, isTranslation, jsonEqual, unflattenKeys, type LocaleData } from './keys';
import { REPO_TO_TOLGEE, TOLGEE_TARGETS } from './locale-map';
import { getProjectConfig, parseProjectArg } from './projects';
import { assertFullPage, PAGE_SIZE, type TolgeeTranslationsResponse } from './page-guard';
import { importLocaleFile } from './translations-api';

const LOCAL_SOURCE_FILE = 'en.json';

function color(code: number, text: string): string {
  return process.stdout.isTTY ? `\x1b[${code}m${text}\x1b[0m` : text;
}

/** Pull the current English snapshot of a namespace, flattened into a Map. */
async function fetchRemoteEnglish(
  ctx: TolgeeContext,
  namespace: string,
): Promise<Map<string, { value: string; keyId: number }>> {
  const resp = await tolgeeRequest<TolgeeTranslationsResponse>(
    ctx,
    `/v2/projects/${ctx.projectId}/translations`,
    {
      query: {
        languages: 'en',
        filterNamespace: namespace,
        size: PAGE_SIZE,
      },
    },
  );
  assertFullPage(resp, namespace);

  const out = new Map<string, { value: string; keyId: number }>();
  for (const k of resp._embedded?.keys ?? []) {
    const text = k.translations?.en?.text;
    if (text == null) continue;
    out.set(k.keyName, { value: text, keyId: k.keyId });
  }
  return out;
}

/** The keys of `target` that hold an actual translation of `source`, nested again. */
function translatedOnly(source: LocaleData, target: LocaleData): { data: LocaleData; count: number } {
  const sourceFlat = flattenKeys(source);
  const kept = new Map<string, unknown>();
  for (const [key, value] of flattenKeys(target)) {
    if (sourceFlat.has(key) && isTranslation(value, sourceFlat.get(key))) kept.set(key, value);
  }
  return { data: unflattenKeys(kept), count: kept.size };
}

export async function runPush(workspaceRoot: string, args: readonly string[]): Promise<void> {
  const projectName = parseProjectArg(args);
  const projectCfg = getProjectConfig(projectName);
  const seed = args.includes('--seed');

  const messagesDir = path.join(workspaceRoot, projectCfg.messagesDir);
  const localSourcePath = path.join(messagesDir, LOCAL_SOURCE_FILE);
  const namespace = projectCfg.namespace;

  const ctx = loadTolgeeContext();

  // ── 1. Read local source ─────────────────────────────────────────────
  const localBuf = readFileSync(localSourcePath);
  const local: LocaleData = JSON.parse(localBuf.toString('utf-8'));
  const localFlat = flattenKeys(local);

  console.log(
    // The project id, never the server: a public repository's CI log would
    // show a self-hosted Tolgee's address to anyone.
    color(1, `═══ Tolgee push: ${projectName} (ns=${namespace}) → Tolgee project ${ctx.projectId} ═══`),
  );

  // ── 2. Diff against current Tolgee state ─────────────────────────────
  // Tolgee key names are already dot-paths (same as our `flattenKeys` output),
  // so the two flat maps compare directly.
  const remote = await fetchRemoteEnglish(ctx, namespace);
  const added: string[] = [];
  const removed: string[] = [];
  const modified: string[] = [];
  let unchanged = 0;
  for (const [k, v] of localFlat) {
    const existing = remote.get(k);
    if (existing === undefined) {
      added.push(k);
    } else if (!jsonEqual(existing.value, v)) {
      modified.push(k);
    } else {
      unchanged++;
    }
  }
  for (const k of remote.keys()) {
    if (!localFlat.has(k)) removed.push(k);
  }
  added.sort();
  removed.sort();
  modified.sort();
  console.log(
    `Diff: ${color(32, `+${added.length}`)} / ${color(31, `-${removed.length}`)} / ${color(33, `~${modified.length}`)} ` +
      `(unchanged: ${unchanged})`,
  );
  if (added.length > 0) console.log(`  ${color(32, 'Added:')}    ${added.join(', ')}`);
  if (removed.length > 0) console.log(`  ${color(31, 'Removed:')}  ${removed.join(', ')}`);
  if (modified.length > 0) console.log(`  ${color(33, 'Modified:')} ${modified.join(', ')}`);

  const hasSourceChanges = added.length + removed.length + modified.length > 0;

  // ── 3. Upload en.json (handles add + modify) ─────────────────────────
  if (hasSourceChanges) {
    await importLocaleFile(ctx, namespace, 'en', LOCAL_SOURCE_FILE, localBuf);
    console.log(color(32, `✓ Imported en.json into namespace "${namespace}".`));
  } else {
    console.log(color(32, '✓ No source changes vs. Tolgee — skipping en.json upload.'));
  }

  // ── 4. Delete obsolete keys ──────────────────────────────────────────
  if (removed.length > 0) {
    const obsoleteIds = removed
      .map((name) => remote.get(name)?.keyId)
      .filter((id): id is number => typeof id === 'number');
    if (obsoleteIds.length > 0) {
      await tolgeeRequest(ctx, `/v2/projects/${ctx.projectId}/keys`, {
        method: 'DELETE',
        body: { ids: obsoleteIds },
      });
      console.log(color(32, `✓ Deleted ${obsoleteIds.length} obsolete key(s) from Tolgee.`));
    }
  }

  if (!hasSourceChanges && !seed) {
    console.log(color(32, '✓ Nothing to do.'));
    return;
  }

  // ── 5. Optional: seed the translations in the non-EN locale files ────
  if (seed) {
    console.log(color(1, `\n═══ Seeding translations from non-EN locale files ═══`));
    const localeFiles = readdirSync(messagesDir)
      .filter((f) => f.endsWith('.json') && f !== LOCAL_SOURCE_FILE)
      .map((f) => f.replace(/\.json$/, ''))
      .sort();

    let seeded = 0;
    let skipped = 0;
    for (const repoLocale of localeFiles) {
      const tolgeeTag = REPO_TO_TOLGEE[repoLocale];
      if (!tolgeeTag) {
        console.warn(color(33, `⚠ Skipping ${repoLocale}.json — no Tolgee locale mapping.`));
        skipped++;
        continue;
      }
      if (!TOLGEE_TARGETS.has(tolgeeTag)) {
        console.warn(
          color(33, `⚠ Skipping ${repoLocale}.json (${tolgeeTag}) — not configured as a Tolgee target.`),
        );
        skipped++;
        continue;
      }
      const file = JSON.parse(readFileSync(path.join(messagesDir, `${repoLocale}.json`), 'utf-8')) as LocaleData;
      const { data, count } = translatedOnly(local, file);
      if (count === 0) {
        console.warn(color(33, `⚠ Skipping ${repoLocale}.json — it holds no translation, only English placeholders.`));
        skipped++;
        continue;
      }
      const content = Buffer.from(JSON.stringify(data, null, 2) + '\n', 'utf-8');
      await importLocaleFile(ctx, namespace, tolgeeTag, `${repoLocale}.json`, content);
      console.log(color(32, `✓ Seeded ${count} translation(s) from ${repoLocale}.json → ${tolgeeTag}`));
      seeded++;
    }
    console.log(`\nSeed summary: ${color(32, `${seeded} seeded`)}, ${color(33, `${skipped} skipped`)}.`);
  }
}

/** Print a failed push for a human, with the token redacted and a scope hint for 401/403. */
export function reportPushFailure(err: unknown): void {
  const rawMsg = err instanceof Error ? err.message : String(err);
  const msg = redactToken(rawMsg);
  console.error(color(31, `✗ Tolgee push failed: ${msg}`));
  if (process.env.DEBUG && err instanceof Error && err.stack) {
    console.error(redactToken(err.stack));
  }

  if (/40[13]|forbidden|unauthorized/i.test(msg)) {
    console.error(
      color(31, '  Hint: ensure your TOLGEE_API_KEY has keys.edit / translations.edit scopes.'),
    );
  }
}
