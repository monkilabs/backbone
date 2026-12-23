import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { CliOptions } from '../types.js';
import { isMultiLanguage } from '../locales.js';

/**
 * Composes `.env.local.example` from the selected options — each integration
 * contributes its section, with comments noting which plane (web build,
 * server runtime, Convex env vars, CI) each variable belongs to.
 */
function buildEnvExample(projectName: string, options: CliOptions): string {
  const lines: string[] = [
    '# Copy this file to .env.local and fill in the values you need — or split',
    '# the values into scoped files under .env.d/ and run `npm run env:sync`.',
    '# .envrc loads .env.local into your shell (direnv).',
    '',
    '# --- Web app: build-time (NEXT_PUBLIC_*, baked into the client bundle) ---',
    `NEXT_PUBLIC_SITE_URL=http://localhost:3000`,
    ...(options.deployment === 'github-pages'
      ? ['# The path the site is served under. deploy.yml sets it; locally there is none.', 'NEXT_PUBLIC_BASE_PATH=']
      : []),
  ];

  if (options.backend === 'convex') {
    lines.push(
      '# Written by `npx convex dev` on first run (dev deployment).',
      'NEXT_PUBLIC_CONVEX_URL=',
      'CONVEX_DEPLOYMENT=',
    );
  }

  if (options.mobile === 'ionic') {
    lines.push(
      '',
      '# --- Mobile app: build-time (apps/mobile, Vite, VITE_* baked into bundle) ---',
      '# Vite only exposes vars prefixed with VITE_ to the client bundle, so the',
      '# mobile app mirrors the web NEXT_PUBLIC_* values under VITE_* names.',
      ...(options.backend === 'convex' ? ['VITE_CONVEX_URL='] : []),
      'VITE_SITE_URL=http://localhost:3000',
    );
  }

  if (options.backend === 'convex') {
    lines.push(
      '',
      '# --- Convex backend env vars (set with `npx convex env set`, not here) ---',
      '# AUTH_RESEND_KEY        Resend API key for OTP/transactional email',
      '# AUTH_EMAIL_FROM        From address, e.g. noreply@yourdomain.com',
    );
    if (options.payments === 'stripe') {
      lines.push(
        '# STRIPE_SECRET_KEY      Stripe secret key (checkout + webhooks)',
        '# STRIPE_WEBHOOK_SECRET  Signing secret for the Stripe webhook endpoint',
        '# STRIPE_PRO_MONTHLY_PRICE_ID / STRIPE_PRO_YEARLY_PRICE_ID  Price ids convex/stripe.ts checks out with',
        '# SITE_URL               Canonical site URL for checkout redirects',
      );
    }
  }

  if (options.packages.llmLib) {
    lines.push(
      '',
      '# --- LLM package (server runtime) ---',
      'OPENAI_API_KEY=',
      '# Optional Langfuse tracing (packages/llm/src/langfuse.ts)',
      'LANGFUSE_PUBLIC_KEY=',
      'LANGFUSE_SECRET_KEY=',
      'LANGFUSE_BASE_URL=',
    );
  }

  if (options.packages.emailLib && options.backend !== 'convex') {
    lines.push(
      '',
      '# --- Email package (server runtime) ---',
      'RESEND_API_KEY=',
    );
  }

  if (options.observability === 'sentry') {
    lines.push(
      '',
      '# --- Observability ---',
      'SENTRY_DSN=',
      'NEXT_PUBLIC_SENTRY_DSN=',
    );
  }

  if (isMultiLanguage(options)) {
    lines.push(
      '',
      '# --- Translation sync (scripts/tolgee, local runs; CI reads repository variables + secret) ---',
      '# Put these in .env.d/tolgee.env and run `npm run env:sync`. No default',
      '# server: the scripts stop until all three are set.',
      'TOLGEE_URL=',
      'TOLGEE_PROJECT_ID=',
      'TOLGEE_API_KEY=',
    );
  }

  lines.push(
    '',
    `# Project: ${projectName} — see docs and .env.d/README.md for where`,
    `# production values live (deploy platform, ${options.backend === 'convex' ? 'Convex dashboard, ' : ''}GitHub Actions).`,
    '',
  );

  return lines.join('\n');
}

/**
 * Local env for the Nx + Next.js path: `.env.local.example`, composed from the
 * selected options. The MCP servers in `.mcp.json` are `opencastle init`'s: it
 * reads the same stack from the scaffold and pins each one, and a second list
 * from here made its `sync --check` fail from the first day.
 *
 * The static pieces (.env.d/, .envrc, sync/verify scripts) ship with the nx
 * workspace template. Self-hosted service definitions are not scaffolded: on
 * the Dokku path the infrastructure repository owns them, so a compose
 * snapshot committed here would only drift away from the live config.
 */
export async function generateEnvSetup(
  projectName: string,
  outDir: string,
  options: CliOptions,
): Promise<void> {
  await writeFile(join(outDir, '.env.local.example'), buildEnvExample(projectName, options), 'utf8');
}
