import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { CliOptions } from '../types.js';

function buildReadme(projectName: string, options: CliOptions): string {
  const { backend, framework, monorepo, mobile, packages, cms, deployment } = options;
  const devCmd = monorepo === 'nx' ? 'npx nx serve web' : 'npx turbo dev';
  const appLabel = framework === 'astro' ? 'Astro' : 'Next.js';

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
      `   This creates a dev deployment and writes \`CONVEX_DEPLOYMENT\` and \`${framework === 'astro' ? 'PUBLIC_CONVEX_URL' : 'NEXT_PUBLIC_CONVEX_URL'}\` to \`.env.local\`.`,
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
      `# Terminal 2 — ${appLabel} app`,
      devCmd,
      '```',
      '',
    );
  } else if (backend === 'supabase') {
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
      `   | \`${framework === 'astro' ? 'PUBLIC_SUPABASE_URL' : 'NEXT_PUBLIC_SUPABASE_URL'}\` | Supabase Dashboard → Settings → API |`,
      `   | \`${framework === 'astro' ? 'PUBLIC_SUPABASE_ANON_KEY' : 'NEXT_PUBLIC_SUPABASE_ANON_KEY'}\` | Supabase Dashboard → Settings → API |`,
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
      devCmd,
      '```',
      '',
    );
  } else {
    // prisma
    lines.push(
      '## Prisma Backend Setup',
      '',
      '1. Copy `.env.example` to `.env.local` and fill in your database URL:',
      '',
      '   ```bash',
      '   cp .env.example .env.local',
      '   ```',
      '',
      '   | Variable | Value |',
      '   |----------|-------|',
      '   | `DATABASE_URL` | `postgresql://user:password@localhost:5432/dbname` |',
      '',
      '2. **Generate the Prisma client**:',
      '',
      '   ```bash',
      '   npx prisma generate',
      '   ```',
      '',
      '3. **Run migrations**:',
      '',
      '   ```bash',
      '   npx prisma migrate dev',
      '   ```',
      '',
      '4. **Open Prisma Studio** (optional):',
      '',
      '   ```bash',
      '   npx prisma studio',
      '   ```',
      '',
      '## Development',
      '',
      '```bash',
      devCmd,
      '```',
      '',
    );
  }

  if (cms !== 'none') {
    lines.push('## CMS Setup', '');
    if (cms === 'sanity') {
      const sanityPrefix = framework === 'astro' ? 'PUBLIC_' : 'NEXT_PUBLIC_';
      lines.push(
        'Set up your Sanity project at [sanity.io/manage](https://sanity.io/manage) and update `backend/sanity/sanity.config.ts` with your project ID.',
        '',
        'Required environment variables:',
        '',
        '```bash',
        `${sanityPrefix}SANITY_PROJECT_ID=your-project-id`,
        `${sanityPrefix}SANITY_DATASET=production`,
        '```',
        '',
      );
    } else if (cms === 'contentful') {
      lines.push(
        'Set up your Contentful space at [app.contentful.com](https://app.contentful.com) and add API keys to `.env.local`.',
        '',
        'Required environment variables:',
        '',
        '```bash',
        'CONTENTFUL_SPACE_ID=your-space-id',
        'CONTENTFUL_ACCESS_TOKEN=your-access-token',
        'CONTENTFUL_MANAGEMENT_TOKEN=your-management-token',
        '```',
        '',
        '> **Note:** `CONTENTFUL_MANAGEMENT_TOKEN` is server-only and must never be exposed to the client.',
        '',
      );
    } else if (cms === 'strapi') {
      lines.push(
        'Start the Strapi CMS from `backend/strapi/` and configure API tokens.',
        '',
        'Required environment variables:',
        '',
        '```bash',
        'STRAPI_API_URL=http://localhost:1337',
        'STRAPI_API_TOKEN=your-api-token',
        '```',
        '',
      );
    }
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

  if (backend === 'prisma') {
    lines.push(
      '| `DATABASE_URL` | PostgreSQL connection string for Prisma migrations |',
    );
  }

  if (deployment === 'vercel') {
    lines.push(
      '| `VERCEL_TOKEN` | Vercel deployment token |',
    );
  }

  if (deployment === 'netlify') {
    lines.push(
      '| `NETLIFY_AUTH_TOKEN` | Netlify deploy auth token |',
      '| `NETLIFY_SITE_ID` | Netlify site identifier |',
    );
  }

  if (deployment === 'coolify') {
    lines.push(
      '| `COOLIFY_WEBHOOK_URL` | Coolify deployment trigger URL |',
    );
  }

  lines.push(
    '',
    '## Project Structure',
    '',
    '```',
    'apps/',
    `  web/          ${appLabel} web app`,
  );

  if (mobile !== 'none') {
    lines.push('  mobile/       Ionic mobile app');
  }

  const anyPackage = packages.uiLib || packages.emailLib || packages.llmLib;
  if (anyPackage) {
    lines.push('packages/');
    if (packages.uiLib) {
      lines.push('  ui/           Shared UI components (with Storybook)');
    }
    if (packages.emailLib) {
      lines.push('  email/        Email templates and Resend client');
    }
    if (packages.llmLib) {
      lines.push('  llm/          LLM client library');
    }
  }

  if (backend === 'convex') {
    lines.push('convex/         Convex backend functions');
  } else if (backend === 'supabase') {
    lines.push('supabase/       Supabase migrations and config');
  } else {
    lines.push('backend/');
    lines.push('  prisma/       Prisma schema and migrations');
  }

  if (cms !== 'none') {
    if (backend !== 'prisma') {
      lines.push('backend/');
    }
    const cmsLabel = cms.charAt(0).toUpperCase() + cms.slice(1);
    lines.push(`  ${cms}/         ${cmsLabel} CMS`);
  }

  lines.push('```', '');

  return lines.join('\n');
}

