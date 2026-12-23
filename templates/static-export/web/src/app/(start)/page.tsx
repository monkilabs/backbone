'use client';

import { useEffect } from 'react';
import { routing } from '../../i18n/routing';
import { visitorLocale } from '../../i18n/visitor-locale';

/**
 * The address without a language. There is no server to choose one, so the
 * browser sends the visitor on, and without scripts the links do.
 */
export default function StartPage() {
  useEffect(() => {
    location.replace(`./${visitorLocale(navigator.languages)}/`);
  }, []);
  return (
    <main>
      <ul>
        {routing.locales.map((locale) => (
          <li key={locale}>
            <a href={`./${locale}/`} lang={locale}>{new Intl.DisplayNames([locale], { type: 'language' }).of(locale)}</a>
          </li>
        ))}
      </ul>
    </main>
  );
}
