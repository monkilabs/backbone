import './globals.css';
import type { ReactNode } from 'react';
import { NextIntlClientProvider } from 'next-intl';
import { getLocale, getMessages } from 'next-intl/server';
import { ConvexClientProvider } from './ConvexClientProvider';
import { AppProviders } from './providers';

export const metadata = { title: '{{projectName}}', description: '{{projectName}} web app' };

export default async function RootLayout({ children }: { children: ReactNode }) {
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
