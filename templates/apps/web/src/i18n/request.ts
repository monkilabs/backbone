import { getRequestConfig } from 'next-intl/server';
import { cookies } from 'next/headers';
import type { AbstractIntlMessages } from 'next-intl';
import { routing } from './routing';
import { deepMerge } from './merge';

export default getRequestConfig(async ({ requestLocale }) => {
  let locale = await requestLocale;
  if (!locale || !routing.locales.includes(locale as (typeof routing.locales)[number])) {
    const cookieStore = await cookies();
    const cookieLocale = cookieStore.get('NEXT_LOCALE')?.value;
    locale =
      cookieLocale && routing.locales.includes(cookieLocale as (typeof routing.locales)[number])
        ? cookieLocale
        : routing.defaultLocale;
  }

  const enMessages = (await import('../../messages/en.json')).default;

  if (locale === 'en') {
    return { locale, messages: enMessages };
  }

  const localeMessages = (await import(`../../messages/${locale}.json`)).default;
  return {
    locale,
    messages: deepMerge(
      enMessages as Record<string, unknown>,
      localeMessages as Record<string, unknown>,
    ) as AbstractIntlMessages,
  };
});
