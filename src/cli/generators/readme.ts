import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

function buildReadme(projectName: string, backend: 'convex' | 'supabase'): string {
  const lines = [
    `# ${projectName}`,
    '',
    `Monorepo scaffolded with [@monkilabs/backbone](https://www.npmjs.com/package/@monkilabs/backbone).`,
    '',
    '## Prerequisites',
    '',
    '- Node.js 22+',
    '- npm',
    '',
    '## Getting Started',
    '',
    '```bash',
    'npm install',
    '```',
    '',
  ];

  if (backend === 'convex') {
    lines.push(
      '## Convex Backend Setup',
      '',
      '1. **Initialize Convex** (first time only):',
      '',
      '   ```bash',
      '   npx convex dev',
      '   ```',
      '',
      '   This creates a dev deployment and writes `CONVEX_DEPLOYMENT` and `NEXT_PUBLIC_CONVEX_URL` to `.env.local`.',
      '',
      '2. **Generate auth keys** (first time only):',
      '',
      '   ```bash',
      '   npx @convex-dev/auth',
      '   ```',
      '',
      '   This sets `JWT_PRIVATE_KEY`, `JWKS`, and `SITE_URL` on your Convex deployment.',
      '',
      '3. **Set email verification keys** on the Convex deployment:',
      '',
      '   ```bash',
      '   npx convex env set AUTH_RESEND_KEY re_xxxxxxxxxxxx',
      '   npx convex env set AUTH_EMAIL_FROM noreply@yourdomain.com',
      '   ```',
      '',
      '   Get your Resend API key from [resend.com/api-keys](https://resend.com/api-keys).  ',
      '   `AUTH_EMAIL_FROM` must be a verified sender address in Resend.',
      '',
      '## Development',
      '',
      'Run in two terminals:',
      '',
      '```bash',
      '# Terminal 1 — Convex functions (watches for changes)',
      'npx convex dev',
      '',
      '# Terminal 2 — Next.js app',
      'npx nx serve web',
      '```',
      '',
    );
  } else {
    lines.push(
      '## Supabase Backend Setup',
      '',
      '1. Create a Supabase project at [supabase.com](https://supabase.com).',
      '',
      '2. Copy `.env.example` to `.env.local` and fill in your Supabase credentials:',
      '',
      '   ```bash',
      '   cp .env.example .env.local',
      '   ```',
      '',
      '   | Variable | Where to find |',
      '   |----------|---------------|',
      '   | `NEXT_PUBLIC_SUPABASE_URL` | Supabase Dashboard → Settings → API |',
      '   | `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Supabase Dashboard → Settings → API |',
      '',
      '3. Set up Resend for email (optional):',
      '',
      '   ```bash',
      '   # Add to .env.local',
      '   RESEND_API_KEY=re_xxxxxxxxxxxx',
      '   ```',
      '',
      '   Get your key from [resend.com/api-keys](https://resend.com/api-keys).',
      '',
      '## Development',
      '',
      '```bash',
      'npx nx serve web',
      '```',
      '',
    );
  }

  lines.push(
    '## CI/CD',
    '',
    'The project includes a GitHub Actions deploy workflow (`.github/workflows/deploy.yml`).',
    '',
    '**Required GitHub Secrets:**',
    '',
    '| Secret | Purpose |',
    '|--------|---------|',
  );

  if (backend === 'convex') {
    lines.push(
      '| `CONVEX_DEPLOY_KEY` | Convex production deploy key (Dashboard → Settings → Deploy Keys) |',
    );
  }

  lines.push(
    '| `COOLIFY_WEBHOOK_URL` | Coolify deployment trigger URL |',
    '',
    '## Project Structure',
    '',
    '```',
    'apps/',
    '  web/          Next.js web app',
    '  mobile/       Ionic mobile app',
    'packages/',
    '  ui/           Shared UI components (with Storybook)',
    '  email/        Email templates and Resend client',
    '  llm/          LLM client library',
  );

  if (backend === 'convex') {
    lines.push('convex/         Convex backend functions');
  } else {
    lines.push('supabase/       Supabase migrations and config');
  }

  lines.push('```', '');

  return lines.join('\n');
}

function buildEnvExample(backend: 'convex' | 'supabase'): string {
  const lines = ['# Copy to .env.local and fill in values', ''];

  if (backend === 'convex') {
    lines.push(
      '# Convex (auto-populated by `npx convex dev`)',
      'CONVEX_DEPLOYMENT=',
      'NEXT_PUBLIC_CONVEX_URL=',
      '',
      '# Convex env vars (set via `npx convex env set <KEY> <VALUE>`):',
      '# AUTH_RESEND_KEY    — Resend API key for email verification',
      '# AUTH_EMAIL_FROM    — Verified sender address (e.g. noreply@yourdomain.com)',
      '# JWT_PRIVATE_KEY    — Auto-set by `npx @convex-dev/auth`',
      '# JWKS               — Auto-set by `npx @convex-dev/auth`',
      '# SITE_URL           — Auto-set by `npx @convex-dev/auth`',
    );
  } else {
    lines.push(
      '# Supabase',
      'NEXT_PUBLIC_SUPABASE_URL=',
      'NEXT_PUBLIC_SUPABASE_ANON_KEY=',
      '',
      '# Resend',
      'RESEND_API_KEY=',
    );
  }

  lines.push('');
  return lines.join('\n');
}

export async function generateReadme(
  projectName: string,
  outDir: string,
  backend: 'convex' | 'supabase',
): Promise<void> {
  await mkdir(outDir, { recursive: true });
  await writeFile(join(outDir, 'README.md'), buildReadme(projectName, backend), 'utf8');
  await writeFile(join(outDir, '.env.example'), buildEnvExample(backend), 'utf8');
}
