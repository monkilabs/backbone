import type { NextConfig } from 'next';
import { join } from 'node:path';
import createNextIntlPlugin from 'next-intl/plugin';
import { securityHeaders } from './src/security-headers';

const withNextIntl = createNextIntlPlugin('./src/i18n/request.ts');

const nextConfig: NextConfig = {
  output: 'standalone',
  outputFileTracingRoot: join(import.meta.dirname, '../../'),
  async headers() {
    if (process.env.NODE_ENV !== 'production') {
      return [];
    }
    // Evaluated when the app is built, with the backend URLs the client gets.
    return [{ source: '/(.*)', headers: securityHeaders(process.env) }];
  },
};

export default withNextIntl(nextConfig);
