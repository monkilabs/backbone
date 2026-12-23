import type { NextConfig } from 'next';
import { join } from 'node:path';
import createNextIntlPlugin from 'next-intl/plugin';
import { backendOrigins, securityHeaders } from './src/security-headers';

const withNextIntl = createNextIntlPlugin('./src/i18n/request.ts');

const nextConfig: NextConfig = {
  output: 'standalone',
  outputFileTracingRoot: join(import.meta.dirname, '../../'),
  // Names the framework to every scanner; scripts/verify-security-headers.mjs fails on it.
  poweredByHeader: false,
  // Either of these, left on, makes `next dev` write an AGENTS.md of its own
  // beside the instructions this repository already has. Dependabot proposes
  // the upgrades the second one is about.
  agentRules: false,
  experimental: { agentUpgrade: false },
  async headers() {
    // src/proxy.ts builds each page's Content-Security-Policy from the backend
    // URLs this build inlines. Evaluated when the app is built, so a URL the
    // policy can't carry fails the build rather than every request.
    backendOrigins(process.env);
    if (process.env.NODE_ENV !== 'production') {
      return [];
    }
    return [{ source: '/(.*)', headers: securityHeaders() }];
  },
};

export default withNextIntl(nextConfig);
