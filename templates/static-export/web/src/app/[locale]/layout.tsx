import '../globals.css';
import type { ReactNode } from 'react';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { hasLocale } from 'next-intl';
import { setRequestLocale } from 'next-intl/server';
import { routing } from '../../i18n/routing';
import { LegalLinks } from './legal/LegalLinks';

export const metadata: Metadata = { title: '{{projectName}}', description: '{{projectName}} web app' };

/** Every page is built once per language, and an address outside them has no page. */
export const dynamicParams = false;
export const generateStaticParams = () => routing.locales.map((locale) => ({ locale }));

/**
 * What a page may load: only what comes with the site itself. Add an origin to
 * the one directive that needs it.
 *
 * A plain file has no response of its own to carry a nonce, so the scripts that
 * Next.js writes into the page need 'unsafe-inline'. Nothing a visitor types
 * may end up in the page as HTML. The headers that only a server can send
 * (Strict-Transport-Security, X-Frame-Options) are up to the host.
 */
const POLICY = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join('; ');

export default async function LocaleLayout({ children, params }: { children: ReactNode; params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  return (
    <html lang={locale}>
      <head>
        {/* The development server evals, so the policy is for the built site only. */}
        {process.env.NODE_ENV === 'production' && <meta httpEquiv="Content-Security-Policy" content={POLICY} />}
      </head>
      <body>
        {children}
        <LegalLinks />
      </body>
    </html>
  );
}
