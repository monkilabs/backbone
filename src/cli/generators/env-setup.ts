import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CliOptions } from '../types.js';

const TEMPLATES_ROOT = join(
  dirname(fileURLToPath(import.meta.url)),
  '../../..',
  'templates',
);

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
      'VITE_CONVEX_URL=',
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
        '# STRIPE_PRICE_ID_MONTHLY / STRIPE_PRICE_ID_YEARLY',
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

  lines.push(
    '',
    `# Project: ${projectName} — see docs and .env.d/README.md for where`,
    '# production values live (deploy platform, Convex dashboard, GitHub Actions).',
    '',
  );

  return lines.join('\n');
}

/** Composes `.mcp.json` from the selected options, with envFile scoping. */
function buildMcpJson(options: CliOptions): string {
  const servers: Record<string, unknown> = {};

  if (options.backend === 'convex') {
    servers['Convex'] = { command: 'npx', args: ['-y', 'convex@latest', 'mcp', 'start'] };
  }
  servers['Nx'] = { command: 'npx', args: ['nx', 'mcp'] };
  if (options.testing === 'playwright') {
    servers['Playwright'] = { command: 'npx', args: ['-y', '@playwright/mcp@latest'] };
  }
  servers['chrome-devtools'] = { command: 'npx', args: ['-y', 'chrome-devtools-mcp@latest'] };
  servers['next-devtools'] = { command: 'npx', args: ['-y', 'next-devtools-mcp@latest'] };
  if (options.packages.emailLib) {
    servers['Resend'] = {
      command: 'npx',
      args: ['-y', 'resend-mcp'],
      envFile: '.env.d/mcp-resend.env',
    };
  }
  if (options.payments === 'stripe') {
    servers['Stripe'] = { url: 'https://mcp.stripe.com' };
  }

  return JSON.stringify({ mcpServers: servers }, null, 2) + '\n';
}

/**
 * Local env + agent tooling for the Nx + Next.js path:
 *
 * - `.env.local.example` composed from the selected options
 * - `.mcp.json` with envFile-scoped MCP servers (see .env.d/README.md)
 * - `infra/coolify/` Convex compose snapshots (Coolify + Convex only)
 *
 * The static pieces (.env.d/, .envrc, sync/verify scripts) ship with the nx
 * workspace template.
 */
export async function generateEnvSetup(
  projectName: string,
  outDir: string,
  options: CliOptions,
): Promise<void> {
  await writeFile(join(outDir, '.env.local.example'), buildEnvExample(projectName, options), 'utf8');
  await writeFile(join(outDir, '.mcp.json'), buildMcpJson(options), 'utf8');

  if (options.deployment === 'coolify' && options.backend === 'convex') {
    const infraTemplate = join(TEMPLATES_ROOT, 'infra', 'coolify');
    const s = await stat(infraTemplate).catch(() => null);
    if (!s?.isDirectory()) {
      throw new Error(`[env-setup] infra template directory not found: ${infraTemplate}`);
    }
    const destDir = join(outDir, 'infra', 'coolify');
    await mkdir(destDir, { recursive: true });
    for (const entry of await readdir(infraTemplate)) {
      const content = await readFile(join(infraTemplate, entry), 'utf8');
      await writeFile(
        join(destDir, entry),
        content.replaceAll('{{projectName}}', projectName),
        'utf8',
      );
    }
  }
}
