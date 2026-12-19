/**
 * Translation key utilities — flattening, sorting, parity checks, diffs.
 *
 * Keys are dot-paths into the next-intl JSON tree, e.g.
 * `marketing.home.heroTitle`. Keeping diffs deterministic is important so
 * pull/push runs produce clean git diffs.
 */

export type LocaleData = Record<string, unknown>;

export function flattenKeys(obj: LocaleData, prefix = ''): Map<string, unknown> {
  const out = new Map<string, unknown>();
  for (const [k, v] of Object.entries(obj)) {
    const path = prefix ? `${prefix}.${k}` : k;
    if (v !== null && typeof v === 'object' && !Array.isArray(v)) {
      for (const [inner, innerVal] of flattenKeys(v as LocaleData, path)) {
        out.set(inner, innerVal);
      }
    } else {
      out.set(path, v);
    }
  }
  return out;
}

/**
 * Recursively sort object keys alphabetically. Keeps the JSON shape stable so
 * `i18n-pull` produces minimal diffs across runs.
 */
export function sortDeep<T extends LocaleData>(obj: T): T {
  if (obj === null || typeof obj !== 'object' || Array.isArray(obj)) return obj;
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(obj).sort()) {
    const v = (obj as Record<string, unknown>)[k];
    out[k] = (v !== null && typeof v === 'object' && !Array.isArray(v))
      ? sortDeep(v as LocaleData)
      : v;
  }
  return out as T;
}

/**
 * Inverse of `flattenKeys` — turn a dot-path map back into a nested JSON tree.
 * Used when Tolgee exports flat keys (`a.b.c=value`) and we need the nested
 * `{a:{b:{c:value}}}` shape next-intl expects on disk.
 *
 * Conflicts (same prefix used as both a leaf and an object) throw rather than
 * silently clobbering — that almost certainly indicates a malformed export.
 */
export function unflattenKeys(flat: Map<string, unknown>): LocaleData {
  const out: LocaleData = {};
  for (const [path, value] of flat) {
    const parts = path.split('.');
    let cursor: Record<string, unknown> = out;
    for (let i = 0; i < parts.length - 1; i++) {
      const part = parts[i];
      const existing = cursor[part];
      if (existing === undefined) {
        cursor[part] = {};
      } else if (typeof existing !== 'object' || existing === null || Array.isArray(existing)) {
        throw new Error(
          `Key collision while unflattening: "${path}" — segment "${parts.slice(0, i + 1).join('.')}" is both a leaf and a parent.`,
        );
      }
      cursor = cursor[part] as Record<string, unknown>;
    }
    cursor[parts[parts.length - 1]] = value;
  }
  return out;
}

export interface KeyParityReport {
  locale: string;
  totalReferenceKeys: number;
  presentKeys: number;
  missingKeys: string[];
  extraKeys: string[];
  /**
   * Structural parity: present keys / total reference keys (0..1).
   * Catches accidentally-dropped keys (e.g. an export filter mismatch), but
   * does NOT measure how much was actually translated.
   *
   * The pull fills untranslated keys with their English fallback before
   * computing parity, so this metric tends toward 1.0 regardless of
   * translator progress.
   */
  keyCoverage: number;
  /**
   * Translation completeness: keys whose target value differs from the
   * reference value (0..1). This is the number to gate releases on — it
   * catches the case where the export returned a complete file but most
   * strings are still the English fallback.
   *
   * False negatives are possible for legitimately-identical strings (proper
   * nouns, brand names, "OK"/"Email" etc.); as a release gate it is close
   * enough.
   */
  translationCoverage: number;
  /** Count of keys present in both but with target value === reference value. */
  untranslatedKeys: number;
}

export function keyParityReport(
  locale: string,
  reference: LocaleData,
  target: LocaleData,
): KeyParityReport {
  const refFlat = flattenKeys(reference);
  const tgtFlat = flattenKeys(target);
  const refKeys = new Set(refFlat.keys());
  const tgtKeys = new Set(tgtFlat.keys());
  const missingKeys = [...refKeys].filter((k) => !tgtKeys.has(k)).sort();
  const extraKeys = [...tgtKeys].filter((k) => !refKeys.has(k)).sort();
  const presentKeys = refKeys.size - missingKeys.length;
  const keyCoverage = refKeys.size === 0 ? 1 : presentKeys / refKeys.size;

  let translatedCount = 0;
  let untranslatedKeys = 0;
  for (const k of refKeys) {
    if (!tgtKeys.has(k)) continue;
    if (!jsonEqual(refFlat.get(k), tgtFlat.get(k))) {
      translatedCount++;
    } else {
      untranslatedKeys++;
    }
  }
  const translationCoverage = refKeys.size === 0 ? 1 : translatedCount / refKeys.size;

  return {
    locale,
    totalReferenceKeys: refKeys.size,
    presentKeys,
    missingKeys,
    extraKeys,
    keyCoverage,
    translationCoverage,
    untranslatedKeys,
  };
}

