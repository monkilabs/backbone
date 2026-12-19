import { describe, it, expect, beforeEach, vi } from 'vitest';
import { vol } from 'memfs';
import { join } from 'node:path';
import type { CliOptions } from '../../cli/types.js';

vi.mock('node:fs', async () => {
  const { fs } = await import('memfs');
  return { ...fs, default: fs };
});
vi.mock('node:fs/promises', async () => {
  const { fs } = await import('memfs');
  return { ...fs.promises, default: fs.promises };
});

const OUT_DIR = '/test-output';

function makeOptions(overrides: Partial<CliOptions> = {}): CliOptions {
  return {
    projectName: 'my-project',
    monorepo: 'nx',
    framework: 'nextjs',
    backend: 'convex',
    cms: 'none',
    testing: 'playwright',
    deployment: 'dokku',
    mobile: 'ionic',
    packages: { uiLib: true, emailLib: true, llmLib: true },
    payments: 'stripe',
    observability: 'none',
    ...overrides,
  };
}

function seedOutDir() {
  vol.fromJSON({ [join(OUT_DIR, '.keep')]: '' });
}

describe('generateEnvSetup', () => {
  beforeEach(() => {
    vol.reset();
  });

  it('writes .env.local.example with option-specific sections', async () => {
    seedOutDir();
    const { generateEnvSetup } = await import('../../cli/generators/env-setup.js');
    await generateEnvSetup('my-project', OUT_DIR, makeOptions());

    const env = vol.readFileSync(join(OUT_DIR, '.env.local.example'), 'utf8') as string;
    expect(env).toContain('NEXT_PUBLIC_CONVEX_URL=');
    expect(env).toContain('VITE_CONVEX_URL=');
    expect(env).toContain('STRIPE_WEBHOOK_SECRET');
    expect(env).toContain('OPENAI_API_KEY=');
  });

  it('omits sections for deselected options', async () => {
    seedOutDir();
    const { generateEnvSetup } = await import('../../cli/generators/env-setup.js');
    await generateEnvSetup('my-project', OUT_DIR, makeOptions({
      mobile: 'none',
      payments: 'none',
      packages: { uiLib: true, emailLib: true, llmLib: false },
    }));

    const env = vol.readFileSync(join(OUT_DIR, '.env.local.example'), 'utf8') as string;
    expect(env).not.toContain('VITE_CONVEX_URL');
    expect(env).not.toContain('STRIPE');
    expect(env).not.toContain('OPENAI_API_KEY');
  });

  it('lists the Tolgee settings, all empty, only for an app with more than one language', async () => {
    seedOutDir();
    const { generateEnvSetup } = await import('../../cli/generators/env-setup.js');
    await generateEnvSetup('my-project', OUT_DIR, makeOptions());
    expect(vol.readFileSync(join(OUT_DIR, '.env.local.example'), 'utf8')).not.toContain('TOLGEE');

    vol.reset();
    seedOutDir();
    await generateEnvSetup('my-project', OUT_DIR, makeOptions({ locales: ['en', 'cs'] }));
    const env = vol.readFileSync(join(OUT_DIR, '.env.local.example'), 'utf8') as string;
    // .env.local is generated from .env.d/*.env, so the values go in a scoped file.
    expect(env).toContain('# Put these in .env.d/tolgee.env and run `npm run env:sync`.');
    // No default server: the value is the app's own.
    expect(env).toMatch(/^TOLGEE_URL=$/m);
    expect(env).toMatch(/^TOLGEE_PROJECT_ID=$/m);
    expect(env).toMatch(/^TOLGEE_API_KEY=$/m);
  });

  it('composes .mcp.json from selections with envFile scoping', async () => {
    seedOutDir();
    const { generateEnvSetup } = await import('../../cli/generators/env-setup.js');
    await generateEnvSetup('my-project', OUT_DIR, makeOptions());

    const mcp = JSON.parse(vol.readFileSync(join(OUT_DIR, '.mcp.json'), 'utf8') as string) as {
      mcpServers: Record<string, { envFile?: string; url?: string }>;
    };
    expect(Object.keys(mcp.mcpServers)).toEqual(
      expect.arrayContaining(['Convex', 'Nx', 'Playwright', 'chrome-devtools', 'Resend', 'Stripe']),
    );
    expect(mcp.mcpServers['Resend']?.envFile).toBe('.env.d/mcp-resend.env');
    expect(mcp.mcpServers['Stripe']?.url).toBe('https://mcp.stripe.com');
  });

  it('drops Convex/Resend/Stripe MCPs when deselected', async () => {
    seedOutDir();
    const { generateEnvSetup } = await import('../../cli/generators/env-setup.js');
    await generateEnvSetup('my-project', OUT_DIR, makeOptions({
      backend: 'supabase',
      payments: 'none',
      packages: { uiLib: true, emailLib: false, llmLib: false },
    }));

    const mcp = JSON.parse(vol.readFileSync(join(OUT_DIR, '.mcp.json'), 'utf8') as string) as {
      mcpServers: Record<string, unknown>;
    };
    expect(mcp.mcpServers['Convex']).toBeUndefined();
    expect(mcp.mcpServers['Resend']).toBeUndefined();
    expect(mcp.mcpServers['Stripe']).toBeUndefined();
    expect(mcp.mcpServers['Nx']).toBeDefined();
  });

  // Self-hosted service definitions are the infrastructure's,
  // not the scaffold's — a compose snapshot committed here would only drift.
  it('scaffolds no infra/ directory on any deployment target', async () => {
    for (const deployment of ['dokku', 'vercel'] as const) {
      vol.reset();
      seedOutDir();
      const { generateEnvSetup } = await import('../../cli/generators/env-setup.js');
      await generateEnvSetup('my-project', OUT_DIR, makeOptions({ deployment }));
      expect(vol.existsSync(join(OUT_DIR, 'infra'))).toBe(false);
    }
  });
});
