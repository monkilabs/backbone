/**
 * Mapping between the repo's locale codes (the catalog filenames in
 * `apps/web/messages/`, which are next-intl's locales too) and the language
 * tags of the Tolgee project.
 *
 * The scaffold writes the two identical. Where a Tolgee project names a
 * language differently (`cs-CZ` for the repo's `cs`), map it here rather than
 * renaming the language in Tolgee, which would orphan its translations.
 */

export const REPO_TO_TOLGEE: Record<string, string> = {
  en: 'en',
};

export const TOLGEE_TO_REPO: Record<string, string> = Object.fromEntries(
  Object.entries(REPO_TO_TOLGEE).map(([repo, tolgee]) => [tolgee, repo]),
);

/**
 * The languages configured as targets in the Tolgee project: every mapped
 * language but the source, `en`. A pull exports exactly these.
 */
export const TOLGEE_TARGETS: ReadonlySet<string> = new Set(
  Object.values(REPO_TO_TOLGEE).filter((tag) => tag !== REPO_TO_TOLGEE.en),
);

export function repoToTolgee(repo: string): string {
  const out = REPO_TO_TOLGEE[repo];
  if (!out) throw new Error(`Unknown repo locale: ${repo}`);
  return out;
}

export function tolgeeToRepo(tolgee: string): string {
  const out = TOLGEE_TO_REPO[tolgee];
  if (!out) throw new Error(`Unknown Tolgee locale: ${tolgee}`);
  return out;
}

/** Filename remapping used during pull (e.g. `cs-CZ.json` -> `cs.json`). */
export function remapDownloadedFilename(tolgeeFilename: string): string {
  const match = tolgeeFilename.match(/^(.+)\.json$/);
  if (!match) return tolgeeFilename;
  const repo = TOLGEE_TO_REPO[match[1]];
  return repo ? `${repo}.json` : tolgeeFilename;
}
