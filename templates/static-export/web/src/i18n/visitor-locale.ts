import { routing } from './routing';

type Locale = (typeof routing.locales)[number];

const languageOf = (tag: string) => tag.toLowerCase().split('-')[0];

/** The first of the visitor's languages that the site has: the same tag, or else the same language. */
export function visitorLocale(wanted: readonly string[]): Locale {
  for (const tag of wanted) {
    const same = routing.locales.find((locale) => locale.toLowerCase() === tag.toLowerCase());
    const close = same ?? routing.locales.find((locale) => languageOf(locale) === languageOf(tag));
    if (close) return close;
  }
  return routing.defaultLocale;
}
