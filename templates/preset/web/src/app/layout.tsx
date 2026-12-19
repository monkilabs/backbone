import './globals.css';
import type { ReactNode } from 'react';
import { connection } from 'next/server';
import { NextIntlClientProvider } from 'next-intl';
import { getLocale, getMessages } from 'next-intl/server';
import { ConvexClientProvider } from './ConvexClientProvider';
import { AppProviders } from './providers';

export const metadata = { title: '{{projectName}}', description: '{{projectName}} web app' };

export default async function RootLayout({ children }: { children: ReactNode }) {
  // Every page renders per request. One rendered at build time has no nonce
  // on its scripts, and the Content-Security-Policy (src/proxy.ts) blocks them.
  await connection();
  const locale = await getLocale();
  const messages = await getMessages();
  return (
    <html lang={locale}>
      <body>
        <NextIntlClientProvider locale={locale} messages={messages}>
          <ConvexClientProvider>
            <AppProviders>{children}</AppProviders>
          </ConvexClientProvider>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
