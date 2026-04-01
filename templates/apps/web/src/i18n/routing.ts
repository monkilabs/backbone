import { defineRouting } from 'next-intl/routing';

export const routing = defineRouting({
  // Add your supported locales here, e.g.: ['en', 'es', 'fr']
  locales: ['en'],
  defaultLocale: 'en',
  localePrefix: 'as-needed',
});
