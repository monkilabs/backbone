import { mkdir, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { BackendChoice, CliOptions } from '../types.js';
import { isMultiLanguage } from '../locales.js';
import { hasRichCi, hasDeployWorkflow } from './github-actions.js';

/** How the generated Convex backend decides who may call what (convex/access.ts, roles.ts). */
const rolesSection = (nx: boolean): string[] => [
  '### Roles and access',
  '',
  'Every user has a role, `user` or `admin` (`convex/schema.ts`). A public Convex',
  'function can be called by anyone who has the deployment URL, so each one checks',
  'its caller first with `requireUser`, `requireRole` or `requireAdmin` from',
  '`convex/access.ts`; an action uses `requireRoleInAction`. An admin changes roles',
  'with `roles.setRole`, and the last admin cannot step down.',
  '',
  // The guard is part of the Jest harness, which only Nx scaffolds get.
  ...(nx
    ? [
        '`convex/__tests__/authorizationGuard.test.ts` fails until a new public function',
        'is in its `GATES` table, which says who may call it.',
        '',
      ]
    : []),
];

/**
 * Nx scaffolds get .githooks/pre-commit, which refuses a commit until the
 * Infisical CLI it scans with is installed.
 */
const secretScanPrerequisite = (nx: boolean): string[] =>
  nx
    ? [
        '- The [Infisical CLI](https://infisical.com/docs/cli/overview), for the pre-commit',
        '  secret scan: `brew install infisical/get-cli/infisical` or `npm install -g @infisical/cli`.',
        '  `npm install` points git at the hooks in `.githooks/`.',
      ]
    : [];

/** The Nx + Next.js scaffold tests with ES modules in Jest, which takes a newer Node (templates/nx/nx.json). */
const nodePrerequisite = (options: Pick<CliOptions, 'monorepo'>): string =>
  options.monorepo === 'nx' ? '- Node.js 24.9 or later' : '- Node.js 22+';

/** What the owner has to do before the two legal pages of the Next.js app may go online. */
const LEGAL_SECTION = [
  '## Legal pages',
  '',
  '`/legal/privacy` and `/legal/terms` are linked from the footer of every public page. They are',
  'a structure to fill in, not legal advice. Before you go live:',
  '',
  '1. Put the company\'s facts in `apps/web/src/lib/company.ts`. The texts take them from there as',
  '   `{{company.name}}`, `{{company.id}}`, `{{company.address}}` and `{{company.registerNumber}}`.',
  '   If the company has no such number, delete it from the texts.',
  '2. In `apps/web/content/legal/en/`, replace every text in square brackets with what is true for',
  '   this product, and delete the sections it doesn\'t need.',
  '3. Have a lawyer review both texts.',
  '',
  'A blank fact shows as a marker such as `[company name]`. While a page has anything left in',
  'square brackets, it asks search engines not to list it (`openMarkers` in',
  '`apps/web/src/lib/legal.ts`). For a bracket that belongs to the text, write `\\[`. A',
  'translation goes in `apps/web/content/legal/<language>/`. Until it is there, that language',
  'shows the English text.',
  '',
];

const databaseUrlStep = [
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
];

/** The setup of a backend that is a database layer only. */
const DATABASE_SETUP: Partial<Record<BackendChoice, string[]>> = {
  prisma: [
    '## Prisma Backend Setup',
    '',
    ...databaseUrlStep,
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
  ],
  drizzle: [
    '## Drizzle Backend Setup',
    '',
    ...databaseUrlStep,
    '2. **Write a migration** after every change to `backend/drizzle/schema.ts`, the first one included:',
    '',
    '   ```bash',
    '   npm run generate --prefix backend/drizzle',
    '   ```',
    '',
    '3. **Run the migrations**, with `DATABASE_URL` in your shell:',
    '',
    '   ```bash',
    '   npm run migrate --prefix backend/drizzle',
    '   ```',
    '',
    '4. **Open Drizzle Studio** (optional):',
    '',
    '   ```bash',
    '   npm run studio --prefix backend/drizzle',
    '   ```',
    '',
  ],
};

function buildReadme(projectName: string, options: CliOptions): string {
  const { backend, framework, monorepo, mobile, packages, cms, deployment } = options;
  const multiLanguage = isMultiLanguage(options);
  // The docs generator writes docs/ (the translation style guide with it)
  // only on Nx + Next.js.
  const hasDocs = monorepo === 'nx' && framework === 'nextjs';
  const devCmd = monorepo === 'nx' ? 'npx nx serve web' : 'npx turbo dev';
  const appLabel = framework === 'astro' ? 'Astro' : 'Next.js';

  const lines = [
    `# ${projectName}`,
    '',
    `Monorepo scaffolded with [@monkilabs/backbone](https://www.npmjs.com/package/@monkilabs/backbone).`,
    '',
    '## Prerequisites',
    '',
    nodePrerequisite(options),
    '- npm',
    ...secretScanPrerequisite(monorepo === 'nx'),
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
      '### Locally, in one command',
      '',
      '```bash',
      'npm install',
      'npm run db:setup -- --admin you@example.com',
      '```',
      '',
      'No Convex account is needed. `db:setup` starts a local backend and pushes the functions,',
      'sets its sign-in keys and `SITE_URL`, writes email to the Convex log instead of',
      'sending it, so the sign-up codes show where `npx convex dev` prints its logs, and makes',
      'that email an admin, printing its password once. Running it again changes nothing that',
      'is already set.',
      '',
      '### On a deployed backend (staging, production)',
      '',
      '1. **Generate auth keys**:',
      '',
      '   ```bash',
      '   npx @convex-dev/auth',
      '   ```',
      '',
      '   This sets `JWT_PRIVATE_KEY`, `JWKS`, and `SITE_URL` on your Convex deployment.',
      '',
      '2. **Set email verification keys** on the Convex deployment:',
      '',
      '   ```bash',
      '   npx convex env set AUTH_RESEND_KEY re_xxxxxxxxxxxx',
      '   npx convex env set AUTH_EMAIL_FROM noreply@yourdomain.com',
      '   ```',
      '',
      '   Get your Resend API key from [resend.com/api-keys](https://resend.com/api-keys).  ',
      '   `AUTH_EMAIL_FROM` must be a verified sender address in Resend.',
      '',
      '3. **Make yourself the first admin**, once you have signed up:',
      '',
      '   ```bash',
      `   npx convex run roles:makeAdmin '{"email":"you@example.com"}'`,
      '   ```',
      '',
      ...rolesSection(options.monorepo === 'nx'),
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
      ...(options.packages.emailLib
        ? [
            '3. Set up Resend for email (optional):',
            '',
            '   ```bash',
            '   # Add to .env.local',
            '   RESEND_API_KEY=re_xxxxxxxxxxxx',
            '   ```',
            '',
            '   Get your key from [resend.com/api-keys](https://resend.com/api-keys).',
            '',
          ]
        : []),
      ...(framework === 'nextjs'
        ? [
            `${options.packages.emailLib ? 4 : 3}. Send the codes the pages ask for: the sign-up page asks for the code from the confirmation`,
            '   email and the forgot-password page for the one from the reset email, and Supabase\'s default',
            '   emails carry only a link. In the dashboard, Authentication → Email Templates, add',
            '   `{{ .Token }}` to the body of both "Confirm signup" and "Reset Password".',
            '',
          ]
        : []),
      '## Development',
      '',
      '```bash',
      devCmd,
      '```',
      '',
    );
  } else {
    lines.push(...(DATABASE_SETUP[backend] ?? []), '## Development', '', '```bash', devCmd, '```', '');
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

  if (framework === 'nextjs') lines.push(...LEGAL_SECTION);

  const secrets: string[] = [];

  if (backend === 'convex') {
    secrets.push('| `CONVEX_DEPLOY_KEY` | Convex production deploy key (Dashboard → Settings → Deploy Keys) |');
  }

  if (backend === 'prisma') {
    secrets.push('| `DATABASE_URL` | PostgreSQL connection string for Prisma migrations |');
  }

  if (deployment === 'vercel') {
    secrets.push('| `VERCEL_TOKEN` | Vercel deployment token |');
  }

  if (deployment === 'netlify') {
    secrets.push(
      '| `NETLIFY_AUTH_TOKEN` | Netlify deploy auth token |',
      '| `NETLIFY_SITE_ID` | Netlify site identifier |',
    );
  }

  if (multiLanguage) {
    secrets.push('| `TOLGEE_API_KEY` | Tolgee project API key `i18n-push.yml` pushes `en.json` with |');
  }

  if (deployment === 'dokku') {
    secrets.push(
      '| `DOKKU_DEPLOY_SSH_KEY` | Deploy-only private key accepted for the `dokku` user |',
      '| `GHCR_READ_TOKEN` | PAT with `read:packages` — reads the cosign signature |',
      '| `DOKKU_ACCESS_CLIENT_SECRET` | Cloudflare Access service-token secret (tunnelled SSH) |',
    );
  }

  const ciNotes = [
    ...(hasRichCi(options)
      ? ['`ci.yml` lints, type-checks, tests and builds what a pull request changes, once it is ready for review.', '']
      : []),
    ...(deployment === 'github-pages'
      ? [
          '`deploy.yml` puts the web app on GitHub Pages after every merge to `main`. Switch Pages on once, in',
          '**Settings → Pages**: choose **GitHub Actions** as the source. To see what goes online:',
          '',
          '```bash',
          'npx nx build web && node scripts/serve-static.mjs apps/web/out 4200',
          '```',
          '',
        ]
      : hasDeployWorkflow(options)
        ? ['The project includes a GitHub Actions deploy workflow (`.github/workflows/deploy.yml`).', '']
        : ['No workflow deploys the web app yet.', '']),
  ];
  lines.push('## CI/CD', '', ...ciNotes);
  if (secrets.length > 0) {
    lines.push('**Required GitHub Secrets:**', '', '| Secret | Purpose |', '|--------|---------|', ...secrets);
  }

  if (deployment === 'dokku') {
    lines.push(
      '',
      'Repository **variables** (not secrets): `DOKKU_APP`, `DOKKU_HOST`,',
      '`DOKKU_SSH_KNOWN_HOSTS`, `DOKKU_ACCESS_CLIENT_ID`.',
    );
    if (backend === 'supabase' && monorepo === 'nx' && framework === 'nextjs') {
      lines.push(
        '',
        'On each of the `staging` and `production` environments, set the variables',
        '`NEXT_PUBLIC_SITE_URL`, `NEXT_PUBLIC_SUPABASE_URL` and',
        '`NEXT_PUBLIC_SUPABASE_ANON_KEY` for that plane. They are inlined into',
        'the image at build time, and the deploy refuses a plane missing one.',
        'The anon key ships to every browser, so it is a variable, not a secret.',
      );
    }
  }

  if (multiLanguage) {
    lines.push(
      '',
      'With more than one language, `translations.yml` checks every catalog in',
      '`apps/web/messages/` against `en.json` on pull requests, and `i18n-push.yml`',
      'pushes `en.json` to Tolgee when it changes on `main`. It also reads the',
      'repository **variables** `TOLGEE_URL` and `TOLGEE_PROJECT_ID`. Locally,',
      '`npx nx run web:i18n-sync` pushes and then pulls (see',
      '[scripts/tolgee/README.md](scripts/tolgee/README.md)).',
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
    lines.push(`  mobile/       ${mobile === 'expo' ? 'Expo' : 'Ionic'} mobile app`);
  }
  if (monorepo === 'nx' && framework === 'nextjs' && options.testing === 'playwright') {
    lines.push('  web-e2e/      Browser tests of the web app (Playwright)');
  }

  const anyPackage = packages.uiLib || packages.emailLib || packages.llmLib;
  if (anyPackage) {
    lines.push('packages/');
    if (packages.uiLib) {
      lines.push('  ui/           Shared UI components (with Storybook)');
    }
    if (packages.emailLib) {
      lines.push('  email/        Email templates and Resend client (npm run emails:preview shows every email)');
    }
    if (packages.llmLib) {
      lines.push('  llm/          LLM client library');
    }
  }

  if (backend === 'convex') {
    lines.push('convex/         Convex backend functions');
  } else if (backend === 'supabase') {
    lines.push('supabase/       Supabase migrations and config');
  } else if (backend !== 'none') {
    lines.push('backend/');
    lines.push(backend === 'prisma' ? '  prisma/       Prisma schema and migrations' : '  drizzle/      Drizzle schema and migrations');
  }

  if (cms !== 'none') {
    if (backend !== 'prisma' && backend !== 'drizzle') {
      lines.push('backend/');
    }
    const cmsLabel = cms.charAt(0).toUpperCase() + cms.slice(1);
    lines.push(`  ${cms}/         ${cmsLabel} CMS`);
  }

  if (multiLanguage) {
    lines.push('scripts/tolgee/ Translation sync with Tolgee (push en.json, pull translations)');
  }

  lines.push('```', '');

  if (hasDocs) {
    lines.push(
      '## Docs',
      '',
      '[docs/README.md](docs/README.md) lists what the project is as a whole: its design, targets, runbook and',
      'the [translation style](docs/translation-style.md), which says who each screen addresses, and how.',
      '',
    );
  }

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
      ...(options.packages.emailLib ? ['', '# Resend', 'RESEND_API_KEY='] : []),
    );
  } else if (backend !== 'none') {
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

function buildRichReadme(projectName: string, options: CliOptions, hasTranslationCheck: boolean): string {
  const { mobile, packages, payments, deployment, preset } = options;
  const multiLanguage = isMultiLanguage(options);
  const hasMobile = mobile === 'ionic';
  const isPreset = preset === 'fullstack';
  const scope = `@${projectName}`;

  const stackRows = [
    '| Layer | Technology |',
    '|-------|-----------|',
    '| Frontend | Next.js, React, Tailwind CSS v4 |',
    ...(hasMobile ? ['| Mobile | Ionic React + Capacitor (apps/mobile) |'] : []),
    '| Backend | Convex (serverless functions, DB, auth, real-time) |',
    '| Email | Resend (auth OTP + transactional templates) |',
    ...(packages.llmLib ? ['| LLM | OpenAI (+ optional Langfuse tracing) via packages/llm |'] : []),
    ...(payments === 'stripe' ? ['| Payments | Stripe (checkout + webhooks) |'] : []),
    ...(deployment === 'dokku' ? ['| Deployment | Docker → GHCR (signed) → Dokku by digest (staging on main, production on published release) |'] : []),
    '| Unit tests | Jest (per-project, coverage ratchet) |',
    '| E2E | Playwright (apps/web-e2e' + (hasMobile ? ', apps/mobile-e2e' : '') + ') |',
    '| Monorepo | Nx (apps/, packages/) |',
  ];

  const structure = [
    '```',
    'apps/',
    '  web/          Next.js app — pages are thin shells + web adapters',
    ...(hasMobile ? ['  mobile/       Ionic app (Capacitor) — same screens, mobile adapters'] : []),
    '  web-e2e/      Playwright e2e against apps/web',
    ...(hasMobile ? ['  mobile-e2e/   Playwright e2e against apps/mobile'] : []),
    'packages/       Shared Nx libraries — imported by alias, never by relative path',
    ...(isPreset
      ? [
          `  features/     ${scope}/features  shared smart screens + hooks (SignInScreen, useAuth, …)`,
          `  domain/       ${scope}/domain    Convex data-access hooks`,
          '  ui/           @ui                pure presentational components',
          `  platform/     ${scope}/platform  host-injected Link / Image / router`,
          `  i18n/         ${scope}/i18n      host-injected translations`,
          `  util/         ${scope}/util      platform-free shared logic`,
          `  api/          ${scope}/api       typed Convex api (re-export of convex/_generated)`,
        ]
      : ['  ui/, email/, llm/ …']),
    ...(packages.emailLib ? ['  email/        @email             email templates (Resend)'] : []),
    ...(packages.llmLib ? ['  llm/          @llm               LLM provider utilities'] : []),
    'convex/         Backend functions, schema, auth (scope:shared, type:backend)',
    ...(multiLanguage ? ['scripts/tolgee/ Translation sync with Tolgee (push en.json, pull translations)'] : []),
    'docs/           HLD, LLD, env guide, translation style' + (isPreset ? ', architecture/ (ADRs)' : ''),
    '```',
  ];

  const lines: string[] = [
    `# ${projectName}`,
    '',
    'Monorepo scaffolded with [@monkilabs/backbone](https://www.npmjs.com/package/@monkilabs/backbone)' +
      (isPreset ? ' (`fullstack` preset).' : '.'),
    '',
    '## Tech Stack',
    '',
    ...stackRows,
    '',
    '## Project Structure',
    '',
    ...structure,
    '',
  ];

  if (isPreset) {
    lines.push(
      '### Architecture & module boundaries',
      '',
      'The workspace is layered so the web' + (hasMobile ? ' and mobile apps' : ' app') + ' share everything',
      'platform-agnostic. Rules are enforced by `@nx/enforce-module-boundaries`',
      '(see [eslint.config.mjs](eslint.config.mjs)) via `scope:*` / `type:*` tags on each `project.json`:',
      '',
      '- **Shared code is platform-free** — `next`, `next-intl`, `@capacitor/*`, `@ionic/*`',
      '  are banned in `scope:shared` libs. Shared screens reach navigation/translations through',
      `  \`${scope}/platform\` / \`${scope}/i18n\` (each app injects its adapter in \`providers.tsx\`).`,
      `- **Cross-package imports use the lib alias** (\`@ui\`, \`${scope}/domain\`, …), never a relative path.`,
      `- **Apps are thin shells** — screens, hooks and context live in \`${scope}/features\`;`,
      '  each app page just renders the feature inside its providers.',
      '- **Layering:** apps → features → domain / ui → platform · i18n · util → api → convex.',
      '',
      'See [docs/architecture/adr-0001-shared-nx-libraries.md](docs/architecture/adr-0001-shared-nx-libraries.md) for the full rationale.',
      '',
    );
  }

  lines.push(
    '## Prerequisites',
    '',
    nodePrerequisite({ monorepo: 'nx' }),
    '- npm',
    ...secretScanPrerequisite(true),
    '',
    '## Quickstart (development)',
    '',
    '```bash',
    'npm install',
    'npm run db:setup -- --admin you@example.com   # local backend, its keys, and you as admin',
    '# Terminal 1 — Convex backend (pushes the functions on every save)',
    'npx nx run convex:dev',
    '# Terminal 2 — Next.js web app',
    'npx nx serve web',
    ...(hasMobile ? ['# Terminal 3 (optional) — mobile app in the browser', 'npx nx serve mobile'] : []),
    '```',
    '',
    'No Convex account is needed: `db:setup` starts a local backend, sets its sign-in keys and',
    '`SITE_URL`, writes email to the Convex log instead of sending it (the sign-up codes show',
    'in terminal 1), and makes that email an admin, printing its password once.',
    '',
    'On a deployed backend (staging, production), set the same things for real:',
    '',
    '```bash',
    'npx @convex-dev/auth                                  # JWT keys + SITE_URL',
    'npx convex env set AUTH_RESEND_KEY re_xxxxxxxxxxxx    # resend.com/api-keys',
    'npx convex env set AUTH_EMAIL_FROM noreply@yourdomain.com',
    ...(payments === 'stripe'
      ? [
          'npx convex env set STRIPE_SECRET_KEY sk_test_xxx',
          'npx convex env set STRIPE_WEBHOOK_SECRET whsec_xxx',
          'npx convex env set STRIPE_PRO_MONTHLY_PRICE_ID price_xxx   # the Pro plan\'s Prices',
          'npx convex env set STRIPE_PRO_YEARLY_PRICE_ID price_xxx',
        ]
      : []),
    '```',
    // convex/stripe.ts keeps the plan while a renewal is past due, so only
    // Stripe giving up ends it; the account's default can leave it past due.
    ...(payments === 'stripe'
      ? [
          '',
          'In Stripe, set what happens after the last retry of a failed payment to cancel the subscription or mark it unpaid. A past-due subscription keeps its plan while Stripe retries; left past due, it keeps the plan for good.',
        ]
      : []),
    '',
    'Then, once you have signed up there, make yourself its first admin:',
    '',
    '```bash',
    `npx convex run roles:makeAdmin '{"email":"you@example.com"}'`,
    '```',
    '',
    ...rolesSection(true),
    ...LEGAL_SECTION,
    '## Helpful Commands',
    '',
    '- Run tests: `npx nx test features` (or any project)',
    '- Coverage: `npm run test:coverage` (CI holds it to `coverage-baseline.json`)',
    '- Lint (typescript-eslint, react-hooks, jsx-a11y, module boundaries): `npm run lint`',
    '- E2E: `npx nx e2e web-e2e`' + (hasMobile ? ' / `npx nx e2e mobile-e2e`' : ''),
    ...(packages.uiLib ? ['- Storybook: `npx nx storybook ui`'] : []),
    ...(packages.emailLib ? ['- See every email, light and dark: `npm run emails:preview`, then open `tmp/emails.html`'] : []),
    '- Project graph: `npx nx graph`',
    ...(multiLanguage
      ? ['- Translations: `npx nx run web:i18n-sync` (see [scripts/tolgee/README.md](scripts/tolgee/README.md))']
      : []),
    '- Sync local env: `npm run env:sync` (see [.env.d/README.md](.env.d/README.md))',
    '- Check a deployment\'s security headers, its per-request CSP nonce included:',
    '  `npm run verify:security-headers -- https://staging.example.com`',
    '',
    '## CI / CD',
    '',
    'The workflows are thin callers of the shared actions and reusable workflows of',
    '[monkilabs/.github](https://github.com/monkilabs/.github), each pinned to a commit.',
    'A draft PR runs only the secret scan until it is marked ready for review.',
    '',
    '- `ci.yml` — PRs run `nx affected` lint → typecheck → coverage → build with a',
    "  read-only token. Coverage is held to `main`'s baseline (`coverage-ratchet`), each",
    "  unit's `SPEC.md` has to agree with its acceptance tests (`spec-check`), a warning",
    '  names a unit whose code and tests one AI session wrote (`unit-record`), and',
    '  a high or critical advisory in a production dependency fails the PR unless',
    '  `npm-audit-allowlist.json` accepts it. Then it calls `e2e.yml`.',
    '- `e2e.yml` — Playwright for the e2e projects the PR affects, decided by',
    '  `e2e-gate`, which also fails the check when a chosen project ran no test. It',
    '  starts a throwaway Convex backend (`scripts/e2e-backend.sh`), which the sign-in',
    '  and sign-up specs run against.',
    '- `pr-title.yml` — PR titles and commit subjects must be conventional commits,',
    '  which `tag.yml` reads to pick the version.',
    '- `coverage-baseline.yml` — after a merge, raises `coverage-baseline.json` on `main`',
    '  (if `main` is protected, let GitHub Actions bypass the rule). The bypass covers',
    '  every workflow run, and a run uses the workflow file of the branch it runs on:',
    '  a branch that edits this workflow, or adds one with `contents: write`, can then',
    '  push to `main` unreviewed. Grant it only if everyone who can push a branch may',
    '  change `main` without review. Then it fills in the `unit.json` of each changed unit.',
    '- `secret-scan.yml` — PRs, pushes to `main` and a weekly run are scanned for committed secrets.',
    '  A failed weekly run posts its link to the optional `ALERT_WEBHOOK_URL` secret.',
    "- `cache-maintenance.yml` — deletes a closed PR's caches, prunes superseded ones,",
    '  and keeps the Playwright browsers cached on `main` for every PR to restore. A',
    '  failed scheduled run posts to `ALERT_WEBHOOK_URL` too.',
    '- `pin-check.yml` — PRs that touch `.github/` must pin every action and reusable',
    '  workflow to a full commit SHA, with the version in a comment.',
    ...(hasTranslationCheck
      ? [
          '- `translations.yml` — PRs that touch a catalog or the code reading it check',
          '  every locale in `apps/web/messages/` against `en.json`.',
        ]
      : []),
    ...(multiLanguage
      ? [
          '- `i18n-push.yml` — a change to `en.json` on `main` is pushed to Tolgee. It reads',
          '  the `TOLGEE_URL` and `TOLGEE_PROJECT_ID` variables and the `TOLGEE_API_KEY` secret.',
        ]
      : []),
    ...(deployment === 'dokku'
      ? [
          '- `deploy.yml` — pushes to `main` deploy **staging**: a native image pushed to',
          '  GHCR **by digest** and signed with keyless cosign; then `convex deploy`, with',
          '  an admin key that must belong to the plane; then the image shipped to Dokku',
          '  by that digest (never a tag — a tag is mutable), and a smoke check.',
          '- `tag.yml` — each push to `main` gets a semver tag + **draft** GitHub release.',
          '- `deploy-production.yml` — **publishing** a release deploys production, after',
          '  verifying the ref is on `main` history and that `deploy.yml` deployed that',
          '  commit to staging.',
          '- `rollback-production-web.yml` — puts an earlier production image back by',
          '  digest, without a rebuild and without touching Convex.',
        ]
      : ['- `deploy.yml` — deploys on pushes to `main`.']),
    ...(hasMobile ? ['- `mobile-build.yml` — mobile web bundle + unsigned Android debug APK.'] : []),
    '- Pre-commit hook scans the staged changes for secrets (`.githooks/pre-commit`).',
    '- Pre-push hook runs the same affected targets locally (`.githooks/pre-push`).',
    '- Prepare-commit-msg hook names the AI session in the commits an agent makes, as a trailer',
    '  (`.githooks/prepare-commit-msg`).',
    '',
    '## Environment Variables',
    '',
    'The canonical list is [.env.local.example](.env.local.example). Local values live in',
    'scoped files under [.env.d/](.env.d/README.md), aggregated with `npm run env:sync`.',
    'See [docs/env-vars-management.md](docs/env-vars-management.md) for which plane each',
    'variable belongs to.',
    '',
    '## Docs',
    '',
    '- [High-Level Design](docs/HLD.md) · [Low-Level Design](docs/LLD.md)',
    '- [Translation style](docs/translation-style.md): who each screen addresses, and how, per language',
    ...(isPreset ? ['- [Architecture ADRs](docs/architecture/README.md)'] : []),
    '',
    '## Agent layer',
    '',
    'After `npm install`, run `npx --no opencastle init`. It adds the agent workflow',
    '(skills, lessons, observability) and `.mcp.json`, with the MCP servers this stack',
    'uses, each pinned. `--no` runs the OpenCastle pinned in',
    '`package.json` and never downloads another, so everyone\'s syncs write the same files;',
    'the session hooks it writes run that pinned copy too.',
    '',
  );

  return lines.join('\n');
}

export async function generateReadme(
  projectName: string,
  outDir: string,
  options: CliOptions,
): Promise<void> {
  await mkdir(outDir, { recursive: true });

  // Rich path: full stack-table/architecture README; .env.local.example is
  // owned by the env-setup generator there, so the legacy .env.example is skipped.
  if (options.monorepo === 'nx' && options.framework === 'nextjs' && options.backend === 'convex') {
    // The GitHub Actions generator has run: it writes the translation check
    // only for an app with more than one catalog.
    const hasTranslationCheck = (await stat(join(outDir, '.github', 'workflows', 'translations.yml')).catch(() => null)) !== null;
    await writeFile(join(outDir, 'README.md'), buildRichReadme(projectName, options, hasTranslationCheck), 'utf8');
    return;
  }

  await writeFile(join(outDir, 'README.md'), buildReadme(projectName, options), 'utf8');
  await writeFile(join(outDir, '.env.example'), buildEnvExample(options), 'utf8');
}

