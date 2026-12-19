import type { CliOptions } from './types.js';

/**
 * The language every catalog is translated from. `apps/web/messages/en.json`
 * holds the copy the app is written in, the translation check compares every
 * other catalog with it, and the Tolgee sync pushes it as the source.
 */
export const SOURCE_LOCALE = 'en';

/** The languages a scaffold gets when none are chosen. */
export const DEFAULT_LOCALES: readonly string[] = [SOURCE_LOCALE];

/**
 * A locale the web app can be scaffolded with, in the canonical form
 * `Intl.getCanonicalLocales` returns: a language, then an optional script and
 * region (`en`, `cs`, `pt-BR`, `zh-Hant-TW`). The tag names the catalog file
 * (`messages/pt-BR.json`) and the URL prefix next-intl serves it at, so
 * variants and extensions (`de-u-co-phonebk`) are refused.
 */
const LOCALE_RE = /^[a-z]{2,3}(?:-[A-Z][a-z]{3})?(?:-(?:[A-Z]{2}|\d{3}))?$/;

/**
 * Parses a comma-separated locale list (`en,cs`). The first locale is the
 * app's default: the one an unprefixed URL is served in. Throws an Error whose
 * message says what to fix.
 */
export function parseLocales(raw: string): string[] {
  const items = raw
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  if (items.length === 0) {
    throw new Error(`Give at least one locale, e.g. "${SOURCE_LOCALE},cs".`);
  }
  const locales: string[] = [];
  for (const item of items) {
    let canonical: string | undefined;
    try {
      [canonical] = Intl.getCanonicalLocales(item);
    } catch (err) {
      throw new Error(`"${item}" is not a locale tag (${err instanceof Error ? err.message : String(err)}).`);
    }
    if (canonical === undefined || !LOCALE_RE.test(canonical)) {
      throw new Error(`"${item}" is not a language with an optional script and region, such as en, cs or pt-BR.`);
    }
    if (locales.includes(canonical)) {
      throw new Error(`"${canonical}" is listed twice.`);
    }
    locales.push(canonical);
  }
  if (!locales.includes(SOURCE_LOCALE)) {
    throw new Error(
      `Include ${SOURCE_LOCALE}: ${SOURCE_LOCALE}.json is the source catalog the other languages are translated from.`,
    );
  }
  return locales;
}

/** The scaffold's languages, its default locale first. */
export function appLocales(options: Pick<CliOptions, 'locales'>): readonly string[] {
  return options.locales ?? DEFAULT_LOCALES;
}

/** True when the web app ships more than one language. */
export function isMultiLanguage(options: Pick<CliOptions, 'locales'>): boolean {
  return appLocales(options).length > 1;
}
