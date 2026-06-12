import { describe, it, expect, beforeEach, vi } from 'vitest';
import { vol } from 'memfs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CliOptions } from '../../cli/types.js';

vi.mock('node:fs', async () => {
  const { fs } = await import('memfs');
  return { ...fs, default: fs };
});
vi.mock('node:fs/promises', async () => {
  const { fs } = await import('memfs');
  return { ...fs.promises, default: fs.promises };
});

const __filename = fileURLToPath(import.meta.url);
const INFRA_DIR = resolve(dirname(__filename), '../../../templates/infra/coolify');
const OUT_DIR = '/test-output';

function makeOptions(overrides: Partial<CliOptions> = {}): CliOptions {
  return {
    projectName: 'my-project',
    monorepo: 'nx',
    framework: 'nextjs',
    backend: 'convex',
    cms: 'none',
    testing: 'playwright',
    deployment: 'coolify',
    mobile: 'ionic',
    packages: { uiLib: true, emailLib: true, llmLib: true },
    payments: 'stripe',
    observability: 'none',
    ...overrides,
  };
}

function seedInfra() {
  vol.fromJSON({
    [join(INFRA_DIR, 'convex-staging.compose.yml')]: 'services: # {{projectName}} staging',
    [join(INFRA_DIR, 'convex-production.compose.yml')]: 'services: # {{projectName}} production',
    [join(INFRA_DIR, 'README.md')]: '# Coolify infra snapshots',
    [join(OUT_DIR, '.keep')]: '',
  });
}

describe('generateEnvSetup', () => {
  beforeEach(() => {
    vol.reset();
  });

  it('writes .env.local.example with option-specific sections', async () => {
    seedInfra();
    const { generateEnvSetup } = await import('../../cli/generators/env-setup.js');
    await generateEnvSetup('my-project', OUT_DIR, makeOptions());

    const env = vol.readFileSync(join(OUT_DIR, '.env.local.example'), 'utf8') as string;
    expect(env).toContain('NEXT_PUBLIC_CONVEX_URL=');
    expect(env).toContain('VITE_CONVEX_URL=');
    expect(env).toContain('STRIPE_WEBHOOK_SECRET');
    expect(env).toContain('OPENAI_API_KEY=');
  });

  it('omits sections for deselected options', async () => {
    seedInfra();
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

  it('composes .mcp.json from selections with envFile scoping', async () => {
    seedInfra();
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
    seedInfra();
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

  it('copies the interpolated infra compose snapshots for coolify + convex', async () => {
    seedInfra();
    const { generateEnvSetup } = await import('../../cli/generators/env-setup.js');
    await generateEnvSetup('my-project', OUT_DIR, makeOptions());

    const staging = vol.readFileSync(join(OUT_DIR, 'infra/coolify/convex-staging.compose.yml'), 'utf8') as string;
    expect(staging).toContain('my-project staging');
    expect(vol.existsSync(join(OUT_DIR, 'infra/coolify/convex-production.compose.yml'))).toBe(true);
    expect(vol.existsSync(join(OUT_DIR, 'infra/coolify/README.md'))).toBe(true);
  });

  it('skips infra snapshots without coolify or without convex', async () => {
    seedInfra();
    const { generateEnvSetup } = await import('../../cli/generators/env-setup.js');
    await generateEnvSetup('my-project', OUT_DIR, makeOptions({ deployment: 'vercel' }));
    expect(vol.existsSync(join(OUT_DIR, 'infra'))).toBe(false);

    vol.reset();
    seedInfra();
    await generateEnvSetup('my-project', OUT_DIR, makeOptions({ backend: 'supabase' }));
    expect(vol.existsSync(join(OUT_DIR, 'infra'))).toBe(false);
  });
});
