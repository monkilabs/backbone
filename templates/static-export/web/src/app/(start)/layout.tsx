import '../globals.css';
import type { ReactNode } from 'react';
import type { Metadata } from 'next';
import { routing } from '../../i18n/routing';

export const metadata: Metadata = { title: '{{projectName}}', description: '{{projectName}} web app' };

export default function StartLayout({ children }: { children: ReactNode }) {
  return (
    <html lang={routing.defaultLocale}>
      <body>{children}</body>
    </html>
  );
}
