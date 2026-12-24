import type { ReactNode } from 'react';
import { notFound } from 'next/navigation';
import { hasLocale } from 'next-intl';
import { setRequestLocale } from 'next-intl/server';
import { routing } from '../../i18n/routing';
import { LegalLinks } from './legal/LegalLinks';

/**
 * Public pages live under this segment. The proxy sends every path outside
 * its internal routes, /api, /_next and paths with a dot through next-intl,
 * which rewrites an unprefixed path to the default locale (`/` → `/en`,
 * `/pricing` → `/en/pricing`) and serves the other locales at their prefix.
 * A public page outside `[locale]` is never reached: its URL is rewritten to
 * one that has no page.
 */
export default async function LocaleLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  // The segment matches any first path part; only a configured locale is a page.
  if (!hasLocale(routing.locales, locale)) {
    notFound();
  }
  setRequestLocale(locale);
  return (
    <>
      {children}
      <LegalLinks />
    </>
  );
}
