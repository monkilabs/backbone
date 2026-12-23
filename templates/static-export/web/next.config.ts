import type { NextConfig } from 'next';
import createNextIntlPlugin from 'next-intl/plugin';

const withNextIntl = createNextIntlPlugin('./src/i18n/request.ts');

/** Plain files that any web server can hand out. No code runs on the server: `next build` writes them to out/. */
const nextConfig: NextConfig = {
  output: 'export',
  // GitHub Pages serves a project's site under /<repository>. deploy.yml asks
  // Pages for the path; locally, and on a domain of your own, there is none.
  basePath: process.env['NEXT_PUBLIC_BASE_PATH'] ?? '',
  trailingSlash: true,
  // The image optimizer is a server.
  images: { unoptimized: true },
  // Either of these, left on, makes `next dev` write an AGENTS.md of its own
  // beside the instructions this repository already has. Dependabot proposes
  // the upgrades the second one is about.
  agentRules: false,
  experimental: { agentUpgrade: false },
};

export default withNextIntl(nextConfig);