function buildEnvExample(options: CliOptions): string {
  const { backend, cms } = options;
  const lines = ['# Copy to .env.local and fill in values', ''];

  if (backend === 'convex') {
    const convexEnvPrefix = options.framework === 'astro' ? 'PUBLIC_' : 'NEXT_PUBLIC_';
    lines.push(
      '# Convex (auto-populated by `npx convex dev`)',
      'CONVEX_DEPLOYMENT=',
      `${convexEnvPrefix}CONVEX_URL=`,
      '',
      '# Convex env vars (set via `npx convex env set <KEY> <VALUE>`):',
      '# AUTH_RESEND_KEY    — Resend API key for email verification',
      '# AUTH_EMAIL_FROM    — Verified sender address (e.g. noreply@yourdomain.com)',
      '# JWT_PRIVATE_KEY    — Auto-set by `npx @convex-dev/auth`',
      '# JWKS               — Auto-set by `npx @convex-dev/auth`',
      '# SITE_URL           — Auto-set by `npx @convex-dev/auth`',
    );
  } else if (backend === 'supabase') {
    const supabaseEnvPrefix = options.framework === 'astro' ? 'PUBLIC_' : 'NEXT_PUBLIC_';
    lines.push(
      '# Supabase',
      `${supabaseEnvPrefix}SUPABASE_URL=`,
      `${supabaseEnvPrefix}SUPABASE_ANON_KEY=`,
      '',
      '# Resend',
      'RESEND_API_KEY=',
    );
  } else {
    // prisma
    lines.push(
      '# Database',
      'DATABASE_URL=postgresql://user:password@localhost:5432/dbname',
    );
  }

  if (cms === 'sanity') {
    const sanityEnvPrefix = options.framework === 'astro' ? 'PUBLIC_' : 'NEXT_PUBLIC_';
    lines.push(
      '',
      '# Sanity CMS',
      `${sanityEnvPrefix}SANITY_PROJECT_ID=`,
      `${sanityEnvPrefix}SANITY_DATASET=production`,
    );
  } else if (cms === 'contentful') {
    const contentfulPrefix = options.framework === 'astro' ? 'PUBLIC_' : '';
    lines.push(
      '',
      '# Contentful CMS',
      `${contentfulPrefix}CONTENTFUL_SPACE_ID=`,
      `${contentfulPrefix}CONTENTFUL_ACCESS_TOKEN=`,
      '# Server-only — never expose to the client',
      'CONTENTFUL_MANAGEMENT_TOKEN=',
    );
  } else if (cms === 'strapi') {
    lines.push(
      '',
      '# Strapi CMS',
      'STRAPI_API_URL=http://localhost:1337',
      'STRAPI_API_TOKEN=',
    );
  }

  lines.push('');
  return lines.join('\n');
}

export async function generateReadme(
  projectName: string,
  outDir: string,
  options: CliOptions,
): Promise<void> {
  await mkdir(outDir, { recursive: true });
  await writeFile(join(outDir, 'README.md'), buildReadme(projectName, options), 'utf8');
  await writeFile(join(outDir, '.env.example'), buildEnvExample(options), 'utf8');
}

