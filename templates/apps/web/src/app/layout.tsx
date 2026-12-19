import './globals.css';
import type { ReactNode } from 'react';
import { connection } from 'next/server';
import { getLocale } from 'next-intl/server';

export const metadata = { title: '{{projectName}}', description: '{{projectName}} web app' };
export default async function RootLayout({ children }: { children: ReactNode }) {
  // Every page renders per request. One rendered at build time has no nonce
  // on its scripts, and the Content-Security-Policy (src/proxy.ts) blocks them.
  await connection();
  return (
    <html lang={await getLocale()}>
      <body>{children}</body>
    </html>
  );
}
