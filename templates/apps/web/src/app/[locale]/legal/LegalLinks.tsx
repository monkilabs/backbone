import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { getPathname } from '../../../i18n/navigation';

/** The footer of every public page: visitors look for these two at the bottom. */
export function LegalLinks() {
  const t = useTranslations('legal');
  const locale = useLocale();
  // Not the Link of i18n/navigation: that one runs in the browser too, and
  // throws in an app whose root layout has no NextIntlClientProvider.
  return (
    <footer>
      <nav aria-label={t('label')} className="flex flex-wrap gap-4">
        <Link href={getPathname({ href: '/legal/privacy', locale })}>{t('privacy')}</Link>
        <Link href={getPathname({ href: '/legal/terms', locale })}>{t('terms')}</Link>
      </nav>
    </footer>
  );
}