export interface PushDiffSummary {
  added: string[];
  removed: string[];
  modified: string[];
  unchanged: number;
}

/**
 * Deep equality for JSON-serializable values. Reference equality on leaves
 * would mark any future array-valued key as permanently modified, breaking
 * the push idempotency claim — `JSON.stringify` is canonical enough for the
 * shapes we expect (primitives, nulls, arrays of primitives).
 */
export function jsonEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === null || b === null) return false;
  if (typeof a !== typeof b) return false;
  if (typeof a !== 'object') return false;
  return JSON.stringify(a) === JSON.stringify(b);
}

export function pushDiffSummary(
  oldData: LocaleData,
  newData: LocaleData,
): PushDiffSummary {
  const oldFlat = flattenKeys(oldData);
  const newFlat = flattenKeys(newData);
  const added: string[] = [];
  const removed: string[] = [];
  const modified: string[] = [];
  let unchanged = 0;

  for (const [k, v] of newFlat) {
    if (!oldFlat.has(k)) {
      added.push(k);
    } else if (!jsonEqual(oldFlat.get(k), v)) {
      modified.push(k);
    } else {
      unchanged++;
    }
  }
  for (const k of oldFlat.keys()) {
    if (!newFlat.has(k)) removed.push(k);
  }
  added.sort();
  removed.sort();
  modified.sort();
  return { added, removed, modified, unchanged };
}

export interface PulledLocale {
  data: LocaleData;
  /** Keys where the repo's own translation was kept because Tolgee had none, or only the English. */
  keptFromRepo: string[];
  /**
   * Keys where Tolgee's translation is flagged outdated (its English changed
   * after it was made), so the repo's value, or the English, was written
   * instead of it.
   */
  keptOverOutdated: string[];
}

function isBlank(value: unknown): boolean {
  return value === undefined || value === null || value === '';
}

/**
 * Whether `value` is an actual translation of `english`: present, non-empty,
 * and not the English source itself. The pull fills untranslated keys with the
 * English, so in a repo file equality with the source means "untranslated".
 */
export function isTranslation(value: unknown, english: unknown): boolean {
  return !isBlank(value) && !jsonEqual(value, english);
}

/**
 * What a pull writes for one locale: Tolgee's translation where it has a
 * current one, the English source where nobody has one, and the repo's
 * existing value otherwise.
 *
 * Translations made directly in the repo files never reach Tolgee, because
 * the push sends English only. Without keeping them a pull would replace
 * every one of them with English. A current value Tolgee translated
 * differently still wins, since Tolgee is where translators work.
 *
 * A Tolgee translation flagged outdated does not: its English was reworded
 * after it was made, so it can carry the old meaning, or an old shape (a
 * placeholder such as `{minutes}` the English has gained since). There the
 * repo's translation stays, or the English where the repo has none.
 * `outdated` holds the keys whose translation in this locale Tolgee flags.
 * Keys in the pull but not in the source are kept, so the parity report can
 * flag them.
 */
export function mergePulledLocale(
  reference: LocaleData,
  pulled: LocaleData,
  existing: LocaleData | null,
  outdated: ReadonlySet<string> = new Set(),
): PulledLocale {
  const pulledFlat = flattenKeys(pulled);
  const existingFlat = existing ? flattenKeys(existing) : new Map<string, unknown>();
  const merged = new Map<string, unknown>();
  const keptFromRepo: string[] = [];
  const keptOverOutdated: string[] = [];
  for (const [key, english] of flattenKeys(reference)) {
    const fromTolgee = pulledFlat.get(key);
    const fromRepo = existingFlat.get(key);
    const tolgeeHasTranslation = isTranslation(fromTolgee, english);
    if (tolgeeHasTranslation && !outdated.has(key)) {
      merged.set(key, fromTolgee);
    } else if (tolgeeHasTranslation) {
      const kept = isTranslation(fromRepo, english) ? fromRepo : english;
      merged.set(key, kept);
      if (!jsonEqual(kept, fromTolgee)) keptOverOutdated.push(key);
    } else if (isTranslation(fromRepo, english)) {
      merged.set(key, fromRepo);
      keptFromRepo.push(key);
    } else {
      merged.set(key, english);
    }
  }
  for (const [key, value] of pulledFlat) {
    if (!merged.has(key)) merged.set(key, value);
  }
  return {
    data: unflattenKeys(merged),
    keptFromRepo: keptFromRepo.sort(),
    keptOverOutdated: keptOverOutdated.sort(),
  };
}
