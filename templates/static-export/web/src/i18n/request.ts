import { getRequestConfig } from 'next-intl/server';
import { type AbstractIntlMessages, hasLocale } from 'next-intl';
import { routing } from './routing';
import { deepMerge } from './merge';

/** The page's language comes from its address alone: the files are the same for every visitor. */
export default getRequestConfig(async ({ requestLocale }) => {
  const wanted = await requestLocale;
  const locale = hasLocale(routing.locales, wanted) ? wanted : routing.defaultLocale;
  // `en` holds every key, so a text that is not translated yet shows in English.
  const [source, own] = await Promise.all([import('../../messages/en.json'), import(`../../messages/${locale}.json`)]);
  return { locale, messages: deepMerge(source.default as Record<string, unknown>, own.default as Record<string, unknown>) as AbstractIntlMessages };
});
