/**
 * Tolgee endpoints that move translation content: the namespace export the
 * pull reads, the per-language flags it needs beside it, and the file import
 * the push writes through.
 */

import AdmZip from 'adm-zip';
import { tolgeeRequest, type TolgeeContext } from './client';
import type { LocaleData } from './keys';

/** The `params` part of a single-step-import request for one file. */
export function buildImportParams(
  fileName: string,
  namespace: string,
  languageTag: string,
): Record<string, unknown> {
  return {
    fileMappings: [{ fileName, namespace, languageTag, format: 'JSON_ICU' }],
    // OVERRIDE, not KEEP: the English push must replace reworded source
    // strings. It only sends a file when one of them changed.
    forceMode: 'OVERRIDE',
  };
}

/** Upload a JSON locale file via single-step-import for one (namespace, language) pair. */
export async function importLocaleFile(
  ctx: TolgeeContext,
  namespace: string,
  languageTag: string,
  filename: string,
  content: Buffer,
): Promise<void> {
  const form = new FormData();
  // `new Uint8Array(buffer)` copies into a plain ArrayBuffer: a Blob part may
  // not be backed by a SharedArrayBuffer, which a Buffer's type allows.
  form.append('files', new Blob([new Uint8Array(content)], { type: 'application/json' }), filename);
  form.append(
    'params',
    new Blob([JSON.stringify(buildImportParams(filename, namespace, languageTag))], {
      type: 'application/json',
    }),
  );
  await tolgeeRequest(ctx, `/v2/projects/${ctx.projectId}/single-step-import`, {
    method: 'POST',
    multipart: form,
    timeoutMs: 120_000,
  });
}

/**
 * Export one namespace in the next-intl shape: nested JSON with ICU messages,
 * one entry per language, keyed by Tolgee tag. A language whose export has no
 * translated keys may be missing; untranslated keys are left out of each file.
 */
export async function exportNamespace(
  ctx: TolgeeContext,
  namespace: string,
  languages: readonly string[],
): Promise<Map<string, LocaleData>> {
  // Asking for several languages returns a zip; asking for a single language
  // would return the file directly (different code path), so callers always
  // ask for the full target set.
  const zipBytes = await tolgeeRequest<ArrayBuffer>(ctx, `/v2/projects/${ctx.projectId}/export`, {
    method: 'POST',
    body: {
      format: 'JSON',
      messageFormat: 'ICU',
      filterNamespace: [namespace],
      languages,
      structureDelimiter: '.',
      // One file per language; namespace is implied by the filterNamespace
      // above, so omit it from the filename template to keep filenames
      // identical to the on-disk repo convention (`<locale>.json`).
      fileStructureTemplate: '{languageTag}.{extension}',
    },
    timeoutMs: 120_000,
  });

  const out = new Map<string, LocaleData>();
  for (const entry of new AdmZip(Buffer.from(zipBytes)).getEntries()) {
    if (entry.isDirectory || !entry.entryName.endsWith('.json')) continue;
    // Entries are named `<languageTag>.json` (per fileStructureTemplate above).
    // Strip any leading path components defensively.
    const tag = (entry.entryName.split('/').pop() ?? entry.entryName).replace(/\.json$/, '');
    try {
      out.set(tag, JSON.parse(entry.getData().toString('utf-8')) as LocaleData);
    } catch (err) {
      throw new Error(`Failed to parse ${entry.entryName}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return out;
}

interface TranslationsPage {
  _embedded?: {
    keys?: Array<{
      keyName: string;
      translations?: Record<string, { outdated?: boolean } | undefined>;
    }>;
  };
  page?: { totalPages?: number };
}

/**
 * Keys whose translation Tolgee flags outdated, per language tag. Tolgee sets
 * the flag on every other language when a key's English changes, and clears
 * it when that translation is edited. The export does not carry it, so the
 * pull asks for it separately.
 *
 * `languages` lists every target: the endpoint returns only some languages
 * unless it is told which.
 */
export async function fetchOutdatedKeys(
  ctx: TolgeeContext,
  namespace: string,
  languages: readonly string[],
): Promise<Map<string, Set<string>>> {
  const out = new Map<string, Set<string>>(languages.map((tag) => [tag, new Set<string>()]));
  const size = 500;
  for (let page = 0; ; page++) {
    const resp = await tolgeeRequest<TranslationsPage>(
      ctx,
      `/v2/projects/${ctx.projectId}/translations`,
      {
        query: { languages: [...languages], filterNamespace: namespace, size, page },
      },
    );
    const keys = resp._embedded?.keys ?? [];
    for (const key of keys) {
      for (const [tag, translation] of Object.entries(key.translations ?? {})) {
        if (translation?.outdated) out.get(tag)?.add(key.keyName);
      }
    }
    if (keys.length === 0 || page + 1 >= (resp.page?.totalPages ?? 1)) break;
  }
  return out;
}
