import { describe, it, expect, beforeEach, vi } from 'vitest';
import { vol } from 'memfs';

vi.mock('node:fs', async () => {
  const { fs } = await import('memfs');
  return { ...fs, default: fs };
});
vi.mock('node:fs/promises', async () => {
  const { fs } = await import('memfs');
  return { ...fs.promises, default: fs.promises };
});

const OUT_DIR = '/test-output';

import { generateReadme } from '../../cli/generators/readme.js';

import type { CliOptions } from '../../cli/types.js';
function makeOptions(overrides: Partial<CliOptions> = {}): CliOptions {
  return { projectName: 'test-app', monorepo: 'turborepo', framework: 'nextjs', backend: 'convex', cms: 'none', testing: 'playwright', deployment: 'none', mobile: 'ionic', packages: { uiLib: true, emailLib: true, llmLib: true }, payments: 'none', observability: 'none', ...overrides };
}

describe('generateReadme()', () => {
  beforeEach(() => {
    vol.reset();
  });

  describe('convex backend', () => {
    beforeEach(async () => {
      await generateReadme('my-app', OUT_DIR, makeOptions({ backend: 'convex' }));
    });

    it('creates README.md', () => {
      const readme = vol.readFileSync(`${OUT_DIR}/README.md`, 'utf8') as string;
      expect(readme).toContain('# my-app');
    });

    it('creates .env.example', () => {
      const env = vol.readFileSync(`${OUT_DIR}/.env.example`, 'utf8') as string;
      expect(env).toContain('CONVEX_DEPLOYMENT');
    });

    it('documents Convex setup steps', () => {
      const readme = vol.readFileSync(`${OUT_DIR}/README.md`, 'utf8') as string;
      expect(readme).toContain('npx convex dev');
      expect(readme).toContain('npx @convex-dev/auth');
      expect(readme).toContain('AUTH_RESEND_KEY');
      expect(readme).toContain('AUTH_EMAIL_FROM');
    });

    it('documents CONVEX_DEPLOY_KEY secret', () => {
      const readme = vol.readFileSync(`${OUT_DIR}/README.md`, 'utf8') as string;
      expect(readme).toContain('CONVEX_DEPLOY_KEY');
    });

    it('does not mention Supabase', () => {
      const readme = vol.readFileSync(`${OUT_DIR}/README.md`, 'utf8') as string;
      expect(readme).not.toContain('SUPABASE');
    });

    it('.env.example lists Convex env vars as comments', () => {
      const env = vol.readFileSync(`${OUT_DIR}/.env.example`, 'utf8') as string;
      expect(env).toContain('AUTH_RESEND_KEY');
      expect(env).toContain('JWT_PRIVATE_KEY');
      expect(env).toContain('NEXT_PUBLIC_CONVEX_URL');
    });
  });

  describe('supabase backend', () => {
    beforeEach(async () => {
      await generateReadme('my-app', OUT_DIR, makeOptions({ backend: 'supabase' }));
    });

    it('creates README.md with project name', () => {
      const readme = vol.readFileSync(`${OUT_DIR}/README.md`, 'utf8') as string;
      expect(readme).toContain('# my-app');
    });

    it('documents Supabase setup', () => {
      const readme = vol.readFileSync(`${OUT_DIR}/README.md`, 'utf8') as string;
      expect(readme).toContain('NEXT_PUBLIC_SUPABASE_URL');
      expect(readme).toContain('NEXT_PUBLIC_SUPABASE_ANON_KEY');
    });

    it('does not mention Convex', () => {
      const readme = vol.readFileSync(`${OUT_DIR}/README.md`, 'utf8') as string;
      expect(readme).not.toContain('npx convex');
      expect(readme).not.toContain('CONVEX_DEPLOY_KEY');
    });

    it('.env.example lists Supabase vars', () => {
      const env = vol.readFileSync(`${OUT_DIR}/.env.example`, 'utf8') as string;
      expect(env).toContain('NEXT_PUBLIC_SUPABASE_URL');
      expect(env).toContain('RESEND_API_KEY');
    });
  });

  describe('Nx + Next.js + Convex', () => {
    const richReadme = async (payments: CliOptions['payments']) => {
      await generateReadme('my-app', OUT_DIR, makeOptions({ monorepo: 'nx', payments }));
      return vol.readFileSync(`${OUT_DIR}/README.md`, 'utf8') as string;
    };

    // convex/stripe.ts keeps the plan while a subscription is past due, so
    // the plan ends only if Stripe is set to give up on it.
    it("with Stripe, says to end a subscription after Stripe's last retry", async () => {
      const readme = await richReadme('stripe');
      expect(readme).toContain('npx convex env set STRIPE_WEBHOOK_SECRET');
      expect(readme).toMatch(/after the last retry of a failed payment to cancel the subscription or mark it unpaid/);
    });

    it('without payments, says nothing about Stripe retries', async () => {
      const readme = await richReadme('none');
      expect(readme).not.toContain('STRIPE');
      expect(readme).not.toContain('last retry');
    });

    it('says how to make the first admin, and that every public function names its gate', async () => {
      const readme = await richReadme('none');
      expect(readme).toContain(`npx convex run roles:makeAdmin '{"email":"you@example.com"}'`);
      expect(readme).toContain('### Roles and access');
      expect(readme).toContain('`GATES` table');
    });

    it('links the translation style guide, and names no Tolgee sync with one language', async () => {
      const readme = await richReadme('none');
      expect(readme).toContain('[Translation style](docs/translation-style.md)');
      expect(readme).not.toContain('tolgee');
      expect(readme).not.toContain('i18n-push.yml');
    });

    it('with more than one language, names the Tolgee scripts, their sync target and the push workflow', async () => {
      await generateReadme('my-app', OUT_DIR, makeOptions({ monorepo: 'nx', locales: ['en', 'cs'] }));
      const readme = vol.readFileSync(`${OUT_DIR}/README.md`, 'utf8') as string;
      expect(readme).toContain('scripts/tolgee/ Translation sync with Tolgee');
      expect(readme).toContain('`npx nx run web:i18n-sync`');
      expect(readme).toContain('- `i18n-push.yml` — a change to `en.json` on `main` is pushed to Tolgee.');
    });
  });

  // Off the Nx + Next.js + Convex path, the shorter README.
  describe('Nx + Next.js on another backend', () => {
    const simpleReadme = async (overrides: Partial<CliOptions> = {}) => {
      await generateReadme('my-app', OUT_DIR, makeOptions({ monorepo: 'nx', backend: 'supabase', ...overrides }));
      return vol.readFileSync(`${OUT_DIR}/README.md`, 'utf8') as string;
    };

    it('links the translation style guide, and names no Tolgee sync with one language', async () => {
      const readme = await simpleReadme();
      expect(readme).toContain('[translation style](docs/translation-style.md)');
      expect(readme).toContain('[docs/README.md](docs/README.md)');
      expect(readme).not.toContain('olgee');
      expect(readme).not.toContain('i18n-push.yml');
    });

    it('with more than one language, names the push workflow, its settings, the sync target and the scripts', async () => {
      const readme = await simpleReadme({ locales: ['en', 'cs'] });
      expect(readme).toContain('| `TOLGEE_API_KEY` | Tolgee project API key `i18n-push.yml` pushes `en.json` with |');
      expect(readme).toContain('`i18n-push.yml`\npushes `en.json` to Tolgee when it changes on `main`.');
      expect(readme).toContain('`TOLGEE_URL` and `TOLGEE_PROJECT_ID`');
      expect(readme).toContain('`npx nx run web:i18n-sync`');
      expect(readme).toContain('scripts/tolgee/ Translation sync with Tolgee');
    });

    it('in a Turborepo scaffold, which has no docs/, links no style guide', async () => {
      await generateReadme('my-app', OUT_DIR, makeOptions({ monorepo: 'turborepo', backend: 'supabase' }));
      expect(vol.readFileSync(`${OUT_DIR}/README.md`, 'utf8')).not.toContain('translation-style.md');
    });
  });

  // .githooks/pre-commit, which every Nx scaffold gets, refuses a commit
  // until the Infisical CLI is installed.
  it.each([
    ['Nx + Next.js + Convex', { monorepo: 'nx' }],
    ['Nx + Next.js + Supabase', { monorepo: 'nx', backend: 'supabase' }],
  ] as const)('in an %s scaffold, lists the Infisical CLI as a prerequisite', async (_, overrides) => {
    await generateReadme('my-app', OUT_DIR, makeOptions(overrides));
    const readme = vol.readFileSync(`${OUT_DIR}/README.md`, 'utf8') as string;
    const prerequisites = readme.slice(readme.indexOf('## Prerequisites'));
    expect(prerequisites.slice(0, prerequisites.indexOf('\n## ', 1))).toContain(
      'secret scan: `brew install infisical/get-cli/infisical` or `npm install -g @infisical/cli`',
    );
  });

  it('in a Turborepo scaffold, which has no git hooks, does not ask for the Infisical CLI', async () => {
    await generateReadme('my-app', OUT_DIR, makeOptions({ monorepo: 'turborepo' }));
    expect(vol.readFileSync(`${OUT_DIR}/README.md`, 'utf8')).not.toContain('Infisical');
  });

  // The GATES guard lives in the Jest harness, which only Nx scaffolds get.
  it('in a Turborepo scaffold, documents roles without the guard it lacks', async () => {
    await generateReadme('my-app', OUT_DIR, makeOptions({ backend: 'convex', monorepo: 'turborepo' }));
    const readme = vol.readFileSync(`${OUT_DIR}/README.md`, 'utf8') as string;
    expect(readme).toContain('roles:makeAdmin');
    expect(readme).toContain('### Roles and access');
    expect(readme).not.toContain('GATES');
  });
});
